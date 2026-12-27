import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { download, plan } from '../lib/standalone/setup.js';
import { weights, archives } from '../lib/standalone/catalog.js';
import { makeRecipe, validateRecipe, withRecipe } from '../lib/standalone/recipe.js';
import { readRecipe } from '../public/recipe.js';
import { testImageDataUrl } from '../lib/brains.js';

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-native-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

const payload = 'a small synthetic weight';
const asset = { url: 'https://example.invalid/weight', filename: 'weight', name: 'Test file',
  bytes: payload.length, sha256: createHash('sha256').update(payload).digest('hex') };
const opts = request => ({ request, progress: () => {}, signal: new AbortController().signal });

test('CPU and NVIDIA catalogs pin each artifact separately for both platforms', async t => {
  for (const platform of ['linux', 'win32']) for (const cuda of [true, false]) {
    const bins = archives(platform, cuda);
    assert.equal(bins.renderer.length, platform === 'win32' && cuda ? 2 : 1);
    for (const a of [...Object.values(weights), ...bins.brain, ...bins.renderer]) {
      assert.match(a.sha256, /^[a-f0-9]{64}$/);
      assert(a.bytes > 0);
      assert.match(a.url, /^https:\/\/(github.com|huggingface.co)\//);
      assert(!a.url.includes('/main/'));
      assert.equal(a.filename, path.basename(a.filename));
    }
  }
  const dir = await temp(t);
  const before = await plan(dir, false);
  assert(!before.info.ready);
  assert(before.info.bytes > 22e9);
  await fs.writeFile(path.join(dir, weights.brain.filename + '.part'), 'abc');
  assert.equal((await plan(dir, false)).info.bytes, before.info.bytes - 3);
});

test('resume checks the prefix, byte range and final digest, and reuses a verified archive', async t => {
  const dir = await temp(t);
  const file = path.join(dir, asset.filename);
  await fs.writeFile(file + '.part', payload.slice(0, 5));
  await download(asset, dir, opts(async (url, { headers }) => {
    assert.equal(url, asset.url);
    assert.equal(headers.Range, 'bytes=5-');
    return new Response(payload.slice(5), { status: 206, headers: { 'Content-Range': 'bytes 5-' + (payload.length - 1) + '/' + payload.length } });
  }));
  assert.equal(await fs.readFile(file, 'utf8'), payload);
  await download(asset, dir, opts(() => assert.fail('should not re-download')));
  assert.equal(await fs.readFile(file, 'utf8'), payload);
});

test('ignore broken ranges, safely restart a 200 response, and never publish corrupt or truncated files', async t => {
  const dir = await temp(t);
  const file = path.join(dir, asset.filename);
  const run = response => download(asset, dir, opts(async () => response));
  await assert.rejects(run(new Response('partial')), /interrupted/);
  await assert.rejects(run(new Response('wrong', { status: 206 })), /HTTP 206/);
  assert.equal(await fs.readFile(file + '.part', 'utf8'), 'partial');
  await assert.rejects(run(new Response('x'.repeat(asset.bytes))), /file check/);
  assert.deepEqual(await fs.readdir(dir), []);
  await fs.writeFile(file + '.part', 'partial');
  await run(new Response(payload));
  assert.equal(await fs.readFile(file, 'utf8'), payload);
});

test('native recipe keeps Unicode and seed zero through PNG export, rejects unknown operations and corrupt images', async () => {
  const recipe = makeRecipe('手描き 🍐', '512x512', 0);
  const png = Buffer.from(testImageDataUrl(512, 512).split(',')[1], 'base64');
  const exported = withRecipe(png, recipe);
  assert.deepEqual((await readRecipe(new Blob([exported]))).native, recipe);
  assert.throws(() => withRecipe(png.subarray(0, -1), recipe), /incomplete/);
  assert.throws(() => withRecipe(png, { ...recipe, size: '768x512' }), /incomplete/);
  const broken = Buffer.from(png);
  broken[48] ^= 1;
  assert.throws(() => withRecipe(broken, recipe), /incomplete/);
  for (const extra of [{ seed: -1 }, { seed: '4' }, { prompt: '<lora:example:1>' }, { size: '4096x4096' },
    { steps: 0 }, { engine: 'other' }, { prompt: '' }, { script: 'unsupported' }, { graph: {} }]) {
    assert.throws(() => validateRecipe({ ...recipe, ...extra }));
  }
});

test('isolated startup ignores the regular profile, blocks legacy routes, protects files and clears only stale job folders', async t => {
  const dir = await temp(t);
  const appRoot = path.resolve(import.meta.dirname, '..');
  const env = { ...process.env, PM_STANDALONE_PORT: '0', PM_STANDALONE_HOME: dir, PROMPT_MAKER_DATA: path.join(dir, 'regular') };
  const stale = path.join(dir, 'library', 'making-ABCDE1');
  await fs.mkdir(stale, { recursive: true });
  await fs.writeFile(path.join(stale, 'prompt.txt'), 'sample');
  await fs.mkdir(path.join(dir, 'library', 'making-other-work'));
  const child = spawn(process.execPath, ['standalone.js'], { cwd: appRoot, env, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const [msg] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(12000) });
    const base = String(msg).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    const get = (p, init) => fetch(base + p, init);
    assert.equal((await get('/')).status, 200);
    const link = { headers: { 'Sec-Fetch-Site': 'cross-site' } };
    assert.equal((await get('/', link)).status, 200);
    assert.equal((await get('/api/history', link)).status, 403);
    assert.deepEqual(await (await get('/api/history')).json(), []);
    assert.equal((await get('/api/history', { headers: { Origin: 'https://example.invalid' } })).status, 403);
    for (const route of ['/api/settings', '/api/services', '/api/lmstudio', '/api/comfy', '/app.js', '/runtime/backend', '/library/history.json']) {
      assert.equal((await get(route)).status, 404);
    }
    const res = await get('/api/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.match(await res.text(), /Finish setup/);
    await assert.rejects(fs.access(env.PROMPT_MAKER_DATA));
    await assert.rejects(fs.access(stale));
    await fs.access(path.join(dir, 'library', 'making-other-work'));
    const second = spawn(process.execPath, ['standalone.js'], { cwd: appRoot, env, stdio: 'ignore' });
    try {
      const [code] = await once(second, 'exit', { signal: AbortSignal.timeout(8000) });
      assert.equal(code, 1);
    } finally { second.kill(); }
  } finally {
    if (child.exitCode === null && !child.signalCode) { child.kill(); await once(child, 'exit'); }
  }
});
