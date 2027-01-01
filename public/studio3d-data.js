// Shared by the scene editor and its store. Sizes are multiples of the original, positions in metres.
import { camera, putter, startingBody as preset } from './pose-figure.js';

// The shared rig owns optional hand/foot pins. Carry them with a pose
// without inventing targets or including Pose-only seats and placement.
export function sceneBody({ at, turn, hands, pins }) {
  return pins === undefined ? { at, turn, hands } : { at, turn, hands, pins };
}
export const startingBody = id => sceneBody(preset(id));
// Keep room for copies of all 103 ready scenes. Two windows can merge
// independent edits, even when each has reached its own page limit.
export const MAX_PAGES = 200, MAX_ITEMS = 100;
export const MAX_MERGED_PAGES = MAX_PAGES * 2, SCENE_BYTES = 8 * 1024 * 1024;
export const MIN_ZOOM = .25, MAX_ZOOM = 12;
export const freshItem = (id, name, prop) => ({
  id, name, position: [0, prop?.up || 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
  ...(prop ? { kind: 'prop', prop: prop.id, colour: prop.colours.main }
    : { kind: 'person', body: startingBody('standing'), colour: '#d6ae88' }),
});
export const newScene = () => ({
  version: 1, name: 'New scene', frame: 'portrait',
  camera: { from: [0, 1.4, 4], target: [0, .9, 0], fov: 30 },
  light: { azimuth: 35, elevation: 50, intensity: 2 },
  items: [freshItem('p1', 'Person 1')],
});

// Place a complete pose as a unit, at the selected person or at an open spot. Keep the view of an
// existing set. With just one person in the scene we can match the pose's original framing too.
export function placePose(scene, pose, anchor, spot, makeId) {
  const at = anchor?.position || spot, size = anchor?.scale[0] || 1;
  const frame = anchor && scene.items.length === 1;
  const [x, , z] = scene.camera.from;
  const turn = frame ? 0 : Math.atan2(x - at[0], z - at[2]) * 180 / Math.PI - pose.view[0];
  const put = putter({ at, turn, size });
  const added = [], names = new Set(scene.items.map(i => i.name));
  let n = 1;
  for (const { body, place } of pose.people) {
    const replace = !added.length && anchor;
    while (names.has('Person ' + n)) n++;
    const item = replace ? { ...anchor } : freshItem(makeId(), 'Person ' + n++);
    if (added.length) item.colour = '#99644b';
    if (anchor?.parent) item.parent = anchor.parent;
    if (pose.adult) item.adult = true;
    item.body = sceneBody(body);
    item.position = put(place.at).map(v => Math.max(-1000, Math.min(1000, v)));
    item.rotation = [0, turn + place.turn, 0];
    item.scale = Array(3).fill(size * place.size);
    added.push(item);
  }
  if (anchor) scene.items.splice(scene.items.indexOf(anchor), 1, ...added);
  else scene.items.push(...added);
  if (frame) {
    const { from, forward, reach, H, focal } = camera(pose);
    scene.frame = pose.frame;
    delete scene.photoSize;
    scene.camera = {
      from: put(from), target: put(from.map((v, i) => v + forward[i] * reach)),
      fov: Number((360 / Math.PI * Math.atan(H / (2 * focal))).toFixed(3)),
    };
  }
  return added.map(i => i.id);
}

// The list owns the order. Parents are references, never transforms: moving a
// row into or out of a group leaves the picture exactly where it was.
export function hierarchy(items) {
  const rows = new Map(items.map(item => [item.id, { item, children: [] }]));
  const roots = [], order = [];
  for (const row of rows.values()) {
    row.parent = rows.get(row.item.parent);
    (row.parent?.children ?? roots).push(row);
  }
  function visit(row) {
    const { item, parent } = row;
    row.depth = parent ? parent.depth + 1 : 0;
    row.hidden = !!(item.hidden || parent?.hidden);
    row.locked = !!(item.locked || parent?.locked);
    row.foldedAway = !!(parent?.item.folded || parent?.foldedAway);
    order.push(row);
    row.children.forEach(visit);
    row.branch = [row, ...row.children.flatMap(c => c.branch)];
    row.available = row.branch.filter(r => r.item.kind !== 'group' && !r.hidden && !r.locked).map(r => r.item.id);
  }
  roots.forEach(visit);
  return { rows, roots, order };
}

function reparent(item, parent) {
  if (parent) item.parent = parent;
  else delete item.parent;
}

export function moveRow(items, id, target, where) {
  const { rows, order } = hierarchy(items);
  const row = rows.get(id), to = rows.get(target);
  if (!row || !to || row.branch.includes(to) || (where === 'inside' && to.item.kind !== 'group')) return;
  const rest = order.filter(r => !row.branch.includes(r));
  const index = where === 'before' ? rest.indexOf(to) : rest.findLastIndex(r => to.branch.includes(r)) + 1;
  reparent(row.item, where === 'inside' ? target : to.item.parent);
  if (where === 'inside') delete to.item.folded;
  rest.splice(index, 0, ...row.branch);
  items.splice(0, items.length, ...rest.map(r => r.item));
}

export function groupRows(items, ids, id, name) {
  const { order } = hierarchy(items);
  const members = order.filter(r => ids.includes(r.item.id));
  const group = { id, name, kind: 'group' };
  if (members.every(r => r.parent === members[0].parent)) reparent(group, members[0].item.parent);
  items.splice(items.indexOf(members[0].item), 0, group);
  for (const row of members) reparent(row.item, id);
}

export function ungroupRow(items, id) {
  const { rows, order } = hierarchy(items), row = rows.get(id);
  for (const child of row.children) reparent(child.item, row.item.parent);
  items.splice(0, items.length, ...order.filter(r => r !== row).map(r => r.item));
  return row.children.map(c => c.item.id);
}
