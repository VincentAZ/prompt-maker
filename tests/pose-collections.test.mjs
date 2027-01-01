import test from 'node:test';
import assert from 'node:assert/strict';
import { validPosebook } from '../lib/poses.js';
import { validScenes } from '../lib/scenes.js';
import { validSketchbook } from '../lib/sketches.js';
import { ADULT_POSES } from '../public/adult-poses.js';
import { poseAllowed, visiblePage } from '../public/pose-collections.js';
import { PRESETS, camera, cutOff, figuresOf, limbsOf, limbsSeen, marksOf, newPose, putter } from '../public/pose-figure.js';
import { cleared, reachable } from '../public/sketch-marks.js';
import { newScene, placePose } from '../public/studio3d-data.js';
import { STARTERS } from '../public/studio3d-starters.js';

test('40 distinct opt-in poses, separate from the eight ordinary poses and all ready scenes', () => {
  assert.equal(Object.keys(PRESETS).length, 8);
  assert.equal(ADULT_POSES.length, 40);
  for (const [kind, count] of [['Intimate', 12], ['Erotic', 12], ['Sex', 16]]) {
    const entries = ADULT_POSES.filter(e => e.kind === kind);
    assert.equal(entries.length, count);
    if (kind !== 'Erotic') assert(entries.every(e => e.page.people.length === 2));
  }
  assert.equal(new Set(ADULT_POSES.map(e => e.id)).size, 40);
  assert.equal(new Set(ADULT_POSES.map(e => JSON.stringify(e.page.people.map(p => p.body.turn)))).size, 40);
  assert(STARTERS.every(e => !e.page.items.some(i => i.adult)));
  const pages = ADULT_POSES.map(e => e.page);
  assert(validPosebook({ current: 0, pages }));
  for (const { name, page } of ADULT_POSES) {
    assert.equal(page.adult, true);
    assert(!JSON.stringify(page).includes(name));
    assert(!cutOff(page), name);
    assert.equal(marksOf(page).length, page.people.length);
    const cam = camera(page);
    for (const { body, place } of page.people) {
      assert.equal(place.size, 1);
      const put = putter(place);
      const floor = Math.min(...limbsOf(body).map(({ a, b, r }) => Math.min(put(a)[1], put(b)[1]) - r));
      assert(floor >= -.001 && floor < .16, name); // floor or a partner’s lap
      for (const { limb: [x, y, u, v, w] } of limbsSeen(body, cam, put)) {
        assert(Math.min(x, y, u, v, cam.W - x, cam.W - u, cam.H - y, cam.H - v) >= w / 2, name);
      }
    }
  }
});

test('each pose transfers to a blank scene with all people and a valid view, without the seat or title', () => {
  for (const { name, page } of ADULT_POSES) {
    const scene = newScene();
    const ids = placePose(scene, structuredClone(page), scene.items[0], null, () => 'other');
    assert.equal(ids.length, page.people.length);
    assert.equal(scene.frame, page.frame);
    assert(validScenes({ current: 0, pages: [scene] }), name);
    assert(!JSON.stringify(scene).includes(name));
    scene.items.forEach((item, i) => {
      assert.equal(item.adult, true);
      assert.equal(item.id, ids[i]);
      assert(!Object.hasOwn(item.body, 'seat'));
      assert.deepEqual(item.body.turn, page.people[i].body.turn);
      assert.deepEqual(item.position, page.people[i].place.at);
    });
  }
});

test('in a set, the pair keeps the chosen person’s size and group, with the props and camera untouched', () => {
  const scene = newScene(), pose = structuredClone(ADULT_POSES[0].page);
  scene.items.push({ kind: 'group', name: 'Group', id: 'g' });
  const anchor = Object.assign(scene.items[0], { scale: [1.2, 1.2, 1.2], position: [2, .2, -1], parent: 'g' });
  const old = structuredClone(scene);
  const ids = placePose(scene, pose, anchor, null, () => 'two');
  assert.deepEqual(ids, ['p1', 'two']);
  assert.deepEqual(scene.camera, old.camera);
  assert.deepEqual(scene.items[2], old.items[1]);
  assert.equal(scene.items[0].parent, 'g');
  assert.equal(scene.items[1].parent, 'g');
  const [a, b] = scene.items;
  assert.deepEqual(b.scale, [1.2, 1.2, 1.2]);
  const distance = (p, q) => Math.hypot(...p.map((v, i) => v - q[i]));
  const gap = distance(...pose.people.map(p => p.place.at));
  assert(Math.abs(distance(a.position, b.position) - gap * 1.2) < 1e-6);
  assert(validScenes({ current: 0, pages: [scene] }));
  assert(!validScenes({ current: 0, pages: [{ ...scene, items: [{ ...a, adult: 'yes' }, b, scene.items[2]] }] }));
  const prop = STARTERS[0].page.items.find(i => i.prop);
  assert(!validScenes({ current: 0, pages: [{ ...scene, items: [{ ...prop, adult: true }] }] }));
  const more = newScene();
  let number = 1;
  assert.equal(placePose(more, pose, null, [3, 0, 2], () => 'p' + (++number)).length, 2);
  assert.equal(more.items.length, 3);
  assert(validScenes({ current: 0, pages: [more] }));
});

test('figures keep their visibility in Sketch, including the People palette and copies sent to Create', () => {
  const person = mark => ({ kind: 'person', ink: '#202731', weight: 9, fill: false, label: '', ...mark });
  const plain = person(marksOf(newPose())[0]);
  assert(!Object.hasOwn(plain, 'adult'));
  const valid = page => validSketchbook({ current: 0, pages: [page] });
  for (const { name, page } of ADULT_POSES) {
    for (const marks of [marksOf(page), figuresOf(page)]) {
      assert(marks.length === page.people.length && marks.every(mark => mark.adult === true), name);
      const sketch = { frame: 'portrait2', items: [plain, ...marks.map(person)] };
      assert(valid(sketch), name);
      assert.deepEqual(sketch.items.filter(reachable(sketch)), [plain]);
      assert.deepEqual(visiblePage(sketch).items, [plain]);
      assert.deepEqual(cleared(sketch).items, marks.map(person));
      assert.equal(sketch.items.length, marks.length + 1);
    }
  }
  assert(!valid({ frame: 'square', items: [{ ...plain, adult: 'yes' }] }));
});

test('only explicit consent in this browser reveals marked figures, with storage unavailable treated as off', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const page = ADULT_POSES[0].page;
  try {
    for (const value of [null, '', 'yes', '1', 'false', 'TRUE', 'true']) {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => k === 'pm.adultPoses' ? value : 'true' } });
      assert.equal(poseAllowed(page), value === 'true');
      assert(poseAllowed(newPose()));
      assert(!validPosebook({ current: 0, pages: [{ ...page, adult: value }] }));
    }
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('No storage'); } });
    assert(!poseAllowed(page));
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
});
