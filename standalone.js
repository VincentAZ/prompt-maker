// Choose a separate profile BEFORE loading the shared store. The normal server,
// provider adapters, autostart and migrations never run in this preview.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import net from 'node:net';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

const win = process.platform === 'win32';
const base = win ? process.env.LOCALAPPDATA || os.homedir()
  : process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const root = path.resolve(process.env.PM_STANDALONE_HOME || path.join(base, 'prompt-maker-standalone'));
const port = Number(process.env.PM_STANDALONE_PORT ?? 5327);
process.env.PROMPT_MAKER_DATA = path.join(root, 'library');

function openPreview(url) {
  const open = win ? ['rundll32.exe', 'url.dll,FileProtocolHandler'] : ['xdg-open'];
  spawn(open[0], [...open.slice(1), url], { stdio: 'ignore', windowsHide: true })
    .on('error', () => console.log('Open ' + url + ' in your browser.')).unref();
}

async function start() {
  if (!['linux', 'win32'].includes(process.platform) || process.arch !== 'x64') throw new Error('This preview needs Windows or Linux on an x64 computer.');
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  // A named pipe or abstract socket disappears on exit, including after a crash.
  // Never let a second instance sweep another job or append to the same download.
  const profile = createHash('sha256').update(await fs.realpath(root)).digest('hex').slice(0, 32);
  const lock = net.createServer(socket => socket.destroy());
  lock.listen((win ? '\\\\.\\pipe\\' : '\0') + 'prompt-maker-' + profile);
  await once(lock, 'listening');
  lock.unref();
  const { listen } = await import('./lib/standalone/server.js');
  const server = await listen(root, port);
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  console.log('Prompt Maker standalone at ' + url);
  if (process.argv.includes('--open')) openPreview(url);
}

start().catch(async err => {
  if (err.code === 'EADDRINUSE' && process.argv.includes('--open') && port) {
    const url = 'http://127.0.0.1:' + port;
    const info = await fetch(url + '/api/standalone', { signal: AbortSignal.timeout(3000), redirect: 'error' })
      .then(r => r.ok && r.json()).catch(() => null);
    if (info?.version && info.machine && typeof info.ready === 'boolean') return openPreview(url);
  }
  console.error(err.code === 'EADDRINUSE' ? 'The preview profile or port is already in use. Check for an open Prompt Maker preview.' : err.message);
  process.exitCode = 1;
});
