// Draws a sketch: the finished picture, the small ones, and what is under your hand while you draw.
//
// The picture is always painted from the marks themselves, at the size asked for. On the page it is kept in pieces
// (one canvas a layer), so a new stroke only paints itself: easel() below.
import { FRAMES, INKS, WHOLE, FIRST, SAME, BRUSHES, layersOf, layerOf, centre, crosses, through, unturned, inkBounds, meet, isSegment, isClosed, clamp, placed, unpackForce, curveThrough, curvePoints, trail, rgbOf } from './sketch-marks.js';
import { poseAllowed } from './pose-collections.js';

function surface(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d') };
}

// ---------- one painting: its size, the part of the paper in it, and spare canvases ----------
function setup(page, scale, picture, spare = []) {
  const [w, h] = FRAMES[page.frame], [zoom, left, top] = page.view || WHOLE, by = scale * zoom;
  return { w: Math.round(w * scale), h: Math.round(h * scale), by, m: [by, 0, 0, by, -left * by, -top * by], paper: page.paper || '#ffffff', rubs: page.rubs || {}, picture, spare, seen: { x: left, y: top, w: w / zoom, h: h / zoom } };
}
// A clean canvas like the one being painted. Hand it back with the part that was used.
function take(env, like) {
  const s = env.spare.pop() || surface(env.w, env.h);
  if (s.canvas.width !== env.w || s.canvas.height !== env.h) { s.canvas.width = env.w; s.canvas.height = env.h; }
  if (like) s.ctx.setTransform(like.getTransform()); else s.ctx.setTransform(...env.m);
  s.ctx.lineJoin = s.ctx.lineCap = 'round';
  return s;
}
function give(env, s, r) {
  s.ctx.setTransform(1, 0, 0, 1, 0, 0);
  s.ctx.globalAlpha = 1;
  s.ctx.globalCompositeOperation = 'source-over';
  if (r) s.ctx.clearRect(...r); else s.ctx.clearRect(0, 0, env.w, env.h);
  env.spare.push(s);
}
// The pixels a part of the paper is on: [x, y, w, h] in whole pixels, or null when it is out of the picture.
function pixels(env, b) {
  const x = Math.max(0, Math.floor((b.x - env.seen.x) * env.by) - 2), y = Math.max(0, Math.floor((b.y - env.seen.y) * env.by) - 2);
  const w = Math.min(env.w, Math.ceil((b.x + b.w - env.seen.x) * env.by) + 2) - x, h = Math.min(env.h, Math.ceil((b.y + b.h - env.seen.y) * env.by) + 2) - y;
  return w > 0 && h > 0 ? [x, y, w, h] : null;
}
function lay(ctx, s, r, alpha = 1) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(s.canvas, ...r, ...r);
  ctx.restore();
}

// ---------- brushes ----------
const thick = { pen: f => .12 + .88 * f, pencil: f => .4 + .6 * f, soft: f => .6 + .4 * f };
export const stepFor = weight => clamp(weight * .12, .4, 2);

// Circles joined up: a line as wide as the pen was pressed. One outline, so its edge stays clean.
function pressedPath(samples, weight, kind) {
  const p = new Path2D(), radius = f => Math.max(.15, weight / 2 * thick[kind](f));
  samples.forEach(([x, y, f], i) => {
    const r = radius(f);
    p.moveTo(x + r, y);
    p.arc(x, y, r, 0, Math.PI * 2, true);
    if (!i) return;
    const [ax, ay, af] = samples[i - 1], long = Math.hypot(x - ax, y - ay);
    if (long < 1e-6) return;
    const nx = -(y - ay) / long, ny = (x - ax) / long, a = radius(af);
    p.moveTo(ax + nx * a, ay + ny * a);
    p.lineTo(x + nx * r, y + ny * r);
    p.lineTo(x - nx * r, y - ny * r);
    p.lineTo(ax - nx * a, ay - ny * a);
    p.closePath();
  });
  return p;
}
// A marker's flat, slanted tip: broad one way, narrow the other.
const TIP = (() => { const a = -Math.PI / 4, c = Math.cos(a), s = Math.sin(a); return [[-.5, -.16], [.5, -.16], [.5, .16], [-.5, .16]].map(([x, y]) => [x * c - y * s, x * s + y * c]); })();
function markerPath(samples, weight) {
  const p = new Path2D(), tip = TIP.map(([x, y]) => [x * weight, y * weight]);
  const shape = spots => { spots.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); };
  samples.forEach(([x, y], i) => {
    if (!i || i === samples.length - 1) shape(tip.map(([tx, ty]) => [x + tx, y + ty]));
    if (!i) return;
    const [ax, ay] = samples[i - 1], dx = x - ax, dy = y - ay;
    tip.forEach(([tx, ty], k) => {
      const [ux, uy] = tip[(k + 1) % 4], turn = (ux - tx) * dy - (uy - ty) * dx;
      const spots = [[ax + tx, ay + ty], [ax + ux, ay + uy], [x + ux, y + uy], [x + tx, y + ty]];
      shape(turn > 0 ? spots : spots.reverse());
    });
  });
  return p;
}
const linePath = samples => { const p = new Path2D(); samples.forEach(([x, y]) => p.lineTo(x, y)); if (samples.length === 1) p.lineTo(samples[0][0] + .01, samples[0][1]); return p; };
function smoothPath(points) {
  if (points.length < 2) return linePath(points);
  const p = new Path2D();
  p.moveTo(points[0][0], points[0][1]);
  curveThrough(points).forEach((c, i) => p.bezierCurveTo(...c, points[i + 1][0], points[i + 1][1]));
  return p;
}

// Soft lines are a row of soft dots, so close that they become one. hard: the share of the dot that is solid.
const GAP = .08, dots = new Map();
function dot(colour, hard) {
  const key = `${colour} ${hard}`;
  if (dots.has(key)) return dots.get(key);
  if (dots.size > 60) dots.clear();
  const s = surface(256, 256), g = s.ctx.createRadialGradient(128, 128, 0, 128, 128, 128), rgb = rgbOf(colour).join();
  for (let i = 0; i <= 32; i++) {
    const r = i / 32, t = clamp((r - hard) / Math.max(1e-6, 1 - hard), 0, 1), whole = 1 - t * t * (3 - 2 * t);
    // (a spot gets several dots: each gives its share, so together they come to `whole`)
    g.addColorStop(r, `rgba(${rgb},${hard > 0 && t === 0 ? 1 : 1 - (1 - whole * .985) ** (hard > 0 ? 1 / 4 : 1 / 5)})`);
  }
  s.ctx.fillStyle = g;
  s.ctx.fillRect(0, 0, 256, 256);
  dots.set(key, s.canvas);
  return s.canvas;
}
// rest: how far to the next dot, carried on while the line is still being drawn.
function dab(ctx, samples, weight, colour, hard, pressed, state = { rest: 0 }) {
  const stamp = dot(colour, hard), gap = Math.max(.5, weight * GAP);
  const put = (x, y, f, times = 1) => {
    const r = weight / 2 * (pressed ? thick.soft(f) : 1);
    ctx.globalAlpha = pressed ? .15 + .85 * f : 1;
    for (let i = 0; i < times; i++) ctx.drawImage(stamp, x - r, y - r, r * 2, r * 2);
  };
  if (samples.length === 1) { put(...samples[0], 5); ctx.globalAlpha = 1; return; }
  for (let i = 1; i < samples.length; i++) {
    const [ax, ay, af = 1] = samples[i - 1], [x, y, f = 1] = samples[i], long = Math.hypot(x - ax, y - ay);
    let at = state.rest;
    for (; at <= long; at += gap) { const t = long ? at / long : 0; put(ax + (x - ax) * t, ay + (y - ay) * t, af + (f - af) * t); }
    state.rest = at - long;
  }
  ctx.globalAlpha = 1;
}

// A pencil only marks the tooth of the paper: the same small bumps every time, fixed to the line.
let tooth = null;
function grain() {
  if (tooth) return tooth;
  const size = 256, s = surface(size, size), img = s.ctx.createImageData(size, size);
  let seed = 7;
  const random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const net = (cells) => {
    const v = Array.from({ length: cells * cells }, random), step = size / cells;
    return (x, y) => {
      const fx = x / step, fy = y / step, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
      const at = (i, j) => v[(j % cells) * cells + i % cells];
      return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
    };
  };
  const fine = net(128), broad = net(64);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) img.data[(y * size + x) * 4 + 3] = 255 * clamp((fine(x, y) * .55 + broad(x, y) * .3 + random() * .15) * 2.6 - .55, .06, 1);
  s.ctx.putImageData(img, 0, 0);
  return tooth = s.canvas;
}
function toothed(ctx, [x, y]) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.translate(x, y);
  ctx.fillStyle = ctx.createPattern(grain(), 'repeat');
  ctx.fillRect(-20000, -20000, 40000, 40000);
  ctx.restore();
}

// Puts a line down in its colour, solid: how see-through it is comes after, for the line as a whole.
function putLine(ctx, brush, samples, { weight, ink }, pressed, state) {
  ctx.strokeStyle = ctx.fillStyle = ink;
  if (brush === 'soft') dab(ctx, samples, weight, ink, 0, pressed, state);
  else if (brush === 'marker') ctx.fill(markerPath(samples, weight));
  else if (pressed) ctx.fill(pressedPath(samples, weight, brush));
  else { ctx.lineWidth = weight; ctx.stroke(linePath(samples)); }
}

const known = new WeakMap(); // a mark's own points, unpacked once
export function pointsOf(o) {
  if (known.has(o)) return known.get(o);
  const flat = placed(o.path, o), force = o.force && unpackForce(o.force), out = [];
  for (let i = 0; i < flat.length; i += 2) out.push(force ? [flat[i], flat[i + 1], force[i / 2]] : [flat[i], flat[i + 1], 1]);
  known.set(o, out);
  return out;
}
const outlines = new WeakMap();
function lineOutline(o) {
  if (outlines.has(o)) return outlines.get(o);
  const points = pointsOf(o), close = () => curvePoints(points, stepFor(o.weight));
  const path = o.brush === 'marker' ? markerPath(close(), o.weight) : o.force ? pressedPath(close(), o.weight, o.brush) : smoothPath(points);
  outlines.set(o, path);
  return path;
}

// ---------- marks ----------
export function pathOf(o) {
  const { kind, x, y, w, h, points, weight } = o, p = new Path2D();
  if (kind === 'pen') {
    if (o.brush) return smoothPath(pointsOf(o));
    for (let i = 0; i < points.length; i += 2) p.lineTo(x + points[i] * w, y + points[i + 1] * h);
    if (points.length === 2) p.lineTo(x + .01, y);
  } else if (kind === 'fill') {
    for (const ring of o.rings) {
      const flat = placed(ring, o);
      p.moveTo(flat[0], flat[1]);
      for (let i = 2; i < flat.length; i += 2) p.lineTo(flat[i], flat[i + 1]);
      p.closePath();
    }
  } else if (isSegment(kind)) {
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
  } else p.rect(x, y, w, h); // (a person or a picture too: its box is what is picked)
  return p;
}

// A person is a flat mannequin: limbs kept as fractions of the mark's box, the farthest first, so a nearer limb
// covers the one behind it. Outline: the paper shows through. Filled: solid, with a thin gap where limbs cross.
export function paintPerson(ctx, { x, y, w, h, ink, weight, fill, limbs }, paper = '#fff') {
  const edge = Math.max(2, weight * .55);
  ctx.lineCap = 'round';
  for (const [x1, y1, x2, y2, wide] of limbs) {
    const ax = x + x1 * w, ay = y + y1 * h, bx = x + x2 * w, by = y + y2 * h, width = Math.max(wide * h, 2);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax === bx && ay === by ? bx + .01 : bx, by);
    for (const [colour, line] of fill ? [[paper, width + edge], [ink, width]] : [[ink, width], [paper, width - 2 * edge]]) {
      if (line <= 0) continue;
      ctx.strokeStyle = colour;
      ctx.lineWidth = line;
      ctx.stroke();
    }
  }
}

const lightInk = ink => { const [r, g, b] = rgbOf(ink); return .299 * r + .587 * g + .114 * b > 165; };
function paintMark(ctx, item, env) {
  const { kind, x, y, w, h, ink, weight, label } = item, alpha = item.opacity ?? 1;
  if (kind === 'person') {
    paintPerson(ctx, item, env.paper);
    if (label) { // a name under their feet
      const size = clamp(h * .07, 20, 48);
      ctx.fillStyle = ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `bold ${size}px sans-serif`;
      ctx.fillText(label, x + w / 2, y + h + size * .75, Math.max(w, 320));
    }
    return;
  }
  if (kind === 'picture') {
    const img = env.picture?.(item.file);
    if (!img) return; // (not here yet: the page paints again when it is)
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(x + w / 2, y + h / 2);
    if (item.flip) ctx.scale(item.flip[0] ? -1 : 1, item.flip[1] ? -1 : 1);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
    return;
  }
  if (item.brush === 'pencil' || item.brush === 'soft') {
    const s = take(env, ctx), r = pixels(env, inkBounds(item));
    if (item.brush === 'soft') putLine(s.ctx, 'soft', curvePoints(pointsOf(item), stepFor(weight)), item, Boolean(item.force));
    else {
      s.ctx.strokeStyle = s.ctx.fillStyle = ink;
      s.ctx.lineWidth = weight;
      if (item.force) s.ctx.fill(lineOutline(item)); else s.ctx.stroke(lineOutline(item));
      toothed(s.ctx, pointsOf(item)[0]);
    }
    if (r) lay(ctx, s, r, alpha);
    return give(env, s, r);
  }
  const filled = isClosed(kind) && item.fill;
  if (alpha < 1) ctx.globalAlpha = alpha;
  if (kind === 'fill') {
    ctx.fillStyle = ink;
    ctx.fill(pathOf(item), 'evenodd');
  } else if (item.brush) {
    ctx.strokeStyle = ctx.fillStyle = ink;
    ctx.lineWidth = weight;
    if (item.brush === 'marker' || item.force) ctx.fill(lineOutline(item)); else ctx.stroke(lineOutline(item));
  } else if (kind !== 'text') {
    const path = pathOf(item);
    ctx.strokeStyle = ctx.fillStyle = ink;
    ctx.lineWidth = weight;
    if (filled) ctx.fill(path);
    ctx.stroke(path);
  }
  if (label) {
    const triangle = kind === 'triangle';
    const free = kind === 'text';
    const space = w * (free ? 1 : triangle ? .51 : .8);
    // (the six colours keep the words they had: only gold had dark ones)
    ctx.fillStyle = filled ? (ink === INKS.Gold || (!Object.values(INKS).includes(ink) && lightInk(ink)) ? INKS.Charcoal : '#fff') : ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 100px sans-serif';
    const size = Math.min(h * (free ? .84 : triangle ? .29 : .46), 100 * space / ctx.measureText(label).width);
    ctx.font = `bold ${size}px sans-serif`;
    ctx.fillText(label, x + w / 2, y + h * (triangle ? .73 : .52), space);
  }
  ctx.globalAlpha = 1;
}
// (a mark drawn in several goes is see-through as one thing, not go by go)
const several = o => o.kind === 'person' || (o.label && o.kind !== 'text') || (o.fill && isClosed(o.kind));
function drawMark(ctx, o, env) {
  const ink = inkBounds(o), r = pixels(env, ink);
  if (!r || (env.part && !meet(ink, env.part))) return;
  const apart = (o.opacity ?? 1) < 1 && several(o) ? take(env) : null, on = apart?.ctx || ctx;
  if (o.turn) {
    const [cx, cy] = centre(o);
    on.save();
    on.translate(cx, cy);
    on.rotate(o.turn * Math.PI / 180);
    on.translate(-cx, -cy);
  }
  paintMark(on, apart ? { ...o, opacity: 1 } : o, env);
  if (o.turn) on.restore();
  if (apart) { lay(ctx, apart, r, o.opacity); give(env, apart, r); }
}

// ---------- the eraser ----------
export const rubPoints = rub => { const flat = placed(rub.path, rub), out = []; for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1], 1]); return out; };
function wipe(ctx, samples, { size, soft }, state, smooth) {
  ctx.globalCompositeOperation = 'destination-out';
  if (soft) dab(ctx, samples, size, '#000000', 1 - soft, false, state);
  else { ctx.strokeStyle = '#000'; ctx.lineWidth = size; ctx.stroke(smooth || linePath(samples)); }
  ctx.globalCompositeOperation = 'source-over';
}
function rubOut(ctx, rub, m, env) {
  ctx.save();
  if (rub.fade !== undefined) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.globalAlpha = rub.fade;
    ctx.fillRect(0, 0, env.w, env.h);
  } else {
    ctx.transform(...m);
    const points = rubPoints(rub);
    wipe(ctx, rub.soft ? curvePoints(points, stepFor(rub.size)) : points, rub, undefined, rub.soft ? null : smoothPath(points));
  }
  ctx.restore();
}
function rubBounds(rub, m) {
  if (rub.fade !== undefined) return { x: -1e6, y: -1e6, w: 2e6, h: 2e6 };
  const r = rub.size / 2 + 2, xs = [], ys = [];
  for (const x of [rub.x - r, rub.x + rub.w + r]) for (const y of [rub.y - r, rub.y + rub.h + r]) { xs.push(m[0] * x + m[2] * y + m[4]); ys.push(m[1] * x + m[3] * y + m[5]); }
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}
// Does this stroke of the eraser really pass over a mark? (Its box alone is far too big for a slanted one.)
function reaches(rub, m, box) {
  if (rub.fade !== undefined) return true;
  if (!meet(box, rubBounds(rub, m))) return false;
  return crosses(rubPoints(rub).map(([x, y]) => through(m, x, y)), rub.size * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])), box);
}
// Marks next to each other that the same stroke of the eraser went over are painted together and rubbed once, so a
// soft edge looks the same as it did under the eraser. todo: [mark, how many of its rubs are still to do].
function drawMarks(ctx, todo, env, clean = false) {
  const key = ([p, n]) => (p && n ? String(p.rubs[n - 1]) : ''), keys = todo.map(key), last = new Map(keys.map((k, i) => [k, i]));
  for (let i = 0; i < todo.length;) {
    const [o, left] = todo[i];
    if (!o) { i++; continue; }
    if (!left) { drawMark(ctx, o, env); clean = false; i++; continue; }
    const [id, ...own] = o.rubs[left - 1], m = own.length ? own : SAME, rub = env.rubs[id];
    let end = i + 1;
    for (let j = end; j <= last.get(keys[i]); j++) {
      if (keys[j] === keys[i]) end = j + 1;
      else if (todo[j][0] && reaches(rub, m, inkBounds(todo[j][0]))) break; // (one the stroke never touched can be painted along)
    }
    const run = todo.slice(i, end).map((entry, n) => (keys[i + n] === keys[i] ? [entry[0], entry[1] - 1] : entry));
    i = end;
    if (env.part && !run.some(([p]) => p && meet(inkBounds(p), env.part))) continue; // (none of it is in the part being painted)
    if (clean) { drawMarks(ctx, run, env, true); rubOut(ctx, rub, m, env); }
    else {
      const s = take(env);
      drawMarks(s.ctx, run, env, true);
      rubOut(s.ctx, rub, m, env);
      lay(ctx, s, [0, 0, env.w, env.h]);
      give(env, s);
    }
    clean = false;
  }
}
const all = items => items.map(o => [o, o?.rubs?.length || 0]);

function clearTo(s, env, paper) {
  s.ctx.setTransform(1, 0, 0, 1, 0, 0);
  s.ctx.globalAlpha = 1;
  s.ctx.globalCompositeOperation = 'source-over';
  if (paper) { s.ctx.fillStyle = paper; s.ctx.fillRect(0, 0, env.w, env.h); } else s.ctx.clearRect(0, 0, env.w, env.h);
  s.ctx.setTransform(...env.m);
  s.ctx.lineJoin = s.ctx.lineCap = 'round';
}
function sheet(canvas, env) {
  if (canvas.width !== env.w) canvas.width = env.w;
  if (canvas.height !== env.h) canvas.height = env.h;
  return { canvas, ctx: canvas.getContext('2d') };
}
const shownLayers = page => {
  const byLayer = new Map();
  for (const o of page.items) {
    if (!poseAllowed(o)) continue;
    const id = layerOf(o);
    if (byLayer.has(id)) byLayer.get(id).push(o); else byLayer.set(id, [o]);
  }
  return layersOf(page).filter(l => !l.hidden).map(l => ({ ...l, opacity: l.opacity ?? 1, items: byLayer.get(l.id) || [] }));
};
// The whole picture in one go, at any size: small pictures, and the tests. The lowest layer goes straight onto the
// paper when it can, which is what a sketch from before layers has always done.
export function paint(canvas, page, scale = 1, picture) {
  const env = setup(page, scale, picture), main = sheet(canvas, env);
  clearTo(main, env, env.paper);
  shownLayers(page).forEach((l, i) => {
    if (!i && l.opacity === 1) return drawMarks(main.ctx, all(l.items), env);
    const s = take(env);
    drawMarks(s.ctx, all(l.items), env, true);
    lay(main.ctx, s, [0, 0, env.w, env.h], l.opacity);
    give(env, s);
  });
  return canvas;
}
// One layer on its own, for the list of layers and for the bucket (from: leaves out the marks before it).
export function paintLayer(canvas, page, id, scale, picture, { clear = false, from = 0 } = {}) {
  const env = setup(page, scale, picture), main = sheet(canvas, env);
  clearTo(main, env, clear ? null : env.paper);
  drawMarks(main.ctx, all(page.items.filter(o => layerOf(o) === id).slice(from).filter(poseAllowed)), env, clear);
  return canvas;
}

// ---------- the page's own canvas ----------
export function easel(canvas, picture) {
  const spare = [], layers = new Map();
  let env = null, look = '', stroke = null;

  function fit(page) {
    const next = setup(page, 1, picture, spare), key = [page.frame, page.view, next.paper].join();
    if (key !== look) { for (const had of layers.values()) had.items = null; look = key; }
    env = next;
    return sheet(canvas, env);
  }
  const sized = s => { if (s.canvas.width !== env.w || s.canvas.height !== env.h) { s.canvas.width = env.w; s.canvas.height = env.h; } return s; };
  const place = () => sized(spare.pop() || surface(env.w, env.h));
  // A layer's own canvas. Only what is new is painted, when that is all that changed. passing: the marks are still
  // under your hand: what lies before and after them is kept apart, so only they are painted again.
  function painted(id, items, onPaper, passing) {
    const key = onPaper ? id : `${id} clear`, base = onPaper ? env.paper : null;
    let had = layers.get(key);
    if (!had) layers.set(key, had = { items: null, s: place(), passing: null });
    const start = s => clearTo(s, env, base), was = had.items;
    let same = 0;
    if (was) while (same < was.length && same < items.length && was[same] === items[same]) same++;
    if (was && same === was.length && same === items.length) return had.s;
    if (was && passing) {
      let end = 0;
      if (was.length === items.length) while (end < items.length - same && was.at(-1 - end) === items.at(-1 - end)) end++;
      else if (same < was.length) same = 0; // (not something that happens on the way)
      const p = had.passing ||= { from: Infinity, to: -Infinity, before: place(), after: place(), s: place() }, to = items.length - end;
      if (p.from > same || p.to < to || p.was !== was) {
        Object.assign(p, { from: p.was === was ? Math.min(p.from, same) : same, to: p.was === was ? Math.max(p.to, to) : to, was });
        start(p.before);
        drawMarks(p.before.ctx, all(items.slice(0, p.from)), env, !base);
        clearTo(p.after, env);
        drawMarks(p.after.ctx, all(items.slice(p.to)), env, true);
      }
      clearTo(p.s, env);
      lay(p.s.ctx, p.before, [0, 0, env.w, env.h]);
      drawMarks(p.s.ctx, all(items.slice(p.from, p.to)), env);
      lay(p.s.ctx, p.after, [0, 0, env.w, env.h]);
      return p.s;
    }
    if (had.passing) { spare.push(had.passing.before, had.passing.after, had.passing.s); for (const s of spare) clearTo(s, env); had.passing = null; }
    if (was && same === was.length && items.slice(same).every(o => o && !o.rubs)) drawMarks(had.s.ctx, all(items.slice(same)), env);
    else if (!was || !patched(had.s, was, items, base)) { start(sized(had.s)); drawMarks(had.s.ctx, all(items), env, !base); }
    had.items = items;
    return had.s;
  }
  // Paints only the part of a layer where marks came, went or changed. False when it is quicker to paint it all, or
  // when marks changed places.
  function patched(s, was, items, base) {
    const old = new Set(was), now = new Set(items), stayed = was.filter(o => o && now.has(o)), order = items.filter(o => o && old.has(o));
    if (stayed.length !== order.length || stayed.some((o, i) => o !== order[i])) return false;
    const parts = [...was.filter(o => o && !now.has(o)), ...items.filter(o => o && !old.has(o))].map(o => pixels(env, inkBounds(o))).filter(Boolean);
    if (!parts.length) return true;
    const x = Math.min(...parts.map(p => p[0])), y = Math.min(...parts.map(p => p[1])), w = Math.max(...parts.map(p => p[0] + p[2])) - x, h = Math.max(...parts.map(p => p[1] + p[3])) - y;
    if (w * h > env.w * env.h * .6) return false;
    const { ctx } = s, [by, , , , left, top] = env.m, part = { x: (x - left) / by, y: (y - top) / by, w: w / by, h: h / by };
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    clearTo(s, env, base);
    drawMarks(ctx, all(items), { ...env, part }, !base);
    ctx.restore();
    ctx.setTransform(...env.m);
    return true;
  }
  // hide: marks left out for now (the eraser took them, but it is still down).
  function show(page, { passing = false, hide = null } = {}) {
    stroke = null;
    const main = fit(page), kept = shownLayers(page), whole = [0, 0, env.w, env.h];
    if (kept[0]?.opacity !== 1) clearTo(main, env, env.paper);
    kept.forEach((l, i) => {
      const items = hide ? l.items.map(o => (hide.has(o) ? null : o)) : l.items, direct = !i && l.opacity === 1;
      if (direct) clearTo(main, env);
      lay(main.ctx, painted(l.id, items, direct, passing), whole, l.opacity);
    });
    const ids = new Set(layersOf(page).flatMap(l => [l.id, `${l.id} clear`]));
    for (const [id, had] of layers) if (!ids.has(id)) { for (const s of [had.s, had.passing?.before, had.passing?.after, had.passing?.s]) if (s) { clearTo(s, env); spare.push(s); } layers.delete(id); }
  }

  // A line being drawn, or the eraser at work. The picture is kept in three: what is under the line, the line
  // itself, and the layers over it. Each move paints only the new bit and puts that part of the picture back together.
  function begin(page, id, mark) {
    fit(page);
    const kept = shownLayers(page), at = kept.findIndex(l => l.id === id), own = kept[at], whole = [0, 0, env.w, env.h];
    const erases = Boolean(mark.soft !== undefined && !mark.brush), apart = erases || own.opacity < 1;
    const piles = { under: place(), over: at < kept.length - 1 ? place() : null, own: apart ? place() : null, line: erases ? null : place() };
    clearTo(piles.under, env, env.paper);
    kept.slice(0, apart ? at : at + 1).forEach((l, i) => lay(piles.under.ctx, painted(l.id, l.items, !i && l.opacity === 1), whole, l.opacity));
    if (piles.over) { clearTo(piles.over, env); for (const l of kept.slice(at + 1)) lay(piles.over.ctx, painted(l.id, l.items, false), whole, l.opacity); }
    if (piles.own) { clearTo(piles.own, env); lay(piles.own.ctx, painted(own.id, own.items, false), whole); }
    if (piles.line) clearTo(piles.line, env);
    stroke = { ...piles, mark, erases, opacity: own.opacity, id: own.id, items: own.items, drawn: 0, state: { rest: 0 }, last: null };
  }
  function together(r) {
    const { under, over, own, line, mark, opacity, erases, tail, first } = stroke, main = canvas.getContext('2d');
    lay(main, under, r);
    if (erases) lay(main, own, r, opacity);
    else {
      const s = take(env);
      lay(s.ctx, line, r);
      if (tail) putLine(s.ctx, mark.brush, tail, mark, mark.pressed, { ...stroke.state });
      if (mark.brush === 'pencil') toothed(s.ctx, first);
      if (own) {
        const t = take(env);
        lay(t.ctx, own, r);
        lay(t.ctx, s, r, mark.opacity ?? 1);
        lay(main, t, r, opacity);
        give(env, t);
      } else lay(main, s, r, mark.opacity ?? 1);
      give(env, s);
    }
    if (over) lay(main, over, r);
  }
  const reach = (samples, size) => {
    const xs = samples.map(p => p[0]), ys = samples.map(p => p[1]), x = Math.min(...xs) - size / 2 - 2, y = Math.min(...ys) - size / 2 - 2;
    return { x, y, w: Math.max(...xs) + size / 2 + 2 - x, h: Math.max(...ys) + size / 2 + 2 - y };
  };
  const join = (a, b) => { if (!a) return b; if (!b) return a; const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
  // points: the whole line so far. again: it is another line now (a straight one, pulled round).
  function extend(points, again = false) {
    if (!stroke) return;
    const { mark, erases } = stroke, size = mark.weight ?? mark.size;
    let dirty = stroke.last;
    if (again) {
      if (erases) { clearTo(stroke.own, env); lay(stroke.own.ctx, painted(stroke.id, stroke.items, false), [0, 0, env.w, env.h]); } else clearTo(stroke.line, env);
      dirty = join(dirty, stroke.all);
      Object.assign(stroke, { drawn: 0, state: { rest: 0 }, all: null });
    }
    stroke.first ??= points[0];
    if (points.length > Math.max(1, stroke.drawn)) {
      const samples = trail(points, stroke.drawn, stepFor(size));
      if (erases) wipe(stroke.own.ctx, samples, mark, stroke.state); else putLine(stroke.line.ctx, mark.brush, samples, mark, mark.pressed, stroke.state);
      dirty = join(dirty, reach(samples, size));
      stroke.drawn = points.length;
    }
    // From the last curve to the hand itself: not final yet, so it is only laid over.
    const end = points.at(-1), before = points.at(-2);
    stroke.tail = before ? [before.map((n, i) => (n + end[i]) / 2), end] : [end];
    if (erases) { // (rubbed for good: a soft edge would be rubbed again and again there, so it waits for the curve)
      if (!mark.soft || !before) { wipe(stroke.own.ctx, stroke.tail, mark); dirty = join(dirty, reach(stroke.tail, size)); }
      stroke.tail = null;
    } else dirty = join(dirty, stroke.last = reach(stroke.tail, size));
    stroke.all = join(stroke.all, dirty);
    const r = dirty && pixels(env, dirty);
    if (r) together(r);
  }
  function finish() {
    if (!stroke) return;
    for (const s of [stroke.under, stroke.over, stroke.own, stroke.line]) if (s) { clearTo(s, env); spare.push(s); }
    stroke = null;
  }
  // A picture has arrived, or a font: nothing kept is right any more.
  const forget = () => { look = ''; };
  return { show, begin, extend, finish, forget };
}

// ---------- what is under the pointer ----------
let ruler = null;
// slack: how near counts, on the paper. inked: only what shows (the eraser), not the inside of an outline.
export function touches(o, x, y, slack, inked = false) {
  [x, y] = unturned(o, x, y);
  const box = { x: x - slack, y: y - slack, w: slack * 2, h: slack * 2 };
  if (!meet(inkBounds({ ...o, turn: 0 }), box)) return false;
  ruler ||= surface(1, 1).ctx;
  ruler.lineCap = ruler.lineJoin = 'round';
  const path = o.brush === 'marker' ? lineOutline(o) : pathOf(o);
  ruler.lineWidth = o.brush === 'marker' ? slack * 2 : (['picture', 'text', 'person', 'fill'].includes(o.kind) ? 0 : o.weight) + slack * 2;
  if (o.kind === 'fill' && ruler.isPointInPath(path, x, y, 'evenodd')) return true;
  if (o.brush === 'marker' && ruler.isPointInPath(path, x, y)) return true;
  if (['text', 'picture', 'person'].includes(o.kind) || (isClosed(o.kind) && (o.fill || !inked))) if (ruler.isPointInPath(path, x, y)) return true;
  if (ruler.isPointInStroke(path, x, y)) return true;
  // A person is also picked by a limb that reaches out of their box (a close-up from Pose, moved).
  return o.kind === 'person' && o.limbs.some(([x1, y1, x2, y2, wide]) => {
    const limb = new Path2D();
    limb.moveTo(o.x + x1 * o.w, o.y + y1 * o.h);
    limb.lineTo(o.x + x2 * o.w + .01, o.y + y2 * o.h);
    ruler.lineWidth = Math.max(wide * o.h, 2) + slack * 1.3;
    return ruler.isPointInStroke(limb, x, y);
  });
}
// Is there anything left to see of a mark that was rubbed?
export function vanished(page, o, picture) {
  const b = inkBounds(o), side = Math.max(b.w, b.h), size = 200, s = surface(size, size);
  const env = { w: size, h: size, by: size / side, m: [size / side, 0, 0, size / side, -b.x * size / side, -b.y * size / side], paper: '#ffffff', rubs: page.rubs || {}, picture, spare: [], seen: { x: b.x, y: b.y, w: side, h: side } };
  clearTo(s, env);
  drawMarks(s.ctx, all([o]), env, true);
  const { data } = s.ctx.getImageData(0, 0, size, size);
  for (let i = 3; i < data.length; i += 4) if (data[i] > 8) return false;
  return true;
}
export { rubBounds, BRUSHES, FIRST };
