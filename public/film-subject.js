// Where in a picture the eye goes: skin, sharp detail and strong colour weigh more than sky, walls and water. It decides what
// stays in view when a clip has to fill a film of another shape, until you drag it yourself. A guess: nobody is recognised.
const SKIN = [0.78, 0.57, 0.44];

// shots: small pictures of one clip, { width, height, data } as a canvas gives them. ratio: the film's width by its height.
// Gives back view as a clip keeps it: [x, y], each 0 to 1 over the room there is to move.
export function subjectView(shots, ratio) {
  const first = shots[0];
  if (!first) return [0.5, 0.5];
  const { width: w, height: h } = first, across = w / h > ratio, long = across ? w : h, busy = new Float64Array(long), faces = new Float64Array(long), near = Math.max(2, Math.round(Math.max(w, h) / 32));
  for (const { data } of shots) {
    const light = new Float32Array(w * h), skin = new Float32Array(w * h);
    for (let i = 0; i < light.length; i++) {
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], size = Math.hypot(r, g, b) || 1, most = Math.max(r, g, b), l = light[i] = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
      const like = 1 - Math.hypot(r / size - SKIN[0], g / size - SKIN[1], b / size - SKIN[2]), strong = most ? (most - Math.min(r, g, b)) / most : 0;
      // (Steam, sand and lamplight have that hue too, but paler.)
      if (like > 0.88 && l > 0.15 && l < 0.95) skin[i] = (like - 0.88) / 0.12 * Math.min(1, Math.max(0, (strong - 0.25) / 0.17));
      if (l > 0.05 && l < 0.9) busy[across ? i % w : Math.floor(i / w)] += Math.max(0, strong - 0.45) * 0.15;
    }
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, l = light[i];
      busy[across ? x : y] += Math.min(1, Math.abs(4 * l - light[i - 1] - light[i + 1] - light[i - w] - light[i + w]) * 2) * 0.5;
      if (!skin[i]) continue;
      // Skin close together is a face or a hand; here and there it is wood or cloth. (A face is mostly in the upper half.)
      let around = 0, many = 0;
      for (let v = Math.max(0, y - near); v <= Math.min(h - 1, y + near); v++) for (let u = Math.max(0, x - near); u <= Math.min(w - 1, x + near); u++) { around += skin[v * w + u]; many++; }
      faces[across ? x : y] += skin[i] * around / many * (y > h * 0.55 ? 0.35 : 1);
    }
  }
  // The best place for the window: what weighs most should be around its middle, and the middle of the picture wins a tie.
  const wide = Math.max(1, Math.round(across ? h * ratio : w / ratio)), room = long - wide, sum = lines => lines.reduce((a, b) => a + b, 0), all = sum(busy) || 1, skins = sum(faces), sure = Math.min(1, skins / (w * h * shots.length * 0.0015));
  if (room < 1) return [0.5, 0.5];
  let best = room / 2, most = -Infinity;
  for (let at = 0; at <= room; at++) {
    let detail = 0, face = 0;
    for (let k = 0; k < wide; k++) { const off = (k + 0.5) / wide * 2 - 1, weight = 1 - off * off * 0.8; detail += busy[at + k] * weight; face += faces[at + k] * weight; }
    const worth = detail / all + (skins ? sure * 1.5 * face / skins : 0) - 0.06 * Math.abs(at / room * 2 - 1);
    if (worth > most + 1e-9) { most = worth; best = at; }
  }
  const n = Math.round(best / room * 100) / 100;
  return across ? [n, 0.5] : [0.5, n];
}
