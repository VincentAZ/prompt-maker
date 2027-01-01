// Ready scenes use the same ordinary items as the editor. Measure on the floor plan (x, z), with positive z
// towards the camera. On a table or a wall the height is the bottom of the object, in metres.
import { startingBody } from './studio3d-data.js';
import { PROPS } from './studio3d-props.js';

const props = new Map(PROPS.map(p => [p.id, p]));
const round = n => Math.round(n * 10000) / 10000 + 0;
const scale = size => (Array.isArray(size) ? size : [size, size, size]).map(round);

export function on(id, x, z, height, turn = 0, size = 1, colour) {
  const prop = props.get(id);
  return {
    kind: 'prop', prop: id, name: prop.name, position: [x, height, z].map(round),
    rotation: [0, turn, 0], scale: scale(size), colour: colour || prop.colours.main,
  };
}
export const at = (id, x, z, turn, size, colour) => on(id, x, z, 0, turn, size, colour);
export const person = (x, z, turn, pose = 'standing', height = 0) => ({
  kind: 'person', position: [x, height, z].map(round), rotation: [0, turn, 0], scale: [1, 1, 1], body: startingBody(pose),
});
// Place things in the local coordinates of a table or seat, so the whole arrangement can face any way.
function beside(x, z, turn, across, forward) {
  const a = turn * Math.PI / 180;
  return [x + across * Math.cos(a) + forward * Math.sin(a), z - across * Math.sin(a) + forward * Math.cos(a)];
}
export function seat(id, x, z, turn, pose = 'sitting', across = 0) {
  const forward = ['sofa', 'armchair', 'park-bench'].includes(id) ? .065 : 0;
  return [at(id, x, z, turn), person(...beside(x, z, turn, across, forward), turn, pose)];
}
const tops = { 'coffee-table': .42, 'dining-table': .75, 'cafe-table': .74, desk: .75, counter: 1, fireplace: 1.15, stool: .46 };
export function table(id, x, z, turn, ...things) {
  return [at(id, x, z, turn), ...things.map(([what, dx = 0, dz = 0, facing = 0, size = 1, colour]) =>
    on(what, ...beside(x, z, turn, dx, dz), tops[id], turn + facing, size, colour))];
}
// Platforms are also useful as beams, worktops and scenery. Floor coverings sit a few millimetres apart to
// avoid coplanar faces. Protect the large surfaces from a stray drag. They can be unlocked in the list.
export function block(name, colour, x, z, width, depth, height, bottom = 0, turn = 0) {
  return { ...on('platform', x, z, bottom, turn, [width / 3, height / .2, depth / 3], colour), name };
}
export function ground(name, colour, x = 0, z = 0, width = 54, depth = 54, turn = 0, top = .003) {
  return { ...block(name, colour, x, z, width, depth, .2, top - .2, turn), locked: true };
}
export const row = (count, start, spacing, make) => Array.from({ length: count }, (_, i) => make(round(start + spacing * i), i));

export function setting(name, kind, group, shot, light, arrangement) {
  const [x, y, z, centre = 0, height = 1, depth = 0, fov = 30, frame = 'landscape'] = shot;
  const [azimuth, elevation, intensity] = light;
  const items = arrangement.flat(Infinity).filter(Boolean);
  let people = 0;
  // Select the first person on opening, just as in the original three scenes.
  items.sort((a, b) => Number(b.kind === 'person') - Number(a.kind === 'person'));
  items.forEach((item, i) => {
    item.id = 'a' + (i + 1);
    if (item.kind === 'person') {
      item.name = 'Person ' + (++people);
      item.colour = people === 1 ? '#d6ae88' : '#9c6b4a';
    }
  });
  const id = name.normalize('NFD').toLowerCase().replace(/[’\u0300-\u036f]/g, '').replace(/[^a-z]+/g, '-');
  return { id, name, kind, group, page: { version: 1, name, frame,
    camera: { from: [x, y, z], target: [centre, height, depth], fov },
    light: { azimuth, elevation, intensity }, items } };
}
