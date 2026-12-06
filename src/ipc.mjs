// Minimal client for the Discord desktop app's local IPC socket. No dependencies, no tokens:
// it only identifies the application id, and Discord applies it to whoever is signed in.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import path from 'node:path';

export const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const MAX_FRAME = 4 * 1024 * 1024;

export function encodeFrame(op, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const header = Buffer.alloc(8);
  header.writeUInt32LE(op, 0);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

export class FrameDecoder {
  #buffer = Buffer.alloc(0);

  push(chunk) {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    const frames = [];
    while (this.#buffer.length >= 8) {
      const op = this.#buffer.readUInt32LE(0);
      const length = this.#buffer.readUInt32LE(4);
      if (length > MAX_FRAME) throw new Error('oversized IPC frame');
      if (this.#buffer.length < 8 + length) break;
      const data = JSON.parse(this.#buffer.subarray(8, 8 + length).toString('utf8'));
      this.#buffer = this.#buffer.subarray(8 + length);
      frames.push({ op, data });
    }
    return frames;
  }
}

export function pipeCandidates(env = process.env) {
  if (env.CLAUDE_RPC_DISCORD_PIPE) return [env.CLAUDE_RPC_DISCORD_PIPE];
  const slots = Array.from({ length: 10 }, (_, i) => `discord-ipc-${i}`);
  if (process.platform === 'win32') return slots.map((slot) => `\\\\?\\pipe\\${slot}`);
  const base = env.XDG_RUNTIME_DIR || env.TMPDIR || env.TMP || env.TEMP || '/tmp';
  const folders = ['', 'app/com.discordapp.Discord', 'snap.discord'];
  return folders.flatMap((folder) => slots.map((slot) => path.join(base, folder, slot)));
}

const openSocket = (target) =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection(target);
    socket.once('connect', () => {
      socket.off('error', reject);
      resolve(socket);
    });
    socket.once('error', reject);
  });

export class DiscordIPC extends EventEmitter {
  constructor(clientId, { pipes = pipeCandidates(), timeoutMs = 10_000 } = {}) {
    super();
    this.clientId = clientId;
    this.pipes = pipes;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.connected = false;
    this.waiting = new Map();
  }

  async connect() {
    let socket = null;
    for (const target of this.pipes) {
      try {
        socket = await openSocket(target);
        break;
      } catch {
        // Try the next slot.
      }
    }
    if (!socket) throw new Error('Discord is not running (no IPC pipe found)');
    this.socket = socket;
    const decoder = new FrameDecoder();

    await new Promise((resolve, reject) => {
      const fail = (error) => {
        clearTimeout(timer);
        socket.destroy();
        reject(error);
      };
      const timer = setTimeout(() => fail(new Error('Discord handshake timed out')), this.timeoutMs);
      socket.on('error', fail);
      socket.on('close', () => {
        fail(new Error('Discord closed the connection'));
        this.#dropped();
      });
      socket.on('data', (chunk) => {
        let frames;
        try {
          frames = decoder.push(chunk);
        } catch (error) {
          fail(error);
          return;
        }
        for (const { op, data } of frames) {
          if (op === OP.PING) socket.write(encodeFrame(OP.PONG, data));
          else if (op === OP.CLOSE) fail(new Error(`Discord rejected the connection: ${data?.message ?? 'unknown'}`));
          else if (data?.evt === 'READY') {
            clearTimeout(timer);
            this.connected = true;
            resolve();
          } else this.#reply(data);
        }
      });
      socket.write(encodeFrame(OP.HANDSHAKE, { v: 1, client_id: this.clientId }));
    });
  }

  #reply(data) {
    const waiter = this.waiting.get(data?.nonce);
    if (!waiter) return;
    this.waiting.delete(data.nonce);
    clearTimeout(waiter.timer);
    if (data.evt === 'ERROR') waiter.reject(new Error(data.data?.message ?? 'Discord returned an error'));
    else waiter.resolve(data.data);
  }

  #dropped() {
    if (!this.connected) return;
    this.connected = false;
    for (const waiter of this.waiting.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('Discord disconnected'));
    }
    this.waiting.clear();
    this.emit('disconnect');
  }

  /** Pass null to clear the presence. Resolves with what Discord accepted. */
  setActivity(activity, pid = process.pid) {
    if (!this.connected) return Promise.reject(new Error('not connected'));
    const nonce = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(nonce);
        reject(new Error('Discord did not answer'));
      }, this.timeoutMs);
      this.waiting.set(nonce, { resolve, reject, timer });
      this.socket.write(encodeFrame(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid, activity }, nonce }));
    });
  }

  close() {
    this.connected = false;
    for (const waiter of this.waiting.values()) clearTimeout(waiter.timer);
    this.waiting.clear();
    this.socket?.end();
    this.socket?.destroy();
    this.socket = null;
  }
}
