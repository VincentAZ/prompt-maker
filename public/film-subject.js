// Where in a picture the eye goes: skin, sharp detail and strong colour weigh more than sky, walls and water. It decides what
// stays in view when a clip has to fill a film of another shape, until you drag it yourself. A guess: nobody is recognised.
const SKIN = [0.78, 0.57, 0.44];

// shots: small pictures of one clip, { width, height, data } as a canvas gives them. ratio: the film's width by its height.
// Gives back view as a clip keeps it: [x, y], each 0 to 1 over the room there is to move.
export function subjectView(shots, ratio) {
  const first = shots[0];
  if (!first) return [0.5, 0.5];
  const { width: w, height: h } = first, across = w / h > ratio, long = across ? w : h, lines = new Float64Array(long);
  for (const { data } of shots) {
    const light = new Float32Array(w * h);
    for (let i = 0; i < light.length; i++) light[i] = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) / 255;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], l = light[i], size = Math.hypot(r, g, b) || 1, most = Math.max(r, g, b), least = Math.min(r, g, b);
      const detail = Math.min(1, Math.abs(4 * l - light[i - 1] - light[i + 1] - light[i - w] - light[i + w]) * 2);
      const like = 1 - Math.hypot(r / size - SKIN[0], g / size - SKIN[1], b / size - SKIN[2]), skin = like > 0.88 && l > 0.15 && l < 0.95 ? (like - 0.88) / 0.12 : 0;
      const colour = l > 0.05 && l < 0.9 && most ? Math.max(0, (most - least) / most - 0.45) : 0;
      // (People are mostly in the upper two thirds.)
      lines[across ? x : y] += detail * 0.5 + skin * (across && y > h * 0.75 ? 0.6 : 1.6) + colour * 0.15;
    }
  }
  // The best place for the window: what weighs most should be around its middle, and the middle of the picture wins a tie.
  const wide = Math.max(1, Math.round(across ? h * ratio : w / ratio)), room = long - wide, all = lines.reduce((a, b) => a + b, 0) || 1;
  if (room < 1) return [0.5, 0.5];
  let best = room / 2, most = -Infinity;
  for (let at = 0; at <= room; at++) {
    let sum = 0;
    for (let k = 0; k < wide; k++) { const off = (k + 0.5) / wide * 2 - 1; sum += lines[at + k] * (1 - off * off * 0.8); }
    sum = sum / all - 0.06 * Math.abs(at / room * 2 - 1);
    if (sum > most + 1e-9) { most = sum; best = at; }
  }
  const n = Math.round(best / room * 100) / 100;
  return across ? [n, 0.5] : [0.5, n];
}
