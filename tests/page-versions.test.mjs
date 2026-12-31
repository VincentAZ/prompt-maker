import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const data = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-versions-'));
process.env.PROMPT_MAKER_DATA = data;
const store = await import('../lib/store.js');
const { pageVersions, ownNames } = await import('../lib/page-versions.js');
const { newPose } = await import('../public/pose-figure.js');
const { newScene } = await import('../public/studio3d-data.js');
await store.init();
test.after(() => fs.rm(data, { recursive: true, force: true }));
const mark = label => ({ kind: 'rectangle', x: 2, y: 5, w: 20, h: 30, ink: '#123abc', weight: 4, fill: false, label });
const sketch = (id, ...labels) => ({ id, frame: 'square', items: labels.map(mark) });
const put = async pages => { const { revision } = await store.getSketches(); return store.saveSketches({ revision, current: 0, pages }); };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('a changed page keeps how it was, a deleted one can come back', async () => {
  const one = sketch('page000001', 'a', 'b', 'c', 'd'), two = sketch('page000002', 'x');
  await put([one, two]);
  assert.deepEqual((await store.listVersions('sketch')).length, 0, 'nothing has changed yet');
  await put([sketch('page000001', 'a', 'b', 'c', 'd', 'e'), two]);
  await put([sketch('page000001', 'a', 'b', 'c', 'd', 'e', 'f'), two]);
  let list = await store.listVersions('sketch');
  assert.equal(list.length, 1, 'one while someone is at it: Undo has the steps between');
  assert.deepEqual([list[0].id, list[0].deleted], ['page000001', false]);
  assert.deepEqual(await store.readVersion('sketch', list[0].name), one);
  // Cleared by accident: kept, however soon after.
  await put([sketch('page000001'), two]);
  list = await store.listVersions('sketch');
  assert.equal(list.length, 2);
  assert.equal((await store.readVersion('sketch', list[0].name)).items.length, 6);
  // Deleted.
  await put([sketch('page000001')]);
  [list] = [await store.listVersions('sketch')];
  assert.deepEqual([list[0].id, list[0].deleted], ['page000002', true]);
  await put([sketch('page000001'), await store.readVersion('sketch', list[0].name)]);
  assert.deepEqual((await store.getSketches()).pages[1], two);
});

test('poses and scenes too; an untouched new page leaves nothing', async () => {
  const pose = { ...newPose(), id: 'pose000001' }, scene = { ...newScene(), id: 'scene00001' };
  let { revision } = await store.savePoses({ ...await store.getPoses(), pages: [pose, { ...pose, id: 'pose000002', floor: false }] });
  await store.savePoses({ revision, current: 0, pages: [{ ...newPose(), id: 'pose000003' }] });
  assert.deepEqual((await store.listVersions('pose')).map(v => [v.id, v.deleted]), [['pose000002', true]]);
  ({ revision } = await store.saveScenes({ ...await store.getScenes(), pages: [scene, { ...scene, id: 'scene00002', name: 'Café' }] }));
  await store.saveScenes({ revision, current: 0, pages: [{ ...newScene(), id: 'scene00003' }] });
  const [v] = await store.listVersions('scene');
  assert.equal((await store.readVersion('scene', v.name)).name, 'Café');
  for (const bad of ['../../settings.json', 'sketch.x', '', v.name.replace('scene', 'pose')]) await assert.rejects(store.readVersion('scene', bad), { status: 404 });
  await assert.rejects(store.listVersions('nope'), { status: 404 });
});

test('a deleted sketch comes back with its photo; Delete for good takes both', async () => {
  const file = await store.saveSketchPicture(Readable.from([png])), pictures = () => fs.readdir(path.join(data, 'sketch-pictures'));
  const withPhoto = { id: 'photo00001', frame: 'square', items: [{ ...mark(''), kind: 'picture', file }] };
  await put([sketch('page000001', 'a'), withPhoto]);
  await put([sketch('page000001', 'a')]);
  const [v] = await store.listVersions('sketch');
  assert.equal(v.id, 'photo00001');
  const long = new Date(Date.now() - 40 * 864e5);
  await fs.utimes(path.join(data, 'sketch-pictures', file), long, long);
  await store.sweepOrphans();
  assert.deepEqual(await pictures(), [file], 'the deleted sketch still needs it');
  assert.deepEqual((await put([sketch('page000001', 'a'), await store.readVersion('sketch', v.name)])).missing, []);
  await put([sketch('page000001', 'a')]);
  assert.equal((await store.forgetVersions('sketch', { ids: ['photo00001'] })).gone, 2);
  assert.deepEqual(await pictures(), []);
  assert(!(await store.listVersions('sketch')).some(x => x.id === 'photo00001'));
});

test('a month, and no more room than there is', async () => {
  const dir = await fs.mkdtemp(path.join(data, 'v-')), day = 864e5;
  const file = (id, age, why = 'v') => path.join(dir, `sketch.${id}.${Date.now() - age}.${why}.json`);
  for (let i = 1; i <= 25; i++) await fs.writeFile(file('page000001', i * 36e5), '{}');
  await fs.writeFile(file('page000002', 31 * day, 'd'), '{}');
  await fs.writeFile(file('page000003', 29 * day, 'd'), '{}');
  await fs.writeFile(path.join(dir, 'note.txt'), 'not one of ours');
  const some = pageVersions(dir);
  await some.noteSave('sketch', [sketch('page000001', 'a')], [], () => false);
  await some.tidy();
  const list = await some.list('sketch');
  assert(list.filter(v => v.id === 'page000001').length >= 22, 'one an hour stays');
  assert(list[0].deleted);
  assert.deepEqual(list.filter(v => v.id !== 'page000001').map(v => v.id), ['page000003']);
  const tight = pageVersions(dir, { room: 10 });
  await tight.tidy();
  assert((await tight.list('sketch')).length <= 5);
});

test('Delete everything takes them, and says so to a window that was open before', async () => {
  await put([sketch('page000001', 'a'), sketch('page000009', 'b')]);
  await put([sketch('page000001', 'a')]);
  const { epoch } = await store.getSketches();
  await store.deleteAllHistory();
  for (const kind of ['sketch', 'pose', 'scene', 'film']) assert.deepEqual(await store.listVersions(kind), []);
  assert.deepEqual(await fs.readdir(path.join(data, 'page-versions')), []);
  const now = await store.getSketches();
  assert(now.epoch && now.epoch !== epoch);
  await put([sketch('page000001', 'a')]);
  assert.equal((await store.getSketches()).epoch, now.epoch, 'and it stays the same after a save');
});

test('every page keeps a name of its own, whatever an older window sends', () => {
  const [a, b] = [sketch('page00000a', 'a'), sketch('page00000b', 'b')], bare = ({ id, ...p }) => p; // eslint-disable-line no-unused-vars
  assert.equal(ownNames([a, b], [a, b])[0], a, 'nothing to do');
  const copied = ownNames([a, b, a], [a, b]);
  assert.equal(copied[0].id, a.id);
  assert.equal(new Set(copied.map(p => p.id)).size, 3, 'a copy gets its own');
  assert.deepEqual(ownNames([bare(b), bare(a)], [a, b]).map(p => p.id), [b.id, a.id], 'known by what is on it');
  assert.deepEqual(ownNames([bare(a), { ...bare(b), frame: 'wide' }], [a, b]).map(p => p.id), [a.id, b.id], 'and by its place');
  assert(ownNames([a, bare(sketch('', 'new'))], [a])[1].id);
});

test('an hour as it came, then one an hour, then one a day', async () => {
  const dir = await fs.mkdtemp(path.join(data, 'thin-')), min = 6e4, now = Date.now();
  const at = age => path.join(dir, `pose.page000001.${now - age}.v.json`);
  for (let i = 1; i <= 15; i++) await fs.writeFile(at(i * 4 * min), '{}');
  for (let i = 0; i < 30; i++) await fs.writeFile(at(26 * 60 * min + i * 10 * min), '{}');
  const kept = pageVersions(dir);
  await kept.noteSave('pose', [{ id: 'page000001', people: [1, 2, 3] }], [{ id: 'page000001', people: [1] }], () => false);
  const ages = (await kept.list('pose')).map(v => now - v.at);
  assert(ages.filter(a => a < 60 * min).length >= 15, 'the last hour is all there');
  const old = ages.filter(a => a > 25 * 60 * min).length;
  assert(old >= 1 && old <= 2, `one a day: ${old}`);
});

test('emptied first and then deleted: what was on it can come back', async () => {
  const film = (...clips) => ({ id: 'film000009', title: '', clips }), clip = { id: 'clip000001', render: 'r', file: 'a.mp4', start: 0, end: null };
  const save = async pages => store.saveFilms({ revision: (await store.getFilms()).revision, current: 0, pages });
  const other = { id: 'film000008', title: 'Other', clips: [] };
  await save([other, film(clip)]);
  await save([other, film()]);
  await save([other]);
  const [v] = await store.listVersions('film');
  assert.deepEqual([v.id, v.deleted], ['film000009', true]);
  assert.deepEqual((await store.readVersion('film', v.name)).clips, [clip]);
  // Deleted with a change the server never got.
  await store.noteDeleted('film', film(clip, { ...clip, id: 'clip000002' }));
  const [last] = await store.listVersions('film');
  assert.equal((await store.readVersion('film', last.name)).clips.length, 2);
  await assert.rejects(store.noteDeleted('film', { id: 'film000009', title: 3 }), { status: 400 });
  const { length } = await store.listVersions('film');
  await store.noteDeleted('film', { ...other, title: 'not deleted at all' });
  assert.equal((await store.listVersions('film')).length, length);
});

test('what was on its way when everything was deleted is not kept', async () => {
  const since = store.timesErased();
  await store.addHistory({ since, theme: 'made in time', variations: [] });
  await store.deleteAllHistory();
  await assert.rejects(store.addHistory({ since, theme: 'too late', variations: [] }), { status: 409 });
  assert.deepEqual(await store.listHistory(), []);
});
