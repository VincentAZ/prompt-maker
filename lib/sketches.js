// Only drawing instructions go into the sketchbook. Thumbnails and full-size PNGs
// are drawn from the same objects in the browser.
const kinds = ['pen', 'rectangle', 'ellipse', 'triangle', 'line', 'arrow', 'text', 'person'];
// portrait2 and landscape2 are the Pose tab's sizes: a sketch made from a pose keeps that shape.
const frames = ['square', 'portrait', 'landscape', 'tall', 'wide', 'portrait2', 'landscape2'];

const fields = new Set(['kind', 'x', 'y', 'w', 'h', 'ink', 'weight', 'fill', 'label', 'points', 'limbs']);

function validItem(item) {
  if (!item || !kinds.includes(item.kind)) return false;
  const { kind, x, y, w, h, ink, weight, fill, label, points } = item;
  if (![x, y, w, h].every(n => Number.isFinite(n) && Math.abs(n) <= 4096)) return false;
  if (!['line', 'arrow'].includes(kind) && (w <= 0 || h <= 0)) return false;
  if (typeof ink !== 'string' || !/^#[a-f0-9]{6}$/i.test(ink) || ![4, 9, 18].includes(weight)) return false;
  if (typeof fill !== 'boolean' || typeof label !== 'string' || label.length > 100) return false;
  if (Object.keys(item).some(key => !fields.has(key))) return false;
  // A person from the Pose tab: a flat mannequin, each limb [x1, y1, x2, y2, width] as fractions of the mark's box.
  // (A close-up is bigger than its paper: its box is the part on the paper, and its limbs reach out of the box.)
  const { limbs } = item;
  if (kind === 'person') {
    return points === undefined && Array.isArray(limbs) && limbs.length > 0 && limbs.length <= 60 &&
      limbs.every(l => Array.isArray(l) && l.length === 5 && l.every(n => Number.isFinite(n) && Math.abs(n) <= 200) && l[4] > 0);
  }
  if (limbs !== undefined) return false;
  if (kind !== 'pen') return points === undefined;
  return Array.isArray(points) && points.length >= 2 && points.length % 2 === 0 &&
    points.every(n => Number.isFinite(n) && n >= 0 && n <= 1);
}

export function validSketchbook(book) {
  return Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= 100 &&
    Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length &&
    book.pages.every(page => frames.includes(page?.frame) &&
      Object.keys(page).length === 2 && Array.isArray(page.items) && page.items.length <= 2000 && page.items.every(validItem));
}
