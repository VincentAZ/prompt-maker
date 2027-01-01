// What a sketch is made of, and the sums on it: marks, layers, moving and turning, smoothing a line. No page code
// here, so the same file runs in the tests.
//
// A mark is drawing instructions, never pixels: a kind, a box on the paper (x, y, w, h in paper pixels) and what is
// in the box. So a drawing stays small, sharp at any zoom, and can be changed later.
//   pen      points: [x, y, …] as fractions of the box (sketches from before the brushes), or
//            brush + path (packed, see below) + force (how hard the pen pressed, packed)
//   fill     rings: closed outlines, packed. What the bucket poured, kept as its outline.
//   picture  file: the picture's name in the data folder. The bytes are never in the sketchbook.
//   person   limbs, from the Pose tab
//   any      turn (degrees, round the middle of the box), opacity, group, layer, rubs
//
// The eraser. A stroke of the eraser is kept once, in page.rubs, and each mark it went over names it in its own
// `rubs`, oldest first: [id] or [id, a, b, c, d, e, f] once the mark has moved since (the 2D matrix that took it
// there). So a rubbed mark can be moved, turned and copied and stays rubbed, and what is drawn later is not touched.
import { poseAllowed } from './pose-collections.js';

export const FRAMES = { square: [1024, 1024], portrait: [768, 1024], landscape: [1024, 768], tall: [768, 1344], wide: [1344, 768], portrait2: [832, 1248], landscape2: [1248, 832] };
export const INKS = { Charcoal: '#202731', Blue: '#245aca', Green: '#14734e', Red: '#bf3241', Purple: '#8544ac', Gold: '#f3b63e' };
export const BRUSHES = ['pen', 'pencil', 'marker', 'soft'];
export const SHAPES = ['rectangle', 'ellipse', 'triangle', 'line', 'arrow'];
export const MOST = { marks: 5000, layers: 30, size: 200, box: 4096, person: 2048, book: 16 * 1024 * 1024 };
export const WHOLE = [1, 0, 0]; // a sketch's view: [zoom, x, y], the paper's spot in the picture's top left corner. What is in view is the picture.
export const FIRST = '1'; // the layer a mark is on when it doesn't say

export const isSegment = kind => kind === 'line' || kind === 'arrow';
export const isClosed = kind => SHAPES.includes(kind) && !isSegment(kind);
export const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
export const tidy = n => Math.round(n * 1000) / 1000 + 0; // (+ 0: never -0)
const rad = d => d * Math.PI / 180;

// ---------- packing ----------
// A line's points as fractions of its box, 0 to 65535 each, in base64: a third of the size of a list of numbers.
const toText = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
const toBytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
export function pack(fractions) {
  const bytes = new Uint8Array(fractions.length * 2);
  for (let i = 0; i < fractions.length; i++) {
    const n = Math.round(clamp(fractions[i], 0, 1) * 65535);
    bytes[i * 2] = n & 255;
    bytes[i * 2 + 1] = n >> 8;
  }
  return toText(bytes);
}
export function unpack(text) {
  const bytes = toBytes(text), out = new Float64Array(bytes.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = (bytes[i * 2] | bytes[i * 2 + 1] << 8) / 65535;
  return out;
}
export const packForce = force => toText(Uint8Array.from(force, n => Math.round(clamp(n, 0, 1) * 255)));
export const unpackForce = text => Float64Array.from(toBytes(text), n => n / 255);

// The box around points [x, y, x, y, …] on the paper, and the points as fractions of it.
export function boxed(rings) {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const flat of rings) for (let i = 0; i < flat.length; i += 2) {
    x = Math.min(x, flat[i]); right = Math.max(right, flat[i]);
    y = Math.min(y, flat[i + 1]); bottom = Math.max(bottom, flat[i + 1]);
  }
  const w = Math.max(1, right - x), h = Math.max(1, bottom - y);
  return { x: tidy(x), y: tidy(y), w: tidy(w), h: tidy(h), packed: rings.map(flat => pack(Array.from(flat, (n, i) => (i % 2 ? (n - y) / h : (n - x) / w)))) };
}
// A mark's packed points, back on the paper (before its turn).
export function placed(text, { x, y, w, h }) {
  const out = unpack(text);
  for (let i = 0; i < out.length; i += 2) { out[i] = x + out[i] * w; out[i + 1] = y + out[i + 1] * h; }
  return out;
}

// ---------- layers ----------
// A sketch from before layers has none: everything is on one.
export const layersOf = page => page.layers || [{ id: FIRST, name: 'Layer 1' }];
export const layerOf = item => item.layer || FIRST;
export const onLayer = (item, id) => { const { layer: _, ...rest } = item; return id === FIRST ? rest : { ...rest, layer: id }; };
// Which marks can be touched: those on layers that are shown and not locked.
export function reachable(page) {
  const free = new Set(layersOf(page).filter(l => !l.hidden && !l.locked).map(l => l.id));
  return item => free.has(layerOf(item)) && poseAllowed(item);
}
// The marks in the order they are drawn: layer by layer, the lowest first. Gives their places in page.items.
export function drawingOrder(page) {
  const rank = new Map(layersOf(page).map((l, i) => [l.id, i]));
  return page.items.map((item, i) => [rank.get(layerOf(item)) ?? 0, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, i]) => i);
}
export function freshId(taken) {
  let n = 1;
  while (taken.has(n.toString(36))) n++;
  return n.toString(36);
}
const layerIds = page => new Set([FIRST, ...layersOf(page).map(l => l.id), ...page.items.map(layerOf)]);
export function newLayer(page, name) {
  const layers = layersOf(page), names = new Set(layers.map(l => l.name));
  if (!name || names.has(name)) {
    const stem = name || 'Layer';
    let n = name ? 2 : layers.length + 1;
    while (names.has(`${stem} ${n}`)) n++;
    name = `${stem} ${n}`;
  }
  return { id: freshId(layerIds(page)), name };
}
// The sketch with these layers. Marks of a layer that is gone go with it, and so do eraser strokes nothing names.
export function withLayers(page, layers) {
  const kept = new Set(layers.map(l => l.id));
  const items = page.items.every(o => kept.has(layerOf(o))) ? page.items : page.items.filter(o => kept.has(layerOf(o)));
  const plain = layers.length === 1 && layers[0].id === FIRST && layers[0].name === 'Layer 1' && !layers[0].hidden && !layers[0].locked && (layers[0].opacity ?? 1) === 1;
  const { layers: _, ...rest } = page;
  return cleaned(plain ? { ...rest, items } : { ...rest, items, layers });
}
export function cleaned(page) {
  if (!page.rubs) return page;
  const named = new Set(page.items.flatMap(o => (o.rubs || []).map(r => r[0])));
  const { rubs, ...rest } = page, kept = Object.entries(rubs).filter(([id]) => named.has(id));
  if (kept.length === Object.keys(rubs).length) return page;
  return kept.length ? { ...rest, rubs: Object.fromEntries(kept) } : rest;
}
export const withRub = (page, rub) => {
  const id = freshId(new Set(Object.keys(page.rubs || {})));
  return [{ ...page, rubs: { ...page.rubs, [id]: rub } }, id];
};
export function copyLayer(page, id) {
  const layers = layersOf(page), at = layers.findIndex(l => l.id === id), made = { ...layers[at], ...newLayer(page, `${layers[at].name} copy`.slice(0, 60)) };
  const groups = new Map(), taken = new Set(page.items.map(o => o.group).filter(Boolean));
  const items = page.items.filter(o => layerOf(o) === id).map(o => regroup(onLayer(o, made.id), groups, taken));
  return [withLayers({ ...page, items: [...page.items, ...items] }, layers.toSpliced(at + 1, 0, made)), made.id];
}
// A copy's marks are grouped with each other, not with what they were copied from.
export function regroup(item, groups, taken) {
  if (!item.group) return item;
  if (!groups.has(item.group)) { const id = freshId(taken); taken.add(id); groups.set(item.group, id); }
  return { ...item, group: groups.get(item.group) };
}
// Two layers become one and look the same: a layer that was see-through hands that to its marks, as one stroke of
// an eraser that thins everything evenly (page.rubs: { fade }), so where they overlap nothing changes either. The
// marks of a layer at 0% go: nothing could ever show them again.
export function mergeDown(page, id) {
  const layers = layersOf(page), at = layers.findIndex(l => l.id === id);
  if (at < 1) return page;
  const upper = layers[at], lower = layers[at - 1];
  let next = page;
  const taken = [];
  for (const layer of [lower, upper]) {
    let mine = layer.opacity === 0 ? [] : page.items.filter(o => layerOf(o) === layer.id);
    if ((layer.opacity ?? 1) < 1 && mine.length) {
      let fade;
      [next, fade] = withRub(next, { fade: layer.opacity });
      mine = mine.map(o => ({ ...o, rubs: [...(o.rubs || []), [fade]] }));
    }
    taken.push(...mine.map(o => onLayer(o, lower.id)));
  }
  const others = page.items.filter(o => layerOf(o) !== upper.id && layerOf(o) !== lower.id);
  const { opacity: _, ...solid } = lower;
  return withLayers({ ...next, items: [...others, ...taken] }, layers.filter(l => l !== upper).map(l => (l === lower ? solid : l)));
}

// ---------- where a mark is ----------
export const centre = o => [o.x + o.w / 2, o.y + o.h / 2];
const rotate = (x, y, turn) => { const a = rad(turn), c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };
// A spot on the paper, as if the mark had not been turned.
export function unturned(o, x, y) {
  if (!o.turn) return [x, y];
  const [cx, cy] = centre(o), [dx, dy] = rotate(x - cx, y - cy, -o.turn);
  return [cx + dx, cy + dy];
}
export function corners(o) {
  const [cx, cy] = centre(o);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => { const [dx, dy] = rotate(sx * o.w / 2, sy * o.h / 2, o.turn || 0); return [cx + dx, cy + dy]; });
}
const around = spots => {
  const xs = spots.map(s => s[0]), ys = spots.map(s => s[1]), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};
export const boundsOf = items => around(items.flatMap(corners));
// Everything a mark can put ink on: its box, half its line, a label under a person's feet, a limb out of the box.
export function inkBounds(o) {
  let spread = (o.weight || 0) / 2 + 2, box = o;
  if (o.kind === 'arrow') spread += 24 + o.weight * 2;
  if (o.kind === 'text' || o.kind === 'picture') spread = 2;
  if (o.kind === 'text') spread += o.h * .2;
  if (o.kind === 'person') {
    let left = 0, top = 0, right = 1, bottom = 1;
    for (const [x1, y1, x2, y2, wide] of o.limbs) {
      const r = wide * o.h / 2;
      left = Math.min(left, x1 - r / o.w, x2 - r / o.w); right = Math.max(right, x1 + r / o.w, x2 + r / o.w);
      top = Math.min(top, y1 - r / o.h, y2 - r / o.h); bottom = Math.max(bottom, y1 + r / o.h, y2 + r / o.h);
    }
    const name = o.label ? clamp(o.h * .07, 20, 48) * 1.6 : 0, wide = o.label ? Math.max(0, 320 - o.w) / 2 / o.w : 0;
    left = Math.min(left, -wide); right = Math.max(right, 1 + wide);
    // (kept round the same middle, so the turn is still round it)
    const reachX = Math.max(.5 - left, right - .5) * o.w, reachY = Math.max((.5 - top) * o.h, (bottom - .5) * o.h, o.h / 2 + name), [cx, cy] = centre(o);
    box = { x: cx - reachX, y: cy - reachY, w: reachX * 2, h: reachY * 2, turn: o.turn };
  }
  const { x, y, w, h } = around(corners(box));
  return { x: x - spread, y: y - spread, w: w + spread * 2, h: h + spread * 2 };
}
export const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ---------- 2D matrices [a, b, c, d, e, f], as the canvas has them ----------
export const SAME = [1, 0, 0, 1, 0, 0];
export const times = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const slid = (x, y) => [1, 0, 0, 1, x, y];
const spun = turn => { const a = rad(turn), c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, 0, 0]; };
export const about = (cx, cy, m) => times(slid(cx, cy), times(m, slid(-cx, -cy)));
export const through = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// How the paper under a mark moved when the mark went from one box to the other.
export function between(o, n) {
  if (isSegment(o.kind)) {
    const from = Math.hypot(o.w, o.h) || 1, k = Math.hypot(n.w, n.h) / from, spin = (Math.atan2(n.h, n.w) - Math.atan2(o.h, o.w)) * 180 / Math.PI;
    return times(slid(n.x, n.y), times(spun(spin), times([k, 0, 0, k, 0, 0], slid(-o.x, -o.y))));
  }
  const [ox, oy] = centre(o), [nx, ny] = centre(n);
  return times(slid(nx, ny), times(spun(n.turn || 0), times([n.w / o.w, 0, 0, n.h / o.h, 0, 0], times(spun(-(o.turn || 0)), slid(-ox, -oy)))));
}
// The mark with these changes. What was rubbed out of it goes along.
export function changed(o, to, how) {
  const next = { ...o, ...to };
  if ('turn' in to && !to.turn) delete next.turn;
  if (!o.rubs) return next;
  const m = how || between(o, next);
  if (m.every((n, i) => Math.abs(n - SAME[i]) < 1e-9)) return next;
  const round = n => Math.round(n * 1e6) / 1e6 + 0;
  next.rubs = o.rubs.map(([id, ...was]) => [id, ...times(m, was.length ? was : SAME).map(round)]);
  return next;
}
export const wrapped = turn => { const t = ((turn + 180) % 360 + 360) % 360 - 180; return Math.round(t * 100) / 100 + 0; };

export const moved = (o, dx, dy) => changed(o, { x: tidy(o.x + dx), y: tidy(o.y + dy) }, slid(dx, dy));
export function turnedBy(o, turn, cx, cy) {
  const m = about(cx, cy, spun(turn));
  if (isSegment(o.kind)) {
    const [x, y] = through(m, o.x, o.y), [x2, y2] = through(m, o.x + o.w, o.y + o.h);
    return changed(o, { x: tidy(x), y: tidy(y), w: tidy(x2 - x), h: tidy(y2 - y) }, m);
  }
  const [mx, my] = through(m, ...centre(o));
  return changed(o, { x: tidy(mx - o.w / 2), y: tidy(my - o.h / 2), turn: wrapped((o.turn || 0) + turn) }, m);
}
// Bigger or smaller round a spot, the same both ways. Several marks at once are one drawing: their lines scale too.
export function sizedBy(o, k, cx, cy, lines = true) {
  const m = about(cx, cy, [k, 0, 0, k, 0, 0]), [x, y] = isSegment(o.kind) ? through(m, o.x, o.y) : through(m, ...centre(o)), w = o.w * k, h = o.h * k;
  return changed(o, { ...(isSegment(o.kind) ? { x: tidy(x), y: tidy(y) } : { x: tidy(x - w / 2), y: tidy(y - h / 2) }), w: tidy(w), h: tidy(h), ...(lines ? { weight: clamp(tidy(o.weight * k), .5, MOST.size) } : {}) }, m);
}
const mirroredText = (text, across) => { const f = unpack(text); for (let i = across ? 0 : 1; i < f.length; i += 2) f[i] = 1 - f[i]; return pack(f); };
// Mirrored: across (left becomes right) or upside down, with the mirror at this x or y. Words stay readable.
export function flipped(o, across, at) {
  const m = across ? [-1, 0, 0, 1, 2 * at, 0] : [1, 0, 0, -1, 0, 2 * at];
  if (isSegment(o.kind)) return changed(o, across ? { x: tidy(2 * at - o.x), w: -o.w + 0 } : { y: tidy(2 * at - o.y), h: -o.h + 0 }, m);
  const to = across ? { x: tidy(2 * at - o.x - o.w) } : { y: tidy(2 * at - o.y - o.h) };
  to.turn = wrapped(-(o.turn || 0) + (o.kind === 'triangle' && !across ? 180 : 0));
  if (o.points) to.points = o.points.map((n, i) => (i % 2 === (across ? 0 : 1) ? Math.round((1 - n) * 10000) / 10000 : n));
  if (o.path) to.path = mirroredText(o.path, across);
  if (o.rings) to.rings = o.rings.map(r => mirroredText(r, across));
  if (o.limbs) to.limbs = o.limbs.map(([x1, y1, x2, y2, wide]) => (across ? [tidy(1 - x1), y1, tidy(1 - x2), y2, wide] : [x1, tidy(1 - y1), x2, tidy(1 - y2), wide]));
  if (o.kind === 'picture') { const [h, v] = o.flip || [false, false]; to.flip = across ? [!h, v] : [h, !v]; }
  const next = changed(o, to, m);
  if (next.flip && !next.flip[0] && !next.flip[1]) delete next.flip;
  return next;
}
// One mark pulled by a corner ([-1 or 1, -1 or 1]): the corner across from it stays where it is.
export function stretched(o, [sx, sy], dx, dy, { even = false, least = 16 } = {}) {
  const [lx, ly] = rotate(dx, dy, -(o.turn || 0)), most = o.kind === 'person' ? MOST.person : MOST.box;
  let w = o.w + sx * lx, h = o.h + sy * ly;
  if (even) {
    const fx = w / o.w, fy = h / o.h, small = Math.min(1, (o.kind === 'person' ? 48 / o.h : least / Math.min(o.w, o.h)));
    const k = clamp(Math.abs(fx - 1) > Math.abs(fy - 1) ? fx : fy, small, Math.max(1, most / Math.max(o.w, o.h)));
    w = o.w * k; h = o.h * k;
  } else {
    w = lx ? clamp(w, Math.min(least, o.w), most) : o.w;
    h = ly ? clamp(h, Math.min(least, o.h), most) : o.h;
  }
  const [cx, cy] = centre(o), [ax, ay] = rotate(sx * (w - o.w) / 2, sy * (h - o.h) / 2, o.turn || 0);
  return changed(o, { x: tidy(cx + ax - w / 2), y: tidy(cy + ay - h / 2), w: tidy(w), h: tidy(h) });
}

// ---------- order, groups, lining up ----------
// Everything grouped with these marks too (their places in the list, in order). Never a mark on a layer that is
// locked or hidden, also when its group reaches over to one that isn't: what is picked is what gets changed.
export function withGroups(page, picks) {
  const { items } = page, can = reachable(page), groups = new Set(picks.map(i => items[i]?.group).filter(Boolean));
  const all = new Set(picks);
  if (groups.size) items.forEach((o, i) => { if (groups.has(o.group)) all.add(i); });
  return [...all].filter(i => items[i] && can(items[i])).sort((a, b) => a - b);
}
// The sketch without its marks, except those on layers that are locked or hidden: they stay, and so do the layers.
export function cleared(page) {
  const can = reachable(page), items = page.items.filter(o => !can(o));
  if (items.length) return cleaned({ ...page, items });
  const { layers: _, rubs: __, ...rest } = page;
  return { ...rest, items };
}
// Marks drawn over the others of their layer or behind them: 'front', 'back', or one step 'forward' or 'backward'.
export function reordered(items, picks, to) {
  const order = items.map((_, i) => i), chosen = new Set(picks);
  let next;
  if (to === 'front') next = [...order.filter(i => !chosen.has(i)), ...picks];
  else if (to === 'back') next = [...picks, ...order.filter(i => !chosen.has(i))];
  else {
    // One step: past the nearest mark of the same layer that isn't picked itself.
    const up = to === 'forward';
    next = up ? [...order].reverse() : [...order];
    for (let at = 0; at < next.length; at++) {
      if (!chosen.has(next[at])) continue;
      let before = at - 1;
      while (before >= 0 && !chosen.has(next[before]) && layerOf(items[next[before]]) !== layerOf(items[next[at]])) before--;
      if (before < 0 || chosen.has(next[before])) continue;
      next.splice(before, 0, next.splice(at, 1)[0]);
    }
    if (up) next.reverse();
  }
  return [next.map(i => items[i]), next.map((i, at) => (chosen.has(i) ? at : -1)).filter(at => at >= 0)];
}
// The picks as the things a person sees: a group is one thing.
export function units(items, picks) {
  const out = new Map();
  for (const i of picks) { const key = items[i].group || `:${i}`; out.set(key, [...(out.get(key) || []), i]); }
  return [...out.values()];
}
// How far each pick moves to line up. side: left, centre, right, top, middle, bottom. One thing lines up with the paper.
export function aligned(items, picks, side, paper) {
  const things = units(items, picks).map(all => ({ all, box: boundsOf(all.map(i => items[i])) }));
  const whole = things.length > 1 ? boundsOf(picks.map(i => items[i])) : paper, moves = new Map();
  for (const { all, box } of things) {
    const dx = side === 'left' ? whole.x - box.x : side === 'centre' ? whole.x + whole.w / 2 - box.x - box.w / 2 : side === 'right' ? whole.x + whole.w - box.x - box.w : 0;
    const dy = side === 'top' ? whole.y - box.y : side === 'middle' ? whole.y + whole.h / 2 - box.y - box.h / 2 : side === 'bottom' ? whole.y + whole.h - box.y - box.h : 0;
    for (const i of all) moves.set(i, [dx, dy]);
  }
  return moves;
}
// The same room between them: the first and the last stay where they are.
export function spread(items, picks, across) {
  const [at, size] = across ? ['x', 'w'] : ['y', 'h'], moves = new Map();
  const things = units(items, picks).map(all => ({ all, box: boundsOf(all.map(i => items[i])) })).sort((a, b) => a.box[at] + a.box[size] / 2 - b.box[at] - b.box[size] / 2);
  if (things.length < 3) return moves;
  const first = things[0].box, last = things.at(-1).box;
  const gap = (last[at] + last[size] - first[at] - things.reduce((sum, t) => sum + t.box[size], 0)) / (things.length - 1);
  let next = first[at];
  for (const { all, box } of things) {
    for (const i of all) moves.set(i, across ? [next - box[at], 0] : [0, next - box[at]]);
    next += box[size] + gap;
  }
  return moves;
}
export const shifted = (items, moves) => items.map((o, i) => { const by = moves.get(i); return by && (by[0] || by[1]) ? moved(o, ...by) : o; });

// ---------- lines ----------
// The hand's points become a line in two steps. While you draw, a curve runs through the middle between each two
// points (live and cheap). When you let go, the fewest points that keep that curve within `off` are kept, and a
// curve is drawn through those (curveThrough). Points are [x, y, force].

// The curve so far as close points, from `from` on: [x, y, force, …].
export function trail(points, from = 0, step = 2) {
  const out = [], mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  for (let i = Math.max(1, from); i < points.length; i++) {
    const p = points[i - 1], end = mid(p, points[i]), start = i === 1 ? p : mid(points[i - 2], p);
    const n = Math.max(1, Math.ceil((Math.hypot(p[0] - start[0], p[1] - start[1]) + Math.hypot(end[0] - p[0], end[1] - p[1])) / step));
    if (!out.length) out.push(start);
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t;
      out.push([0, 1, 2].map(c => u * u * start[c] + 2 * u * t * p[c] + t * t * end[c]));
    }
  }
  return out;
}
const offLine = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], long = dx * dx + dy * dy, t = long ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / long, 0, 1) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
// The places in the list of the points that matter (Ramer, Douglas and Peucker). wide: how much a change of force shows.
function keepers(points, off, wide) {
  const keep = new Uint8Array(points.length), todo = [[0, points.length - 1]];
  keep[0] = keep[points.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop();
    let worst = off, at = -1;
    for (let i = a + 1; i < b; i++) {
      const t = (i - a) / (b - a), force = wide * Math.abs((points[i][2] ?? 1) - (points[a][2] ?? 1) * (1 - t) - (points[b][2] ?? 1) * t);
      const d = Math.max(offLine(points[i], points[a], points[b]), force);
      if (d > worst) { worst = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return [...keep.keys()].filter(i => keep[i]);
}
// The curve through a list of points, as Bézier handles: [[c1x, c1y, c2x, c2y], …], one for each step (centripetal
// Catmull-Rom: it never loops or overshoots where a long step meets a short one).
export function curveThrough(points) {
  const n = points.length, out = [];
  const gap = (a, b) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-4;
  for (let i = 0; i < n - 1; i++) {
    const p1 = points[i], p2 = points[i + 1], p0 = points[i - 1], p3 = points[i + 2], d2 = gap(p1, p2);
    const handle = c => {
      let one = p1[c] + (p2[c] - p1[c]) / 3, two = p2[c] - (p2[c] - p1[c]) / 3;
      if (p0) { const d1 = gap(p0, p1); one = (d1 * d1 * p2[c] - d2 * d2 * p0[c] + (2 * d1 * d1 + 3 * d1 * d2 + d2 * d2) * p1[c]) / (3 * d1 * (d1 + d2)); }
      if (p3) { const d3 = gap(p2, p3); two = (d3 * d3 * p1[c] - d2 * d2 * p3[c] + (2 * d3 * d3 + 3 * d3 * d2 + d2 * d2) * p2[c]) / (3 * d3 * (d3 + d2)); }
      return [one, two];
    };
    const [x1, x2] = handle(0), [y1, y2] = handle(1);
    out.push([x1, y1, x2, y2]);
  }
  return out;
}
const bezier = (a, b, c, d, t) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; };
// The same curve as close points [x, y, force].
export function curvePoints(points, step = 2) {
  if (points.length < 2) return [...points];
  const out = [points[0]], curve = curveThrough(points);
  curve.forEach(([x1, y1, x2, y2], i) => {
    const a = points[i], b = points[i + 1], n = clamp(Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 1.1 / step), 1, 4000);
    for (let k = 1; k <= n; k++) { const t = k / n; out.push([bezier(a[0], x1, x2, b[0], t), bezier(a[1], y1, y2, b[1], t), (a[2] ?? 1) * (1 - t) + (b[2] ?? 1) * t]); }
  });
  return out;
}
export function fewer(points, off = .3, wide = 0) {
  if (points.length < 3) return points;
  let kept = keepers(points, off, wide);
  // A curve through few points can leave the line they came from: more points are kept where it does.
  for (let pass = 0; pass < 8; pass++) {
    const chosen = kept.map(i => points[i]), curve = curveThrough(chosen), more = [];
    for (let i = 0; i < curve.length; i++) {
      const from = kept[i], to = kept[i + 1];
      if (to - from < 2) continue;
      const [x1, y1, x2, y2] = curve[i], a = points[from], b = points[to];
      let worst = off * 1.5;
      for (const t of [.15, .3, .5, .7, .85]) {
        const spot = [bezier(a[0], x1, x2, b[0], t), bezier(a[1], y1, y2, b[1], t)];
        let near = Infinity;
        for (let k = from; k < to && near > worst; k++) near = Math.min(near, offLine(spot, points[k], points[k + 1]));
        if (near > worst) { worst = near; more.push(from + ((to - from) >> 1)); break; }
      }
    }
    if (!more.length) break;
    kept = [...new Set([...kept, ...more])].sort((a, b) => a - b);
  }
  return kept.map(i => points[i]);
}

// A pen on a string: the tip only moves when the hand pulls the string tight, so a shaky hand still draws a calm
// line. The same at any speed. steady: the string's length in paper pixels.
export function pulled(tip, hand, steady) {
  const dx = hand[0] - tip[0], dy = hand[1] - tip[1], far = Math.hypot(dx, dy);
  if (far <= steady) return null;
  const k = 1 - steady / far;
  return [tip[0] + dx * k, tip[1] + dy * k];
}
// The end of a straight line: level, upright or a half right angle when it is nearly that.
export function straightTo([x, y], [px, py], catches = 4) {
  const long = Math.hypot(px - x, py - y), at = Math.atan2(py - y, px - x) * 180 / Math.PI, near = Math.round(at / 45) * 45;
  if (Math.abs(at - near) > catches) return [px, py];
  return [x + long * Math.cos(rad(near)), y + long * Math.sin(rad(near))];
}
// Does a stroke of this width pass over the box?
export function crosses(points, wide, box) {
  const grown = { x: box.x - wide / 2, y: box.y - wide / 2, w: box.w + wide, h: box.h + wide };
  const inside = (x, y) => x >= grown.x && y >= grown.y && x <= grown.x + grown.w && y <= grown.y + grown.h;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[i + 1] || a;
    if (inside(a[0], a[1])) return true;
    // Cut the step to the box, side by side (Liang and Barsky).
    let from = 0, to = 1;
    const cut = (p, q) => { if (!p) return q >= 0; const r = q / p; if (p < 0) { if (r > to) return false; from = Math.max(from, r); } else { if (r < from) return false; to = Math.min(to, r); } return true; };
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (cut(-dx, a[0] - grown.x) && cut(dx, grown.x + grown.w - a[0]) && cut(-dy, a[1] - grown.y) && cut(dy, grown.y + grown.h - a[1])) return true;
  }
  return false;
}

// ---------- colours ----------
export const isHex = text => /^#[a-f0-9]{6}$/i.test(text);
// What people type or paste: #abc, abc, AABBCC, #aabbcc. null when it is no colour.
export function asHex(text) {
  const t = String(text).trim().replace(/^#/, '').toLowerCase();
  if (/^[a-f0-9]{3}$/.test(t)) return `#${[...t].map(c => c + c).join('')}`;
  return /^[a-f0-9]{6}$/.test(t) ? `#${t}` : null;
}
export const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const hexOf = rgb => `#${rgb.map(n => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0')).join('')}`;
// Hue 0 to 360, strength and light 0 to 1.
export function toHsv(hex) {
  const [r, g, b] = rgbOf(hex).map(n => n / 255), top = Math.max(r, g, b), d = top - Math.min(r, g, b);
  const h = !d ? 0 : top === r ? ((g - b) / d + 6) % 6 : top === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, top ? d / top : 0, top];
}
export function fromHsv([h, s, v]) {
  const f = n => { const k = (n + h / 60) % 6; return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))); };
  return hexOf([f(5), f(3), f(1)]);
}
export const darkness = hex => { const [r, g, b] = rgbOf(hex); return 1 - (.299 * r + .587 * g + .114 * b) / 255; };
