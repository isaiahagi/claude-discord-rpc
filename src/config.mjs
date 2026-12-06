import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULTS = Object.freeze({
  clientId: '1554354928758030377',
  // Shown as "Watching <name>".
  name: 'claude',
  // watching | playing | listening | competing
  activityType: 'watching',

  // Each line is a list of segments joined with " · ". A segment disappears when
  // any {placeholder} inside it has no value. See README for the full list.
  details: ['{title}'],
  state: ['{tokens_total} tokens', 'Fav: {fav_model}', '{activity}', '{lines}'],
  largeText: ['{model}', '{effort}', '{context}% context', '{tokens_out} tokens out'],
  // Small badge hover text while it shows your rank, and while it shows the model.
  smallText: ['{rank}', '{sessions} {sessions_word}'],
  modelText: ['{model}', '{sessions} {sessions_word}'],

  // rotate (rank and model take turns) | rank | model | none
  smallImage: 'rotate',
  // How long each badge stays up when rotating; at least 10.
  badgeRotateSeconds: 20,
  // session | turn | none
  timer: 'session',

  assets: {
    // Folder URL holding <key>.gif. Empty = use Developer Portal asset keys (static only).
    baseUrl: '',
    // Bump after changing a GIF so Discord's image cache refetches it.
    version: 1,
    // Per-key replacements, e.g. { "coding": "https://example.com/my.gif" }
    overrides: {},
  },

  privacy: {
    showTitle: true,
    showCost: true,
    // Sessions whose folder path contains any of these (case-insensitive) are masked.
    privateFolders: [],
    privateTitle: 'A private project',
  },

  // All-time spend (API list price, USD) needed for each small badge.
  ranks: [
    { min: 0, name: 'Spark', icon: 'rank_spark' },
    { min: 50, name: 'Tinkerer', icon: 'rank_tinkerer' },
    { min: 250, name: 'Builder', icon: 'rank_builder' },
    { min: 1000, name: 'Architect', icon: 'rank_architect' },
    { min: 5000, name: 'Wizard', icon: 'rank_wizard' },
    { min: 10000, name: 'Ascended', icon: 'rank_ascended' },
  ],
  // Spend from before your transcripts begin, added to the all-time figure.
  allTimeOffsetUsd: 0,

  // Up to two { "label": "...", "url": "https://..." }
  buttons: [],

  idle: {
    sleepAfterMinutes: 5,
    // Hide the presence once every session has been idle this long. 0 = never.
    clearAfterMinutes: 30,
  },

  updateIntervalSeconds: 5,
  // Headless/SDK sessions never take over the presence (their cost still counts).
  ignoreEntrypoints: ['sdk-cli', 'sdk-ts', 'sdk-py'],
  // Per-model overrides: { "claude-x": { "input": 1, "output": 5, "cacheRead": 0.1, "context": 200000 } }
  models: {},
});

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Merge user config over defaults. Objects merge recursively; arrays and scalars replace. */
export function merge(base, extra) {
  if (!isPlainObject(extra)) return structuredClone(base);
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined || value === null) continue;
    const current = out[key];
    if (isPlainObject(current) && isPlainObject(value)) out[key] = merge(current, value);
    else if (current !== undefined && typeof current !== typeof value) continue;
    else if (Array.isArray(current) && !Array.isArray(value)) continue;
    else out[key] = structuredClone(value);
  }
  return out;
}

/** Reloads config.json when it changes; keeps the last good copy if the file is broken. */
export class ConfigStore {
  constructor(file, log = () => {}) {
    this.file = file;
    this.log = log;
    this.mtime = -1;
    this.value = structuredClone(DEFAULTS);
  }

  current() {
    let mtime = 0;
    try {
      mtime = fs.statSync(this.file).mtimeMs;
    } catch {
      mtime = 0;
    }
    if (mtime === this.mtime) return this.value;
    this.mtime = mtime;
    if (!mtime) {
      this.value = structuredClone(DEFAULTS);
      return this.value;
    }
    try {
      const text = fs.readFileSync(this.file, 'utf8').replace(/^﻿/, '');
      this.value = merge(DEFAULTS, JSON.parse(text));
    } catch (error) {
      this.log(`config.json ignored (${error.message}); keeping previous settings`);
    }
    return this.value;
  }
}

export function resolvePaths(env = process.env) {
  const claudeDir = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const localBase = env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'state');
  const stateDir = env.CLAUDE_RPC_STATE_DIR || path.join(localBase, 'claude-discord-rpc', 'data');
  const lockName = env.CLAUDE_RPC_LOCK || 'claude-discord-rpc';
  return {
    claudeDir,
    projectsDir: path.join(claudeDir, 'projects'),
    sessionsDir: path.join(claudeDir, 'sessions'),
    stateDir,
    cacheFile: path.join(stateDir, 'usage-cache.json'),
    logFile: path.join(stateDir, 'daemon.log'),
    pauseFile: path.join(stateDir, 'paused'),
    configFile: env.CLAUDE_RPC_CONFIG || path.join(APP_DIR, 'config.json'),
    controlPipe:
      process.platform === 'win32'
        ? `\\\\.\\pipe\\${lockName}-${os.userInfo().username}`
        : path.join(os.tmpdir(), `${lockName}-${os.userInfo().username}.sock`),
  };
}
