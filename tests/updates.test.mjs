import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { modelTestOptions, normalizeSweep, sweepRows, sweepSetup } from '../public/batches.js';

const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-updates-unit-'));
process.env.PROMPT_MAKER_DATA = scratch;
const { modelLabel } = await import('../lib/lmstudio.js');
const { acquireGpu, releaseModel, withGpu, registerGpuRelease, memoryError } = await import('../lib/gpu.js');
const axis = (target, key, values) => ({ target, key, values });
test('cycles preserve the caption setup, LoRA strength and every combination', () => {
  const sweep = normalizeSweep({ mode: 'combinations', axes: [axis('seed', 'seed', [0, 8]), axis('loraOn', '20', [false, true])] });
  const rows = sweepRows(sweep, 1);
  assert.equal(rows.length, 4);
  const base = { workflowId: 'one', loras: { tweaks: { 20: { strength: .4, on: true } }, added: [{ name: 'generic.safetensors', strength: 100, on: false }] }, overrides: { '3|cfg': 3.5 } };
  const out = rows.map(row => sweepSetup(base, row, { resolution: '1024×1024' }));
  assert.deepEqual(out.map(o => [o.seed.value, o.loras.tweaks[20].on]), [[0,false],[8,false],[0,true],[8,true]]);
  assert(out.every(o => o.loras.tweaks[20].strength === .4 && o.overrides['3|cfg'] === 3.5));
  assert.equal(base.loras.tweaks[20].on, true);
  const cycle = normalizeSweep({ mode: 'cycle', axes: [axis('seed', 'seed', [1,2]), axis('loraStrength', '+generic.safetensors', [0,100,1])] });
  assert.deepEqual(sweepRows(cycle, 4).map(r => r.map(a => a.value)), [[1,0],[2,100],[1,1],[2,0]]);
  assert.throws(() => normalizeSweep({ mode: 'combinations', axes: [axis('seed','seed',Array.from({length: 8},(_,i)=>i)),axis('param','3|steps',Array.from({length: 8},(_,i)=>i+1))] }), /at most 50/);
  assert.throws(() => normalizeSweep({ mode:'cycle',axes:[axis('param','__proto__',[1])] }), /Unknown/);
});
test('compression stays visible exactly once', () => {
  assert.equal(modelLabel('Example 27B','Q4_K_M'), 'Example 27B · Q4_K_M');
  assert.equal(modelLabel('Example 27B Q4_K_M','Q4_K_M'), 'Example 27B Q4_K_M');
});
test('more than twelve added local LoRAs survive saving, take setup and rendering', async () => {
  const wf = await import('../lib/workflows.js');
  await wf.initWorkflows();
  const fixture = JSON.parse(await fs.readFile(new URL('../workflows/krea2-raw/text-to-image.json', import.meta.url), 'utf8'));
  const added = Array.from({ length: 16 }, (_, i) => ({
    name: `local/example_${i + 1}.safetensors`, strength: i === 12 ? -0.5 : 1, on: i !== 13,
  }));
  const saved = await wf.saveWorkflow({ ...fixture, modelId: 'krea2-raw', loras: { tweaks: {}, added } });
  assert.deepEqual(saved.loras.added, added, 'saving must not silently discard later additions');
  let reloaded = await wf.getWorkflow(saved.id);
  assert.deepEqual(reloaded.loras.added, added, 'all choices persist on disk');
  assert.deepEqual((await wf.listWorkflows()).find(w => w.id === saved.id).loras.added, added, 'the UI receives every addition');
  added[12].strength = 0.75;
  await wf.saveWorkflow({ loras: { tweaks: {}, added } }, reloaded);
  reloaded = await wf.getWorkflow(saved.id);
  assert.deepEqual(reloaded.loras.added, added, 'later additions remain adjustable');
  const setup = wf.withSetup(reloaded, { loras: { tweaks: {}, added } });
  assert.deepEqual(setup.loras.added, added, 'queued takes retain every choice');
  const { prompt, applied } = wf.buildPrompt(setup, { text: '', seed: 0 });
  assert.deepEqual(applied.loras.filter(l => l.added).map(({ name, strength }) => ({ name, strength })),
    added.filter(l => l.on).map(({ name, strength }) => ({ name, strength })));
  assert.deepEqual(Object.values(prompt).filter(n => n._meta?.title === 'LoRA (Prompt Maker)').map(n => n.inputs.lora_name),
    added.filter(l => l.on).map(l => l.name), 'enabled additions reach ComfyUI; disabled ones stay out');
});
test('GPU handoff waits, cancels promptly, and unloads before the next owner', async () => {
  const calls = [];
  const srv = http.createServer(async (req,res) => {
    for await (const _ of req) {};
    calls.push(req.url);
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify(req.url === '/api/v1/models' ? {models:[{key:'mock',type:'llm',loaded_instances:[{id:'instance'}]}]} : req.url === '/queue' ? {queue_running:[],queue_pending:[]} : {}));
  });
  await new Promise(r => srv.listen(0,'127.0.0.1',r));
  const settings = {lmStudioUrl:`http://127.0.0.1:${srv.address().port}`,comfyUrl:`http://127.0.0.1:${srv.address().port}`};
  registerGpuRelease('voice', async () => calls.push('stop-voice'));
  try {
    const release = await acquireGpu('brain',settings);
    await assert.rejects(releaseModel(settings, { kind: 'brain', id: 'instance' }), err => err.status === 409);
    assert(!calls.includes('/api/v1/models/unload'), 'manual release leaves active work alone');
    assert(calls.indexOf('/free') > calls.indexOf('stop-voice'));
    const controller = new AbortController();
    const cancelled = acquireGpu('voice',settings,{signal:controller.signal});
    controller.abort();
    await assert.rejects(cancelled, /abort/i);
    let ran = false;
    const next = withGpu('render',settings,{},async () => { ran = true; assert(calls.includes('/api/v1/models/unload')); });
    await new Promise(r => setTimeout(r,25));
    assert.equal(ran,false);
    release(); await next;
    await assert.rejects(withGpu('voice',settings,{},async()=>{throw new Error('CUDA out of memory');}), /Other apps/);
    await withGpu('brain',settings,{},async()=>{}); // failure did not strand the gate
    assert.equal(memoryError(new Error('OutOfMemoryError: CUDA')).status,507);
  } finally { await new Promise(r=>srv.close(r)); }
});
test('FLUX 3 Base variants are scrubbed and use Base sampling settings', async () => {
  for (const quant of ['int8-convrot','bf16','nvfp4']) {
    const w = JSON.parse(await fs.readFile(new URL(`../workflows/flux-3-klein-base/text-to-image-${quant}.json`,import.meta.url),'utf8'));
    assert(w.prompt['1'].inputs.unet_name.includes(quant));
    assert.equal(w.prompt['7'].inputs.steps,50); assert.equal(w.prompt['7'].inputs.cfg,3.5); assert.equal(w.prompt['7'].inputs.seed,0);
    assert.equal(w.prompt['4'].inputs.text,''); assert.equal(w.prompt['5'].inputs.text,'');
    assert.equal(w.prompt['2'].inputs.type,'flux3');
    for (const n of Object.values(w.prompt)) for (const v of Object.values(n.inputs)) if (Array.isArray(v)) assert(w.prompt[v[0]],`missing node ${v[0]}`);
  }
});
test('FLUX edit workflows reuse Base files and route only supplied references to both conditionings', async () => {
  const wf = await import('../lib/workflows.js');
  await wf.initWorkflows();
  for (const quant of ['int8-convrot', 'bf16', 'nvfp4']) {
    const read = file => fs.readFile(new URL(`../workflows/${file}`, import.meta.url), 'utf8').then(JSON.parse);
    const fixture = await read(`flux-3-klein-base-edit/image-edit-${quant}.json`);
    const base = await read(`flux-3-klein-base/text-to-image-${quant}.json`);
    assert.deepEqual(fixture.models, base.models, 'existing downloads are reused');
    const saved = await wf.saveWorkflow({ ...fixture, modelId: 'flux-3-klein-base-edit' });
    const workflow = await wf.getWorkflow(saved.id);
    assert.equal(wf.summary(workflow).maps.size, false, 'size comes from the reference, not the size picker');
    assert.deepEqual(wf.summary(workflow).imageSlots.map(s => s.optional), [false, true, true]);
    for (const imageNames of [['main.png'], ['main.png', 'second.png'], ['main.png', null, 'third.png'], ['main.png', 'second.png', 'third.png']]) {
      const { prompt } = wf.buildPrompt(workflow, { text: 'The finished picture.', imageNames, seed: 42, resolution: '2048×2048' });
      assert.equal(prompt['4'].inputs.text, 'The finished picture.');
      assert.equal(prompt['5'].inputs.text, '');
      assert.equal(prompt['7'].inputs.seed, 42);
      assert.equal(prompt['7'].inputs.cfg, 3.5);
      assert.equal(prompt['7'].inputs.steps, 50);
      assert.deepEqual(['positive', 'negative', 'latent_image'].map(k => prompt['7'].inputs[k]), [['13', 0], ['13', 1], ['13', 2]]);
      assert.deepEqual(prompt['13'].inputs.positive, ['4', 0]);
      assert.deepEqual(prompt['13'].inputs.negative, ['5', 0]);
      assert.equal(prompt['13'].inputs['resolution.megapixels'], 1);
      for (let i = 0; i < 3; i++) {
        assert.equal(prompt[String(10 + i)]?.inputs.image, imageNames[i] || undefined);
        assert.deepEqual(prompt['13'].inputs[`images.image${i}`], imageNames[i] ? [String(10 + i), 0] : undefined);
      }
      for (const n of Object.values(prompt)) for (const v of Object.values(n.inputs)) if (Array.isArray(v)) assert(prompt[v[0]], `missing node ${v[0]}`);
    }
  }
});
test('editing prompts acknowledge the supplied picture and keep unrelated details across takes', async () => {
  const { buildRequestText } = await import('../lib/prompt.js');
  const model = JSON.parse(await fs.readFile(new URL('../playbooks/flux-3-klein-base-edit.json', import.meta.url), 'utf8'));
  for (const imageRole of ['reference', 'recreate', 'character']) {
    const request = buildRequestText(model, { hasImage: true, imageRole, theme: 'make the jacket blue', length: 'medium' }, { index: 1, count: 2, previous: ['Previous caption.'] });
    assert(request.includes('generator WILL receive this picture'));
    assert(!request.includes('will NOT receive'));
    assert(request.includes('preserve everything outside that edit'));
    assert(request.includes('Keep the picture’s framing, camera angle and lighting'));
  }
  const textOnly = buildRequestText({ ...model, task: 'picture' }, { hasImage: true, imageRole: 'reference', theme: 'a new scene', length: 'short' });
  assert(textOnly.includes('will NOT receive'), 'text-to-image reference behavior is unchanged');
});
test.after(async () => { await fs.rm(scratch,{recursive:true,force:true}); });

test('MiniMax small exports use a full generation canvas and retain the requested output size', async () => {
  const { buildPrompt } = await import('../lib/workflows.js');
  const path = 'minimax-h3-image/text-to-image.json';
  const workflow = JSON.parse(await fs.readFile(new URL('../workflows/' + path, import.meta.url)));
  workflow.source = 'starter:' + path;
  const build = resolution => buildPrompt(workflow, { text: '', resolution });
  const { prompt, applied } = build('896×1184');
  assert.equal(applied.size, '896×1184');
  assert.ok(prompt['5'].inputs.width * prompt['5'].inputs.height >= 2048 ** 2);
  const resize = prompt[prompt['9'].inputs.images[0]];
  assert.equal(resize.class_type, 'ImageScale');
  assert.deepEqual(resize.inputs, { image: ['8', 0], width: 896, height: 1184, upscale_method: 'lanczos', crop: 'disabled' });
  assert.deepEqual(build('2048×2048').prompt['9'].inputs.images, ['8', 0]);
  // On a card with 32 GB or more, the canvas is 16 megapixels (the model's best), for its own 4-megapixel sizes too.
  const big = resolution => buildPrompt(workflow, { text: '', resolution, gpuMemory: 96 * 2 ** 30 });
  const small = big('896×1184');
  assert.equal(small.applied.size, '896×1184');
  assert.deepEqual([small.prompt['5'].inputs.width, small.prompt['5'].inputs.height], [3584, 4736]);
  assert.deepEqual(small.prompt[small.prompt['9'].inputs.images[0]].inputs.width, 896);
  const square = big('2048×2048');
  assert.deepEqual([square.prompt['5'].inputs.width, square.prompt['5'].inputs.height], [4096, 4096]);
  assert.equal(square.prompt[square.prompt['9'].inputs.images[0]].inputs.width, 2048);
  assert.deepEqual(big('4096×4096').prompt['9'].inputs.images, ['8', 0]);
  assert.equal(buildPrompt(workflow, { text: '', resolution: '2048×2048', gpuMemory: 24 * 2 ** 30 }).prompt['5'].inputs.width, 2048);
  workflow.source = 'upload';
  assert.equal(build('896×1184').prompt['5'].inputs.width, 896);
});

test('FLUX 3 Klein Fast ships scrubbed with the distilled file at its settings, sharing the rest with Base', async () => {
  const read = file => fs.readFile(new URL(`../workflows/flux-3-klein-base/${file}`, import.meta.url), 'utf8').then(JSON.parse);
  const fast = await read('text-to-image-fast-int8-convrot.json');
  const base = await read('text-to-image-int8-convrot.json');
  assert.equal(fast.prompt['1'].inputs.unet_name, 'flux3-image-klein-int8-convrot.safetensors');
  assert.deepEqual([fast.prompt['7'].inputs.steps, fast.prompt['7'].inputs.cfg, fast.prompt['7'].inputs.seed], [16, 1, 0]);
  assert.deepEqual([fast.prompt['4'].inputs.text, fast.prompt['5'].inputs.text], ['', '']);
  assert.equal(fast.models[0].name, fast.prompt['1'].inputs.unet_name);
  assert(fast.models[0].url.endsWith('/diffusion_models/flux3-image-klein-int8-convrot.safetensors'));
  assert.deepEqual(fast.models.slice(1), base.models.slice(1), 'the text encoder and VAE are the ones Base has');
  // Base stays the workflow a new person starts on: the first by name.
  const names = [];
  for (const f of await fs.readdir(new URL('../workflows/flux-3-klein-base/', import.meta.url))) names.push((await read(f)).name);
  assert.notEqual(names.sort((x, y) => x.localeCompare(y))[0], fast.name);
});

test('a node pack folder cloned from another repo is moved aside and the named one fetched', async () => {
  const { installPack } = await import('../lib/comfy-setup.js');
  const { execFileSync } = await import('node:child_process');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-pack-'));
  const repo = async (name, file) => {
    const dir = path.join(root, name);
    await fs.mkdir(dir);
    git(dir, 'init', '-q');
    await fs.writeFile(path.join(dir, file), '');
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'one');
    return `file://${dir}`;
  };
  const first = await repo('first', 'first.py');
  const second = await repo('second', 'second.py');
  // A ComfyUI Prompt Maker set up (what installPack checks for), with the first pack under the shared name.
  const comfy = path.join(root, 'ComfyUI');
  for (const d of ['comfy', 'venv/bin', 'custom_nodes']) await fs.mkdir(path.join(comfy, d), { recursive: true });
  for (const f of ['main.py', 'venv/bin/python', '.prompt-maker-setup']) await fs.writeFile(path.join(comfy, f), '');
  git(path.join(comfy, 'custom_nodes'), 'clone', '-q', first, 'Shared-Name');
  const calls = [];
  const hooks = { stop: async () => calls.push('stop'), start: async () => calls.push('start') };
  await installPack(comfy, { name: 'Shared-Name', repo: second }, hooks);
  const nodes = path.join(comfy, 'custom_nodes');
  assert.equal(git(path.join(nodes, 'Shared-Name'), 'remote', 'get-url', 'origin').trim(), second);
  assert.deepEqual((await fs.readdir(path.join(nodes, 'Shared-Name'))).filter(f => f.endsWith('.py')), ['second.py']);
  assert.deepEqual((await fs.readdir(path.join(nodes, 'Shared-Name.disabled'))).filter(f => f.endsWith('.py')), ['first.py'], 'the other pack is kept, where ComfyUI skips it');
  assert.deepEqual(calls, ['stop', 'start'], 'ComfyUI restarts to load it');
  // Installed again: the right repo is brought up to date in place, nothing else moves.
  await installPack(comfy, { name: 'Shared-Name', repo: second }, hooks);
  assert.deepEqual((await fs.readdir(nodes)).sort(), ['Shared-Name', 'Shared-Name.disabled']);
});

test('ComfyUI gets CUDA_HOME from its own venv when the computer has no CUDA toolkit', async () => {
  const { cudaHomeFor } = await import('../lib/services.js');
  const venv = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-venv-'));
  const python = path.join(venv, 'bin', 'python');
  await fs.mkdir(path.dirname(python), { recursive: true });
  await fs.writeFile(python, '');
  const toolkit = await fs.access('/usr/local/cuda/include/cuda_runtime.h').then(() => true, () => false);
  assert.equal(await cudaHomeFor(python, {}), null, 'no headers in the venv: nothing to point at');
  for (const cu of ['cu12', 'cu13']) {
    await fs.mkdir(path.join(venv, 'lib', 'python3.14', 'site-packages', 'nvidia', cu, 'include'), { recursive: true });
    await fs.writeFile(path.join(venv, 'lib', 'python3.14', 'site-packages', 'nvidia', cu, 'include', 'cuda_runtime.h'), '');
  }
  if (!toolkit) assert.equal(await cudaHomeFor(python, {}), path.join(venv, 'lib', 'python3.14', 'site-packages', 'nvidia', 'cu13'), 'the newest CUDA the venv has');
  assert.equal(await cudaHomeFor(python, { CUDA_HOME: '/opt/cuda' }), null, 'a CUDA_HOME of your own stays');
  assert.equal(await cudaHomeFor(python, { CUDA_PATH: 'C:\\CUDA' }), null, 'and CUDA_PATH too');
});
test('MOSS Image and Dirty-Moss ship scrubbed, at the template settings, each variant with its own files', async () => {
  const wf = await import('../lib/workflows.js');
  const read = file => fs.readFile(new URL(`../workflows/${file}`, import.meta.url), 'utf8').then(JSON.parse);
  const flows = { 'moss-image/text-to-image.json': ['moss_image_sft_int8_convrot.safetensors', 'qwen3.5_9b_w4a8_gptq.safetensors'], 'moss-image/text-to-image-bf16.json': ['moss_image_sft_bf16.safetensors', 'qwen3.5_9b_bf16.safetensors'],
    'dirty-moss/text-to-image.json': ['Dirty-MossV2-CONVROT8.safetensors', 'qwen3.5_9b_w4a8_gptq.safetensors'], 'dirty-moss/text-to-image-bf16.json': ['Dirty-MossV2.safetensors', 'qwen3.5_9b_bf16.safetensors'],
    'dirty-moss/text-to-image-v1.json': ['Dirty-Moss-CONVROT8.safetensors', 'qwen3.5_9b_w4a8_gptq.safetensors'], 'dirty-moss/text-to-image-v1-bf16.json': ['Dirty-Moss.safetensors', 'qwen3.5_9b_bf16.safetensors'] };
  const names = [];
  for (const [file, [unet, clip]] of Object.entries(flows)) {
    const w = await read(file);
    names.push(w.name);
    assert.equal(w.comfyui, '0.43.0', `${file}: the ComfyUI that brought MOSS Image`);
    assert.equal(w.prompt['1'].inputs.unet_name, unet); assert.equal(w.prompt['2'].inputs.clip_name, clip); assert.equal(w.prompt['2'].inputs.type, 'moss_image');
    assert.deepEqual([w.prompt['7'].inputs.steps, w.prompt['7'].inputs.cfg, w.prompt['7'].inputs.sampler_name, w.prompt['7'].inputs.scheduler, w.prompt['7'].inputs.seed], [25, 2.5, 'er_sde', 'simple', 0]);
    assert.equal(w.prompt['4'].inputs.text, ''); assert.equal(w.prompt['5'].inputs.text, '');
    assert.deepEqual(w.prompt['7'].inputs.model, ['10', 0], 'sampled through skip layer guidance, as the template does');
    assert.equal(w.prompt['10'].inputs.single_layers, '22');
    for (const n of Object.values(w.prompt)) for (const v of Object.values(n.inputs)) if (Array.isArray(v)) assert(w.prompt[v[0]], `${file}: missing node ${v[0]}`);
    assert.deepEqual(w.models.map(m => m.name), [unet, clip, 'flux2-vae_small.safetensors'], `${file}: a link for every file it loads`);
    const main = w.models[0].url;
    if (file.startsWith('dirty-moss/')) assert.match(main, /^https:\/\/civitai\.com\/api\/download\/models\/\d+\?fileId=\d+$/, 'Dirty-Moss lives on Civitai');
    else assert.match(main, /^https:\/\/huggingface\.co\/Comfy-Org\/MOSS-Image\/resolve\/main\/diffusion_models\//);
    // The size picked goes in, snapped to the 16 the model needs.
    const built = wf.buildPrompt({ ...w, id: 'x', overrides: {} }, { text: 'a sign that says "OPEN"', resolution: '1152×1440', aspectRatio: '4:5', seed: 7 }, null);
    assert.deepEqual([built.prompt['6'].inputs.width, built.prompt['6'].inputs.height, built.prompt['7'].inputs.seed, built.prompt['4'].inputs.text, built.prompt['5'].inputs.text], [1152, 1440, 7, 'a sign that says "OPEN"', '']);
    assert.equal(built.applied.size, '1152×1440');
  }
  // The 8-bit one of the newest version is the one a model starts with (workflows list by name, a newer version first),
  // and each Dirty-Moss says which version's file it loads.
  const sorted = names.map(name => ({ name })).sort(wf.byName).map(w => w.name);
  assert.deepEqual(sorted.slice(0, 5), ['Dirty-Moss · V2 8-bit: text to image', 'Dirty-Moss · V2 Full: text to image', 'Dirty-Moss · V1 8-bit: text to image', 'Dirty-Moss · V1 Full: text to image', 'MOSS Image · 8-bit: text to image']);
  const order = list => list.map(name => ({ name })).sort(wf.byName).map(w => w.name);
  assert.deepEqual(order(['M · V2 8-bit', 'M · V10 Full', 'M · my merge', 'M · V2.1 8-bit', 'Another', 'M · V10 8-bit', 'M · 8-bit']), ['Another', 'M · V10 8-bit', 'M · V10 Full', 'M · V2.1 8-bit', 'M · V2 8-bit', 'M · 8-bit', 'M · my merge']);
  for (const id of ['moss-image', 'dirty-moss']) {
    const m = JSON.parse(await fs.readFile(new URL(`../playbooks/${id}.json`, import.meta.url), 'utf8'));
    assert(m.resolutions.includes(m.defaults.resolution) && m.aspectRatios.includes(m.defaults.aspectRatio));
    for (const r of m.resolutions) assert(r.split('×').every(n => Number(n) % 16 === 0), `${id}: ${r} is a size the model takes (multiples of 16)`);
  }
});
test('MOSS Image Pose sends the guide to both encoders, sizes from it and saves only the decoded picture', async () => {
  const wf = await import('../lib/workflows.js');
  const w = JSON.parse(await fs.readFile(new URL('../workflows/moss-image-pose/pose.json', import.meta.url), 'utf8'));
  assert.equal(w.format, wf.EXPORT_FORMAT);
  assert.equal(w.prompt['4'].inputs.image, 'example.png');
  assert.equal(w.prompt['10'].inputs.seed, 0);
  for (const id of ['8', '9']) assert.equal(w.prompt[id].inputs.prompt, '');
  const { prompt, applied } = wf.buildPrompt(w, { imageNames: ['guide.png'], text: 'A dancer.', resolution: '2048×2048', seed: 42 });
  assert.equal(applied.size, undefined);
  assert.equal(prompt['4'].class_type, 'LoadImage');
  assert.equal(prompt['4'].inputs.image, 'guide.png');
  assert.equal(prompt['5'].class_type, 'GetImageSize');
  assert.deepEqual(prompt['5'].inputs.image, ['4', 0]);
  assert.equal(prompt['6'].class_type, 'EmptyLatentImage');
  assert.deepEqual(prompt['6'].inputs, { width: ['5', 0], height: ['5', 1], batch_size: 1 });
  assert.equal(prompt['7'].class_type, 'LoraLoaderModelOnly');
  assert.deepEqual(prompt['7'].inputs, { model: ['1', 0], lora_name: w.models[3].name, strength_model: 1 });
  assert.equal(prompt['2'].inputs.type, 'moss_image');
  for (const id of ['8', '9']) {
    assert.equal(prompt[id].class_type, 'TextEncodeMOSSImageEdit');
    assert.deepEqual(prompt[id].inputs, { clip: ['2', 0], prompt: id === '8' ? 'A dancer.' : '', edit_format: 'ai-toolkit', image_strength: 1, 'images.image_0': ['4', 0], vae: ['3', 0] });
  }
  assert.equal(prompt['10'].class_type, 'KSampler');
  assert.deepEqual(prompt['10'].inputs, { model: ['7', 0], positive: ['8', 0], negative: ['9', 0], latent_image: ['6', 0], seed: 42, steps: 30, cfg: 4, sampler_name: 'euler', scheduler: 'simple', denoise: 1 });
  assert.equal(prompt['11'].class_type, 'VAEDecode');
  assert.deepEqual(prompt['11'].inputs, { samples: ['10', 0], vae: ['3', 0] });
  const outputs = Object.values(prompt).filter(n => /Save|Preview/.test(n.class_type));
  assert.deepEqual(outputs.map(n => [n.class_type, n.inputs.images]), [['SaveImage', ['11', 0]]]);
});

test('model tests can mix Pose versions with other workflows and keep Create independent', async () => {
  const { posePicker } = await import('../lib/moss-pose.js');
  const { key, choices } = posePicker;
  const pose = { id: 'starter', posePicker, overrides: { [key]: choices[7].file, '10|steps': 18 } };
  const upload = { id: 'upload', overrides: {} };
  const flows = [pose, upload];
  const before = structuredClone(flows);
  const options = modelTestOptions(flows, pose.id);
  const checked = (ids, active = pose.id) => modelTestOptions(flows, active, ids).filter(o => o.checked).map(o => o.id);
  const ids = options.map(o => o.id);
  assert.equal(new Set(ids).size, 11);
  assert.deepEqual(checked(), [ids[7]]);
  assert.deepEqual(checked([pose.id]), [ids[7]], 'the old tick selects one version');
  assert.deepEqual(checked([], upload.id), []);
  assert.deepEqual(checked(['gone'], upload.id), [upload.id]);
  assert.deepEqual(checked([ids[4], upload.id, ids[0], 'gone']), [ids[0], ids[4], upload.id]);
  assert.equal(options.at(-1).flow, upload);
  for (const [i, c] of choices.entries()) {
    const { flow } = options[i];
    assert.equal(flow.id, pose.id);
    assert.deepEqual(flow.overrides, { '10|steps': 18, ...(i ? { [key]: c.file } : {}) });
  }
  assert.deepEqual(flows, before);
  pose.overrides[key] = choices[2].file;
  assert.deepEqual(checked([ids[7]]), [ids[7]], 'explicit ticks stay fixed when Create changes');
  assert.equal(options[7].flow.overrides[key], choices[7].file, 'the queued version is independent as well');
});

test('queued Pose runs use their original pair of files and keep the guide, including old runs with no model override', async () => {
  const wf = await import('../lib/workflows.js');
  const { withPoseFiles } = await import('../lib/moss-pose.js');
  const original = JSON.parse(await fs.readFile(new URL('../workflows/moss-image-pose/pose.json', import.meta.url), 'utf8'));
  const w = { ...original, modelId: 'moss-image-pose', source: 'starter:moss-image-pose/pose.json' };
  const { key, choices } = wf.summary(w).posePicker;
  const today = withPoseFiles(wf.withSetup(w, { overrides: { [key]: choices[5].file } }));
  assert.deepEqual(wf.summary(today).posePicker.choices, choices, 'the picker is available with either pair of loaders');
  const inputs = { text: 'A dancer.', imageNames: ['guide.png'], seed: 42 };
  const base = wf.buildPrompt(w, inputs).prompt;
  for (const [i, c] of choices.entries()) {
    const setup = { overrides: i ? { [key]: c.file } : {} };
    const { prompt } = wf.buildPrompt(wf.withSetup(today, setup), inputs);
    const expected = structuredClone(base);
    expected[1].inputs.unet_name = c.file;
    expected[2].inputs.clip_name = c.size === '8-bit' ? 'qwen3.5_9b_w4a8_gptq.safetensors' : 'qwen3.5_9b_bf16.safetensors';
    assert.deepEqual(prompt, expected, c.file);
  }
  assert.equal(wf.buildPrompt(today, inputs).prompt[1].inputs.unet_name, choices[5].file, 'the current choice is untouched');
  assert.deepEqual(wf.buildPrompt(w, inputs).prompt, base, 'the starter remains SFT 8-bit');
  const custom = { ...w, source: '' };
  assert.equal(wf.summary(custom).posePicker, undefined, 'an uploaded copy keeps its own model');
  assert.deepEqual(wf.buildPrompt(wf.withSetup(custom, today), inputs).prompt, base);
});

test('pose stays a body guide when saved, in chains, suggestions, checks and later takes', async () => {
  const { getModel, normalizeModel, normalizeStep } = await import('../lib/store.js');
  const { buildRequestText, buildSurpriseMessages, buildCheckMessages } = await import('../lib/prompt.js');
  const model = normalizeModel(await getModel('moss-image-pose'));
  assert.deepEqual(model.imageRoles, ['pose']);
  assert.equal(normalizeStep({ modelId: model.id, use: 'pose' }, 1).use, 'pose');
  const p = { hasImage: true, imageRole: 'pose', theme: 'a dancer in green', length: 'medium', sourcePrompt: 'Unrelated previous scene', resolution: '2048×2048', aspectRatio: '1:1' };
  for (const [i, look] of ['', 'none', 'fashion', ''].entries()) {
    const request = buildRequestText(model, { ...p, look }, { index: i + 1, count: 5, previous: ['Earlier take.'] });
    assert.match(request, /role = "pose".*generator WILL receive it and follow it/);
    assert.match(request, /Never describe the stick figure, its colours or the black background/);
    assert.match(request, /one or two plain sentences/);
    assert.match(request, /keeping the same pose and framing/);
    assert.match(request, /whole body.*head to toe/);
    assert.doesNotMatch(request, /will NOT receive|Unrelated previous scene|2048×2048|Aspect ratio:|a different moment, action or pose/);
    if (look === 'fashion') assert.match(request, /Fashion/);
    if (look === 'none') assert.match(request, /No look/);
  }
  assert.match(buildRequestText(model, { ...p, theme: '' }), /Choose a person, clothes and a setting/);
  assert.match(buildSurpriseMessages({ model, role: 'pose', imageDataUrl: 'guide' })[1].content.at(-1).text, /Read only the body position/);
  assert.match(buildCheckMessages({ ...p, role: 'pose', text: 'A dancer.' })[1].content, /pose picture sets the body position/);
});

test('loaded render models are grouped per workflow, a part in one group only', async () => {
  const { groupRenderModels } = await import('../lib/gpu.js');
  const part = (id, name, role, gb) => ({ id, name, role, bytes: gb * 2 ** 30, device: 'cuda:0' });
  const moss = { id: 'a', name: 'MOSS Image · 8-bit: text to image', modelName: 'MOSS Image', files: ['moss.safetensors', 'qwen.safetensors', 'vae.safetensors'], usedAt: 9 };
  const dirty = { id: 'b', name: 'Dirty-Moss · 8-bit: text to image', modelName: 'Dirty-Moss', files: ['dirty.safetensors', 'qwen.safetensors', 'vae.safetensors'], usedAt: 1 };
  const edit = { id: 'c', name: 'MOSS Image Edit: change a picture', modelName: 'MOSS Image Edit', files: [...moss.files], usedAt: 3 };
  // One model loaded: its three parts are one group, main model first, though another workflow shares two of the files and rendered later.
  let groups = groupRenderModels([part('v', 'vae.safetensors', 'vae', 0.1), part('m', 'dirty.safetensors', 'main', 5), part('t', 'qwen.safetensors', 'text', 5)], [moss, dirty]);
  assert.deepEqual(groups.map(g => [g.name, g.models.map(m => m.id).join(''), g.bytes]), [['Dirty-Moss · 8-bit: text to image', 'mtv', 10.1 * 2 ** 30]]);
  // Two workflows that load the very same files: the one rendered last is named.
  groups = groupRenderModels([part('m', 'moss.safetensors', 'main', 5), part('t', 'qwen.safetensors', 'text', 5)], [edit, moss]);
  assert.deepEqual(groups.map(g => g.workflowId), ['a']);
  // Two main models at once: the shared parts go to the one used last, the other keeps its own; what no workflow loads comes last.
  groups = groupRenderModels([part('m1', 'moss.safetensors', 'main', 5), part('m2', 'dirty.safetensors', 'main', 5), part('t', 'qwen.safetensors', 'text', 5), part('x', 'AutoencoderKL', null, 1), part('two', 'clip_l.safetensors + t5.safetensors', 'text', 2)], [moss, dirty]);
  assert.deepEqual(groups.map(g => [g.workflowId, g.models.map(m => m.id).join(',')]), [['a', 'm1,t'], ['b', 'm2'], [null, 'two,x']]);
  // Neither has rendered: the plainer workflow (the model itself, not its Edit version) is named.
  groups = groupRenderModels([part('m', 'moss.safetensors', 'main', 5)], [{ ...edit, usedAt: 0, nodes: 14 }, { ...moss, usedAt: 0, nodes: 10 }]);
  assert.deepEqual(groups.map(g => g.workflowId), ['a']);
  assert.deepEqual(groupRenderModels([], [moss]), []);
});
