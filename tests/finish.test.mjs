// Finish a picture (lib/finish.js) against a stand-in for ComfyUI, on a throwaway data folder: what it is asked, what
// comes of it, and that the original is never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startMockComfy } from './mock-comfyui.mjs';

const data = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-finish-'));
process.env.PROMPT_MAKER_DATA = data;
const { buildPrompt } = await import('../lib/workflows.js');
const store = await import('../lib/store.js'), finish = await import('../lib/finish.js'), comfy = await import('../lib/comfy.js'), { decode, encode } = await import('../lib/png.js');
await store.init();
const picture = (width, height, paint) => { const d = new Uint8ClampedArray(width * height * 4); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) d.set([...paint(x, y), 255], (y * width + x) * 4); return { width, height, data: d, keep: [] }; };
const W = 640, H = 480, original = await encode(picture(W, H, (x, y) => [x % 256, y % 256, 90]));
const mock = startMockComfy(5651, { png: original }), base = 'http://127.0.0.1:5651';
await mock.start();
test.after(async () => { await mock.stop(); await fs.rm(data, { recursive: true, force: true }); });

const flow = JSON.parse(await fs.readFile(path.join(import.meta.dirname, '..', 'workflows', 'z-image-turbo', (await fs.readdir(path.join(import.meta.dirname, '..', 'workflows', 'z-image-turbo')))[0]), 'utf8'));
const own = { ...flow, id: 'own', name: 'Mine' }, refused = { id: 'no', name: 'Two rounds', prompt: { ...flow.prompt, extra: Object.values(flow.prompt).find(n => n.class_type === 'KSampler') } }, asked = [], forgotten = [];
const edits = { ...JSON.parse(await fs.readFile(path.join(import.meta.dirname, '..', 'workflows', 'qwen-image-edit', 'image-edit.json'), 'utf8')), id: 'edits', name: 'Edits' };
let url = base;
const two = { ...edits, id: 'two', name: 'Two pictures' }; // (an editor that insists on a second picture)
let cant = new Set(), lacks = async () => ({ missing: [], nodes: [] }), near = true, others = [], hold = async () => {};
finish.setUp({
  settings: async () => ({ comfyUrl: url }), workflows: async () => { await hold(); return [refused, own, edits, ...others]; }, info: () => comfy.objectInfo(base, { fresh: true }), gpu: async () => () => {}, lead: async () => '',
  graph: async (w, { words, seed, image }) => { asked.push({ words, seed }); if (w === two) return structuredClone(w.prompt); if (w === edits) return buildPrompt({ ...w, overrides: {} }, { text: words, seed, imageNames: [image] }).prompt; const p = structuredClone(w.prompt); for (const n of Object.values(p)) if (n.class_type === 'CLIPTextEncode') n.inputs.text = words; return p; },
  cant: async () => cant, lacks: async w => lacks(w), near: () => near,
  forget: async (s, id, inputs) => { forgotten.push(...inputs); },
});
const files = async () => (await fs.readdir(path.join(data, 'finish'))).filter(n => !n.endsWith('.json')).sort();
let n = 0;
async function start(workflowId = 'own') {
  await store.deleteAllHistory();
  for (const name of await fs.readdir(path.join(data, 'finish'))) await fs.rm(path.join(data, 'finish', name));
  const id = `r${++n}`, entry = await store.addHistory({ theme: 'x', createdAt: '2026-01-01', variations: [{ versions: [{ text: 'a hand on a table', createdAt: 'x' }], renders: [{ id, createdAt: '2026-01-01', workflowId, text: 'a hand on a table', rating: 2, files: [{ file: `${id}.png`, kind: 'image', name: 'lake.png' }] }] }] });
  await fs.writeFile(path.join(data, 'renders', `${id}.png`), original);
  return { entry, renderId: id, work: await finish.open({ renderId: id }) };
}
const mask = async (x0, y0, x1, y1, w = W, h = H) => `data:image/png;base64,${(await encode(picture(w, h, (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? [255, 255, 255] : [0, 0, 0])))).toString('base64')}`;
const settle = async id => { for (let i = 0; i < 400; i++) { const p = await finish.get(id); if (p.job?.state !== 'making') return p; await new Promise(r => setTimeout(r, 25)); } throw new Error('never done'); };
const fix = async (work, more = {}) => settle((await finish.attempt(work.id, { revision: work.revision, kind: 'fix', words: 'a hand', change: 'more', workflowId: 'own', mask: await mask(300, 200, 360, 260), ...more })).id);
const dot = (p, x, y) => [...p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)];

test('a repair changes the painted spot and nothing else, and the kept picture stands beside the original', async () => {
  const { entry, renderId, work } = await start();
  assert.deepEqual([work.source.width, work.source.height, work.url, work.steps.length], [W, H, `/renders/${renderId}.png`, 0]);
  assert.equal((await finish.open({ renderId })).id, work.id, 'opening it again goes on with it');
  const done = await fix(work, { strokes: [{ size: 60, points: [300, 230, 360, 230] }] });
  assert.equal(done.job, null);
  assert.deepEqual([done.steps.length, done.steps[0].tries.length, done.at, done.steps[0].chosen === done.steps[0].tries[0].id, done.steps[0].spots[0].strokes[0].size], [1, 1, 1, true, 60]);
  const graph = mock.prompts.at(-1).prompt, k = Object.values(graph).find(x => x.class_type === 'KSampler').inputs;
  assert.equal(k.denoise, 0.55); assert.equal(k.seed, done.steps[0].tries[0].seed); assert.equal(asked.at(-1).words, 'a hand, in the same style and light as what is around it.');
  assert.deepEqual(forgotten.slice(-2), mock.uploads.slice(-2), 'the uploads go again');
  const { render, work: kept } = await finish.keep(done.id, { revision: done.revision }), made = await decode(await fs.readFile(path.join(data, 'renders', render.files[0].file)));
  assert.deepEqual([made.width, made.height, dot(made, 330, 230), dot(made, 20, 20), dot(made, 600, 400)], [W, H, [220, 30, 30], [20, 20, 90], [600 % 256, 400 % 256, 90]]);
  assert.deepEqual(await fs.readFile(path.join(data, 'renders', `${renderId}.png`)), original, 'the original is as it was');
  const v = (await store.getHistory(entry.id)).variations[0];
  assert.deepEqual(v.renders.map(r => r.id), [renderId, render.id]);
  assert.deepEqual([render.finished.from, render.finished.repairs, render.rating, render.size, render.files[0].name], [renderId, 1, undefined, '640×480', 'lake-finished.png']);
  assert.equal((await finish.open({ renderId: render.id })).id, work.id, 'the finished one opens the same work');
  assert.deepEqual([kept.revision, kept.inLibrary], [done.revision, render.id], 'keeping isn’t a change');
  await assert.rejects(finish.keep(done.id, { revision: done.revision }), /already/, 'a second click doesn’t make a second one');
  assert.equal((await store.getHistory(entry.id)).variations[0].renders.length, 2);
  await assert.rejects(finish.keep((await start()).work.id, { revision: (await finish.open({ renderId: `r${n}` })).revision }), /Nothing has changed/);
});

test('try again, choose, undo, and a new repair after an undo', async () => {
  const { work } = await start();
  let p = await fix(work);
  p = await settle((await finish.attempt(p.id, { revision: p.revision, step: p.steps[0].id, change: 'little', words: 'two hands' })).id);
  assert.deepEqual([p.steps[0].tries.length, p.steps[0].chosen, p.steps[0].tries[1].words, p.steps[0].tries[1].change], [2, p.steps[0].tries[1].id, 'two hands', 'little']);
  p = await finish.update(p.id, { revision: p.revision, choose: { step: p.steps[0].id, try: p.steps[0].tries[0].id } });
  assert.equal(p.steps[0].chosen, p.steps[0].tries[0].id);
  assert.equal((await files()).length, 3); // a mask and two tries
  p = await settle((await finish.attempt(p.id, { revision: p.revision, step: p.steps[0].id, mask: await mask(290, 190, 370, 270) })).id); // painted wider: one more try, and the others stay
  assert.deepEqual([p.steps[0].spots.length, p.steps[0].tries.map(t => t.spot), p.steps[0].chosen], [2, [0, 0, 1], p.steps[0].tries[2].id]);
  // Going on from an earlier try: its own spot, words and change, not those of the last one.
  p = await finish.update(p.id, { revision: p.revision, choose: { step: p.steps[0].id, try: p.steps[0].tries[1].id } });
  p = await settle((await finish.attempt(p.id, { revision: p.revision, step: p.steps[0].id })).id);
  assert.deepEqual([p.steps[0].tries[3].spot, p.steps[0].tries[3].words, p.steps[0].tries[3].change, p.steps[0].tries[0].words], [0, 'two hands', 'little', 'a hand']);
  await assert.rejects(finish.update(p.id, { revision: 'old', at: 0 }), e => e.status === 409 && e.work.id === p.id);
  p = await finish.update(p.id, { revision: p.revision, at: 0 });
  p = await fix(p, { mask: await mask(20, 20, 60, 60), kind: 'replace', words: 'a red cup' });
  assert.deepEqual([p.steps.length, p.at, p.steps[0].kind], [1, 1, 'replace']);
  assert.match(asked.at(-1).words, /^a red cup, in the same style/);
  assert.equal((await files()).length, 2, 'what was undone is gone');
});

test('a model that edits pictures is shown the spot, and what sticks out of the paint goes in too', async () => {
  const { work } = await start();
  let p = await fix(work, { workflowId: 'edits', kind: 'remove', words: '', mask: await mask(300, 200, 360, 260) });
  const s = p.steps[0], { box, size } = s.spots[0], [one] = s.tries, sent = await decode(mock.pictures.get(mock.uploads.at(-1))), graph = mock.prompts.at(-1).prompt;
  assert.deepEqual([p.job, box.width === box.height, size.width === size.height, forgotten.at(-1)], [null, true, true, mock.uploads.at(-1)]);
  assert.match(asked.at(-1).words, /^Erase the solid (pink|green|blue) shape from.*Do not add any object/);
  const flat = { pink: [255, 0, 200], green: [0, 255, 60], blue: [0, 60, 255] }[asked.at(-1).words.split(' ')[3]];
  assert.deepEqual([dot(sent, 330 - box.x, 230 - box.y), dot(sent, 298 - box.x, 230 - box.y), dot(sent, 5, 5)], [flat, flat, dot(await decode(original), box.x + 5, box.y + 5)], 'it sees the spot covered, a little past the paint');
  assert.equal(Object.values(graph).filter(n => n.class_type === 'LoadImage').length, 1);
  assert.match(one.mask, finish.FILE); assert.equal((await files()).length, 3, 'the paint, the piece, and how far it reaches');
  const { render } = await finish.keep(p.id, { revision: p.revision }), made = await decode(await fs.readFile(path.join(data, 'renders', render.files[0].file))), was = await decode(original);
  assert.deepEqual([dot(made, 330, 230), dot(made, 370, 230)], [[220, 30, 30], [220, 30, 30]], 'the spot, and what sticks out of it');
  for (const [x, y] of [[285, 230], [330, 185], [330, 275], [400, 230], [20, 20]]) assert.deepEqual(dot(made, x, y), dot(was, x, y), `${x}, ${y} is as it was`);
  // Fix covers nothing: the model has to see what came out wrong, and is told where it is.
  p = await fix(p, { workflowId: 'edits', words: 'a hand', mask: await mask(0, 0, 50, 50) });
  assert.match(asked.at(-1).words, /^The part at the top left of this picture came out wrong\. Redraw it correctly in its place\. It should be this: a hand\./);
  assert.deepEqual(dot(await decode(mock.pictures.get(mock.uploads.at(-1))), 10, 10), [10, 10, 90]);
  p = await finish.update(p.id, { revision: p.revision, at: 0 });
  await fix(p, { workflowId: 'edits' });
  assert.equal((await files()).length, 2 + Number(Boolean((await finish.get(p.id)).steps[0].tries[0].mask)), 'its file goes with it');
  // What makes pictures from words can't take things out, and says so.
  await assert.rejects(finish.attempt(p.id, { revision: (await finish.get(p.id)).revision, kind: 'remove', workflowId: 'own', mask: await mask(300, 200, 360, 260) }), /Mine.*can’t take things out/);
});

test('when it makes another picture around the spot, it is drawn again by itself', async () => {
  const { work } = await start(), sent = () => mock.prompts.length, n = sent();
  mock.finishing.strays = 1;
  let p = await fix(work, { workflowId: 'edits' });
  assert.deepEqual([p.job, p.steps[0].tries.length, sent() - n], [null, 1, 2], 'one try, the second answer');
  // Never more than three times; then you see it, and nothing but the spot has changed.
  mock.finishing.strays = 9;
  p = await settle((await finish.attempt(p.id, { revision: p.revision, step: p.steps[0].id })).id);
  mock.finishing.strays = 0;
  assert.deepEqual([p.job, p.steps[0].tries.length, sent() - n], [null, 2, 5]);
  const { render } = await finish.keep(p.id, { revision: p.revision }), made = await decode(await fs.readFile(path.join(data, 'renders', render.files[0].file))), was = await decode(original);
  for (const [x, y] of [[280, 230], [380, 230], [330, 280]]) assert.deepEqual(dot(made, x, y), dot(was, x, y));
});

test('what a model that edits pictures is told', () => {
  const say = more => finish.orderFor({ kind: 'fix', words: '', change: 'more', ...more });
  assert.match(say({}), /^The part in the middle of this picture came out wrong\. Redraw it correctly in its place\. It is sharp/);
  assert.match(say({ words: 'a hand.' }), /Redraw it correctly in its place\. It should be this: a hand\. It is sharp/);
  assert.match(say({ kind: 'remove', words: 'a white wall', colour: 'green' }), /solid green shape.*Behind it is this: a white wall\. Do not add/);
  assert.match(say({ kind: 'replace', words: 'a red cup' }), /^Replace the solid pink area with this: a red cup\. It is complete/);
  const at = (x, y) => finish.placeOf({ x, y, width: 20, height: 20 }, { width: 300, height: 300 });
  assert.deepEqual([at(140, 140), at(0, 140), at(280, 140), at(140, 0), at(140, 280), at(0, 0), at(280, 280)], ['in the middle', 'on the left', 'on the right', 'at the top', 'at the bottom', 'at the top left', 'at the bottom right']);
});

test('what can’t be done says so, and leaves nothing behind', async () => {
  const { work } = await start(), no = (body, re) => assert.rejects(finish.attempt(work.id, { revision: work.revision, kind: 'fix', workflowId: 'own', ...body }), re);
  const good = await mask(300, 200, 360, 260);
  await no({ mask: await mask(0, 0, 0, 0) }, /Paint over/); await no({ mask: 'x' }, /Paint over/); await no({ mask: await mask(1, 1, 9, 9, 50, 50) }, /Paint over/);
  await no({ mask: good, kind: 'replace', words: ' ' }, /instead/); await no({ mask: good, workflowId: 'no' }, /Two rounds.*more than one round/); await no({ mask: good, workflowId: 'gone' }, /Pick which/);
  assert.equal((await finish.get(work.id)).job, null); assert.deepEqual(await files(), []);
  const p = await fix(work, { words: 'COMFYFAIL' });
  assert.deepEqual([p.job.state, p.steps[0].tries.length, p.at], ['failed', 0, 0]); assert.match(p.job.error, /exploded/);
  const again = await settle((await finish.attempt(p.id, { revision: p.revision, step: p.steps[0].id, words: 'a hand' })).id);
  assert.deepEqual([again.job, again.at, again.steps[0].tries.length], [null, 1, 1]);
});

test('stopping one leaves the picture as it was; only one is made at a time', async () => {
  const { work } = await start(), p = await finish.attempt(work.id, { revision: work.revision, kind: 'fix', words: 'SLOWRENDER', workflowId: 'own', mask: await mask(300, 200, 360, 260) });
  assert.equal(p.job.state, 'making');
  await assert.rejects(finish.attempt(p.id, { revision: p.revision, step: p.steps[0].id }), { status: 409 });
  await new Promise(r => setTimeout(r, 400));
  const stopped = await finish.stop(p.id);
  assert.deepEqual([stopped.job, stopped.at], [null, 0]);
  await new Promise(r => setTimeout(r, 900));
  const now = await finish.get(p.id);
  assert.deepEqual([now.steps, now.draft.words, now.draft.kind, now.draft.strokes, await files()], [[], 'SLOWRENDER', 'fix', [], []], 'its words and paint are a draft again');
});

test('Stop also counts while the answer is on its way in, for a try and for an enlarged picture', async () => {
  const { work } = await start(), first = await fix(work);
  Object.assign(mock.finishing, { enlarger: true, files: true });
  for (const ask of [p => finish.attempt(p.id, { revision: p.revision, step: p.steps[0].id }), p => finish.enlarge(p.id, { revision: p.revision, factor: 2 })]) {
    mock.finishing.slowView = 400;
    const seen = mock.finishing.viewed || 0;
    await ask(await finish.get(first.id));
    for (let i = 0; i < 400 && (mock.finishing.viewed || 0) === seen; i++) await new Promise(r => setTimeout(r, 10));
    assert.ok(mock.finishing.viewed > seen, 'the answer is being fetched');
    await finish.stop(first.id);
    await new Promise(r => setTimeout(r, 700));
    const now = await finish.get(first.id);
    assert.deepEqual([now.job, now.steps[0].tries.length, now.large], [null, 1, null]);
  }
  Object.assign(mock.finishing, { enlarger: false, slowView: 0 });
});

test('what you had undone stays until the new repair has worked', async () => {
  const { work } = await start();
  let p = await fix(work);
  p = await fix(p, { mask: await mask(20, 20, 60, 60), words: 'a lamp' });
  const ids = p.steps.map(s => s.id), all = await files();
  p = await finish.update(p.id, { revision: p.revision, at: 0 });
  p = await fix(p, { mask: await mask(400, 300, 440, 340), words: 'COMFYFAIL' });
  assert.equal(p.job.state, 'failed');
  p = await settle((await finish.attempt(p.id, { revision: p.revision, step: p.steps[0].id, retry: true })).id);
  assert.deepEqual([p.job.state, asked.at(-1).words.startsWith('COMFYFAIL')], ['failed', true], 'the same once more, with what it was asked with');
  p = await finish.stop(p.id);
  assert.deepEqual([p.steps.map(s => s.id), p.at, p.draft.words, await files()], [ids, 0, 'COMFYFAIL', all], 'both repairs can be redone');
  p = await fix(p, { mask: await mask(400, 300, 440, 340), draft: p.draft.stamp });
  assert.deepEqual([p.steps.length, p.steps[0].instead, p.draft, (await files()).length], [1, undefined, null, 2], 'and go once it worked');
});

test('paint in two windows: the one never writes over the other', async () => {
  const { work } = await start(), paint = n => ({ kind: 'fix', change: 'more', words: `window ${n}`, strokes: [{ size: 9, points: [n, n] }] });
  const a = await finish.noteDraft(work.id, { draft: paint(1) });
  await assert.rejects(finish.noteDraft(work.id, { draft: paint(2) }), { status: 409 });
  await assert.rejects(finish.noteDraft(work.id, { draft: null, was: 'old' }), { status: 409 }, 'nor clears it');
  assert.equal((await finish.get(work.id)).draft.words, 'window 1');
  const p = await fix(await finish.get(work.id), { draft: 'another' });
  assert.equal(p.draft.words, 'window 1', 'a repair from another window leaves it too');
  const b = await finish.noteDraft(work.id, { draft: paint(2), over: true });
  assert.notEqual(a.stamp, b.stamp);
  assert.deepEqual(await finish.noteDraft(work.id, { draft: null, was: b.stamp }), { stamp: null });
});

test('three at once, to pick from', async () => {
  const { work } = await start(), p = await fix(work, { count: 3 }), [s] = p.steps;
  assert.deepEqual([s.tries.length, new Set(s.tries.map(t => t.seed)).size, s.chosen, p.at], [3, 3, s.tries[2].id, 1]);
});

test('a finished picture opens exactly as it was kept, also when the work went on since', async () => {
  const { entry, work } = await start();
  let p = await fix(work);
  const a = (await finish.keep(p.id, { revision: p.revision })).render;
  assert.equal((await finish.open({ renderId: a.id })).id, work.id);
  p = await fix(await finish.get(p.id), { mask: await mask(20, 20, 60, 60) });
  const b = (await finish.keep(p.id, { revision: p.revision })).render, again = await finish.open({ renderId: a.id });
  assert.notEqual(again.id, work.id);
  assert.deepEqual([again.source.renderId, again.source.file, again.steps.length], [a.id, a.files[0].file, 0], 'A, and nothing of B');
  assert.equal((await finish.open({ renderId: b.id })).id, work.id);
  assert.equal((await finish.open({ renderId: a.id })).id, again.id);
  await store.putAside(entry.id, { render: b.id });
  assert.equal((await finish.get(work.id)).inLibrary, null, 'deleted there: it can be saved again');
});

test('a try still being made when Prompt Maker restarts comes back to its picture', async () => {
  const { work } = await start(), p = await finish.attempt(work.id, { revision: work.revision, kind: 'fix', words: 'SLOWRENDER', workflowId: 'own', mask: await mask(300, 200, 360, 260) });
  let all = {};
  for (let i = 0; i < 100 && !Object.keys(all).length; i++) { await new Promise(r => setTimeout(r, 25)); all = await store.listRendering(); }
  const [[promptId, rec]] = Object.entries(all);
  assert.equal(rec.finish.step, p.steps[0].id);
  await settle(p.id);
  const before = (await finish.get(p.id)).steps[0].tries.length;
  await store.noteRendering(promptId, rec);
  assert.equal(await finish.adopt({ comfyUrl: base }, promptId, rec), true);
  assert.equal((await finish.get(p.id)).steps[0].tries.length, before, 'one that was kept already isn’t kept twice');
  await store.noteRendering(promptId, { ...rec, finish: { ...rec.finish, try: 'abcdef01' } });
  await finish.adopt({ comfyUrl: base }, promptId, { ...rec, finish: { ...rec.finish, try: 'abcdef01' } });
  assert.deepEqual([(await finish.get(p.id)).steps[0].tries.length, await store.listRendering()], [before + 1, {}]);
  assert.equal(await finish.adopt({}, 'x', { historyId: 'h' }), false);
});

test('a restart in the middle: it waits for ComfyUI, and what ComfyUI lost too can be tried again or taken back', async () => {
  const { work } = await start(), p = await fix(work), step = p.steps[0].id, rec = { finish: { id: p.id, kind: 'repair', step, try: 'abcdef02', seed: 1 }, inputs: [], comfyUrl: 'http://127.0.0.1:9' };
  await store.noteRendering('lost', rec);
  await finish.recover();
  assert.deepEqual([(await finish.get(p.id)).job.state, (await finish.get(p.id)).job.title], ['making', 'Waiting for ComfyUI…']);
  assert.equal(await finish.adopt({ comfyUrl: base }, 'lost', rec), true);
  assert.deepEqual([(await finish.get(p.id)).job.state, Object.keys(await store.listRendering())], ['making', ['lost']], 'no answer isn’t a no');
  await finish.adopt({ comfyUrl: base }, 'lost', { ...rec, comfyUrl: base });
  assert.match((await finish.get(p.id)).job.error, /restarted too/);
  assert.deepEqual(await store.listRendering(), {});
  assert.deepEqual([(await finish.stop(p.id)).steps[0].tries.length], [1]);
  await store.noteRendering('left', { ...rec, comfyUrl: base });
  await finish.recover();
  assert.equal((await finish.stop(p.id)).job, null, 'Stop works while it waits');
  assert.deepEqual(await store.listRendering(), {});
  // Cut off before ComfyUI had it: the paint and words are back.
  const file = path.join(data, 'finish', `${p.id}.json`), now = JSON.parse(await fs.readFile(file, 'utf8'));
  now.steps.push({ id: 'aaaabbbb', kind: 'remove', asked: { words: 'a wall', change: 'more', workflowId: 'own', workflowName: 'Mine', spot: 0 }, spots: [{ ...now.steps[0].spots[0], strokes: [{ size: 5, erase: false, points: [1, 2] }] }], tries: [], chosen: null });
  await fs.writeFile(file, JSON.stringify(now));
  const back = await finish.get(p.id);
  assert.deepEqual([back.steps.length, back.at, back.draft.kind, back.draft.words, back.draft.strokes.length], [1, 1, 'remove', 'a wall', 1]);
});

test('clean-up leaves work it can’t read alone, with all its pieces', async () => {
  const { work } = await start(), p = await fix(work), file = path.join(data, 'finish', `${p.id}.json`), past = new Date(Date.now() - 864e5);
  const names = await files();
  await fs.rm(`${file}.bak`, { force: true });
  await fs.writeFile(file, '{ cut off');
  for (const name of names) await fs.utimes(path.join(data, 'finish', name), past, past);
  await finish.tidy();
  await finish.tidy();
  assert.deepEqual((await files()).filter(n => !n.includes('.json')), names);
  assert.ok((await fs.readdir(path.join(data, 'finish'))).some(n => n.includes('.damaged-')), 'and the damaged file, for a repair');
});

test('enlarging: what it needs, then the exact size, of the picture with its repairs', async () => {
  const { work } = await start(), p = await fix(work), ask = () => finish.enlarge(p.id, { revision: p.revision, factor: 2 });
  await assert.rejects(ask(), /too old/);
  Object.assign(mock.finishing, { enlarger: true, files: false });
  await assert.rejects(ask(), e => e.missingModels.length === 2);
  mock.finishing.files = true;
  assert.deepEqual((await finish.helpers(p.id)).sizes.map(s => s.width), [1280, 2560]);
  const big = await settle((await ask()).id);
  assert.deepEqual([big.large.width, big.large.height, big.large.of, big.state], [1280, 960, big.state, big.state]);
  const { render } = await finish.keep(p.id, { revision: big.revision }), made = await decode(await fs.readFile(path.join(data, 'renders', render.files[0].file)));
  assert.deepEqual([made.width, made.height, dot(made, 660, 460), render.finished.enlarged], [1280, 960, [220, 30, 30], true]);
  const small = await finish.update(p.id, { revision: big.revision, large: false });
  assert.deepEqual([small.large.off, small.inLibrary], [true, null], 'back to its own size: that one isn’t in the Library yet');
  assert.equal((await finish.keep(p.id, { revision: small.revision })).render.size, '640×480');
  assert.equal((await finish.update(p.id, { revision: small.revision, large: true })).inLibrary, render.id);
  const undone = await finish.update(p.id, { revision: (await finish.get(p.id)).revision, at: 0 });
  assert.notEqual(undone.state, undone.large.of, 'after an undo the enlarged one is of another picture');
  mock.finishing.enlarger = false;
});

test('a larger one saved doesn’t stand for another larger one', async () => {
  const { work } = await start();
  Object.assign(mock.finishing, { enlarger: true, files: true });
  let p = await settle((await finish.enlarge(work.id, { revision: work.revision, factor: 2 })).id);
  const first = (await finish.keep(p.id, { revision: p.revision })).render;
  p = await settle((await finish.enlarge(p.id, { revision: p.revision, factor: 4 })).id);
  assert.deepEqual([p.large.width, p.inLibrary], [2560, null], 'this one isn’t in the Library yet');
  const second = (await finish.keep(p.id, { revision: p.revision })).render;
  assert.deepEqual([first.size, second.size], ['1280×960', '2560×1920']);
  const again = await finish.open({ renderId: first.id });
  assert.deepEqual([again.source.renderId, again.source.width, again.large], [first.id, 1280, null], 'the smaller one opens as itself');
  mock.finishing.enlarger = false;
});

test('a finished picture whose original was deleted is a picture of its own from then on', async () => {
  const { entry, renderId, work } = await start(), p = await fix(work), kept = (await finish.keep(p.id, { revision: p.revision })).render;
  await store.putAside(entry.id, { render: renderId });
  const again = await finish.open({ renderId: kept.id });
  assert.notEqual(again.id, work.id);
  const more = await fix(again, { mask: await mask(20, 20, 60, 60) });
  assert.equal((await finish.keep(more.id, { revision: more.revision })).render.finished.from, kept.id, 'and what you do with it can be saved');
});

test('Stop also counts while the answer is being looked at: what you undid is still there', async () => {
  const { work } = await start(), a = await fix(work, { workflowId: 'edits' }), undone = await finish.update(a.id, { revision: a.revision, at: 0 });
  // (The workflows are asked for when it is sent, twice, and once more when the answer is looked at: there it is held up.)
  let asks = 0, reached, letGo;
  const looking = new Promise(r => { reached = r; }), held = new Promise(r => { letGo = r; });
  hold = async () => { if (++asks === 3) { reached(); await held; } };
  const p = await finish.attempt(a.id, { revision: undone.revision, kind: 'fix', words: 'a cup', workflowId: 'edits', mask: await mask(100, 100, 150, 150) });
  await looking;
  const stopped = finish.stop(p.id);
  letGo();
  hold = async () => {};
  const now = await stopped, later = await finish.get(p.id);
  assert.deepEqual([now.job, later.at, later.steps.map(x => x.id)], [null, 0, [a.steps[0].id]]);
  assert.deepEqual((await finish.update(p.id, { revision: later.revision, at: 1 })).steps[0].tries.length, 1, 'and can be redone');
  const names = new Set([...later.steps.flatMap(x => [...x.spots.map(y => y.mask), ...x.tries.flatMap(t => [t.file, t.mask])])]);
  assert.deepEqual((await files()).filter(name => !name.includes('.json') && !names.has(name)), [], 'nothing of it is left lying about');
});

test('a restart in the middle of three, or of a miss: it goes on where it was', async () => {
  const { work } = await start(), p = await fix(work, { workflowId: 'edits' }), step = p.steps[0].id;
  // ComfyUI has the first of three, and it is a miss.
  mock.finishing.strays = 1;
  let all = {};
  const q = await finish.attempt(p.id, { revision: p.revision, step });
  for (let i = 0; i < 200 && !Object.keys(all).length; i++) { await new Promise(r => setTimeout(r, 10)); all = await store.listRendering(); }
  const [[promptId, rec]] = Object.entries(all);
  assert.deepEqual([rec.finish.nth, rec.finish.of, rec.finish.go, rec.finish.again], [1, 1, 3, true]);
  await settle(q.id);
  const n = (await finish.get(p.id)).steps[0].tries.length, sent = mock.prompts.length;
  await store.noteRendering(promptId, rec);
  await finish.adopt({ comfyUrl: base }, promptId, { ...rec, finish: { ...rec.finish, try: 'abcdef09', of: 3 } });
  const done = await settle(p.id);
  assert.deepEqual([done.job, done.steps[0].tries.length - n, mock.prompts.length - sent], [null, 3, 3], 'the miss isn’t kept, and all three come');
  assert.ok(!done.steps[0].tries.some(t => t.id === 'abcdef09'));
  // Another ComfyUI is set now: what it made comes back, and your picture isn't sent to the new one by itself.
  const many = mock.prompts.length;
  url = 'http://127.0.0.1:9';
  await store.noteRendering(promptId, rec);
  await finish.adopt({ comfyUrl: url }, promptId, { ...rec, finish: { ...rec.finish, try: 'abcdef10', of: 3 } });
  url = base;
  const there = await settle(p.id);
  assert.deepEqual([there.job, there.steps[0].tries.at(-1).id, mock.prompts.length], [null, 'abcdef10', many]);
});

test('a wider spot covers what the try covered, also what stuck out of the paint', async () => {
  const { work } = await start(), p = await fix(work, { kind: 'replace', words: 'a bird', workflowId: 'edits' }), [s] = p.steps, [t] = s.tries;
  assert.ok(t.mask, 'the new thing sticks out');
  const spread = async (file, box) => { const m = await decode(await fs.readFile(path.join(data, 'finish', file))); let right = 0; for (let i = 0; i < m.width * m.height; i++) if (m.data[i * 4]) right = Math.max(right, box.x + i % m.width); return right; };
  const was = await spread(t.mask, s.spots[t.spot].box), next = await settle((await finish.attempt(p.id, { revision: p.revision, step: s.id, mask: await mask(296, 196, 364, 264), strokes: [], wider: 8 })).id), spot = next.steps[0].spots.at(-1);
  assert.ok(await spread(spot.mask, spot.box) >= was, `as far as ${was} at least`);
  const t2 = next.steps[0].tries.at(-1), far = await spread(t2.mask || spot.mask, spot.box), more = await settle((await finish.attempt(p.id, { revision: next.revision, step: s.id, mask: await mask(292, 192, 368, 268), strokes: [], wider: 8 })).id), last = more.steps[0].spots.at(-1);
  assert.ok(await spread(last.mask, last.box) >= far, 'and once more');
});

test('an editor that asks for a second picture isn’t offered, and says why when it is asked', async () => {
  const { work } = await start();
  others = [two];
  assert.ok(!(await finish.helpers(work.id)).list.some(w => w.id === 'two'));
  await assert.rejects(finish.attempt(work.id, { revision: work.revision, kind: 'fix', words: 'x', workflowId: 'two', mask: await mask(300, 200, 360, 260) }), /more than one picture/);
  others = [];
});

test('no editor yet: what the best one needs can be fetched here; one that came meanwhile is used', async () => {
  const { work } = await start(), file = name => ({ name: `split/${name}`, file: name, folder: 'vae', url: `https://huggingface.co/x/${name}`, download: true });
  cant = new Set(['edits']);
  lacks = async () => ({ missing: [file('qwen_image_vae.safetensors')], nodes: [] });
  let h = await finish.helpers(work.id);
  assert.deepEqual([h.get.name, h.get.old, h.get.files.map(f => [f.file, f.size])], ['Edits', false, [['qwen_image_vae.safetensors', 253806246]]]);
  lacks = async () => ({ missing: [file('of-your-own.safetensors')], nodes: [] });
  assert.deepEqual((await finish.helpers(work.id)).get.files, [], 'a file we know nothing about isn’t fetched from here');
  near = false;
  lacks = async () => ({ missing: [file('qwen_image_vae.safetensors')], nodes: [] });
  assert.deepEqual((await finish.helpers(work.id)).get.files, [], 'nor put on another computer');
  near = true;
  lacks = async () => ({ missing: [], nodes: [{ type: 'TextEncodeQwenImageEditPlus' }] });
  assert.equal((await finish.helpers(work.id)).get.old, true);
  lacks = async () => ({ missing: [], nodes: [] });
  h = await finish.helpers(work.id);
  assert.deepEqual([h.get, h.list[0].id, h.list[0].cant], [null, 'edits', false]);
  cant = new Set();
});

test('which workflow repairs: one that edits pictures, then its own', async () => {
  const a = await finish.helpers((await start()).work.id);
  assert.deepEqual(a.list, [{ id: 'edits', name: 'Edits', own: false, edits: true, cant: false }, { id: 'own', name: 'Mine', own: true, edits: false, cant: false }]);
  const b = await finish.helpers((await start('no')).work.id);
  assert.deepEqual(b.list.map(w => [w.id, w.own]), [['edits', false], ['own', false]]);
});

test('the work goes with its picture, spare tries go later, and Delete everything takes it all', async () => {
  const { entry, renderId, work } = await start();
  let p = await fix(work);
  p = await settle((await finish.attempt(p.id, { revision: p.revision, step: p.steps[0].id })).id);
  await finish.keep(p.id, { revision: p.revision });
  await finish.tidy();
  assert.equal((await files()).length, 3);
  const file = path.join(data, 'finish', `${p.id}.json`), old = JSON.parse(await fs.readFile(file)), past = new Date(Date.now() - 33 * 864e5).toISOString();
  await fs.writeFile(file, JSON.stringify({ ...old, changedAt: past, kept: old.kept.map(k => ({ ...k, at: past })) }));
  await finish.tidy();
  const now = await finish.get(p.id);
  assert.deepEqual([now.steps[0].tries.map(t => t.id), (await files()).length], [[p.steps[0].chosen], 2]);
  await store.putAside(entry.id, { render: renderId });
  await finish.tidy();
  assert.equal((await files()).length, 2, 'in Recently deleted it can still come back');
  for (const t of await store.listDeleted()) { await store.forgetDeleted(t.id); await store.dropDeleted(t.id); }
  await finish.tidy();
  assert.deepEqual(await fs.readdir(path.join(data, 'finish')), []);
  await fix((await start()).work);
  await fs.writeFile(path.join(data, 'finish', 'aaaaaaaaaaaa-bbbbbbbb.png.tmp'), 'half a picture');
  await store.deleteAllHistory(); await store.deleteOtherWork();
  assert.deepEqual(await fs.readdir(path.join(data, 'finish')), []);
  // In the middle of one: what was on its way to ComfyUI is taken back before it goes on.
  const { work: w } = await start();
  await finish.attempt(w.id, { revision: w.revision, kind: 'fix', words: 'SLOWRENDER', workflowId: 'own', mask: await mask(300, 200, 360, 260) });
  const sent = mock.uploads.length;
  for (let i = 0; i < 200 && mock.uploads.length === sent; i++) await new Promise(r => setTimeout(r, 5));
  await finish.stopAll();
  await store.deleteAllHistory();
  assert.deepEqual(mock.uploads.slice(sent).filter(name => !forgotten.includes(name)), [], 'every upload is taken back');
  await new Promise(r => setTimeout(r, 900));
  assert.deepEqual([await fs.readdir(path.join(data, 'finish')), await store.listRendering()], [[], {}]);
});

test('a picture that isn’t a plain PNG is read by the page first', async () => {
  const { renderId } = await start();
  await fs.writeFile(path.join(data, 'renders', `${renderId}.png`), 'RIFF a webp, say');
  for (const name of await fs.readdir(path.join(data, 'finish'))) await fs.rm(path.join(data, 'finish', name));
  const work = await finish.open({ renderId });
  assert.deepEqual([work.plain, work.source.width], [false, 0]);
  await assert.rejects(finish.setBase(work.id, Buffer.from('nope')), { status: 400 });
  const p = await finish.setBase(work.id, original);
  assert.deepEqual([p.source.width, p.url], [W, `/finish/${work.id}-base.png`]);
  assert.ok(await finish.filePath(`${work.id}-base.png`)); assert.equal(await finish.filePath('../settings.json'), null);
  const done = await fix(p);
  assert.equal(done.steps[0].tries.length, 1);
});
