// The pictures on Create, handed to other workflows in a model test: by what they show, not by where they stand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { picturesFor } from '../public/picture-roles.js';

const place = { label: 'Place', file: 'beach.png' }, person = { label: 'Person', file: 'anna.png' }, plain = { label: '', file: 'one.png' };
const names = list => list.map(p => p?.file || null);

test('the person goes to the slot that asks for a person', () => {
  assert.deepEqual(names(picturesFor({ characterSheet: true }, [{ label: 'Person' }], [place, person])), ['anna.png']);
  assert.deepEqual(names(picturesFor({ characterSheet: true }, [], [place, person])), ['anna.png'], 'also when the workflow has no label');
  assert.deepEqual(names(picturesFor({}, [{ label: 'Place' }, { label: 'Person' }], [place, person])), ['beach.png', 'anna.png']);
});
test('without a name in common they go in order', () => {
  assert.deepEqual(names(picturesFor({}, [{ label: 'Picture to edit' }, { label: 'Another picture' }], [place, person])), ['beach.png', 'anna.png']);
  assert.deepEqual(names(picturesFor({}, [], [plain])), ['one.png']);
  assert.deepEqual(names(picturesFor({}, [{ label: 'Place' }, { label: 'Person' }], [plain])), ['one.png', null], 'the second one is missing, and is said to be');
});
test('no picture is used twice, and an empty place stays empty', () => {
  assert.deepEqual(names(picturesFor({}, [{ label: 'Person' }, { label: 'Another picture of them' }], [place, person])), ['anna.png', null]);
  assert.deepEqual(names(picturesFor({}, [{}, {}], [null, person])), [null, 'anna.png']);
  assert.deepEqual(names(picturesFor({}, [], [])), [null]);
});
