// Rows of pictures that fill the width (public/justify.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rowHeights } from '../public/justify.js';

// A row ends where the next picture no longer fits.
const rowsOf = (shapes, heights, width, gap) => {
  const rows = [[]]; let used = 0;
  shapes.forEach((shape, i) => {
    const w = shape * heights[i];
    if (rows.at(-1).length && used + gap + w > width + 0.01) { rows.push([]); used = 0; }
    used += (rows.at(-1).length ? gap : 0) + w; rows.at(-1).push(i);
  });
  return rows;
};
test('every row but the last fills the width, near the height asked for', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const width of [340, 572, 734, 1700]) for (const height of [120, 240]) {
    const shapes = Array.from({ length: 132 }, () => [9 / 16, 3 / 4, 1, 3 / 2, 16 / 9][Math.floor(random() * 5)]);
    const heights = rowHeights(shapes, { width, gap: 20, height }), rows = rowsOf(shapes, heights, width, 20);
    assert.equal(heights.length, 132);
    for (const row of rows.slice(0, -1)) {
      const wide = row.reduce((n, i) => n + shapes[i] * heights[i], 0) + 20 * (row.length - 1);
      assert(Math.abs(wide - width) < 0.01, `a row of ${wide} in ${width}`);
    }
    if (width > 700) assert(rows.slice(0, -1).every(r => heights[r[0]] > height * 0.6 && heights[r[0]] < height * 1.7), `near ${height}: ${rows.map(r => Math.round(heights[r[0]]))}`);
  }
});
test('few pictures keep the size asked for; none gets taller than the room or wider than the row', () => {
  assert.deepEqual(rowHeights([1, 1], { width: 1000, gap: 10, height: 200 }), [200, 200]);
  assert.deepEqual(rowHeights([16 / 9], { width: 160, gap: 10, height: 200 }), [90]);
  assert(rowHeights([0.5, 3, 3], { width: 600, gap: 10, height: 300, most: 320 }).every(h => h <= 320));
  assert.deepEqual(rowHeights([], { width: 600, gap: 10, height: 300 }), []);
  // A row that couldn't be filled without the next picture takes it, a little lower: no wide gap at its end.
  const full = rowHeights([0.56, 0.56, 1.78, 0.56], { width: 540, gap: 10, height: 240, most: 300 });
  assert(Math.abs(full[0] - (540 - 20) / 2.9) < 0.01 && full[1] === full[0] && full[2] === full[0], String(full));
  assert(rowHeights([0.56, 1.78], { width: 320, gap: 10, height: 240, most: 300 }).every(h => Math.abs(h - 310 / 2.34) < 0.01), 'on a phone too');
  // At the biggest size a picture is as tall as the room: it isn't halved to fill the width.
  assert.deepEqual(rowHeights([1.78, 1.78, 1.78], { width: 1400, gap: 10, height: 640, most: 640 }), [640, 640, 640]);
});
