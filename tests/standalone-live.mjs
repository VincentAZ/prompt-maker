// Slow, explicit integration test. Use a disposable profile with setup complete.
// It leaves two synthetic pictures in that profile for visual inspection.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readRecipe } from '../public/recipe.js';
import { createHash } from 'node:crypto';

assert(process.env.PM_STANDALONE_HOME, 'Use a clean PM_STANDALONE_HOME.');
const child = spawn(process.execPath, ['standalone.js'], { env: { ...process.env, PM_STANDALONE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
try {
  const [message] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(15000) });
  const base = String(message).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const get = async path => (await fetch(base + path)).json();
  const setup = await get('/api/standalone');
  assert(setup.ready, 'Complete setup first.');
  console.log('Renderer', setup.cuda ? 'CUDA' : 'CPU');
  const run = async body => {
    const start = Date.now();
    const res = await fetch(base + '/api/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(res.status, 200);
    let buf = '', deltas = 0, entry;
    for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
      const lines = (buf + part).split('\n');
      buf = lines.pop();
      for (const line of lines) {
        const ev = JSON.parse(line);
        if (ev.type === 'delta') { deltas++; continue; }
        console.log(((Date.now() - start) / 1000).toFixed(1), ev.type, ev.text ?? ev.step ?? '');
        if (ev.type === 'error') throw new Error(ev.message);
        if (ev.type === 'saved') entry = ev.entry;
      }
    }
    assert(entry);
    assert(body.recipe ? deltas === 0 : deltas > 1);
    const saved = (await get('/api/history')).find(e => e.id === entry.id);
    const render = saved.variations[0].renders[0];
    const png = await (await fetch(base + '/renders/' + render.files[0].file)).blob();
    const { native } = await readRecipe(png);
    assert.deepEqual(native, render.recipe);
    return { recipe: native, digest: createHash('sha256').update(Buffer.from(await png.arrayBuffer())).digest('hex') };
  };
  const original = await run({ theme: 'A red sailboat on a turquoise alpine lake beneath snowy peaks at sunrise', size: '512x512' });
  const replay = await run({ recipe: original.recipe });
  assert.deepEqual(replay.recipe, original.recipe);
  console.log('Replay matched recipe. Byte-identical PNG:', original.digest === replay.digest);
} finally {
  child.kill();
}
