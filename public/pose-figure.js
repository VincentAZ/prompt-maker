// The Pose tab's figure: its joints, the poses it starts from, how a dragged hand or foot is followed, and the
// picture that is sent. No page code here, so the same file runs in the tests.
//
// The picture is what DWPose draws for a photo of a person (comfyui_controlnet_aux: draw_bodypose, draw_handpose,
// draw_facepose), because that is what pose-control models were trained on: 18 body points with their fixed
// colours, limbs as flat ellipses in a fixed order, 21 points a hand, white dots for the face, on black, in fixed
// pixel widths whatever the picture's size.

export const FRAMES = { square: [1024, 1024], portrait: [832, 1248], tall: [768, 1344], landscape: [1248, 832], wide: [1344, 768] };
export const FRAME_NAMES = { square: 'Square', portrait: 'Portrait', tall: 'Tall', landscape: 'Landscape', wide: 'Wide' };
export const HANDS = { relaxed: 'Relaxed', open: 'Open', fist: 'Fist', point: 'Pointing' };
export const RIG = 1; // saved with every pose: a figure with other joints or lengths gets another number

// ---------- small 3D maths: points are [x, y, z] in metres, turns are 3×3 matrices as 9 numbers by row ----------
// The figure faces +z, its left side is +x and up is +y.
const rad = d => d * Math.PI / 180;
const deg = r => r * 180 / Math.PI;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const n = size(a); return n > 1e-9 ? times(a, 1 / n) : [0, 0, 0]; };
const mul = (A, B) => {
  const M = Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) M[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
  return M;
};
const turned = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
const flipped = M => [M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]];
const fromAxes = (x, y, z) => [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
const rotX = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const rotY = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const rotZ = a => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
const tidy = n => Math.round(n * 100) / 100 + 0; // (+ 0: never -0)

// A joint's three turns, in degrees: [x, y, z]. y is the twist along the bone and always comes first. A thigh then
// swings out before forward, and everything else forward before out: each joint's sliders stay three separate
// moves in the poses people make most (a thigh straight ahead when sitting, an arm straight out to the side).
const THIGH = new Set(['lHip', 'rHip']);
export const fromTurn = ([x, y, z], thigh = false) => (thigh ? mul(rotX(rad(x)), mul(rotZ(rad(z)), rotY(rad(y)))) : mul(rotZ(rad(z)), mul(rotX(rad(x)), rotY(rad(y)))));
// The three turns that make a matrix. Two sets of numbers always do (and more with whole turns added): the one
// nearest `near` is given, so a slider doesn't jump while a hand is dragged. Where two of the turns have become the
// same move, the twist keeps its value.
export function toTurn(M, thigh = false, near = [0, 0, 0]) {
  let x, y, z;
  if (thigh) { // M = Rx · Rz · Ry
    const s = clamp(-M[1], -1, 1);
    if (Math.abs(s) > 1 - 1e-9) { y = rad(near[1]); z = Math.asin(s); x = Math.atan2(-M[5], M[3] * Math.sign(s)) + Math.sign(s) * y; }
    else { z = Math.asin(s); y = Math.atan2(M[2], M[0]); x = Math.atan2(M[7], M[4]); }
  } else { // M = Rz · Rx · Ry
    const s = clamp(M[7], -1, 1);
    if (Math.abs(s) > 1 - 1e-9) { y = rad(near[1]); x = Math.asin(s); z = Math.atan2(M[3], M[0]) - Math.sign(s) * y; }
    else { x = Math.asin(s); y = Math.atan2(-M[6], M[8]); z = Math.atan2(-M[1], M[4]); }
  }
  const first = [deg(x), deg(y), deg(z)];
  const second = thigh ? [first[0] + 180, first[1] + 180, 180 - first[2]] : [180 - first[0], first[1] + 180, first[2] + 180];
  const close = t => t.map((n, i) => n - 360 * Math.round((n - near[i]) / 360));
  const gap = t => t.reduce((sum, n, i) => sum + Math.abs(n - near[i]), 0);
  const a = close(first), b = close(second);
  return (gap(a) <= gap(b) ? a : b).map(tidy);
}
// The shortest turn that takes direction a to direction b.
function between(a, b) {
  const axis = cross(a, b), s = size(axis), c = clamp(dot(a, b), -1, 1);
  if (s < 1e-9) {
    if (c > 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const [x, y, z] = unit(cross(a, Math.abs(a[0]) < .9 ? [1, 0, 0] : [0, 1, 0])); // opposite: half a turn about any side axis
    return [2 * x * x - 1, 2 * x * y, 2 * x * z, 2 * y * x, 2 * y * y - 1, 2 * y * z, 2 * z * x, 2 * z * y, 2 * z * z - 1];
  }
  const [x, y, z] = times(axis, 1 / s), t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}

// ---------- the figure ----------
// Each joint: the joint it hangs from, and where it sits from there while nothing is turned. About 1.78 m tall, in
// the proportions DWPose finds on a standing adult (its hip points sit on the pelvis, above the hip joints).
const JOINTS = {
  hips: [null, [0, 0, 0]],
  chest: ['hips', [0, .08, 0]], // the waist: the upper body bends here
  head: ['chest', [0, .44, 0]], // the base of the neck
  lShoulder: ['chest', [.185, .42, 0]], lElbow: ['lShoulder', [0, -.29, 0]], lWrist: ['lElbow', [0, -.25, 0]],
  rShoulder: ['chest', [-.185, .42, 0]], rElbow: ['rShoulder', [0, -.29, 0]], rWrist: ['rElbow', [0, -.25, 0]],
  lHip: ['hips', [.11, -.02, 0]], lKnee: ['lHip', [0, -.48, 0]], lAnkle: ['lKnee', [0, -.42, 0]],
  rHip: ['hips', [-.11, -.02, 0]], rKnee: ['rHip', [0, -.48, 0]], rAnkle: ['rKnee', [0, -.42, 0]],
};
export const TURNS = ['hips', 'chest', 'head', 'lShoulder', 'lElbow', 'lWrist', 'rShoulder', 'rElbow', 'rWrist', 'lHip', 'lKnee', 'rHip', 'rKnee'];
const HEAD = { nose: [0, .165, .105], lEye: [.034, .195, .085], rEye: [-.034, .195, .085], lEar: [.08, .185, .005], rEar: [-.08, .185, .005], middle: [0, .2, .01] };
export const STANDING_HEIGHT = .97; // the hips of a standing figure, above the floor
export const SEAT = { top: .46, x: [-.27, .27], z: [-.42, .08] };

// What a person picks, and what its sliders are called. Each slider: [name, low end, high end, which turn (0 x, 1 y,
// 2 z), sign, lowest, highest]. Left and right are the figure's own.
const CORE = [['Nod', 'back', 'forward', 0, 1, -120, 120], ['Lean', 'to its right', 'to its left', 2, -1, -90, 90], ['Turn', 'to its right', 'to its left', 1, 1, -180, 180]];
const limb = side => [['Forward / back', 'back', 'forward', 0, -1, -180, 180], ['Out / in', 'in', 'out', 2, side, -180, 180], ['Twist', 'inward', 'outward', 1, side, -180, 180]];
export const PARTS = {
  head: { name: 'Head', sliders: CORE, at: s => add(s.at.head, turned(s.turn.head, HEAD.middle)) },
  chest: { name: 'Upper body', sliders: CORE, at: s => add(s.at.chest, turned(s.turn.chest, [0, .3, 0])) },
  hips: { name: 'Hips', sliders: CORE, at: s => s.at.hips },
  base: { name: 'Whole figure', sliders: null, at: s => [s.at.hips[0], 0, s.at.hips[2]] },
  ...Object.fromEntries([['l', 'Left', 1], ['r', 'Right', -1]].flatMap(([k, word, side]) => [
    [`${k}Shoulder`, { name: `${word} shoulder`, sliders: limb(side), at: s => s.at[`${k}Shoulder`] }],
    [`${k}Elbow`, { name: `${word} elbow`, sliders: [['Bend', 'straight', 'bent', 0, -1, 0, 160], ['Twist', 'inward', 'outward', 1, side, -180, 180]], at: s => s.at[`${k}Elbow`] }],
    [`${k}Wrist`, { name: `${word} wrist`, sliders: [['Bend', 'back', 'forward', 0, -1, -90, 90], ['Side to side', 'in', 'out', 2, side, -60, 60], ['Turn', 'inward', 'outward', 1, side, -180, 180]], at: s => s.at[`${k}Wrist`] }],
    [`${k}Hip`, { name: `${word} hip`, sliders: limb(side), at: s => s.at[`${k}Hip`] }],
    [`${k}Knee`, { name: `${word} knee`, sliders: [['Bend', 'straight', 'bent', 0, 1, 0, 160]], at: s => s.at[`${k}Knee`] }],
    [`${k}Ankle`, { name: `${word} foot`, sliders: null, at: s => s.at[`${k}Ankle`] }],
  ])),
};
export const PART_ORDER = ['head', 'chest', 'hips', 'lShoulder', 'lElbow', 'lWrist', 'rShoulder', 'rElbow', 'rWrist', 'lHip', 'lKnee', 'lAnkle', 'rHip', 'rKnee', 'rAnkle', 'base'];

// Where every joint is and which way it is turned, for a pose.
export function solve(pose) {
  const at = {}, turn = {};
  for (const [name, [parent, offset]] of Object.entries(JOINTS)) {
    const own = pose.turn[name] ? fromTurn(pose.turn[name], THIGH.has(name)) : null;
    if (!parent) { at[name] = pose.at; turn[name] = own; continue; }
    at[name] = add(at[parent], turned(turn[parent], offset));
    turn[name] = own ? mul(turn[parent], own) : turn[parent];
  }
  return { at, turn };
}

// ---------- hands and face ----------
// A hand in the wrist's own frame: fingers carry on down the forearm (-y), the thumb is on the +z side and the palm
// faces the body. Each finger: where its knuckle is, its three lengths, and how far it splays.
const FINGERS = [[.028, -.092, [.042, .026, .021], 6], [.008, -.096, [.047, .029, .022], 0], [-.012, -.091, [.043, .027, .021], -6], [-.03, -.082, [.033, .02, .018], -13]];
const CURL = { open: [4, 4, 4], relaxed: [22, 26, 16], fist: [85, 100, 70] };
const SHAPES = {
  open: { fingers: ['open', 'open', 'open', 'open'], splay: 1.4, thumb: [52, 0] },
  relaxed: { fingers: ['relaxed', 'relaxed', 'relaxed', 'relaxed'], splay: .6, thumb: [30, 12] },
  fist: { fingers: ['fist', 'fist', 'fist', 'fist'], splay: 0, thumb: [18, 38] },
  point: { fingers: ['open', 'fist', 'fist', 'fist'], splay: 0, thumb: [18, 38] },
};
function handPoints(shape, side) {
  const { fingers, splay, thumb } = SHAPES[shape] || SHAPES.relaxed;
  const palm = [-side, 0, 0];
  const points = [[0, 0, 0]];
  let p = [0, -.026, .022];
  let bent = 0;
  for (const length of [.04, .032, .026]) { // the thumb: its base, then three joints
    points.push(p);
    bent += thumb[1];
    const flat = [0, -Math.cos(rad(thumb[0])), Math.sin(rad(thumb[0]))];
    p = add(p, times(add(times(flat, Math.cos(rad(bent))), times(palm, Math.sin(rad(bent)))), length));
  }
  points.push(p);
  FINGERS.forEach(([z, y, lengths, spread], i) => {
    const a = rad(spread * splay);
    const flat = [0, -Math.cos(a), Math.sin(a)];
    let q = [0, y, z], curl = 0;
    points.push(q);
    lengths.forEach((length, j) => {
      curl += CURL[fingers[i]][j];
      q = add(q, times(add(times(flat, Math.cos(rad(curl))), times(palm, Math.sin(rad(curl)))), length));
      points.push(q);
    });
  });
  return points;
}
// The 68 face points in the usual order (jaw, brows, nose, eyes, mouth), on the head: [x, y, z] from the base of
// the neck. The first jaw point is on the figure's right, as in a photo of someone facing you. DWPose draws the
// two eye points among them as well, so there are 70 dots.
const FACE = (() => {
  const pts = [];
  for (let i = 0; i < 17; i++) { const a = rad(-90 + i * 11.25); pts.push([.078 * Math.sin(a), .18 - .105 * Math.cos(a), .02 + .06 * Math.cos(a)]); }
  for (const s of [-1, 1]) {
    const brow = [[.064, .222, .066], [.054, .229, .077], [.042, .231, .085], [.03, .23, .089], [.018, .226, .091]];
    for (const [x, y, z] of s < 0 ? brow : brow.toReversed()) pts.push([s * x, y, z]);
  }
  for (const [y, z] of [[.198, .09], [.188, .096], [.178, .101], [.167, .105]]) pts.push([0, y, z]);
  for (const [x, y, z] of [[-.018, .152, .084], [-.009, .149, .09], [0, .147, .093], [.009, .149, .09], [.018, .152, .084]]) pts.push([x, y, z]);
  const eye = [[.049, .195], [.041, .2], [.031, .2], [.022, .195], [.031, .191], [.041, .191]];
  for (const [x, y] of eye) pts.push([-x, y, .08]);
  for (const i of [3, 2, 1, 0, 5, 4]) pts.push([eye[i][0], eye[i][1], .08]);
  for (const [x, y] of [[-.028, .125], [-.018, .131], [-.008, .134], [0, .132], [.008, .134], [.018, .131], [.028, .125], [.018, .118], [.008, .114], [0, .113], [-.008, .114], [-.018, .118]]) pts.push([x, y, .088 - Math.abs(x) * .4]);
  for (const [x, y] of [[-.022, .125], [-.008, .128], [0, .127], [.008, .128], [.022, .125], [.008, .122], [0, .121], [-.008, .122]]) pts.push([x, y, .087 - Math.abs(x) * .4]);
  pts.push(HEAD.rEye, HEAD.lEye);
  return pts;
})();

// ---------- the view ----------
// The camera circles a point at the figure's middle. view: [turned around (degrees), raised, zoom, moved right,
// moved up (metres)]. `shot` replaces the picture's size and view for another look at the same pose (the side view).
const FIELD = rad(30);
export const ZOOM = [.5, 2.6];
export function camera(page, shot) {
  const [W, H] = shot?.size || FRAMES[page.frame];
  const [around, raised, zoom, across = 0, upward = 0] = shot?.view || page.view;
  const a = rad(around), b = rad(clamp(raised, -85, 85));
  const out = [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)];
  const forward = times(out, -1);
  const right = unit(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const middle = add([0, .9, 0], add(times(right, across), times(up, upward)));
  return { W, H, from: add(middle, times(out, 4.2 / clamp(zoom, ...ZOOM))), forward, right, up, focal: H / 2 / Math.tan(FIELD / 2) };
}
// A point in the room, on the picture: [x, y, how far away], or null when it is behind the camera.
export function onPicture(cam, p) {
  const c = sub(p, cam.from), far = dot(c, cam.forward);
  if (far < .05) return null;
  return [cam.W / 2 + cam.focal * dot(c, cam.right) / far, cam.H / 2 - cam.focal * dot(c, cam.up) / far, far];
}
// A spot on the picture, back in the room at the given distance.
export function inRoom(cam, x, y, far) {
  const across = (x - cam.W / 2) * far / cam.focal, upward = -(y - cam.H / 2) * far / cam.focal;
  return add(cam.from, add(times(cam.right, across), add(times(cam.up, upward), times(cam.forward, far))));
}

// ---------- the points that are drawn ----------
const BODY = ['nose', 'neck', 'rShoulder', 'rElbow', 'rWrist', 'lShoulder', 'lElbow', 'lWrist', 'rHip', 'rKnee', 'rAnkle', 'lHip', 'lKnee', 'lAnkle', 'rEye', 'lEye', 'rEar', 'lEar'];
// The pose as DWPose would find it in a photo taken by this camera, on the picture: body is its 18 points in
// OpenPose's order, each [x, y] or null when it would not be found (a face seen from behind, a point outside the
// picture); hands are [left, right] of 21; face is 70 dots, or null. outside names the parts cut off by the edge.
export function drawn(pose, cam) {
  const s = solve(pose);
  const head = name => add(s.at.head, turned(s.turn.head, HEAD[name]));
  const toCamera = unit(sub(cam.from, head('middle')));
  const front = dot(turned(s.turn.head, [0, 0, 1]), toCamera) > -.35; // a face well turned away is not found in a photo either
  const earSeen = side => !front || dot(turned(s.turn.head, [side, 0, 0]), toCamera) > -.35;
  const room = {
    nose: front && head('nose'), rEye: front && head('rEye'), lEye: front && head('lEye'),
    rEar: earSeen(-1) && head('rEar'), lEar: earSeen(1) && head('lEar'),
  };
  const inside = p => { const q = p && onPicture(cam, p); return q && q[0] >= 0 && q[1] >= 0 && q[0] < cam.W && q[1] < cam.H ? [q[0], q[1]] : null; };
  const body = BODY.map(name => (name === 'neck' ? null : inside(name in room ? room[name] : s.at[name])));
  if (body[2] && body[5]) body[1] = [(body[2][0] + body[5][0]) / 2, (body[2][1] + body[5][1]) / 2]; // DWPose's neck: halfway between the shoulders it found
  const hand = (k, side, shape) => handPoints(shape, side).map(p => inside(add(s.at[`${k}Wrist`], turned(s.turn[`${k}Wrist`], p))));
  const outside = PART_ORDER.filter(part => /Wrist|Ankle|Elbow|Knee|Shoulder|Hip$/.test(part) && !body[BODY.indexOf(part)]);
  if (front && !body[0]) outside.unshift('head');
  return {
    body, outside, solved: s,
    hands: [hand('l', 1, pose.hands[0]), hand('r', -1, pose.hands[1])],
    face: front ? FACE.map(p => inside(add(s.at.head, turned(s.turn.head, p)))) : null,
  };
}

// ---------- the picture ----------
const LIMBS = [[1, 2], [1, 5], [2, 3], [3, 4], [5, 6], [6, 7], [1, 8], [8, 9], [9, 10], [1, 11], [11, 12], [12, 13], [1, 0], [0, 14], [14, 16], [0, 15], [15, 17]];
const COLOURS = [[255, 0, 0], [255, 85, 0], [255, 170, 0], [255, 255, 0], [170, 255, 0], [85, 255, 0], [0, 255, 0], [0, 255, 85], [0, 255, 170], [0, 255, 255], [0, 170, 255], [0, 85, 255], [0, 0, 255], [85, 0, 255], [170, 0, 255], [255, 0, 255], [255, 0, 170], [255, 0, 85]];
const HAND_LINES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [0, 9], [9, 10], [10, 11], [11, 12], [0, 13], [13, 14], [14, 15], [15, 16], [0, 17], [17, 18], [18, 19], [19, 20]];
const rgb = c => `rgb(${c.map(n => Math.floor(n)).join(',')})`;
const rainbow = h => { const f = n => { const k = (n + h * 6) % 6; return 255 * (1 - Math.max(0, Math.min(k, 4 - k, 1))); }; return [f(5), f(3), f(1)]; };

// Draws the pose on the canvas: the whole canvas is the picture that is sent. scale 1 is the real size; a smaller
// one (a thumbnail, the side view) keeps its lines wide enough to see.
export function paint(canvas, page, scale = 1, shot) {
  const cam = camera(page, shot);
  const W = Math.round(cam.W * scale), H = Math.round(cam.H * scale);
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, cam.W, cam.H);
  const thin = Math.max(1, .5 / scale);
  const found = drawn(page, cam);
  const dotAt = (p, r, colour) => { ctx.fillStyle = colour; ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.fill(); };
  LIMBS.forEach(([a, b], i) => {
    const p = found.body[a], q = found.body[b];
    if (!p || !q) return;
    ctx.fillStyle = rgb(COLOURS[i].map(n => n * .6));
    ctx.beginPath();
    ctx.ellipse((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, Math.max(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2, .5), 4 * thin, Math.atan2(q[1] - p[1], q[0] - p[0]), 0, Math.PI * 2);
    ctx.fill();
  });
  found.body.forEach((p, i) => { if (p) dotAt(p, 4 * thin, rgb(COLOURS[i])); });
  for (const hand of found.hands) {
    ctx.lineWidth = 2 * thin;
    ctx.lineCap = 'butt';
    HAND_LINES.forEach(([a, b], i) => {
      if (!hand[a] || !hand[b]) return;
      ctx.strokeStyle = rgb(rainbow(i / HAND_LINES.length));
      ctx.beginPath(); ctx.moveTo(hand[a][0], hand[a][1]); ctx.lineTo(hand[b][0], hand[b][1]); ctx.stroke();
    });
    for (const p of hand) if (p) dotAt(p, 4 * thin, 'rgb(0,0,255)');
  }
  for (const p of found.face || []) if (p) dotAt(p, 3 * thin, '#fff');
  return { cam, found };
}

// ---------- changing a pose ----------
const copy = pose => ({ ...pose, at: [...pose.at], view: [...pose.view], hands: [...pose.hands], turn: Object.fromEntries(Object.entries(pose.turn).map(([k, v]) => [k, [...v]])) });
const ARMS = { lWrist: ['lShoulder', 'lElbow', 1, 'chest'], rWrist: ['rShoulder', 'rElbow', -1, 'chest'] };
const LEGS = { lAnkle: ['lHip', 'lKnee', 1, 'hips'], rAnkle: ['rHip', 'rKnee', -1, 'hips'] };
const AIMS = { lElbow: ['lShoulder', [0, -1, 0]], rElbow: ['rShoulder', [0, -1, 0]], lKnee: ['lHip', [0, -1, 0]], rKnee: ['rHip', [0, -1, 0]], head: ['head', [0, 1, 0]], chest: ['chest', [0, 1, 0]] };

// Puts a wrist or an ankle at a spot in the room (as near as the limb reaches): the elbow or knee bends by itself,
// on the side it is on now. A straight limb bends the way a body does: elbows back, knees forward.
export function reach(pose, end, target) {
  const leg = LEGS[end];
  const [top, middle, side, parent] = leg || ARMS[end];
  const s = solve(pose);
  const first = size(sub(s.at[middle], s.at[top])), second = size(sub(s.at[end], s.at[middle]));
  const line = sub(target, s.at[top]);
  if (size(line) < 1e-6) return pose;
  const along = unit(line);
  const far = clamp(size(line), Math.abs(first - second) + .01, (first + second) * .999);
  const open = Math.acos(clamp((first * first + far * far - second * second) / (2 * first * far), -1, 1));
  const aside = v => sub(v, times(along, dot(v, along)));
  // Which way it bends now, measured on the limb as it is (not against the new line, which a straight limb is
  // always off by a little, on the wrong side).
  const now = sub(s.at[end], s.at[top]), upperNow = sub(s.at[middle], s.at[top]);
  const lineNow = size(now) > 1e-6 ? unit(now) : along;
  let bulge = sub(upperNow, times(lineNow, dot(upperNow, lineNow)));
  bulge = size(bulge) < .03 ? [0, 0, 0] : aside(bulge);
  if (size(bulge) < .012) bulge = aside(turned(s.turn[parent], leg ? [0, 0, 1] : [side * .35, -.2, -1]));
  if (size(bulge) < 1e-6) bulge = aside([0, 1, 0]);
  bulge = unit(bulge);
  const bend = add(s.at[top], add(times(along, first * Math.cos(open)), times(bulge, first * Math.sin(open))));
  const upper = unit(sub(bend, s.at[top]));
  const lower = unit(sub(add(s.at[top], times(along, far)), bend));
  let off = sub(lower, times(upper, dot(lower, upper)));
  if (size(off) < 1e-5) off = times(sub(bulge, times(upper, dot(bulge, upper))), -1);
  const z = times(unit(off), leg ? -1 : 1); // an elbow folds forward of the upper arm, a knee behind the thigh
  const y = times(upper, -1);
  const next = copy(pose);
  next.turn[top] = toTurn(mul(flipped(s.turn[parent]), fromAxes(cross(y, z), y, z)), Boolean(leg), pose.turn[top]);
  const angle = deg(Math.acos(clamp(dot(lower, upper), -1, 1)));
  next.turn[middle] = [tidy(leg ? angle : -angle), pose.turn[middle][1], 0];
  return next;
}
// Points an upper arm, a thigh, the upper body or the head at a spot in the room.
function aim(pose, part, target) {
  const [joint, rest] = AIMS[part];
  const s = solve(pose);
  const want = unit(sub(target, s.at[joint]));
  if (!size(want)) return pose;
  const world = mul(between(turned(s.turn[joint], rest), want), s.turn[joint]);
  const next = copy(pose);
  next.turn[joint] = toTurn(mul(flipped(s.turn[JOINTS[joint][0]]), world), THIGH.has(joint), pose.turn[joint]);
  return next;
}
const placed = p => p.map(n => Math.round(clamp(n, -4, 4) * 1000) / 1000 + 0);
// What dragging a part to a spot in the room does. Always worked out from the pose the drag began with.
export function drag(pose, part, target) {
  if (ARMS[part] || LEGS[part]) return reach(pose, part, target);
  const s = solve(pose);
  if (part === 'base') return { ...copy(pose), at: placed(add(pose.at, sub(target, PARTS.base.at(s)))) };
  if (part === 'hips') { // the hips move and the feet stay where they are: crouching and sitting are one drag
    let next = { ...copy(pose), at: placed(target) };
    for (const foot of ['lAnkle', 'rAnkle']) next = reach(next, foot, s.at[foot]);
    return next;
  }
  if (part === 'head') return aim(pose, part, add(target, sub(add(s.at.head, turned(s.turn.head, [0, size(HEAD.middle), 0])), PARTS.head.at(s)))); // the handle is the middle of the head; the neck is what turns
  return AIMS[part] ? aim(pose, part, target) : pose;
}
// One slider of a part, read and written in the words on screen (forward, out, bent…).
export const sliderValue = (pose, part, i) => { const [, , , axis, sign] = PARTS[part].sliders[i]; return Math.round(pose.turn[part][axis] * sign) + 0; };
export function setSlider(pose, part, i, value) {
  const [, , , axis, sign, lo, hi] = PARTS[part].sliders[i];
  const next = copy(pose);
  next.turn[part][axis] = clamp(Number(value) || 0, lo, hi) * sign + 0;
  return next;
}
// Left becomes right.
export function mirrored(pose) {
  const next = copy(pose);
  const other = name => (name[0] === 'l' ? `r${name.slice(1)}` : name[0] === 'r' ? `l${name.slice(1)}` : name);
  for (const name of TURNS) { const [x, y, z] = pose.turn[other(name)]; next.turn[name] = [x, -y + 0, -z + 0]; }
  next.at = [-pose.at[0] + 0, pose.at[1], pose.at[2]];
  next.hands = [pose.hands[1], pose.hands[0]];
  return next;
}
// The view that shows the whole figure, with room around it.
export function fitted(page, size) {
  let view = [page.view[0], page.view[1], 1, 0, 0];
  for (let pass = 0; pass < 3; pass++) {
    const cam = camera(page, { size: size || FRAMES[page.frame], view });
    const s = solve(page);
    const spots = [...Object.values(s.at), add(s.at.head, turned(s.turn.head, [0, .31, 0])), add(s.at.lWrist, turned(s.turn.lWrist, [0, -.19, 0])), add(s.at.rWrist, turned(s.turn.rWrist, [0, -.19, 0])), add(s.at.lAnkle, [0, -.05, 0]), add(s.at.rAnkle, [0, -.05, 0])]
      .map(p => onPicture(cam, p)).filter(Boolean);
    if (!spots.length) break;
    const xs = spots.map(p => p[0]), ys = spots.map(p => p[1]);
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const far = spots.reduce((sum, p) => sum + p[2], 0) / spots.length;
    const grow = clamp(Math.min(cam.W * .84 / Math.max(right - left, 1), cam.H * .86 / Math.max(bottom - top, 1)), .2, 5);
    view = [view[0], view[1], clamp(view[2] * grow, ...ZOOM),
      view[3] + ((left + right) / 2 - cam.W / 2) * far / cam.focal,
      view[4] - ((top + bottom) / 2 - cam.H / 2) * far / cam.focal].map((n, i) => (i < 2 ? n : Math.round(n * 1000) / 1000));
  }
  return { ...page, view };
}

// ---------- the pose in words ----------
// A short line a prompt can carry ("sitting with legs crossed, right arm raised, seen from the side"): the model
// follows the picture better when the words agree with it. Left and right are the figure's own.
export function inWords(page) {
  const s = solve(page);
  const local = p => turned(flipped(s.turn.hips), sub(p, s.at.hips)); // in the body's own frame
  const up = turned(s.turn.chest, [0, 1, 0])[1];
  const low = k => s.at[`${k}Knee`][1] < .2 && Math.abs(page.turn[`${k}Knee`][0]) > 55;
  const level = k => Math.abs(local(s.at[`${k}Knee`])[1] - local(s.at[`${k}Hip`])[1]) < .2 && local(s.at[`${k}Knee`])[2] > .25;
  const words = [];
  let standing = false;
  if (up < .45) words.push('lying down');
  else if (low('l') && low('r')) words.push('kneeling');
  else if (low('l') || low('r')) words.push('kneeling on one knee');
  else if (level('l') && level('r') && s.at.hips[1] < .8) {
    const crossed = local(s.at.lKnee)[0] - local(s.at.rKnee)[0] < .1 || local(s.at.lAnkle)[0] < local(s.at.rAnkle)[0];
    words.push(crossed ? 'sitting with legs crossed' : 'sitting');
  } else if (s.at.hips[1] < .7 && page.turn.lKnee[0] > 70 && page.turn.rKnee[0] > 70) words.push('crouching');
  else {
    standing = true;
    const stride = Math.abs(local(s.at.lAnkle)[2] - local(s.at.rAnkle)[2]);
    words.push(stride > .32 && !level('l') && !level('r') ? 'walking, mid-stride' : 'standing');
    for (const [k, word] of [['l', 'left'], ['r', 'right']]) if (level(k) || local(s.at[`${k}Knee`])[1] > -.3) words.push(`${word} knee raised`);
  }
  const arms = [['l', 'left'], ['r', 'right']].map(([k, word]) => {
    const wrist = sub(s.at[`${k}Wrist`], s.at[`${k}Shoulder`]), mine = turned(flipped(s.turn.chest), wrist);
    const hip = size(sub(s.at[`${k}Wrist`], s.at[`${k}Hip`]));
    if (wrist[1] > .12) return [word, 'raised'];
    if (standing && hip < .22 && Math.abs(page.turn[`${k}Elbow`][0]) > 55) return [word, 'hand on the hip'];
    if (Math.abs(wrist[1]) <= .16 && Math.abs(mine[0]) > .38) return [word, 'out to the side'];
    if (wrist[1] > -.2 && mine[2] > .36) return [word, 'reaching forward'];
    return null;
  }).filter(Boolean);
  if (arms.length === 2 && arms[0][1] === arms[1][1]) words.push(arms[0][1] === 'hand on the hip' ? 'hands on the hips' : `both arms ${arms[0][1]}`);
  else for (const [word, what] of arms) words.push(what === 'hand on the hip' ? `${word} hand on the hip` : `${word} arm ${what}`);
  const cam = camera(page);
  const ahead = unit([turned(s.turn.hips, [0, 0, 1])[0], 0, turned(s.turn.hips, [0, 0, 1])[2]]);
  const seen = -dot(ahead, unit([cam.forward[0], 0, cam.forward[2]]));
  if (up >= .45) words.push(seen > .8 ? 'facing the camera' : seen > .3 ? 'in three-quarter view' : seen > -.3 ? 'seen from the side' : seen > -.8 ? 'seen from behind, in three-quarter view' : 'seen from behind');
  return words.join(', ');
}

// ---------- the poses to start from ----------
const still = () => Object.fromEntries(TURNS.map(name => [name, [0, 0, 0]]));
// Friendly values in, the figure's own turns out: arm [forward, out, elbow bend], leg [forward, out, knee bend].
function build(height, { arms = [[0, 8, 12], [0, 8, 12]], legs = [[0, 3, 0], [0, 3, 0]], chest = [0, 0, 0], head = [0, 0, 0], hands = ['relaxed', 'relaxed'], then = [] } = {}) {
  let pose = { at: [0, height, 0], turn: still(), hands, view: [0, 0, 1] };
  [['l', 1], ['r', -1]].forEach(([k, side], i) => {
    pose.turn[`${k}Shoulder`] = [-arms[i][0], 0, side * arms[i][1]];
    pose.turn[`${k}Elbow`] = [-arms[i][2], 0, 0];
    pose.turn[`${k}Hip`] = [-legs[i][0], 0, side * legs[i][1]];
    pose.turn[`${k}Knee`] = [legs[i][2], 0, 0];
  });
  pose.turn.chest = chest;
  pose.turn.head = head;
  for (const [end, spot] of then) pose = reach(pose, end, spot); // hands and feet put where they belong
  const { view, ...body } = pose;
  return body;
}
const SEATED = SEAT.top + .08;
export const PRESETS = {
  standing: ['Standing', () => build(STANDING_HEIGHT)],
  sitting: ['Sitting', () => ({ ...build(SEATED, { legs: [[88, 5, 88], [88, 5, 88]], arms: [[28, 6, 55], [28, 6, 55]] }), seat: true })],
  crossed: ['Legs crossed', () => ({ ...build(SEATED, {
    legs: [[102, -17, 60], [88, 2, 88]], arms: [[30, 4, 50], [30, 4, 50]],
    then: [['lWrist', [.02, SEATED + .16, .4]], ['rWrist', [-.07, SEATED + .13, .43]]],
  }), seat: true })],
  kneeling: ['Kneeling', () => build(.55, { legs: [[0, 4, 92], [0, 4, 92]], arms: [[8, 6, 25], [8, 6, 25]] })],
  walking: ['Walking', () => build(.9, { legs: [[26, 2, 8], [-20, 2, 28]], arms: [[-22, 6, 18], [26, 6, 28]] })],
  reaching: ['Reaching', () => build(STANDING_HEIGHT, { arms: [[0, 8, 12], [112, 12, 6]], chest: [6, 0, 0], head: [-8, 0, 0], hands: ['relaxed', 'open'] })],
  hips: ['Hands on hips', () => build(STANDING_HEIGHT, {
    legs: [[0, 7, 0], [0, 7, 0]], hands: ['fist', 'fist'],
    then: [['lWrist', [.21, STANDING_HEIGHT + .06, .03]], ['rWrist', [-.21, STANDING_HEIGHT + .06, .03]]],
  })],
  waving: ['Waving', () => build(STANDING_HEIGHT, { hands: ['relaxed', 'open'], then: [['rWrist', [-.42, 1.74, .1]]] })],
};
// A preset keeps the frame, the view and the floor, and replaces the body. A seated one brings its seat.
export const startFrom = (page, id) => {
  const made = PRESETS[id][1]();
  const plain = list => list.map(n => n + 0); // (no minus zero: a saved pose reads back as it was)
  return { ...page, seat: Boolean(made.seat), ...made, at: plain(made.at), turn: Object.fromEntries(Object.entries(made.turn).map(([name, turn]) => [name, plain(turn)])) };
};
// A new pose: standing, seen from the front and a little above, with the floor shown.
export const newPose = (frame = 'portrait') => fitted({ rig: RIG, frame, view: [0, 4, 1, 0, 0], floor: true, ...startFrom({}, 'standing') });
