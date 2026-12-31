// The bucket. It looks at the picture's pixels to find the closed area under the pointer, then keeps that area as an
// outline (a mark like any other): sharp at any zoom, small, and its colour can still be changed. No page code here.

// The area of like colour round a pixel. data: RGBA, unlike: how far a colour may be off (0 to 255).
// { mask, count, box: [left, top, right, bottom] (right and bottom are the last pixels in it) }
export function area(data, w, h, x, y, unlike) {
  const mask = new Uint8Array(w * h), box = [x, y, x, y], at = (y * w + x) * 4, [r, g, b] = [data[at], data[at + 1], data[at + 2]];
  const fits = i => !mask[i] && Math.abs(data[i * 4] - r) <= unlike && Math.abs(data[i * 4 + 1] - g) <= unlike && Math.abs(data[i * 4 + 2] - b) <= unlike;
  const todo = [y * w + x];
  let count = 0;
  while (todo.length) {
    const i = todo.pop();
    if (!fits(i)) continue;
    // A whole row at a time, and one start for each piece of the rows above and below that fits.
    const row = i - i % w;
    let from = i, to = i;
    while (from > row && fits(from - 1)) from--;
    while (to < row + w - 1 && fits(to + 1)) to++;
    mask.fill(1, from, to + 1);
    count += to - from + 1;
    const line = row / w;
    box[0] = Math.min(box[0], from - row); box[2] = Math.max(box[2], to - row);
    box[1] = Math.min(box[1], line); box[3] = Math.max(box[3], line);
    for (const next of [row - w, row + w]) {
      if (next < 0 || next >= w * h) continue;
      let on = false;
      for (let k = from - row; k <= to - row; k++) {
        const fit = fits(next + k);
        if (fit && !on) todo.push(next + k);
        on = fit;
      }
    }
  }
  return { mask, count, box };
}

// The area grown (by > 0) or shrunk (by < 0) this many pixels.
export function resized(mask, w, h, by) {
  let now = mask;
  for (let step = Math.abs(by); step > 0; step--) {
    const next = now.slice(), grow = by > 0;
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {
      if (Boolean(now[i]) === grow) continue;
      const near = (x > 0 && Boolean(now[i - 1]) === grow) || (x < w - 1 && Boolean(now[i + 1]) === grow) || (y > 0 && Boolean(now[i - w]) === grow) || (y < h - 1 && Boolean(now[i + w]) === grow);
      if (near) next[i] = grow ? 1 : 0;
    }
    now = next;
  }
  return now;
}

// The outlines of an area, holes included, each [x, y, x, y, …] in pixels: the middles of the pixel edges, so a
// slanted side is a slant and not a staircase.
export function outlines(mask, w, h) {
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const seen = new Uint8Array((w + 1) * (h + 1)), rings = [];
  // Walks along the edge with the area on the right hand: 0 right, 1 down, 2 left, 3 up. Every ring has a top edge.
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  const edge = (x, y, d) => (d === 0 ? at(x, y) && !at(x, y - 1) : d === 1 ? at(x - 1, y) && !at(x, y) : d === 2 ? at(x - 1, y - 1) && !at(x - 1, y) : at(x, y - 1) && !at(x - 1, y - 1));
  for (let y = 0; y <= h; y++) for (let x = 0; x < w; x++) {
    if (!edge(x, y, 0) || seen[y * (w + 1) + x]) continue;
    const ring = [];
    let px = x, py = y, d = 0;
    do {
      if (d === 0) seen[py * (w + 1) + px] = 1;
      ring.push(px + DX[d] / 2, py + DY[d] / 2);
      px += DX[d]; py += DY[d];
      // (right first: two pixels that only touch at a corner are two areas)
      for (const turn of [1, 0, 3]) if (edge(px, py, (d + turn) % 4)) { d = (d + turn) % 4; break; }
    } while (px !== x || py !== y || d !== 0);
    rings.push(ring);
  }
  return rings;
}

const twice = ring => { let sum = 0; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) sum += ring[j] * ring[i + 1] - ring[i] * ring[j + 1]; return Math.abs(sum); };
// Fewer points, never further than `off` from where the line was.
export function simpler(ring, off) {
  const n = ring.length / 2;
  if (n < 5) return ring;
  let far = 0, most = -1;
  for (let i = 1; i < n; i++) { const d = (ring[i * 2] - ring[0]) ** 2 + (ring[i * 2 + 1] - ring[1]) ** 2; if (d > most) { most = d; far = i; } }
  const keep = new Uint8Array(n + 1), todo = [[0, far], [far, n]], x = i => ring[(i % n) * 2], y = i => ring[(i % n) * 2 + 1];
  keep[0] = keep[far] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(), dx = x(b) - x(a), dy = y(b) - y(a), long = dx * dx + dy * dy;
    let worst = off * off, at = -1;
    for (let i = a + 1; i < b; i++) {
      const t = long ? Math.max(0, Math.min(1, ((x(i) - x(a)) * dx + (y(i) - y(a)) * dy) / long)) : 0;
      const d = (x(i) - x(a) - t * dx) ** 2 + (y(i) - y(a) - t * dy) ** 2;
      if (d > worst) { worst = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(ring[i * 2], ring[i * 2 + 1]);
  return out;
}

// The outlines to keep of an area: specks left out, and never more than `most` points (a fill of a grainy drawing
// gets a rougher edge rather than a file full of numbers). At the picture's own edge it runs on past it.
export function traced(mask, w, h, { most = 6000, past = 4, off = .75 } = {}) {
  let rings = outlines(mask, w, h).filter(r => twice(r) >= 8);
  for (let tries = 0; ; tries++, off *= 1.6) {
    const kept = rings.map(r => simpler(r, off)).filter(r => r.length >= 6);
    if (kept.reduce((n, r) => n + r.length / 2, 0) <= most || tries > 11) {
      return kept.sort((a, b) => twice(b) - twice(a)).slice(0, 400).map(r => r.map((n, i) => { const end = i % 2 ? h : w; return n <= .5 ? -past : n >= end - .5 ? end + past : n; }));
    }
    rings = rings.filter(r => twice(r) >= 8 * 3 ** tries);
  }
}

// How many of the marks lie under the area: the fill goes over whatever is drawn inside it and under the lines round
// it, so those stay as crisp as they were. covers(n): do the marks from n on put ink inside the area?
export function placeFor(count, covers) {
  let low = 0, high = count; // nothing from `high` on covers it
  while (low < high) {
    const middle = (low + high) >> 1;
    if (covers(middle)) low = middle + 1; else high = middle;
  }
  return high;
}
