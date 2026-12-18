// Who gets a graphics card (lib/gpu.js): one piece of work at a time on this computer's card, and a render that a
// second graphics card (GPU Routing) can make by itself goes there when this card is taken. No ComfyUI, no LM
// Studio and no graphics card needed; nothing of yours is touched.
// Usage: node --test tests/gpu-lines.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-gpu-lines-'));
process.env.PROMPT_MAKER_DATA = path.join(tmp, 'session');
const { acquireGpu } = await import('../lib/gpu.js');
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

const settings = { lmStudioUrl: 'http://127.0.0.1:9', comfyUrl: 'http://127.0.0.1:9' }; // nothing answers there
const card = { name: 'RTX 4090' };
const settled = async promise => Promise.race([promise.then(() => true), delay(150).then(() => false)]);

test('a free card is taken without asking the second card', async () => {
  let asked = 0;
  const release = await acquireGpu('render', settings, { second: async () => { asked++; return card; } });
  assert.equal(asked, 0);
  assert.equal(release.second, undefined);
  release();
});

test('with this card taken, a render the second card can make goes there at once; one it cannot make waits', async () => {
  const first = await acquireGpu('render', settings);
  const second = await acquireGpu('render', settings, { second: async () => card });
  assert.deepEqual(second.second, card);
  const waits = acquireGpu('render', settings, { second: async () => null });
  assert.equal(await settled(waits), false);
  first();
  const third = await waits;
  assert.equal(third.second, undefined);
  second();
  third();
});

test('the second card makes one render at a time, in the order they came', async () => {
  const first = await acquireGpu('render', settings);
  const a = await acquireGpu('render', settings, { second: async () => card });
  const lines = [];
  const b = acquireGpu('render', settings, { second: async () => card, onStatus: (title, wait) => lines.push(Boolean(wait?.line)) });
  assert.equal(await settled(b), false);
  assert.deepEqual(lines, [true]);
  a();
  assert.deepEqual((await b).second, card);
  (await b)();
  first();
});

test('a second card that cannot be asked counts as none; the Brain never goes there', async () => {
  const first = await acquireGpu('render', settings);
  const waits = acquireGpu('render', settings, { second: async () => { throw new Error('no GPU Routing here'); } });
  const brain = acquireGpu('brain', settings, { second: async () => card });
  assert.equal(await settled(waits), false);
  assert.equal(await settled(brain), false);
  first();
  const took = promise => promise.then(release => { release(); return release.second; }); // each lets go as soon as it has the card
  assert.deepEqual(await Promise.all([took(waits), took(brain)]), [undefined, undefined]);
});
