import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { validSketchbook } from '../lib/sketches.js';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-sketches-'));
process.env.PROMPT_MAKER_DATA = path.join(tmp, 'data');
process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
const store = await import('../lib/store.js');
test.before(() => store.init());
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

const mark = { kind: 'rectangle', x: 2, y: 5, w: 20, h: 30, ink: '#123abc', weight: 4, fill: false, label: 'window' };
const page = { frame: 'landscape', items: [mark, { ...mark, kind: 'pen', points: [0, 0, 0.2, 1] }] };

test('the sketchbook accepts editable drawings and rejects broken geometry and missing pages', async () => {
  const book = await store.getSketches();
  assert.deepEqual(book.pages, [{ frame: 'square', items: [] }]);
  book.pages.push(page);
  book.current = 1;
  assert(validSketchbook(book));
  for (const item of [null, { kind: 'other' }, { ...mark, ink: 'url(x)' }, { ...mark, w: -1 }, { ...mark, label: 42 },
    { ...mark, data: 'extra' }, { ...mark, y: Infinity }, { ...mark, kind: 'pen', points: [0, 2] }, { ...mark, kind: 'pen', points: [1] }]) {
    assert(!validSketchbook({ current: 0, pages: [{ ...page, items: [item] }] }));
  }
  for (const bad of [{ current: 2 }, { pages: [] }, { pages: [page, { ...page, frame: 'huge' }] }]) {
    await assert.rejects(store.saveSketches({ ...book, ...bad }), { status: 400 });
  }
  const large = { ...page, items: Array(2000).fill(mark) };
  await assert.rejects(store.saveSketches({ ...book, pages: Array(25).fill(large) }), { status: 413 });
  const { revision } = await store.saveSketches(book);
  assert.deepEqual(await store.getSketches(), { ...book, revision });
  await assert.rejects(store.saveSketches(book), { status: 409 });
});

test('a sketch keeps which part of the paper is in the picture', async () => {
  const { revision } = await store.getSketches();
  const book = view => ({ revision, current: 0, pages: [{ frame: 'square', items: [], view }] });
  for (const view of [[0, 0, 0], [99, 0, 0], [2, 1e6, 0], [2, 0], 'all', [2, null, 0]]) await assert.rejects(store.saveSketches(book(view)), { status: 400 });
  await store.saveSketches(book([2.5, 100.25, -40]));
  assert.deepEqual((await store.getSketches()).pages[0].view, [2.5, 100.25, -40]);
});

test('Delete everything clears sketches, damaged copies and temporary saves, and blocks stale windows', async () => {
  for (const on of [false, true]) {
    const book = await store.getSketches();
    book.pages = [page];
    book.current = 0;
    Object.assign(book, await store.saveSketches(book));
    const file = path.join(store.DATA_DIR, 'sketches.json');
    for (const ext of ['.bak', '.damaged-1', '.abc.tmp']) await fs.copyFile(file, file + ext);
    const wipe = await import('../lib/wipe.js');
    wipe.setDodWipe(on);
    await store.deleteAllHistory();
    assert.deepEqual((await store.getSketches()).pages, [{ frame: 'square', items: [] }]);
    assert.deepEqual((await fs.readdir(store.DATA_DIR)).filter(n => n.startsWith('sketches.')), ['sketches.json']);
    await assert.rejects(store.saveSketches(book), { status: 409 });
  }
});
