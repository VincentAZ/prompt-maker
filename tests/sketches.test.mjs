import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import { MOST_LAYERS, MOST_MARKS, validSketchbook } from '../lib/sketches.js';
import * as M from '../public/sketch-marks.js';
import { area, placeFor, traced } from '../public/sketch-fill.js';
import { asMarks } from '../public/sketch-photo.js';
import { linesOf } from '../public/photo-lines.js';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-sketches-'));
process.env.PROMPT_MAKER_DATA = path.join(tmp, 'data');
process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
const store = await import('../lib/store.js');
test.before(() => store.init());
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

const mark = { kind: 'rectangle', x: 2, y: 5, w: 20, h: 30, ink: '#123abc', weight: 4, fill: false, label: 'window' };
const page = { frame: 'landscape', items: [mark, { ...mark, kind: 'pen', points: [0, 0, 0.2, 1] }] };

const nameless = book => ({ ...book, pages: book.pages.map(({ id, ...p }) => p) }); // eslint-disable-line no-unused-vars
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
  const large = { ...page, items: Array(MOST_MARKS).fill(mark) };
  await assert.rejects(store.saveSketches({ ...book, pages: Array(40).fill(large) }), { status: 413 });
  const { revision, missing } = await store.saveSketches(book);
  assert.deepEqual(missing, []);
  assert.deepEqual(nameless(await store.getSketches()), { ...book, revision });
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

// ---------- the drawing tools ----------
const near = (a, b, off = .01) => assert(Math.abs(a - b) <= off, `${a} is not about ${b}`);
const path4 = M.pack([0, 0, .5, 1, 1, 0]);
const stroke = { kind: 'pen', brush: 'soft', x: 10, y: 10, w: 100, h: 50, ink: '#245aca', weight: 90, fill: false, label: '', path: path4 };
const rub = { size: 40, soft: .5, x: 5, y: 5, w: 60, h: 60, path: path4 };
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.alloc(40, 7)]);
const pictures = () => fs.readdir(path.join(store.DATA_DIR, 'sketch-pictures'));

test('brushes, layers, the eraser, fills and pictures are accepted, and nothing else is', () => {
  const full = {
    frame: 'square', paper: '#fbf3e2', layers: [{ id: '1', name: 'Layer 1' }, { id: 'a2', name: 'Ink', opacity: .4, hidden: true, locked: true }], rubs: { r1: rub, f: { fade: .5 } },
    items: [stroke, { ...stroke, brush: 'pen', force: M.packForce([.1, .5, 1]), opacity: .5, layer: 'a2', group: 'g1', turn: 30, rubs: [['r1'], ['f'], ['r1', 1, 0, 0, 1, 5, 5]] },
      { ...mark, kind: 'fill', rings: [path4] }, { ...mark, kind: 'picture', file: '0123456789abcdef0123.png', flip: [true, false] }],
  };
  const ok = page => validSketchbook({ current: 0, pages: [page] });
  assert(ok(full));
  const item = change => ({ ...full, items: [{ ...full.items[1], ...change }] });
  for (const change of [{ brush: 'spray' }, { path: 'abc' }, { path: '' }, { force: M.packForce([1]) }, { points: [0, 0] }, { opacity: 0 }, { opacity: 2 }, { layer: 'none' }, { group: 'a b' },
    { turn: 1e9 }, { weight: 201 }, { rubs: [['none']] }, { rubs: [] }, { rubs: [['r1', 1, 2]] }, { rubs: [['constructor']] }, { file: 'x.png' }]) assert(!ok(item(change)), JSON.stringify(change));
  for (const change of [{ file: '../../settings.json' }, { file: 'data:image/png;base64,AAAA' }, { file: '0123456789abcdef0123.svg' }, { flip: [1, 0] }]) assert(!ok({ ...full, items: [{ ...full.items[3], ...change }] }), JSON.stringify(change));
  for (const rings of [[], ['AAAA'], 'x', Array(401).fill(path4)]) assert(!ok({ ...full, items: [{ ...full.items[2], rings }] }));
  for (const change of [{ paper: 'white' }, { layers: [] }, { layers: [{ id: '1', name: '' }] }, { layers: [full.layers[1]] }, { layers: [...full.layers, full.layers[0]] }, { layers: [{ ...full.layers[0], x: 1 }] },
    { layers: Array.from({ length: MOST_LAYERS + 1 }, (_, i) => ({ id: String(i + 1), name: 'x' })) }, { rubs: { r1: { ...rub, size: 0 } } }, { rubs: { r1: { fade: 2 } } }, { rubs: [] }, { extra: 1 },
    { items: Array(MOST_MARKS + 1).fill(mark) }]) assert(!ok({ ...full, ...change }), JSON.stringify(change).slice(0, 90));
});

test('a line is packed without visible loss and thinned without changing its shape', () => {
  const hand = Array.from({ length: 400 }, (_, i) => [100 + i * 2, 500 + 200 * Math.sin(i / 40), 1]);
  const { packed: [path], ...box } = M.boxed([hand.flatMap(([x, y]) => [x, y])]);
  M.placed(path, box).forEach((n, i) => near(n, hand[i >> 1][i % 2], .02));
  const few = M.fewer(M.trail(hand, 0, 1.5), .3);
  assert(few.length < 100, `${few.length} points`);
  for (const [x, y] of M.curvePoints(few, 4)) near(y, 500 + 200 * Math.sin((x - 100) / 2 / 40), 1.6);
  const [x, y] = M.straightTo([0, 0], [100, 3]);
  near(y, 0); near(x, 100, .5);
});

test('moving, turning, flipping and sizing a rubbed mark takes what was rubbed out along', () => {
  const o = { ...mark, x: 100, y: 100, w: 80, h: 40, rubs: [['r1']] }, spot = [120, 110];
  // Where that spot of the mark is now, by what its rub remembers.
  const follows = (made, [x, y]) => { const [, ...m] = made.rubs[0], [a, b] = m.length ? M.through(m, ...spot) : spot; near(a, x, .05); near(b, y, .05); };
  follows(M.moved(o, 30, -20), [150, 90]);
  follows(M.turnedBy(o, 90, 140, 120), [150, 100]);
  follows(M.flipped(o, true, 140), [160, 110]);
  follows(M.sizedBy(o, 2, 100, 100), [140, 120]);
  follows(M.moved(M.turnedBy(M.moved(o, 10, 0), 90, 150, 120), 5, 5), [165, 105]);
  // Back again, and it is as it was.
  const back = M.moved(M.moved(o, 30, -20), -30, 20);
  follows(back, spot); near(back.x, 100); near(back.y, 100);
});

test('grouping, lining up, spreading and order', () => {
  const items = [0, 1, 2, 3].map(i => ({ ...mark, x: i * i * 50, y: i * 10, w: 20, h: 20, ...(i > 1 ? { group: 'g' } : {}) }));
  assert.deepEqual(M.withGroups({ items }, [2]), [2, 3]);
  assert.equal(M.units(items, [0, 1, 2, 3]).length, 3);
  const left = M.shifted(items, M.aligned(items, [0, 1], 'left', { x: 0, y: 0, w: 1024, h: 1024 }));
  assert.equal(left[1].x, left[0].x);
  const alone = M.shifted(items, M.aligned(items, [1], 'right', { x: 0, y: 0, w: 1024, h: 1024 }));
  near(alone[1].x + 20, 1024, 3);
  const free = items.map(({ group: _, ...o }) => o), even = M.shifted(free, M.spread(free, [0, 1, 2, 3], true)), gaps = [1, 2, 3].map(i => even[i].x - even[i - 1].x - 20);
  near(gaps[0], gaps[1]); near(gaps[1], gaps[2]);
  const names = 'abcd'.split('').map(label => ({ ...mark, label })), order = (picks, to) => { const [made, at] = M.reordered(names, picks, to); return `${made.map(o => o.label).join('')} ${at}`; };
  assert.equal(order([0], 'front'), 'bcda 3');
  assert.equal(order([3], 'back'), 'dabc 0');
  assert.equal(order([1], 'forward'), 'acbd 2');
  assert.equal(order([2, 3], 'backward'), 'acdb 1,2');
});

test('layers: copies are their own, and Merge down keeps every mark in its place', () => {
  const page = { frame: 'square', layers: [{ id: '1', name: 'Layer 1' }, { id: '2', name: 'Ink', opacity: .5 }], items: [{ ...mark, layer: '2', label: 'top' }, { ...mark, label: 'low' }] };
  const [copied, id] = M.copyLayer(page, '2');
  assert.equal(copied.layers.length, 3);
  assert.deepEqual(M.drawingOrder(copied).map(i => copied.items[i].label), ['low', 'top', 'top']);
  assert(copied.items.some(o => o.layer === id));
  const merged = M.mergeDown(page, '2');
  assert.deepEqual(M.drawingOrder(merged).map(i => merged.items[i].label), ['low', 'top']);
  assert.equal(M.layersOf(merged).length, 1);
  assert(validSketchbook({ current: 0, pages: [M.cleaned(merged)] }), 'can be saved');
  assert.equal(M.cleaned({ ...page, rubs: { gone: rub } }).rubs, undefined, 'an unused stroke of the eraser goes');
});

test('the bucket fills a closed area and stays under the lines round it', () => {
  const w = 200, h = 200, data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const r = Math.hypot(x - 100, y - 100); if (r > 60 && r < 66) data.set([0, 0, 0, 255], (y * w + x) * 4); }
  const { mask, count, box } = area(data, w, h, 100, 100, 40);
  near(count, Math.PI * 60 ** 2, 260);
  near(box[0], 40, 1);
  assert(traced(mask, w, h).length === 1 && area(data, w, h, 2, 2, 40).count > 20000, 'inside and outside are apart');
  assert.equal(placeFor(10, n => n <= 6), 7);
});

test('a photo becomes pen lines that can be saved, the weakest left out when there is no room', () => {
  const width = 300, height = 200, data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 50; y < 150; y++) for (let x = 60; x < 240; x++) data.set([30, 60, 90, 255], (y * width + x) * 4);
  const lines = linesOf({ data, width, height }, { detail: .5 }), to = { k: 2, x: 100, y: 50 }, room = { ink: '#202731', marks: 5000, bytes: 1e6, layer: 'a2' };
  const marks = asMarks(lines, to, room);
  assert(marks.length >= 1);
  assert(validSketchbook({ current: 0, pages: [{ frame: 'square', layers: [{ id: 'a2', name: 'Lines' }], items: marks }] }));
  const all = M.boundsOf(marks);
  near(all.x, 220, 6); near(all.y, 150, 6); near(all.w, 360, 10); near(all.h, 200, 10);
  const many = Array.from({ length: 300 }, (_, i) => ({ points: [[0, 0], [10, i]], weight: 1 - i / 300 }));
  assert.equal(asMarks(many, to, { ...room, marks: 40 }).length, 40);
  const some = asMarks(many, to, { ...room, bytes: 5000 });
  assert(some.length > 5 && JSON.stringify(some).length <= 5002);
  assert.deepEqual(some, asMarks(many, to, room).slice(0, some.length), 'the strongest stay');
});

test('pictures: checked by what they are, kept a while when nothing uses them, and asked for when they are gone', async () => {
  const save = (...chunks) => store.saveSketchPicture(Readable.from(chunks));
  for (const bad of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), Buffer.from('<html>'), Buffer.alloc(100)]) await assert.rejects(save(bad), { status: 400 });
  await assert.rejects(save(png, Buffer.alloc(store.MAX_SKETCH_PICTURE)), { status: 413 });
  assert.deepEqual(await pictures(), [], 'nothing left behind');
  const file = await save(png.subarray(0, 20), png.subarray(20));
  assert.match(file, /^[a-f0-9]{20}\.png$/);
  assert.equal(await save(png), file, 'the same picture is one file');
  for (const name of ['../settings.json', '..%2f', 'x.png', '']) assert.equal(store.sketchPicturePath(name), null);
  const with1 = { frame: 'square', items: [{ ...mark, kind: 'picture', file }] }, without = { frame: 'square', items: [] };
  let { revision } = await store.getSketches();
  const put = async pages => { const saved = await store.saveSketches({ revision, current: 0, pages }); ({ revision } = saved); return saved.missing; };
  assert.deepEqual(await put([with1, with1]), []);
  assert.deepEqual(await put([with1]), []);
  assert.deepEqual(await pictures(), [file], 'another sketch still has it');
  const at = path.join(store.DATA_DIR, 'sketch-pictures', file), long = new Date(Date.now() - 40 * 864e5);
  await fs.utimes(at, long, long);
  await put([without]);
  await store.sweepOrphans();
  assert.deepEqual(await pictures(), [file], 'no sketch has it, but it was only just taken out: it can still come back');
  await store.forgetVersions('sketch');
  await fs.utimes(at, long, long).catch(() => {});
  await store.sweepOrphans();
  assert.deepEqual(await pictures(), [], 'gone when nothing had it for a month');
  assert.deepEqual(await put([with1]), [file], 'the page is told to send it again');
  await save(png);
  assert.deepEqual(await put([with1]), []);
  await store.deleteAllHistory();
  assert.deepEqual(await pictures(), [], 'Delete everything takes the pictures');
});

test('a group never picks a mark on a locked or hidden layer, and Clear leaves those', () => {
  for (const kept of ['locked', 'hidden']) {
    const page = { frame: 'square', layers: [{ id: '1', name: 'Layer 1' }, { id: '2', name: 'Kept', [kept]: true }], items: [{ ...mark, group: 'g' }, { ...mark, group: 'g', layer: '2' }, { ...mark, group: 'g' }] };
    assert.deepEqual(M.withGroups(page, [0]), [0, 2], kept);
    assert.deepEqual(M.withGroups(page, [0, 1]), [0, 2], `${kept}, also when it was picked before`);
    assert.deepEqual(M.cleared(page), { ...page, items: [page.items[1]] }, kept);
  }
  assert.deepEqual(M.cleared({ frame: 'wide', view: [2, 1, 1], layers: [{ id: '2', name: 'x' }], items: [{ ...mark, layer: '2' }] }), { frame: 'wide', view: [2, 1, 1], items: [] });
});

test('Merge down leaves nothing behind of a layer at 0%', () => {
  const page = (low, up) => ({ frame: 'square', layers: [{ id: '1', name: 'Layer 1', ...low }, { id: '2', name: 'Ink', ...up }], items: [{ ...mark, label: 'low' }, { ...mark, layer: '2', label: 'top' }] });
  const left = (...of) => { const made = M.mergeDown(page(...of), '2'); assert(validSketchbook({ current: 0, pages: [made] })); return `${made.items.map(o => o.label)} ${Object.values(made.rubs || {}).map(r => r.fade)}`; };
  assert.equal(left({}, { opacity: 0 }), 'low ');
  assert.equal(left({ opacity: 0 }, {}), 'top ');
  assert.equal(left({}, { opacity: .5 }), 'low,top 0.5');
});

test('a picture that was brought in and not used goes after a while, a used one stays', async () => {
  const file = await store.saveSketchPicture(Readable.from([png]));
  assert.deepEqual(await pictures(), [file]);
  let { revision } = await store.getSketches();
  const pages = [{ frame: 'square', items: [] }];
  ({ revision } = await store.saveSketches({ revision, current: 0, pages }));
  assert.deepEqual(await pictures(), [file]);
  await store.saveSketchPicture(Readable.from([png]));
  const used = [{ frame: 'square', items: [{ ...mark, kind: 'picture', file }] }];
  ({ revision } = await store.saveSketches({ revision, current: 0, pages: used }));
  assert.deepEqual((await store.saveSketches({ revision, current: 0, pages: used })).missing, []);
  assert.deepEqual(await pictures(), [file], 'a used one stays');
});
