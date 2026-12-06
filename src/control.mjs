// A local pipe that guarantees one daemon per user and lets the CLI talk to it.
import fs from 'node:fs';
import net from 'node:net';

/** Send a command to a running daemon. Resolves with its reply, or null if none is running. */
export function sendCommand(pipe, command, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const socket = net.createConnection(pipe);
    let reply = '';
    const finish = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(null));
    socket.on('connect', () => socket.write(`${command}\n`));
    socket.on('data', (chunk) => {
      reply += chunk;
    });
    socket.on('end', () => {
      try {
        resolve(JSON.parse(reply));
      } catch {
        resolve(null);
      }
    });
    socket.on('error', () => finish(null));
  });
}

/** Resolves true once no daemon answers on the pipe. */
export async function waitUntilStopped(pipe, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await sendCommand(pipe, 'ping', 1000))) return true;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}

/** Resolves with the server, or null when another daemon already owns the pipe. */
export async function listenForCommands(pipe, handle) {
  if (await sendCommand(pipe, 'ping', 1500)) return null;
  // Unix sockets leave a file behind after a crash.
  if (process.platform !== 'win32') fs.rmSync(pipe, { force: true });

  const server = net.createServer((socket) => {
    let input = '';
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      input += chunk;
      if (input.length > 256) socket.destroy();
      const newline = input.indexOf('\n');
      if (newline === -1) return;
      socket.end(JSON.stringify(handle(input.slice(0, newline).trim())));
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', (error) => (error.code === 'EADDRINUSE' ? resolve(null) : reject(error)));
    server.listen(pipe, () => resolve(server));
  });
}
