// 🗑 in ⬇ Model files (lib/models.js): what a model file takes on the disk, the files no workflow loads, and
// deleting them. On a throwaway ComfyUI folder with its own data folder; nothing of yours is touched.
// Usage: node --test tests/model-files.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-model-files-unit-'));
process.env.PROMPT_MAKER_DATA = path.join(tmp, 'data');
process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
const models = await import('../lib/models.js');
const wipe = await import('../lib/wipe.js');
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

const root = path.join(tmp, 'ComfyUI', 'models');
const folders = {
  checkpoints: [path.join(root, 'checkpoints')],
  diffusion_models: [path.join(root, 'unet'), path.join(root, 'diffusion_models')],
  text_encoders: [path.join(root, 'text_encoders')],
  vae: [path.join(root, 'vae')],
  loras: [path.join(root, 'loras')],
  custom_nodes: [path.join(tmp, 'ComfyUI', 'custom_nodes')],
  vae_approx: [path.join(root, 'vae_approx')],
};
const put = async (rel, bytes = 1000) => {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, Buffer.alloc(bytes, 7));
  return file;
};
const here = file => fs.stat(file).then(() => true, () => false);
// A delete that's over: the job, once nothing is running any more.
const finished = async job => (job.state === 'done' ? job : models.removalDone());

test('a file that is here says where it is and what it takes; one in an older folder name is found too', async () => {
  const model = await put('unet/main.safetensors', 5000);
  const vae = await put('vae/pixels.safetensors', 300);
  const files = [
    { file: 'main.safetensors', folder: 'unet', at: 'main.safetensors', have: true }, // (a workflow's link may still say "unet")
    { file: 'pixels.safetensors', folder: 'vae', at: 'pixels.safetensors', have: true },
    { file: 'gone.safetensors', folder: 'vae', at: '', have: false },
  ];
  await models.onDisk(folders, files);
  assert.deepEqual([files[0].path, files[0].bytes], [model, 5000]);
  assert.deepEqual([files[1].path, files[1].bytes], [vae, 300]);
  assert.equal(files[2].path, undefined, "a file that isn't here has no place");
});

test('the files no workflow loads: the parts of a model only, biggest first, not LoRAs or what node packs keep', async () => {
  await put('text_encoders/old_reader.safetensors', 900);
  await put('unet/sub/old_model.safetensors', 4000);
  await put('loras/mine.safetensors', 50); // yours to pick from: not a left-over
  await put('vae_approx/preview.pth', 10); // ComfyUI's own
  await put('text_encoders/notes.txt', 10);
  await put('vae/half.safetensors.part', 10); // a download that stopped
  const others = await models.otherFiles(folders, new Set(['main.safetensors', 'pixels.safetensors']));
  assert.deepEqual(others.map(f => [f.file, f.folder, f.bytes]), [['old_model.safetensors', 'diffusion_models', 4000], ['old_reader.safetensors', 'text_encoders', 900]]);
  assert.equal(others[0].name, 'sub/old_model.safetensors', 'with its folder inside the models folder');
  assert.equal(others[0].role, 'The model', 'and what it is, in plain words');
  assert.deepEqual((await models.otherFiles(folders, new Set(), ['loras'])).map(f => f.name), ['mine.safetensors'], 'the LoRAs, when asked for them');
});

test('deleting takes the file off the disk, and its own folder when that is left empty', async () => {
  const old = path.join(root, 'unet', 'sub', 'old_model.safetensors');
  const job = await finished(await models.deleteFiles(folders, [old]));
  assert.deepEqual([job.state, job.removed.map(f => f.name), job.freed, job.failed], ['done', ['sub/old_model.safetensors'], 4000, []]);
  assert(!(await here(old)), 'the file is gone');
  assert(!(await here(path.dirname(old))), 'and so is the folder it was alone in');
  assert(await here(path.join(root, 'unet')), "ComfyUI's own folder stays");
  assert.equal(models.removalStatus().state, 'done');
});

test('only model files inside ComfyUI\'s model folders: anything else is refused, and nothing is deleted', async () => {
  const outside = path.join(tmp, 'mine.safetensors');
  await fs.writeFile(outside, 'x');
  const notes = path.join(root, 'text_encoders', 'notes.txt');
  const node = path.join(tmp, 'ComfyUI', 'custom_nodes', 'pack', 'weights.safetensors');
  await fs.mkdir(path.dirname(node), { recursive: true });
  await fs.writeFile(node, 'x');
  const sneaky = path.join(root, 'vae', '..', '..', '..', '..', 'mine.safetensors');
  const keep = path.join(root, 'vae', 'pixels.safetensors');
  for (const bad of [outside, notes, node, sneaky, path.join(root, 'vae'), '']) {
    await assert.rejects(models.deleteFiles(folders, [keep, bad]), /leaves it alone|isn't a file/, `refused: ${bad}`);
  }
  for (const f of [outside, notes, node, keep]) assert(await here(f), `still there: ${f}`);
  await assert.rejects(models.deleteFiles(folders, [path.join(root, 'vae', 'never.safetensors')]), /aren't on the disk any more/);
});

test('a file a render that is running or waiting loads stays; the rest go', async () => {
  const busy = await put('checkpoints/rendering.safetensors', 700);
  const idle = await put('checkpoints/idle.safetensors', 800);
  const dropped = [];
  const job = await finished(await models.deleteFiles(folders, [busy, idle], { inQueue: async names => names.filter(n => n === 'rendering.safetensors'), letGo: async file => { dropped.push(file); } }));
  assert.deepEqual(job.removed.map(f => f.file), ['idle.safetensors']);
  assert.match(job.failed[0].error, /render that's running or waiting/);
  assert.deepEqual([await here(busy), await here(idle)], [true, false]);
  assert.deepEqual(dropped, ['idle.safetensors'], 'ComfyUI is asked to let go of the one that goes, not the other');
  assert.equal(job.freed, 800);
});

test('a shortcut: the shortcut goes, the file it points to stays, and no room is counted as freed', async t => {
  const real = path.join(tmp, 'elsewhere', 'shared.safetensors');
  await fs.mkdir(path.dirname(real), { recursive: true });
  await fs.writeFile(real, Buffer.alloc(2000));
  const link = path.join(root, 'checkpoints', 'shared.safetensors');
  try { await fs.symlink(real, link); } catch { return t.skip('no symlinks here'); }
  const files = [{ file: 'shared.safetensors', folder: 'checkpoints', at: 'shared.safetensors', have: true }];
  await models.onDisk(folders, files);
  assert.deepEqual([files[0].bytes, files[0].link], [2000, true]);
  const job = await finished(await models.deleteFiles(folders, [link]));
  assert.deepEqual([job.freed, job.kept.map(k => k.target)], [0, [real]]);
  assert.deepEqual([await here(link), await here(real)], [false, true]);
});

test('🛡 DoD wipe on: the file is written over first, unless this delete says an ordinary one will do', async () => {
  wipe.setDodWipe(true);
  try {
    const a = await put('vae/wiped.safetensors', 9000);
    const b = await put('vae/plain.safetensors', 9000);
    // Each file is held open, to see what was left of it once its name is gone.
    const [aSeen, bSeen] = [await fs.open(a, 'r'), await fs.open(b, 'r')];
    const wiped = await finished(await models.deleteFiles(folders, [a]));
    assert.deepEqual([wiped.wipe, wiped.removed.length, (await aSeen.stat()).size], [true, 1, 0], 'written over and emptied before it went');
    const plain = await finished(await models.deleteFiles(folders, [b], { plain: true }));
    assert.deepEqual([plain.wipe, plain.removed.length], [false, 1]);
    assert((await bSeen.readFile()).every(x => x === 7), 'an ordinary delete: its bytes were left as they were');
    await aSeen.close();
    await bSeen.close();
  } finally {
    wipe.setDodWipe(false);
  }
});

test('DoD wipe failure is reported for that model only, with no space credited and no ordinary deletion', async t => {
  wipe.setDodWipe(true);
  t.after(() => wipe.setDodWipe(false));
  const a = await put('vae/failed.safetensors', 1000);
  const b = await put('vae/success.safetensors', 2000);
  const { open } = fs;
  t.mock.method(fs, 'open', async (file, ...args) => {
    const fh = await open(file, ...args);
    if (file === a) t.mock.method(fh, 'read', async () => ({ bytesRead: 0 }));
    return fh;
  });
  const job = await finished(await models.deleteFiles(folders, [a, b], { letGo: async () => wipe.setDodWipe(false) }));
  assert.equal(job.wipe, true);
  assert.deepEqual(job.failed.map(f => f.file), [path.basename(a)]);
  assert.match(job.failed[0].error, /verification/);
  assert.deepEqual(job.removed.map(f => f.file), [path.basename(b)]);
  assert.equal(job.freed, 2000);
  assert(await here(a));
  assert(!(await here(b)));
});

test('a model job keeps its seven-pass choice across files and reports all seven passes', async t => {
  wipe.setDodWipe(true, 7);
  t.after(() => wipe.setDodWipe(false));
  const files = [await put('vae/seven-a.safetensors'), await put('vae/seven-b.safetensors')];
  const job = await finished(await models.deleteFiles(folders, files, { letGo: async () => wipe.setDodWipe(true, 3) }));
  assert.deepEqual([job.wipe, job.passes, job.pass, job.removed.length], [true, 7, 7, 2]);
  assert.deepEqual(job.failed, []);
});
