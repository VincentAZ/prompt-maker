// People (lib/people.js): kept with their own copies of their photos, changed, deleted and brought back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
process.env.PROMPT_MAKER_DATA = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-people-'));
const { sheetToKeep, withTrait } = await import('../public/people.js'), { peopleIn } = await import('../public/picture-roles.js');
const store = await import('../lib/store.js'), people = await import('../lib/people.js'), { encode } = await import('../lib/png.js');
await store.init?.();
test.after(() => fs.rm(process.env.PROMPT_MAKER_DATA, { recursive: true, force: true }));
const png = await encode({ width: 4, height: 6, data: new Uint8Array(4 * 6 * 4).fill(200) });
const photo = { dataUrl: `data:image/png;base64,${Buffer.from(png).toString('base64')}`, width: 4, height: 6 };
const files = async () => (await fs.readdir(store.PEOPLE_DIR)).sort();

test('a person has a name of their own and their own copy of a photo', async () => {
  const sara = await people.create({ name: '  Sara  ', photo, sheet: 'Hair: red', voice: { id: 'v1', name: 'Warm' } });
  assert.deepEqual([sara.name, sara.photos.length, sara.photos[0].width, sara.photos[0].height, sara.sheet, sara.voice.id], ['Sara', 1, 4, 6, 'Hair: red', 'v1']);
  assert.deepEqual(await files(), [sara.photos[0].file]);
  await assert.rejects(people.create({ name: 'sara', photo }), /already have someone called sara/);
  await assert.rejects(people.create({ name: ' ', photo }), /name/);
  await assert.rejects(people.create({ name: 'Ben' }), /photo/);
  await assert.rejects(people.create({ name: 'Ben', photo: { render: '../people.json' } }), /photo/, 'nothing but a picture');
  assert.equal((await files()).length, 1, 'what was refused left nothing behind');
  // from the Library: deleting that picture changes nothing for them
  await fs.writeFile(path.join(store.RENDERS_DIR, 'one_0.png'), png);
  const ben = await people.create({ name: 'Ben', photo: { render: 'one_0.png' } });
  await fs.rm(path.join(store.RENDERS_DIR, 'one_0.png'));
  assert.ok(await people.photoPath(ben.photos[0].file));
  assert.equal(await people.photoPath('../people.json'), null);
  assert.deepEqual((await people.list()).map(p => p.name), ['Ben', 'Sara']);
});

test('what is given changes, the rest stays; the first photo leads', async () => {
  let [, sara] = await people.list();
  sara = await people.change(sara.id, { name: 'Sara M.' });
  assert.deepEqual([sara.name, sara.sheet, sara.voice.name], ['Sara M.', 'Hair: red', 'Warm']);
  assert.equal((await people.change(sara.id, { wrote: 'Hair: brown' })).sheet, 'Hair: red', 'a Brain never writes over yours');
  await people.change(sara.id, { sheet: '' });
  assert.equal((await people.change(sara.id, { wrote: 'Hair: brown' })).sheet, 'Hair: brown');
  await assert.rejects(people.change(sara.id, { name: 'ben' }), /already/);
  await assert.rejects(people.removePhoto(sara.id, sara.photos[0].file), /only photo/);
  const two = await people.addPhoto(sara.id, photo);
  const turned = await people.change(sara.id, { main: two.photos[1].file });
  assert.deepEqual(turned.photos.map(x => x.file), [two.photos[1].file, two.photos[0].file]);
  await people.addPhoto(sara.id, photo); await people.addPhoto(sara.id, photo);
  await assert.rejects(people.addPhoto(sara.id, photo), /already/);
  const before = (await files()).length, less = await people.removePhoto(sara.id, two.photos[0].file);
  assert.deepEqual([less.photos.length, (await files()).length], [3, before - 1]);
  await assert.rejects(people.change('nobody', { name: 'x' }), { status: 404 });
});

test('a deleted person can come back with everything, and goes for good with their photos', async () => {
  const [ben, sara] = await people.list(), had = (await files()).length;
  await people.remove(sara.id);
  assert.deepEqual([(await people.list()).length, (await files()).length], [1, had], 'the photos wait too');
  await people.tidy();
  assert.equal((await files()).length, had, 'also through a restart');
  await people.change(ben.id, { name: sara.name });
  const [item] = await store.listDeleted(), { person } = await store.bringBack(item.id);
  assert.deepEqual([person.id, person.name, person.photos.length, person.sheet], [sara.id, 'Sara M. 2', 3, 'Hair: brown'], 'beside someone who has the name now');
  assert.equal((await store.listDeleted()).length, 0);
  await people.remove(sara.id);
  await store.forgetDeleted((await store.listDeleted())[0].id);
  assert.deepEqual(await files(), ben.photos.map(x => x.file));
  await people.remove(ben.id, { aside: false });
  assert.deepEqual(await files(), []);
});

test('a crash leaves nothing behind, and Delete everything takes people along', async () => {
  await fs.writeFile(path.join(store.PEOPLE_DIR, `${'a'.repeat(20)}.png`), png);
  await fs.writeFile(path.join(store.PEOPLE_DIR, `${'b'.repeat(20)}.png.tmp`), png);
  const eva = await people.create({ name: 'Eva', photo });
  await people.tidy();
  assert.deepEqual(await files(), eva.photos.map(x => x.file));
  const going = people.create({ name: 'Too late', photo });
  await store.deleteAllHistory();
  await going.catch(err => assert.equal(err.status, 410));
  assert.ok(!(await people.list()).some(p => p.name === 'Eva'));
  assert.ok(!(await files()).includes(eva.photos[0].file));
});

test('a new description never takes the place of one that changed meanwhile', async () => {
  const mia = await people.create({ name: 'Mia', photo, sheet: 'Hair: red' });
  await people.change(mia.id, { sheet: 'Hair: auburn' }); // (corrected in another window while a Brain was writing)
  await assert.rejects(people.change(mia.id, { sheet: 'Hair: orange', was: 'Hair: red', photo: mia.photos[0].file }), /changed in another window/);
  await assert.rejects(people.change(mia.id, { sheet: 'Hair: orange', was: 'Hair: auburn', photo: 'another.png' }), /another main photo/);
  assert.equal((await people.get(mia.id)).sheet, 'Hair: auburn');
  assert.equal((await people.change(mia.id, { sheet: 'Hair: copper', was: 'Hair: auburn', photo: mia.photos[0].file })).sheet, 'Hair: copper');
});
test('a damaged list never costs anyone their photos', async () => {
  const kept = await files();
  assert.ok(kept.length);
  const list = await fs.readFile(store.PEOPLE_FILE, 'utf8');
  for (const name of [store.PEOPLE_FILE, `${store.PEOPLE_FILE}.bak`]) await fs.writeFile(name, '[{"id":');
  await people.tidy(); // (the app starts after a power cut)
  assert.deepEqual(await files(), kept);
  await fs.writeFile(store.PEOPLE_FILE, list);
  for (const name of await fs.readdir(store.DATA_DIR)) if (name.includes('.damaged-')) await fs.rm(path.join(store.DATA_DIR, name));
  for (const name of [store.DELETED_FILE, `${store.DELETED_FILE}.bak`]) await fs.writeFile(name, '{');
  await people.tidy();
  assert.deepEqual(await files(), kept, 'nor does a damaged Recently deleted');
});
test('who is added between the two rounds of Delete everything goes too, not half', async () => {
  await store.deleteAllHistory();
  await people.create({ name: 'Late', photo });
  await store.deleteOtherWork();
  assert.deepEqual([await people.list(), await files()], [[], []]);
  const slow = people.create({ name: 'Slow', photo });
  await store.deleteAllHistory();
  await assert.rejects(slow, /Everything was deleted/);
  assert.deepEqual([await people.list(), await files()], [[], []]);
});
test('the words on Create: one trait out and back in its place, and a correction that can be kept', () => {
  const sheet = 'Age: 30\nEyes: green\nHair: red\nMarks: none', without = withTrait(sheet.replace('green', 'dark green'), sheet, 'Hair', true);
  assert.equal(without, 'Age: 30\nEyes: dark green\nMarks: none');
  assert.equal(withTrait(without, sheet, 'Hair', false), 'Age: 30\nEyes: dark green\nHair: red\nMarks: none');
  assert.equal(sheetToKeep(without, sheet, ['Hair']), 'Age: 30\nEyes: dark green\nHair: red\nMarks: none');
  assert.equal(sheetToKeep('Age: 30\nHair: red', sheet, []), 'Age: 30\nHair: red', 'a line you took out is out');
});
test('who is in a picture: one, two, or nobody, each with your own answer', () => {
  const entry = { person: { id: 'a', photo: 'a.png' }, second: { id: 'b', photo: 'b.png' } }, who = (e, render = {}) => peopleIn({ entry: e, render }).map(p => `${p.id} ${p.key} ${p.likeness}`);
  assert.deepEqual(who({ person: entry.person }, { likeness: 'yes' }), ['a likeness yes'], 'a card from before there could be two');
  assert.deepEqual(who(entry, { likeness: 'no', likeness2: 'close' }), ['a likeness no', 'b likeness2 close']);
  assert.deepEqual([who(entry, { person: false }), who(entry, { second: false }), who({})], [['b likeness2 '], ['a likeness '], []]);
});
