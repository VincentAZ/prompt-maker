import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { validPosebook } from '../lib/poses.js';
import { FRAMES, PARTS, PART_ORDER, PRESETS, camera, drag, drawn, fitted, fromTurn, inRoom, inWords, mirrored, newPose, onPicture, reach, setSlider, sliderValue, solve, startFrom, toTurn } from '../public/pose-figure.js';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-poses-'));
process.env.PROMPT_MAKER_DATA = path.join(tmp, 'data');
process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
const store = await import('../lib/store.js');
test.before(() => store.init());
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

const far = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));
const preset = id => fitted(startFrom(newPose(), id));

test('the posebook starts with one standing figure, takes real poses and refuses broken ones', async () => {
  const book = await store.getPoses();
  assert.deepEqual(book.pages, [newPose()]);
  book.pages.push(preset('crossed'));
  book.current = 1;
  assert(validPosebook(book));
  const page = book.pages[1];
  for (const bad of [null, { ...page, rig: 2 }, { ...page, frame: 'huge' }, { ...page, extra: 1 }, { ...page, at: [0, Infinity, 0] }, { ...page, at: [0, 1] },
    { ...page, hands: ['open', 'claw'] }, { ...page, view: [0, 0, 9, 0, 0] }, { ...page, floor: 'yes' }, { ...page, turn: { ...page.turn, lKnee: [0, 'a', 0] } },
    { ...page, turn: { ...page.turn, tail: [0, 0, 0] } }, { ...page, turn: Object.fromEntries(Object.entries(page.turn).slice(1)) }]) {
    assert(!validPosebook({ current: 0, pages: [bad] }), JSON.stringify(bad)?.slice(0, 80));
  }
  for (const bad of [{ current: 2 }, { pages: [] }, { pages: Array(101).fill(page), current: 0 }]) {
    await assert.rejects(store.savePoses({ ...book, ...bad }), { status: 400 });
  }
});

test('poses save with a new revision, and a stale window cannot put back what another one changed', async () => {
  const book = await store.getPoses();
  const first = await store.savePoses({ ...book, pages: [preset('sitting'), preset('waving')], current: 1 });
  assert.notEqual(first.revision, book.revision);
  await assert.rejects(store.savePoses({ ...book, pages: [newPose()], current: 0 }), { status: 409 });
  const kept = await store.getPoses();
  assert.equal(kept.pages.length, 2);
  assert.equal(kept.current, 1);
  assert.equal(inWords(kept.pages[0]).split(',')[0], 'sitting');
});

test('Delete everything takes the poses and leaves one standing figure', async () => {
  await store.deleteAllHistory();
  assert.deepEqual((await store.getPoses()).pages, [newPose()]);
});

test('every starting pose is a sound pose with its feet on or above the floor, and reads as what it is', () => {
  const words = { standing: /^standing/, sitting: /^sitting/, crossed: /^sitting with legs crossed/, kneeling: /^kneeling/, walking: /^walking/, reaching: /arm raised/, hips: /hands on the hips/, waving: /right arm raised/ };
  for (const id of Object.keys(PRESETS)) {
    const page = preset(id);
    assert(validPosebook({ current: 0, pages: [page] }), id);
    const s = solve(page);
    for (const [name, at] of Object.entries(s.at)) assert(at.every(Number.isFinite) && at[1] > -.02, `${id}: ${name} at ${at}`);
    assert.match(inWords(page), words[id], id);
    const found = drawn(page, camera(page));
    assert.deepEqual(found.outside, [], `${id}: all of it fits in the picture`);
    assert.equal(found.body.filter(Boolean).length, 18, id);
  }
});

test('the stick figure has the points pose models expect, and a figure seen from behind has no face', () => {
  const front = preset('standing');
  const a = drawn(front, camera(front));
  assert.deepEqual([a.body.length, a.hands.map(h => h.length), a.face.length], [18, [21, 21], 70]);
  const [rShoulder, lShoulder] = [a.body[2], a.body[5]];
  assert(rShoulder[0] < lShoulder[0], 'facing the camera, the figure’s right is on the left of the picture');
  assert(far(a.body[1], [(rShoulder[0] + lShoulder[0]) / 2, (rShoulder[1] + lShoulder[1]) / 2]) < .01, 'the neck is midway between the shoulders in the picture');
  const back = fitted({ ...front, view: [180, 4, 1, 0, 0] });
  const b = drawn(back, camera(back));
  assert.equal(b.face, null);
  assert.deepEqual([b.body[0], b.body[14], b.body[15]], [null, null, null], 'no nose, no eyes');
  assert(b.body[16] && b.body[17], 'both ears');
  assert(b.body[2][0] > b.body[5][0], 'from behind, the figure’s right is on the right');
  assert.match(inWords(back), /seen from behind/);
  const cut = { ...front, view: [0, 4, 2.6, 0, 0] };
  assert(drawn(cut, camera(cut)).outside.length > 0, 'zoomed in, parts leave the picture and are named');
});

test('a dragged hand or foot lands where it was dragged, with the elbow behind and the knee in front', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (const id of Object.keys(PRESETS)) for (let i = 0; i < 40; i++) {
    const page = startFrom(newPose(), id), s = solve(page);
    const end = ['lWrist', 'rWrist', 'lAnkle', 'rAnkle'][i % 4], arm = end.endsWith('Wrist');
    const top = s.at[end.replace('Wrist', 'Shoulder').replace('Ankle', 'Hip')];
    const d = [rnd() - .5, rnd() - .5, rnd() - .5], k = (.25 + rnd() * .7) * (arm ? .5 : .8) / Math.hypot(...d);
    const target = top.map((n, j) => n + d[j] * k);
    const next = reach(page, end, target);
    assert(far(solve(next).at[end], target) < .012, `${id} ${end}`);
    const bend = next.turn[end.replace('Wrist', 'Elbow').replace('Ankle', 'Knee')][0];
    assert(arm ? bend <= .01 : bend >= -.01, `${id} ${end} bends the way a body does (${bend})`);
  }
  // A straight leg pulled to the side bends its knee forward, not across the other leg.
  const stand = newPose(), right = solve(stand).at.rAnkle;
  const pulled = solve(reach(stand, 'rAnkle', [right[0] - .2, right[1] + .25, right[2]]));
  assert(pulled.at.rKnee[2] > .15 && pulled.at.rKnee[0] < 0, `knee at ${pulled.at.rKnee}`);
});

test('dragging the hips down crouches with the feet planted; the floor handle moves the whole figure', () => {
  const page = newPose(), s = solve(page), cam = camera(page);
  const down = drag(page, 'hips', [0, .7, 0]), d = solve(down);
  assert.equal(down.at[1], .7);
  for (const foot of ['lAnkle', 'rAnkle']) assert(far(d.at[foot], s.at[foot]) < .012, foot);
  assert(down.turn.lKnee[0] > 30 && down.turn.rKnee[0] > 30, 'both knees bend');
  const spot = onPicture(cam, PARTS.base.at(s));
  const moved = drag(page, 'base', inRoom(cam, spot[0] + 120, spot[1], spot[2])), m = solve(moved);
  assert(moved.at[0] > page.at[0] + .05 && Math.abs(moved.at[1] - page.at[1]) < .02);
  assert(far(m.at.lAnkle.map((n, i) => n - moved.at[i]), s.at.lAnkle.map((n, i) => n - page.at[i])) < .001, 'the pose itself is unchanged');
});

test('turns survive a round trip, sliders read back what they set, and Mirror twice is the same pose', () => {
  for (const thigh of [false, true]) for (const turn of [[0, 0, 0], [30, -40, 50], [-90, 20, 10], [10, 170, -80], [89, 0, 90], [-120, 45, -30]]) {
    const M = fromTurn(turn, thigh), again = fromTurn(toTurn(M, thigh, turn), thigh);
    assert(M.every((n, i) => Math.abs(n - again[i]) < 1e-6), `${turn} ${thigh}`);
  }
  let page = newPose();
  for (const part of PART_ORDER) (PARTS[part].sliders || []).forEach(([, , , , , lo, hi], i) => {
    const value = Math.round((lo + hi) / 2 + (hi - lo) / 4);
    page = setSlider(page, part, i, value);
    assert.equal(sliderValue(page, part, i), value, `${part} ${i}`);
    assert.equal(sliderValue(setSlider(page, part, i, 9999), part, i), hi, 'kept within its range');
  });
  const pose = preset('waving');
  assert.deepEqual(mirrored(mirrored(pose)), pose);
  assert.match(inWords(mirrored(pose)), /left arm raised/);
  assert.deepEqual(Object.keys(FRAMES), ['square', 'portrait', 'tall', 'landscape', 'wide']);
});
