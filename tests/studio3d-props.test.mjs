// The 3D scene's objects and ready scenes: every record is complete, stands on the floor and has a sensible size.
// Run: node --test tests/studio3d-props.test.mjs
import test from 'node:test';
import { buildItem, release } from '../public/studio3d-models.js';
import { PerspectiveCamera, Raycaster, Vector3 } from '../public/vendor/three/three.module.min.js';
import { cameraFrom } from '../public/studio3d-people.js';
import { validScenes } from '../lib/scenes.js';
import assert from 'node:assert/strict';
import { KINDS, PROPS, partsOf, boundsOf } from '../public/studio3d-props.js';
import { GALLERY, STARTERS, QUICK_STARTS } from '../public/studio3d-starters.js';
import { FRAMES, HANDS, PARTS, SEAT, TURNS, solve, onPicture, putter, limbsOf } from '../public/pose-figure.js';

const number = n => typeof n === 'number' && Number.isFinite(n);
const between = (n, lo, hi) => number(n) && n >= lo && n <= hi;
const triple = (v, lo, hi) => Array.isArray(v) && v.length === 3 && v.every(n => between(n, lo, hi));
const length = n => between(n, .001, 15);
const spots = (list, size, fewest) => Array.isArray(list) && list.length >= fewest && list.every(p => Array.isArray(p) && p.length === size && p.every(n => between(n, -15, 15)));
const area = points => points.reduce((sum, [x, y], i) => { const [u, v] = points[(i + 1) % points.length]; return sum + (x * v - u * y) / 2; }, 0);
const near = (a, b, off = 1e-9) => assert.ok(Math.abs(a - b) <= off, `${a} is not ${b}`);
const nearBox = (box, min, max, off = 1e-9) => { box.min.forEach((n, i) => near(n, min[i], off)); box.max.forEach((n, i) => near(n, max[i], off)); };

// What each solid takes: a check for every measure, and which of them can be left out.
const SOLIDS = {
  box: { size: v => triple(v, .001, 15), round: (n, p) => between(n, 0, Math.min(...p.size) / 2) },
  cylinder: { r: length, top: n => between(n, 0, 15), h: length },
  sphere: { size: v => triple(v, .001, 15), half: v => typeof v === 'boolean' },
  capsule: { r: length, h: (n, p) => length(n) && n >= 2 * p.r },
  torus: { r: length, tube: (n, p) => length(n) && n < p.r, arc: n => between(n, 1, 360) },
  prism: { points: v => spots(v, 2, 3) && area(v) > 0, d: length },
  lathe: { points: v => spots(v, 2, 3) && v.every(([r]) => r >= 0) },
  tube: { points: v => spots(v, 3, 2), r: length },
};
const OPTIONAL = ['round', 'top', 'half', 'arc'];
const LOOKS = ['matte', 'metal', 'glass', 'glow'];

test('108 objects of ten kinds, each with its own id and name', () => {
  assert.equal(PROPS.length, 108);
  assert.equal(new Set(PROPS.map(p => p.id)).size, 108);
  assert.equal(new Set(PROPS.map(p => p.name)).size, 108);
  assert.equal(KINDS.length, 10);
  assert.equal(new Set(KINDS).size, 10);
  assert.deepEqual(new Set(PROPS.map(p => p.kind)), new Set(KINDS));
});

test('every record is complete and says nothing the renderer does not know', () => {
  for (const prop of PROPS) {
    assert.deepEqual(Object.keys(prop).sort(), ['colours', 'find', 'id', 'kind', 'name', 'parts', 'up'], prop.id);
    assert.match(prop.id, /^[a-z]+(-[a-z]+)*$/);
    assert.ok(prop.name.trim() && prop.find.trim(), prop.id);
    assert.ok(between(prop.up, 0, 2.6), `${prop.id}: up`);
    assert.ok(prop.colours.main, `${prop.id}: the Colour control needs a main colour`);
    for (const [name, colour] of Object.entries(prop.colours)) {
      assert.match(colour, /^#[0-9a-f]{6}$/, `${prop.id}: ${name}`);
      assert.ok(prop.parts.some(p => (p.colour || 'main') === name), `${prop.id}: nothing is ${name}`);
    }
    assert.ok(between(prop.parts.length, prop.id === 'platform' ? 1 : 3, 12), `${prop.id}: ${prop.parts.length} parts`);
    prop.parts.forEach((part, i) => {
      const where = `${prop.id}, part ${i + 1} (${part.solid})`, measures = SOLIDS[part.solid];
      assert.ok(measures, where);
      for (const key of Object.keys(part)) assert.ok(key in measures || ['solid', 'at', 'turn', 'colour', 'look', 'mirror'].includes(key), `${where}: ${key}`);
      for (const [key, fits] of Object.entries(measures)) assert.ok(key in part ? fits(part[key], part) : OPTIONAL.includes(key), `${where}: ${key}`);
      if ('at' in part) assert.ok(triple(part.at, -15, 15), `${where}: at`);
      if ('turn' in part) assert.ok(triple(part.turn, -360, 360), `${where}: turn`);
      if ('colour' in part) assert.ok(part.colour in prop.colours, `${where}: ${part.colour}`);
      if ('look' in part) assert.ok(LOOKS.includes(part.look), `${where}: ${part.look}`);
      if ('mirror' in part) {
        assert.ok(['x', 'z', 'xz'].includes(part.mirror), `${where}: ${part.mirror}`);
        const { mirror, ...once } = part, box = boundsOf({ ...prop, parts: [once] });
        for (const axis of mirror) { const k = 'xyz'.indexOf(axis); assert.ok(Math.abs(box.min[k] + box.max[k]) > 1e-3, `${where}: its mirror copy in ${axis} is itself`); }
      }
    });
  }
});

test('partsOf fills in the defaults, resolves the colours and draws the mirrors', () => {
  const prop = { colours: { main: '#112233', other: '#445566' }, parts: [
    { solid: 'cylinder', r: .1, h: 1 },
    { solid: 'box', size: [.1, .2, .3], at: [1, 2, 3], turn: [10, 20, 30], colour: 'other', look: 'metal', mirror: 'xz' },
    { solid: 'torus', r: .3, tube: .1, mirror: 'x' },
    { solid: 'sphere', size: [1, 1, 1], mirror: 'z' },
  ] };
  const parts = partsOf(prop);
  assert.deepEqual(parts[0], { solid: 'cylinder', r: .1, top: .1, h: 1, at: [0, 0, 0], turn: [0, 0, 0], colour: '#112233', look: 'matte', flip: [1, 1, 1] });
  assert.deepEqual(parts.slice(1, 5).map(p => p.flip), [[1, 1, 1], [-1, 1, 1], [1, 1, -1], [-1, 1, -1]]);
  for (const part of parts.slice(1, 5)) assert.deepEqual({ ...part, flip: 0 }, { solid: 'box', size: [.1, .2, .3], round: 0, at: [1, 2, 3], turn: [10, 20, 30], colour: '#445566', look: 'metal', flip: 0 });
  assert.deepEqual(parts.slice(5).map(p => [p.solid, p.flip, p.arc ?? p.half]), [['torus', [1, 1, 1], 360], ['torus', [-1, 1, 1], 360], ['sphere', [1, 1, 1], false], ['sphere', [1, 1, -1], false]]);
  for (const real of PROPS) for (const part of partsOf(real)) for (const [key, value] of Object.entries(part)) assert.ok(value !== undefined, `${real.id}: ${key}`);
});

test('boundsOf measures every solid, turned and mirrored', () => {
  const box = (part, min, max, off) => nearBox(boundsOf({ colours: { main: '#000000' }, parts: [part] }), min, max, off);
  box({ solid: 'box', size: [1, 2, 3], at: [1, 1, 0] }, [.5, 0, -1.5], [1.5, 2, 1.5]);
  box({ solid: 'box', size: [1, 2, 3], turn: [0, 90, 0] }, [-1.5, -1, -.5], [1.5, 1, .5]);
  box({ solid: 'cylinder', r: 1, top: 0, h: 2, turn: [90, 0, 0] }, [-1, -1, -1], [1, 1, 1]); // a cone on its side points to the front
  box({ solid: 'cylinder', r: .1, top: 0, h: 2, turn: [0, 0, -90] }, [-1, -.1, -.1], [1, .1, .1]);
  box({ solid: 'sphere', size: [1, 2, 3], half: true }, [-.5, 0, -1.5], [.5, 1, 1.5]);
  box({ solid: 'sphere', size: [1, 2, 3], half: true, turn: [180, 0, 0] }, [-.5, -1, -1.5], [.5, 0, 1.5]);
  box({ solid: 'capsule', r: .1, h: 1, turn: [90, 0, 0] }, [-.1, -.1, -.5], [.1, .1, .5]);
  box({ solid: 'torus', r: 1, tube: .1, arc: 180, turn: [90, 0, 0] }, [-1.1, 0, -.1], [1.1, 1.1, .1]); // an arch
  box({ solid: 'torus', r: 1, tube: .1, arc: 180, turn: [0, -90, -90] }, [0, -1.1, -.1], [1.1, 1.1, .1]); // a cup's handle
  box({ solid: 'prism', points: [[0, 0], [2, 0], [0, 1]], d: .5, turn: [0, -90, 0] }, [-.25, 0, 0], [.25, 1, 2]); // a side view, front at +z
  box({ solid: 'lathe', points: [[0, 0], [1, .5], [0, 2]], at: [0, 1, 0] }, [-1, 1, -1], [1, 3, 1]);
  box({ solid: 'tube', points: [[0, 0, 0], [0, 1, 0]], r: .1 }, [-.1, 0, -.1], [.1, 1, .1]);
  box({ solid: 'tube', points: [[0, 0, 0], [1, 1, 0], [2, 0, 0]], r: .1 }, [-.1, -.1, -.1], [2.1, 1.1, .1], .05);
  box({ solid: 'box', size: [2, 0.2, .2], at: [3, 0, 1], turn: [0, 90, 0], mirror: 'xz' }, [-3.1, -.1, -2], [3.1, .1, 2]);
  const one = boundsOf({ colours: { main: '#000000' }, parts: [{ solid: 'cylinder', r: .1, h: 2, at: [1, 1, 0], turn: [15, 25, 35] }] });
  const both = boundsOf({ colours: { main: '#000000' }, parts: [{ solid: 'cylinder', r: .1, h: 2, at: [1, 1, 0], turn: [15, 25, 35], mirror: 'x' }] });
  nearBox(both, [-one.max[0], one.min[1], one.min[2]], one.max);
});

test('every object stands on the floor, over its own middle', () => {
  for (const prop of PROPS) {
    const { min, max } = boundsOf(prop);
    assert.ok(Math.abs(min[1]) <= .001, `${prop.id} starts at ${min[1]}`);
    for (const k of [0, 2]) assert.ok(min[k] < 0 && max[k] > 0, `${prop.id} is not over its middle`);
  }
});

// How big the real thing is, in metres: its height, then its longer side on the floor.
const REAL = {
  platform: [.2, 3], counter: [1, 2], curtains: [2.45, 2.5], awning: [.68, 2.4], planter: [.7, 1.16], fountain: [1.6, 2.7], pergola: [2.9, 4.2], mountains: [7, 18],
  'dining-chair': [.9, .5], armchair: [.9, .85], sofa: [.85, 2], stool: [.45, .4], 'bar-stool': [.95, .42], bed: [1.1, 2.1], 'dining-table': [.75, 1.6], 'cafe-table': [.74, .7], 'coffee-table': [.42, 1.1], bookshelf: [1.8, .9], wardrobe: [2, 1.2],
  'floor-lamp': [1.6, .45], 'table-lamp': [.5, .32], 'ceiling-lamp': [.9, .45], mirror: [1.7, .7], rug: [.02, 2.1], cushion: [.43, .45], 'picture-frame': [.6, .8], 'wall-clock': [.32, .32], vase: [.45, .25], 'house-plant': [1.1, .9], tv: [1.3, 1.5], fireplace: [1.15, 1.6],
  fridge: [1.85, .7], cooker: [1, .6], 'kitchen-counter': [1.2, 1.85], mug: [.095, .11], 'cup-and-saucer': [.065, .15], plate: [.025, .37], 'fruit-bowl': [.18, .29], bottle: [.3, .076], 'wine-glass': [.2, .08], 'frying-pan': [.08, .48], 'cooking-pot': [.23, .32], kettle: [.22, .26], cake: [.33, .33],
  wall: [2.6, 3], 'wall-with-door': [2.6, 3], 'wall-with-window': [2.6, 3], column: [2.8, .6], arch: [3, 2.8], stairs: [2.4, 2.2], house: [6, 8], 'castle-tower': [11.5, 4.5], shop: [4, 5.2],
  tree: [4.8, 3.6], 'pine-tree': [4.7, 2.5], 'palm-tree': [4.6, 3.6], bush: [.9, 1.6], rock: [.75, 1.5], fence: [1, 2], 'park-bench': [.9, 1.6], 'street-lamp': [4, .55], 'traffic-light': [3.4, .36], 'street-sign': [2.7, .9], 'traffic-cone': [.7, .38], 'trash-can': [.85, .6], mailbox: [1.35, .55], 'fire-hydrant': [.72, .44], tent: [1.4, 3.8], campfire: [.65, 1.05],
  car: [1.45, 4.2], bus: [3, 9], truck: [3.2, 6.5], bicycle: [1.02, 1.75], 'rowing-boat': [.65, 3.5], sailboat: [6.3, 5.3], airplane: [4.6, 12], helicopter: [2.9, 8.5],
  desk: [.75, 1.4], 'office-chair': [1.08, .66], laptop: [.23, .34], computer: [.52, .62], books: [.12, .26], easel: [1.75, .75], whiteboard: [1.95, 1.8], camera: [1.5, .8],
  guitar: [1.02, .38], piano: [1.24, 1.54], 'drum-kit': [1.25, 1.8], microphone: [1.55, .3], speaker: [.95, .42], trumpet: [.18, .58],
  'soccer-ball': [.22, .22], 'basketball-hoop': [3.95, 1.8], dumbbell: [.16, .36], skateboard: [.17, .95], surfboard: [2.1, .56], 'teddy-bear': [.42, .34], 'toy-blocks': [.3, .32],
  suitcase: [1.03, .46], handbag: [.32, .34], backpack: [.48, .37], umbrella: [.95, 1.04], candle: [.22, .16], 'cardboard-box': [.48, .84], basket: [.41, .4], ladder: [1.78, .82], 'gift-box': [.31, .33], balloons: [2.1, .75],
};
test('every object is as big as the real thing', () => {
  assert.deepEqual(Object.keys(REAL).sort(), PROPS.map(p => p.id).sort());
  for (const prop of PROPS) {
    const { min, max } = boundsOf(prop), [wide, high, deep] = max.map((n, k) => n - min[k]), [tall, long] = REAL[prop.id];
    for (const [what, is, real] of [['high', high, tall], ['long', Math.max(wide, deep), long]]) assert.ok(is > real / 1.2 && is < real * 1.2, `${prop.id} is ${is.toFixed(3)} m ${what}, the real thing about ${real}`);
  }
});

test('things made for each other fit', () => {
  const top = id => boundsOf(PROPS.find(p => p.id === id)).max[1];
  const part = (id, i) => boundsOf({ ...PROPS.find(p => p.id === id), parts: [PROPS.find(p => p.id === id).parts[i]] });
  for (const [id, i] of [['dining-chair', 0], ['armchair', 1], ['sofa', 2], ['stool', 0], ['park-bench', 0], ['office-chair', 0]]) near(part(id, i).max[1], SEAT.top, .001); // the sitting poses sit at this height
  for (const id of ['wall', 'wall-with-door', 'wall-with-window']) {
    const { min, max } = boundsOf(PROPS.find(p => p.id === id));
    near(max[0] - min[0], 3); near(max[1], 2.6); // side by side they make one wall
  }
  const lamp = PROPS.find(p => p.id === 'ceiling-lamp');
  near(lamp.up + top('ceiling-lamp'), 2.6, .001); // it hangs from the top of the walls
});

test('the ready scenes are pages the scene book can keep', () => {
  assert.deepEqual(QUICK_STARTS.map(s => s.id), ['cafe', 'living-room', 'street']);
  assert.equal(STARTERS.length, 103);
  assert.deepEqual(new Set(GALLERY), new Set(STARTERS));
  assert(validScenes({ current: 0, pages: STARTERS.map(s => s.page) }));
  for (const key of ['id', 'name']) assert.equal(new Set(STARTERS.map(s => s[key])).size, 103);
  for (const { id, name, page } of STARTERS) {
    assert.ok(id && name && page.name === name, id);
    assert.deepEqual(Object.keys(page).sort(), ['camera', 'frame', 'items', 'light', 'name', 'version']);
    assert.equal(page.version, 1);
    assert.ok(page.frame in FRAMES);
    assert.deepEqual(Object.keys(page.camera).sort(), ['fov', 'from', 'target']);
    assert.ok(triple(page.camera.from, -20, 20) && triple(page.camera.target, -20, 20) && between(page.camera.fov, 10, 90));
    assert.deepEqual(Object.keys(page.light).sort(), ['azimuth', 'elevation', 'intensity']);
    assert.ok(between(page.light.azimuth, -180, 180) && between(page.light.elevation, 0, 90) && between(page.light.intensity, 0, 10));
    assert.equal(new Set(page.items.map(i => i.id)).size, page.items.length);
    assert.ok(between(page.items.filter(i => i.kind === 'person').length, 1, 2));
    for (const item of page.items) {
      const own = item.kind === 'person' ? 'body' : 'prop';
      assert.deepEqual(Object.keys(item).sort(), ['colour', 'id', 'kind', 'name', own, 'position', 'rotation', 'scale', ...(item.locked ? ['locked'] : [])].sort(), item.name);
      assert.ok(item.name && triple(item.position, -30, 30) && triple(item.rotation, -360, 360) && triple(item.scale, .01, 20), item.name);
      assert.match(item.colour, /^#[0-9a-f]{6}$/);
      if (item.kind === 'prop') { assert.ok(PROPS.some(p => p.id === item.prop), item.prop); continue; }
      assert.equal(item.kind, 'person');
      assert.deepEqual(Object.keys(item.body).sort(), ['at', 'hands', 'turn']);
      assert.ok(triple(item.body.at, -4, 4));
      assert.deepEqual(Object.keys(item.body.turn).sort(), [...TURNS].sort());
      for (const turn of Object.values(item.body.turn)) assert.ok(triple(turn, -360, 360));
      assert.ok(item.body.hands.length === 2 && item.body.hands.every(h => h in HANDS));
      if (item.body.at[1] < .7 && item.body.turn.lHip[0] < -65) assert.ok(page.items.some(seat => /chair|sofa|bench|stool/.test(seat.prop) && Math.hypot(seat.position[0] - item.position[0], seat.position[2] - item.position[2]) < .8), `${item.name} sits on nothing`);
    }
    assert.deepEqual(JSON.parse(JSON.stringify(page)), page); // nothing is lost when it is saved
  }
});

test('in the three quick starts, things stand on the floor, on a table or on the wall', () => {
  const box = item => { const b = boundsOf(PROPS.find(p => p.id === item.prop)); return { min: b.min.map((n, k) => n * item.scale[k]), max: b.max.map((n, k) => n * item.scale[k]) }; };
  for (const { page } of QUICK_STARTS) for (const item of page.items) {
    if (!item.position[1]) continue;
    const under = page.items.filter(i => /table|desk/.test(i.prop) && Math.hypot(i.position[0] - item.position[0], i.position[2] - item.position[2]) < .5);
    if (under.length) near(item.position[1], box(under[0]).max[1], .003);
    else { // on a wall: its back touches the front of the wall (.06 from the wall's middle)
      const wall = page.items.find(i => i.prop === 'wall' && Math.abs(i.position[0] - item.position[0]) < 1.5);
      near(item.position[2] + box(item).min[2], wall.position[2] + .06, .01);
    }
  }
});

test('50 interiors and 50 exteriors, each a different furnished set with its people in frame', () => {
  const added = STARTERS.filter(s => !QUICK_STARTS.includes(s));
  const plans = new Set();
  for (const kind of ['Interior', 'Exterior']) {
    const scenes = added.filter(s => s.kind === kind);
    assert.equal(scenes.length, 50);
    assert.equal(new Set(scenes.map(s => s.group)).size, 5);
    for (const { id, page } of scenes) {
      const objects = page.items.filter(i => i.kind === 'prop');
      assert.ok(objects.length >= 10 && new Set(objects.map(o => o.prop)).size >= 5, id);
      assert.ok(objects.some(o => o.locked && o.prop === 'platform'), id);
      if (kind === 'Interior') assert.ok(objects.filter(o => o.prop.startsWith('wall')).length >= 4, id);
      plans.add(JSON.stringify(objects.map(o => [o.prop, o.position]).sort()));
      const [w, h] = FRAMES[page.frame];
      const lens = new PerspectiveCamera(page.camera.fov, w / h);
      lens.position.fromArray(page.camera.from);
      lens.lookAt(new Vector3(...page.camera.target));
      const cam = cameraFrom(lens, w, h);
      for (const { position, rotation, scale, body } of page.items.filter(i => i.body)) {
        const put = putter({ at: position, turn: rotation[1], size: scale[0] });
        for (const [joint, spot] of Object.entries(solve(body).at)) {
          const [x, y] = onPicture(cam, put(spot)) || [];
          assert.ok(between(x, 0, w) && between(y, 0, h), `${id} ${joint} outside the picture at ${x},${y}`);
        }
      }
    }
  }
  assert.equal(plans.size, 100);
});

test('people in the new scenes have clear faces and rest on the floor or a raised surface', () => {
  const down = new Vector3(0, -1, 0);
  for (const { id, page } of STARTERS.filter(s => !QUICK_STARTS.includes(s))) {
    const models = page.items.map(buildItem);
    const from = new Vector3(...page.camera.from);
    try {
      for (const [index, person] of page.items.entries()) {
        if (!person.body) continue;
        const others = models.filter((_, i) => i !== index);
        const { position, rotation, scale, body } = person;
        const put = putter({ at: position, turn: rotation[1], size: scale[0] });
        const face = new Vector3(...put(PARTS.head.at(solve(body))));
        const sight = new Raycaster(from, face.clone().sub(from).normalize(), 0, from.distanceTo(face) - .03);
        assert.equal(sight.intersectObjects(others).length, 0, `${id}: ${person.name} obscured`);

        // Test the bottoms of the lowest capsules against the actual surfaces,
        // including stages and steps. Allow a few cm for rounded shoes and knees.
        const ends = limbsOf(body).flatMap(({ a, b, r }) => [a, b].map(p => new Vector3(...put(p)).addScaledVector(down, r * scale[0])));
        const lowest = Math.min(...ends.map(p => p.y));
        assert.ok(ends.some(p => {
          if (p.y > lowest + .03) return false;
          const ray = new Raycaster(p.clone().addScaledVector(down, -.15), down, 0, .2);
          const [hit] = ray.intersectObjects(others);
          return Math.abs(p.y - (hit?.point.y ?? 0)) < .04;
        }), `${id}: ${person.name} needs support`);
      }
    } finally { models.forEach(release); }
  }
});
