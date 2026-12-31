// Shared by the scene editor and its store. Sizes are multiples of the original, positions in metres.
import { startingBody as preset } from './pose-figure.js';

export function startingBody(id) {
  const { at, turn, hands } = preset(id);
  return { at, turn, hands };
}
export const MAX_PAGES = 100, MAX_ITEMS = 100;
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
