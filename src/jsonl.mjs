import fs from 'node:fs/promises';
import path from 'node:path';

const CHUNK = 1 << 20;
const NEWLINE = 10;

/**
 * Calls `onLine(buffer)` for every complete line after `offset` and returns the new offset.
 * The buffer is only valid during the call. A trailing half-written line is left for next time.
 */
export async function readLines(file, offset, onLine) {
  const handle = await fs.open(file, 'r');
  try {
    const { size } = await handle.stat();
    let position = offset > size ? 0 : offset;
    let consumed = position;
    if (position >= size) return consumed;
    const chunk = Buffer.allocUnsafe(Math.min(CHUNK, size - position));
    let pending = [];
    while (position < size) {
      const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, size - position), position);
      if (!bytesRead) break;
      const view = chunk.subarray(0, bytesRead);
      let start = 0;
      let end = view.indexOf(NEWLINE, start);
      while (end !== -1) {
        const piece = view.subarray(start, end);
        const line = pending.length ? Buffer.concat([...pending, piece]) : piece;
        pending = [];
        if (line.length) onLine(line);
        start = end + 1;
        consumed = position + start;
        end = view.indexOf(NEWLINE, start);
      }
      if (start < bytesRead) pending.push(Buffer.from(view.subarray(start)));
      position += bytesRead;
    }
    return consumed;
  } finally {
    await handle.close();
  }
}

export function parseLine(line) {
  try {
    return JSON.parse(line.toString('utf8'));
  } catch {
    return null;
  }
}

/** Every .jsonl file below `dir`. Missing or unreadable folders are skipped. */
export async function listJsonl(dir, out = []) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await listJsonl(full, out);
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) out.push(full);
  }
  return out;
}
