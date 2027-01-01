// A scene keeps only the arrangement and the camera. Never accept a mesh, a picture or a path.
import { modelId } from '../public/studio3d-glb.js';
import { PAGE_ID } from './page-versions.js';
import { validBody } from './poses.js';
import { FRAMES } from '../public/pose-figure.js';
import { PROPS } from '../public/studio3d-props.js';
import { MAX_ITEMS, MAX_MERGED_PAGES, MIN_ZOOM, MAX_ZOOM, newScene } from '../public/studio3d-data.js';

const props = new Set(PROPS.map(p => p.id));
const fields = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
const between = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;
const vector = (v, limit) => Array.isArray(v) && v.length === 3 && v.every(n => between(n, -limit, limit));
const label = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 80;

function validItem(item) {
  const person = item?.kind === 'person';
  const group = item?.kind === 'group';
  const keys = ['id', 'name', 'kind'];
  if (person && item.adult === true) keys.push('adult');
  if (!group) keys.push('position', 'rotation', 'scale', 'colour', person ? 'body' : item?.kind === 'model' ? 'model' : 'prop');
  for (const key of group ? ['hidden', 'locked', 'folded'] : ['hidden', 'locked']) {
    if (item && Object.hasOwn(item, key)) {
      if (typeof item[key] !== 'boolean') return false;
      keys.push(key);
    }
  }
  if (item && Object.hasOwn(item, 'parent')) {
    if (typeof item.parent !== 'string') return false;
    keys.push('parent');
  }
  if (!fields(item, keys)) return false;
  const { id, name, position, rotation, scale, colour } = item;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !label(name)) return false;
  if (group) return true;
  if (typeof colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(colour)) return false;
  if (!vector(position, 1000) || !vector(rotation, 3600) || !vector(scale, 20) || scale.some(n => n < .01)) return false;
  if (item.kind === 'model') return modelId(item.model);
  if (!person) return item.kind === 'prop' && props.has(item.prop);
  const { body } = item;
  return scale.every(n => n === scale[0]) && Array.isArray(body?.hands) && body.hands.every(h => typeof h === 'string') &&
    !Object.hasOwn(body, 'seat') && validBody(body);
}

function validHierarchy(items) {
  if (!Array.isArray(items) || items.length > MAX_ITEMS || !items.every(validItem)) return false;
  const byId = new Map(items.map(i => [i.id, i]));
  if (byId.size !== items.length) return false;
  for (let item of items) {
    const seen = new Set();
    while (item.parent !== undefined) {
      if (seen.has(item)) return false;
      seen.add(item);
      item = byId.get(item.parent);
      if (item?.kind !== 'group') return false;
    }
  }
  return true;
}

function validScene(page) {
  const keys = ['version', 'name', 'frame', 'camera', 'light', 'items'];
  if (page && Object.hasOwn(page, 'photoSize')) {
    keys.push('photoSize');
    const size = page.photoSize;
    if (!Array.isArray(size) || size.length !== 2 || !size.every(n => Number.isInteger(n) && between(n, 1, 1536))) return false;
  }
  if (page && Object.hasOwn(page, 'id')) {
    keys.push('id');
    if (typeof page.id !== 'string' || !PAGE_ID.test(page.id)) return false;
  }
  if (!fields(page, keys)) return false;
  const { version, name, frame, camera, light, items } = page;
  return version === 1 && label(name) && typeof frame === 'string' && (Object.hasOwn(FRAMES, frame) || (frame === 'photo' && !!page.photoSize)) &&
    (fields(camera, ['from', 'target', 'fov']) ||
      (fields(camera, ['from', 'target', 'fov', 'zoom']) && between(camera.zoom, MIN_ZOOM, MAX_ZOOM))) &&
    vector(camera.from, 5000) && vector(camera.target, 5000) &&
    Math.hypot(...camera.from.map((n, i) => n - camera.target[i])) > .01 && between(camera.fov, 3, 100) &&
    fields(light, ['azimuth', 'elevation', 'intensity']) && between(light.azimuth, -360, 360) &&
    between(light.elevation, 0, 90) && between(light.intensity, 0, 10) &&
    validHierarchy(items);
}

export function validScenes(book) {
  return Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= MAX_MERGED_PAGES &&
    Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length && book.pages.every(validScene);
}
export const emptyScenes = (revision = '') => ({ revision, current: 0, pages: [newScene()] });
