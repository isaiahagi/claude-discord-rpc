#!/usr/bin/env node
import fs from 'node:fs';
import { ACTIVITIES } from './activity.mjs';
import { ConfigStore, resolvePaths } from './config.mjs';
import { listenForCommands, sendCommand, waitUntilStopped } from './control.mjs';
import { Daemon } from './daemon.mjs';
import { DiscordIPC } from './ipc.mjs';
import { assetFor } from './presence.mjs';
import { readSessions } from './sessions.mjs';

const MAX_LOG_BYTES = 512 * 1024;
const MODEL_BADGES = ['model_fable', 'model_opus', 'model_sonnet', 'model_haiku', 'model_other'];

const HELP = `claude-rpc: Discord Rich Presence for Claude Code

  start     run the presence (stays in the foreground)
  stop      stop a running presence
  status    show what a running presence is sending
  pause     hide the presence until "resume"
  resume    show it again
  preview   print what would be sent right now, without contacting Discord
  doctor    check Discord, session data and icon links
  set-assets <https url>   use icons hosted in that folder`;

function createLogger(file) {
  return (message) => {
    const line = `${new Date().toISOString()} ${message}\n`;
    if (process.stdout.isTTY) process.stdout.write(line);
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > MAX_LOG_BYTES) fs.renameSync(file, `${file}.old`);
      fs.appendFileSync(file, line);
    } catch {
      // Logging must never stop the presence.
    }
  };
}

async function start(paths) {
  fs.mkdirSync(paths.stateDir, { recursive: true });
  const log = createLogger(paths.logFile);
  const daemon = new Daemon(paths, { log });
  let server = null;
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    await daemon.stop();
    server?.close();
    log('stopped');
    process.exit(0);
  };
  server = await listenForCommands(paths.controlPipe, (command) => {
    if (command === 'stop') {
      setTimeout(shutdown, 50);
      return { ok: true };
    }
    if (command === 'status') return { ok: true, pid: process.pid, ...daemon.snapshot };
    return { ok: true };
  });
  if (!server) {
    console.log('claude-rpc is already running.');
    return;
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, shutdown);
  log(`started (pid ${process.pid})`);
  await daemon.start();
}

async function preview(paths) {
  const daemon = new Daemon(paths, { log: console.error });
  await daemon.ledger.load();
  const started = Date.now();
  await daemon.ledger.scan(paths.projectsDir);
  const result = await daemon.compute();
  console.log(JSON.stringify(result.presence, null, 2));
  console.error(
    `${result.sessions} live session(s); usage scan took ${((Date.now() - started) / 1000).toFixed(1)}s. Nothing was sent.`,
  );
}

async function doctor(paths) {
  const config = new ConfigStore(paths.configFile, console.log).current();
  let healthy = true;
  const check = (ok, text) => {
    healthy &&= ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
  };
  check(Number(process.versions.node.split('.')[0]) >= 20, `Node ${process.versions.node}`);
  check(fs.existsSync(paths.projectsDir), `transcripts at ${paths.projectsDir}`);
  const sessions = await readSessions(paths.sessionsDir, config);
  check(sessions.length > 0, `${sessions.length} live Claude Code session(s)`);

  const ipc = new DiscordIPC(config.clientId);
  try {
    await ipc.connect();
    check(true, 'Discord accepted the application id (presence not changed)');
  } catch (error) {
    check(false, error.message);
  } finally {
    ipc.close();
  }

  if (!config.assets.baseUrl) {
    console.log('note assets.baseUrl is empty, so icons need matching Developer Portal assets (not animated).');
  } else {
    const keys = [...Object.keys(ACTIVITIES), ...config.ranks.map((r) => r.icon), ...MODEL_BADGES];
    const broken = [];
    await Promise.all(
      keys.map(async (key) => {
        try {
          const response = await fetch(assetFor(key, config.assets), {
            method: 'HEAD',
            signal: AbortSignal.timeout(10_000),
          });
          if (!response.ok) broken.push(`${key} (${response.status})`);
        } catch (error) {
          broken.push(`${key} (${error.message})`);
        }
      }),
    );
    check(!broken.length, broken.length ? `unreachable icons: ${broken.join(', ')}` : `all ${keys.length} icon links load`);
  }
  process.exitCode = healthy ? 0 : 1;
}

function readUserConfig(file) {
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
}

const writeUserConfig = (file, config) => fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);

/** Point the icons at a hosted folder, keeping every other setting. */
function setAssets(paths, url) {
  if (url === undefined || (url !== '' && !/^https:\/\//i.test(url))) {
    console.log('Usage: set-assets https://host/folder/   (the folder holding the .gif files)');
    process.exitCode = 1;
    return;
  }
  const config = readUserConfig(paths.configFile);
  config.assets = { ...config.assets, baseUrl: url };
  writeUserConfig(paths.configFile, config);
  console.log(`Icon folder saved to ${paths.configFile}. A running presence picks it up by itself.`);
}

/**
 * Run by the installer. Settings files written before version 2 carry the old default
 * badge, "rank"; move those to "rotate" once. Later choices are left alone.
 */
function upgradeConfig(paths) {
  if (!fs.existsSync(paths.configFile)) return;
  const config = readUserConfig(paths.configFile);
  if (config.configVersion >= 2) return;
  if (config.smallImage === 'rank') {
    config.smallImage = 'rotate';
    console.log('Settings updated: the small badge now rotates between rank and model.');
  }
  config.configVersion = 2;
  writeUserConfig(paths.configFile, config);
}

async function main() {
  const paths = resolvePaths();
  const command = process.argv[2] ?? 'help';
  switch (command) {
    case 'start':
      await start(paths);
      break;
    case 'stop': {
      if (!(await sendCommand(paths.controlPipe, 'stop'))) {
        console.log('claude-rpc is not running.');
      } else if (await waitUntilStopped(paths.controlPipe)) {
        console.log('Stopped.');
      } else {
        console.log('claude-rpc did not stop in time.');
        process.exitCode = 1;
      }
      break;
    }
    case 'status': {
      const reply = await sendCommand(paths.controlPipe, 'status');
      console.log(reply ? JSON.stringify(reply, null, 2) : 'claude-rpc is not running.');
      break;
    }
    case 'pause':
      fs.mkdirSync(paths.stateDir, { recursive: true });
      fs.writeFileSync(paths.pauseFile, '');
      console.log('Presence hidden. Run "resume" to show it again.');
      break;
    case 'resume':
      fs.rmSync(paths.pauseFile, { force: true });
      console.log('Presence resumed.');
      break;
    case 'preview':
      await preview(paths);
      break;
    case 'doctor':
      await doctor(paths);
      break;
    case 'set-assets':
      setAssets(paths, process.argv[3]);
      break;
    case 'upgrade-config':
      upgradeConfig(paths);
      break;
    default:
      console.log(HELP);
  }
}

main().catch((error) => {
  console.error(error.stack ?? error.message);
  process.exit(1);
});
