// Repairing a spot in a picture, as arithmetic on pixels. The page draws with it and the server makes the finished
// picture with it, so what you saw is what you keep. Nothing here changes a pixel that wasn't painted over.
//   A picture is { width, height, data }: four bytes a pixel. A mask is { width, height, data }: one byte a pixel,
//   0 where nothing may change. A box is { x, y, width, height } in the picture's own pixels.

const clamp = (n, low, high) => Math.max(low, Math.min(n, high));

// The box around everything painted, or null.
export function painted(mask) {
  let left = mask.width, top = mask.height, right = -1, bottom = -1;
  for (let y = 0, i = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++, i++) if (mask.data[i]) { if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; bottom = y; }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

// The piece of the picture the model gets to see for a spot, and the size it draws it at.
//   best: how many pixels the model draws well at once. snap: its sizes are multiples of this. square: models that edit
//   pictures keep everything in its place best when the piece is square.
// There is always something around the spot to go by, a tiny spot isn't blown up without end, and near an edge the
// piece moves inwards, so the spot isn't in the middle but nothing is made up.
export function pieceFor(spot, picture, { best = 1024 * 1024, snap = 16, square = false } = {}) {
  // (A large spot gets less around it: the more the model sees at once, the coarser it draws.)
  const long = Math.max(spot.width, spot.height), room = Math.max(48, clamp((Math.sqrt(best) - long) / 2, long * 0.2, long * 0.5));
  let width = Math.max(spot.width + 2 * room, 320), height = Math.max(spot.height + 2 * room, 320);
  width = Math.max(width, height / 2); height = Math.max(height, width / 2); // (no slivers)
  if (square) width = height = Math.max(spot.width, spot.height, Math.min(Math.max(width, height), picture.width, picture.height));
  width = Math.min(picture.width, Math.ceil(width)); height = Math.min(picture.height, Math.ceil(height));
  const place = (from, size, wide, all) => Math.round(clamp(from + size / 2 - wide / 2, 0, all - wide));
  const scale = Math.min(4, Math.sqrt(best / (width * height)));
  const fit = n => Math.max(snap * 4, Math.round(n * scale / snap) * snap);
  return { box: { x: place(spot.x, spot.width, width, picture.width), y: place(spot.y, spot.height, height, picture.height), width, height }, size: { width: fit(width), height: fit(height) } };
}

export function cut(picture, box) {
  const n = picture.data.length / (picture.width * picture.height), data = new Uint8ClampedArray(box.width * box.height * n);
  for (let y = 0; y < box.height; y++) { const from = ((box.y + y) * picture.width + box.x) * n; data.set(picture.data.subarray(from, from + box.width * n), y * box.width * n); }
  return { width: box.width, height: box.height, data };
}

// How far each pixel is from the nearest one that is (inside: false) or isn't (inside: true) painted. In pixels, near enough.
export function distances(mask, inside) {
  const { width: w, height: h, data } = mask, d = new Float32Array(w * h).fill(1e6), D = Math.SQRT2;
  for (let i = 0; i < d.length; i++) if (Boolean(data[i]) !== inside) d[i] = 0;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (x) d[i] = Math.min(d[i], d[i - 1] + 1);
    if (y) { d[i] = Math.min(d[i], d[i - w] + 1); if (x) d[i] = Math.min(d[i], d[i - w - 1] + D); if (x < w - 1) d[i] = Math.min(d[i], d[i - w + 1] + D); }
  }
  for (let y = h - 1, i = d.length - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--, i--) {
    if (x < w - 1) d[i] = Math.min(d[i], d[i + 1] + 1);
    if (y < h - 1) { d[i] = Math.min(d[i], d[i + w] + 1); if (x < w - 1) d[i] = Math.min(d[i], d[i + w + 1] + D); if (x) d[i] = Math.min(d[i], d[i + w - 1] + D); }
  }
  return d;
}

// What the model may redraw: the spot and a little around it, so its edge is drawn along with what is next to it.
export function grown(mask, by) {
  const d = distances(mask, false), data = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i++) data[i] = d[i] <= by ? 255 : 0;
  return { width: mask.width, height: mask.height, data };
}

// How much of the new picture shows, 0 to 1: nothing outside the paint, everything well inside it, and a soft step
// between the two that lies inside the paint. soft: how wide that step is. Where the paint is thin it is thinner (a cord
// that hangs from something large goes as well as the large thing does).
export function softened(mask, soft) {
  const { width: w, height: h } = mask, d = distances(mask, true), deep = d.slice(), D = 0.4 * Math.SQRT2, out = new Float32Array(d.length);
  const from = (i, j, less) => { if (d[i] && deep[j] - less > deep[i]) deep[i] = deep[j] - less; }; // how deep the paint is near here
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { if (x) from(i, i - 1, 0.4); if (y) { from(i, i - w, 0.4); if (x) from(i, i - w - 1, D); if (x < w - 1) from(i, i - w + 1, D); } }
  for (let y = h - 1, i = d.length - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--, i--) { if (x < w - 1) from(i, i + 1, 0.4); if (y < h - 1) { from(i, i + w, 0.4); if (x < w - 1) from(i, i + w + 1, D); if (x) from(i, i + w - 1, D); } }
  for (let i = 0; i < d.length; i++) { const t = Math.min(1, d[i] / Math.max(1, Math.min(soft, deep[i] * 0.8))); out[i] = t * t * (3 - 2 * t); }
  return out;
}

// A picture that has been through a model comes back a little lighter or warmer. Around the spot nothing was meant to
// change, so what differs there is that shift: how much, for red, green and blue. (The middle value: something new that
// sticks out of the spot isn't a shift.)
export function shift(before, after, may, near = 48) {
  const d = distances(may, false), seen = [0, 1, 2].map(() => new Uint32Array(511)), place = painted(may), least = Math.max(200, place ? (place.width + place.height) * Math.min(near, 48) / 16 : 0); // (a small corner can't speak for a large spot)
  let n = 0;
  for (let i = 0; i < d.length; i++) {
    if (d[i] < 3 || d[i] > near) continue;
    n++;
    for (let c = 0; c < 3; c++) seen[c][after.data[i * 4 + c] - before.data[i * 4 + c] + 255]++;
  }
  const middle = counts => { let k = 0; for (let sum = counts[0]; sum < n / 2; sum += counts[k]) k++; return k - 255; };
  return n < least ? [0, 0, 0] : seen.map(counts => { const by = middle(counts); return Math.abs(by) > 32 ? 0 : clamp(by, -16, 16); }); // (more than that is another picture, not a shift)
}

// How much of what lies well away from the paint came back changed, 0 to 1. A model that edits pictures now and then makes
// another picture around the spot (a white background, say): then it is a miss.
export function strayed(before, after, mask, away) {
  const d = distances(mask, false), off = shift(before, after, mask, 1e6), least = d.length / 50, beyond = far => d.reduce((n, one) => n + (one > far), 0);
  while (away > 4 && beyond(away) < least) away /= 2; // (nearly everything is painted: what is left has to tell)
  let n = 0, changed = 0;
  for (let i = 0; i < d.length; i++) if (d[i] > away) { n++; if ([0, 1, 2].some(c => Math.abs(after.data[i * 4 + c] - off[c] - before.data[i * 4 + c]) > 24)) changed++; }
  return n < least ? 0 : changed / n;
}

// A new thing may stick out of the paint (a tail, a flame), and so may what is left of an old one. This is the paint with
// what the model changed right beside it: only what hangs together with the paint, and no further than `most` pixels.
// When it changed things all around, it is the paint alone: then that isn't one thing sticking out.
export function reach(before, after, mask, { most, grow = 8, soft = 12 }) {
  const { width: w, height: h } = mask, near = distances(mask, false), off = shift(before, after, grown(mask, grow)), differs = new Float32Array(w * h);
  for (let i = 0, k = 0; i < differs.length; i++, k += 4) for (let c = 0; c < 3; c++) differs[i] = Math.max(differs[i], Math.abs(after.data[k + c] - off[c] - before.data[k + c]));
  // (Averaged over a few pixels: an edge that moved by one isn't a change. Over fewer for what differs more, such as a
  // thin dark line in the sky. A small gap doesn't end it.)
  const r = Math.max(2, Math.round(Math.max(w, h) / 200)), even = blurred(differs, w, h, r), fine = blurred(differs, w, h, 1), changed = new Uint8ClampedArray(w * h);
  const other = i => (even[i] > 20 || fine[i] > 36) && near[i] <= most;
  for (let i = 0; i < changed.length; i++) changed[i] = mask.data[i] || other(i) ? 255 : 0;
  const d = distances({ width: w, height: h, data: changed }, false), share = new Uint8Array(w * h), todo = [];
  for (let i = 0; i < share.length; i++) if (mask.data[i]) { share[i] = 1; todo.push(i); }
  const next = (i, x, y) => { if (x >= 0 && y >= 0 && x < w && y < h && !share[i] && d[i] <= r * 2) { share[i] = 1; todo.push(i); } };
  for (let n = 0; n < todo.length; n++) { const i = todo[n], x = i % w, y = (i - x) / w; next(i - 1, x - 1, y); next(i + 1, x + 1, y); next(i - w, x, y - 1); next(i + w, x, y + 1); }
  let was = 0, more = 0, rim = 0, around = 0;
  const extra = new Uint8ClampedArray(w * h), deep = distances(mask, true);
  for (let i = 0; i < extra.length; i++) {
    if (mask.data[i]) { was++; if (deep[i] <= soft && other(i)) { extra[i] = 255; rim++; } } // (what the edge of the paint cuts through)
    else { if (near[i] <= most) around++; if (share[i] && changed[i]) { extra[i] = 255; more++; } }
  }
  if (!(more + rim) || more > was || more > around / 2) return mask;
  // Its edge gets the room the soft step takes, so old and new aren't mixed where they differ.
  const wide = distances({ width: w, height: h, data: extra }, false), out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < out.length; i++) out[i] = mask.data[i] || wide[i] <= soft + r ? 255 : 0;
  return { width: w, height: h, data: out };
}
// Each value becomes the average of the square around it.
function blurred(from, w, h, r) {
  const pass = (src, n, m, step, line) => {
    const out = new Float32Array(src.length);
    for (let a = 0; a < m; a++) {
      let sum = 0, count = 0;
      for (let b = 0; b < Math.min(r, n); b++) { sum += src[a * line + b * step]; count++; }
      for (let b = 0; b < n; b++) {
        if (b + r < n) { sum += src[a * line + (b + r) * step]; count++; }
        if (b - r - 1 >= 0) { sum -= src[a * line + (b - r - 1) * step]; count--; }
        out[a * line + b * step] = sum / count;
      }
    }
    return out;
  };
  return pass(pass(from, w, h, 1, w), h, w, w, 1);
}

// A spot covered with one flat colour that is rare in the picture: that is how a model that edits pictures is shown the
// place. Gives the picture (a copy) and the colour's name.
const FLAT = [['pink', [255, 0, 200]], ['green', [0, 255, 60]], ['blue', [0, 60, 255]]];
export function covered(picture, mask) {
  const near = FLAT.map(([, c]) => { let n = 0; for (let i = 0; i < picture.data.length; i += 16) if (Math.abs(picture.data[i] - c[0]) + Math.abs(picture.data[i + 1] - c[1]) + Math.abs(picture.data[i + 2] - c[2]) < 160) n++; return n; });
  const [name, colour] = FLAT[near[0] * 64 * 4 < picture.data.length / 4 ? 0 : near.indexOf(Math.min(...near))], data = picture.data.slice(); // (pink, unless some of the picture is)
  for (let i = 0; i < mask.data.length; i++) if (mask.data[i]) data.set(colour, i * 4);
  return { picture: { ...picture, data }, name };
}

// The shift isn't the same everywhere: a little bluer here, a little darker there. This is how much it differs from `off`
// at each place, read just outside the mask and carried inwards, so the repair meets the picture in the same colour all
// around its edge: { w, h, c }, four values for each cell of eight by eight dots. null: too little to go by.
// (Each level is half as big and knows a little less; gaps are filled from the level below.)
const CELL = 8;
function drift(before, after, mask, off, near = 24) {
  const { width, height } = mask, d = distances(mask, false), b = before.data, w = Math.ceil(width / CELL), c = new Float32Array(w * Math.ceil(height / CELL) * 4), place = painted(mask);
  const rough = (i, j) => Math.max(Math.abs(b[i] - b[j]), Math.abs(b[i + 1] - b[j + 1]), Math.abs(b[i + 2] - b[j + 2])) > 20; // (an edge there: when it moved by a dot, that isn't a shift)
  let n = 0;
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    if (!d[i] || d[i] > near) continue;
    const k = i * 4, r = after.data[k] - b[k] - off[0], g = after.data[k + 1] - b[k + 1] - off[1], l = after.data[k + 2] - b[k + 2] - off[2];
    if (Math.max(Math.abs(r), Math.abs(g), Math.abs(l)) > 20 || (x + 1 < width && rough(k, k + 4)) || (y + 1 < height && rough(k, k + width * 4))) continue;
    const to = (Math.floor(y / CELL) * w + Math.floor(x / CELL)) * 4;
    c[to] += r; c[to + 1] += g; c[to + 2] += l; c[to + 3]++; n++;
  }
  if (!place || n < Math.max(200, (place.width + place.height) * near / 8)) return null;
  const even = (a, full) => { for (let i = 0; i < a.length; i += 4) if (a[i + 3]) { for (let k = 0; k < 3; k++) a[i + k] /= a[i + 3]; a[i + 3] = Math.min(1, a[i + 3] / full); } };
  even(c, 16);
  const levels = [{ w, h: c.length / 4 / w, c }];
  while (levels.at(-1).w > 1 || levels.at(-1).h > 1) {
    const up = levels.at(-1), lw = Math.ceil(up.w / 2), low = new Float32Array(lw * Math.ceil(up.h / 2) * 4);
    for (let y = 0; y < up.h; y++) for (let x = 0; x < up.w; x++) {
      const from = (y * up.w + x) * 4, to = ((y >> 1) * lw + (x >> 1)) * 4, share = up.c[from + 3];
      for (let k = 0; k < 3; k++) low[to + k] += up.c[from + k] * share;
      low[to + 3] += share;
    }
    even(low, 1);
    levels.push({ w: lw, h: low.length / 4 / lw, c: low });
  }
  for (let n = levels.length - 2; n >= 0; n--) {
    const up = levels[n], low = levels[n + 1];
    for (let y = 0, i = 0; y < up.h; y++) for (let x = 0; x < up.w; x++, i += 4) {
      const lack = 1 - up.c[i + 3];
      if (lack > 0) for (let k = 0; k < 3; k++) up.c[i + k] = up.c[i + k] * up.c[i + 3] + between(low, (x + 0.5) / 2 - 0.5, (y + 0.5) / 2 - 0.5, k) * lack;
    }
  }
  return levels[0];
}
// One of its values between four cells.
function between({ w, h, c }, x, y, k) {
  x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), ax = x - x0, ay = y - y0;
  return (c[(y0 * w + x0) * 4 + k] * (1 - ax) + c[(y0 * w + x1) * 4 + k] * ax) * (1 - ay) + (c[(y1 * w + x0) * 4 + k] * (1 - ax) + c[(y1 * w + x1) * 4 + k] * ax) * ay;
}

// A picture with see-through parts, on white: that is how a model gets to see it. (The same one when it has none.)
export function solid(picture) {
  const { data } = picture;
  let i = 3;
  while (i < data.length && data[i] === 255) i += 4;
  if (i >= data.length) return picture;
  const out = data.slice();
  for (i = 0; i < out.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a < 1) { for (let c = 0; c < 3; c++) out[i + c] = data[i + c] * a + 255 * (1 - a); out[i + 3] = 255; }
  }
  return { ...picture, data: out };
}
// The enlarged picture gets the see-through parts of the small one back (and loses the white it was seen on). In place.
export function seeThrough(large, small) {
  if (solid(small) === small) return large;
  const at = (x, y) => small.data[(y * small.width + x) * 4 + 3];
  for (let y = 0, i = 0; y < large.height; y++) {
    const fy = clamp((y + 0.5) * small.height / large.height - 0.5, 0, small.height - 1), y0 = Math.floor(fy), y1 = Math.min(small.height - 1, y0 + 1), ay = fy - y0;
    for (let x = 0; x < large.width; x++, i += 4) {
      const fx = clamp((x + 0.5) * small.width / large.width - 0.5, 0, small.width - 1), x0 = Math.floor(fx), x1 = Math.min(small.width - 1, x0 + 1), ax = fx - x0;
      const alpha = (at(x0, y0) * (1 - ax) + at(x1, y0) * ax) * (1 - ay) + (at(x0, y1) * (1 - ax) + at(x1, y1) * ax) * ay, a = alpha / 255;
      if (a > 0.02 && a < 1) for (let c = 0; c < 3; c++) large.data[i + c] = (large.data[i + c] - 255 * (1 - a)) / a;
      large.data[i + 3] = alpha;
    }
  }
  return large;
}

// The picture with the redrawn piece in it (in place). piece and mask are as big as the box. Where the picture was
// see-through and something new was drawn, that shows.
export function putIn(picture, piece, mask, box, { soft = 12, grow = 8 } = {}) {
  if (piece.width !== box.width || piece.height !== box.height || mask.width !== box.width || mask.height !== box.height) throw new Error('The repaired piece has another size than its place.');
  const spot = painted(mask);
  if (!spot) return picture;
  // (Only the spot and what its colours are compared with: a large piece takes long.)
  const room = Math.ceil(grow) + 50, left = Math.max(0, spot.x - room), top = Math.max(0, spot.y - room);
  const part = { x: left, y: top, width: Math.min(box.width, spot.x + spot.width + room) - left, height: Math.min(box.height, spot.y + spot.height + room) - top };
  const may = cut(mask, part), made = cut(piece, part), before = solid(cut(picture, { ...part, x: box.x + left, y: box.y + top }));
  const share = softened(may, soft), off = shift(before, made, grown(may, grow)), here = drift(before, made, may, off), now = [0, 0, 0];
  for (let y = 0, k = 0; y < part.height; y++) {
    for (let x = 0, i = ((box.y + top + y) * picture.width + box.x + left) * 4; x < part.width; x++, k++, i += 4) {
      let a = share[k], differs = 0;
      if (!a) continue;
      for (let c = 0; c < 3; c++) { now[c] = clamp(made.data[k * 4 + c] - off[c] - (here ? between(here, (x + 0.5) / CELL - 0.5, (y + 0.5) / CELL - 0.5, c) : 0), 0, 255); differs = Math.max(differs, Math.abs(now[c] - before.data[k * 4 + c])); }
      const alpha = picture.data[i + 3];
      if (alpha < 255) {
        a *= clamp((differs - 8) / 24, 0, 1);
        if (!a) continue;
        const all = alpha / 255 * (1 - a) + a; // (the colour hidden under a see-through dot doesn't count)
        picture.data[i + 3] = Math.round(all * 255);
        a /= all;
      }
      for (let c = 0; c < 3; c++) picture.data[i + c] = Math.round(picture.data[i + c] * (1 - a) + now[c] * a);
    }
  }
  return picture;
}

// What a size is good for, in words a client or a printer would use.
export const goodFor = ({ width, height }) => { const long = Math.max(width, height); return long >= 7600 ? 'an 8K screen' : long >= 3800 ? 'a 4K screen' : long >= 1900 ? 'a full HD screen' : 'the web'; };
// How large it prints sharply: at 300 dots an inch.
export function printsAt({ width, height }) {
  const cm = n => Math.round(n / 300 * 2.54), inch = n => Math.round(n / 300 * 2) / 2;
  return `${cm(width)} × ${cm(height)} cm (${inch(width)} × ${inch(height)} in)`;
}
