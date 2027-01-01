// Only drawing instructions go into the sketchbook (public/sketch-marks.js says what they are). Thumbnails and
// full-size PNGs are drawn from the same objects in the browser. Pictures brought into a sketch are files beside it
// (lib/store.js: SKETCH_PICTURES_DIR); the sketchbook only has their names.
import { MOST_PAGES, PAGE_ID } from './page-versions.js';

const kinds = ['pen', 'rectangle', 'ellipse', 'triangle', 'line', 'arrow', 'text', 'person', 'fill', 'picture'];
// portrait2 and landscape2 are the Pose tab's sizes: a sketch made from a pose keeps that shape.
const frames = ['square', 'portrait', 'landscape', 'tall', 'wide', 'portrait2', 'landscape2'];
const brushes = ['pen', 'pencil', 'marker', 'soft'];
export const MOST_MARKS = 5000;
export const MOST_LAYERS = 30;

export const PICTURE_NAME = /^[a-f0-9]{20}\.(jpg|png|webp)$/;
const ID = /^[a-z0-9]{1,12}$/;
const COLOUR = /^#[a-f0-9]{6}$/i;
const PACKED = /^[A-Za-z0-9+/]*={0,2}$/;
const number = (n, most) => Number.isFinite(n) && Math.abs(n) <= most;
const share = n => Number.isFinite(n) && n > 0 && n <= 1;
const only = (thing, names) => Object.keys(thing).every(key => names.has(key));
const plain = thing => Boolean(thing) && typeof thing === 'object' && !Array.isArray(thing);

// Base64 of whole points: how many bytes it is, or 0 when it isn't that.
function packedSize(text, size, most) {
  if (typeof text !== 'string' || !text || text.length % 4 || text.length > most * size * 4 / 3 + 4 || !PACKED.test(text)) return 0;
  const bytes = text.length / 4 * 3 - (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0);
  return bytes % size ? 0 : bytes;
}
const MOST_POINTS = 20000; // in one line, or in all the outlines of a fill

const always = ['kind', 'x', 'y', 'w', 'h', 'ink', 'weight', 'fill', 'label'];
const any = [...always, 'layer', 'group', 'opacity', 'rubs'];
const fields = {
  pen: new Set([...any, 'turn', 'points', 'brush', 'path', 'force']),
  fill: new Set([...any, 'turn', 'rings']),
  picture: new Set([...any, 'turn', 'file', 'flip']),
  person: new Set([...any, 'turn', 'limbs', 'adult']),
  line: new Set(any), arrow: new Set(any), // (turning a line moves its ends)
  rectangle: new Set([...any, 'turn']), ellipse: new Set([...any, 'turn']), triangle: new Set([...any, 'turn']), text: new Set([...any, 'turn']),
};

// page: { layers: the ids there are, rubs: the eraser strokes there are }
function validItem(item, page) {
  if (!plain(item) || !kinds.includes(item.kind)) return false;
  const { kind, x, y, w, h, ink, weight, fill, label, points } = item;
  // (Zoomed out and slid aside, a mark can stand well past the paper's edge.)
  if (!number(x, 32768) || !number(y, 32768) || !number(w, 4096) || !number(h, 4096)) return false;
  if (!['line', 'arrow'].includes(kind) && (w <= 0 || h <= 0)) return false;
  if (typeof ink !== 'string' || !COLOUR.test(ink) || !Number.isFinite(weight) || weight < .5 || weight > 200) return false;
  if (typeof fill !== 'boolean' || typeof label !== 'string' || label.length > 100) return false;
  if (!only(item, fields[kind])) return false;
  if (item.layer !== undefined && !page.layers.has(item.layer)) return false;
  if (item.layer === undefined && !page.layers.has('1')) return false;
  if (item.group !== undefined && !(typeof item.group === 'string' && ID.test(item.group))) return false;
  if (item.opacity !== undefined && !share(item.opacity)) return false;
  if (item.turn !== undefined && !number(item.turn, 360)) return false;
  // What the eraser took: [the stroke] or [the stroke, how the mark has moved since].
  if (item.rubs !== undefined && !(Array.isArray(item.rubs) && item.rubs.length > 0 && item.rubs.length <= 2000 && item.rubs.every(rub => Array.isArray(rub) &&
    [1, 7].includes(rub.length) && typeof rub[0] === 'string' && Object.hasOwn(page.rubs, rub[0]) && rub.slice(1).every(n => number(n, 1e6))))) return false;
  if (kind === 'fill') {
    return Array.isArray(item.rings) && item.rings.length > 0 && item.rings.length <= 400 &&
      item.rings.every(r => packedSize(r, 4, MOST_POINTS) >= 12) && item.rings.reduce((n, r) => n + r.length, 0) <= MOST_POINTS * 6;
  }
  if (kind === 'picture') {
    const { file, flip } = item;
    return typeof file === 'string' && PICTURE_NAME.test(file) && (flip === undefined || (Array.isArray(flip) && flip.length === 2 && flip.every(f => typeof f === 'boolean')));
  }
  // A person from the Pose tab: a flat mannequin, each limb [x1, y1, x2, y2, width] as fractions of the mark's box.
  // (A close-up is bigger than its paper: its box is the part on the paper, and its limbs reach out of the box.)
  if (kind === 'person') {
    if (Object.hasOwn(item, 'adult') && item.adult !== true) return false;
    const { limbs } = item;
    return Array.isArray(limbs) && limbs.length > 0 && limbs.length <= 60 &&
      limbs.every(l => Array.isArray(l) && l.length === 5 && l.every(n => Number.isFinite(n) && Math.abs(n) <= 200) && l[4] > 0);
  }
  if (kind !== 'pen') return true;
  // A line drawn with a brush, its points packed; one from before the brushes has a plain list of them.
  if (item.brush !== undefined) {
    const count = packedSize(item.path, 4, MOST_POINTS) / 4;
    return brushes.includes(item.brush) && points === undefined && count > 0 && (item.force === undefined || packedSize(item.force, 1, MOST_POINTS) === count);
  }
  return item.path === undefined && item.force === undefined && Array.isArray(points) && points.length >= 2 && points.length % 2 === 0 &&
    points.every(n => Number.isFinite(n) && n >= 0 && n <= 1);
}

// view: [zoom, x, y]. The part of the paper in the picture: how much bigger it is, and its top left corner on the paper.
const validView = view => view === undefined || (Array.isArray(view) && view.length === 3 && view.every(Number.isFinite) &&
  view[0] >= .25 && view[0] <= 16 && Math.abs(view[1]) <= 8192 && Math.abs(view[2]) <= 8192);

const layerFields = new Set(['id', 'name', 'hidden', 'locked', 'opacity']);
const validLayers = layers => layers === undefined || (Array.isArray(layers) && layers.length > 0 && layers.length <= MOST_LAYERS &&
  layers.every(l => plain(l) && only(l, layerFields) && typeof l.id === 'string' && ID.test(l.id) && typeof l.name === 'string' && l.name.length > 0 && l.name.length <= 60 &&
    [l.hidden, l.locked].every(on => on === undefined || on === true) && (l.opacity === undefined || (Number.isFinite(l.opacity) && l.opacity >= 0 && l.opacity <= 1))) &&
  new Set(layers.map(l => l.id)).size === layers.length);

// A stroke of the eraser, or { fade }: a layer's own see-through-ness, kept when it was merged with another.
const rubFields = new Set(['size', 'soft', 'x', 'y', 'w', 'h', 'path']);
const validRub = rub => plain(rub) && (Object.keys(rub).join() === 'fade' ? Number.isFinite(rub.fade) && rub.fade >= 0 && rub.fade <= 1
  : only(rub, rubFields) && share(rub.size / 1000) && rub.size >= .5 && Number.isFinite(rub.soft) && rub.soft >= 0 && rub.soft <= 1 && number(rub.x, 32768) && number(rub.y, 32768) &&
    share(rub.w / 32768) && share(rub.h / 32768) && packedSize(rub.path, 4, MOST_POINTS) > 0);
const validRubs = rubs => rubs === undefined || (plain(rubs) && Object.keys(rubs).length <= 5000 && Object.entries(rubs).every(([id, rub]) => ID.test(id) && validRub(rub)));

const pageFields = new Set(['id', 'frame', 'items', 'view', 'paper', 'layers', 'rubs']);
const validId = id => id === undefined || (typeof id === 'string' && PAGE_ID.test(id)); // whatever happens to a page, this stays
function validPage(page) {
  if (!plain(page) || !frames.includes(page.frame) || !only(page, pageFields) || !validId(page.id) || !validView(page.view)) return false;
  if (page.paper !== undefined && !(typeof page.paper === 'string' && COLOUR.test(page.paper))) return false;
  if (!validLayers(page.layers) || !validRubs(page.rubs) || !Array.isArray(page.items) || page.items.length > MOST_MARKS) return false;
  const known = { layers: new Set(page.layers ? page.layers.map(l => l.id) : ['1']), rubs: page.rubs || {} };
  return page.items.every(item => validItem(item, known));
}

export function validSketchbook(book) {
  return Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= MOST_PAGES &&
    Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length && book.pages.every(validPage);
}

// The files the sketches use.
export const picturesOf = book => new Set(book.pages.flatMap(page => page.items.filter(item => item.kind === 'picture').map(item => item.file)));

// What a file really is, by its first bytes: 'png', 'jpg', 'webp' or null. What it says it is doesn't count.
export function pictureKind(bytes) {
  if (bytes.length > 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && bytes.toString('latin1', 12, 16) === 'IHDR') return 'png';
  if (bytes.length > 24 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length > 24 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}
