import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const data = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-films-'));
process.env.PROMPT_MAKER_DATA = data;
const store = await import('../lib/store.js');
const { validFilms, emptyFilms } = await import('../lib/films.js');
await store.init();
test.after(() => fs.rm(data, { recursive: true, force: true }));
const clip = (id, start = 0, end = null) => ({ id, render: '0b6f-render', file: 'a_1.mp4', start, end });
const film = (id, title, ...clips) => ({ id, title, clips });
const put = async pages => { const { revision } = await store.getFilms(); return store.saveFilms({ revision, current: 0, pages }); };

test('a film is its clips in order, with where each starts and ends', () => {
  const book = film => ({ current: 0, pages: [film] });
  assert(validFilms(emptyFilms()));
  assert(validFilms(book(film('film000001', 'Mine', clip('clip000001', 1, 2.5), clip('clip000002')))));
  for (const bad of [{ start: -1 }, { start: 2, end: 1 }, { end: 0 }, { start: NaN }, { file: '../secret.mp4' }, { file: '' }, { render: 'a/b' }, { id: 'x' }, { words: 'a prompt' }]) {
    assert(!validFilms(book(film('film000001', '', { ...clip('clip000001'), ...bad }))), JSON.stringify(bad));
  }
  assert(!validFilms(book(film('film000001', '', clip('clip000001'), clip('clip000001')))), 'every clip its own name');
  assert(!validFilms(book(film('film000001', '', ...Array.from({ length: 61 }, (_, i) => clip(`clip${i + 1000000}`))))), 'sixty at most');
});

test('films are kept, an old window cannot put one back, and a deleted one can be brought back', async () => {
  await put([film('film000001', 'One', clip('clip000001')), film('film000002', 'Two', clip('clip000002', 1, 2))]);
  await assert.rejects(store.saveFilms({ revision: 'old', current: 0, pages: [film('film000003', '')] }), { status: 409 });
  await put([film('film000001', 'One', clip('clip000001'))]);
  const [v] = await store.listVersions('film');
  assert.deepEqual([v.id, v.deleted], ['film000002', true]);
  assert.deepEqual((await store.readVersion('film', v.name)).clips, [clip('clip000002', 1, 2)]);
  await store.deleteAllHistory();
  assert.deepEqual(await store.listVersions('film'), []);
  assert.deepEqual((await store.getFilms()).pages, emptyFilms().pages);
});
