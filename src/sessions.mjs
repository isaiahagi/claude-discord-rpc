// Live sessions, read from Claude Code's own registry (~/.claude/sessions/<pid>.json).
// Only the .json files are read; the neighbouring .key files are never touched.
import fs from 'node:fs/promises';
import path from 'node:path';

export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function normalizeStatus(status) {
  if (status === 'waiting' || status === 'blocked') return 'waiting';
  if (status === 'idle') return 'idle';
  if (typeof status === 'string' && status) return 'busy';
  return 'unknown';
}

export async function readSessions(sessionsDir, { ignoreEntrypoints = [], alive = isAlive } = {}) {
  let names;
  try {
    names = await fs.readdir(sessionsDir);
  } catch {
    return [];
  }
  const bySessionId = new Map();
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    let raw;
    try {
      raw = JSON.parse(await fs.readFile(path.join(sessionsDir, name), 'utf8'));
    } catch {
      continue; // Being rewritten; picked up on the next pass.
    }
    if (typeof raw.sessionId !== 'string' || !/^[\w-]+$/.test(raw.sessionId)) continue;
    if (!alive(raw.pid) || ignoreEntrypoints.includes(raw.entrypoint)) continue;
    const session = {
      pid: raw.pid,
      sessionId: raw.sessionId,
      cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
      name: typeof raw.name === 'string' ? raw.name : '',
      status: normalizeStatus(raw.status),
      waitingFor: typeof raw.waitingFor === 'string' ? raw.waitingFor : '',
      startedAt: Number(raw.startedAt) || 0,
      statusUpdatedAt: Number(raw.statusUpdatedAt || raw.updatedAt || raw.startedAt) || 0,
    };
    const existing = bySessionId.get(session.sessionId);
    if (!existing || existing.statusUpdatedAt < session.statusUpdatedAt) {
      bySessionId.set(session.sessionId, session);
    }
  }
  return [...bySessionId.values()];
}

const PRIORITY = { busy: 3, waiting: 2, unknown: 1, idle: 0 };
const STICKY_MS = 30_000;

/**
 * Choose which session the presence describes: working beats waiting beats idle,
 * then the most recent activity. A recently active choice is kept to avoid flicker.
 */
export function pickFocus(sessions, previousId, lastWrite = new Map(), now = Date.now()) {
  if (!sessions.length) return null;
  const recency = (s) => Math.max(lastWrite.get(s.sessionId) ?? 0, s.statusUpdatedAt);
  const sorted = [...sessions].sort(
    (a, b) => PRIORITY[b.status] - PRIORITY[a.status] || recency(b) - recency(a),
  );
  const best = sorted[0];
  const previous = sessions.find((s) => s.sessionId === previousId);
  if (
    previous &&
    PRIORITY[previous.status] === PRIORITY[best.status] &&
    previous.status === 'busy' &&
    now - recency(previous) < STICKY_MS
  ) {
    return previous;
  }
  return best;
}
