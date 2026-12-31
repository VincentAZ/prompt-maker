// Only measurements go into a scene. The source picture stays in the editor.
import { bodyFromPhoto, solve } from './pose-figure.js';
import { freshItem, newScene, sceneBody } from './studio3d-data.js';
import { boundsOf, PROPS } from './studio3d-props.js';

const names = {
  chair: 'dining-chair', couch: 'sofa', sofa: 'sofa', pottedplant: 'house-plant', diningtable: 'dining-table',
  tv: 'tv', tvmonitor: 'tv', laptop: 'laptop', cup: 'mug', bottle: 'bottle', wineglass: 'wine-glass',
  bowl: 'fruit-bowl', vase: 'vase', book: 'books', clock: 'wall-clock', bed: 'bed', bench: 'park-bench',
  car: 'car', bicycle: 'bicycle', bus: 'bus', truck: 'truck', umbrella: 'umbrella', suitcase: 'suitcase',
  backpack: 'backpack', handbag: 'handbag', sportsball: 'soccer-ball', trafficlight: 'traffic-light',
  refrigerator: 'fridge', oven: 'cooker', teddybear: 'teddy-bear', firehydrant: 'fire-hydrant',
  cake: 'cake', airplane: 'airplane', aeroplane: 'airplane', boat: 'rowing-boat', skateboard: 'skateboard', surfboard: 'surfboard',
};
const small = new Set(['mug', 'wine-glass', 'fruit-bowl', 'bottle', 'vase', 'books', 'laptop', 'cake', 'teddy-bear', 'handbag', 'house-plant', 'tv']);
const seats = new Set(['dining-chair', 'park-bench', 'sofa']);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mean = values => values.reduce((sum, x) => sum + x, 0) / values.length;
const distance = (a, b) => Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2]);

function personFrom({ points, camera }, i) {
  const made = bodyFromPhoto(points);
  if (!made) return null;
  const { body, size, facing } = made;
  const item = freshItem('p' + i, 'Person ' + i);
  item.body = sceneBody(body);
  item.rotation[1] = facing;
  item.scale.fill(size);
  // The rig's origin is below its hips. Match the two ankles after turning
  // and scaling, including when the feet are well forward of the hips.
  const { at } = solve(body), angle = facing * Math.PI / 180;
  const x = (at.lAnkle[0] + at.rAnkle[0]) * size / 2, z = (at.lAnkle[2] + at.rAnkle[2]) * size / 2;
  const ankle = axis => (points[13][axis] + points[14][axis]) / 2 + camera[axis];
  const floor = Math.max(...points.slice(13, 21).map(p => p[1])) + camera[1];
  item.position = [ankle(0) - x * Math.cos(angle) - z * Math.sin(angle), -floor,
    -ankle(2) - z * Math.cos(angle) + x * Math.sin(angle)];
  return item.position.every(n => Math.abs(n) < 500) && item.position[2] < -.01 ? item : null;
}

function arrangeSeats(items, people, tables) {
  const sitting = people.filter(i => i.body.at[1] < .75 && ['l', 'r'].every(k => {
    const { at } = solve(i.body);
    return Math.abs(at[k + 'Hip'][1] - at[k + 'Knee'][1]) < .24;
  }));
  const chairs = items.filter(i => seats.has(i.prop));
  const assigned = new Map(chairs.map(c => [c, []]));
  const pairs = chairs.flatMap(c => sitting.map(p => ({ c, p, d: distance(c, p) })));
  const taken = new Set();
  for (const { c, p } of pairs.sort((a, b) => a.d - b.d)) {
    const guests = assigned.get(c);
    if (taken.has(p) || guests.length >= (c.prop === 'dining-chair' ? 1 : 2)) continue;
    guests.push(p);
    taken.add(p);
  }
  for (const [seat, guests] of assigned) {
    if (guests.length) {
      const height = mean(guests.map(i => i.position[1] + (i.body.at[1] - .08) * i.scale[0]));
      seat.scale.fill(clamp(height / .46, .5, 2));
      seat.position = [mean(guests.map(i => i.position[0])), 0, mean(guests.map(i => i.position[2]))];
      seat.rotation[1] = guests[0].rotation[1];
    } else {
      const near = [...(tables.length ? tables : people)].sort((a, b) => distance(a, seat) - distance(b, seat))[0];
      if (near) seat.rotation[1] = Math.atan2(near.position[0] - seat.position[0], near.position[2] - seat.position[2]) * 180 / Math.PI;
    }
  }
}

export function sceneFromPhoto({ people, things, fov }, [w, h]) {
  const items = people.map((p, i) => personFrom(p, i + 1)).filter(Boolean);
  const left = new Set(items.length < people.length ? ['person'] : []);
  const humans = [...items];
  const height = humans.length ? Math.max(.03, ...humans.map(i => -i.position[1])) : 1.5;
  for (const person of humans) person.position[1] += height;
  const lens = clamp(fov || 50, 3, 100), focal = h / (2 * Math.tan(lens * Math.PI / 360));
  const tables = [];
  const found = things.map(({ name, box }) => {
    const id = names[name.toLowerCase().replace(/[^a-z]/g, '')];
    return { name, box, prop: PROPS.find(p => p.id === id) };
  });
  // Tables first, regardless of detection confidence/order.
  for (const { name, box, prop } of found.sort((a, b) => Number(b.prop?.id === 'dining-table') - Number(a.prop?.id === 'dining-table'))) {
    const [x, y, width, pixels] = box, u = x + width / 2, v = y + pixels;
    if (!prop || width <= 0 || pixels <= 0) { left.add(name); continue; }
    const table = small.has(prop.id) && tables.find(({ box: [a, b, w, h] }) => u >= a && u <= a + w && v >= b && v <= b + h);
    const base = table ? table.top : 0;
    // The camera looks down -Z in Three. A ray at or above the horizon
    // cannot hit the floor. For a tabletop constrain the ray to its footprint.
    let depth = focal * (height - base) / (v - h / 2);
    if (table) {
      const centre = -table.item.position[2], reach = table.bounds.max[2] * table.item.scale[0] * .9;
      depth = depth > 0 && Number.isFinite(depth) ? clamp(depth, centre - reach, centre + reach) : centre;
    }
    let right = (u - w / 2) * depth / focal;
    if (table) {
      const centre = table.item.position[0], reach = table.bounds.max[0] * table.item.scale[0] * .9;
      right = clamp(right, centre - reach, centre + reach);
    }
    if (!(depth > .01 && depth < 1000 && Math.abs(right) < 1000)) { left.add(name); continue; }
    const bounds = boundsOf(prop);
    const size = clamp(pixels * depth / focal / (bounds.max[1] - bounds.min[1]), .5, 2);
    const item = freshItem('o' + items.length, prop.name, prop);
    item.scale.fill(size);
    item.position = [right, base - bounds.min[1] * size, -depth];
    items.push(item);
    if (prop.id === 'dining-table') tables.push({ item, bounds, box, top: item.position[1] + size * bounds.max[1] });
  }
  arrangeSeats(items, humans, tables.map(t => t.item));
  const depth = mean((humans.length ? humans : items).map(i => -i.position[2])) || 4;
  const camera = { from: [0, height, 0], target: [0, height, -Math.max(.2, depth)], fov: lens };
  const page = { ...newScene(), name: 'From a photo', frame: 'photo', photoSize: [w, h], items, camera };
  return { page, left: [...left] };
}
