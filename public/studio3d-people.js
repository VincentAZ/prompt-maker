import * as T from './vendor/three/three.module.min.js';
import { PART_ORDER, PARTS, solve, drag, inRoom, onPicture, paintPeople } from './pose-figure.js';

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
