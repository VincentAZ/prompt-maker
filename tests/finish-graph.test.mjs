import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ENLARGE_FILES, editGraph, editPlan, enlargeGraph, enlargeNeeds, modelFile, repairGraph, repairPlan } from '../lib/finish-graph.js';

const ROOT = path.join(import.meta.dirname, '..', 'workflows');
const shipped = fs.readdirSync(ROOT).flatMap(dir => fs.readdirSync(path.join(ROOT, dir)).filter(f => f.endsWith('.json')).map(f => ({ name: `${dir}/${f}`, family: dir, prompt: JSON.parse(fs.readFileSync(path.join(ROOT, dir, f), 'utf8')).prompt })));
const CAN = ['dirty-moss', 'moss-image', 'flux-3-klein-base', 'krea2-raw', 'krea-2-raw-i2i', 'z-image-turbo', 'z-image'];
const ask = { piece: 'piece.png', mask: 'mask.png', size: { width: 1024, height: 1008 }, box: { x: 5, y: 6, width: 320, height: 315 }, denoise: 0.55, seed: 42 };
const links = prompt => Object.entries(prompt).flatMap(([id, n]) => Object.entries(n.inputs).filter(([, v]) => Array.isArray(v) && typeof v[0] === 'string').map(([input, v]) => ({ id, input, to: v[0] })));

test('every workflow that comes with the app can repair, or says why not', () => {
  assert.ok(shipped.length > 20);
  for (const { name, family, prompt } of shipped) {
    const plan = repairPlan(prompt);
    assert.equal(plan.ok, CAN.includes(family), `${name}: ${plan.why || 'can'}`);
    if (!plan.ok) assert.ok(plan.why.length > 10, name);
  }
});

test('a repair draws on the piece, with the picture’s own model and settings, and gives the piece back at its size', () => {
  for (const { name, prompt } of shipped.filter(w => CAN.includes(w.family))) {
    const before = JSON.stringify(prompt), out = repairGraph(prompt, ask), plan = repairPlan(prompt);
    assert.equal(JSON.stringify(prompt), before, `${name} itself stays as it is`);
    for (const l of links(out)) assert.ok(out[l.to], `${name}: ${l.id}.${l.input} hangs loose`);
    const k = out[plan.sampler].inputs, was = prompt[plan.sampler].inputs;
    assert.deepEqual([k.steps, k.cfg, k.sampler_name, k.scheduler, k.denoise, k.seed], [was.steps, was.cfg, was.sampler_name, was.scheduler, 0.55, 42], name);
    assert.deepEqual([k.model, k.positive, k.negative], [was.model, was.positive, was.negative], name);
    const masked = out[k.latent_image[0]], latent = out[masked.inputs.samples[0]], big = out[latent.inputs.pixels[0]];
    assert.deepEqual([masked.class_type, latent.class_type, latent.inputs.vae], ['SetLatentNoiseMask', 'VAEEncode', plan.vae], name);
    assert.deepEqual([big.inputs.width, big.inputs.height, out[big.inputs.image[0]].inputs.image], [1024, 1008, 'piece.png'], name);
    assert.equal(out[masked.inputs.mask[0]].inputs.image, 'mask.png');
    const saves = Object.values(out).filter(n => /^(Save|Preview)/.test(n.class_type)), back = out[saves[0].inputs.images[0]];
    assert.deepEqual([saves.length, saves[0].class_type, back.class_type, back.inputs.width, back.inputs.height, back.inputs.image[0]], [1, 'PreviewImage', 'ImageScale', 320, 315, plan.decode], name);
    assert.ok(!Object.values(out).some(n => /^Empty/.test(n.class_type)), `${name}: no empty canvas left`);
    assert.equal(Object.values(out).filter(n => n.class_type === 'LoadImage').length, 1, `${name}: only the piece goes in`);
  }
});

// Which model draws a repair best was seen on real pictures (31 December 2026), 12 spots each: misshapen hands and faces,
// and things to take out or put in. Qwen Image Edit: nearly all good, 6 seconds. Klein Base Edit: most, 11 seconds.
// MiniMax H3 leaves the covered spot as it is, Krea 2 changes the colours around it: these two aren't used.
test('the models that edit pictures are found, the best first, and get the piece as their only picture', () => {
  const plans = shipped.map(w => ({ ...w, plan: editPlan(w.prompt) })).filter(w => w.plan.ok);
  assert.deepEqual([...new Set(plans.map(w => `${w.plan.edits} ${w.family}`))].sort(), ['0 qwen-image-edit', '1 flux-3-klein-base-edit']);
  for (const { name, prompt, plan } of plans) {
    const [first, ...others] = Object.keys(prompt).filter(id => prompt[id].class_type === 'LoadImage'), one = structuredClone(prompt);
    assert.throws(() => editGraph(prompt, ask), /piece/, `${name}: its other pictures have to be out first`);
    for (const id of others) { delete one[id]; for (const n of Object.values(one)) for (const [k, v] of Object.entries(n.inputs)) if (v?.[0] === id) delete n.inputs[k]; }
    for (const [id, n] of Object.entries(one)) if (n.class_type === 'FluxKontextImageScale' && !n.inputs.image) { delete one[id]; for (const m of Object.values(one)) for (const [k, v] of Object.entries(m.inputs)) if (v?.[0] === id) delete m.inputs[k]; }
    const before = JSON.stringify(one), out = editGraph(one, ask), k = Object.values(out).find(n => n.class_type === 'KSampler').inputs;
    assert.equal(JSON.stringify(one), before, `${name} itself stays as it is`);
    for (const l of links(out)) assert.ok(out[l.to], `${name}: ${l.id}.${l.input} hangs loose`);
    assert.deepEqual([out[first].inputs.image, k.seed, k.denoise, k.steps <= 24], ['piece.png', 42, 1, true], name);
    assert.deepEqual(links(out).filter(l => l.to === first).map(l => l.id), ['finish_big'], `${name}: everything gets the piece at the size we chose`);
    assert.deepEqual([out.finish_big.inputs.width, out.finish_big.inputs.height, out.finish_back.inputs.width, out.finish_back.inputs.height], [1024, 1008, 320, 315], name);
    assert.deepEqual(Object.values(out).filter(n => /^(Save|Preview)/.test(n.class_type)).map(n => [n.class_type, n.inputs.images[0]]), [['PreviewImage', 'finish_back']], name);
  }
});

test('a model that edits pictures may draw any way it likes: in two rounds, on a canvas of its own, with a look at the work', () => {
  const qwen = structuredClone(shipped.find(w => w.family === 'qwen-image-edit').prompt), first = Object.keys(qwen).find(id => qwen[id].class_type === 'LoadImage');
  for (const id of Object.keys(qwen).filter(id => qwen[id].class_type === 'LoadImage' && id !== first)) { delete qwen[id]; for (const n of Object.values(qwen)) for (const [k, v] of Object.entries(n.inputs)) if (v?.[0] === id) delete n.inputs[k]; }
  const k = Object.keys(qwen).find(id => qwen[id].class_type === 'KSampler');
  Object.assign(qwen, { noise: { class_type: 'RandomNoise', inputs: { noise_seed: 7 } }, again: structuredClone(qwen[k]), empty: { class_type: 'EmptySD3LatentImage', inputs: { width: 640, height: 480, batch_size: 1 } }, look: { class_type: 'PreviewImage', inputs: { images: [first, 0] } } });
  Object.assign(qwen, { number: { class_type: 'PrimitiveInt', inputs: { value: 5 } }, third: structuredClone(qwen[k]) });
  qwen.third.inputs.seed = ['number', 0];
  const out = editGraph(qwen, ask);
  assert.equal(out.third.inputs.seed, 42, 'also one that got its seed from another step');
  assert.deepEqual([out.noise.inputs.noise_seed, out.again.inputs.seed, out[k].inputs.seed, out.empty.inputs.width, out.empty.inputs.height, out.look], [42, 42, 42, 1024, 1008, undefined]);
  assert.equal(Object.values(out).filter(n => n.class_type === 'PreviewImage').length, 1, 'the only picture that comes back is the answer');
});

test('a workflow a repair can’t join is refused, not guessed at', () => {
  const good = shipped.find(w => w.family === 'z-image-turbo').prompt, k = Object.keys(good).find(id => good[id].class_type === 'KSampler'), d = Object.keys(good).find(id => good[id].class_type === 'VAEDecode');
  const change = fn => { const p = structuredClone(good); fn(p); return repairPlan(p); };
  assert.equal(change(() => {}).ok, true);
  assert.match(change(p => { p.x = structuredClone(p[k]); }).why, /more than one round/);
  assert.match(change(p => { p.up = { class_type: 'ImageUpscaleWithModel', inputs: { image: [d, 0] } }; Object.values(p).find(n => n.class_type === 'SaveImage').inputs.images = ['up', 0]; }).why, /after drawing/);
  assert.match(change(p => { p.c = { class_type: 'ControlNetApplyAdvanced', inputs: {} }; }).why, /picture of its own/);
  assert.match(change(p => { p[k].inputs.seed = ['q', 0]; }).why, /settings/);
  assert.equal(repairPlan(null).ok, false);
  assert.throws(() => repairGraph({}, ask));
});

test('the same model file is found in two workflows', () => {
  const of = f => modelFile(shipped.find(w => w.family === f).prompt);
  assert.ok(of('krea2-raw') && of('z-image-turbo') && of('krea2-raw') !== of('z-image-turbo'));
});

test('enlarging says what it needs, and asks for the exact size', () => {
  const list = names => ({ input: { required: { vae_name: [names], unet_name: [names] } } }), nodes = names => Object.fromEntries(['LoadImage', 'ImageScale', 'SeedVR2Preprocess', 'VAELoader', 'VAEEncode', 'UNETLoader', 'SeedVR2Conditioning', 'KSampler', 'VAEDecode', 'SeedVR2PostProcessing', 'PreviewImage'].map(t => [t, list(names)]));
  assert.deepEqual(enlargeNeeds({}), { old: true, missing: [] });
  assert.deepEqual(enlargeNeeds(nodes([])).missing.map(f => f.name), Object.values(ENLARGE_FILES).map(f => f.name));
  const info = nodes(['up/seedvr2_3b_int8_convrot.safetensors', 'seedvr2_ema_vae_fp16.safetensors']);
  assert.deepEqual(enlargeNeeds(info), { old: false, missing: [] });
  const g = enlargeGraph(info, { image: 'a.png', size: { width: 3072, height: 2048 }, seed: 5 });
  assert.equal(g[6].inputs.unet_name, 'up/seedvr2_3b_int8_convrot.safetensors');
  assert.deepEqual([g[2].inputs.width, g[2].inputs.height, g[8].inputs.steps], [3072, 2048, 1]);
  for (const l of links(g)) assert.ok(g[l.to]);
});
