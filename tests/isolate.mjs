// Import first, before any module captures the data directory or user home.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const preload = ['--import', import.meta.url + '?server'];
const child = new URL(import.meta.url).search === '?server';
const reserved = [5317, 5327, 8188, 1234];
export const sandbox = child ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'pm-test-home-'));
if (child) {
  const relative = path.relative(os.tmpdir(), path.resolve(process.env.PROMPT_MAKER_DATA));
  if (!/^pm-[\w-]+$/.test(relative.split(path.sep)[0])) throw new Error('Test server needs a temporary profile.');
  safePort(process.env.PORT);
  // Model an unused version 1 port without opening a socket. The
  // independent Socket.connect guard below still blocks every live port.
  const connect = net.createConnection;
  net.createConnection = function(options,...args) {
    if (options?.host !== '127.0.0.1' || options?.port !== 5317) return connect.call(this,options,...args);
    const socket = Object.assign(new EventEmitter(),{setTimeout(){},destroy(){}});
    queueMicrotask(()=>socket.emit('error',Object.assign(new Error('isolated'),{code:'ECONNREFUSED'})));
    return socket;
  };
} else {
  for (const key of Object.keys(process.env)) if (key.endsWith('STUDIO_HOME')) delete process.env[key];
  const local = part => path.join(sandbox, part);
  for (const dir of ['home', 'data']) fs.mkdirSync(local(dir));
  Object.assign(process.env, {
    PROMPT_MAKER_ELEVENLABS: 'http://127.0.0.1:9', PROMPT_MAKER_DATA: local('data'), HOME: local('home'), USERPROFILE: local('home'),
    XDG_CONFIG_HOME: local('config'), XDG_DATA_HOME: local('share'), XDG_CACHE_HOME: local('cache'),
    APPDATA: local('roaming'), LOCALAPPDATA: local('local'),
    PM_RAM_DIR: local('ram'), PM_DESKTOP_DIR: local('desktop'),
    PM_PROCESS_LIST: local('no-processes'), SYSTEMCTL_BIN: local('no-systemctl'), SYSTEMD_RUN_BIN: local('no-systemd-run'),
    // An update check or a saved computer must never use the workstation's
    // Git remote or login. Individual fixtures can supply their own binaries.
    PM_GIT_BIN: local('no-git'), GIT_ALLOW_PROTOCOL: '', GIT_SSH_COMMAND: 'false',
    PM_SSH_BIN: local('no-ssh'), PM_RSYNC_BIN: local('no-rsync'),
    HOST: '127.0.0.1', PM_NO_FIRST_SETUP: '1',
  });
  process.on('exit', () => {
    try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* a browser may still be exiting */ }
  });
}

// A damaged settings file can restore live defaults. Block those connections
// in test processes and in every test studio, including on restart.
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const port = typeof first === 'object' ? first?.port : first;
  if (reserved.includes(Number(port))) throw new Error('Live service port blocked in tests.');
  return connect.apply(this, args);
};

export function safePort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || reserved.includes(port)) {
    throw new Error('Use an isolated test port.');
  }
  return port;
}
export function testUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.href !== url.origin + '/') throw new Error('Expected a loopback test URL.');
  safePort(url.port);
  return url.origin;
}

// Distinct ephemeral ports for simultaneous worktrees. Explicit overrides must also be free.
const used = new Set();
export async function testPort(value) {
  for (;;) {
    const probe = net.createServer();
    const wanted = value ? safePort(value) : (process.env.PM_TEST_RANGE === '47000' ? 47000 : 46000) + Math.floor(Math.random() * 1000);
    try {
      await new Promise((resolve, reject) => probe.once('error', reject).listen(wanted, '127.0.0.1', resolve));
    } catch (err) { if (!value && err.code === 'EADDRINUSE') continue; throw err; }
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    if (used.has(port)) {
      if (value) throw new Error('Duplicate test port.');
      continue;
    }
    used.add(port);
    return safePort(port);
  }
}
