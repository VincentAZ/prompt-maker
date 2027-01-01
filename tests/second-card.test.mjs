import { sandbox } from './isolate.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

// A stand-in for systemctl with one link service, which is up while the file "on" exists.
const on = path.join(sandbox, 'on'), unit = path.join(sandbox, 'unit'), bin = path.join(sandbox, 'systemctl');
await fs.writeFile(bin, `#!/bin/sh
case "$*" in
  *list-unit-files*) [ -f ${JSON.stringify(unit)} ] && echo "gpu4090-link.service disabled enabled" ;;
  "--user start gpu4090-link.service") touch ${JSON.stringify(on)} ;;
  "--user stop gpu4090-link.service") rm -f ${JSON.stringify(on)} ;;
  "--user is-active gpu4090-link.service") if [ -f ${JSON.stringify(on)} ]; then echo active; else echo inactive; exit 3; fi ;;
  *) echo "unexpected: $*"; exit 1 ;;
esac
`, { mode: 0o755 });
process.env.SYSTEMCTL_BIN = bin;
const nmcli = path.join(sandbox, 'nmcli'), cable = path.join(sandbox, 'cable');
await fs.writeFile(nmcli, `#!/bin/sh
echo GENERAL.CONNECTION:Office
echo WIRED-PROPERTIES.CARRIER:on
echo GENERAL.CONNECTION:GPU4090 Direct
if [ -f ${JSON.stringify(cable)} ]; then echo WIRED-PROPERTIES.CARRIER:on; else echo WIRED-PROPERTIES.CARRIER:off; fi
`, { mode: 0o755 });
process.env.PM_NMCLI_BIN = nmcli;
process.env.PM_GPU_WORKER_PORT = '0';
const { status, connect, disconnect, connectAtStart } = await import('../lib/second-card.js');

test('the second graphics card: shown where its link is set up, connected, and brought up at the start', { skip: process.platform !== 'linux' }, async t => {
  let remote = {}, mode = 'auto';
  const comfy = http.createServer((req, res) => res.end(JSON.stringify(req.url === '/duo/status' ? { remote, mode } : {})));
  await new Promise(r => comfy.listen(0, '127.0.0.1', r));
  t.after(() => comfy.close());
  const settings = { comfyUrl: `http://127.0.0.1:${comfy.address().port}` };

  assert.equal(await status(settings), null, 'no link on this computer: nothing to show');
  assert.equal(await connectAtStart(settings), false);
  await assert.rejects(connect(), { status: 400 });

  await fs.writeFile(unit, '');
  assert.deepEqual(await status(settings), { on: false, card: '', autostart: true });
  assert.equal(await connectAtStart({ ...settings, secondCardAutostart: false }), false, 'unticked: stays off');
  assert.equal((await status(settings)).on, false);
  assert.equal(await connectAtStart(settings), true);
  assert.deepEqual(await status(settings), { on: true, card: '', autostart: true }, 'on, the other computer not seen yet');
  await fs.writeFile(cable, '');
  const waiting = { on: true, card: '', autostart: true, cable: true };
  assert.deepEqual(await status(settings), waiting, 'a live cable alone cannot render');
  let devices = [{ name: 'cpu', type: 'cpu' }, { name: 'cuda:0 NVIDIA RTX 6000 : cudaMallocAsync' }];
  const worker = http.createServer((req, res) => res.end(JSON.stringify(req.url === '/system_stats' ? { devices } : {})));
  await new Promise(r => worker.listen(0, '127.0.0.1', r));
  t.after(() => worker.close());
  process.env.PM_GPU_WORKER_PORT = String(worker.address().port);
  assert.deepEqual(await status(settings), waiting, 'a different card on the same port does not count');
  devices = [{ name: 'cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync' }];
  assert.deepEqual(await status({ comfyUrl: `http://127.0.0.1:${worker.address().port}` }), waiting, 'the primary cannot double as the worker');
  assert.deepEqual(await status(settings), { ...waiting, worker: 'NVIDIA GeForce RTX 4090' }, 'worker is up, still waiting for GPU Routing');
  remote = { name: 'NVIDIA GeForce RTX 4090' };
  assert.deepEqual(await status(settings), { on: true, card: remote.name, autostart: true }, 'ready only when the router sees it');
  mode = 'local';
  assert.deepEqual(await status(settings), { on: true, card: '', autostart: true, worker: remote.name, paused: true }, 'local-only routing cannot use the connected worker');
  mode = 'auto';
  remote.other = null;
  assert.deepEqual(await status(settings), { on: true, card: '', autostart: true, worker: remote.name, checkingMemory: true }, 'worker memory still unknown');
  remote.other = 0;
  assert.equal((await status(settings)).card, remote.name, 'zero memory in use is a valid reading');
  assert.equal((await status({ comfyUrl: 'http://127.0.0.1:9' })).card, '', 'ComfyUI off');
  await disconnect();
  assert.equal((await status(settings)).on, false);
});
