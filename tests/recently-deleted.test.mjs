// Recently deleted (lib/store.js): a card, a take, a render and a folder come back whole, and their files stay until
// they are deleted for good. On a throwaway data folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const data = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-deleted-'));
process.env.PROMPT_MAKER_DATA = data;
const store = await import('../lib/store.js');
const folders = await import('../lib/library-folders.js');
await store.init();
test.after(() => fs.rm(data, { recursive: true, force: true }));

const files = async () => (await fs.readdir(path.join(data, 'renders'))).sort().join(' ');
const shape = async () => (await store.listHistory()).map(e => `${e.theme}[${e.variations.map(v => `${v.versions.at(-1).text}:${(v.renders || []).map(r => r.id).join('+')}`).join(' ')}]`).join(' ');
async function start() {
  await store.deleteAllHistory();
  const render = async id => { await fs.writeFile(path.join(data, 'renders', `${id}.png`), id); return { id, createdAt: `2026-01-0${id.slice(1)}`, files: [{ file: `${id}.png`, kind: 'image' }] }; };
  const take = async (text, ...ids) => ({ versions: [{ text, createdAt: `at ${text}` }], renders: await Promise.all(ids.map(render)) });
  const old = await store.addHistory({ createdAt: '2026-01-01', theme: 'Old', variations: [await take('o', 'r9')] });
  const lake = await store.addHistory({ createdAt: '2026-02-01', theme: 'Lake', variations: [await take('a', 'r1', 'r2', 'r3'), await take('b', 'r4'), await take('c')] });
  const made = await store.addHistory({ createdAt: '2026-03-01', theme: 'New', source: { entryId: lake.id, index: 1, renderId: 'r4' }, variations: [await take('n')] });
  return { old, lake, made };
}
const WHOLE = 'New[n:] Lake[a:r1+r2+r3 b:r4 c:] Old[o:r9]';
const deleted = async () => (await store.listDeleted()).map(t => t.kind).join(' ');

test('a card, a take and a render come back where they were, with their files, folder and links', async () => {
  const { lake, made } = await start(), all = await files(), film = await folders.create('Film');
  await folders.move(['r2', 'r4'], film.id);
  assert.equal(await shape(), WHOLE);
  for (const which of [{}, { index: 1 }, { render: 'r2' }]) {
    const { item } = await store.putAside(lake.id, which);
    assert.notEqual(await shape(), WHOLE);
    await store.sweepOrphans();
    assert.equal(await files(), all, 'nothing is thrown away yet');
    await store.bringBack(item.id);
    assert.equal(await shape(), WHOLE, JSON.stringify(which));
    assert.deepEqual((await folders.list()).items, { r2: film.id, r4: film.id });
    assert.deepEqual((await store.getHistory(made.id)).source, { entryId: lake.id, index: 1, renderId: 'r4' });
    assert.equal(await deleted(), '');
  }
  await assert.rejects(store.bringBack('gone'), { status: 404 });
});

test('a take deleted before another: the links to the later ones stay right, both ways', async () => {
  const { lake, made } = await start();
  const { item } = await store.putAside(lake.id, { index: 0 });
  assert.equal((await store.getHistory(made.id)).source.index, 0);
  await store.bringBack(item.id);
  assert.equal((await store.getHistory(made.id)).source.index, 1);
  assert.equal(await shape(), WHOLE);
});

test('piece by piece: the last one deleted brings back what it was in', async () => {
  const { lake } = await start();
  const render = (await store.putAside(lake.id, { render: 'r1' })).item;
  await store.putAside(lake.id, { index: 0 });
  await store.putAside(lake.id);
  assert.equal(await deleted(), 'card take render');
  await store.bringBack(render.id);
  assert.equal(await deleted(), '');
  assert.equal(await shape(), WHOLE);
});

test('the last take is the card; deleting for good takes only what nothing else has', async () => {
  const { old, lake } = await start();
  const { item, entry } = await store.putAside(old.id, { index: 0 });
  assert.deepEqual([item.kind, entry], ['card', null]);
  const take = (await store.putAside(lake.id, { index: 0 })).item;
  await store.forgetDeleted(item.id);
  assert.equal(await files(), 'r1.png r2.png r3.png r4.png');
  await store.forgetDeleted(take.id);
  assert.equal(await files(), 'r4.png');
  assert.equal(await shape(), 'New[n:] Lake[b:r4 c:]');
  assert.equal((await store.forgetDeleted('gone')).entry, null);
  // Deleted for good at once (the DoD wipe): what was put aside earlier keeps its files.
  await store.putAside(lake.id, { render: 'r4' });
  await store.deleteHistory(lake.id);
  assert.equal(await files(), 'r4.png');
});

test('a take deleted for good is found by its id, and never takes others along', async () => {
  const { lake } = await start(), [a, b, c] = lake.variations.map(v => v.id);
  assert.equal((await store.deleteVariation(lake.id, a)).removed.id, a);
  assert.equal((await store.deleteHistory(lake.id, { take: b })).others, true, 'it has another one');
  assert.equal((await store.deleteVariation(lake.id, 999)).removed, null);
  assert.equal((await store.deleteVariation(lake.id, b)).removed.id, b);
  assert.equal((await store.deleteVariation(lake.id, b)).removed, null, 'a second time: not the one in its place');
  assert.equal((await store.deleteVariation(lake.id, c)).removed, null, 'a card is never left without a take');
  assert.equal((await store.deleteHistory(lake.id, { take: c })).entry.id, lake.id);
});

test('a folder comes back with what was in it, under a free name', async () => {
  await start();
  const film = await folders.create('Film');
  await folders.move(['r1', 'r9'], film.id);
  await folders.remove(film.id);
  const other = await folders.create('film');
  await folders.move(['r9'], other.id);
  const [item] = await store.listDeleted();
  await store.bringBack(item.id);
  const now = await folders.list();
  assert.deepEqual(now.folders.map(f => f.name), ['film', 'Film 2']);
  assert.deepEqual(now.items, { r9: other.id, r1: film.id }, 'one that was put in another folder since stays there');
});

test('a month, a limit of room, and Delete everything', async () => {
  const { old, lake } = await start();
  await store.putAside(old.id);
  await store.putAside(lake.id, { index: 1 });
  const [take, card] = await store.listDeleted();
  assert.deepEqual(await store.deletedTooLong(), []);
  assert.deepEqual((await store.deletedTooLong({ now: Date.now() + 31 * 864e5 })).length, 2);
  assert.deepEqual(await store.deletedTooLong({ room: 3 }), [card.id], 'the oldest goes first');
  assert.equal(take.kind, 'take');
  // What you brought from your computer has room of its own, and the last one of each always stays.
  const mine = async (name, size) => { await fs.writeFile(path.join(store.RENDERS_DIR, name), Buffer.alloc(size)); const e = await store.addHistory({ modelId: 'own', modelName: 'Your video', modelKind: 'video', theme: name, joined: true, brought: true, variations: [{ versions: [{ text: name, instruction: null, createdAt: '2026-01-01' }], renders: [{ id: name.slice(0, 2), files: [{ file: name, kind: 'video' }] }] }] }); return (await store.putAside(e.id)).item.id; };
  const first = await mine('v1.mp4', 50), second = await mine('v2.mp4', 50);
  assert.deepEqual(await store.deletedTooLong({ room: 1e6, brought: 60 }), [first], 'a large video of yours takes no render along');
  assert.deepEqual(await store.deletedTooLong({ room: 1e6, brought: 10 }), [first], 'and the last one can always be brought back');
  assert(!(await store.deletedTooLong({ room: 1e6, brought: 1e6 })).includes(second));
  await store.deleteAllHistory();
  assert.equal(await deleted(), '');
  assert.equal(await files(), '');
});

test('a take keeps its id: an edit or a render that is on its way finds it, wherever it is by then', async () => {
  const { lake } = await start(), [a, b, c] = lake.variations.map(v => v.id);
  assert(a < b && b < c);
  const { item } = await store.putAside(lake.id, { take: a });
  let now = await store.getHistory(lake.id);
  assert.equal(store.takeAt(now, { take: b, index: 1 }), 0);
  assert.equal(store.takeAt(now, { take: a, index: 0 }), -1, 'one that is deleted is never another one');
  assert.equal(store.takeAt(now, { index: 0, was: 'b' }), 0, 'a page without ids: its words');
  assert.equal(store.takeAt(now, { index: 0, was: 'c' }), 1);
  assert.equal(store.takeAt(now, { index: 0, was: 'a' }), -1);
  await store.updateHistory(lake.id, e => { e.variations.push({ versions: [{ text: 'd' }] }); });
  await store.bringBack(item.id);
  now = await store.getHistory(lake.id);
  assert.deepEqual(now.variations.map(v => v.versions[0].text), ['a', 'b', 'c', 'd']);
  assert.equal(new Set(now.variations.map(v => v.id)).size, 4);
});

test('two takes with the same words, made at the same moment, both come back, in any order', async () => {
  await start();
  const same = () => ({ versions: [{ text: 'twin', createdAt: 'now' }] });
  const card = await store.addHistory({ createdAt: '2026-04-01', theme: 'Twins', variations: [same(), same(), { versions: [{ text: 'other' }] }] });
  const [one, two] = card.variations.map(v => v.id);
  const first = (await store.putAside(card.id, { take: one })).item, second = (await store.putAside(card.id, { take: two })).item;
  await store.bringBack(first.id);
  await store.bringBack(second.id);
  assert.deepEqual((await store.getHistory(card.id)).variations.map(v => v.id), card.variations.map(v => v.id));
});

test('an id is never used twice, also when the clock went back; renders of the same moment keep their order', async t => {
  await start();
  const card = await store.addHistory({ variations: [{ versions: [{ text: 'a' }], renders: ['x', 'y', 'z'].map(id => ({ id, files: [] })) }, { versions: [{ text: 'b' }] }] }), last = card.variations[1].id;
  const { item } = await store.putAside(card.id, { take: last });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2020-01-01') });
  await store.updateHistory(card.id, e => { e.variations.push({ versions: [{ text: 'c' }] }); });
  t.mock.timers.reset();
  await store.bringBack(item.id);
  assert.deepEqual((await store.getHistory(card.id)).variations.map(v => v.versions[0].text), ['a', 'b', 'c']);
  for (const id of ['x', 'y', 'z']) {
    await store.bringBack((await store.putAside(card.id, { render: id })).item.id);
    assert.equal((await store.getHistory(card.id)).variations[0].renders.map(r => r.id).join(''), 'xyz', id);
  }
});

test('deleted for good: what was deleted of the same card before goes too, and a cut-short one is finished', async () => {
  const { lake } = await start(), [a] = lake.variations.map(v => v.id);
  const render = (await store.putAside(lake.id, { render: 'r4' })).item, own = (await store.putAside(lake.id, { render: 'r1' })).item;
  const take = (await store.putAside(lake.id, { take: a })).item, all = await store.listDeleted();
  assert.deepEqual(store.deletedWith(all, lake.id, a).map(t => t.id), [take.id, own.id]);
  assert.deepEqual(store.deletedWith(all, lake.id).map(t => t.id), [take.id, own.id, render.id]);
  await store.markGoing([take.id]);
  await assert.rejects(store.bringBack(take.id), { status: 404 }, 'half gone: it is not offered any more');
  assert.deepEqual(await store.deletedTooLong(), [take.id], 'and the next start finishes it');
  await store.forgetDeleted(take.id);
  await store.dropDeleted(take.id);
  assert.equal(await deleted(), 'render render');
  assert.equal(await files(), 'r1.png r4.png r9.png');
});

test('a picture that Create shows again is kept when its card goes for good', async () => {
  await start();
  const name = `${'a'.repeat(20)}.png`, file = path.join(data, 'images', name);
  await fs.writeFile(file, 'x');
  const card = await store.addHistory({ imageFile: name, variations: [{ versions: [{ text: 'p' }] }] }), { item } = await store.putAside(card.id);
  await store.setHolds('0a1b2c3d-page', { form: [name] });
  await store.forgetDeleted(item.id);
  await fs.access(file);
});

test('a list that can\'t be trusted: nothing is taken for a leftover', async () => {
  const { lake } = await start(), all = await files(), list = path.join(data, 'recently-deleted.json');
  await store.putAside(lake.id);
  const good = await fs.readFile(list, 'utf8');
  for (const [text, readable] of [['{"items":[{"id":"x","kind":"mesh","files":["r1.png"]}]}', true], ['{"items":[{"no":"id"}]}', false], ['{"shelves":[]}', false]]) {
    await fs.writeFile(list, text);
    if (readable) assert.equal(await store.allKnown(), null);
    await store.sweepOrphans().catch(() => {});
    assert.equal(await files(), all, text);
    assert.equal(await fs.readFile(list, 'utf8'), text, 'and it is left as it is');
  }
  await fs.writeFile(list, good);
  assert.equal((await store.allKnown()).length, 3);
  await fs.writeFile(list, 'not json');
  await fs.rm(`${list}.bak`, { force: true });
  await store.sweepOrphans();
  assert.equal(await files(), all, 'damaged: set aside, and nothing is swept');
});
