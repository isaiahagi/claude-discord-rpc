// The long-running loop: watch sessions, build the presence, keep Discord up to date.
import fsSync from 'node:fs';
import { classify } from './activity.mjs';
import { ConfigStore } from './config.mjs';
import { DiscordIPC } from './ipc.mjs';
import { buildPresence } from './presence.mjs';
import { pickFocus, readSessions } from './sessions.mjs';
import { SessionFollower } from './transcript.mjs';
import { UsageLedger } from './usage.mjs';

const TICK_MS = 2000;
const SCAN_EVERY_MS = 15_000;
const SAVE_EVERY_MS = 60_000;
const RECONNECT_MS = 30_000;
// Discord allows five presence updates per 20 seconds.
const MIN_INTERVAL_MS = 4000;

export class Daemon {
  constructor(paths, { log = () => {}, createIpc = (id) => new DiscordIPC(id), now = Date.now } = {}) {
    this.paths = paths;
    this.log = log;
    this.createIpc = createIpc;
    this.now = now;
    this.config = new ConfigStore(paths.configFile, log);
    this.ledger = new UsageLedger(paths.cacheFile, { overrides: this.config.current().models });
    this.followers = new Map();
    this.focusId = null;
    this.ipc = null;
    this.ipcClientId = '';
    this.nextConnectAt = 0;
    this.sentBody = 'null';
    this.sentAt = 0;
    this.scannedAt = 0;
    this.savedAt = 0;
    this.timer = null;
    this.running = false;
    this.stopping = false;
    this.snapshot = { presence: null, sessions: 0, discord: 'not connected', paused: false };
    this.lastProblem = '';
  }

  async start() {
    await this.ledger.load();
    this.running = true;
    const loop = async () => {
      try {
        await this.tick();
      } catch (error) {
        this.report(`tick failed: ${error.stack ?? error.message}`);
      }
      if (this.running) this.timer = setTimeout(loop, TICK_MS);
    };
    await loop();
  }

  /** Log a problem once until it changes, so a closed Discord does not flood the log. */
  report(problem) {
    if (problem !== this.lastProblem) this.log(problem);
    this.lastProblem = problem;
  }

  follower(sessionId) {
    let follower = this.followers.get(sessionId);
    if (!follower) {
      follower = new SessionFollower(sessionId, this.paths.projectsDir);
      this.followers.set(sessionId, follower);
    }
    return follower;
  }

  async compute() {
    const config = this.config.current();
    const now = this.now();
    const sessions = await readSessions(this.paths.sessionsDir, config);

    const live = new Set(sessions.map((s) => s.sessionId));
    for (const id of this.followers.keys()) if (!live.has(id)) this.followers.delete(id);

    // Idle sessions are only read if one of them ends up as the focus.
    const lastWrite = new Map();
    for (const session of sessions) {
      if (session.status === 'idle') continue;
      const follower = this.follower(session.sessionId);
      await follower.refresh(now);
      lastWrite.set(session.sessionId, follower.lastWrite);
    }
    const focus = pickFocus(sessions, this.focusId, lastWrite, now);
    this.focusId = focus?.sessionId ?? null;
    if (!focus) return { presence: null, sessions: 0 };

    const follower = this.follower(focus.sessionId);
    const state = await follower.refresh(now);

    const clearAfter = config.idle.clearAfterMinutes * 60_000;
    const quietFor = now - Math.max(focus.statusUpdatedAt, state.lastEventAt);
    if (focus.status === 'idle' && clearAfter > 0 && quietFor >= clearAfter) {
      return { presence: null, sessions: sessions.length };
    }

    const activity = classify(focus, state, {
      now,
      sleepAfterMinutes: config.idle.sleepAfterMinutes,
      lastWrite: follower.lastWrite,
    });
    const presence = buildPresence({
      config,
      session: focus,
      state,
      activity,
      totals: this.ledger.ready ? this.ledger.totals(new Date(now)) : null,
      sessionCount: sessions.length,
      now,
    });
    return { presence, sessions: sessions.length };
  }

  async tick() {
    const now = this.now();
    if (!this.stopping && now - this.scannedAt >= SCAN_EVERY_MS && !this.ledger.scanning) {
      this.scannedAt = now;
      this.ledger.overrides = this.config.current().models;
      // Not awaited: the first scan of a large history must not stall the presence.
      this.ledger
        .scan(this.paths.projectsDir)
        .then(() => this.maybeSave())
        .catch((error) => this.report(`usage scan failed: ${error.message}`));
    }

    const paused = fsSync.existsSync(this.paths.pauseFile);
    const result = await this.compute();
    const presence = paused ? null : result.presence;
    this.snapshot = { ...this.snapshot, presence, sessions: result.sessions, paused };
    await this.publish(presence);
  }

  async maybeSave(force = false) {
    const now = this.now();
    if (!force && this.savedAt && now - this.savedAt < SAVE_EVERY_MS) return;
    this.savedAt = now;
    await this.ledger.save();
  }

  dropIpc() {
    this.ipc?.close();
    this.ipc = null;
    this.sentBody = 'null';
    this.snapshot.discord = 'not connected';
  }

  async publish(presence) {
    if (this.stopping) return;
    const config = this.config.current();
    if (this.ipc && this.ipcClientId !== config.clientId) this.dropIpc();

    const body = JSON.stringify(presence);
    const now = this.now();
    if (!this.ipc) {
      // Nothing to show and no connection: nothing to do.
      if (presence === null || now < this.nextConnectAt) return;
      const ipc = this.createIpc(config.clientId);
      try {
        await ipc.connect();
      } catch (error) {
        this.nextConnectAt = now + RECONNECT_MS;
        this.report(error.message);
        return;
      }
      ipc.on('disconnect', () => {
        this.log('Discord disconnected');
        this.nextConnectAt = this.now() + RECONNECT_MS;
        this.dropIpc();
      });
      this.ipc = ipc;
      this.ipcClientId = config.clientId;
      this.sentBody = 'null';
      this.sentAt = 0;
      this.snapshot.discord = 'connected';
      this.lastProblem = '';
      this.log('connected to Discord');
    }

    const interval = Math.max(MIN_INTERVAL_MS, config.updateIntervalSeconds * 1000);
    if (body === this.sentBody || now - this.sentAt < interval) return;
    this.sentAt = now;
    try {
      await this.ipc.setActivity(presence);
      this.sentBody = body;
      this.lastProblem = '';
    } catch (error) {
      this.report(`presence update failed: ${error.message}`);
    }
  }

  async stop() {
    this.running = false;
    this.stopping = true;
    clearTimeout(this.timer);
    this.ledger.cancel();
    if (this.ipc?.connected) {
      try {
        await this.ipc.setActivity(null);
      } catch {
        // Discord clears the presence itself once the socket closes.
      }
    }
    this.dropIpc();
    try {
      await this.ledger.scanning;
      await this.maybeSave(true);
    } catch (error) {
      // A cache that cannot be written is rebuilt next start; never block shutdown on it.
      this.log(`usage cache not saved: ${error.message}`);
    }
  }
}
