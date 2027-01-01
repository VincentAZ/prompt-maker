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
export const RIG = 2; // saved with every pose: 1 was one figure a page, 2 is a list of people, each a body and a place
export const MOST_PEOPLE = 6;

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

// A person is a body and a place. The body is the pose in its own space: feet near y = 0, facing +z, `at` where the
// hips are. The place is where they stand (at), which way they face (turn, degrees about the upright) and their
// size (1 is 1.78 m tall). `put` takes a point of the body's space into the room, `unput` brings one back.
export const HOME = () => ({ at: [0, 0, 0], turn: 0, size: 1 });
export function putter(place) {
  if (typeof place === 'function') return place;
  if (!place) return p => p;
  const R = rotY(rad(place.turn));
  return p => add(place.at, turned(R, times(p, place.size)));
}
export function unputter(place) {
  if (!place) return p => p;
  const R = rotY(rad(-place.turn));
  return p => times(turned(R, sub(p, place.at)), 1 / place.size);
}

// The body as a mannequin: capsules from a to b of radius r (a ball when a and b are the same spot), in the body's
// own space. The faint body in Pose, a person in a sketch and a person in the 3D scene are all built from this.
export function limbsOf(body) {
  const s = solve(body);
  const on = (joint, v) => add(s.at[joint], turned(s.turn[joint], v));
  const limbs = [
    { a: s.at.lHip, b: s.at.rHip, r: .085 },
    { a: on('hips', [0, .02, 0]), b: on('chest', [0, .12, 0]), r: .118 },
    { a: on('chest', [0, .15, 0]), b: on('chest', [0, .3, 0]), r: .135 },
    { a: s.at.lShoulder, b: s.at.rShoulder, r: .052 },
    { a: s.at.head, b: on('head', [0, .1, 0]), r: .046 },
    { a: on('head', HEAD.middle), b: on('head', HEAD.middle), r: .105 },
    { a: on('head', [0, .178, .108]), b: on('head', [0, .178, .108]), r: .021 }, // the nose: it shows which way they face
  ];
  for (const k of ['l', 'r']) {
    limbs.push(
      { a: s.at[`${k}Shoulder`], b: s.at[`${k}Elbow`], r: .046 }, { a: s.at[`${k}Elbow`], b: s.at[`${k}Wrist`], r: .038 },
      { a: on(`${k}Wrist`, [0, -.04, 0]), b: on(`${k}Wrist`, [0, -.13, 0]), r: .037 },
      { a: s.at[`${k}Hip`], b: s.at[`${k}Knee`], r: .076 }, { a: s.at[`${k}Knee`], b: s.at[`${k}Ankle`], r: .052 },
      { a: on(`${k}Knee`, [0, -.432, 0]), b: on(`${k}Knee`, [0, -.432, .15]), r: .038 }, // the foot: it shows which way the leg points
    );
  }
  return limbs;
}

// The part each of those limbs belongs to, in the same order: a click on a forearm means the elbow, which moves it.
export const LIMB_PART = ['hips', 'chest', 'chest', 'chest', 'head', 'head', 'head',
  ...['l', 'r'].flatMap(k => ['Shoulder', 'Elbow', 'Wrist', 'Hip', 'Knee', 'Ankle'].map(name => k + name))];
// Which parts' limbs a drag on a part moves: what lights up before anything moves.
export function moves(part) {
  if (part === 'base' || part === 'hips') return PART_ORDER;
  const k = part[0];
  if (part === 'chest') return PART_ORDER.filter(name => name === 'head' || name === 'chest' || /^[lr](Shoulder|Elbow|Wrist)$/.test(name));
  if (/Wrist$|Shoulder$/.test(part)) return [`${k}Shoulder`, `${k}Elbow`, `${k}Wrist`];
  if (/Ankle$|Hip$/.test(part)) return [`${k}Hip`, `${k}Knee`, `${k}Ankle`];
  return part === 'head' ? ['head'] : /Elbow$/.test(part) ? [part, `${k}Wrist`] : [part, `${k}Ankle`];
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
export function handPoints(shape, side) {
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
export const ZOOM = [.25, 12]; // by hand. .25: six people side by side fit; 12: a hand or a face fills the picture
export const FAR = .04; // the widest Fit goes: people in opposite corners of the room, in a tall picture
export const PAN = 12; // how far from the middle of the room the spot looked at can be (a corner is 11.3 m away)
const NEAREST = 2.6; // the camera comes no nearer than this zoom: past it the lens narrows, so nothing ends up behind the camera
// A view is [around, raised, zoom, across, upward, toward]: the angles the picture is seen from, how big, and where
// the spot looked at is, from the middle of the room: to the right, up and towards the camera (0 in poses saved
// before people could stand apart). Fit and zooming in put that spot on the people, so the camera turns around
// them and comes no nearer to them than it should, wherever in the room they stand.
export const TOWARD = 20;
export function camera(page, shot) {
  const [W, H] = shot?.size || FRAMES[page.frame];
  const [around, raised, zoom, across = 0, upward = 0, toward = 0] = shot?.view || page.view;
  const a = rad(around), b = rad(clamp(raised, -85, 85));
  const out = [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)];
  const forward = times(out, -1);
  const right = unit(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const middle = add([0, .9, 0], add(times(right, across), add(times(up, upward), times(out, toward))));
  const z = clamp(zoom, FAR, ZOOM[1]), reach = 4.2 / Math.min(z, NEAREST);
  // reach: how far the camera is from the spot it looks at. reach / focal is one picture pixel there, in metres.
  return { W, H, from: add(middle, times(out, reach)), forward, right, up, focal: H / 2 / Math.tan(FIELD / 2) * Math.max(1, z / NEAREST), reach };
}
// The same view from another side: it keeps looking at the spot it looked at, so a figure that is not in the middle
// of the room stays in the picture.
export function lookFrom(page, around, raised) {
  const [, , zoom, across = 0, upward = 0, toward = 0] = page.view;
  const old = camera(page), spot = add(times(old.right, across), add(times(old.up, upward), times(old.forward, -toward)));
  const next = camera(page, { size: FRAMES[page.frame], view: [around, raised, zoom, 0, 0, 0] });
  const pan = (n, most = PAN) => Math.round(clamp(n, -most, most) * 1000) / 1000 + 0;
  return [around, raised, zoom, pan(dot(spot, next.right)), pan(dot(spot, next.up)), pan(-dot(spot, next.forward), TOWARD)];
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
// One person as DWPose would find them in a photo taken by this camera, on the picture: body is its 18 points in
// OpenPose's order, each [x, y], or null when it would not be found (a face seen from behind); hands are [left,
// right] of 21; face is 70 dots, or null. A point can lie outside the picture: a limb that leaves the picture is
// drawn up to the edge, so a close-up is the same picture as the whole one, cut down (inside says which of the 18
// are in it, outside names the parts that are not, seen whether any of the person is). far is how far away they
// are. `put` is the person's place: a function that takes a point of the body's own space into the room (see
// putter; the 3D scene brings its own).
export function drawn(body, cam, put = p => p) {
  const s = solve(body);
  const onHead = v => put(add(s.at.head, turned(s.turn.head, v)));
  const head = name => onHead(HEAD[name]);
  const middle = head('middle');
  const toCamera = unit(sub(cam.from, middle));
  const facing = unit(sub(onHead(add(HEAD.middle, [0, 0, .1])), middle)), leftward = unit(sub(onHead(add(HEAD.middle, [.1, 0, 0])), middle));
  const front = dot(facing, toCamera) > -.35; // a face well turned away is not found in a photo either
  const earSeen = side => !front || dot(leftward, toCamera) * side > -.35;
  const room = {
    nose: front && head('nose'), rEye: front && head('rEye'), lEye: front && head('lEye'),
    rEar: earSeen(-1) && head('rEar'), lEar: earSeen(1) && head('lEar'),
  };
  const spot = p => { const q = p && onPicture(cam, p); return q ? [q[0], q[1]] : null; };
  const within = q => Boolean(q) && q[0] >= 0 && q[1] >= 0 && q[0] < cam.W && q[1] < cam.H;
  const points = BODY.map(name => (name === 'neck' ? null : spot(name in room ? room[name] : put(s.at[name]))));
  if (points[2] && points[5]) points[1] = [(points[2][0] + points[5][0]) / 2, (points[2][1] + points[5][1]) / 2]; // DWPose's neck: halfway between the shoulders it found
  const hand = (k, side, shape) => handPoints(shape, side).map(p => spot(put(add(s.at[`${k}Wrist`], turned(s.turn[`${k}Wrist`], p)))));
  const inside = points.map(within);
  const outside = PART_ORDER.filter(part => /Wrist|Ankle|Elbow|Knee|Shoulder|Hip$/.test(part) && !inside[BODY.indexOf(part)]);
  if (front && !inside[0]) outside.unshift('head');
  const hands = [hand('l', 1, body.hands[0]), hand('r', -1, body.hands[1])];
  const face = front ? FACE.map(p => spot(onHead(p))) : null;
  const between2 = (a, b) => onPicture(cam, put(times(add(s.at[a], s.at[b]), .5)));
  // A limb can cross the picture with both its ends outside it (a close-up of a thigh).
  const crosses = ([a, b]) => {
    const p = points[a], q = points[b];
    if (!p || !q) return false;
    let t0 = 0, t1 = 1;
    for (const [d, lo, hi] of [[q[0] - p[0], -p[0], cam.W - p[0]], [q[1] - p[1], -p[1], cam.H - p[1]]]) {
      if (Math.abs(d) < 1e-9) { if (lo > 0 || hi < 0) return false; continue; }
      const u = lo / d, v = hi / d;
      t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
    }
    return t0 <= t1;
  };
  return {
    body: points, inside, outside, hands, face,
    far: dot(sub(put(s.at.hips), cam.from), cam.forward),
    spine: [between2('lShoulder', 'rShoulder'), between2('lHip', 'rHip')], // on the picture even when off its edge
    across: LIMBS.filter(crosses), // the limbs that show, as pairs of the 18: a thigh can fill a picture that holds no joint
    seen: inside.some(Boolean) || hands.some(h => h.some(within)) || Boolean(face?.some(within)) || LIMBS.some(crosses),
  };
}

// ---------- the picture ----------
const LIMBS = [[1, 2], [1, 5], [2, 3], [3, 4], [5, 6], [6, 7], [1, 8], [8, 9], [9, 10], [1, 11], [11, 12], [12, 13], [1, 0], [0, 14], [14, 16], [0, 15], [15, 17]];
const COLOURS = [[255, 0, 0], [255, 85, 0], [255, 170, 0], [255, 255, 0], [170, 255, 0], [85, 255, 0], [0, 255, 0], [0, 255, 85], [0, 255, 170], [0, 255, 255], [0, 170, 255], [0, 85, 255], [0, 0, 255], [85, 0, 255], [170, 0, 255], [255, 0, 255], [255, 0, 170], [255, 0, 85]];
const HAND_LINES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [0, 9], [9, 10], [10, 11], [11, 12], [0, 13], [13, 14], [14, 15], [15, 16], [0, 17], [17, 18], [18, 19], [19, 20]];
const rgb = c => `rgb(${c.map(n => Math.floor(n)).join(',')})`;
const rainbow = h => { const f = n => { const k = (n + h * 6) % 6; return 255 * (1 - Math.max(0, Math.min(k, 4 - k, 1))); }; return [f(5), f(3), f(1)]; };

// Draws people on the canvas, each as DWPose draws a person: the whole canvas is the picture that is sent. scale 1
// is the real size; a smaller one (a thumbnail, the side view) keeps its lines wide enough to see. The farthest
// person is drawn first. Returns what was found of each person, in the order they were given.
export function paintPeople(canvas, people, cam, scale = 1) {
  const W = Math.round(cam.W * scale), H = Math.round(cam.H * scale);
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, cam.W, cam.H);
  const thin = Math.max(1, .5 / scale);
  const all = people.map(person => drawn(person.body, cam, putter(person.place)));
  const dotAt = (p, r, colour) => { ctx.fillStyle = colour; ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.fill(); };
  for (const found of all.toSorted((a, b) => b.far - a.far)) {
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
  }
  return all;
}
// A page of the Pose tab: its people, from its own view (or from `shot`: another look at them, or at some of them).
export function paint(canvas, page, scale = 1, shot) {
  const cam = camera(page, shot);
  return { cam, found: paintPeople(canvas, shot?.people || page.people, cam, scale) };
}

// ---------- changing a pose ----------
// (A pose here is one person: where they are, how each joint is turned, their hands.)
const copy = pose => ({ ...pose, at: [...pose.at], hands: [...pose.hands], ...(pose.pins && { pins: [...pose.pins] }), turn: Object.fromEntries(Object.entries(pose.turn).map(([k, v]) => [k, [...v]])) });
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
  if (size(bulge) < .012) bulge = aside(leg ? turned(between(turned(s.turn[parent], [0, -1, 0]), along), turned(s.turn[parent], [0, 0, 1])) : turned(s.turn[parent], [side * .35, -.2, -1]));
  if (size(bulge) < .012) bulge = aside(turned(s.turn[parent], leg ? [0, 0, 1] : [side * .35, -.2, -1]));
  if (size(bulge) < 1e-6) bulge = aside([0, 1, 0]);
  bulge = unit(bulge);
  const bend = add(s.at[top], add(times(along, first * Math.cos(open)), times(bulge, first * Math.sin(open))));
  const upper = unit(sub(bend, s.at[top]));
  const lower = unit(sub(add(s.at[top], times(along, far)), bend));
  return bent(pose, s, end, upper, lower, times(bulge, -1));
}
// An arm or a leg whose two bones point these ways. `spare` says which way it folds when they are in one line.
function bent(pose, s, end, upper, lower, spare) {
  const leg = LEGS[end], [top, middle, , parent] = leg || ARMS[end];
  let off = sub(lower, times(upper, dot(lower, upper)));
  if (size(off) < 1e-5) off = sub(spare, times(upper, dot(spare, upper)));
  const z = times(unit(off), leg ? -1 : 1); // an elbow folds forward of the upper arm, a knee behind the thigh
  const y = times(upper, -1);
  const next = copy(pose);
  next.turn[top] = toTurn(mul(flipped(s.turn[parent]), fromAxes(cross(y, z), y, z)), Boolean(leg), pose.turn[top]);
  const angle = deg(Math.acos(clamp(dot(lower, upper), -1, 1)));
  next.turn[middle] = [tidy(leg ? angle : -angle), pose.turn[middle][1], 0];
  return next;
}
// Points an upper arm, a thigh, the upper body or the head at a spot in the room.
function aim(pose, part, target, [joint, rest] = AIMS[part]) {
  const s = solve(pose);
  const want = unit(sub(target, s.at[joint]));
  if (!size(want)) return pose;
  const world = mul(between(turned(s.turn[joint], rest), want), s.turn[joint]);
  const next = copy(pose);
  next.turn[joint] = toTurn(mul(flipped(s.turn[JOINTS[joint][0]]), world), THIGH.has(joint), pose.turn[joint]);
  return next;
}
const placed = p => p.map(n => Math.round(clamp(n, -4, 4) * 1000) / 1000 + 0);
// What dragging a part of a body to a spot does, in the body's own space. Always worked out from the pose the drag
// began with.
export function drag(pose, part, target) {
  if (ARMS[part] || LEGS[part]) return reach(pose, part, target);
  const s = solve(pose);
  if (part === 'base') return pose; // the whole person: that moves their place, not their body (see moved)
  if (part === 'hips') { // the hips move and the feet stay where they are: crouching and sitting are one drag
    let next = { ...copy(pose), at: placed(target) };
    for (const foot of ['lAnkle', 'rAnkle']) next = reach(next, foot, s.at[foot]);
    return next;
  }
  if (part === 'head') return aim(pose, part, add(target, sub(add(s.at.head, turned(s.turn.head, [0, size(HEAD.middle), 0])), PARTS.head.at(s)))); // the handle is the middle of the head; the neck is what turns
  return AIMS[part] ? aim(pose, part, target) : pose;
}
// ---------- one joint at a time ----------
// The bone a part swings: the joint it turns on, and the bone's far end while nothing is turned. An elbow swings the
// forearm and a knee the shin; the upper arm and the thigh stay where they are.
const SWING = {
  head: ['head', HEAD.middle], chest: ['chest', [0, .3, 0]],
  ...Object.fromEntries(['l', 'r'].flatMap(k => [['Shoulder', 'Elbow'], ['Elbow', 'Wrist'], ['Hip', 'Knee'], ['Knee', 'Ankle']].map(([joint, end]) => [k + joint, [k + joint, JOINTS[k + end][1]]]))),
};
export const swings = part => Object.hasOwn(SWING, part);
// Where a part is held while it is dragged, in the body's own space: the far end of the bone it swings, or the part itself.
export function gripOf(body, part) {
  const s = solve(body), bone = SWING[part];
  return bone ? add(s.at[bone[0]], turned(s.turn[bone[0]], bone[1])) : PARTS[part].at(s);
}
// Is the bone's end nearer to the camera than its joint? A bone flat across the picture swings the way the person
// faces: an arm lifts to the front.
export function towards(person, part, cam) {
  const put = putter(person.place), s = solve(person.body), joint = s.at[SWING[part][0]], end = gripOf(person.body, part);
  const nearer = dot(sub(put(joint), put(end)), cam.forward), long = size(sub(put(joint), put(end)));
  if (Math.abs(nearer) > .06 * long) return nearer > 0;
  return dot(sub(put([0, 0, 0]), put([0, 0, 1])), cam.forward) >= 0;
}
// Swings a part's bone so its end is under the spot (x, y) of the picture, as far as the bone goes. It moves on a
// ball around the joint, on the camera's side of it (near) or the far side, so the end stays under the pointer.
export function swing(person, part, cam, x, y, near) {
  const { body, place } = person, put = putter(place), s = solve(body), [joint, rest] = SWING[part];
  const middle = put(s.at[joint]), ray = unit(sub(inRoom(cam, x, y, 1), cam.from));
  const long = size(sub(put(gripOf(body, part)), middle));
  const closest = add(cam.from, times(ray, dot(sub(middle, cam.from), ray))), off = size(sub(closest, middle));
  const spot = unputter(place)(off < long ? add(closest, times(ray, (near ? -1 : 1) * Math.sqrt(long * long - off * off))) : closest);
  if (!/Elbow|Knee/.test(joint)) return aim(body, part, spot, [joint, unit(rest)]);
  const end = joint[0] + (joint.endsWith('Elbow') ? 'Wrist' : 'Ankle'), top = joint[0] + (joint.endsWith('Elbow') ? 'Shoulder' : 'Hip');
  const upper = unit(sub(s.at[joint], s.at[top])), lower = unit(sub(spot, s.at[joint]));
  if (!size(lower) || dot(upper, lower) < Math.cos(rad(162))) return body; // a forearm does not fold into the upper arm
  // In one line, it keeps folding the way it does now.
  return bent(body, s, end, upper, lower, turned(s.turn[top], [0, 0, joint.endsWith('Elbow') ? 1 : -1]));
}
// The turn rings of a part: which way each axis points in the body's space, as [{ axis: 0 | 1 | 2, along, name }].
export function ringsOf(body, part) {
  if (part === 'base') return [{ axis: 1, along: [0, 1, 0], name: 'Facing', sign: 1 }];
  if (!body.turn[part] || !PARTS[part].sliders) return [];
  const s = solve(body), parent = JOINTS[part][0], hinge = /Elbow|Knee/.test(part);
  return PARTS[part].sliders.map(([name, , , axis, sign]) => {
    const unitAxis = [0, 0, 0].with(axis, 1);
    return { axis, name, sign, along: turned(hinge && axis === 0 ? s.turn[parent] : s.turn[part], unitAxis) };
  });
}
// Where a part's rings are centred: the joint that turns.
export const pivotOf = (body, part) => { const s = solve(body); return part === 'base' ? PARTS.base.at(s) : s.at[part]; };
// Turns one joint about one of its own axes, by an angle from the pose the drag began with. It stops where the
// joint's own limits are.
export function turnedBy(body, part, axis, degrees) {
  const thigh = THIGH.has(part), start = body.turn[part];
  const limits = Object.fromEntries(PARTS[part].sliders.map(([, , , i, sign, lo, hi]) => [i, sign > 0 ? [lo, hi] : [-hi, -lo]]));
  const next = copy(body);
  if (/Elbow|Knee/.test(part)) { next.turn[part][axis] = tidy(clamp(start[axis] + degrees, ...limits[axis])); return next; }
  const spin = [rotX, rotY, rotZ][axis], own = fromTurn(start, thigh);
  const at = by => toTurn(mul(own, spin(rad(by))), thigh, start).map((n, i) => { // whole turns are left out: a joint reads -180 to 180
    const [lo, hi] = limits[i]; return hi - lo >= 360 ? tidy(n - 360 * Math.round(n / 360)) : n;
  });
  const fits = turn => turn.every((n, i) => n >= Math.min(limits[i][0], start[i]) - 1e-6 && n <= Math.max(limits[i][1], start[i]) + 1e-6);
  let good = degrees;
  if (!fits(at(degrees))) { // the last angle it can go to on the way there
    good = 0;
    for (let step = Math.sign(degrees); Math.abs(good + step) <= Math.abs(degrees) && fits(at(good + step));) good += step;
  }
  next.turn[part] = at(good);
  return next;
}
// Hands and feet that are kept still go back to where they were after something else moved, as near as they reach. A
// hand keeps the way it was turned too.
export const PINS = ['lWrist', 'rWrist', 'lAnkle', 'rAnkle'];
export function held(before, after, except) {
  const s = solve(before);
  let next = after;
  for (const end of before.pins || []) {
    if (end === except || size(sub(solve(next).at[end], s.at[end])) < .001) continue;
    next = reach(next, end, s.at[end]);
    if (ARMS[end]) next.turn[end] = toTurn(mul(flipped(solve(next).turn[ARMS[end][1]]), s.turn[end]), false, next.turn[end]);
  }
  return next;
}
export function pinned(body, end, on) {
  const pins = PINS.filter(name => (name === end ? on : body.pins?.includes(name)));
  const { pins: _, ...rest } = body;
  return pins.length ? { ...rest, pins } : rest;
}
// One slider of a part, read and written in the words on screen (forward, out, bent…).
export const sliderValue = (pose, part, i) => { const [, , , axis, sign] = PARTS[part].sliders[i]; return Math.round(pose.turn[part][axis] * sign) + 0; };
export function setSlider(pose, part, i, value) {
  const [, , , axis, sign, lo, hi] = PARTS[part].sliders[i];
  const next = copy(pose);
  next.turn[part][axis] = clamp(Number(value) || 0, lo, hi) * sign + 0;
  return next;
}
// Left becomes right, as in a mirror the person stands in: they stay where they are and keep facing the same way.
export function mirrored(pose) {
  const next = copy(pose);
  const other = name => (name[0] === 'l' ? `r${name.slice(1)}` : name[0] === 'r' ? `l${name.slice(1)}` : name);
  for (const name of TURNS) { const [x, y, z] = pose.turn[other(name)]; next.turn[name] = [x, -y + 0, -z + 0]; }
  next.at = [-pose.at[0] + 0, pose.at[1], pose.at[2]];
  next.hands = [pose.hands[1], pose.hands[0]];
  if (pose.pins) next.pins = PINS.filter(name => pose.pins.includes(other(name)));
  return next;
}

// ---------- people on a page ----------
const round3 = n => Math.round(n * 1000) / 1000 + 0;
export const PLACE = { far: 8, size: [.5, 1.5] }; // how far from the middle a person can stand, and how small or big they can be
// A person moved to stand at a spot on the floor, turned to face a way, or made another size.
export function moved(person, change) {
  const place = { ...person.place, ...change };
  return { ...person, place: { at: place.at.map((n, i) => round3(clamp(n, i === 1 ? 0 : -PLACE.far, i === 1 ? 3 : PLACE.far))), turn: round3((t => (t > 180 ? t - 360 : t))((place.turn % 360 + 360) % 360)), size: round3(clamp(place.size, ...PLACE.size)) } };
}
export const withPerson = (page, index, person) => ({ ...page, people: page.people.with(index, person) });
// The spots of a person that must be in the picture for all of them to show: joints, the top of the head, fingertips, soles.
function extent(person) {
  const s = solve(person.body), put = putter(person.place);
  return [...Object.values(s.at), add(s.at.head, turned(s.turn.head, [0, .31, 0])), add(s.at.lWrist, turned(s.turn.lWrist, [0, -.19, 0])), add(s.at.rWrist, turned(s.turn.rWrist, [0, -.19, 0])), add(s.at.lAnkle, [0, -.05, 0]), add(s.at.rAnkle, [0, -.05, 0])].map(put);
}
// The view that shows everyone whole (or just `only`, a list of people), with room around them: the nearest the
// camera can be, seen from the same side, with all of them in the picture. It looks at the middle of them, at
// their distance, and comes no nearer than a close-up may (zoom in from there).
export function fitted(page, size, only) {
  const [W, H] = size || FRAMES[page.frame], [around, raised] = page.view;
  const { right, up, forward } = camera(page, { size: [W, H], view: [around, raised, 1, 0, 0, 0] });
  // Everyone's outline against the middle of the room: [to the right, up, away from the camera].
  const spots = (only || page.people).flatMap(extent).map(p => { const c = sub(p, [0, .9, 0]); return [dot(c, right), dot(c, up), dot(c, forward)]; });
  const focal = H / 2 / Math.tan(FIELD / 2), wide = .84 * W / 2 / focal, high = .86 * H / 2 / focal;
  // A camera `back` along its line of sight sees a spot when the spot is no further off to the side than the
  // picture is wide at the spot's distance. Between what that leaves on each side is where the camera can be.
  const room = (axis, t, back) => [Math.max(...spots.map(p => p[axis] - (p[2] - back) * t)), Math.min(...spots.map(p => p[axis] + (p[2] - back) * t))];
  const nearest = (axis, t) => { const [low, most] = room(axis, t, 0); return (most - low) / (2 * t); };
  const fars = spots.map(p => p[2]), middle = (Math.min(...fars) + Math.max(...fars)) / 2;
  let back = Math.min(nearest(0, wide), nearest(1, high), Math.min(...fars) - .5);
  // The spot looked at stays in the middle of them (turning the view turns around them): for people far apart the
  // camera goes further back than zooming by hand does.
  const reach = clamp(middle - back, 4.2 / NEAREST, 4.2 / FAR);
  back = middle - reach;
  const between = ([low, most]) => (low + most) / 2;
  return { ...page, view: [around, raised, round3(4.2 / reach), round3(clamp(between(room(0, wide, back)), -PAN, PAN)), round3(clamp(between(room(1, high, back)), -PAN, PAN)), round3(clamp(-middle, -TOWARD, TOWARD))] };
}

// Whether the picture shows anyone at all: any part of a stick figure (zoomed in between two limbs, it is black).
export function anyoneShown(page, size) {
  const cam = camera(page, size && { size });
  return page.people.some(one => drawn(one.body, cam, putter(one.place)).seen);
}

// Whether anyone has a joint outside the picture.
export const cutOff = page => { const cam = camera(page); return page.people.some(person => drawn(person.body, cam, putter(person.place)).outside.length > 0); };
// Zooming keeps what is under the pointer (x, y on the picture) where it is. Up to NEAREST the camera moves, and
// any spot keeps its place. Past it the lens narrows, and the spot that stays is at the distance of the limb
// nearest the pointer: zoom in on a face and the face stays put. Zooming in first puts the spot looked at on that
// limb (the picture is the same: the camera is where it was), so the camera stops short of the person it zooms in
// on, wherever they stand, and turning the view afterwards turns around them.
export function zoomedAt(page, zoom, x, y) {
  // (zooming out by hand stops at ZOOM[0]; from a Fit that went further back, it can only come nearer)
  const old = page.view[2], next = clamp(zoom, Math.min(ZOOM[0], Math.max(FAR, old)), ZOOM[1]);
  if (next <= old) return zoomStep(page, page.view, next, x, y);
  const view = refocused(page, x, y);
  return zoomStep(page, view, view === page.view ? next : clamp(view[2] * next / old, Math.min(view[2], ZOOM[0]), ZOOM[1]), x, y);
}
// How far away the body at a spot of the picture is: the nearest spot of anyone's limbs on the picture.
export function depthAt(page, cam, x, y) {
  let near = null;
  for (const person of page.people) {
    const put = putter(person.place);
    for (const { a, b, r } of limbsOf(person.body)) {
      const p = onPicture(cam, put(a)), q = onPicture(cam, put(b));
      if (!p || !q) continue;
      const dx = q[0] - p[0], dy = q[1] - p[1], t = clamp(((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      const far = p[2] + (q[2] - p[2]) * t;
      // How far the pointer is from the limb's edge: 0 anywhere on it, so of two people one behind the other
      // the one in front is the one zoomed in on.
      const off = Math.max(0, Math.hypot(x - p[0] - dx * t, y - p[1] - dy * t) - r * person.place.size * cam.focal / far);
      if (!near || off < near[0] - 1e-9 || (off <= near[0] + 1e-9 && far < near[1])) near = [off, far];
    }
  }
  return near ? near[1] : null;
}
// The same picture, with the spot looked at put on the limb at (x, y).
function refocused(page, x, y) {
  const { view } = page;
  if (view[2] >= NEAREST) return view;
  const cam = camera(page), far = depthAt(page, cam, x, y);
  if (far === null) return view;
  const z = round3(clamp(4.2 / far, FAR, NEAREST));
  return [view[0], view[1], z, view[3] || 0, view[4] || 0, round3(clamp((view[5] || 0) + cam.reach - 4.2 / z, -TOWARD, TOWARD))];
}
function zoomStep(page, view, next, x, y) {
  const size = FRAMES[page.frame], pan = n => round3(clamp(n, -PAN, PAN));
  const step = (from, to) => {
    const [around, raised, old, across = 0, upward = 0, toward = 0] = from, cam = camera(page, { size, view: from });
    const metres = Math.max(old, to) > NEAREST ? (depthAt(page, cam, x, y) ?? cam.reach) / cam.focal * (1 - old / to) // the lens
      : (cam.reach - 4.2 / to) / cam.focal; // the camera moves: true for a spot at any distance
    return [around, raised, round3(to), pan(across + (x - cam.W / 2) * metres), pan(upward - (y - cam.H / 2) * metres), toward];
  };
  return (view[2] - NEAREST) * (next - NEAREST) < 0 ? step(step(view, NEAREST), next) : step(view, next);
}
// The zoom as the bar shows it, and exactly the zoom typed there: around the middle of the picture. Someone who
// came nearer is bigger, so the percentage counts from them; a hair's difference is left alone, so what you typed stays.
function counted(page) {
  const [W, H] = FRAMES[page.frame], view = refocused(page, W / 2, H / 2);
  return Math.abs(view[2] / page.view[2] - 1) > .04 ? view : page.view;
}
export const zoomOf = page => counted(page)[2];
export function zoomedTo(page, zoom) {
  const [W, H] = FRAMES[page.frame];
  return { ...page, view: zoomStep(page, counted(page), clamp(zoom, ...ZOOM), W / 2, H / 2) };
}
// One more person: a new one standing, or a copy of `like`, beside the others: on the right of the picture, or on
// the left when the room ends there, or in a gap between them (nobody is put on top of someone else).
export function addPerson(page, like) {
  if (page.people.length >= MOST_PEOPLE) return page;
  const cam = camera(page), along = unit([cam.right[0], 0, cam.right[2]]);
  const side = sign => page.people.reduce((a, b) => (dot(b.place.at, along) * sign > dot(a.place.at, along) * sign ? b : a));
  const person = like ? { body: copy(like.body), place: { ...like.place } } : { body: startingBody('standing'), place: HOME() };
  const apart = one => Math.min(...page.people.map(other => Math.hypot(one.place.at[0] - other.place.at[0], one.place.at[2] - other.place.at[2])));
  const steps = [...Array(MOST_PEOPLE)].flatMap((_, i) => [.75 * (i + 1), -.75 * (i + 1)]);
  const spots = [...steps.map(by => add(side(Math.sign(by)).place.at, times(along, by))), // beside the one at an end
    ...page.people.flatMap(other => steps.map(by => add(other.place.at, times(along, by))))]; // or beside anyone
  let best = null;
  for (const spot of spots) {
    const next = moved(person, { at: spot.with(1, person.place.at[1]) });
    if (!best || apart(next) > apart(best) + 1e-9) best = next;
    if (apart(best) >= .7) break;
  }
  return { ...page, people: [...page.people, best] };
}

// ---------- people as marks ----------
// A person on the picture as a flat mannequin: each limb [x1, y1, x2, y2, width] in picture pixels, the farthest
// first. Pose draws its faint bodies from this, and a person in a sketch is this, kept as fractions of its box.
// (limbsSeen says which part each one belongs to and how far away it is, too.)
export function limbsSeen(body, cam, put = p => p) {
  const k = size(sub(put([1, 0, 0]), put([0, 0, 0])));
  return limbsOf(body).map(({ a, b, r }, i) => {
    const p = onPicture(cam, put(a)), q = onPicture(cam, put(b));
    if (!p || !q) return null;
    const far = (p[2] + q[2]) / 2, limb = [p[0], p[1], q[0], q[1], 2 * r * k * cam.focal / far];
    return { far, limb, part: LIMB_PART[i] };
  }).filter(Boolean).sort((a, b) => b.far - a.far);
}
export const onPictureLimbs = (body, cam, put) => limbsSeen(body, cam, put).map(l => l.limb);
// Limbs in picture pixels, as a sketch keeps them: a box, and each limb as fractions of that box (x of its width, y
// and the limb's own width of its height). The box is the one around the limbs, or with `paper` ([W, H]) the part
// of it on the paper: a close-up is bigger than its paper, and its box is what you take hold of in Sketch. Limbs
// far off the paper are cut short there, so the numbers stay small.
export function asMark(limbs, paper) {
  if (paper) {
    const [W, H] = paper, far = 2 * Math.max(W, H);
    limbs = limbs.map(([x1, y1, x2, y2, wide]) => {
      let t0 = 0, t1 = 1;
      for (const [d, lo, hi] of [[x2 - x1, -far - x1, W + far - x1], [y2 - y1, -far - y1, H + far - y1]]) {
        if (Math.abs(d) < 1e-9) { if (lo > 0 || hi < 0) return null; continue; }
        const u = lo / d, v = hi / d;
        t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
      }
      return t0 > t1 ? null : [x1 + (x2 - x1) * t0, y1 + (y2 - y1) * t0, x1 + (x2 - x1) * t1, y1 + (y2 - y1) * t1, wide];
    }).filter(Boolean);
  }
  if (!limbs.length) return null;
  let left = Math.min(...limbs.flatMap(l => [l[0] - l[4] / 2, l[2] - l[4] / 2])), right = Math.max(...limbs.flatMap(l => [l[0] + l[4] / 2, l[2] + l[4] / 2]));
  let top = Math.min(...limbs.flatMap(l => [l[1] - l[4] / 2, l[3] - l[4] / 2])), bottom = Math.max(...limbs.flatMap(l => [l[1] + l[4] / 2, l[3] + l[4] / 2]));
  if (paper) {
    [left, right, top, bottom] = [Math.max(left, 0), Math.min(right, paper[0]), Math.max(top, 0), Math.min(bottom, paper[1])];
    if (right <= left || bottom <= top) return null; // none of them is on the paper
    const least = (a, b, most) => (b - a >= 48 ? [a, b] : [clamp((a + b) / 2 - 24, 0, most - 48), clamp((a + b) / 2 - 24, 0, most - 48) + 48]);
    [left, right] = least(left, right, paper[0]); [top, bottom] = least(top, bottom, paper[1]);
  }
  [left, top] = [Math.round(left), Math.round(top)];
  const w = Math.max(Math.round(right - left), 1), h = Math.max(Math.round(bottom - top), 1), part = n => Math.round(n * 10000) / 10000;
  return { x: left, y: top, w, h, limbs: limbs.map(l => [part((l[0] - left) / w), part((l[1] - top) / h), part((l[2] - left) / w), part((l[3] - top) / h), part(l[4] / h)]) };
}
// A person keeps their collection's visibility when sent to a sketch or added from its People palette.
const fromPose = (page, mark) => page.adult && mark ? { ...mark, adult: true } : mark;
// Everyone on a page as sketch marks, where they are in the pose picture, the farthest first (people wholly
// outside it are left out).
export function marksOf(page) {
  const cam = camera(page);
  return page.people.map(person => ({ put: putter(person.place), body: person.body }))
    .map(({ body, put }) => ({ far: drawn(body, cam, put), limbs: onPictureLimbs(body, cam, put) }))
    .filter(m => m.far.seen && m.limbs.length).sort((a, b) => b.far.far - a.far.far).map(m => fromPose(page, asMark(m.limbs, [cam.W, cam.H]))).filter(Boolean);
}
// Each person of a page whole, as a sketch mark, seen as the pose sees them: in the page's own order (Person 1 first).
export function figuresOf(page) {
  return page.people.map(person => {
    const put = putter(person.place);
    return fromPose(page, asMark(onPictureLimbs(person.body, camera(fitted(page, undefined, [person])), put)));
  });
}
// One body alone as a sketch mark, seen from in front and a little to one side (or from `around`, `raised`).
export function markOf(body, around = 0, raised = 4) {
  const page = fitted({ frame: 'portrait', view: [around, raised, 1, 0, 0], people: [{ body, place: HOME() }] });
  return asMark(onPictureLimbs(body, camera(page)));
}

// ---------- people from a photo ----------
// A photo is read by SAM 3D Body (lib/photo.js): 70 points of each person, in metres, x to the right of the photo, y
// down, z away from the camera. Here they become this figure: the same turns a person would make by hand, so a pose
// from a photo is edited like any other.
const SEEN = { nose: 0, lEar: 3, rEar: 4, lShoulder: 5, rShoulder: 6, lElbow: 7, rElbow: 8, lHip: 9, rHip: 10, lKnee: 11, rKnee: 12, lAnkle: 13, rAnkle: 14, lToe: 15, lHeel: 17, rToe: 18, rHeel: 20, rHand: 21, rWrist: 41, lHand: 42, lWrist: 62 };
const middle = (a, b) => times(add(a, b), .5);
// A frame from the way its x axis points and, as near as that allows, its y axis.
function frame(x, y) { const X = unit(x), Z = unit(cross(X, y)); return size(Z) ? fromAxes(X, cross(Z, X), Z) : null; }
// Which hand shape this is, from how far each fingertip is from the wrist (tip, two joints, knuckle for each finger).
function handShape(points, from) {
  const wrist = points[from + 20], open = [1, 2, 3, 4].map(f => {
    const knuckle = points[from + f * 4 + 3], tip = points[from + f * 4];
    return size(sub(tip, wrist)) / Math.max(size(sub(knuckle, wrist)), 1e-6);
  });
  const rest = (open[1] + open[2] + open[3]) / 3;
  if (rest < 1.25) return open[0] > 1.55 ? 'point' : 'fist';
  return rest > 1.75 && open[0] > 1.7 ? 'open' : 'relaxed';
}
// One person's points as a body that stands at the middle of the room, and which way they face and how big they are.
export function bodyFromPhoto(points) {
  const at = name => { const [x, y, z] = points[SEEN[name]]; return [x, -y, -z]; }; // our way round: y up, z towards the camera
  const hips = middle(at('lHip'), at('rHip')), neck = middle(at('lShoulder'), at('rShoulder'));
  const spine = sub(neck, hips), across = sub(at('lHip'), at('rHip'));
  const pelvis = frame(across, spine);
  if (!pelvis) return null;
  // The way they face goes to their place; the body keeps the rest.
  const front = [pelvis[2], 0, pelvis[8]], facing = size(front) > .35 ? deg(Math.atan2(front[0], front[2])) : 0;
  const home = rotY(rad(-facing)), here = v => turned(home, v), spot = name => here(at(name));
  let body = { ...newPose('portrait').people[0].body, seat: false };
  body = copy(body);
  const put = (joint, world, parent) => { body.turn[joint] = toTurn(mul(flipped(parent), world), THIGH.has(joint)); };
  const none = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  put('hips', mul(home, pelvis), none);
  const chest = frame(here(sub(at('lShoulder'), at('rShoulder'))), here(spine));
  if (chest) put('chest', chest, solve(body).turn.hips);
  // The head: its ears give left and right, the nose the way it looks. (The nose sits a little under the ears here too.)
  const ears = sub(spot('lEar'), spot('rEar')), look = sub(spot('nose'), middle(spot('lEar'), spot('rEar')));
  const X = unit(ears), Z = unit(sub(look, times(X, dot(look, X))));
  if (size(X) && size(Z)) {
    const tilt = rotX(-Math.atan2(HEAD.lEar[1] - HEAD.nose[1], HEAD.nose[2] - HEAD.lEar[2]));
    put('head', mul(fromAxes(X, cross(Z, X), Z), tilt), solve(body).turn.chest);
  }
  for (const k of ['l', 'r']) {
    for (const [end, top, mid] of [['Wrist', 'Shoulder', 'Elbow'], ['Ankle', 'Hip', 'Knee']]) {
      const upper = unit(sub(spot(k + mid), spot(k + top))), lower = unit(sub(spot(k + end), spot(k + mid)));
      if (!size(upper) || !size(lower)) continue;
      const s = solve(body), leg = end === 'Ankle';
      // A straight leg turns its knee the way its foot points; a straight arm folds to the front of the chest.
      const spare = leg ? times(sub(spot(`${k}Toe`), spot(`${k}Heel`)), -1) : turned(s.turn.chest, [0, 0, 1]);
      let away = sub(lower, times(upper, dot(lower, upper)));
      if (size(away) < .12) away = sub(spare, times(upper, dot(spare, upper))); // (nearly straight: its few degrees say nothing)
      const bend = clamp(Math.acos(clamp(dot(upper, lower), -1, 1)), 0, rad(160));
      const fold = size(away) > 1e-6 ? unit(away) : unit(spare);
      body = bent(body, s, k + end, upper, add(times(upper, Math.cos(bend)), times(fold, Math.sin(bend))), spare);
    }
    // The hand: along its middle finger's knuckle, with the first finger on the thumb's side.
    const from = SEEN[`${k}Hand`], knuckle = f => here((([x, y, z]) => [x, -y, -z])(points[from + f * 4 + 3]));
    const y = unit(sub(spot(`${k}Wrist`), knuckle(2))), side = sub(knuckle(1), knuckle(4));
    const z = unit(sub(side, times(y, dot(side, y))));
    if (size(y) && size(z)) {
      const own = toTurn(mul(flipped(solve(body).turn[`${k}Elbow`]), fromAxes(cross(y, z), y, z)), false);
      body.turn[`${k}Wrist`] = own.map((n, i) => { const row = PARTS[`${k}Wrist`].sliders.find(r => r[3] === i), most = Math.max(-row[5], row[6]); return clamp(n, -most, most); });
    }
  }
  body.hands = ['l', 'r'].map(k => handShape(points, SEEN[`${k}Hand`]));
  // How big they are: their long bones against this figure's.
  const s = solve(body), bones = [['Shoulder', 'Elbow'], ['Elbow', 'Wrist'], ['Hip', 'Knee'], ['Knee', 'Ankle']].flatMap(([a, b]) => ['l', 'r'].map(k => [k + a, k + b]));
  const theirs = bones.reduce((sum, [a, b]) => sum + size(sub(at(a), at(b))), 0), ours = bones.reduce((sum, [a, b]) => sum + size(sub(s.at[a], s.at[b])), 0);
  // The lowest part of them stands on the floor.
  const low = Math.min(...limbsOf(body).map(({ a, b, r }) => Math.min(a[1], b[1]) - r));
  body.at = [0, clamp(body.at[1] - low, 0, 4), 0].map(n => Math.round(n * 1000) / 1000 + 0);
  return { body, facing: Math.round(facing * 10) / 10 + 0, size: clamp(theirs / ours, ...PLACE.size) };
}
// Everyone in a photo as a page: people: [{ points, camera: where the camera has them ([x, y, z], added to the
// points), flat: their points on the photo }], size: the photo's [W, H]. They stand as far apart as they did, and the
// view is moved until they are where they were in the photo.
export function pageFromPhoto(people, [W, H], floor = true) {
  const shape = Object.entries(FRAMES).map(([id, [w, h]]) => [Math.abs(Math.log(w / h / (W / H))), id]).sort((a, b) => a[0] - b[0])[0][1];
  const found = people.map(one => ({ one, made: bodyFromPhoto(one.points) })).filter(f => f.made).slice(0, MOST_PEOPLE);
  if (!found.length) return null;
  const spots = found.map(({ one }) => { const m = middle(one.points[SEEN.lHip], one.points[SEEN.rHip]); return [m[0] + one.camera[0], -(m[2] + one.camera[2])]; });
  const centre = [0, 1].map(i => (Math.min(...spots.map(p => p[i])) + Math.max(...spots.map(p => p[i]))) / 2);
  const list = found.map(({ made }, i) => moved({ body: made.body, place: HOME() }, { at: [spots[i][0] - centre[0], 0, spots[i][1] - centre[1]], turn: made.facing, size: made.size }));
  // Feet at different heights in the photo (someone on a step, or mid-jump) stay so: the lowest is the floor.
  const lows = found.map(({ one }) => -Math.max(...one.points.slice(0, 21).map(p => p[1])) - one.camera[1]), floorAt = Math.min(...lows);
  let page = { rig: RIG, frame: shape, view: [0, 0, 1, 0, 0, 0], floor, people: list.map((person, i) => (lows[i] - floorAt > .15 ? moved(person, { at: person.place.at.with(1, lows[i] - floorAt) }) : person)) };
  page = fitted(page);
  // Where each joint was on the photo, on a picture of this shape (the photo is covered, so its middle stays).
  const [w, h] = FRAMES[shape], k = Math.max(w / W, h / H), names = ['lShoulder', 'rShoulder', 'lElbow', 'rElbow', 'lWrist', 'rWrist', 'lHip', 'rHip', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle'];
  const goal = found.flatMap(({ one }) => names.map(n => [w / 2 + (one.flat[SEEN[n]][0] - W / 2) * k, h / 2 + (one.flat[SEEN[n]][1] - H / 2) * k]));
  const mean = list => [0, 1].map(i => list.reduce((sum, p) => sum + p[i], 0) / list.length);
  const wide = (list, m) => Math.sqrt(list.reduce((sum, p) => sum + (p[0] - m[0]) ** 2 + (p[1] - m[1]) ** 2, 0) / list.length);
  for (let i = 0; i < 12; i++) {
    const cam = camera(page), now = page.people.flatMap(person => { const s = solve(person.body), put = putter(person.place); return names.map(n => onPicture(cam, put(s.at[n]))); });
    if (now.some(p => !p)) break;
    const a = mean(now), b = mean(goal), by = wide(goal, b) / Math.max(wide(now, a), 1), metre = cam.reach / cam.focal;
    const [around, raised, zoom, x = 0, y = 0, toward = 0] = page.view, next = clamp(zoom * by, ...ZOOM);
    page = { ...page, view: [around, raised, round3(next), round3(clamp(x + (a[0] - w / 2 - (b[0] - w / 2) / by) * metre, -PAN, PAN)), round3(clamp(y - (a[1] - h / 2 - (b[1] - h / 2) / by) * metre, -PAN, PAN)), toward] };
  }
  return page;
}

// ---------- the pose in words ----------
// A short line a prompt can carry ("sitting with legs crossed, right arm raised, seen from the side"): the model
// follows the picture better when the words agree with it. Left and right are the person's own.
// What one body is doing, whatever the camera: measured in the body's own space.
function doing(body) {
  const s = solve(body);
  const local = p => turned(flipped(s.turn.hips), sub(p, s.at.hips)); // against the hips
  const up = turned(s.turn.chest, [0, 1, 0])[1];
  const low = k => s.at[`${k}Knee`][1] < .2 && Math.abs(body.turn[`${k}Knee`][0]) > 55;
  const level = k => Math.abs(local(s.at[`${k}Knee`])[1] - local(s.at[`${k}Hip`])[1]) < .2 && local(s.at[`${k}Knee`])[2] > .25;
  const words = []; // the legs first: what they are doing, then a knee raised
  let standing = false, plain = ''; // plain: what to call it when the legs are not in the picture
  const flat = up < .45 && turned(s.turn.hips, [0, 1, 0])[1] < .45;
  if (flat) words.push('lying down');
  else if (low('l') && low('r')) words.push('kneeling');
  else if (low('l') || low('r')) words.push('kneeling on one knee');
  else if (level('l') && level('r') && s.at.hips[1] < .8) {
    const crossed = local(s.at.lKnee)[0] - local(s.at.rKnee)[0] < .1 || local(s.at.lAnkle)[0] < local(s.at.rAnkle)[0];
    words.push(crossed ? 'sitting with legs crossed' : 'sitting');
    plain = 'sitting';
  } else if (s.at.hips[1] < .7 && body.turn.lKnee[0] > 70 && body.turn.rKnee[0] > 70) words.push('crouching');
  else {
    standing = true;
    plain = 'standing';
    const stride = Math.abs(local(s.at.lAnkle)[2] - local(s.at.rAnkle)[2]);
    words.push(stride > .32 && !level('l') && !level('r') ? 'walking, mid-stride' : 'standing');
    for (const [k, word] of [['l', 'left'], ['r', 'right']]) if (level(k) || local(s.at[`${k}Knee`])[1] > -.3) words.push(`${word} knee raised`);
  }
  const legs = [...words];
  const arms = [['l', 'left'], ['r', 'right']].map(([k, word]) => {
    const wrist = sub(s.at[`${k}Wrist`], s.at[`${k}Shoulder`]), mine = turned(flipped(s.turn.chest), wrist);
    const hip = size(sub(s.at[`${k}Wrist`], s.at[`${k}Hip`]));
    if (wrist[1] > .12) return [word, 'raised'];
    if (standing && hip < .22 && Math.abs(body.turn[`${k}Elbow`][0]) > 55) return [word, 'hand on the hip'];
    if (Math.abs(wrist[1]) <= .16 && Math.abs(mine[0]) > .38) return [word, 'out to the side'];
    if (wrist[1] > -.2 && mine[2] > .36) return [word, 'reaching forward'];
    return null;
  }).filter(Boolean);
  const bending = !flat && up < .6 && dot(turned(s.turn.chest, [0, 1, 0]), turned(s.turn.hips, [0, 0, 1])) > .5;
  // The words for all of the body, or with `inside` (which of the 18 points the picture holds) for what it shows:
  // a close-up of a face says nothing of the legs, which would ask for them.
  const said = inside => {
    const any = (...list) => !inside || list.some(i => inside[i]);
    const out = flat ? ['lying down'] : any(9, 12, 10, 13) ? [...legs] : any(8, 11) && plain ? [plain] : [];
    const seen = arms.filter(([word]) => (word === 'left' ? any(6, 7) : any(3, 4)));
    if (seen.length === 2 && seen[0][1] === seen[1][1]) out.push(seen[0][1] === 'hand on the hip' ? 'hands on the hips' : `both arms ${seen[0][1]}`);
    else for (const [word, what] of seen) out.push(what === 'hand on the hip' ? `${word} hand on the hip` : `${word} arm ${what}`);
    if (bending && any(2, 5) && any(8, 11)) out.push('bending forward');
    return out;
  };
  return { said, flat, ahead: turned(s.turn.hips, [0, 0, 1]) };
}
export const bodyWords = body => doing(body).said().join(', ');
// Which way a person faces the camera.
function facing(ahead, put, cam) {
  const turnedTo = sub(put(ahead), put([0, 0, 0])), flatly = unit([turnedTo[0], 0, turnedTo[2]]);
  const seen = -dot(flatly, unit([cam.forward[0], 0, cam.forward[2]]));
  return seen > .8 ? 'facing the camera' : seen > .3 ? 'in three-quarter view' : seen > -.3 ? 'seen from the side' : seen > -.8 ? 'seen from behind, in three-quarter view' : 'seen from behind';
}
// How much of a person the picture shows, when it is not all of them: what a close-up is called.
function framing(found, cam) {
  const any = (...list) => list.some(i => found.inside[i]);
  const head = any(0, 14, 15, 16, 17), shoulders = any(2, 5), hips = any(8, 11), knees = any(9, 12), feet = any(10, 13);
  if (feet && (head || shoulders)) return ''; // all of them, or near enough
  if (head) {
    if (knees) return 'from the knees up';
    if (hips) return 'from the hips up';
    if (!shoulders) return found.face ? 'close-up of the face' : 'close-up of the head';
    const [top, bottom] = found.spine; // how far down the body the picture's lower edge comes
    return top && bottom && (cam.H - top[1]) / Math.max(bottom[1] - top[1], 1) > .45 ? 'from the waist up' : 'head and shoulders';
  }
  if (shoulders || hips) return feet || knees ? 'from the shoulders down' : 'close-up of the body';
  if (feet) return knees ? 'close-up of the legs' : 'close-up of the feet';
  if (knees) return 'close-up of the legs';
  if (any(4, 7)) return 'close-up of the hands';
  const shows = (...list) => found.across.some(([a, b]) => list.includes(a) && list.includes(b)); // no joint: the limb that crosses
  return shows(8, 9, 10) || shows(11, 12, 13) ? 'close-up of the legs' : shows(2, 3, 4) || shows(5, 6, 7) ? 'close-up of the arms' : shows(1, 2, 5, 8, 11) ? 'close-up of the body' : 'close-up';
}
const COUNT = ['', 'one person', 'two people', 'three people', 'four people', 'five people', 'six people'];
export function inWords(page) {
  const cam = camera(page);
  const all = page.people.map(person => {
    const put = putter(person.place), found = drawn(person.body, cam, put), { said, flat, ahead } = doing(person.body);
    const spot = onPicture(cam, put(solve(person.body).at.chest));
    return { found, x: spot ? spot[0] : 0, pose: [...said(found.inside), ...(flat ? [] : [facing(ahead, put, cam)])].join(', '), framing: framing(found, cam) };
  }).filter(p => p.found.seen).sort((a, b) => a.x - b.x);
  if (!all.length) return '';
  if (all.length === 1) return [all[0].pose, all[0].framing].filter(Boolean).join(', ');
  const where = all.length === 2 ? ['on the left', 'on the right'] : ['on the left', 'in the middle', 'on the right'];
  const told = all.length <= 3 ? all : all.slice(0, 3);
  const same = all.every(p => p.framing === all[0].framing);
  const lines = told.map((p, i) => `${all.length <= 3 ? where[i] : ['first', 'second', 'third'][i]}, ${[p.pose, same ? '' : p.framing].filter(Boolean).join(', ')}`);
  const more = all.length - told.length;
  return `${COUNT[all.length]}${all.length > 3 ? ', from left to right' : ''}: ${lines.join('; ')}${more ? `; and ${more === 1 ? 'one more' : `${COUNT[more].split(' ')[0]} more`}` : ''}${same && all[0].framing ? `; ${all.length === 2 ? 'both' : 'all'} ${all[0].framing}` : ''}`;
}

// ---------- the poses to start from ----------
const still = () => Object.fromEntries(TURNS.map(name => [name, [0, 0, 0]]));
// Friendly values in, the figure's own turns out: arm [forward, out, elbow bend], leg [forward, out, knee bend].
function build(height, { arms = [[0, 8, 12], [0, 8, 12]], legs = [[0, 3, 0], [0, 3, 0]], chest = [0, 0, 0], head = [0, 0, 0], hands = ['relaxed', 'relaxed'], then = [] } = {}) {
  let pose = { at: [0, height, 0], turn: still(), hands };
  [['l', 1], ['r', -1]].forEach(([k, side], i) => {
    pose.turn[`${k}Shoulder`] = [-arms[i][0], 0, side * arms[i][1]];
    pose.turn[`${k}Elbow`] = [-arms[i][2], 0, 0];
    pose.turn[`${k}Hip`] = [-legs[i][0], 0, side * legs[i][1]];
    pose.turn[`${k}Knee`] = [legs[i][2], 0, 0];
  });
  pose.turn.chest = chest;
  pose.turn.head = head;
  for (const [end, spot] of then) pose = reach(pose, end, spot); // hands and feet put where they belong
  return pose;
}
export { build as buildBody };
const SEATED = SEAT.top + .08;
export const PRESETS = {
  standing: ['Standing', () => build(STANDING_HEIGHT)],
  sitting: ['Sitting', () => ({ ...build(SEATED, { legs: [[88, 5, 88], [88, 5, 88]], arms: [[28, 6, 55], [28, 6, 55]] }), seat: true })],
  crossed: ['Legs crossed', () => ({ ...build(SEATED, {
    legs: [[102, -17, 60], [88, 2, 88]], arms: [[30, 4, 50], [30, 4, 50]],
    then: [['lWrist', [.02, SEATED + .16, .4]], ['rWrist', [-.07, SEATED + .13, .43]]],
  }), seat: true })],
  // Rest the round knees and the tips of both feet on the same floor.
  kneeling: ['Kneeling', () => build(.575, { legs: [[0, 4, 104.4], [0, 4, 104.4]], arms: [[8, 6, 25], [8, 6, 25]] })],
  walking: ['Walking', () => build(.9, { legs: [[26, 2, 8], [-20, 2, 28]], arms: [[-22, 6, 18], [26, 6, 28]] })],
  reaching: ['Reaching', () => build(STANDING_HEIGHT, { arms: [[0, 8, 12], [112, 12, 6]], chest: [6, 0, 0], head: [-8, 0, 0], hands: ['relaxed', 'open'] })],
  hips: ['Hands on hips', () => build(STANDING_HEIGHT, {
    legs: [[0, 7, 0], [0, 7, 0]], hands: ['fist', 'fist'],
    then: [['lWrist', [.21, STANDING_HEIGHT + .06, .03]], ['rWrist', [-.21, STANDING_HEIGHT + .06, .03]]],
  })],
  waving: ['Waving', () => build(STANDING_HEIGHT, { hands: ['relaxed', 'open'], then: [['rWrist', [-.42, 1.74, .1]]] })],
};
// The body of a starting pose. A seated one brings its seat. (No minus zero: a saved pose reads back as it was.)
export function startingBody(id) {
  const made = PRESETS[id][1](), plain = list => list.map(n => n + 0);
  return { at: plain(made.at), turn: Object.fromEntries(Object.entries(made.turn).map(([name, turn]) => [name, plain(turn)])), hands: made.hands, seat: Boolean(made.seat) };
}
// A person given a starting pose: they stay where they stand and keep facing the way they faced.
export const startFrom = (person, id) => ({ ...person, body: startingBody(id) });
// A new pose: one person standing, seen from the front and a little above, with the floor shown.
export const newPose = (frame = 'portrait') => fitted({ rig: RIG, frame, view: [0, 4, 1, 0, 0], floor: true, people: [{ body: startingBody('standing'), place: HOME() }] });

// A pose saved before there could be several people (rig 1: one figure, its place and its pose in one) as it is
// kept now. Where it stood and which way it faced become its place; the picture it makes is the same.
export function upgraded(page) {
  if (!page || page.rig !== 1 || !Array.isArray(page.at) || !Array.isArray(page.turn?.hips) || page.at.length !== 3 || page.turn.hips.length !== 3 || ![...page.at, ...page.turn.hips].every(Number.isFinite)) return page;
  const { frame, view, floor, seat, at, turn, hands } = page;
  const M = fromTurn(turn.hips), ahead = turned(M, [0, 0, 1]);
  const heading = Math.hypot(ahead[0], ahead[2]) < .5 ? 0 : Math.round(deg(Math.atan2(ahead[0], ahead[2])) * 100) / 100 + 0; // lying down: no way they face
  // (the same turn, each angle brought within half a turn: an old pose turned round many times stays in range)
  const hips = heading ? toTurn(mul(rotY(rad(-heading)), M), false, [turn.hips[0], turn.hips[1] - heading, turn.hips[2]]).map(n => round3(n - 360 * Math.round(n / 360))) : turn.hips;
  return { rig: RIG, frame, view, floor, people: [{ body: { at: [0, at[1], 0], turn: { ...turn, hips }, hands, seat: Boolean(seat) }, place: { at: [round3(at[0]), 0, round3(at[2])], turn: heading, size: 1 } }] };
}
