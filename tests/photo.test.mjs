import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { arrays, FILES, graph, needs, peopleIn, read, thingsIn } from '../lib/photo.js';
import { leftBehind } from '../public/from-photo.js';
import { linesOf } from '../public/photo-lines.js';
import { HOME, camera, pageFromPhoto, onPicture, putter, solve } from '../public/pose-figure.js';
import { validPosebook } from '../lib/poses.js';

const info = (files = {}) => ({
  ...Object.fromEntries(['LoadImage', 'PreviewAny', 'RTDETR_detect', 'SAM3DBody_Predict', 'MoGeInference', 'MoGeGeometryToFOV'].map(n => [n, {}])),
  UNETLoader: { input: { required: { unet_name: [files.things || []] } } },
  SAM3DBody_Loader: { input: { required: { model_file: ['COMBO', { options: files.body || [] }] } } },
  LoadMoGeModel: { input: { required: { model_name: ['COMBO', { options: files.room || [] }] } } },
});
test('a photo needs three files, or a newer ComfyUI, and says which', () => {
  assert.equal(needs({}).old, true);
  assert.deepEqual(needs(info()).missing.map(f => f.name), Object.values(FILES).map(f => f.name));
  const all = info({ things: [`detect/${FILES.things.name}`], body: [FILES.body.name], room: [FILES.room.name] });
  assert.deepEqual(needs(all), { old: false, missing: [] });
  assert.equal(graph(all, 'a.jpg')[2].inputs.unet_name, `detect/${FILES.things.name}`, 'a file in a folder of its own is found');
});
test('the answer is read from the text it comes as', () => {
  assert.deepEqual(arrays("{'a': array([[ 1.  , -2.5e-01],\n   [ 0. ,  3.]], dtype=float32), 'b': array([1.])}", 'a'), [[[1, -.25], [0, 3]]]);
  assert.deepEqual(peopleIn("{'pred_keypoints_3d': array([[1., 2., 3.]]), 'pred_keypoints_2d': array([[1., 2.]]), 'pred_cam_t': array([0., 0., 1.])}"), [], 'an answer that is not whole is left out');
  assert.deepEqual(thingsIn('[[{"x":1.4,"y":2,"width":3,"height":4,"label":"chair","score":0.912}]]'), [{ name: 'chair', score: .91, box: [1, 2, 3, 4] }]);
  assert.deepEqual(thingsIn('nonsense'), []);
});
// Someone as the photo model gives them: this figure's own joints, in the photo's way round.
function photographed(turn, [x, z], W, H, f) {
  const page = { people: [] }, body = { at: [0, .97, 0], hands: ['relaxed', 'relaxed'], turn: { ...Object.fromEntries(['hips', 'chest', 'head', 'lShoulder', 'lElbow', 'lWrist', 'rShoulder', 'rElbow', 'rWrist', 'lHip', 'lKnee', 'rHip', 'rKnee'].map(n => [n, [0, 0, 0]])), ...turn } };
  const at = solve(body).at, points = Array.from({ length: 70 }, () => [0, 0, 0]), set = (i, [a, b, c]) => { points[i] = [a, -b, -c]; };
  for (const [i, name] of Object.entries({ 5: 'lShoulder', 6: 'rShoulder', 7: 'lElbow', 8: 'rElbow', 9: 'lHip', 10: 'rHip', 11: 'lKnee', 12: 'rKnee', 13: 'lAnkle', 14: 'rAnkle', 41: 'rWrist', 62: 'lWrist' })) set(i, at[name]);
  const h = at.head;
  set(0, [h[0], h[1] + .165, h[2] + .105]); set(3, [h[0] + .08, h[1] + .185, h[2] + .005]); set(4, [h[0] - .08, h[1] + .185, h[2] + .005]);
  for (const [i, k, dz] of [[15, 'lAnkle', .15], [17, 'lAnkle', -.05], [18, 'rAnkle', .15], [20, 'rAnkle', -.05]]) set(i, [at[k][0], at[k][1] - .05, at[k][2] + dz]);
  for (const [from, k] of [[21, 'rWrist'], [42, 'lWrist']]) for (let finger = 0; finger < 5; finger++) for (let j = 0; j < 4; j++) set(from + finger * 4 + j, [at[k][0], at[k][1] - .09 - (3 - j) * .025, at[k][2] + .045 - finger * .018]);
  const camera = [x, 1, z];
  return { body, page, points, camera, flat: points.map(p => [W / 2 + f * (p[0] + camera[0]) / (p[2] + camera[2]), H / 2 + f * (p[1] + camera[1]) / (p[2] + camera[2])]) };
}
test('people in a photo become this figure: the same pose, side by side, where the photo had them', () => {
  const W = 1200, H = 800;
  const one = photographed({ lShoulder: [-60, 0, 20], lElbow: [-70, 0, 0], rHip: [-80, 0, 0], rKnee: [85, 0, 0] }, [-.6, 5], W, H, 1100), two = photographed({ rShoulder: [0, 0, -90] }, [.6, 5.5], W, H, 1100);
  const page = pageFromPhoto([one, two], [W, H]);
  assert(validPosebook({ pages: [page], current: 0, revision: '' }), 'it can be saved');
  assert.equal(page.frame, 'landscape');
  assert(Math.abs(page.people[1].place.at[0] - page.people[0].place.at[0] - 1.2) < .05 && page.people[0].place.at[2] > page.people[1].place.at[2], 'as far apart as they stood');
  const far = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));
  [one, two].forEach((was, i) => {
    const a = solve(was.body).at, b = solve(page.people[i].body).at;
    for (const [from, to] of [['lShoulder', 'lElbow'], ['lElbow', 'lWrist'], ['rShoulder', 'rWrist'], ['rHip', 'rKnee'], ['rKnee', 'rAnkle'], ['hips', 'head']]) {
      assert(far(a[to].map((n, k) => n - a[from][k]), b[to].map((n, k) => n - b[from][k])) < .03, `person ${i + 1}: ${from} to ${to}`);
    }
    const cam = camera(page), k = 1248 / W, seen = onPicture(cam, putter(page.people[i].place)(b.lShoulder));
    assert(Math.hypot(seen[0] - 624 - (was.flat[5][0] - W / 2) * k, seen[1] - 416 - (was.flat[5][1] - H / 2) * k) < 25, `person ${i + 1} is where the photo had them`);
  });
  assert.equal(pageFromPhoto([], [W, H]), null);
  assert(HOME());
});
test('a photo becomes pen lines: a square gives its outline, a plain wall gives none', () => {
  const W = 120, H = 100, data = new Uint8ClampedArray(W * H * 4).fill(255);
  assert.deepEqual(linesOf({ data, width: W, height: H }), []);
  for (let y = 30; y < 70; y++) for (let x = 40; x < 90; x++) data.set([30, 60, 90, 255], (y * W + x) * 4);
  const lines = linesOf({ data, width: W, height: H }), all = lines.flatMap(l => l.points);
  assert(lines.length >= 1 && lines.length <= 4, `${lines.length} strokes`);
  assert(all.every(([x, y]) => Math.min(Math.abs(x - 40), Math.abs(x - 90), Math.abs(y - 30), Math.abs(y - 70)) < 3), 'along its edges');
});
test('a photo ComfyUI keeps because its folder was not found is told, by name', async () => {
  const inputs = [], all = info({ things: [FILES.things.name], body: [FILES.body.name], room: [FILES.room.name] });
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c.toString('latin1');
    const json = data => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.url === '/upload/image') { inputs.push(/filename="([^"]+)"/.exec(raw)[1]); return json({ name: inputs.at(-1), subfolder: '', type: 'input' }); }
    if (req.url === '/object_info/LoadImage') return json({ LoadImage: { input: { required: { image: [inputs] } } } });
    if (req.url === '/object_info') return json(all);
    if (req.url === '/prompt') return json({ prompt_id: 'a' });
    json({ a: { outputs: { 4: { text: ['[[]]'] }, 8: { text: ['50'] } }, status: { status_str: 'success', completed: true } } });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${server.address().port}`, photo = { buffer: Buffer.from('x'), mime: 'image/png' };
    const left = await read(url, photo, async () => {});
    assert.equal(left.kept, inputs[0]);
    assert(leftBehind(left).includes(inputs[0]));
    const clean = await read(url, photo, async () => { inputs.length = 0; });
    assert.equal(clean.kept, undefined);
    assert.equal(leftBehind(clean), '');
  } finally { server.close(); }
});
