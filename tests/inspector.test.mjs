import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, sum } from '../public/inspector.js';

test('a number box reads sums, and only sums', () => {
  for (const [text, value] of [['45', 45], ['45+15', 60], ['-3', -3], ['2*(3+4)', 14], ['1/4', .25], ['1,5', 1.5], ['.5', .5], ['90°', 90], ['12 cm', 12], ['10 - 2 - 3', 5], ['8/2/2', 2], ['-(2+1)', -3], ['3×2', 6]]) assert.deepEqual(sum(text), { value }, text);
  assert.deepEqual(sum('+=5'), { by: 5 });
  assert.deepEqual(sum('-=5'), { by: -5 });
  assert.deepEqual(sum('*=2'), { times: 2 });
  assert.deepEqual(sum('/=2'), { times: .5 });
  for (const text of ['', '–', 'abc', '1+', '(1', '1 2', '1/0', '/=0', 'alert(1)', '1e999', '('.repeat(99)]) assert.equal(sum(text), null, text);
});
test('an edit is worked out for each thing from where it began, within its limits', () => {
  const ask = what => ({ value: null, by: null, times: null, ...what });
  assert.equal(answer(ask({ value: 10 }), 3), 10);
  assert.equal(answer(ask({ by: 10 }), 3), 13);
  assert.equal(answer(ask({ times: 2 }), 3), 6);
  assert.equal(answer(ask({ by: 100 }), 3, { min: 0, max: 50 }), 50);
});
