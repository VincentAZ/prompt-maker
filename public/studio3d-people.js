import * as T from './vendor/three/three.module.min.js';
import { PART_ORDER, PARTS, solve, fromTurn, setSlider, drag, held, gripOf, swings, swing, towards, inRoom, onPicture, paintPeople } from './pose-figure.js';

export function cameraFrom(camera, W, H) {
  camera.updateMatrixWorld();
  const column = i => new T.Vector3().setFromMatrixColumn(camera.matrixWorld, i);
  return {
    W, H, from: camera.getWorldPosition(new T.Vector3()).toArray(),
    forward: column(2).negate().toArray(), right: column(0).toArray(), up: column(1).toArray(),
    focal: H / 2 * camera.projectionMatrix.elements[5], // the same vertical scale (including zoom) as the picture
  };
}

export const toWorld = model => p => model.localToWorld(new T.Vector3(...p)).toArray();
export const parts = PART_ORDER.filter(k => k !== 'base');
export function dots(item, model, cam) {
  const s = solve(item.body), put = toWorld(model);
  return parts.map(part => ({ part, spot: onPicture(cam, put(PARTS[part].at(s))) }))
    .filter(d => d.spot).sort((a, b) => b.spot[2] - a.spot[2]);
}

export function moveDot(body, model, cam, part, [x, y, depth]) {
  const world = inRoom(cam, x, y, depth);
  const local = model.worldToLocal(new T.Vector3(...world)).toArray();
  return drag(body, part, local);
}

export function paintPoses(canvas, items, models, cam) {
  const people = items.filter(i => i.body).map(i => ({ body: i.body, place: toWorld(models.get(i.id)) }));
  return paintPeople(canvas, people, cam);
}

// Draw and hit-test the same projected segments. Each circle lies perpendicular
// to the axis actually changed by the corresponding joint field. Undo the
// joint's own turn, then accumulate the rotations in the rig's Euler order.
export function jointRings(body, model, cam, part, spot, unit) {
  if (!spot || !PARTS[part].sliders) return [];
  const thigh = part.endsWith('Hip');
  const turns = body.turn[part];
  const parent = new T.Matrix3().set(...solve(body).turn[part])
    .multiply(new T.Matrix3().set(...fromTurn(turns, thigh)).transpose());
  const partial = [0, 0, 0], normals = [];
  for (const axis of thigh ? [0, 2, 1] : [2, 0, 1]) {
    const v = new T.Vector3().setComponent(axis, 1);
    normals[axis] = v.applyMatrix3(new T.Matrix3().set(...fromTurn(partial, thigh)))
      .applyMatrix3(parent).transformDirection(model.matrixWorld);
    partial[axis] = turns[axis];
  }
  const front = new T.Vector3(...cam.forward).negate();
  const right = new T.Vector3(...cam.right), up = new T.Vector3(...cam.up);
  return PARTS[part].sliders.map(([name, , , axis], index) => {
    const normal = normals[axis];
    const u = new T.Vector3().crossVectors(front, normal);
    if (u.lengthSq() < 1e-8) u.copy(right);
    u.normalize();
    const v = new T.Vector3().crossVectors(normal, u);
    const radius = (32 + axis * 3) * unit;
    const points = [];
    for (let i = 0; i <= 72; i++) {
      const a = i * Math.PI / 36;
      const p = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
      points.push([spot[0] + radius * p.dot(right), spot[1] - radius * p.dot(up)]);
    }
    return { part, spot, axis, index, name, points };
  });
}

export function jointHit(dots, rings, x, y, unit) {
  const distance = d => Math.hypot(d.spot[0] - x, d.spot[1] - y);
  const dot = [...dots].reverse().sort((a, b) => distance(a) - distance(b))[0];
  if (dot && distance(dot) <= 10 * unit) return dot;
  let best = 6 * unit, hit;
  for (const ring of rings) {
    for (let i = 1; i < ring.points.length; i++) {
      const [a, b] = ring.points[i - 1], [c, d] = ring.points[i];
      const dx = c - a, dy = d - b, length = Math.hypot(dx, dy);
      if (length < .01) continue;
      const t = T.MathUtils.clamp(((x - a) * dx + (y - b) * dy) / length ** 2, 0, 1);
      const gap = Math.hypot(x - a - t * dx, y - b - t * dy);
      if (gap >= best) continue;
      best = gap;
      hit = { ...ring, tangent: [dx / length, dy / length] };
    }
  }
  return hit;
}

// Work in the person's own space. The shared Pose solver can then use the
// same grip and near/far choice even on a tilted or scaled scene figure.
function localCamera(model, cam) {
  const inverse = model.matrixWorld.clone().invert();
  const direction = v => new T.Vector3(...v).transformDirection(inverse).toArray();
  return { ...cam, from: new T.Vector3(...cam.from).applyMatrix4(inverse).toArray(),
    forward: direction(cam.forward), right: direction(cam.right), up: direction(cam.up) };
}

export function boneHit(joints, x, y, unit) {
  const ends = { Shoulder: 'Elbow', Elbow: 'Wrist', Hip: 'Knee', Knee: 'Ankle' };
  let found, gap = 8 * unit;
  for (const joint of [...joints].reverse()) {
    const end = ends[joint.part.slice(1)];
    if (!end) continue;
    const other = joints.find(d => d.part === joint.part[0] + end);
    if (!other) continue;
    const [a, b] = joint.spot, dx = other.spot[0] - a, dy = other.spot[1] - b;
    const t = ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy);
    if (!(t > 0 && t < 1)) continue;
    const distance = Math.hypot(x - a - t * dx, y - b - t * dy);
    if (distance < gap) {
      found = { ...joint, end: other.spot, name: ({ Shoulder: 'Upper arm', Elbow: 'Forearm', Hip: 'Thigh', Knee: 'Shin' })[joint.part.slice(1)] };
      gap = distance;
    }
  }
  return found;
}

export function poseDrag(body, model, cam, hit, dx, dy, unit) {
  const { part, spot, tangent } = hit;
  if (tangent) {
    const [, , , axis, sign] = PARTS[part].sliders[hit.index];
    const delta = (dx * tangent[0] + dy * tangent[1]) * 1.5;
    return held(body, setSlider(body, part, hit.index, (body.turn[part][axis] + delta) * sign));
  }
  if (swings(part)) {
    const local = localCamera(model, cam), person = { body };
    const grip = onPicture(local, gripOf(body, part));
    if (!grip) return body;
    return held(body, swing(person, part, local, grip[0] + dx * unit, grip[1] + dy * unit, towards(person, part, local)), part);
  }
  return held(body, moveDot(body, model, cam, part, [spot[0] + dx * unit, spot[1] + dy * unit, spot[2]]), part);
}
