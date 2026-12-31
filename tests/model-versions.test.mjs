// A newer version of a model that lives on Civitai, and a model file you downloaded yourself (server.js: versionNews,
// addVersion, adoptFile; lib/loras.js: modelNews, recognise). The real app on a throwaway data folder, with the mock
// ComfyUI and its fake Civitai, which has Dirty-Moss the way the shipped workflows link to it. Nothing of yours is touched.
// Usage: node --test tests/model-versions.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startMockComfy, CIVITAI_KEY, civitaiBytes, releaseVersion } from './mock-comfyui.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 5461, COMFY = 12661;
const APP = `http://127.0.0.1:${PORT}`;
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-model-versions-'));
const comfyRoot = path.join(tmp, 'comfy');
const models = path.join(comfyRoot, 'models', 'diffusion_models');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const api = async (route, body) => {
  const res = await fetch(`${APP}${route}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: APP }, body: JSON.stringify(body) });
  return { status: res.status, ...(await res.json()) };
};
const flowsOf = async () => (await (await fetch(`${APP}/api/workflows`)).json()).filter(f => f.modelId === 'dirty-moss');
const here = file => fs.stat(file).then(() => true, () => false);
let comfy, app;
const stopApp = () => new Promise(done => { app.once('exit', done); app.kill('SIGTERM'); });
async function startApp() {
  const home = path.join(tmp, 'home');
  const env = { ...process.env, PORT: String(PORT), PROMPT_MAKER_DATA: path.join(tmp, 'data'), HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local/share'), XDG_CACHE_HOME: path.join(home, '.cache'),
    SYSTEMCTL_BIN: '/bin/true', LMS_BIN: path.join(home, 'no-lms'), PM_CIVITAI_API: `http://127.0.0.1:${COMFY}` };
  app = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  app.stdout.on('data', d => { log += d; });
  app.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100 && !log.includes('running at'); i++) await sleep(100);
  assert(log.includes('running at'), `the app starts:\n${log}`);
}

test.before(async () => {
  for (const d of ['diffusion_models', 'text_encoders', 'vae', 'checkpoints', 'loras']) await fs.mkdir(path.join(comfyRoot, 'models', d), { recursive: true });
  await fs.mkdir(path.join(tmp, 'data'), { recursive: true });
  comfy = startMockComfy(COMFY, { png: Buffer.alloc(8), root: comfyRoot, parts: true });
  await comfy.start();
  await fs.writeFile(path.join(tmp, 'data', 'settings.json'), JSON.stringify({ lmStudioUrl: 'http://127.0.0.1:1', comfyUrl: `http://127.0.0.1:${COMFY}` }));
  await startApp();
  // The starter workflows come by themselves: Dirty-Moss has four (V2 and V1, 8-bit and Full each).
  for (let i = 0; i < 100 && (await flowsOf()).length < 4; i++) await sleep(100);
  // The V2 8-bit file is here, and the Civitai account is connected.
  await fs.writeFile(path.join(models, 'Dirty-MossV2-CONVROT8.safetensors'), civitaiBytes(3473330));
  assert.equal((await api('/api/loras/civitai', { key: CIVITAI_KEY })).connected, true);
});
test.after(async () => {
  app?.kill('SIGTERM');
  await comfy?.stop?.();
  await fs.rm(tmp, { recursive: true, force: true });
});

test('MOSS Image Pose installs one starter and offers the three shared downloads plus its pose LoRA', async () => {
  const model = await api('/api/models/moss-image-pose');
  assert.equal(model.builtin, true);
  assert.deepEqual(model.imageRoles, ['pose']);
  const flows = (await (await fetch(`${APP}/api/workflows`)).json()).filter(f => f.modelId === model.id);
  assert.deepEqual(flows.map(f => f.source), ['starter:moss-image-pose/pose.json']);
  assert.equal(flows[0].maps.image, true);
  assert.equal(flows[0].maps.size, false);
  assert.deepEqual(flows[0].imageSlots.map(s => [s.label, s.optional]), [['Pose', false]]);
  const files = (await api('/api/models/files')).models.find(m => m.id === model.id).files;
  const base = JSON.parse(await fs.readFile(path.join(ROOT, 'workflows/moss-image/text-to-image.json'), 'utf8'));
  const lora = 'moss_image_sft_pose_control_lora.safetensors';
  assert.deepEqual(files.map(({ file, url, folder }) => ({ name: file, url, directory: folder })), [
    ...base.models, { name: lora, url: `https://huggingface.co/thedeoxen/MOSS-Image-pose-control-lora/resolve/main/${lora}`, directory: 'loras' },
  ]);
  assert(files.every(f => f.download && f.have === false && !f.added));
});

test('Pose picks only its model and matching encoder, with the exact download for each of the ten choices', async () => {
  const flows = await (await fetch(`${APP}/api/workflows`)).json();
  const flow = flows.find(f => f.modelId === 'moss-image-pose');
  assert.deepEqual(flows.filter(f => f.posePicker).map(f => f.id), [flow.id]);
  const { key, choices } = flow.posePicker;
  const route = '/api/workflows/' + flow.id;
  const patch = body => fetch(APP + route, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: APP }, body: JSON.stringify(body) });
  const original = await api(route);
  const expected = [
    ['MOSS SFT', 'moss_image_sft_int8_convrot', 'moss_image_sft_bf16'],
    ['MOSS Base', 'moss_image_base_int8_convrot', 'moss_image_base_bf16'],
    ['Dirty-Moss V3', 'Dirty-MossV3-CONVROT8', 'Dirty-MossV3', 3511181, 3426658, 3426662],
    ['Dirty-Moss V2', 'Dirty-MossV2-CONVROT8', 'Dirty-MossV2', 3473330, 3378046, 3378062],
    ['Dirty-Moss V1', 'Dirty-Moss-CONVROT8', 'Dirty-Moss', 3423156, 3317587, 3317613],
  ];
  assert.equal(choices.length, 10);
  // The sliders and the model picker save independently. All edits must survive.
  await Promise.all([
    patch({ seedPatch: { mode: 'fixed', value: 17 } }),
    patch({ overridePatch: { '10|steps': 31 } }),
    patch({ loras: { tweaks: { 7: { strength: 0.8, on: true } } } }),
    patch({ overridePatch: { [key]: choices[5].file } }),
  ]);
  assert.equal((await api(route)).prompt[1].inputs.unet_name, choices[5].file);
  for (const [i, choice] of choices.entries()) {
    const [family, small, full, version, a, b] = expected[Math.floor(i / 2)];
    const file = (i % 2 ? full : small) + '.safetensors';
    const text = i % 2 ? 'qwen3.5_9b_bf16.safetensors' : 'qwen3.5_9b_w4a8_gptq.safetensors';
    assert.deepEqual(choice, { family, size: i % 2 ? 'Full' : '8-bit', file });
    const response = await patch({ overridePatch: { [key]: file, '2|clip_name': 'unlisted.safetensors' } });
    assert.equal(response.status, 200);
    const saved = await response.json();
    assert.equal(saved.seed.value, 17);
    assert.equal(saved.settings.steps, 31);
    assert.equal(saved.loras.tweaks[7].strength, 0.8);
    const w = await api(route);
    const graph = structuredClone(original.prompt);
    graph[1].inputs.unet_name = file;
    graph[2].inputs.clip_name = text;
    assert.deepEqual(w.prompt, graph, 'the pose guide, shared LoRA and sampler are unchanged');
    assert.deepEqual(w.models, [
      { name: file, directory: 'diffusion_models', url: version ? `https://civitai.com/api/download/models/${version}?fileId=${i % 2 ? b : a}` : `https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/diffusion_models/${file}` },
      { name: text, directory: 'text_encoders', url: `https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/text_encoders/${text}` },
      ...original.models.slice(2),
    ]);
    const read = await api('/api/recipe', { prompt: graph });
    assert.equal(read.match?.workflowId, flow.id, 'a Pose recipe returns to the Pose workflow');
    assert.equal(read.match.overrides[key], file, 'the recipe restores the chosen image model');
    const { missing, poseMissing } = await api(route + '/models?fresh=1');
    assert.equal(poseMissing.length, 10, 'neither encoder is installed');
    assert.deepEqual(missing.map(m => m.url), w.models.filter(m => m.name !== 'Dirty-MossV2-CONVROT8.safetensors').map(m => m.url));
    if (family === 'Dirty-Moss V3') {
      const files = (await api('/api/models/files')).models.find(m => m.id === flow.modelId).files;
      assert.deepEqual(files.map(f => f.file), w.models.map(m => m.name), 'only the current four files go in Model files');
      assert(files.every(f => f.download));
    }
  }
  for (const bad of ['../unknown.safetensors', 'Dirty-MossV4.safetensors', 1]) {
    assert.equal((await patch({ overridePatch: { [key]: bad } })).status, 400);
  }
  assert.equal((await api(route)).prompt[1].inputs.unet_name, choices.at(-1).file);
  await patch({ overridePatch: { [key]: null, '10|steps': null }, seedPatch: { mode: 'random', value: 0 }, loras: { tweaks: {} } });
  assert.deepEqual((await api(route)).prompt, original.prompt);
});

test('restarting with a saved Pose model keeps the fixed seed, pose slot and LoRA settings', async () => {
  const flows = await (await fetch(APP + '/api/workflows')).json();
  const flow = flows.find(f => f.modelId === 'moss-image-pose');
  const route = '/api/workflows/' + flow.id;
  const { key, choices } = flow.posePicker;
  const { mapping } = await api(route);
  mapping.images[0].label = 'My pose';
  const body = {
    mapping, seedPatch: { mode: 'fixed', value: 2442 },
    overridePatch: { [key]: choices[5].file, '10|steps': 42 },
    loras: { tweaks: { 7: { strength: 0.65, on: true } } },
  };
  const res = await fetch(APP + route, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: APP }, body: JSON.stringify(body) });
  assert.equal(res.status, 200);
  const before = await res.json();
  assert.equal(before.seed.value, 2442);
  assert.equal(before.imageSlots[0].label, 'My pose');
  await stopApp();
  await startApp();
  const restored = (await (await fetch(APP + '/api/workflows')).json()).filter(f => f.modelId === flow.modelId);
  assert.deepEqual(restored, [before], 'the starter is neither replaced nor duplicated');
  assert.equal((await api(route)).prompt[1].inputs.unet_name, 'Dirty-MossV3.safetensors');
});

test('a newer version on Civitai is offered once, with the file of the kind you have; ✨ Set it up copies the workflows and downloads it', async () => {
  // Named after the file each one loads, the newest version first: that is the one the model starts with.
  assert.deepEqual((await flowsOf()).map(f => f.name), ['Dirty-Moss · V2 8-bit: text to image', 'Dirty-Moss · V2 Full: text to image', 'Dirty-Moss · V1 8-bit: text to image', 'Dirty-Moss · V1 Full: text to image']);
  assert.deepEqual((await api('/api/models/versions')).news, [], 'V2 is the newest: nothing to offer');

  const back = releaseVersion(3600001, 'Dirty-MossV3', [[3600011, 'Dirty-MossV3-CONVROT8.safetensors', 5286831.49], [3600012, 'Dirty-MossV3.safetensors', 9926439.125]], '2026-12-10T10:00:00.000Z');
  try {
    const { news } = await api('/api/models/versions?fresh=1');
    assert.equal(news.length, 1);
    const [n] = news;
    assert.equal(`${n.modelId}|${n.modelName}|${n.used}|${n.latest.tag}|${n.latest.name}|${n.skipped}`, 'dirty-moss|Dirty-Moss|Dirty-MossV2|V3|Dirty-MossV3|false');
    assert.deepEqual(n.flows.map(f => `${f.name} → ${f.newName} (${f.file} → ${f.to.name})`).sort(), [
      'Dirty-Moss · V2 8-bit: text to image → Dirty-Moss · V3 8-bit: text to image (Dirty-MossV2-CONVROT8.safetensors → Dirty-MossV3-CONVROT8.safetensors)',
      'Dirty-Moss · V2 Full: text to image → Dirty-Moss · V3 Full: text to image (Dirty-MossV2.safetensors → Dirty-MossV3.safetensors)',
    ], 'the workflows of the newest version you have (not V1), each with the same kind of file');
    assert(n.flows.every(f => f.to.url.startsWith('https://civitai.com/api/download/models/3600001?fileId=36000') && f.to.size > 5e9), 'with its link and size');

    // Not now: it stays known but isn't pushed; taken back, it is offered again.
    await api('/api/models/versions/skip', { civitaiId: n.civitaiId, versionId: n.latest.versionId });
    assert.equal((await api('/api/models/versions')).news[0].skipped, true);
    await api('/api/models/versions/skip', { civitaiId: n.civitaiId, versionId: n.latest.versionId, on: false });
    assert.equal((await api('/api/models/versions')).news[0].skipped, false);

    const made = await api('/api/models/versions/add', { modelId: 'dirty-moss', versionId: n.latest.versionId });
    assert.equal(made.status, 200, made.error);
    assert.equal(`${made.modelName} ${made.version}`, 'Dirty-Moss V3');
    assert.deepEqual(made.workflows.map(w => `${w.name} ← ${w.like}`).sort(), ['Dirty-Moss · V3 8-bit: text to image ← Dirty-Moss · V2 8-bit: text to image', 'Dirty-Moss · V3 Full: text to image ← Dirty-Moss · V2 Full: text to image']);
    assert.deepEqual(made.downloads.map(d => d.file), ['Dirty-MossV3-CONVROT8.safetensors'], 'only the kind of file that is here is downloaded: the 8-bit one');

    const got = path.join(models, 'Dirty-MossV3-CONVROT8.safetensors');
    for (let i = 0; i < 100 && !(await here(got)); i++) await sleep(100);
    assert((await fs.readFile(got)).equals(civitaiBytes(3600001)), 'the new file is in ComfyUI\'s folder, whole');
    assert(!(await here(path.join(models, 'Dirty-MossV3.safetensors'))), 'the full one is not fetched unasked');
    assert(await here(path.join(models, 'Dirty-MossV2-CONVROT8.safetensors')), 'and V2 stays');

    // The copy loads the new file wherever the old one was named, keeps the rest, and has the new link.
    const copy = await (await fetch(`${APP}/api/workflows/${made.workflows.find(w => w.name.includes('8-bit')).id}`)).json();
    const old = await (await fetch(`${APP}/api/workflows/${n.flows.find(f => f.name.includes('8-bit')).id}`)).json();
    const names = w => JSON.stringify(w.prompt).match(/[\w.-]+\.safetensors/g).sort();
    assert.deepEqual(names(copy), names(old).map(x => (x === 'Dirty-MossV2-CONVROT8.safetensors' ? 'Dirty-MossV3-CONVROT8.safetensors' : x)).sort());
    assert.deepEqual(JSON.parse(JSON.stringify(copy.prompt).replaceAll('Dirty-MossV3-CONVROT8', 'Dirty-MossV2-CONVROT8')), old.prompt, 'nothing else in it changed');
    assert.equal(copy.models.find(l => l.name === 'Dirty-MossV3-CONVROT8.safetensors')?.url, 'https://civitai.com/api/download/models/3600001?fileId=3600011');
    assert(!copy.models.some(l => l.name.includes('V2')) && copy.models.length === old.models.length, 'the text encoder and VAE links stay');
    assert.deepEqual(copy.mapping, old.mapping);

    assert.deepEqual((await api('/api/models/versions?fresh=1')).news, [], 'set up, it is no longer offered');
    assert.equal((await flowsOf()).length, 6, 'and the workflows you had are all still there');
  } finally { back(); }
});

test('✨ Set it up on a file you downloaded yourself: Civitai says what it is and it gets the workflow of the version you have; one Civitai doesn\'t know asks which model it works like', async () => {
  // A V4 the maker put out, downloaded by hand under a name of your own.
  const back = releaseVersion(3700001, 'Dirty-MossV4', [[3700011, 'Dirty-MossV4-CONVROT8.safetensors', 5286831.49], [3700012, 'Dirty-MossV4.safetensors', 9926439.125]], '2026-12-14T10:00:00.000Z');
  try {
    const mine = path.join(models, 'dm4 from civitai.safetensors');
    await fs.writeFile(mine, civitaiBytes(3700001));
    const listed = (await (await fetch(`${APP}/api/models/files?disk=1`)).json()).others.map(f => f.file);
    assert(listed.includes('dm4 from civitai.safetensors'), 'it is among the files no workflow loads');
    const r = await api('/api/models/files/adopt', { path: mine });
    assert.equal(r.status, 200, r.error);
    assert.equal(`${r.modelId}|${r.version}|${r.known.name}|${r.known.version}`, 'dirty-moss|V4|Dirty-Moss|Dirty-MossV4');
    assert.equal(r.workflows.length, 1);
    assert.equal(r.workflows[0].name, 'Dirty-Moss · V4 8-bit: text to image', `named after its version: copied from ${r.workflows[0].like}`);
    const copy = await (await fetch(`${APP}/api/workflows/${r.workflows[0].id}`)).json();
    assert(JSON.stringify(copy.prompt).includes('"dm4 from civitai.safetensors"'), 'it loads the file under the name it has here');
    assert.equal(copy.models.find(l => l.name === 'dm4 from civitai.safetensors')?.url, 'https://civitai.com/api/download/models/3700001?fileId=3700011', 'with Civitai\'s link, to get it again later');
    assert.equal((await api('/api/models/files/adopt', { path: mine })).status, 400, 'once a workflow loads it, there is nothing to set up');

    // One Civitai has never seen: the answer lists the workflows to pick from, the same kind of folder first.
    const own = path.join(models, 'my_own_merge.safetensors');
    await fs.writeFile(own, Buffer.from('not on civitai'));
    const ask = await api('/api/models/files/adopt', { path: own });
    assert.equal(`${ask.pick}|${ask.known}|${ask.offline}|${ask.file}`, 'true|null|false|my_own_merge.safetensors');
    assert(ask.choices.length > 6 && ask.choices.some(c => c.model === 'Dirty-Moss') && ask.choices.every(c => c.id && c.name && c.model));
    assert.deepEqual(ask.choices.filter(c => c.model === 'Dirty-Moss').map(c => c.name.split(' · ')[1].split(':')[0]), ['V4 8-bit', 'V3 8-bit', 'V3 Full', 'V2 8-bit', 'V2 Full', 'V1 8-bit', 'V1 Full'], 'a model\'s newest version first');
    const like = ask.choices.find(c => c.name === 'Dirty-Moss · V2 Full: text to image');
    const picked = await api('/api/models/files/adopt', { path: own, like: like.id });
    assert.equal(picked.workflows[0].name, 'Dirty-Moss · my_own_merge Full: text to image');
    const second = await (await fetch(`${APP}/api/workflows/${picked.workflows[0].id}`)).json();
    assert(JSON.stringify(second.prompt).includes('"my_own_merge.safetensors"') && !second.models.some(l => l.name === 'my_own_merge.safetensors'), 'it loads the file, with no link to offer');

    // Only a model's own file, and only inside ComfyUI's folders.
    const vae = path.join(comfyRoot, 'models', 'vae', 'some_vae.safetensors');
    await fs.writeFile(vae, 'x');
    assert.equal((await api('/api/models/files/adopt', { path: vae })).status, 400);
    assert.equal((await api('/api/models/files/adopt', { path: path.join(tmp, 'data', 'settings.json') })).status, 404);
  } finally { back(); }
});

test('a starter that got a clearer name gives it to the copy you have, unless you named yours yourself', async () => {
  // Before 1.96.1 the V2 workflows had no version in their name ("Dirty-Moss · 8-bit"), next to "V1" ones whose
  // files have none: put two copies back the way they were, and one under a name of its own.
  await stopApp();
  const dir = path.join(tmp, 'data', 'workflows');
  const was = { 'starter:dirty-moss/text-to-image.json': 'Dirty-Moss · 8-bit: text to image', 'starter:dirty-moss/text-to-image-bf16.json': 'Dirty-Moss · Full: text to image', 'starter:dirty-moss/text-to-image-v1.json': 'My favourite' };
  for (const f of await fs.readdir(dir)) {
    const w = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
    if (was[w.source]) await fs.writeFile(path.join(dir, f), JSON.stringify({ ...w, name: was[w.source] }));
  }
  await startApp();
  let flows = [];
  for (let i = 0; i < 100 && !flows.some(f => f.name === 'Dirty-Moss · V2 Full: text to image'); i++) { await sleep(100); flows = await flowsOf(); }
  const starters = flows.filter(f => f.source.startsWith('starter:')).map(f => `${f.source.split('/').pop()} = ${f.name}`).sort();
  assert.deepEqual(starters, ['text-to-image-bf16.json = Dirty-Moss · V2 Full: text to image', 'text-to-image-v1-bf16.json = Dirty-Moss · V1 Full: text to image', 'text-to-image-v1.json = My favourite', 'text-to-image.json = Dirty-Moss · V2 8-bit: text to image']);
  // The newest version leads, and the copies made for V3 and V4 are untouched.
  assert.deepEqual(flows.map(f => f.name).filter(n => /· V\d/.test(n)).map(n => n.split(' · ')[1].split(':')[0]), ['V4 8-bit', 'V3 8-bit', 'V3 Full', 'V2 8-bit', 'V2 Full', 'V1 Full']);
});
