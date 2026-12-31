// How Sketch painted before brushes and layers (1.113.0), kept as it was: the tests check that a sketch from then
// still looks the same, pixel for pixel.
const frames = { square: [1024, 1024], portrait: [768, 1024], landscape: [1024, 768], tall: [768, 1344], wide: [1344, 768], portrait2: [832, 1248], landscape2: [1248, 832] };
const inks = { Charcoal: '#202731', Blue: '#245aca', Green: '#14734e', Red: '#bf3241', Purple: '#8544ac', Gold: '#f3b63e' };
const shapes = ['rectangle', 'ellipse', 'triangle', 'line', 'arrow'];
const segment = kind => kind === 'line' || kind === 'arrow';
const closed = kind => shapes.includes(kind) && !segment(kind);
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
const WHOLE = [1, 0, 0];

function pathOf({ kind, x, y, w, h, points, weight }) {
  const p = new Path2D();
  if (kind === 'pen') {
    for (let i = 0; i < points.length; i += 2) p.lineTo(x + points[i] * w, y + points[i + 1] * h);
    if (points.length === 2) p.lineTo(x + .01, y);
  } else if (segment(kind)) {
    p.moveTo(x, y);
    p.lineTo(x + w, y + h);
    if (kind === 'arrow') {
      const size = Math.min(24 + weight * 2, Math.hypot(w, h) / 2);
      for (const angle of [-.53, .53]) {
        const a = Math.atan2(h, w) + angle;
        p.moveTo(x + w, y + h);
        p.lineTo(x + w - size * Math.cos(a), y + h - size * Math.sin(a));
      }
    }
  } else if (kind === 'ellipse') p.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (kind === 'triangle') {
    p.moveTo(x + w / 2, y);
    p.lineTo(x + w, y + h);
    p.lineTo(x, y + h);
    p.closePath();
  } else p.rect(x, y, w, h); // (a person too: its box is what is picked)
  return p;
}

// A person is a flat mannequin: limbs kept as fractions of the mark's box, the farthest first, so a nearer limb
// covers the one behind it. Outline: the paper shows through. Filled: solid, with a thin gap where limbs cross.
function paintPerson(ctx, { x, y, w, h, ink, weight, fill, limbs }) {
  const edge = Math.max(2, weight * .55);
  ctx.lineCap = 'round';
  for (const [x1, y1, x2, y2, wide] of limbs) {
    const ax = x + x1 * w, ay = y + y1 * h, bx = x + x2 * w, by = y + y2 * h, width = Math.max(wide * h, 2);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax === bx && ay === by ? bx + .01 : bx, by);
    for (const [colour, line] of fill ? [['#fff', width + edge], [ink, width]] : [[ink, width], ['#fff', width - 2 * edge]]) {
      if (line <= 0) continue;
      ctx.strokeStyle = colour;
      ctx.lineWidth = line;
      ctx.stroke();
    }
  }
}

export function paint(canvas, page, scale = 1) {
  const [width, height] = frames[page.frame];
  if (canvas.width !== width * scale) canvas.width = width * scale;
  if (canvas.height !== height * scale) canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  const [zoom, left, top] = page.view || WHOLE, by = scale * zoom;
  ctx.setTransform(by, 0, 0, by, -left * by, -top * by);
  ctx.fillStyle = '#fff';
  ctx.fillRect(left, top, width / zoom, height / zoom);
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const item of page.items) {
    const { kind, x, y, w, h, ink, weight, label } = item;
    const filled = closed(kind) && item.fill;
    if (kind === 'person') {
      paintPerson(ctx, item);
      if (label) { // a name under their feet
        const size = clamp(h * .07, 20, 48);
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `bold ${size}px sans-serif`;
        ctx.fillText(label, x + w / 2, y + h + size * .75, Math.max(w, 320));
      }
      continue;
    }
    if (kind !== 'text') {
      const path = pathOf(item);
      ctx.strokeStyle = ctx.fillStyle = ink;
      ctx.lineWidth = weight;
      if (filled) ctx.fill(path);
      ctx.stroke(path);
    }
    if (!label) continue;
    const triangle = kind === 'triangle';
    const free = kind === 'text';
    const space = w * (free ? 1 : triangle ? .51 : .8);
    ctx.fillStyle = filled ? (ink === inks.Gold ? inks.Charcoal : '#fff') : ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 100px sans-serif';
    const size = Math.min(h * (free ? .84 : triangle ? .29 : .46), 100 * space / ctx.measureText(label).width);
    ctx.font = `bold ${size}px sans-serif`;
    ctx.fillText(label, x + w / 2, y + h * (triangle ? .73 : .52), space);
  }
}
