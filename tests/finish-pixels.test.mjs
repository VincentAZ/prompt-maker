import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { decode, encode, pngInfo } from '../lib/png.js';
import { covered, cut, distances, goodFor, grown, painted, pieceFor, printsAt, putIn, reach, seeThrough, shift, softened, solid, strayed } from '../public/finish-pixels.js';

const noise = (width, height, alpha = false) => { const data = new Uint8ClampedArray(width * height * 4); let s = 7; for (let i = 0; i < data.length; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; data[i] = i % 4 === 3 && !alpha ? 255 : (s >>> 16) & 255; } return { width, height, data }; };
const plain = (width, height, rgb) => { const data = new Uint8ClampedArray(width * height * 4); for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i); return { width, height, data }; };
const disc = (width, height, cx, cy, r) => { const data = new Uint8ClampedArray(width * height); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) data[y * width + x] = 255; return { width, height, data }; };

test('a picture written and read again is the same, dot for dot, also see-through ones', async () => {
  for (const alpha of [false, true]) {
    const it = noise(61, 37, alpha), file = await encode(it), back = await decode(file);
    assert.deepEqual([back.width, back.height, Buffer.compare(Buffer.from(back.data), Buffer.from(it.data))], [61, 37, 0]);
    assert.deepEqual(pngInfo(file), { width: 61, height: 37, bits: 8, alpha, plain: true });
  }
});

test('it reads every way a PNG writes its rows, and grey and palette ones', async () => {
  const chunk = (type, data) => { const b = Buffer.alloc(data.length + 12); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); return b; };
  const file = (w, h, type, rows, extra = []) => { const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, type, 0, 0, 0], 8); return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...extra, chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]); };
  const w = 9, h = 5, it = noise(w, h), at = (x, y, c) => (x < 0 || y < 0 ? 0 : it.data[(y * w + x) * 4 + c]);
  const rows = Array.from({ length: h }, (_, y) => { // row y is written the y-th way
    const row = [y];
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      const a = at(x - 1, y, c), b = at(x, y - 1, c), d = at(x - 1, y - 1, c), p = a + b - d, near = [a, b, d].reduce((m, v) => (Math.abs(p - v) < Math.abs(p - m) ? v : m));
      row.push((at(x, y, c) - [0, a, b, (a + b) >> 1, near][y]) & 255);
    }
    return Buffer.from(row);
  });
  assert.equal(Buffer.compare(Buffer.from((await decode(file(w, h, 2, rows))).data), Buffer.from(it.data)), 0);
  assert.deepEqual([...(await decode(file(2, 1, 0, [Buffer.from([0, 10, 200])]))).data], [10, 10, 10, 255, 200, 200, 200, 255]);
  assert.deepEqual([...(await decode(file(2, 1, 3, [Buffer.from([0, 1, 0])], [chunk('PLTE', Buffer.from([1, 2, 3, 4, 5, 6])), chunk('tRNS', Buffer.from([128]))]))).data], [4, 5, 6, 255, 1, 2, 3, 128]);
  await assert.rejects(decode(file(w, h, 2, rows.slice(1))), /cut off/);
  assert.equal(pngInfo(file(w, h, 2, rows)).plain, true);
  assert.equal(pngInfo(file(w, h, 2, rows, [chunk('tRNS', Buffer.alloc(6))])).plain, false, 'see-through by one colour: the page reads that one');
  await assert.rejects(decode(Buffer.from('a picture, honestly')), /plain PNG/);
});

test('the colours keep their meaning, the words in a picture don’t come along', async () => {
  const it = await encode({ ...noise(4, 4), keep: [{ type: 'gAMA', data: Buffer.from([0, 0, 177, 143]) }] });
  assert.equal((await decode(it)).keep[0].type, 'gAMA');
  const secret = Buffer.alloc(12 + 14); secret.writeUInt32BE(14, 0); secret.write('tEXtprompt\0secret', 4, 'latin1');
  const back = await decode(Buffer.concat([it.subarray(0, 33), secret, it.subarray(33)]));
  assert.ok(!(await encode(back)).includes('secret'));
});

test('a repair changes nothing outside the paint, not even by one shade, wherever it is', () => {
  for (const [cx, cy, r] of [[200, 150, 40], [0, 0, 30], [399, 299, 9], [200, 0, 60], [5, 150, 2]]) {
    const picture = noise(400, 300, true), before = picture.data.slice(), mask = disc(400, 300, cx, cy, r);
    const { box } = pieceFor(painted(mask), picture), piece = noise(box.width, box.height);
    putIn(picture, piece, cut(mask, box), box);
    let outside = 0, inside = 0, clear = 0;
    for (let i = 0; i < mask.data.length; i++) {
      const same = [0, 1, 2].every(c => picture.data[i * 4 + c] === before[i * 4 + c]);
      if (!mask.data[i] && picture.data[i * 4 + 3] !== before[i * 4 + 3]) clear++;
      if (!mask.data[i] && !same) outside++; else if (mask.data[i] && !same) inside++;
    }
    assert.deepEqual([outside, clear], [0, 0], `at ${cx}, ${cy}`);
    assert.ok(inside > 0.6 * mask.data.filter(Boolean).length, `and it does change the spot at ${cx}, ${cy}: ${inside}`);
  }
});

test('the shift a model gives the colours is taken out, so there is no patch to see', () => {
  const picture = plain(400, 300, [120, 100, 80]), mask = disc(400, 300, 200, 150, 40), { box } = pieceFor(painted(mask), picture);
  putIn(picture, plain(box.width, box.height, [127, 103, 74]), cut(mask, box), box); // (the same, but warmer all over)
  const at = (150 * 400 + 200) * 4;
  assert.deepEqual([...picture.data.slice(at, at + 3)], [120, 100, 80]);
  // Something else drawn in the spot itself is not a shift.
  const drawn = plain(box.width, box.height, [120, 100, 80]), its = cut(mask, box);
  for (let i = 0; i < its.data.length; i++) if (its.data[i]) drawn.data.set([250, 10, 10], i * 4);
  assert.deepEqual(shift(cut(plain(400, 300, [120, 100, 80]), box), drawn, grown(its, 8)), [0, 0, 0]);
});

test('what is drawn over a see-through part shows, and the rest stays see-through', () => {
  const picture = plain(400, 300, [40, 90, 200]), mask = disc(400, 300, 200, 150, 40);
  for (let i = 0; i < mask.data.length; i++) if (i % 400 >= 200) picture.data.set([0, 0, 0, 0], i * 4); // (the right half isn't there)
  const { box } = pieceFor(painted(mask), picture), seen = solid(cut(picture, box)), its = cut(mask, box), piece = { ...seen, data: seen.data.slice() };
  assert.deepEqual([...seen.data.slice(-4)], [255, 255, 255, 255], 'a model sees it on white');
  for (let i = 0; i < its.data.length; i++) if (its.data[i] && (Math.floor(i / box.width) + box.y) < 150) piece.data.set([220, 20, 20], i * 4); // (something red in the upper half of the spot)
  const dot = (x, y) => [...picture.data.slice((y * 400 + x) * 4, (y * 400 + x) * 4 + 4)];
  putIn(picture, piece, its, box);
  assert.deepEqual([dot(210, 135), dot(190, 135), dot(210, 165), dot(190, 165), dot(300, 150)], [[220, 20, 20, 255], [220, 20, 20, 255], [0, 0, 0, 0], [40, 90, 200, 255], [0, 0, 0, 0]]);
  assert.equal(solid(plain(4, 4, [1, 2, 3])).data.length, 64);
  // The colour hidden under a see-through dot never shows: the page can't even see it.
  const [a, b] = [[0, 0, 0], [0, 255, 0]].map(hidden => { const p = plain(400, 300, [40, 90, 200]); for (let i = 0; i < mask.data.length; i++) if (i % 400 >= 200) p.data.set([...hidden, 0], i * 4); return putIn(p, piece, its, box); });
  for (let i = 0; i < mask.data.length; i++) if (a.data[i * 4 + 3]) for (let c = 0; c < 4; c++) assert.equal(a.data[i * 4 + c], b.data[i * 4 + c], `at ${i % 400}, ${Math.floor(i / 400)}`);
});

test('a larger picture keeps its see-through parts, without a white rim', () => {
  const small = plain(40, 30, [200, 30, 30]);
  for (let i = 0; i < 1200; i++) if (i % 40 > 20) small.data[i * 4 + 3] = 0; else if (i % 40 === 20) small.data[i * 4 + 3] = 128;
  const white = solid(small), large = plain(80, 60, [0, 0, 0]);
  for (let y = 0; y < 60; y++) for (let x = 0; x < 80; x++) large.data.set(white.data.slice(((y >> 1) * 40 + (x >> 1)) * 4, ((y >> 1) * 40 + (x >> 1)) * 4 + 3), (y * 80 + x) * 4);
  seeThrough(large, small);
  const dot = x => [...large.data.slice((30 * 80 + x) * 4, (30 * 80 + x) * 4 + 4)];
  assert.deepEqual([dot(10), dot(70)[3]], [[200, 30, 30, 255], 0]);
  assert.ok(dot(40)[3] > 60 && dot(40)[3] < 200 && dot(40)[1] < 90, `the half see-through edge is red, not pink: ${dot(40)}`);
  const whole = plain(8, 8, [1, 2, 3]), twice = plain(16, 16, [1, 2, 3]);
  assert.deepEqual([...seeThrough(twice, whole).data.slice(0, 4)], [1, 2, 3, 255]);
});

test('with nearly everything painted, another picture is still seen for what it is, and the corners stay', () => {
  const before = noise(100, 100), mask = { width: 100, height: 100, data: new Uint8ClampedArray(10000) };
  for (let i = 0; i < 10000; i++) if (i % 100 >= 5 && i % 100 < 95 && i >= 500 && i < 9500) mask.data[i] = 255;
  const other = plain(100, 100, [250, 250, 250]);
  assert.ok(strayed(before, other, mask, 36) > 0.4, 'a miss');
  assert.ok(strayed(before, before, mask, 36) < 0.01);
  assert.equal(reach(before, other, mask, { most: 36 }), mask, 'the paint alone');
  const after = { ...before, data: before.data.slice() };
  putIn(after, other, mask, { x: 0, y: 0, width: 100, height: 100 });
  assert.deepEqual([...after.data.slice(0, 2000)], [...before.data.slice(0, 2000)]);
});

test('the colour is matched all around the edge, and not by an edge that moved a little', () => {
  // Bluer on the left, warmer on the right: no step to see on either side.
  const picture = plain(400, 400, [120, 120, 120]), mask = disc(400, 400, 200, 200, 60), box = { x: 0, y: 0, width: 400, height: 400 }, piece = plain(400, 400, [0, 0, 0]);
  for (let i = 0; i < 160000; i++) { const by = Math.round((i % 400 - 200) / 25); piece.data.set([120 + by, 120, 120 - by], i * 4); }
  putIn(picture, piece, mask, box);
  for (const x of [145, 255]) assert.ok(Math.abs(picture.data[(200 * 400 + x) * 4] - 120) <= 1, `at ${x}: ${picture.data[(200 * 400 + x) * 4]}`);
  // A small patch is all that isn't painted, beside a hard edge: it doesn't tint the repair.
  const two = plain(200, 200, [200, 200, 200]), all = { width: 200, height: 200, data: new Uint8ClampedArray(40000).fill(255) }, back = plain(200, 200, [200, 200, 200]);
  for (let i = 0; i < 40000; i++) if (i % 200 < 14 && i < 14 * 200) { all.data[i] = 0; back.data[i * 4] = 218; }
  putIn(two, back, all, { x: 0, y: 0, width: 200, height: 200 });
  assert.deepEqual([...two.data.slice((100 * 200 + 100) * 4, (100 * 200 + 100) * 4 + 3)], [200, 200, 200]);
});

test('a spot is covered in a colour the picture doesn’t have', () => {
  const mask = disc(160, 120, 80, 60, 30), at = (p, x, y) => [...p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];
  const grey = plain(160, 120, [60, 90, 120]), a = covered(grey, mask);
  assert.deepEqual([a.name, at(a.picture, 80, 60), at(a.picture, 5, 5), at(grey, 80, 60)], ['pink', [255, 0, 200, 255], [60, 90, 120, 255], [60, 90, 120, 255]]);
  assert.equal(covered(plain(160, 120, [250, 20, 190]), mask).name, 'green');
});

test('what sticks out of the paint goes in whole; a change all around it doesn’t', () => {
  const before = plain(400, 300, [60, 90, 120]), paint = disc(400, 300, 200, 150, 50), made = { ...before, data: before.data.slice() };
  const put = (p, x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) p.data.set([230, 220, 210], (y * 400 + x) * 4); };
  const all = { most: 40, grow: 8, soft: 6 }, on = (m, x, y) => m.data[y * 400 + x];
  put(made, 170, 130, 230, 170);
  assert.equal(reach(before, made, paint, all), paint, 'nothing sticks out: the paint itself');
  const cord = { ...before, data: before.data.slice() }; // a dark cord that hung there, right where the paint ends, and is gone
  for (let y = 120; y < 180; y++) for (let x = 246; x < 249; x++) cord.data.set([5, 5, 5], (y * 400 + x) * 4);
  const edge = reach(cord, before, paint, all), clean = putIn({ ...cord, data: cord.data.slice() }, before, edge, { x: 0, y: 0, width: 400, height: 300 }, { soft: 6, grow: 8 });
  assert.deepEqual([...clean.data.slice((150 * 400 + 247) * 4, (150 * 400 + 247) * 4 + 3)], [60, 90, 120], 'nothing of it shines through the soft edge');
  put(made, 230, 140, 275, 160); // a tail, 25 past the paint
  put(made, 20, 20, 60, 60);     // and something that has nothing to do with it
  const wide = reach(before, made, paint, all);
  assert.deepEqual([on(wide, 270, 150), on(wide, 274, 142), on(wide, 300, 150), on(wide, 40, 40), on(wide, 200, 95)], [255, 255, 0, 0, 0]);
  put(made, 275, 140, 390, 160);
  assert.equal(on(reach(before, made, paint, all), 320, 150), 0, 'no further than it may');
  put(made, 0, 0, 400, 300);
  assert.equal(reach(before, { ...made, data: made.data.map((v, i) => (i % 4 === 3 ? 255 : (i >> 2) % 7 < 3 ? 20 : v)) }, paint, { ...all, most: 200 }), paint, 'changed all over');
  // Something new beside the spot isn't a shift of the colours.
  const lit = { ...before, data: before.data.map((v, i) => (i % 4 === 3 ? 255 : v + 6)) };
  for (let y = 120; y < 180; y++) for (let x = 250; x < 290; x++) lit.data.set([255, 255, 255], (y * 400 + x) * 4);
  assert.deepEqual(shift(before, lit, grown(paint, 8)), [6, 6, 6]);
});

test('the edge is soft inside the paint, also in a thin line', () => {
  const mask = disc(200, 200, 100, 100, 50), a = softened(mask, 12), row = x => a[100 * 200 + x];
  assert.deepEqual([row(49), row(100)], [0, 1]);
  assert.ok(row(51) > 0 && row(51) < 0.2 && row(56) > row(53) && row(66) === 1);
  const thin = { width: 60, height: 20, data: new Uint8ClampedArray(1200).map((_, i) => (Math.floor(i / 60) >= 8 && Math.floor(i / 60) <= 11 ? 255 : 0)) };
  assert.ok(Math.max(...softened(thin, 12)) > 0.95, 'the middle of a thin line is all new');
  assert.equal(distances(mask, true)[0], 0);
  // A thin cord that hangs from something large: its middle is all new too.
  const both = disc(300, 200, 60, 100, 50);
  for (let y = 98; y <= 102; y++) for (let x = 60; x < 290; x++) both.data[y * 300 + x] = 255;
  const soft = softened(both, 12);
  assert.ok(soft[100 * 300 + 220] > 0.95, `the cord: ${soft[100 * 300 + 220]}`);
  assert.ok(soft[100 * 300 + 12] < 0.3, 'and the large part keeps its wide soft edge');
});

test('the piece has room around the spot, stays in the picture and has a size the model takes', () => {
  const picture = { width: 1536, height: 1024 };
  for (const spot of [{ x: 700, y: 400, width: 90, height: 120 }, { x: 0, y: 0, width: 3, height: 3 }, { x: 1500, y: 1000, width: 36, height: 24 }, { x: 0, y: 500, width: 1536, height: 20 }, { x: 0, y: 0, width: 1536, height: 1024 }]) {
    const { box, size } = pieceFor(spot, picture, { snap: 32 });
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1536 && box.y + box.height <= 1024, JSON.stringify(box));
    assert.ok(box.x <= spot.x && box.y <= spot.y && box.x + box.width >= spot.x + spot.width && box.y + box.height >= spot.y + spot.height, 'the whole spot is in it');
    assert.ok(size.width % 32 === 0 && size.height % 32 === 0 && size.width * size.height < 1.1 * 1024 * 1024, JSON.stringify(size));
    assert.ok(Math.abs(size.width / size.height / (box.width / box.height) - 1) < 0.05, 'the same shape');
    assert.ok(size.width <= 4 * box.width + 32, 'not blown up without end');
  }
  for (const spot of [{ x: 700, y: 400, width: 90, height: 120 }, { x: 0, y: 500, width: 700, height: 20 }]) { const { box, size } = pieceFor(spot, picture, { square: true }); assert.ok(box.width === box.height && size.width === size.height, JSON.stringify(box)); }
  const long = pieceFor({ x: 0, y: 500, width: 1536, height: 20 }, picture, { square: true }).box;
  assert.deepEqual(long, { x: 0, y: 0, width: 1536, height: 1024 }, 'as square as the picture allows');
  const small = pieceFor({ x: 10, y: 10, width: 20, height: 20 }, { width: 200, height: 120 });
  assert.deepEqual(small.box, { x: 0, y: 0, width: 200, height: 120 }, 'a small picture is seen whole');
});

test('what a size is good for', () => {
  assert.equal(goodFor({ width: 1024, height: 1024 }), 'the web');
  assert.equal(goodFor({ width: 3840, height: 2160 }), 'a 4K screen');
  assert.equal(goodFor({ width: 2160, height: 3840 }), 'a 4K screen');
  assert.equal(printsAt({ width: 3840, height: 2160 }), '33 × 18 cm (13 × 7 in)');
  assert.equal(printsAt({ width: 2480, height: 3508 }), '21 × 30 cm (8.5 × 11.5 in)');
});
