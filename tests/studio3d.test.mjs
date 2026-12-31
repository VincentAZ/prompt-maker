import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../public/vendor/three/three.module.min.js';
import { buildItem, buildPerson, buildProp, mannequin, place, release } from '../public/studio3d-models.js';
import { cameraFrom, dots, moveDot, toWorld, jointHit, jointRings, poseDrag } from '../public/studio3d-people.js';
import { changeTransform, transformRows } from '../public/studio3d.js';
import { newScene, startingBody, hierarchy, groupRows, ungroupRow, moveRow } from '../public/studio3d-data.js';
import { PROPS, partsOf, boundsOf } from '../public/studio3d-props.js';
import { STARTERS } from '../public/studio3d-starters.js';
import { FRAMES, PARTS, PRESETS, onPicture, pinned, solve } from '../public/pose-figure.js';
import { besideFace, facingAfter, SceneHandles, transformTogether, snappedMove, surfaceUnder } from '../public/studio3d-view.js';
import { validScenes } from '../lib/scenes.js';

test('every object draws one mesh per expanded part with finite bounds, and releases each resource once', () => {
  const solids = new Set();
  for (const prop of PROPS) {
    const group = buildProp(prop, '#11aa22'), parts = partsOf(prop);
    assert.equal(group.children.length, parts.length, prop.id);
    const resources = new Set();
    group.updateMatrixWorld();
    for (const [index, child] of group.children.entries()) {
      const part = parts[index];
      assert.equal(child.material.side, T.DoubleSide, prop.id + " " + part.look);
      solids.add(part.solid);
      const coords = child.geometry.getAttribute('position');
      assert(coords.count > 0 && coords.array.every(Number.isFinite), prop.id);
      const expected = new T.Vector3(.12, .34, -.2).applyEuler(new T.Euler(...part.turn.map(T.MathUtils.degToRad), 'YXZ'))
        .add(new T.Vector3(...part.at)).multiply(new T.Vector3(...part.flip));
      assert(child.localToWorld(new T.Vector3(.12, .34, -.2)).distanceTo(expected) < 1e-6, prop.id);
      resources.add(child.geometry);
      resources.add(child.material);
    }
    // Compare the vertices with the library's independent dimensions. Curves are polygons in the mesh.
    const bounds = new T.Box3().setFromObject(group, true), expected = boundsOf(prop);
    for (const side of ['min', 'max']) {
      assert(bounds[side].toArray().every((n, i) => Math.abs(n - expected[side][i]) < .005), prop.id);
    }
    let disposed = 0;
    resources.forEach(resource => resource.addEventListener('dispose', () => disposed++));
    release(group);
    assert.equal(disposed, resources.size, prop.id);
  }
  assert.deepEqual([...solids].sort(), ['box', 'capsule', 'cylinder', 'lathe', 'prism', 'sphere', 'torus', 'tube']);
});

test('standing and ready scenes are saveable and independent copies', () => {
  for (const page of [newScene(), ...STARTERS.map(s => s.page)]) {
    assert(validScenes({ pages: [page], current: 0 }), page.name);
    const copy = structuredClone(page);
    copy.camera.from[0]++;
    assert.notDeepEqual(copy.camera, page.camera);
    for (const item of page.items) release(buildItem(item));
  }
  for (const id of Object.keys(PRESETS)) {
    const page = newScene();
    page.items[0].body = startingBody(id);
    assert(validScenes({ current: 0, pages: [page] }), id);
    release(buildItem(page.items[0]));
  }
});

test('old cameras need no zoom and only a finite lens setting in range can be saved', () => {
  const page = newScene(), book = { current: 0, pages: [page] };
  assert.deepEqual(page.camera, { from: [0, 1.4, 4], target: [0, .9, 0], fov: 30 });
  assert(validScenes(book));
  for (const zoom of [.25, 1, 2, 3.456, 12]) {
    page.camera.zoom = zoom;
    assert(validScenes(book));
  }
  for (const zoom of [undefined, null, '2', NaN, Infinity, -Infinity, .249, 12.001]) {
    page.camera.zoom = zoom;
    assert(!validScenes(book));
  }
  Object.assign(page.camera, { zoom: 2, extra: true });
  assert(!validScenes(book));
});

test('a sideways turn preserves tilt and rotates about the room’s upright axis, even across a full turn', () => {
  const page = newScene(), [item] = page.items;
  item.rotation = [25, 350, -12];
  const model = buildItem(item);
  const expected = model.quaternion.clone().premultiply(
    new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2));
  item.rotation[1] = facingAfter(item.rotation[1], 90);
  place(model, item);
  assert(model.quaternion.angleTo(expected) < 1e-6);
  assert.deepEqual(model.position.toArray(), [0, 0, 0]);
  assert.equal(facingAfter(76, -52, true), 31, 'snap relative to the starting angle');
  assert.equal(facingAfter(76, -52), 24);
  item.rotation[1] = facingAfter(-3600, -10890);
  assert.equal(item.rotation[1], -90);
  assert(validScenes({ current: 0, pages: [page] }));
  release(model);
});

test('turn rings favour facing at crossings, leave room for direct drags and still allow both tilts', () => {
  const camera = new T.PerspectiveCamera(30, 1, .01, 100);
  camera.position.set(0, 0, 4);
  const scene = new T.Scene(), model = new T.Group();
  const handles = new SceneHandles(camera, { style: {}, addEventListener() {}, removeEventListener() {} });
  scene.add(model, handles.getHelper());
  handles.attach(model);
  handles.setMode('rotate');
  scene.updateMatrixWorld();
  const pick = (x, y) => {
    handles.pointerHover({ x, y });
    return handles.axis;
  };
  assert.equal(pick(.014, .047), 'Y', 'near the upright and red crossing');
  assert.equal(pick(.22, .045), 'Y', 'near the upright and blue crossing');
  assert.equal(pick(.13, 0), 'Y', 'directly on the edge-on upright arc');
  assert.equal(pick(.011, .12), 'X');
  assert.equal(pick(.14, .2), 'Z');
  assert.equal(pick(-.15, .15), null, 'no invisible back arc');
  assert.equal(pick(-.08, .085), null, 'no hidden free-turn ball');
  for (const zoom of [.25, 2, 12]) {
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    scene.updateMatrixWorld();
    assert.equal(pick(.13, 0), 'Y', 'the ring stays the same size on screen');
    assert.equal(pick(.14, .2), 'Z');
    assert.equal(pick(-.15, .15), null);
  }
  handles.dispose();
});

test('the pose camera and three.js put each dot at the same pixel in all five shapes, even close up', () => {
  const [item] = newScene().items;
  item.position = [.2, .4, -.12];
  item.scale.fill(1.25);
  item.rotation = [14, 33, -11];
  const model = buildItem(item);
  for (const [w, h] of Object.values(FRAMES)) for (const fov of [55, 30, 15]) for (const zoom of [.25, 1, 2, 12]) {
    const camera = new T.PerspectiveCamera(fov, w / h, .05, 100);
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    camera.position.set(-1, 1.6, 3);
    camera.lookAt(.2, 1.3, -.12);
    const cam = cameraFrom(camera, w, h);
    const s = solve(item.body);
    for (const { part, spot } of dots(item, model, cam)) {
      const p = new T.Vector3(...PARTS[part].at(s)).applyMatrix4(model.matrixWorld).project(camera);
      assert(Math.hypot((p.x + 1) * w / 2 - spot[0], (1 - p.y) * h / 2 - spot[1]) < 1e-6, part);
    }
    assert.equal(onPicture(cam, [0, 0, 10]), null);
    if (fov === 15 && zoom >= 1) assert(dots(item, model, cam).some(d => d.spot[1] < 0), 'no refit');
  }
  release(model);
});

test('a dragged wrist on a turned, scaled person follows the pointer at the original depth', () => {
  const [item] = newScene().items;
  const model = buildItem(item);
  item.position = [-.2, 0, .3];
  item.scale.fill(.9);
  item.rotation = [5, -20, 7];
  place(model, item);
  const camera = new T.PerspectiveCamera(30, 1, .05, 100);
  camera.zoom = 2;
  camera.updateProjectionMatrix();
  camera.position.set(.3, 1.5, 4);
  camera.lookAt(0, 1, 0);
  const cam = cameraFrom(camera, 1024, 1024);
  const [x, y, depth] = dots(item, model, cam).find(d => d.part === 'rWrist').spot;
  const body = moveDot(item.body, model, cam, 'rWrist', [x - 15, y - 60, depth]);
  const next = onPicture(cam, toWorld(model)(solve(body).at.rWrist));
  assert(Math.hypot(next[0] - x + 15, next[1] - y + 60) < 2);
  assert(Math.abs(next[2] - depth) < .01);
  assert(!Object.hasOwn(body, 'view'));
  release(model);
});

test('the mannequin follows the hand shape and keeps the other hand still', () => {
  const body = startingBody('standing');
  const point = mannequin({ ...body, hands: ['point', 'relaxed'] });
  const fist = mannequin({ ...body, hands: ['fist', 'relaxed'] });
  const left = limb => limb.b[0] > .2;
  assert.notDeepEqual(point.filter(left), fist.filter(left));
  assert.deepEqual(point.filter(l => !left(l)), fist.filter(l => !left(l)));
});

test('recolouring a chair keeps its seat fabric and the library original', () => {
  const chair = PROPS.find(p => p.id === 'dining-chair');
  const old = structuredClone(chair);
  const model = buildProp(chair, '#efc321');
  const colours = new Set(model.children.map(child => '#' + child.material.color.getHexString()));
  assert.deepEqual(colours, new Set(['#efc321', old.colours.cloth]));
  assert.deepEqual(chair, old);
  release(model);
});

test('end-on rays hit flat caps with outward normals, including the underside of a half sphere', () => {
  for (const [part, ends] of [
    [{ solid: 'tube', r: .1, points: [[0, 0, 0], [0, 1, 0]] }, [0, 1]],
    [{ solid: 'tube', r: .1, points: [[0, 0, 0], [0, .5, 0], [.4, .8, 0]] }, [0]],
    [{ solid: 'sphere', half: true, size: [.6, .7, .8] }, [0]],
  ]) {
    const group = buildProp({ colours: { main: '#123456' }, parts: [part] });
    for (const y of ends) {
      const sign = y ? 1 : -1;
      const ray = new T.Raycaster(new T.Vector3(.02, y + sign, .01), new T.Vector3(0, -sign, 0));
      const hit = ray.intersectObject(group)[0];
      assert(hit && Math.abs(hit.point.y - y) < 1e-5, part.solid);
      assert(hit.face.normal.y * sign > .999);
    }
    release(group);
  }
});

test('a drop on a side hangs a picture flush or stands furniture in front', () => {
  const point = new T.Vector3(1, 1.4, -1.3);
  const picture = PROPS.find(p => p.id === 'picture-frame');
  const wall = besideFace(picture, point, new T.Vector3(0, 0, 1));
  assert.equal(wall.turn, 0);
  assert(Math.abs(wall.position[1] - 1.1) < .001);
  assert(Math.abs(wall.position[2] + 1.28) < .001);
  const side = new T.Vector3(-1, 0, 0);
  assert.equal(besideFace(picture, point, side).turn, -90);
  const chair = PROPS.find(p => p.id === 'dining-chair');
  const { position } = besideFace(chair, point, side);
  assert(position[0] + boundsOf(chair).max[0] < point.x);
  assert.equal(position[1], 0);
});

test('a new pose reuses the material but frees the old limbs', () => {
  const model = buildItem(newScene().items[0]);
  const surface = model.children[0].material, count = model.children.length;
  let freed = 0, disposed = 0;
  surface.addEventListener('dispose', () => disposed++);
  for (const mesh of model.children) mesh.geometry.addEventListener('dispose', () => freed++);
  buildPerson(startingBody('waving'), '#112233', model);
  assert.equal(freed, count);
  assert.equal(disposed, 0);
  assert(model.children.every(m => m.material === surface));
  assert.equal(surface.color.getHex(), 0x112233);
  release(model);
  assert.equal(disposed, 1);
});

test('Properties measure in metres, degrees and percent, keeping people proportional and scrubs relative to the press', () => {
  const item = newScene().items[0], start = structuredClone(item);
  const rows = transformRows([item]);
  assert.deepEqual(rows.map(r => r.fields[0].unit), ['m', '°', '%']);
  assert.deepEqual(rows.map(r => r.fields[0].reset), [0, 0, 100]);
  for (const by of [5, 10]) changeTransform(item, start, [{ row: 'scale', index: 2, times: null, by }]);
  assert.deepEqual(item.scale, [1.1, 1.1, 1.1]);
  changeTransform(item, start, [50, 125, 210].map((value, index) => ({ row: 'scale', index, value })));
  assert.deepEqual(item.scale, [1.25, 1.25, 1.25]);
  changeTransform(item, start, [{ row: 'position', index: 0, value: 1e6 }]);
  assert.equal(item.position[0], 1000);
});

test('a shared handle scales and turns offsets about the centre and leaves the source poses alone', () => {
  const items = [newScene().items[0], structuredClone(STARTERS[0].page.items.find(i => i.prop))];
  items[0].position = [-1, 0, 0];
  items[1].position = [1, 0, 0];
  const starts = structuredClone(items), pivot = new T.Group();
  pivot.position.y = 1;
  pivot.rotation.y = Math.PI / 2;
  pivot.scale.x = 2;
  transformTogether(starts, items, new T.Vector3(), pivot, 'X');
  assert.deepEqual(items[0].scale, [2, 2, 2]);
  assert.deepEqual(items[1].scale, [2, 1, 1]);
  assert.deepEqual(items.map(i => i.position.slice(1)), [[1, 2], [1, -2]]);
  assert.deepEqual(items[0].body, starts[0].body);
  assert.equal(transformRows(items)[0].fields[2].value, null);
  assert.equal(transformRows(items)[0].fields[1].value, 1);
});

test('nested groups inherit visibility and locks independently of folding, preserving old transforms', () => {
  const page = newScene(), { items } = page;
  const original = structuredClone(items[0]);
  items.push({ ...structuredClone(original), id: 'b' }, { ...structuredClone(original), id: 'c' });
  groupRows(items, ['p1', 'b'], 'g', 'Pair');
  groupRows(items, ['g'], 'outer', 'Outer');
  const outer = items.find(i => i.id === 'outer');
  outer.folded = true;
  assert.deepEqual(hierarchy(items).rows.get('outer').available, ['p1', 'b']);
  outer.locked = true;
  outer.hidden = true;
  moveRow(items, 'c', 'g', 'inside');
  const tree = hierarchy(items);
  assert.deepEqual(tree.order.map(r => r.item.id), ['outer', 'g', 'p1', 'b', 'c']);
  assert(tree.rows.get('c').locked && tree.rows.get('c').hidden && tree.rows.get('c').foldedAway);
  assert.deepEqual(tree.rows.get('g').available, []);
  moveRow(items, 'outer', 'g', 'inside');
  assert(validScenes({ pages: [page], current: 0 }));
  moveRow(items, 'c', 'outer', 'after');
  assert.equal(items.at(-1).id, 'c', 'the last child can leave a group below it');
  moveRow(items, 'c', 'outer', 'before');
  ungroupRow(items, 'g');
  ungroupRow(items, 'outer');
  assert.deepEqual(items.map(i => i.id), ['c', 'p1', 'b']);
  assert.deepEqual(items[1], original);
});

test('scene validation rejects cycles, missing groups, invalid flags and surplus group fields', () => {
  const page = newScene(), book = { current: 0, pages: [page] };
  const group = { kind: 'group', id: 'g', name: 'Table' };
  const person = page.items[0];
  page.items.push(group);
  for (const extra of [{ parent: 'g' }, { parent: 'p1' }, { parent: null }, { parent: 'missing' },
    { locked: 1 }, { hidden: 'false' }, { folded: [] }, { prop: 'chair' }, { body: person.body }]) {
    page.items[1] = { ...group, ...extra };
    assert(!validScenes(book));
  }
  page.items[1] = { ...group, parent: 'other' };
  page.items.push({ ...group, id: 'other', parent: 'g' });
  assert(!validScenes(book));
  page.items[1] = group;
  assert(validScenes(book));
  person.folded = true;
  assert(!validScenes(book));
});

test('25 cm steps follow the selected axes and a downward placement stops at the tabletop', () => {
  const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 4);
  const move = new T.Vector3(.35, -.08, .04).applyQuaternion(q);
  assert(snappedMove(move, q).distanceTo(new T.Vector3(.25, 0, 0).applyQuaternion(q)) < 1e-8);
  const table = buildProp(PROPS.find(p => p.id === 'dining-table'), '#abcdef');
  const cup = buildProp(PROPS.find(p => p.id === 'cup-and-saucer'), '#123456');
  table.updateMatrixWorld();
  cup.position.y = 1.3;
  assert(Math.abs(surfaceUnder(cup, [table, cup]) - .75) < 1e-6);
  cup.position.x = 1;
  assert.equal(surfaceUnder(cup, [table, cup]), 0);
  release(table);
  release(cup);
});

test('every turn ring follows its own PARTS field and reaching moves only the chosen limb', () => {
  const item = newScene().items[0], { body } = item;
  item.rotation[1] = 33;
  const model = buildItem(item), camera = new T.PerspectiveCamera(30, 2 / 3);
  camera.position.set(0, 1.4, 4);
  camera.lookAt(0, .9, 0);
  const cam = cameraFrom(camera, 832, 1248);
  const joints = dots(item, model, cam);
  for (const joint of joints) {
    const { part, spot } = joint, sliders = PARTS[part].sliders;
    const rings = jointRings(body, model, cam, part, spot, 2);
    assert.equal(rings.length, sliders?.length ?? 0);
    assert.equal(jointHit(joints, rings, spot[0], spot[1], 2).part, part);
    for (const ring of rings) {
      const hit = jointHit([], rings, ...ring.points[8], 2);
      assert.equal(hit.axis, ring.axis);
      const [x, y] = hit.tangent;
      const changed = poseDrag(body, model, cam, hit, 20 * x, 20 * y, 2);
      const [, , , axis, sign, lo, hi] = sliders[hit.index];
      const original = body.turn[part][axis];
      const expected = T.MathUtils.clamp((original + 30) * sign, lo, hi) * sign;
      assert(Math.abs(changed.turn[part][axis] - expected) < 1e-6, part);
      changed.turn[part][axis] = original;
      assert.deepEqual(changed, body);
    }
    if (/Wrist$|Ankle$/.test(part)) {
      const changed = poseDrag(body, model, cam, joint, 10, -20, 2);
      const limb = part.endsWith('Wrist') ? ['Shoulder', 'Elbow'] : ['Hip', 'Knee'];
      assert.notDeepEqual(changed.turn, body.turn);
      for (const name of limb) changed.turn[part[0] + name] = body.turn[part[0] + name];
      assert.deepEqual(changed, body);
    }
  }
  release(model);
});

test('a tilted and scaled forearm swings about a stationary elbow, and a pinned hand resists a shoulder swing', () => {
  const item = newScene().items[0];
  item.rotation = [12, 15, 5];
  item.scale.fill(1.2);
  item.body = pinned(item.body, 'rWrist', true);
  const model = buildItem(item), camera = new T.PerspectiveCamera(30, 2 / 3);
  camera.position.set(0, 1.4, 5);
  camera.lookAt(0, .9, 0);
  const cam = cameraFrom(camera, 832, 1248), put = toWorld(model);
  const swing = (part, dx, dy) => poseDrag(item.body, model, cam, dots(item, model, cam).find(d => d.part === part), dx, dy, 1);
  const moved = (after, k) => {
    const project = body => onPicture(cam, put(solve(body).at[k]));
    const before = project(item.body);
    return project(after).slice(0, 2).map((n, i) => n - before[i]);
  };
  const arm = swing('lElbow', 5, -25);
  assert(Math.hypot(...moved(arm, 'lElbow')) < .05);
  const [x, y] = moved(arm, 'lWrist');
  assert(Math.hypot(x - 5, y + 25) < .05);
  const shoulder = swing('rShoulder', 7, -15);
  assert(Math.hypot(...moved(shoulder, 'rWrist')) < .1);
  item.body = pinned(item.body, 'rWrist', false);
  assert(Math.hypot(...moved(swing('rShoulder', 7, -15), 'rWrist')) > 5);
  release(model);
});
