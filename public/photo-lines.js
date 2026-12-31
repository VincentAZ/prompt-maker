// Turns a photo into pen lines, in the browser: no model, no page code. The photo is smoothed while its edges stay
// sharp, the edges are found (Canny) and each is followed from end to end, so what comes back are strokes, long ones
// first, that a drawing page can keep as marks of its own.
//   linesOf({ data, width, height }, { detail }) -> [{ points: [[x, y], …], weight }] in photo pixels
//   detail: 0 (only the big shapes) to 1 (everything). weight: 0 to 1, how strong the edge is.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));

// Smooths every colour with its neighbours that look alike: skin, walls and leaves become even, outlines stay.
function evened(px, W, H, reach, alike) {
  const out = new Float32Array(px.length), near = [];
  for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) near.push([x, y, Math.exp(-(x * x + y * y) / (reach * reach))]);
  const k = -1 / (2 * alike * alike);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, a = px[i], b = px[i + 1], c = px[i + 2];
    let sum = 0, r = 0, g = 0, l = 0;
    for (const [dx, dy, far] of near) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const j = (Y * W + X) * 3, d = (px[j] - a) ** 2 + (px[j + 1] - b) ** 2 + (px[j + 2] - c) ** 2, w = far * Math.exp(d * k);
      sum += w; r += px[j] * w; g += px[j + 1] * w; l += px[j + 2] * w;
    }
    out[i] = r / sum; out[i + 1] = g / sum; out[i + 2] = l / sum;
  }
  return out;
}

// Points a line does not need, left out: none that stays is more than `off` from where the line was.
function simpler(points, off) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length), todo = [[0, points.length - 1]];
  keep[0] = keep[points.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(), [ax, ay] = points[a], dx = points[b][0] - ax, dy = points[b][1] - ay, long = Math.hypot(dx, dy) || 1;
    let most = 0, at = 0;
    for (let i = a + 1; i < b; i++) {
      const d = long > 1 ? Math.abs((points[i][0] - ax) * dy - (points[i][1] - ay) * dx) / long : Math.hypot(points[i][0] - ax, points[i][1] - ay);
      if (d > most) { most = d; at = i; }
    }
    if (most > off) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

export function linesOf({ data, width: W, height: H }, { detail = .5, most = 1200 } = {}) {
  const want = clamp(detail, 0, 1), N = W * H;
  // Colours as the eye weighs them: lightness first, then how red and how blue.
  let px = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], y = .299 * r + .587 * g + .114 * b;
    px[i * 3] = y; px[i * 3 + 1] = (r - y) * .55; px[i * 3 + 2] = (b - y) * .45;
  }
  const alike = 30 - 12 * want;
  for (let i = 0; i < (want < .75 ? 3 : 2); i++) px = evened(px, W, H, 2, alike);
  // How strongly the colour changes at each spot, and which way.
  const strong = new Float32Array(N), gx = new Float32Array(N), gy = new Float32Array(N);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    let sx = 0, sy = 0, best = 0;
    for (let c = 0; c < 3; c++) {
      const v = (dx, dy) => px[(i + dy * W + dx) * 3 + c];
      const dx = (v(1, -1) + 2 * v(1, 0) + v(1, 1) - v(-1, -1) - 2 * v(-1, 0) - v(-1, 1)) / 4, dy = (v(-1, 1) + 2 * v(0, 1) + v(1, 1) - v(-1, -1) - 2 * v(0, -1) - v(1, -1)) / 4;
      const s = dx * dx + dy * dy;
      if (s > best) { best = s; sx = dx; sy = dy; }
    }
    strong[i] = Math.sqrt(best); gx[i] = sx; gy[i] = sy;
  }
  // Only the ridge of each edge, one pixel wide.
  const ridge = new Float32Array(N), found = [];
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x, s = strong[i];
    if (s < 2) continue;
    const ux = gx[i] / s, uy = gy[i] / s, at = (fx, fy) => {
      const X = Math.floor(fx), Y = Math.floor(fy), a = fx - X, b = fy - Y, j = Y * W + X;
      return (strong[j] * (1 - a) + strong[j + 1] * a) * (1 - b) + (strong[j + W] * (1 - a) + strong[j + W + 1] * a) * b;
    };
    if (s >= at(x + ux, y + uy) && s > at(x - ux, y - uy)) { ridge[i] = s; found.push(s); }
  }
  if (!found.length) return [];
  found.sort((a, b) => a - b);
  // How strong an edge must be: a share of this photo's own edges, so a pale photo gets lines too. A photo with
  // nothing in it (a plain wall) gets none.
  const high = Math.max(4 + 5 * (1 - want), found[Math.floor(found.length * (.86 - .4 * want))]), low = high * .42;
  // Each edge followed both ways from a strong spot, straight on where it can.
  const used = new Uint8Array(N), lines = [];
  const around = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const follow = (start, first) => {
    const path = [];
    let i = start, dir = first;
    for (;;) {
      let best = -1, score = 0, way = 0;
      for (let d = 0; d < 8; d++) {
        const turn = dir < 0 ? 0 : Math.min((d - dir + 8) % 8, (dir - d + 8) % 8);
        if (turn > 2) continue;
        const j = i + around[d][1] * W + around[d][0];
        if (used[j] || ridge[j] < low) continue;
        const s = ridge[j] * (1 - .25 * turn);
        if (s > score) { score = s; best = j; way = d; }
      }
      if (best < 0) return path;
      used[best] = 1;
      path.push(best);
      i = best;
      dir = way;
    }
  };
  const seeds = [];
  for (let i = 0; i < N; i++) if (ridge[i] >= high) seeds.push(i);
  seeds.sort((a, b) => ridge[b] - ridge[a]);
  const short = Math.max(W, H) * (.045 - .032 * want); // shorter bits are texture
  for (const seed of seeds) {
    if (used[seed]) continue;
    used[seed] = 1;
    const ahead = follow(seed, -1);
    const back = ahead.length ? follow(seed, (around.findIndex(([x, y]) => seed + y * W + x === ahead[0]) + 4) % 8) : [];
    const whole = [...back.reverse(), seed, ...ahead];
    if (whole.length < short) continue;
    let sum = 0;
    for (const i of whole) sum += ridge[i];
    // A little smoother than the pixel steps it was found on.
    const raw = whole.map(i => [i % W, Math.floor(i / W)]), smooth = raw.map((p, i) => {
      if (i < 2 || i > raw.length - 3) return p;
      return [0, 1].map(k => (raw[i - 2][k] + 2 * raw[i - 1][k] + 3 * p[k] + 2 * raw[i + 1][k] + raw[i + 2][k]) / 9);
    });
    lines.push({ points: simpler(smooth, .7).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]), weight: sum / whole.length, long: whole.length });
  }
  const top = lines.reduce((m, l) => Math.max(m, l.weight), 1);
  return lines.sort((a, b) => b.long * b.weight - a.long * a.weight).slice(0, most).map(({ points, weight }) => ({ points, weight: Math.round(Math.sqrt(weight / top) * 100) / 100 }));
}
