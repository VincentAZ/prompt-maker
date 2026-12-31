import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { modelFile, saveModels } from '../lib/scene-models.js';
import { checkGLB, MAX_GLB } from '../public/studio3d-glb.js';
import { newScene } from '../public/studio3d-data.js';
import { validScenes } from '../lib/scenes.js';

const id = '1'.repeat(32);
function triangle(extra = {}) {
  const bin = Buffer.from(new Float32Array([0,0,0, 1,0,0, 0,1,0]).buffer);
  const data = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0,0,0], max: [1,1,0] }],
    buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteLength: bin.length }], ...extra,
  });
  const json = Buffer.from(data.padEnd(Math.ceil(data.length / 4) * 4));
  const words = (...values) => Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([words(0x46546c67, 2, 28 + json.length + bin.length, json.length, 0x4e4f534a), json, words(bin.length, 0x004e4942), bin]);
}
function scene() {
  const page = newScene(), item = page.items[0];
  delete item.body;
  Object.assign(item, { kind: 'model', model: id, name: 'Triangle' });
  return page;
}

test('GLB checks the envelope, embedded data, cycles and external references before loading', async () => {
  checkGLB(triangle());
  for (const field of [0, 4, 8, 12, 16]) {
    const broken = triangle();
    broken.writeUInt32LE(1, field);
    assert.throws(() => checkGLB(broken));
  }
  for (const uri of ['file.glb', '/texture.jpg', 'https://example.invalid/image.png', 'data:text/plain;base64,YQ==']) {
    assert.throws(() => checkGLB(triangle({ images: [{ uri }] })), /links/);
    assert.throws(() => checkGLB(triangle({ buffers: [{ uri }] })), /links/);
  }
  assert.throws(() => checkGLB(triangle({ nodes: [{ children: [0] }] })));
  assert.throws(() => checkGLB(triangle({ bufferViews: [{ buffer: 0, byteLength: 37 }] })));
  assert.throws(() => checkGLB(new Uint8Array(MAX_GLB + 1)), /60 MB/);
  const page = scene();
  assert(validScenes({ current: 0, pages: [page] }));
  for (const bad of ['../bad', 'glb', null, [id], id + '.glb']) {
    page.items[0].model = bad;
    assert(!validScenes({ current: 0, pages: [page] }));
  }
});

test('models use the scene revision, stay a month after the last page lets go and are taken by Delete everything', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'scene-model-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  process.env.PROMPT_MAKER_DATA = dir;
  const store = await import('../lib/store.js');
  await store.init();
  const folder = store.SCENE_MODELS_DIR, files = new Map([[id, triangle()]]);
  assert(store.knownInDataFolder('scene-models'));
  await assert.rejects(saveModels(folder, [scene()], files, async () => { throw new Error('save failed'); }, store.getScenes), /save failed/);
  assert.deepEqual(await fs.readdir(folder), []);
  const book = await store.getScenes();
  book.pages = [scene(), scene()];
  await assert.rejects(store.saveScenes(book), /missing/);
  const linked = triangle({ images: [{ uri: 'outside.jpg' }] });
  await assert.rejects(store.saveScenes(book, new Map([[id, linked]])), /links/);
  assert.deepEqual(await fs.readdir(folder), []);
  let saved = await store.saveScenes(book, files);
  await assert.rejects(store.saveScenes(book, files), /changed elsewhere/);
  assert.deepEqual(await fs.readFile(await modelFile(folder, id)), triangle());
  book.pages.pop();
  saved = await store.saveScenes({ ...book, ...saved });
  assert(await modelFile(folder, id));
  book.pages = [newScene()];
  saved = await store.saveScenes({ ...book, ...saved });
  assert(await modelFile(folder, id), 'the scene can still be brought back');
  const long = new Date(Date.now() - 40 * 864e5), at = await modelFile(folder, id);
  await fs.utimes(at, long, long);
  await store.init();
  assert(await modelFile(folder, id), 'an earlier version still has it');
  await store.forgetVersions('scene');
  await fs.utimes(at, long, long).catch(() => {});
  await store.init();
  assert.equal(await modelFile(folder, id), null, 'and gone after a month');
  await store.saveScenes({ ...book, ...saved, pages: [scene()] }, files);
  await store.deleteAllHistory();
  assert.deepEqual(await fs.readdir(folder), []);
  assert.deepEqual((await store.getScenes()).pages, [newScene()]);
  const pages = [scene()];
  await assert.rejects(saveModels(folder, pages, files, async () => { throw new Error('wipe failed'); }, async () => ({ pages })), /wipe failed/);
  assert(await modelFile(folder, id));
});
