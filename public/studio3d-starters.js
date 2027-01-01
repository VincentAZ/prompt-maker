// The ready scenes of the 3D scene tab: { id, name, page }, each page in the shape scenes.json keeps. Copy a
// page before changing it (structuredClone): these are shared. No page code here, so the same file runs in the tests.
import { PRESETS } from './pose-figure.js';
import { PROPS } from './studio3d-props.js';
import { INTERIORS } from './studio3d-interiors.js';
import { EXTERIORS } from './studio3d-exteriors.js';

const plain = list => list.map(n => Math.round(n * 1000) / 1000 + 0); // (+ 0: no minus zero)
// A starting pose as a body: hips, turns and hands, without where the person stands.
function person(name, pose, position, facing, colour) {
  const { at, turn, hands } = PRESETS[pose][1]();
  return {
    kind: 'person', name, position, rotation: [0, facing, 0], scale: [1, 1, 1], colour,
    body: { at: plain(at), turn: Object.fromEntries(Object.entries(turn).map(([joint, t]) => [joint, plain(t)])), hands: [...hands] },
  };
}
// An object as it comes, or in another size (one number for all three) or colour.
function object(id, position, facing = 0, { size = 1, colour } = {}) {
  const prop = PROPS.find(p => p.id === id);
  return { kind: 'prop', prop: id, name: prop.name, position, rotation: [0, facing, 0], scale: [size, size, size], colour: colour || prop.colours.main };
}
const numbered = items => items.map((item, i) => ({ id: `${item.kind === 'person' ? 'p' : 'a'}${i + 1}`, ...item }));

// A sitting person goes exactly where the chair is: every seat here is .46 high, as the sitting poses expect, and has
// room behind the hips. (On the sofa and the bench a few centimetres forward, off the back rest.)
export const QUICK_STARTS = [
  { id: 'cafe', kind: 'Interior', group: 'Food and drink', name: 'Café table', page: {
    version: 1, name: 'Café table', frame: 'landscape',
    camera: { from: [.25, 1.4, 4], target: [0, .86, -.1], fov: 30 },
    light: { azimuth: 35, elevation: 50, intensity: 2 },
    items: numbered([
      person('Person 1', 'sitting', [-.82, 0, -.2], 76, '#d6ae88'),
      person('Person 2', 'crossed', [.82, 0, -.2], -76, '#9c6b4a'),
      object('cafe-table', [0, 0, 0]),
      object('dining-chair', [-.82, 0, -.2], 76),
      object('dining-chair', [.82, 0, -.2], -76),
      object('cup-and-saucer', [-.18, .74, .06], 20),
      object('cup-and-saucer', [.19, .74, .02], -30),
      object('vase', [0, .74, -.17], 0, { size: .6 }),
      object('wall', [-3, 0, -1.9], 0, { colour: '#b9c4b4' }),
      object('wall-with-window', [0, 0, -1.9], 0, { colour: '#b9c4b4' }),
      object('wall', [3, 0, -1.9], 0, { colour: '#b9c4b4' }),
      object('house-plant', [-1.75, 0, -1.45], 30),
      object('picture-frame', [1.65, 1.3, -1.82]),
    ]),
  } },
  { id: 'living-room', kind: 'Interior', group: 'At home', name: 'Living room', page: {
    version: 1, name: 'Living room', frame: 'landscape',
    camera: { from: [.4, 1.5, 6], target: [.05, .84, -.1], fov: 30 },
    light: { azimuth: -30, elevation: 45, intensity: 2 },
    items: numbered([
      person('Person 1', 'crossed', [-.42, 0, -.46], 6, '#d6ae88'),
      person('Person 2', 'waving', [-1.55, 0, .1], 25, '#9c6b4a'),
      object('sofa', [0, 0, -.5]),
      object('coffee-table', [.45, 0, .8]),
      object('rug', [.2, 0, .7], 0, { size: 1.15 }),
      object('books', [.2, .42, .8], 15),
      object('mug', [.68, .42, .88], -25),
      object('armchair', [1.72, 0, .2], -52),
      object('floor-lamp', [1.3, 0, -.8]),
      object('house-plant', [-1.4, 0, -.85], 40),
      object('picture-frame', [0, 1.35, -1.22], 0, { size: 1.2 }),
      object('wall-with-window', [-3, 0, -1.3]),
      object('wall', [0, 0, -1.3]),
      object('wall', [3, 0, -1.3]),
    ]),
  } },
  { id: 'street', kind: 'Exterior', group: 'Around town', name: 'Street', page: {
    version: 1, name: 'Street', frame: 'landscape',
    camera: { from: [-.6, 1.6, 9.6], target: [0, 1.5, 0], fov: 30 },
    light: { azimuth: 40, elevation: 40, intensity: 2.2 },
    items: numbered([
      person('Person 1', 'walking', [2, 0, 1.4], -62, '#d6ae88'),
      person('Person 2', 'sitting', [-2.5, 0, -.42], 14, '#9c6b4a'),
      object('shop', [1.2, 0, -3]),
      object('park-bench', [-2.51, 0, -.45], 14),
      object('tree', [-3.3, 0, -2.6], 0, { size: .9 }),
      object('street-lamp', [3.2, 0, -.4]),
      object('trash-can', [-1.4, 0, -.7]),
      object('bicycle', [.2, 0, -1.05], 84),
      object('bush', [-2, 0, -2.6], 20),
      object('house', [-7.5, 0, -11], 20),
    ]),
  } },
];

export const STARTERS = [...QUICK_STARTS, ...INTERIORS, ...EXTERIORS];

// The first screen offers a mix of places. Keep every set in its own collection for filtering.
const featured = ['fireside-reading-room', 'marina-boardwalk', 'brass-rail-bar', 'plaza-fountain',
  'painters-atelier', 'pine-forest-campsite', 'library-stacks', 'rose-garden-walk'];
export const GALLERY = [
  ...featured.map(id => STARTERS.find(s => s.id === id)),
  ...STARTERS.filter(s => !featured.includes(s.id)),
];
