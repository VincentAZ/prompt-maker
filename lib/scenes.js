// A scene keeps only the arrangement and the camera. Never accept a mesh, a picture or a path.
import { validBody } from './poses.js';
import { FRAMES } from '../public/pose-figure.js';
import { PROPS } from '../public/studio3d-props.js';
import { MAX_ITEMS, MAX_PAGES, MIN_ZOOM, MAX_ZOOM, newScene } from '../public/studio3d-data.js';

const props = new Set(PROPS.map(p => p.id));
const fields = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
const between = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;
const vector = (v, limit) => Array.isArray(v) && v.length === 3 && v.every(n => between(n, -limit, limit));
const label = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 80;

function validItem(item) {
  const person = item?.kind === 'person';
  if (!fields(item, ['id', 'name', 'kind', 'position', 'rotation', 'scale', 'colour', person ? 'body' : 'prop'])) return false;
  const { id, name, position, rotation, scale, colour } = item;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !label(name)) return false;
  if (typeof colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(colour)) return false;
  if (!vector(position, 1000) || !vector(rotation, 3600) || !vector(scale, 20) || scale.some(n => n < .01)) return false;
  if (!person) return item.kind === 'prop' && props.has(item.prop);
  const { body } = item;
  return scale.every(n => n === scale[0]) && Array.isArray(body?.hands) && body.hands.every(h => typeof h === 'string') &&
    !Object.hasOwn(body, 'seat') && validBody(body);
}

function validScene(page) {
  if (!fields(page, ['version', 'name', 'frame', 'camera', 'light', 'items'])) return false;
  const { version, name, frame, camera, light, items } = page;
  return version === 1 && label(name) && typeof frame === 'string' && Object.hasOwn(FRAMES, frame) &&
    (fields(camera, ['from', 'target', 'fov']) ||
      (fields(camera, ['from', 'target', 'fov', 'zoom']) && between(camera.zoom, MIN_ZOOM, MAX_ZOOM))) &&
    vector(camera.from, 5000) && vector(camera.target, 5000) &&
    Math.hypot(...camera.from.map((n, i) => n - camera.target[i])) > .01 && between(camera.fov, 3, 100) &&
    fields(light, ['azimuth', 'elevation', 'intensity']) && between(light.azimuth, -360, 360) &&
    between(light.elevation, 0, 90) && between(light.intensity, 0, 10) &&
    Array.isArray(items) && items.length <= MAX_ITEMS && items.every(validItem) && new Set(items.map(i => i.id)).size === items.length;
}

export function validScenes(book) {
  return Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= MAX_PAGES &&
    Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length && book.pages.every(validScene);
}
export const emptyScenes = (revision = '') => ({ revision, current: 0, pages: [newScene()] });
