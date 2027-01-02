// Builds the DEMO (5320) and CLEAN (5321) copies tests/screenshots.mjs needs, from the mocks and docs/renders, takes
// the named shots, then stops everything. No personal data: sample renders, empty prompts, seed 0, neutral paths.
//   node tests/demo-shots.mjs create fine-tune loras gallery render-again models voices comfy-setup lms-setup model-files ask   → /tmp/promptmaker-demo/shots/*.png
// Then copy the pngs into docs/screenshots (gallery and ask as .jpg: ffmpeg -q:v 4), and look at every one first.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { startMock } from './mock-lmstudio.mjs';
import { startMockComfy, SAVED_WORKFLOW, releaseVersion } from './mock-comfyui.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = '/tmp/promptmaker-demo';
const names = process.argv.slice(2);
const sleep = ms => new Promise(r => setTimeout(r, ms));
await fs.rm(BASE, { recursive: true, force: true });
for (const d of ['demo/renders', 'data', 'home', 'comfy', 'shots', 'chrome']) await fs.mkdir(path.join(BASE, d), { recursive: true });

const MOCK = 12420, COMFY = 12421;
const mock = startMock(MOCK); await mock.start();
// (The LoRAs shot lists the mock's made-up Civitai LoRAs, with sample renders as their previews.)
const previews = await Promise.all(['woman-cafe', 'lighthouse-storm', 'surfer-sunset', 'mountain-lake'].map(async n => ({ type: 'image/webp', body: await fs.readFile(path.join(ROOT, 'docs/renders', `${n}.webp`)) })));
const comfy = startMockComfy(COMFY, { png: await fs.readFile(path.join(ROOT, 'docs/screenshots/create.png')), root: path.join(BASE, 'comfy'), previews, parts: true }); await comfy.start();
if (names.includes('finish')) Object.assign(comfy.finishing, { enlarger: true, files: true, edits: true });
// Two models' files are "here", so ⬇ Model files shows what they take and 🗑 Delete: empty files of the real sizes
// (they take no room on the disk), plus one no workflow loads.
const GB = 1e9;
for (const [file, size] of [['diffusion_models/Dirty-MossV2-CONVROT8.safetensors', 5.4], ['diffusion_models/Dirty-MossV2.safetensors', 10.2], ['diffusion_models/Dirty-Moss-CONVROT8.safetensors', 5.4], ['diffusion_models/Dirty-Moss.safetensors', 10.2],
  ['diffusion_models/moss_image_sft_int8_convrot.safetensors', 5.4], ['diffusion_models/moss_image_sft_bf16.safetensors', 10.2], ['text_encoders/qwen3.5_9b_w4a8_gptq.safetensors', 7.3], ['text_encoders/qwen3.5_9b_bf16.safetensors', 19.3],
  ['loras/moss_image_sft_pose_control_lora.safetensors', 0.29],
  ['vae/flux2-vae_small.safetensors', 0.25], ['diffusion_models/example_model_v1.safetensors', 12.4]]) {
  const full = path.join(BASE, 'comfy', 'models', file);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await (await fs.open(full, 'w')).close();
  await fs.truncate(full, Math.round(size * GB));
}

// 🆕 A newer version of a model: the fake Civitai's Dirty-Moss gets a V3 for that shot.
if (names.includes('model-update')) releaseVersion(3600001, 'Dirty-MossV3', [[3600011, 'Dirty-MossV3-CONVROT8.safetensors', 5286831.49], [3600012, 'Dirty-MossV3.safetensors', 9926439.125]], '2026-12-10T10:00:00.000Z');
// The 🛡 DoD wipe's progress bar needs a file that takes a few seconds to write over (and this one does take room,
// for as long as the shot lasts).
if (names.includes('wipe-progress')) {
  const full = path.join(BASE, 'comfy', 'models', 'checkpoints', 'old_model_v1.safetensors');
  await fs.mkdir(path.dirname(full), { recursive: true });
  await (await fs.open(full, 'w')).close();
  await fs.truncate(full, Math.round(2.4 * GB));
}

// DEMO: nine rated sample renders, no prompts.
const demo = path.join(BASE, 'demo');
await fs.writeFile(path.join(demo, 'settings.json'), JSON.stringify({ lmStudioUrl: `http://127.0.0.1:${MOCK}`, comfyUrl: `http://127.0.0.1:${COMFY}`, llmModel: 'mock/vision-8b', checkTheme: false }));
const pics = ['mountain-lake', 'lighthouse-storm', 'hands-dough', 'street-musician', 'surfer-sunset', 'old-man-dog', 'woman-cafe', 'woman-bicycle-rain', 'fisherman-dock'];
const titles = ['Mountain lake', 'Lighthouse in a storm', 'Hands kneading dough', 'Street musician', 'Surfer at sunset', 'Old man and his dog', 'Woman in a café', 'Bicycle in the rain', 'Fisherman on the dock']; // plain titles, not prompts: they caption the tiles
const history = [];
let t = Date.now() - 3600e3 * 20;
for (const [i, name] of pics.entries()) {
  const id = randomUUID();
  const file = `${randomUUID()}_0.webp`;
  await fs.copyFile(path.join(ROOT, 'docs/renders', `${name}.webp`), path.join(demo, 'renders', file));
  const createdAt = new Date(t += 3600e3).toISOString();
  history.unshift({ id, createdAt, favorite: false, modelId: 'krea2-raw', modelName: 'Krea 2 RAW', modelKind: 'image', theme: titles[i], llmModel: 'mock/vision-8b', llmName: 'Mock Vision 8B', variations: [{ versions: [{ text: '', instruction: null, createdAt, llmModel: 'mock/vision-8b', llmName: 'Mock Vision 8B' }], renders: [{ id: randomUUID(), seed: 0, files: [{ file, kind: 'image', name: file }], rating: [3, 4, 0, 1, 2, 3, 2, 1, 4][i], count: 1, seedMode: 'random', overrides: {}, createdAt }] }] });
}
// Approved sample videos only: no source prompts or personal file names.
for (const [name, title, modelId, modelName] of [['film-fisherman', 'Fisherman at the harbor', 'joined', 'Sample video'], ['wan-fisherman-moves', 'A moment on the dock', 'wan-animate-2', 'Wan Animate 2'], ['ltx-woman-pier', 'An evening by the sea', 'ltx-2-3', 'LTX 2.3']]) {
  const id = randomUUID(), renderId = randomUUID(), file = `${renderId}_0.mp4`, createdAt = new Date(t += 3600e3).toISOString();
  await fs.copyFile(path.join(ROOT, 'docs/renders', `${name}.mp4`), path.join(demo, 'renders', file));
  history.unshift({ id, createdAt, modelId, modelName, modelKind: 'video', theme: title, variations: [{ versions: [{ text: '', createdAt }], renders: [{ id: renderId, seed: 0, createdAt, files: [{ file, kind: 'video', name: file }] }] }] });
}
if (names.includes('shared-render')) {
  const createdAt = new Date().toISOString();
  history.unshift({ id: 'demo-takes', createdAt, modelId: 'krea2-raw', modelName: 'Krea 2 RAW', modelKind: 'image',
    theme: '', llmModel: 'mock/vision-8b', llmName: 'Mock Vision 8B', length: 'medium', temperature: 0.8, aspectRatio: '1:1', resolution: '1024×1024',
    variations: [1, 2].map(() => ({ versions: [{ text: '', createdAt }], renders: [] })) });
}
await fs.writeFile(path.join(demo, 'history.json'), JSON.stringify(history, null, 2));

const env = { ...process.env, HOME: path.join(BASE, 'home'), XDG_CONFIG_HOME: path.join(BASE, 'home/.config'), XDG_DATA_HOME: path.join(BASE, 'home/.local/share'), SYSTEMCTL_BIN: '/bin/true', LMS_BIN: path.join(BASE, 'home/.lmstudio/bin/lms'), PM_RAM_DIR: path.join(BASE, 'ram'), PM_CIVITAI_API: `http://127.0.0.1:${COMFY}` }; // (no lms there: LM Studio counts as not on the computer, for the lms-setup shot)
const servers = [];
const startApp = (port, data) => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...env, PORT: String(port), PROMPT_MAKER_ELEVENLABS: process.env.PROMPT_MAKER_ELEVENLABS || 'http://127.0.0.1:9', PROMPT_MAKER_DATA: data }, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.push(p);
  let log = '';
  p.stdout.on('data', d => { log += d; if (log.includes('running at')) resolve(); });
  p.stderr.on('data', d => { log += d; });
  setTimeout(() => reject(new Error(`no start on ${port}:\n${log}`)), 20000);
});
await startApp(5320, demo);
// Even the empty copy runs startup cleanup. Keep it away from the creator's live services.
await fs.writeFile(path.join(BASE, 'data/settings.json'), JSON.stringify({ lmStudioUrl: 'http://127.0.0.1:1', comfyUrl: 'http://127.0.0.1:1' }));
if (names.includes('desktop-shortcut')) {
  // Show the direct cable while the other computer is still starting up. Never probe a live worker.
  env.SYSTEMCTL_BIN = path.join(env.HOME, 'fake-systemctl');
  env.PM_NMCLI_BIN = path.join(env.HOME, 'fake-nmcli');
  env.PM_GPU_WORKER_PORT = '0';
  await fs.writeFile(env.SYSTEMCTL_BIN, `#!/bin/sh
case "$*" in
  *list-unit-files*gpu*) echo 'gpu4090-link.service disabled enabled' ;;
  *is-active*gpu4090-link*) echo active ;;
esac
`, { mode: 0o755 });
  await fs.writeFile(env.PM_NMCLI_BIN, "#!/bin/sh\necho 'GENERAL.CONNECTION:GPU4090 Direct'\necho 'WIRED-PROPERTIES.CARRIER:on'\n", { mode: 0o755 });
}
await startApp(5321, path.join(BASE, 'data'));
// Demonstrate the wider rendering controls with a scrubbed, synthetic workflow.
const sampleFlow = structuredClone(SAVED_WORKFLOW);
for (const node of sampleFlow.nodes) {
  if (node.type === 'CLIPTextEncode') node.widgets_values = [''];
  if (node.type === 'KSampler') node.widgets_values[0] = 0;
}
const post = async (route, body) => {
  const response = await fetch(`http://127.0.0.1:5320${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Screenshot fixture failed: ${route} (${response.status})`);
  return response.json();
};
const prepared = await post('/api/workflows/prepare', { json: sampleFlow, name: 'Example image workflow' });
const workflow = await post('/api/workflows', { ...prepared, name: 'Example image workflow', modelId: 'krea2-raw' });
const updated = await fetch(`http://127.0.0.1:5320/api/workflows/${workflow.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seedPatch: { mode: 'fixed', value: 0 }, loras: { tweaks: {}, added: [{ name: 'krea2/detail_slider.safetensors', strength: 0.75, on: true }, { name: 'krea2/film_grain.safetensors', strength: 0.4, on: true }] } }) });
if (!updated.ok) throw new Error(`Screenshot workflow settings failed (${updated.status})`);

await sleep(1500);
// The Library's folders, and how each sample picture "was made": with the demo studio's own starter workflow
// for the model, so 🎨 Render again has settings to show (made-up values, no prompts, seed 0).
{
  const at = `http://127.0.0.1:5320`;
  const post = (url, body) => fetch(at + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  const flow = (await fetch(`${at}/api/workflows`).then(r => r.json())).find(f => f.modelId === 'krea2-raw' && f.supported !== false);
  const all = JSON.parse(await fs.readFile(path.join(demo, 'history.json'), 'utf8'));
  const places = [], people = [];
  for (const e of all) {
    if (e.modelId !== 'krea2-raw') continue;
    for (const r of e.variations[0].renders) {
      if (flow) Object.assign(r, { versionIndex: 0, workflowId: flow.id, workflowName: flow.name });
      if (e.theme === 'Fisherman on the dock') {
        Object.assign(e, { look: 'documentary', length: 'medium', temperature: 0.8 });
        Object.assign(r, { size: '1536×1024', aspect: '3:2', sampler: 'euler', steps: 24, cfg: 3.5, scheduler: 'normal', denoise: 1 });
      }
      (/lake|lighthouse/i.test(e.theme) ? places : people).push(r.id);
    }
  }
  await fs.writeFile(path.join(demo, 'history.json'), JSON.stringify(all, null, 2));
  const made = {};
  for (const name of ['People', 'Places', 'For the film']) made[name] = (await post('/api/library-folders', { name })).id;
  await post('/api/library-folders/move', { renderIds: people.slice(0, 4), folderId: made.People });
  await post('/api/library-folders/move', { renderIds: places, folderId: made.Places });
}
// Two people to keep (sample renders), and what was made with the first one. What they look like stays empty: it goes into prompts.
if (names.includes('people')) {
  const url = async name => `data:image/webp;base64,${(await fs.readFile(path.join(ROOT, 'docs/renders', `${name}.webp`))).toString('base64')}`;
  await post('/api/people', { name: 'Mara', photo: { dataUrl: await url('woman-pier') } });
  const elias = await post('/api/people', { name: 'Elias', photo: { dataUrl: await url('fisherman-dock') } }), { file: photo } = await post('/api/images', { image: await url('fisherman-dock') });
  const all = JSON.parse(await fs.readFile(path.join(demo, 'history.json'), 'utf8')), base = all.find(e => e.modelId === 'krea2-raw');
  for (const [i, [name, theme, likeness]] of [['same-person-storm', 'In the storm', 'close'], ['same-person-harbor-bar', 'Cards in the harbor bar', 'yes']].entries()) {
    const id = randomUUID(), file = `${randomUUID()}_0.webp`, createdAt = new Date(Date.now() - 60e3 * (9 - i)).toISOString();
    await fs.copyFile(path.join(ROOT, 'docs/renders', `${name}.webp`), path.join(demo, 'renders', file));
    all.unshift({ ...base, id, createdAt, modelId: 'krea-2-character', modelName: 'Krea 2 Character', theme, imageFile: photo, person: { id: elias.id, name: 'Elias', photo }, variations: [{ versions: [{ text: '', createdAt }], renders: [{ id: randomUUID(), seed: 0, createdAt, likeness, files: [{ file, kind: 'image', name: file }] }] }] });
  }
  await fs.writeFile(path.join(demo, 'history.json'), JSON.stringify(all, null, 2));
}
// A picture that was made from a pose, for the shot of changing it.
if (names.includes('change-pose')) {
  const at = 'http://127.0.0.1:5320', { newPose, startFrom } = await import('../public/pose-figure.js'), page = newPose('portrait');
  const body = await fs.readFile(path.join(ROOT, 'docs/renders/surfer-sunset.webp'));
  const { file, kept } = await post('/api/images', { image: `data:image/webp;base64,${body.toString('base64')}`, source: { kind: 'pose', page: { ...page, people: [startFrom(page.people[0], 'walking')] } } });
  const flow = (await fetch(`${at}/api/workflows`).then(r => r.json())).find(f => f.maps?.image && f.supported !== false && f.modelKind !== 'video');
  if (!kept || !flow) throw new Error('The sample picture with a pose could not be made.');
  const all = JSON.parse(await fs.readFile(path.join(demo, 'history.json'), 'utf8')), surfer = all.find(e => e.theme === 'Surfer at sunset');
  Object.assign(surfer, { imageFile: file, manual: true });
  Object.assign(surfer.variations[0].renders[0], { workflowId: flow.id, workflowName: flow.name });
  await fs.writeFile(path.join(demo, 'history.json'), JSON.stringify(all, null, 2));
}
// A clean managed installation lets the Services screenshot show Update ComfyUI.
const shotComfy = path.join(BASE, 'data', 'ComfyUI');
if (names.includes('desktop-shortcut')) {
  for (const folder of ['comfy', 'venv/bin']) await fs.mkdir(path.join(shotComfy, folder), { recursive: true });
  for (const file of ['main.py', 'venv/bin/python', '.prompt-maker-setup']) await fs.writeFile(path.join(shotComfy, file), '');
}
// screenshots.mjs launches Chrome with --enable-unsafe-swiftshader for the 3D scene.
const shots = spawn(process.execPath, ['tests/screenshots.mjs', ...names], { cwd: ROOT, env: { ...process.env, OUT: path.join(BASE, 'shots'), CDP_PORT: '9445', SHOT_COMFY_DIR: shotComfy, SHOT_COMFY_URL: `http://127.0.0.1:${COMFY}`, SHOT_LM_URL: `http://127.0.0.1:${MOCK}`, CHROME_DIR: path.join(BASE, 'chrome') }, stdio: 'inherit' });
const code = await new Promise(r => shots.on('close', r));
for (const p of servers) p.kill('SIGTERM');
await mock.stop?.(); await comfy.stop?.();
console.log(`shots done (${code}): ${path.join(BASE, 'shots')}`);
process.exit(code || 0);
