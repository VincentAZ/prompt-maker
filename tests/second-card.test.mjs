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
const { status, connect, disconnect, connectAtStart } = await import('../lib/second-card.js');

test('the second graphics card: shown where its link is set up, connected, and brought up at the start', { skip: process.platform !== 'linux' }, async t => {
  let remote = {};
  const comfy = http.createServer((req, res) => res.end(JSON.stringify(req.url === '/duo/status' ? { remote } : {})));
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
  remote = { name: 'NVIDIA GeForce RTX 4090' };
  assert.equal((await status(settings)).card, 'NVIDIA GeForce RTX 4090');
  assert.equal((await status({ comfyUrl: 'http://127.0.0.1:9' })).card, '', 'ComfyUI off');
  await disconnect();
  assert.equal((await status(settings)).on, false);
});
