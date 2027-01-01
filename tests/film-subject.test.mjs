// What stays in view when a clip has to fill a film of another shape (public/film-subject.js).
import test from 'node:test';
import assert from 'node:assert/strict';
const { subjectView } = await import('../public/film-subject.js');
// A calm blue picture with somebody (skin, with a little detail) around [x, y].
const shot = (w, h, x, y, r = 8) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const px = i % w, py = Math.floor(i / w), on = Math.hypot(px - x, py - y) < r, n = (px + py) % 2 * 12; data.set(on ? [210 - n, 150 - n, 120 - n, 255] : [90, 120, 170, 255], i * 4); }
  return { width: w, height: h, data };
};
test('somebody at the side stays in a tall film, and low or high in a wide one', () => {
  const at = (x, y = 24) => subjectView([shot(96, 54, x, y)], 9 / 16);
  const [left] = at(14), [middle] = at(48), [right] = at(82);
  assert(left < 0.15 && right > 0.85 && Math.abs(middle - 0.5) < 0.06, `${left} ${middle} ${right}`);
  const wide = y => subjectView([shot(54, 96, 27, y)], 16 / 9);
  assert(wide(12)[1] < 0.15 && wide(84)[1] > 0.85); assert.equal(wide(12)[0], 0.5);
});
test('with nothing to see, and with the same shape, it stays in the middle', () => {
  const sky = { width: 96, height: 54, data: new Uint8ClampedArray(96 * 54 * 4).fill(140) };
  assert.deepEqual([subjectView([], 1), subjectView([sky], 9 / 16)], [[0.5, 0.5], [0.5, 0.5]]);
  assert.deepEqual(subjectView([shot(96, 54, 10, 20)], 96 / 54), [0.5, 0.5]);
});
test('a clip is judged over its whole length', () => {
  const [x] = subjectView([shot(96, 54, 14, 24), shot(96, 54, 20, 24), shot(96, 54, 26, 24)], 9 / 16);
  assert(x < 0.25);
});
test('a face weighs more than lights, steam and a busy wall on the other side', () => {
  const s = shot(96, 54, 24, 18, 7);
  for (let y = 0; y < 54; y++) for (let x = 50; x < 96; x++) { const n = (x * 7 + y * 13) % 5 * 14, pale = y < 27; s.data.set(pale ? [190 - n, 172 - n, 150 - n, 255] : [60 + n, 70 + n, 80 + n, 255], (y * 96 + x) * 4); }
  const [x] = subjectView([s], 9 / 16);
  assert(x < 0.25, `${x}`);
});
