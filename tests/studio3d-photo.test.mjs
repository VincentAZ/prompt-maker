import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneFromPhoto } from '../public/studio3d-photo.js';
import { validScenes } from '../lib/scenes.js';
import { solve } from '../public/pose-figure.js';
import { startingBody } from '../public/studio3d-data.js';

function person(x) {
  const points = Array.from({ length: 70 }, () => [0, 0, 0]);
  const { at } = solve(startingBody('sitting'));
  for (const [i, joint] of ['lShoulder','rShoulder','lElbow','rElbow','lHip','rHip','lKnee','rKnee','lAnkle','rAnkle'].entries()) {
    const [x, y, z] = at[joint];
    points[i + 5] = [x, -y, -z];
  }
  return { points, camera: [x, 1.4, 3] };
}

test('photo rays preserve the lens, place a cup on the table, turn a seat and report omissions', () => {
  const { page, left } = sceneFromPhoto({ people: [], fov: 90, things: [
    { name: 'cup', box: [390, 370, 20, 10] }, { name: 'diningtable', box: [200, 375, 400, 75] },
    { name: 'chair', box: [560, 350, 80, 100] }, { name: 'cat', box: [0, 0, 30, 30] },
    { name: 'truck', box: [0, 310, 100, 1] },
  ] }, [800, 600]);
  assert.deepEqual(left, ['cat']);
  assert.deepEqual(page.camera.from, [0, 1.5, 0]);
  assert(Math.abs(page.items[0].position[2] + 3) < 1e-8);
  assert(Math.abs(page.items[1].position[1] - .75) < .002);
  assert.equal(page.items[2].rotation[1], -90);
  assert.equal(page.items[3].scale[0], .5);
  const book = { current: 0, pages: [page] };
  assert(validScenes(book));
  for (const bad of [[1, 0], ['10', 10], [10, 1537], [1.5, 2], [1]]) {
    page.photoSize = bad;
    assert(!validScenes(book));
  }
});

test('two seated people keep separate positions and receive different chairs', () => {
  const { page } = sceneFromPhoto({ people: [person(-.6), person(.6)], fov: 45, things: [
    { name: 'chair', box: [450, 300, 120, 300] }, { name: 'chair', box: [200, 300, 120, 300] },
  ] }, [800, 600]);
  assert(validScenes({ current: 0, pages: [page] }));
  const [a, b, right, left] = page.items;
  assert(Math.abs(a.position[0] + .6) < .01 && Math.abs(b.position[0] - .6) < .01);
  assert.deepEqual(left.position, a.position);
  assert.deepEqual(right.position, b.position);
});
