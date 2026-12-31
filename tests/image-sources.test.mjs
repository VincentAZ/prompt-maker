import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const data = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-sources-'));
process.env.PROMPT_MAKER_DATA = data;
const store = await import('../lib/store.js');
const { newPose } = await import('../public/pose-figure.js');
await store.init();
test.after(() => fs.rm(data, { recursive: true, force: true }));
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const list = dir => fs.readdir(path.join(data, dir));
const picture = async () => store.saveSketchPicture((async function* () { yield Buffer.from(png.split(',')[1], 'base64'); })());
const sketch = (file, extra = []) => ({ frame: 'square', items: [...(file ? [{ ...{ kind: 'rectangle', x: 2, y: 5, w: 20, h: 30, ink: '#123abc', weight: 4, fill: false, label: 'window' }, kind: 'picture', file }] : []), ...extra] });
const save = async pages => { const { revision } = await store.getSketches(); return store.saveSketches({ revision, current: 0, pages }); };

test('a picture keeps the page it was drawn from; two pages that look the same never share one', async () => {
  const pose = newPose(), other = { ...newPose(), floor: !pose.floor };
  const plain = await store.saveImage(png), a = await store.saveImage(png, { kind: 'pose', page: pose, words: 'standing', path: '/etc' }), b = await store.saveImage(png, { kind: 'pose', page: other });
  assert.equal(new Set([plain, a, b]).size, 3);
  assert.deepEqual(await store.imageSource(a), { kind: 'pose', page: pose, words: 'standing' });
  assert.deepEqual((await store.imageSource(b)).page, other);
  assert.equal(await store.imageSource(plain), null);
  assert.equal(await store.imageSource('../settings.json'), null);
  assert.equal(await store.saveImage(png, { kind: 'pose', page: pose, words: 'standing' }), a, 'the same one again');
  assert.equal(await store.saveImage(png, { kind: 'pose', page: { nonsense: 1 } }), plain, 'a page that is not whole is left out, the picture is still kept');
  assert.equal((await store.imageSourceKinds())[a], 'pose');
  assert.equal(await store.deleteImageIfUnused(a), true);
  assert.equal(await store.imageSource(a), null, 'it goes with its picture');
  assert.deepEqual(await list('image-sources'), [`${b}.json`]);
});
test('a sketch behind a finished picture keeps the photos in it until that picture goes', async () => {
  const photo = await picture();
  const saved = await save([sketch(photo)]);
  assert.deepEqual(saved.missing, []);
  const made = await store.saveImage(png, { kind: 'sketch', page: sketch(photo) });
  await save([sketch(null)]);
  assert.deepEqual(await list('sketch-pictures'), [photo], 'deleted from the sketch, still needed by the picture');
  assert.equal(await store.deleteImageIfUnused(made), true);
  const at = path.join(data, 'sketch-pictures', photo), long = new Date(Date.now() - 40 * 864e5);
  await store.sweepOrphans();
  assert.deepEqual(await list('sketch-pictures'), [photo], 'the sketch it came from can still be brought back');
  await fs.utimes(at, long, long);
  await store.sweepOrphans();
  assert.deepEqual(await list('sketch-pictures'), [photo], 'its earlier version still has it');
  await store.forgetVersions('sketch');
  await fs.utimes(at, long, long).catch(() => {});
  await store.sweepOrphans();
  assert.deepEqual(await list('sketch-pictures'), [], 'and gone after a month without use');
  // While a sketch still has it, it stays.
  await save([sketch(await picture())]);
  const again = await store.saveImage(png, { kind: 'sketch', page: sketch(photo) });
  await store.deleteImageIfUnused(again);
  assert.deepEqual(await list('sketch-pictures'), [photo]);
});
test('a take that is deleted takes its page along, one that shares the picture keeps it', async () => {
  const image = await store.saveImage(png, { kind: 'pose', page: newPose(), words: 'x' });
  const add = () => store.addHistory({ modelId: 'm', theme: 't', imageFile: image, variations: [{ versions: [{ text: 'a' }] }] });
  const one = await add(), two = await add();
  await store.deleteHistory(one.id);
  assert(await store.imageSource(image));
  await store.deleteHistory(two.id);
  assert.equal(await store.imageSource(image), null);
});
test('Delete everything takes the pages too', async () => {
  const image = await store.saveImage(png, { kind: 'pose', page: newPose() });
  assert(await store.imageSource(image));
  await store.deleteAllHistory();
  assert.deepEqual(await list('image-sources'), []);
  assert.deepEqual(await store.imageSourceKinds(), {});
});

test('nothing is deleted as unused while a page can’t be read, and a damaged book of scenes takes no models along', async () => {
  const photo = await picture();
  await save([sketch(photo)]);
  const made = await store.saveImage(png, { kind: 'sketch', page: sketch(photo) });
  const file = path.join(data, 'image-sources', `${made}.json`), good = await fs.readFile(file);
  await fs.writeFile(file, '{ cut sho');
  const fresh = await import(`../lib/image-sources.js?again`);
  await assert.rejects(fresh.imageSources(path.join(data, 'image-sources')).uses('pictures'));
  await fs.writeFile(file, good);
  assert((await fresh.imageSources(path.join(data, 'image-sources')).uses('pictures')).has(photo), 'and asked again, it knows');
  // Another ending is another picture: it doesn't take this one's page.
  await store.deleteImageIfUnused(made.replace('.png', '.jpg'));
  assert(await store.imageSource(made));
  // Models: one in the scenes, set aside as damaged, and a picture deleted then.
  const { newScene } = await import('../public/studio3d-data.js');
  const staged = await store.saveImage(png, { kind: 'scene', page: newScene() });
  assert.equal((await store.imageSource(staged)).as, 'picture');
  await fs.writeFile(path.join(data, 'scene-models', `${'a'.repeat(32)}.glb`), 'x');
  await fs.writeFile(path.join(data, 'scenes.json'), '{ cut sho');
  await store.deleteImageIfUnused(staged);
  assert.deepEqual(await list('scene-models'), [`${'a'.repeat(32)}.glb`]);
  await store.deleteImageIfUnused(made);
});
test('a page whose photo or model isn’t here is not kept, and the same picture again is never written over', async () => {
  const gone = await store.saveImage(png, { kind: 'sketch', page: sketch('0123456789abcdef0123.png') });
  assert.equal(await store.imageSource(gone), null, 'only the picture');
  const source = { kind: 'pose', page: newPose() }, name = await store.saveImage(png, source), file = path.join(data, 'images', name);
  await fs.chmod(file, 0o400);
  const { ino } = await fs.stat(file);
  assert.equal(await store.saveImage(png, source), name);
  assert.equal((await fs.stat(file)).ino, ino);
  await store.deleteImageIfUnused(name);
});
test('a take made by changing a picture: in one go, and without a trace when its render never started', async () => {
  const image = await store.saveImage(png, { kind: 'pose', page: newPose() });
  const old = await store.addHistory({ modelId: 'm', theme: 'a quiet lake at dawn', imageFile: image, variations: [{ versions: [{ text: 'a quiet lake at dawn' }] }] });
  await fs.writeFile(path.join(data, 'jobs.json'), JSON.stringify({ jobs: [{ id: 'j', plan: 'a quiet lake at dawn' }] }));
  const fresh = await store.addHistoryFrom(old.id, async e => ({ modelId: e.modelId, theme: e.theme, imageFile: image, changedFrom: { entryId: e.id }, variations: [{ versions: [{ text: e.theme }] }] }));
  assert.equal(await store.dropUnmade(old.id), false, 'only such a take');
  assert.equal(await store.dropUnmade(fresh.id), true);
  assert((await fs.readFile(path.join(data, 'jobs.json'), 'utf8')).includes('a quiet lake at dawn'), 'the job keeps its words');
  assert(await store.imageSource(image), 'and the old picture its page');
  await store.deleteHistory(old.id);
  await assert.rejects(store.addHistoryFrom(old.id, async e => e), { status: 409 });
});
test('a change of a picture that is gone keeps nothing, and one somebody worked on is not rolled back', async () => {
  const source = { kind: 'pose', page: newPose() }, before = await list('images');
  await assert.rejects(store.addHistoryFrom('gone', async (e, { keep }) => ({ imageFile: await keep(png, source) })), { status: 409 });
  assert.deepEqual(await list('images'), before);
  const here = await store.addHistory({ modelId: 'm', theme: 't', variations: [{ versions: [{ text: 'a' }] }] });
  await assert.rejects(store.addHistoryFrom(here.id, async (e, { keep }) => { await keep(png, source); throw new Error('no words'); }));
  assert.deepEqual([await list('images'), await list('image-sources')], [before, []], 'nor one that is refused after all');
  await store.setHolds('window-one', { form: [], line: [await store.saveImage(png, source)] });
  assert.equal(await store.deleteImageIfUnused((await list('images')).find(n => !before.includes(n))), false, 'a prompt in line needs it');
  await store.setHolds('window-one', { form: [], line: [] });
  const old = await store.addHistory({ modelId: 'm', theme: 't', variations: [{ versions: [{ text: 'a' }] }] });
  const add = () => store.addHistoryFrom(old.id, async (e, { keep }) => ({ modelId: 'm', theme: 't', imageFile: await keep(png, source), changedFrom: { entryId: e.id }, variations: [{ versions: [{ text: 'a' }] }] }));
  const worked = await add();
  await store.updateHistory(worked.id, e => { e.variations[0].versions.push({ text: 'better' }); });
  assert.equal(await store.dropUnmade(worked.id), false);
  await store.deleteHistory(worked.id);
  // The same picture is on Create: it stays when the take goes.
  const shared = await add();
  await store.setHolds('window-one', { form: [shared.imageFile], line: [] });
  assert.equal(await store.dropUnmade(shared.id), true);
  assert(await store.imageSource(shared.imageFile));
  await store.setHolds('window-one', { form: [], line: [] });
});
test('saving other scenes after a damaged book leaves its models alone', async () => {
  const model = `${'b'.repeat(32)}.glb`;
  await fs.writeFile(path.join(data, 'scene-models', model), 'x');
  const { newScene } = await import('../public/studio3d-data.js'), { revision } = await store.getScenes(); // (set aside in the test above)
  await store.saveScenes({ revision, current: 0, pages: [newScene()] });
  assert((await list('scene-models')).includes(model));
});
test('Delete everything takes a page that was never finished', async () => {
  await fs.writeFile(path.join(data, 'image-sources', 'left-from-a-crash.tmp'), 'words');
  await store.deleteAllHistory();
  assert.deepEqual(await list('image-sources'), []);
});
