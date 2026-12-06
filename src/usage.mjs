// Totals tokens and estimated spend across every transcript, incrementally.
// Counted totals are cached, so they survive Claude Code deleting old transcripts.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { listJsonl, parseLine, readLines } from './jsonl.mjs';
import { costOf, tokensOf } from './pricing.mjs';

// Raise when the cached shape changes: the next start recounts the transcripts.
const CACHE_VERSION = 2;
const NEEDLE = Buffer.from('"output_tokens"');

export function dayKey(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export class UsageLedger {
  constructor(cacheFile, { overrides = {} } = {}) {
    this.cacheFile = cacheFile;
    this.overrides = overrides;
    this.files = new Map();
    this.days = new Map(); // day -> micro-dollars
    this.models = new Map(); // model id -> tokens
    this.seen = new Map(); // message key -> [micro-dollars, tokens] already counted
    this.ready = false;
    this.dirty = false;
    this.scanning = null;
    this.cancelled = false;
  }

  /** Stop a running scan after the file it is on. */
  cancel() {
    this.cancelled = true;
  }

  async load() {
    try {
      const cache = JSON.parse(await fs.readFile(this.cacheFile, 'utf8'));
      if (cache.version !== CACHE_VERSION) return;
      this.files = new Map(Object.entries(cache.files));
      this.days = new Map(Object.entries(cache.days));
      this.models = new Map(Object.entries(cache.models));
      this.seen = new Map(Object.entries(cache.seen));
      this.ready = cache.complete !== false;
    } catch {
      // No cache yet (or unreadable): the first scan rebuilds it.
    }
  }

  async save() {
    if (!this.dirty) return;
    const body = JSON.stringify({
      version: CACHE_VERSION,
      complete: this.ready,
      files: Object.fromEntries(this.files),
      days: Object.fromEntries(this.days),
      models: Object.fromEntries(this.models),
      seen: Object.fromEntries(this.seen),
    });
    await fs.mkdir(path.dirname(this.cacheFile), { recursive: true });
    const temp = `${this.cacheFile}.tmp`;
    await fs.writeFile(temp, body);
    await fs.rename(temp, this.cacheFile);
    this.dirty = false;
  }

  /** Count one transcript entry. Repeated copies of a message are only counted once. */
  add(entry) {
    if (entry?.type !== 'assistant') return;
    const message = entry.message;
    if (!message?.usage || message.model === '<synthetic>') return;
    const identity = message.id || entry.requestId || entry.uuid;
    if (!identity) return;
    const when = new Date(entry.timestamp);
    if (Number.isNaN(when.getTime())) return;

    // Stored in micro-dollars to keep the cache compact and sums exact.
    const micro = Math.round(costOf(message.model, message.usage, this.overrides) * 1e6);
    const parts = tokensOf(message.model, message.usage);
    const tokens = parts.reduce((sum, part) => sum + part.tokens, 0);
    const key = crypto.createHash('sha1').update(identity).digest('base64url').slice(0, 16);
    const previous = this.seen.get(key);
    const [countedMicro, countedTokens] = previous ?? [0, 0];
    if (previous && micro <= countedMicro && tokens <= countedTokens) return;

    // Streaming writes the same message several times; only add what grew.
    const day = dayKey(when);
    this.days.set(day, (this.days.get(day) ?? 0) + Math.max(0, micro - countedMicro));
    const grown = previous ? [{ model: parts[0].model, tokens: Math.max(0, tokens - countedTokens) }] : parts;
    for (const part of grown) {
      if (part.tokens) this.models.set(part.model, (this.models.get(part.model) ?? 0) + part.tokens);
    }
    this.seen.set(key, [Math.max(micro, countedMicro), Math.max(tokens, countedTokens)]);
    this.dirty = true;
  }

  /** Read whatever is new. Concurrent calls share one pass. */
  scan(projectsDir) {
    this.scanning ??= this.#scan(projectsDir).finally(() => {
      this.scanning = null;
    });
    return this.scanning;
  }

  async #scan(projectsDir) {
    const files = await listJsonl(projectsDir);
    const present = new Set(files);
    for (const file of files) {
      if (this.cancelled) return;
      try {
        const { size } = await fs.stat(file);
        const offset = this.files.get(file) ?? 0;
        if (size === offset) continue;
        const next = await readLines(file, offset, (line) => {
          if (line.includes(NEEDLE)) this.add(parseLine(line));
        });
        if (next !== offset) {
          this.files.set(file, next);
          this.dirty = true;
        }
      } catch {
        // A file can vanish or be locked mid-scan; it is retried next pass.
      }
    }
    for (const file of this.files.keys()) {
      if (!present.has(file)) {
        this.files.delete(file);
        this.dirty = true;
      }
    }
    this.ready = true;
  }

  /** Spend today and overall, all tokens ever, and the model that used the most of them. */
  totals(now = new Date()) {
    let allMicro = 0;
    for (const micro of this.days.values()) allMicro += micro;
    let tokens = 0;
    let favorite = '';
    for (const [model, used] of this.models) {
      tokens += used;
      if (used > (this.models.get(favorite) ?? 0)) favorite = model;
    }
    return { today: (this.days.get(dayKey(now)) ?? 0) / 1e6, allTime: allMicro / 1e6, tokens, favorite };
  }
}
