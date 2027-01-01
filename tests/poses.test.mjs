import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { validBody, validPosebook } from '../lib/poses.js';
import { validSketchbook } from '../lib/sketches.js';
import { FRAMES, MOST_PEOPLE, PARTS, PART_ORDER, PRESETS, ZOOM, gripOf, held, pinned, swing, towards, turnedBy, zoomOf, zoomedTo, addPerson, anyoneShown, bodyWords, camera, cutOff, drag, drawn, fitted, fromTurn, inRoom, inWords, limbsOf, lookFrom, markOf, marksOf, figuresOf, mirrored, moved, newPose, onPicture, putter, reach, setSlider, sliderValue, solve, startFrom, startingBody, toTurn, unputter, upgraded, withPerson, zoomedAt } from '../public/pose-figure.js';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-poses-'));
process.env.PROMPT_MAKER_DATA = path.join(tmp, 'data');
process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
const store = await import('../lib/store.js');
test.before(() => store.init());
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

const far = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));
// A page with one person in a starting pose, and that person's body.
const preset = id => { const page = newPose(); return fitted(withPerson(page, 0, startFrom(page.people[0], id))); };
const body = page => page.people[0].body;
const withBody = (page, next) => withPerson(page, 0, { ...page.people[0], body: next });
const found = page => drawn(body(page), camera(page), putter(page.people[0].place));

test('the browser’s opt-in cannot move to another browser or survive clearing all work', async () => {
  await store.keepWindowPrefs({ 'pm.adultPoses': 'true', 'pm.uiTheme': 'sage' });
  assert.deepEqual((await store.getWindowPrefs()).prefs, { 'pm.uiTheme': 'sage' });
  await store.dropWindowPrefs();
});

test('the posebook starts with one standing figure, takes real poses and refuses broken ones', async () => {
  const book = await store.getPoses();
  assert.deepEqual(book.pages, [newPose()]);
  book.pages.push(preset('crossed'));
  book.current = 1;
  assert(validPosebook(book));
  const page = book.pages[1];
  const one = page.people[0], b = one.body;
  const other = (change, place = {}) => ({ ...page, people: [{ body: { ...b, ...change }, place: { ...one.place, ...place } }] });
  for (const bad of [null, { ...page, rig: 3 }, { ...page, frame: 'huge' }, { ...page, extra: 1 }, other({ at: [0, Infinity, 0] }), other({ at: [0, 1] }),
    other({ hands: ['open', 'claw'] }), { ...page, view: [0, 0, 13, 0, 0] }, { ...page, view: [0, 0, .03, 0, 0] }, { ...page, view: [0, 0, 1, 12.5, 0] }, { ...page, floor: 'yes' }, other({ turn: { ...b.turn, lKnee: [0, 'a', 0] } }),
    other({ turn: { ...b.turn, tail: [0, 0, 0] } }), other({ turn: Object.fromEntries(Object.entries(b.turn).slice(1)) }), other({ seat: 'yes' }), other({ extra: 1 }),
    other({}, { size: 3 }), other({}, { turn: 400 }), other({}, { at: [0, 0, 20] }), other({}, { extra: 1 }), { ...page, people: [] }, { ...page, people: Array(MOST_PEOPLE + 1).fill(one) },
    { ...page, people: [{ body: b }] }]) {
    assert(!validPosebook({ current: 0, pages: [bad] }), JSON.stringify(bad)?.slice(0, 80));
  }
  assert(validPosebook({ current: 0, pages: [{ ...page, people: Array(MOST_PEOPLE).fill(one) }] }), 'six people');
  const { seat, ...bare } = b;
  assert(validBody(bare) && validBody(b) && !validBody({ ...bare, place: 1 }), 'a body with or without a seat, and nothing else');
  for (const bad of [{ current: 2 }, { pages: [] }, { pages: Array(201).fill(page), current: 0 }]) {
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
    const s = solve(body(page));
    for (const [name, at] of Object.entries(s.at)) assert(at.every(Number.isFinite) && at[1] > -.02, `${id}: ${name} at ${at}`);
    assert.match(inWords(page), words[id], id);
    const seen = found(page);
    assert.deepEqual(seen.outside, [], `${id}: all of it fits in the picture`);
    assert(!cutOff(page), id);
    assert.equal(seen.body.filter(Boolean).length, 18, id);
    for (const { a, b, r } of limbsOf(body(page))) assert([...a, ...b, r].every(Number.isFinite) && Math.min(a[1], b[1]) - r > -.03, `${id}: the mannequin stays on the floor`);
  }
});

test('the stick figure has the points pose models expect, and a figure seen from behind has no face', () => {
  const front = preset('standing');
  const a = found(front);
  assert.deepEqual([a.body.length, a.hands.map(h => h.length), a.face.length], [18, [21, 21], 70]);
  const [rShoulder, lShoulder] = [a.body[2], a.body[5]];
  assert(rShoulder[0] < lShoulder[0], 'facing the camera, the figure’s right is on the left of the picture');
  assert(far(a.body[1], [(rShoulder[0] + lShoulder[0]) / 2, (rShoulder[1] + lShoulder[1]) / 2]) < .01, 'the neck is midway between the shoulders in the picture');
  const back = fitted({ ...front, view: [180, 4, 1, 0, 0] });
  const b = found(back);
  assert.equal(b.face, null);
  assert.deepEqual([b.body[0], b.body[14], b.body[15]], [null, null, null], 'no nose, no eyes');
  assert(b.body[16] && b.body[17], 'both ears');
  assert(b.body[2][0] > b.body[5][0], 'from behind, the figure’s right is on the right');
  assert.match(inWords(back), /seen from behind/);
  const cut = { ...front, view: [0, 4, 2.6, 0, 0] };
  assert(found(cut).outside.length > 0 && cutOff(cut) && found(cut).body.filter(Boolean).length === 18, 'zoomed in, parts leave the picture and are named, and are still known');
});

test('a dragged hand or foot lands where it was dragged, with the elbow behind and the knee in front', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (const id of Object.keys(PRESETS)) for (let i = 0; i < 40; i++) {
    const page = startingBody(id), s = solve(page);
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
  const stand = startingBody('standing'), right = solve(stand).at.rAnkle;
  const pulled = solve(reach(stand, 'rAnkle', [right[0] - .2, right[1] + .25, right[2]]));
  assert(pulled.at.rKnee[2] > .15 && pulled.at.rKnee[0] < 0, `knee at ${pulled.at.rKnee}`);
});

test('a foot lifted past hip height keeps its knee in front: no flip on a high kick', () => {
  const stand = startingBody('standing'), foot = solve(stand).at.rAnkle;
  let last = null;
  for (let lift = .1; lift <= 1.25; lift += .05) {
    const kicked = reach(stand, 'rAnkle', [foot[0], foot[1] + lift, foot[2] + .55]), s = solve(kicked);
    if (last) assert(far(s.at.rKnee, last) < .16, `the knee moved ${far(s.at.rKnee, last).toFixed(2)} m in one small step at ${lift.toFixed(2)}`);
    assert(Math.abs(kicked.turn.rHip[1]) < 100, `thigh twist ${kicked.turn.rHip[1]} at ${lift.toFixed(2)}`);
    last = s.at.rKnee;
  }
});

test('turning the view keeps a figure that stands to one side in the picture', () => {
  const aside = fitted(withPerson(newPose(), 0, moved(newPose().people[0], { at: [.5, 0, .2] })));
  assert.deepEqual(found(aside).outside, []);
  for (const around of [90, 180, 270, 45]) {
    const turned = { ...aside, view: lookFrom(aside, around, 4) };
    assert.deepEqual(found(turned).outside, [], `from ${around}`);
    assert(validPosebook({ current: 0, pages: [turned] }));
  }
  assert.deepEqual(lookFrom(newPose(), 0, 4), newPose().view, 'the same view is the same view');
});

test('bending forward is not lying down', () => {
  const stand = newPose();
  const bent = withBody(stand, setSlider(body(stand), 'chest', 0, 70));
  assert.match(inWords(bent), /^standing, bending forward, .*facing the camera$/);
  const flat = withBody(stand, { ...body(stand), turn: { ...body(stand).turn, hips: [-90, 0, 0] }, at: [0, .2, 0] });
  assert.match(inWords(flat), /^lying down/);
  assert.equal(bodyWords(startingBody('crossed')), 'sitting with legs crossed', 'the words of a body alone have no camera in them');
});

test('dragging the hips down crouches with the feet planted; moving a person moves all of them and leaves the pose', () => {
  const page = startingBody('standing'), s = solve(page);
  const down = drag(page, 'hips', [0, .7, 0]), d = solve(down);
  assert.equal(down.at[1], .7);
  for (const foot of ['lAnkle', 'rAnkle']) assert(far(d.at[foot], s.at[foot]) < .012, foot);
  assert(down.turn.lKnee[0] > 30 && down.turn.rKnee[0] > 30, 'both knees bend');
  assert.equal(drag(page, 'base', [1, 0, 1]), page, 'the floor handle is not a move of the body');
  const one = { body: page, place: { at: [0, 0, 0], turn: 0, size: 1 } };
  const there = moved(one, { at: [1.2, 0, -.5], turn: 90, size: .8 }), put = putter(there.place), back = unputter(there.place);
  assert.equal(there.body, one.body, 'the pose itself is unchanged');
  assert(far(put(s.at.lAnkle), [1.2 + s.at.lAnkle[2] * .8, s.at.lAnkle[1] * .8, -.5 - s.at.lAnkle[0] * .8]) < 1e-9, 'turned a quarter to their left, at four fifths the size');
  assert(far(back(put(s.at.head)), s.at.head) < 1e-9, 'and back again');
  assert.deepEqual([moved(one, { at: [99, -5, 0] }).place.at, moved(one, { turn: 270 }).place.turn, moved(one, { size: 9 }).place.size], [[8, 0, 0], -90, 1.5], 'kept within the room');
});

test('several people: each is drawn, the far one first; a starting pose keeps where they stand; words read left to right', () => {
  let page = addPerson(newPose());
  assert.equal(page.people.length, 2);
  assert(page.people[1].place.at[0] > page.people[0].place.at[0] + .5, 'the new person stands to the right of the picture');
  page = fitted(withPerson(page, 1, startFrom(page.people[1], 'sitting')));
  assert.deepEqual(page.people[1].place.at, addPerson(newPose()).people[1].place.at, 'a starting pose leaves their place');
  assert(page.people[1].body.seat && !cutOff(page), 'and everyone fits');
  assert(validPosebook({ current: 0, pages: [page] }));
  assert.equal(inWords(page), 'two people: on the left, standing, facing the camera; on the right, sitting, facing the camera');
  const cam = camera(page), both = page.people.map(p => drawn(p.body, cam, putter(p.place)));
  assert(both.every(f => f.body.filter(Boolean).length === 18 && f.seen), 'both whole');
  assert(both[0].body[0][0] < both[1].body[0][0], 'person 1 is on the left');
  // Turned to face each other, and one of them half the height.
  const facing = withPerson(withPerson(page, 0, moved(page.people[0], { turn: 90 })), 1, moved(page.people[1], { turn: -90, size: .5 }));
  assert.match(inWords(facing), /on the left, standing, seen from the side; on the right, sitting, seen from the side/);
  const small = drawn(facing.people[1].body, camera(facing), putter(facing.people[1].place));
  const tall = (f => Math.abs(f.body[10][1] - f.body[0][1]));
  assert(tall(small) < tall(both[0]) * .5, 'the smaller person is smaller in the picture');
  // Six at most, and three described.
  let crowd = page;
  for (let i = 0; i < 8; i++) crowd = addPerson(crowd);
  assert.equal(crowd.people.length, MOST_PEOPLE);
  crowd = fitted(crowd);
  assert(!cutOff(crowd) && validPosebook({ current: 0, pages: [crowd] }), 'six people fit in one picture');
  assert.match(inWords(crowd), /^six people, from left to right: first, standing, .*; second, sitting, .*; third, standing, .*; and three more$/);
  const copy = addPerson(page, page.people[1]);
  assert.deepEqual(copy.people[2].body, page.people[1].body);
  assert.notEqual(copy.people[2].body.turn, page.people[1].body.turn, 'a copy is its own');
});

test('a close-up: what is in the picture is what is drawn, nothing is behind the camera, and the words say the framing', () => {
  const page = newPose(), cam = camera(page), head = found(page).body[0]; // the nose: what is under the pointer is the face
  assert.deepEqual(ZOOM, [.25, 12]);
  assert.equal(inWords(page), 'standing, facing the camera', 'a whole person needs no framing words');
  const words = {};
  for (const zoom of [2, 2.6, 3, 8, 12]) {
    const close = { ...page, view: zoomedAt(page, zoom, head[0], head[1]) };
    assert(validPosebook({ current: 0, pages: [close] }), `zoom ${zoom}`);
    const c = camera(close), at = found(close).body[0];
    assert(far(at, head) < 12, `zooming ${zoom}× keeps the spot under the pointer (${at})`);
    assert(c.reach >= 4.2 / 2.6 - 1e-9, 'past 2.6× the lens narrows: the camera comes no nearer');
    const reaching = startingBody('reaching'), s = solve(reaching);
    assert(Object.values(s.at).every(p => onPicture(c, p)), 'a hand held out is still in front of the camera');
    words[zoom] = inWords(close);
  }
  assert.match(words[2], /^standing, facing the camera, from the (waist|hips) up$/);
  assert.match(words[3], /from the waist up$/);
  const square = fitted({ ...page, frame: 'square' }), top = onPicture(camera(square), PARTS.head.at(solve(body(square))));
  assert.match(inWords({ ...square, view: zoomedAt(square, 5, top[0], top[1]) }), /head and shoulders$/);
  assert.match(words[12], /close-up of the face$/);
  const face = { ...page, view: zoomedAt(page, 12, head[0], head[1]) }, seen = found(face);
  assert(seen.face.filter(q => q[0] >= 0 && q[1] >= 0 && q[0] < 832 && q[1] < 1248).length > 30 && !seen.inside[2] && !seen.inside[5] && seen.body[2], 'only the face is in the picture; the shoulders are known, off its edge, so a limb that leaves the picture is drawn up to the edge');
  // A close-up of a thigh has no joint in it, and still shows the limb that crosses it.
  const knee = onPicture(cam, solve(body(page)).at.lKnee), hip = onPicture(cam, solve(body(page)).at.lHip);
  const thigh = { ...page, view: zoomedAt(page, 12, (knee[0] + hip[0]) / 2, (knee[1] + hip[1]) / 2) };
  // (zoomedAt keeps that spot where it is: slide it to the middle of the picture)
  const mid = found(thigh), spotNow = [(mid.body[11][0] + mid.body[12][0]) / 2, (mid.body[11][1] + mid.body[12][1]) / 2];
  assert(!mid.inside.some(Boolean) && mid.seen && spotNow[0] > 0 && spotNow[0] < 832 && spotNow[1] > 0 && spotNow[1] < 1248, `a thigh alone (${spotNow})`);
  assert.equal(inWords(thigh), 'facing the camera, close-up of the legs', 'no joint is in it: the limb that crosses names it');
  // The words say what the picture shows, not what it leaves out: a prompt that names the legs asks for them.
  const crossed = preset('crossed'), crown = onPicture(camera(crossed), PARTS.head.at(solve(body(crossed))));
  assert.equal(inWords(crossed), 'sitting with legs crossed, facing the camera');
  assert.equal(inWords({ ...crossed, view: zoomedAt(crossed, 12, crown[0], crown[1]) }), 'facing the camera, close-up of the face');
  const waist = inWords({ ...crossed, view: zoomedAt(crossed, 2.2, crown[0], crown[1]) });
  assert(/^sitting, facing the camera, from the (hips|waist) up$/.test(waist) || /legs crossed.*knees up$/.test(waist), waist);
  const waving = preset('waving'), foot = onPicture(camera(waving), solve(body(waving)).at.lAnkle);
  assert(inWords(waving).includes('arm raised') && !inWords({ ...waving, view: zoomedAt(waving, 6, foot[0], foot[1]) }).includes('arm'), 'a raised arm that is not in the picture is not in the words');
  assert.equal(bodyWords(body(crossed)), 'sitting with legs crossed', 'the body alone says all of it');
  // Someone who is not in the picture is not in the words.
  const two = addPerson(page), alone = { ...two, view: zoomedAt(two, 2.6, head[0], head[1]) };
  assert(!inWords(alone).includes('two people'), inWords(alone));
});

test('zooming in on someone who stands near stops short of them, and the view turns around them', () => {
  for (const near of [1, 2, 3, 6]) for (const frame of ['portrait', 'wide']) {
    let page = { ...newPose(frame) };
    page = fitted(withPerson(page, 0, moved(page.people[0], { at: [.5, 0, near] })));
    assert(!cutOff(page), `Fit shows someone ${near} m near whole`);
    const face = () => found(page).body[0]; // the nose
    const start = face();
    for (let zoom = page.view[2] * 1.25; ; zoom = Math.min(12, page.view[2] * 1.25)) {
      page = { ...page, view: zoomedAt(page, zoom, face()[0], face()[1]) };
      const at = face(), seen = found(page);
      assert(at && seen.seen && seen.face.every(Boolean), `${near} m near, ${page.view[2]}×: still in front of the camera`);
      assert(far(at, start) < 14, `the face stays under the pointer (${at} from ${start})`);
      assert(validPosebook({ current: 0, pages: [page] }));
      if (page.view[2] >= 12) break;
    }
    assert.match(inWords(page), /close-up of the face$/);
    // Turning the view keeps looking at them.
    const turned = { ...page, view: lookFrom(page, page.view[0] + 10, 4) };
    assert(found(turned).seen && validPosebook({ current: 0, pages: [turned] }), `turned 10° at 12×, ${near} m near`);
    // Zooming back out past 2.6× leaves them where they are in the picture.
    let out = page;
    for (const zoom of [6, 2.6, 2, 1]) {
      const before = found(out).body[0];
      out = { ...out, view: zoomedAt(out, zoom, before[0], before[1]) };
      assert(far(before, found(out).body[0]) < 14, `zooming out to ${zoom}× (${before} to ${found(out).body[0]})`);
    }
  }
  // Fit holds for people spread deep and wide, and a pose saved with five view numbers still opens.
  let crowd = newPose('landscape');
  for (let i = 1; i < MOST_PEOPLE; i++) crowd = addPerson(crowd);
  crowd = fitted({ ...crowd, people: crowd.people.map((one, i) => moved(one, { at: [i * 1.5 - 4, 0, i % 2 ? 6 : -6] })) });
  assert(!cutOff(crowd) && crowd.view.length === 6 && validPosebook({ current: 0, pages: [crowd] }), `six people 12 m apart (${crowd.view})`);
  // (Astra's cases: one behind the other, far apart in a tall picture, in opposite corners of the room, seen from any side.)
  for (const frame of Object.keys(FRAMES)) for (const [a, b] of [[[0, 0, -6], [0, 0, 6]], [[-3.5, 0, 0], [3.5, 0, 0]], [[-8, 0, -8], [8, 0, 8]], [[-8, 0, 8], [8, 0, 8]]]) for (const view of [[0, 4], [70, 30], [180, -20], [-45, 80]]) {
    const two = addPerson(newPose(frame));
    const apart = fitted({ ...two, view: [...view, 1, 0, 0], people: [moved(two.people[0], { at: a }), moved(startFrom(two.people[1], 'waving'), { at: b, size: 1.5 })] });
    assert(!cutOff(apart) && validPosebook({ current: 0, pages: [apart] }), `${frame} ${a} ${b} from ${view}: ${apart.view}`);
  }
  // Fit turns around the people it shows: from the side they are still there (Astra: the camera's extra distance
  // had become the spot the view turns around), and from far away the view can only be zoomed in by hand.
  for (const frame of Object.keys(FRAMES)) {
    const two = addPerson(newPose(frame));
    const wide = fitted({ ...two, people: [moved(two.people[0], { at: [-2.3, 0, 0] }), moved(two.people[1], { at: [2.3, 0, 0] })] });
    for (const around of [90, -90, 180, 37]) {
      const side = { ...wide, view: lookFrom(wide, around, wide.view[1]) };
      assert(side.people.every(one => drawn(one.body, camera(side), putter(one.place)).seen) && validPosebook({ current: 0, pages: [side] }), `${frame}: seen from ${around}° after Fit (${side.view})`);
    }
    const far = fitted({ ...two, people: [moved(two.people[0], { at: [-8, 0, -8] }), moved(two.people[1], { at: [8, 0, 8] })] });
    assert(far.view[2] >= .04 && Math.abs(far.view[5]) < 1 && zoomedAt(far, far.view[2] / 2, 10, 10)[2] === far.view[2] && zoomedAt(far, far.view[2] * 2, 10, 10)[2] > far.view[2], `${frame}: ${far.view}`);
  }
  // Any people, anywhere in the room, of any size, standing or lying down, from any side: Fit shows them whole.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let round = 0; round < 400; round++) {
    let many = newPose(Object.keys(FRAMES)[round % Object.keys(FRAMES).length]);
    for (let i = Math.floor(random() * MOST_PEOPLE); i > 0; i--) many = addPerson(many);
    const edge = () => [-8, 8, 7.25, random() * 16 - 8][Math.floor(random() * 4)];
    many = { ...many, view: [random() * 360 - 180, random() * 170 - 85, 1, 0, 0], people: many.people.map(one => {
      const posed = startFrom(one, Object.keys(PRESETS)[Math.floor(random() * Object.keys(PRESETS).length)]);
      const lying = random() < .3 ? { ...posed, body: { ...posed.body, at: [0, .15, 0], turn: { ...posed.body.turn, hips: [random() < .5 ? 90 : -90, 0, 0] } } } : posed;
      return moved(lying, { at: [edge(), 0, edge()], turn: Math.round(random() * 360 - 180), size: .5 + random() });
    }) };
    const shown = fitted(many);
    assert(!cutOff(shown) && validPosebook({ current: 0, pages: [shown] }), `round ${round}: ${shown.frame} ${shown.view} ${shown.people.map(one => `${one.place.at}/${one.place.size}`).join(' ')}`);
  }
  // Of two people one behind the other, zooming in on them looks at the one in front, whoever is first in the list.
  const row = addPerson(newPose()), front = moved(row.people[0], { at: [0, 0, 1.5] }), behind = moved(row.people[1], { at: [0, 0, -1.5] });
  const inLine = fitted({ ...row, people: [front, behind] }), swapped = { ...inLine, people: [behind, front] };
  const chest = onPicture(camera(inLine), putter(front.place)(solve(front.body).at.chest));
  assert.deepEqual(zoomedAt(inLine, 6, chest[0], chest[1]), zoomedAt(swapped, 6, chest[0], chest[1]));
  assert(drawn(front.body, camera({ ...inLine, view: zoomedAt(inLine, 6, chest[0], chest[1]) }), putter(front.place)).seen);
  // Zoomed in on the gap between two limbs, the picture shows nobody: Pose says so instead of sending it.
  let gap = newPose();
  assert(anyoneShown(gap));
  for (let i = 0; i < 10; i++) gap = { ...gap, view: zoomedAt(gap, gap.view[2] * 1.25, FRAMES[gap.frame][0] / 2, FRAMES[gap.frame][1] / 2) };
  assert(!anyoneShown(gap) && !found(gap).seen && anyoneShown(fitted(gap)));
  // (with someone at each end of the room, the new person goes in the gap)
  let ends = addPerson(newPose());
  ends = { ...ends, people: [moved(ends.people[0], { at: [-8, 0, 0] }), moved(ends.people[1], { at: [8, 0, 0] })] };
  for (let i = 2; i < MOST_PEOPLE; i++) {
    ends = addPerson(ends);
    const spots = ends.people.map(one => one.place.at);
    assert(spots.every((p, k) => spots.every((o, j) => j === k || Math.hypot(p[0] - o[0], p[2] - o[2]) > .6)), `person ${i + 1} stands apart (${spots.join(' | ')})`);
  }
  // One more person stands beside the others, never on top of someone: on the left when the room ends on the right.
  let edge = newPose();
  edge = { ...edge, people: [moved(edge.people[0], { at: [8, 0, 0] })] };
  for (let i = 1; i < MOST_PEOPLE; i++) {
    edge = addPerson(edge, i % 2 ? edge.people[0] : undefined);
    const spots = edge.people.map(one => one.place.at);
    assert(spots.every((p, k) => spots.every((o, j) => j === k || Math.hypot(p[0] - o[0], p[2] - o[2]) > .6)), `person ${i + 1} stands apart (${spots.join(' | ')})`);
  }
  const old = { ...newPose(), view: [20, 4, 1.4, .1, 0] };
  assert(validPosebook({ current: 0, pages: [old] }) && found(old).seen);
  assert.equal(moved(newPose().people[0], { turn: 180 }).place.turn, 180, 'facing away is 180, not -180: the slider stays at its end');
  assert.equal(moved(newPose().people[0], { turn: 190 }).place.turn, -170);
});

test('the zoom bar: a step in never makes anyone smaller, a typed zoom is exact, and someone nearer counts as bigger', () => {
  let page = newPose('portrait');
  page = { ...page, people: [moved(page.people[0], { at: [0, 0, 1] })] };
  const tall = p => { const cam = camera(p), put = putter(p.people[0].place), s = solve(p.people[0].body), [a, b] = ['rShoulder', 'lShoulder'].map(n => onPicture(cam, put(PARTS[n].at(s)))); return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  assert(zoomOf(page) > page.view[2] * 1.2, 'nearer is bigger');
  for (let i = 0; i < 14; i++) {
    const next = zoomedTo(page, zoomOf(page) * 1.1);
    assert(Math.abs(tall(next) / tall(page) - 1.1) < .01, `step ${i} grows by a tenth (${tall(next) / tall(page)})`);
    page = next;
  }
  for (const zoom of [.4, 1.37, 6, 12, .25, 1]) {
    page = zoomedTo(page, zoom);
    assert.equal(zoomOf(page), zoom);
  }
});

test('a swung limb follows the pointer, and only what hangs from its joint moves', () => {
  const page = newPose('portrait'), one = page.people[0], put = putter(one.place), still = solve(one.body).at;
  for (const around of [0, 35, 90, 180]) {
    const cam = camera({ ...page, view: [around, 4, 1, 0, 0] });
    for (const [part, moves] of [['lShoulder', 'lElbow lWrist'], ['rElbow', 'rWrist'], ['rHip', 'rAnkle rKnee'], ['lKnee', 'lAnkle']]) {
      const [x, y] = onPicture(cam, put(gripOf(one.body, part))), body = swing(one, part, cam, x + 25, y - 40, towards(one, part, cam));
      const [x2, y2] = onPicture(cam, put(gripOf(body, part))), at = solve(body).at;
      assert(Math.hypot(x2 - x - 25, y2 - y + 40) < 5, `${part} from ${around}: under the pointer`);
      assert.equal(Object.keys(at).filter(k => Math.hypot(...at[k].map((n, i) => n - still[k][i])) > .003).sort().join(' '), moves, `${part} from ${around}`);
    }
  }
});
test('a ring turns one joint and stops at its limits; what is kept in place stays, and is saved', () => {
  const { body } = newPose('portrait').people[0], far = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));
  const turned = turnedBy(body, 'lKnee', 0, 70);
  for (const name of Object.keys(body.turn)) if (name !== 'lKnee') assert.deepEqual(turned.turn[name], body.turn[name]);
  assert.equal(turnedBy(body, 'lKnee', 0, 500).turn.lKnee[0], 160);
  assert(Math.abs(turnedBy(body, 'lWrist', 2, 200).turn.lWrist[2]) <= 60);
  const kept = pinned(pinned(body, 'lWrist', true), 'rAnkle', true), before = solve(kept).at;
  const after = solve(held(kept, turnedBy(kept, 'chest', 0, 20))).at;
  assert(far(before.lWrist, after.lWrist) < .01 && far(before.rWrist, after.rWrist) > .03);
  assert(validBody(kept) && !validBody({ ...kept, pins: ['head'] }) && !validBody({ ...kept, pins: [] }));
  assert.equal(pinned(pinned(kept, 'lWrist', false), 'rAnkle', false).pins, undefined);
});

test('a pose saved before there could be several people makes the same picture', () => {
  const now = newPose();
  for (const [id, at, hips] of [['standing', [0, .97, 0], [0, 0, 0]], ['crossed', [.6, .54, -.3], [0, 40, 0]], ['walking', [-.4, .9, .2], [8, -120, 5]], ['kneeling', [0, .2, 0], [-90, 0, 0]]]) {
    const b = startingBody(id);
    const old = { rig: 1, frame: 'landscape', view: [20, 4, 1.4, .1, 0], floor: false, seat: b.seat, at, turn: { ...b.turn, hips }, hands: ['open', 'fist'] };
    const next = upgraded(old);
    assert(validPosebook({ current: 0, pages: [next] }), id);
    assert.deepEqual([next.frame, next.view, next.floor, next.people.length], ['landscape', old.view, false, 1]);
    // The old figure, solved the old way (place and pose in one), against the new person in their place.
    const a = solve(old), n = solve(body(next)), put = putter(next.people[0].place);
    for (const joint of Object.keys(a.at)) assert(far(a.at[joint], put(n.at[joint])) < .002, `${id}: ${joint}`);
    if (id !== 'kneeling') assert.deepEqual(next.people[0].place.at, [at[0], 0, at[2]], 'where it stood is its place');
    assert.equal(upgraded(next), next, 'a new pose is left alone');
  }
  assert.equal(upgraded(now), now);
  // An old pose turned round many times stays within what can be saved.
  const spun = upgraded({ rig: 1, frame: 'portrait', view: [0, 4, 1, 0, 0], floor: true, seat: false, at: [0, .97, 0], turn: { ...startingBody('standing').turn, hips: [0, 3500, 45] }, hands: ['open', 'open'] });
  assert(validPosebook({ current: 0, pages: [spun] }) && spun.people[0].body.turn.hips.every(n => Math.abs(n) <= 180), JSON.stringify(spun.people[0].body.turn.hips));
  assert.equal(upgraded({ rig: 1, at: 'x' }).rig, 1, 'a broken old pose is refused later, not upgraded');
});

test('people go into a sketch as flat marks where they are in the pose picture', () => {
  let page = addPerson(newPose());
  page = fitted(withPerson(page, 1, startFrom(page.people[1], 'crossed')));
  const marks = marksOf(page), [W, H] = FRAMES[page.frame];
  assert.equal(marks.length, 2);
  for (const mark of marks) {
    assert(mark.x >= 0 && mark.y >= 0 && mark.x + mark.w <= W && mark.y + mark.h <= H, 'inside the picture');
    assert(mark.limbs.length === limbsOf(body(page)).length && mark.limbs.every(l => l.length === 5 && l.every(n => n >= 0 && n <= 1)), 'limbs as fractions of the box');
  }
  const cam = camera(page), nose = drawn(page.people[1].body, cam, putter(page.people[1].place)).body[0];
  const sitter = marks.find(m => nose[0] > m.x && nose[0] < m.x + m.w && nose[1] > m.y && nose[1] < m.y + m.h);
  assert(sitter && sitter.h < marks.find(m => m !== sitter).h, 'the sitting person’s mark is around their stick figure, and shorter');
  const items = marks.map(mark => ({ kind: 'person', ink: '#202731', weight: 9, fill: false, label: 'Ann', ...mark }));
  assert(validSketchbook({ current: 0, pages: [{ frame: 'portrait2', items }] }));
  for (const bad of [{ limbs: [] }, { limbs: [[0, 0, 1, 1]] }, { limbs: [[0, 0, 1, 1, 0]] }, { limbs: [[0, 0, 201, 1, .1]] }, { limbs: undefined }, { points: [0, 0, 1, 1] }, { w: 0 }]) {
    assert(!validSketchbook({ current: 0, pages: [{ frame: 'portrait2', items: [{ ...items[0], ...bad }] }] }), JSON.stringify(bad));
  }
  assert(!validSketchbook({ current: 0, pages: [{ frame: 'square', items: [{ kind: 'rectangle', ink: '#202731', weight: 9, fill: false, label: '', x: 0, y: 0, w: 9, h: 9, limbs: items[0].limbs }] }] }), 'only a person has limbs');
  assert(validSketchbook({ current: 0, pages: [{ frame: 'tall', items: [] }, { frame: 'wide', items: [] }, { frame: 'landscape2', items: [] }] }) && !validSketchbook({ current: 0, pages: [{ frame: 'huge', items: [] }] }));
  const alone = markOf(startingBody('waving'));
  assert(alone.h > alone.w * 2 && alone.limbs.length === marks[0].limbs.length, 'one person alone, for the palette');
  const none = { ...page, view: [0, 4, 12, 9, 9] };
  assert.deepEqual(marksOf(none), [], 'people outside the picture are left out');
  // A close-up goes to Sketch too, in every shape and at every zoom: the mark's box is the part on the paper (so it
  // can be taken hold of there), the limbs reach out of it, and the sketch can be saved.
  for (const frame of Object.keys(FRAMES)) for (const id of ['standing', 'crossed', 'kneeling']) {
    const whole = { ...preset(id), frame }, fit = fitted(whole), [w, h] = FRAMES[frame];
    const top = onPicture(camera(fit), PARTS.head.at(solve(body(fit))));
    for (const zoom of [1.5, 2.6, 4, 6.5, 9, 12]) {
      const close = { ...fit, view: zoomedAt(fit, zoom, top[0], top[1]) }, [mark] = marksOf(close);
      assert(mark && mark.x >= 0 && mark.y >= 0 && mark.x + mark.w <= w && mark.y + mark.h <= h && mark.w >= 48 && mark.h >= 48, `${frame} ${id} ${zoom}×: ${JSON.stringify([mark?.x, mark?.y, mark?.w, mark?.h])}`);
      assert(validSketchbook({ current: 0, pages: [{ frame: 'square', items: [{ kind: 'person', ink: '#202731', weight: 9, fill: false, label: '', ...mark }] }] }), `${frame} ${id} ${zoom}× can be saved`);
    }
  }
  // The palette shows each person of a saved pose whole, Person 1 first, however the pose is zoomed.
  const figures = figuresOf({ ...page, view: zoomedAt(page, 12, 400, 300) });
  assert.equal(figures.length, 2);
  // (Limbs are round sticks, as wide from any side: the widest, the body, says how big a person is drawn. Sketch
  // sizes people by it, so someone sitting is not drawn as tall as someone standing.)
  const widest = mark => Math.max(...mark.limbs.map(l => l[4])) * mark.h;
  assert(figures.every(f => f.limbs.every(l => l.every(n => n >= 0 && n <= 1))) && widest(figures[1]) > widest(figures[0]) * 1.1, 'whole people, in the page’s order: the sitter second, who fills more of a picture of their own');
  assert(Math.abs(widest(markOf(startingBody('crossed'))) / widest(figures[1]) - 1) < .02);
});

test('turns survive a round trip, sliders read back what they set, and Mirror twice is the same pose', () => {
  for (const thigh of [false, true]) for (const turn of [[0, 0, 0], [30, -40, 50], [-90, 20, 10], [10, 170, -80], [89, 0, 90], [-120, 45, -30]]) {
    const M = fromTurn(turn, thigh), again = fromTurn(toTurn(M, thigh, turn), thigh);
    assert(M.every((n, i) => Math.abs(n - again[i]) < 1e-6), `${turn} ${thigh}`);
  }
  let page = startingBody('standing');
  for (const part of PART_ORDER) (PARTS[part].sliders || []).forEach(([, , , , , lo, hi], i) => {
    const value = Math.round((lo + hi) / 2 + (hi - lo) / 4);
    page = setSlider(page, part, i, value);
    assert.equal(sliderValue(page, part, i), value, `${part} ${i}`);
    assert.equal(sliderValue(setSlider(page, part, i, 9999), part, i), hi, 'kept within its range');
  });
  const pose = preset('waving');
  assert.deepEqual(mirrored(mirrored(body(pose))), body(pose));
  assert.match(inWords(withBody(pose, mirrored(body(pose)))), /left arm raised/);
  assert.deepEqual(Object.keys(FRAMES), ['square', 'portrait', 'tall', 'landscape', 'wide']);
});
