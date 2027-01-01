import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { validScenes, emptyScenes } from '../lib/scenes.js';
import { STARTERS } from '../public/studio3d-starters.js';
import { changesOf, putTogether } from '../public/page-keeper.js';
import { freshItem, newScene, MAX_PAGES, MAX_MERGED_PAGES, SCENE_BYTES } from '../public/studio3d-data.js';
import { PROPS } from '../public/studio3d-props.js';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-scenes-'));
process.env.PROMPT_MAKER_DATA = path.join(tmp, 'data');
process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
const store = await import('../lib/store.js');
test.before(() => store.init());
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

test('only known objects, sound bodies and usable views can be saved', async () => {
  const book = emptyScenes(), page = book.pages[0], [person] = page.items;
  const chair = freshItem('c1', 'Chair', PROPS.find(p => p.id === 'dining-chair'));
  page.items.push(chair);
  assert(validScenes(book));
  const broken = [
    null, { version: 2 }, { name: ' ' }, { frame: ['portrait'] }, { frame: '__proto__' }, { png: 'data:' },
    { camera: { ...page.camera, fov: 0 } }, { camera: { ...page.camera, from: page.camera.target } },
    { light: { ...page.light, intensity: Infinity } }, { items: [person, person] }, { items: [null] },
    ...[{ scale: [0, 1, 1] }, { scale: [1, 2, 1] }, { position: [1, 2] }, { rotation: [0, NaN, 0] },
      { body: { ...person.body, turn: {} } }, { body: { ...person.body, seat: true } },
      { body: { ...person.body, hands: [['open'], 'fist'] } }, { body: { ...person.body, hands: ['fist', 'bad'] } },
      { id: '' }, { name: 'a'.repeat(81) }, { colour: 'red' }, { mesh: {} }].map(p => ({ items: [{ ...person, ...p }] })),
    { items: [{ ...chair, prop: 'unknown' }] }, { items: Array.from({ length: 101 }, (_, i) => ({ ...chair, id: String(i) })) },
  ];
  for (const bad of broken) assert(!validScenes({ ...book, pages: [bad && { ...page, ...bad }] }), JSON.stringify(bad)?.slice(0, 60));
  for (const bad of [{ pages: [] }, { pages: Array(MAX_MERGED_PAGES + 1).fill(page) }, { current: 1 }, { pages: [null] }]) {
    await assert.rejects(store.saveScenes({ ...book, ...bad }), { status: 400 });
  }
});

const nameless = book => ({ ...book, pages: book.pages.map(({ id, ...p }) => p) }); // eslint-disable-line no-unused-vars
test('saved scenes reopen, stale writes fail, and Delete everything clears scenes and their copies', async () => {
  const book = await store.getScenes();
  assert.deepEqual(book, emptyScenes());
  book.pages.push({ ...newScene(), name: 'Empty room', items: [] });
  book.current = 1;
  const { revision } = await store.saveScenes(book);
  assert.notEqual(revision, book.revision);
  const kept = await store.getScenes();
  assert.deepEqual(nameless(kept), JSON.parse(JSON.stringify({ ...book, revision })));
  assert.equal(new Set(kept.pages.map(p => p.id)).size, 2, 'every page has a name of its own');
  await assert.rejects(store.saveScenes(book), { status: 409 });
  const file = path.join(store.DATA_DIR, 'scenes.json');
  await fs.copyFile(file, file + '.damaged-1');
  await store.deleteAllHistory();
  const reset = await store.getScenes();
  assert.deepEqual(reset.pages, [JSON.parse(JSON.stringify(newScene()))]);
  assert.notEqual(reset.revision, revision);
  await assert.rejects(store.saveScenes({ ...book, revision }), { status: 409 });
  assert(!(await fs.readdir(store.DATA_DIR)).some(n => n.startsWith('scenes.json.')));
});

test('all ready scenes fit beside existing work and two full windows can still merge', async () => {
  const original = await store.getScenes();
  const pages = [...original.pages, ...STARTERS.map(s => s.page)];
  assert.ok(pages.length <= MAX_PAGES);
  while (pages.length < MAX_PAGES) pages.push(STARTERS[pages.length % STARTERS.length].page);
  await store.saveScenes({ ...original, current: pages.length - 1, pages });
  const kept = await store.getScenes();
  assert.equal(kept.current, 199);
  assert.deepEqual(nameless(kept).pages, pages);
  assert.equal(new Set(kept.pages.map(p => p.id)).size, MAX_PAGES);
  const other = kept.pages.map(p => ({ ...p, name: 'Second edit' }));
  const edits = kept.pages.map(p => ({ ...p, name: 'First edit' }));
  const merged = putTogether(other, changesOf(kept.pages, edits), MAX_MERGED_PAGES, true, SCENE_BYTES);
  assert.equal(merged.full, false);
  assert.equal(merged.pages.length, 2 * MAX_PAGES);
  await store.saveScenes({ ...kept, pages: merged.pages });
  const result = await store.getScenes();
  assert.equal(result.pages.filter(p => p.name === 'First edit').length, MAX_PAGES);
  assert.equal(result.pages.filter(p => p.name === 'Second edit').length, MAX_PAGES);
});
