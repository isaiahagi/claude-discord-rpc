// Follows one session's transcript (plus its subagent transcripts) and keeps a running summary.
import fs from 'node:fs/promises';
import path from 'node:path';
import { listJsonl, parseLine, readLines } from './jsonl.mjs';

// Large request-mirroring records that carry nothing the presence needs.
const SKIP_PREFIX = Buffer.from('{"type":"api-request');

const countLines = (text) => (text ? text.replace(/\n$/, '').split('\n').length : 0);

export class SessionState {
  constructor(sessionId) {
    this.sessionId = sessionId;
    this.model = '';
    this.effort = '';
    this.ultra = false;
    this.customTitle = '';
    this.aiTitle = '';
    this.contextTokens = null;
    this.linesAdded = 0;
    this.linesRemoved = 0;
    this.lastEvent = '';
    this.lastEventAt = 0;
    this.turnStartedAt = 0;
    this.pending = new Map(); // tool_use id -> tool name (main conversation only)
    this.outputByMessage = new Map();
    this.seenResults = new Set();
  }

  get outputTokens() {
    let total = 0;
    for (const value of this.outputByMessage.values()) total += value;
    return total;
  }

  get title() {
    return this.customTitle || this.aiTitle;
  }

  mark(event, entry) {
    this.lastEvent = event;
    this.lastEventAt = Date.parse(entry.timestamp) || this.lastEventAt;
  }

  /** @param {any} entry parsed transcript line  @param {boolean} fromSubagent */
  apply(entry, fromSubagent = false) {
    if (!entry || typeof entry !== 'object') return;
    const side = fromSubagent || entry.isSidechain === true;
    switch (entry.type) {
      case 'custom-title':
        if (!side) this.customTitle = entry.customTitle || '';
        break;
      case 'ai-title':
        if (!side) this.aiTitle = entry.aiTitle || '';
        break;
      case 'attachment':
        if (side) break;
        if (entry.attachment?.type === 'ultra_effort_enter') this.ultra = true;
        if (entry.attachment?.type === 'ultra_effort_exit') this.ultra = false;
        break;
      case 'system':
        if (!side && entry.subtype === 'compact_boundary') {
          const after = entry.compactMetadata?.postTokens;
          this.contextTokens = Number.isFinite(after) ? after : null;
          this.pending.clear();
          this.mark('compact', entry);
        }
        break;
      case 'assistant':
        this.#assistant(entry, side);
        break;
      case 'user':
        this.#user(entry, side);
        break;
      default:
        break;
    }
  }

  #assistant(entry, side) {
    const message = entry.message;
    if (!message || message.model === '<synthetic>') return;
    const usage = message.usage;
    if (usage && message.id) {
      const previous = this.outputByMessage.get(message.id) ?? 0;
      this.outputByMessage.set(message.id, Math.max(previous, usage.output_tokens || 0));
    }
    if (side) return;
    if (message.model) this.model = message.model;
    const effort = entry.effort || entry.perTurnEffort;
    if (typeof effort === 'string') this.effort = effort;
    if (usage) {
      const used =
        (usage.input_tokens || 0) +
        (usage.cache_creation_input_tokens || 0) +
        (usage.cache_read_input_tokens || 0) +
        (usage.output_tokens || 0);
      if (used > 0) this.contextTokens = used;
    }
    for (const block of Array.isArray(message.content) ? message.content : []) {
      if (block.type === 'tool_use') {
        this.pending.set(block.id, block.name);
        this.mark('tool', entry);
      } else if (block.type === 'text') {
        this.mark('text', entry);
      } else if (block.type === 'thinking' || block.type === 'redacted_thinking') {
        this.mark('thinking', entry);
      }
    }
  }

  #user(entry, side) {
    const content = entry.message?.content;
    const results = Array.isArray(content) ? content.filter((b) => b?.type === 'tool_result') : [];

    this.#countEdits(entry, results);
    if (side) return;

    if (results.length) {
      for (const result of results) this.pending.delete(result.tool_use_id);
      this.mark('result', entry);
      return;
    }
    if (entry.isMeta || entry.isCompactSummary) return;
    const text = typeof content === 'string' ? content : content?.find?.((b) => b?.type === 'text')?.text;
    if (typeof text === 'string' && text.startsWith('[Request interrupted')) {
      this.pending.clear();
      this.mark('interrupted', entry);
      return;
    }
    if (content === undefined) return;
    this.pending.clear();
    this.turnStartedAt = Date.parse(entry.timestamp) || this.turnStartedAt;
    this.mark('prompt', entry);
  }

  #countEdits(entry, results) {
    const outcome = entry.toolUseResult;
    if (!outcome || typeof outcome !== 'object' || results.some((r) => r.is_error)) return;
    // A forked agent's transcript repeats its parent's history; count each edit once.
    const id = results[0]?.tool_use_id || entry.uuid;
    if (!id || this.seenResults.has(id)) return;
    const patch = outcome.structuredPatch;
    if (!Array.isArray(patch)) return;
    this.seenResults.add(id);
    if (patch.length === 0) {
      if (outcome.type === 'create' && typeof outcome.content === 'string') {
        this.linesAdded += countLines(outcome.content);
      }
      return;
    }
    for (const hunk of patch) {
      for (const line of hunk.lines ?? []) {
        if (line.startsWith('+')) this.linesAdded += 1;
        else if (line.startsWith('-')) this.linesRemoved += 1;
      }
    }
  }
}

/** Finds a session's files and feeds new lines into its SessionState. */
export class SessionFollower {
  constructor(sessionId, projectsDir) {
    this.projectsDir = projectsDir;
    this.state = new SessionState(sessionId);
    this.offsets = new Map();
    this.lastWrite = 0;
    this.files = [];
    this.filesCheckedAt = 0;
  }

  async #locate(now) {
    if (this.files.length && now - this.filesCheckedAt < 10_000) return;
    this.filesCheckedAt = now;
    const id = this.state.sessionId;
    let projects = [];
    try {
      projects = await fs.readdir(this.projectsDir, { withFileTypes: true });
    } catch {
      return;
    }
    const found = [];
    for (const project of projects) {
      if (!project.isDirectory()) continue;
      const base = path.join(this.projectsDir, project.name);
      const main = path.join(base, `${id}.jsonl`);
      let modified;
      try {
        modified = (await fs.stat(main)).mtimeMs;
      } catch {
        continue;
      }
      found.push({ file: main, side: false, modified });
      for (const file of await listJsonl(path.join(base, id, 'subagents'))) {
        found.push({ file, side: true, modified: 0 });
      }
    }
    // A session that moved folders has several transcripts: apply the newest last.
    this.files = found.sort((a, b) => a.modified - b.modified);
  }

  async refresh(now = Date.now()) {
    await this.#locate(now);
    for (const { file, side } of this.files) {
      try {
        const info = await fs.stat(file);
        this.lastWrite = Math.max(this.lastWrite, info.mtimeMs);
        const offset = this.offsets.get(file) ?? 0;
        if (info.size === offset) continue;
        const next = await readLines(file, offset, (line) => {
          if (line.subarray(0, SKIP_PREFIX.length).equals(SKIP_PREFIX)) return;
          this.state.apply(parseLine(line), side);
        });
        this.offsets.set(file, next);
      } catch {
        // Moved or locked; located again shortly.
        this.filesCheckedAt = 0;
      }
    }
    return this.state;
  }
}
