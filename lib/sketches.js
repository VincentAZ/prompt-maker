// Only drawing instructions go into the sketchbook. Thumbnails and full-size PNGs
// are drawn from the same objects in the browser.
const kinds = ['pen', 'rectangle', 'ellipse', 'triangle', 'line', 'arrow', 'text'];

const fields = new Set(['kind', 'x', 'y', 'w', 'h', 'ink', 'weight', 'fill', 'label', 'points']);

function validItem(item) {
  if (!item || !kinds.includes(item.kind)) return false;
  const { kind, x, y, w, h, ink, weight, fill, label, points } = item;
  if (![x, y, w, h].every(n => Number.isFinite(n) && Math.abs(n) <= 4096)) return false;
  if (!['line', 'arrow'].includes(kind) && (w <= 0 || h <= 0)) return false;
  if (typeof ink !== 'string' || !/^#[a-f0-9]{6}$/i.test(ink) || ![4, 9, 18].includes(weight)) return false;
  if (typeof fill !== 'boolean' || typeof label !== 'string' || label.length > 100) return false;
  if (Object.keys(item).some(key => !fields.has(key))) return false;
  if (kind !== 'pen') return points === undefined;
  return Array.isArray(points) && points.length >= 2 && points.length % 2 === 0 &&
    points.every(n => Number.isFinite(n) && n >= 0 && n <= 1);
}

export function validSketchbook(book) {
  return Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= 100 &&
    Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length &&
    book.pages.every(page => ['square', 'portrait', 'landscape'].includes(page?.frame) &&
      Object.keys(page).length === 2 && Array.isArray(page.items) && page.items.length <= 2000 && page.items.every(validItem));
}
