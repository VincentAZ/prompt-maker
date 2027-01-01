import { normalizeSweep, sweepRows } from '../public/batches.js';
// File-based persistence: target-model definitions, settings, history and uploaded images.
//
// The app folder is never written to. It only holds the playbooks that ship with the app (playbooks/).
// Everything personal (settings, history, images, renders, workflows, and your own or edited playbooks)
// lives in a per-user data folder outside it, so none of it can end up in git or be lost with a re-clone.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { pruneModels, saveModels } from './scene-models.js';
import { imageSources, nameOf, sourceOf } from './image-sources.js';
import { modelIds } from '../public/studio3d-glb.js';
import { validScenes, emptyScenes } from './scenes.js';
import { validSketchbook, picturesOf, pictureKind, PICTURE_NAME } from './sketches.js';
import { emptyFilms, validFilms } from './films.js';
import { blankStory, emptyStories, newStory, validStories } from './stories.js';
import { pageVersions, bare, named, ownNames, PAGE_KINDS, KEPT_FOR } from './page-versions.js';
import { newPose } from '../public/pose-figure.js';
import { newScene } from '../public/studio3d-data.js';
import { validPosebook, emptyPosebook, upgradedBook } from './poses.js';
import { DEFAULT_MASTER_PROMPT } from './prompt.js';
import { removeFile, removeDir, setDodWipe, dodWipeOn, dodWipePasses, withWipeReport, withWipeProgress, wipeAhead, wipeProgress, sweepThumbnails } from './wipe.js';

export { removeFile, removeDir, dodWipeOn, dodWipePasses, withWipeReport, withWipeProgress, wipeAhead, wipeProgress, sweepThumbnails };

const ROOT = path.resolve(import.meta.dirname, '..');
export const BUILTIN_DIR = path.join(ROOT, 'playbooks');
const BUILTIN_CHAINS_DIR = path.join(ROOT, 'chains');
const LEGACY_DIR = path.join(ROOT, 'data'); // where older versions kept personal data

function defaultDataDir() {
  const home = os.homedir();
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Prompt Maker');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Prompt Maker');
  return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'prompt-maker');
}

export const DATA_DIR = path.resolve(process.env.PROMPT_MAKER_DATA || defaultDataDir());
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

// Your playbooks: models you added, built-ins you edited (same id wins), and markers for built-ins you deleted.
const MODELS_DIR = path.join(DATA_DIR, 'models');
const CHAINS_DIR = path.join(DATA_DIR, 'chains'); // your saved chains (recipes), same overlay as playbooks
export const IMAGES_DIR = path.join(DATA_DIR, 'images');
export const RENDERS_DIR = path.join(DATA_DIR, 'renders');
export const VIDEOS_DIR = path.join(DATA_DIR, 'videos'); // motion videos (deduplicated)
const SKETCHES_FILE = path.join(DATA_DIR, 'sketches.json');
export const SCENE_MODELS_DIR = path.join(DATA_DIR, 'scene-models');
const IMAGE_SOURCES_DIR = path.join(DATA_DIR, 'image-sources'); // the editable page behind a picture sent to Create
const sources = imageSources(IMAGE_SOURCES_DIR);
const SKETCH_PICTURES_DIR = path.join(DATA_DIR, 'sketch-pictures'); // pictures brought into a sketch
const SCENES_FILE = path.join(DATA_DIR, 'scenes.json');
const POSES_FILE = path.join(DATA_DIR, 'poses.json');
const FILMS_FILE = path.join(DATA_DIR, 'films.json'); // the films in the Video editor, finished or not
const STORIES_FILE = path.join(DATA_DIR, 'stories.json'); // the stories (lib/stories.js)
export const STORY_WORK_FILE = path.join(DATA_DIR, 'story-work.json'); // what they are having made (lib/story-work.js)
const PAGE_VERSIONS_DIR = path.join(DATA_DIR, 'page-versions'); // earlier and deleted sketches, poses and scenes
const versions = pageVersions(PAGE_VERSIONS_DIR);
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const ASSISTANT_FILE = path.join(DATA_DIR, 'assistant.json'); // the assistant conversation
const BRAINS_FILE = path.join(DATA_DIR, 'brains.json'); // what the app has learned about each LLM by using it
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json'); // the assistant's long jobs: their plan, progress and log
const ORDER_FILE = path.join(DATA_DIR, 'render-order.json'); // the order you dragged 🎞 Your renders into
const HOLDS_FILE = path.join(DATA_DIR, 'holds.json'); // the pictures and videos each browser's Create page still holds
const LOOKS_FILE = path.join(DATA_DIR, 'looks.json'); // your own looks (step ② → ＋ Your own look…)
const RENDERING_FILE = path.join(DATA_DIR, 'rendering.json'); // renders sent to ComfyUI and not yet kept: picked up again after a restart
const SIZES_FILE = path.join(DATA_DIR, 'sizes.json');
const WINDOW_FILE = path.join(DATA_DIR, 'window-prefs.json'); // the page's own settings, kept while the window's browser storage is wiped (🗑 Delete everything)
const DIALS_FILE = path.join(DATA_DIR, 'dials.json'); // what step ④ was last set to, per model (shape, size, duration, length, how imaginative) // the sizes you typed in step ④ (✎ Type your own size…), per model

export const LENGTHS = ['short', 'medium', 'long'];
// reference / recreate: the generator doesn't get the image; animate: it's the first frame; character: the
// generator gets it as the character to animate (with a motion video). Pose sets only the body position.
export const IMAGE_ROLES = ['reference', 'recreate', 'animate', 'character', 'pose'];
export const BATCH_MAX = 50; // takes per request, renders per take, and outputs in a batch

const DEFAULT_SETTINGS = {
  lmStudioUrl: 'http://127.0.0.1:1234',
  comfyUrl: 'http://127.0.0.1:8188',
  llmModel: '',
  topP: 0.95,
  maxTokens: 4096,
  // ⚙ More (How the Brain thinks): LM Studio's own value when null. Sent to LM Studio Brains only.
  brainSampling: { topK: null, minP: null, repeatPenalty: null, seed: null },
  checkTheme: true, // after each take, one short Brain call checks it against the theme and puts back what it changed
  thinking: 'off',
  assistantComputer: false, // ✦ Assistant may use this computer: run commands, read and write any file (lib/computer.js)
  masterPrompt: DEFAULT_MASTER_PROMPT,
  loraFolders: {}, // { modelId: folder in ComfyUI's loras folder ("" = all) } when the automatic match isn't right
  loraBases: {}, // { modelId: [what Civitai calls the model its LoRAs are made for] } when the automatic match isn't right
  loraAdult: true, // ⬇ Get more LoRAs shows adult LoRAs and previews too
  adultLooks: false, // Fine-tune → Look shows the X (adult) looks too (☐ Show adult looks)
  comfyCleanup: false, // delete a render from ComfyUI's output folder once Prompt Maker has copied it
  dodWipe: false,
  dodPasses: 3, // Remember the chosen method even while the wipe is off.
  comfyOutputDir: '', // ComfyUI's output folder, if not the usual one next to its custom_nodes
  comfyDir: '', // ComfyUI's folder, to start it from Settings → Services ('' = the one found or last seen running)
  comfyArgs: '', // options to start ComfyUI with ('' = the ones it last ran with)
  comfyAutostart: false, // start ComfyUI along with Prompt Maker
  secondCardAutostart: true, // connect the second graphics card along with Prompt Maker, where its link is set up (lib/second-card.js)
  askDownload: true, // ⬇ Download asks where to save each time (off: straight into the download folder)
  comfyLaunch: null, // how ComfyUI was last seen running here: { dir, python, pre, args } (learned, not typed)
  modelSystemPrompts: {},
  promptSets: [], // User-named example collections, shared across models.
  batches: [], // your saved batches: [{ id, name, count, mode: 'same' (one prompt) | 'different' (a prompt each) }]
  tests: { brainsOff: [], models: [] }, // the ready-made tests on Batches: Brains left out of the Brain test, models ticked for the model test, and who writes in each model test (writers)
};

export const THINKING_LEVELS = ['off', 'low', 'medium', 'high', 'default'];

// Returns what was moved out of an old ./data folder, if anything.
export async function init() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(DATA_DIR, { recursive: true });
  const moved = await migrateLegacyData();
  await fs.mkdir(MODELS_DIR, { recursive: true });
  await fs.mkdir(CHAINS_DIR, { recursive: true });
  await fs.mkdir(IMAGES_DIR, { recursive: true });
  await fs.mkdir(RENDERS_DIR, { recursive: true });
  await fs.mkdir(VIDEOS_DIR, { recursive: true });
  await fs.mkdir(SKETCH_PICTURES_DIR, { recursive: true });
  await locked(async () => { // (cards from before takes had an id: see nameTakes)
    const all = await listHistory();
    if (all.some(e => (e.variations || []).some(v => !v.id))) await writeJson(HISTORY_FILE, all.map(nameTakes));
  }).catch(err => console.warn(`Couldn't number the takes: ${err.message}`));
  await getSettings().catch(() => {}); // whether deletes write over the file first is known before the first one
  await fs.mkdir(IMAGE_SOURCES_DIR, { recursive: true });
  await fs.mkdir(SOUNDS_DIR, { recursive: true });
  await fs.mkdir(PEOPLE_DIR, { recursive: true });
  await fs.mkdir(FINISH_DIR, { recursive: true });
  await fs.mkdir(PAGE_VERSIONS_DIR, { recursive: true });
  await versions.tidy().catch(err => console.warn(`Couldn't tidy the earlier versions: ${err.message}`));
  await fs.mkdir(SCENE_MODELS_DIR, { recursive: true });
  if ((await fs.readdir(SCENE_MODELS_DIR)).length) {
    await readScenes().then(async book => book.revision && !(await setAside(SCENES_FILE)) && pruneModels(SCENE_MODELS_DIR, book.pages, new Set([...await sources.uses('models'), ...await versionUses('scene')]), KEPT_FOR)).catch(err => console.warn(err.message));
  }
  return moved;
}

const exists = p => fs.access(p).then(() => true, () => false);

async function move(src, dst) {
  try {
    await fs.rename(src, dst);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    await fs.cp(src, dst, { recursive: true, errorOnExist: true, force: false });
    await fs.rm(src, { recursive: true, force: true });
  }
}

// Older versions kept personal data in ./data inside the app folder. Move it to the data folder,
// never overwriting anything already there. Skipped when PROMPT_MAKER_DATA picks the location explicitly.
async function migrateLegacyData() {
  if (process.env.PROMPT_MAKER_DATA || LEGACY_DIR === DATA_DIR || !(await exists(LEGACY_DIR))) return [];
  const moved = [];
  for (const name of ['settings.json', 'history.json', 'images', 'renders', 'workflows']) {
    const src = path.join(LEGACY_DIR, name);
    const dst = path.join(DATA_DIR, name);
    if (!(await exists(src))) continue;
    if (!(await exists(dst))) {
      await move(src, dst);
    } else if ((await fs.stat(src)).isDirectory()) {
      for (const f of await fs.readdir(src)) {
        if (!(await exists(path.join(dst, f)))) await move(path.join(src, f), path.join(dst, f));
      }
      await fs.rmdir(src).catch(() => {}); // stays if something couldn't move
    } else if (name === 'history.json') {
      // Both have a history: the old entries join the new ones, or the start-up sweep would take their renders
      // and images (moved in above) for leftovers.
      const [old, now] = await Promise.all([readJson(src, []), readJson(dst, [])]);
      if (!Array.isArray(old) || !Array.isArray(now)) continue;
      const have = new Set(now.map(e => e?.id));
      const all = [...now, ...old.filter(e => e?.id && !have.has(e.id))].sort((a, b) => (String(a.createdAt) < String(b.createdAt) ? 1 : -1));
      await writeJson(dst, all);
      await fs.rm(src);
    } else continue; // a file of that name is already in the data folder: leave both alone
    moved.push(name);
  }
  // Old model files: keep the ones you added or changed; exact copies of a shipped playbook aren't needed.
  const oldModels = path.join(LEGACY_DIR, 'models');
  if (await exists(oldModels)) {
    await fs.mkdir(MODELS_DIR, { recursive: true });
    for (const f of (await fs.readdir(oldModels)).filter(x => x.endsWith('.json'))) {
      const src = path.join(oldModels, f);
      const dst = path.join(MODELS_DIR, f);
      const shipped = await fs.readFile(path.join(BUILTIN_DIR, f), 'utf8').catch(() => null);
      const mine = await fs.readFile(src, 'utf8');
      if (shipped !== null && shipped.trim() === mine.trim()) await fs.rm(src);
      else if (!(await exists(dst))) { await move(src, dst); moved.push(`models/${f}`); }
    }
    await fs.rmdir(oldModels).catch(() => {});
  }
  await fs.rmdir(LEGACY_DIR).catch(() => {});
  return moved;
}

// A file that can't be read as JSON (emptied by a power cut, damaged) doesn't stop the app: the copy from before
// the last save (.bak) takes its place, losing only that last change. Without a good copy, the damaged file is set
// aside (.damaged-…, for you or a repair) and the app goes on as if the file were new.
export async function readJson(file, fallback) {
  const parse = async f => JSON.parse(await fs.readFile(f, 'utf8'));
  try {
    return await parse(file);
  } catch (err) {
    if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err;
    const damaged = err.code !== 'ENOENT';
    const backup = await parse(`${file}.bak`).catch(() => undefined);
    if (damaged) {
      await fs.rename(file, `${file}.damaged-${Date.now()}`).catch(() => {});
      console.warn(`${path.basename(file)} couldn't be read (${err.message}). ${backup === undefined ? 'It was set aside and a new one starts.' : 'The copy from before the last save is used.'}`);
    }
    if (backup === undefined) return fallback;
    await fs.copyFile(`${file}.bak`, file).catch(() => {});
    return backup;
  }
}

// forget: what this save replaces isn't kept as .bak. For a save that takes your words out (a delete), so they
// don't live on in the copy from before it.
export async function writeJson(file, data, { forget = false } = {}) {
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`; // unique, so overlapping saves can't collide
  // What it replaces stays as .bak (see readJson). The .bak from the save before goes the way every delete does
  // (written over first with the DoD wipe on), so no older copy of the file is left lying on the disk.
  try {
    const fh = await fs.open(tmp, 'w');
    try {
      await fh.writeFile(JSON.stringify(data, null, 2) + '\n');
      await fh.sync(); // on the disk before it takes the old file's place, so a power cut can't leave it empty
    } finally {
      await fh.close();
    }
    await removeFile(`${file}.bak`);
    await fs.link(file, `${file}.bak`).catch(err => (err.code === 'ENOENT' ? null : fs.copyFile(file, `${file}.bak`, fs.constants.COPYFILE_EXCL)));
    await fs.rename(tmp, file);
  } catch (err) {
    await removeFile(tmp).catch(cleanup => console.warn(cleanup.message));
    throw err;
  }
  if (forget) await removeFile(`${file}.bak`);
}

// Serialize read-modify-write cycles so concurrent requests can't clobber each other.
let queue = Promise.resolve();
export function locked(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

function normalizePromptSets(input) {
  if (!Array.isArray(input)) throw httpError(400, 'Prompt sets must be a list.');
  const ids = new Set();
  return input.map(set => {
    if (!set || typeof set !== 'object') throw httpError(400, 'Each prompt set needs a name and examples.');
    const name = String(set.name || '').trim();
    const examples = (Array.isArray(set.examples) ? set.examples : []).map(x => String(x).trim()).filter(Boolean);
    if (!name || !examples.length) throw httpError(400, 'Give each prompt set a name and at least one example.');
    const id = String(set.id || crypto.randomUUID());
    if (!/^[\w-]{1,80}$/.test(id) || ids.has(id)) throw httpError(400, 'Each prompt set needs a unique ID.');
    ids.add(id);
    return { id, name, examples, enabled: set.enabled === true };
  });
}

// ---------- settings ----------

// The destination is local to this computer. Only Save to… can change it. When
// retiring a missing folder, leave any newer choice from another window alone.
export function setSaveToFolder(folder, previous) {
  return locked(async () => {
    const saved = await readJson(SETTINGS_FILE, {});
    if (previous !== undefined && saved.saveToFolder !== previous) return;
    if (folder === saved.saveToFolder) return;
    if (folder) saved.saveToFolder = folder;
    else delete saved.saveToFolder;
    await writeJson(SETTINGS_FILE, saved, { forget: !folder });
  });
}

// Where ⬇ Download puts things on this computer, and whether it asks first. Like the folder above, only the
// chooser (lib/save-to.js) changes these. folder: null goes back to the usual Downloads folder.
export function setDownloads({ ask, folder }) {
  return locked(async () => {
    const saved = await readJson(SETTINGS_FILE, {});
    if (typeof ask === 'boolean') saved.askDownload = ask;
    if (folder) saved.downloadFolder = folder;
    else if (folder === null) delete saved.downloadFolder;
    await writeJson(SETTINGS_FILE, saved, { forget: folder !== undefined });
  });
}

export async function getSettings() {
  const saved = await readJson(SETTINGS_FILE, {});
  const s = { ...DEFAULT_SETTINGS, ...saved };
  if (!s.masterPrompt?.trim()) s.masterPrompt = DEFAULT_MASTER_PROMPT;
  if (s.dodPasses !== 7) s.dodPasses = 3;
  setDodWipe(s.dodWipe, s.dodPasses);
  return s;
}

// How the Brain writes, from a change to Settings or from a prompt that kept them while it waited in line.
function applyWriting(next, patch) {
  if (patch.topP !== undefined) next.topP = clamp(Number(patch.topP), 0, 1, DEFAULT_SETTINGS.topP);
  if (patch.maxTokens !== undefined) next.maxTokens = Math.round(clamp(Number(patch.maxTokens), 256, 32768, DEFAULT_SETTINGS.maxTokens));
  if (THINKING_LEVELS.includes(patch.thinking)) next.thinking = patch.thinking;
  if (patch.brainSampling && typeof patch.brainSampling === 'object') {
    const RANGES = { topK: [1, 500, true], minP: [0, 1, false], repeatPenalty: [0.5, 2, false], seed: [0, 2 ** 31 - 1, true] };
    const out = { ...DEFAULT_SETTINGS.brainSampling, ...(next.brainSampling || {}) };
    for (const [key, [lo, hi, whole]] of Object.entries(RANGES)) {
      if (!(key in patch.brainSampling)) continue;
      const raw = patch.brainSampling[key];
      const n = Number(raw);
      out[key] = raw === null || raw === '' || !Number.isFinite(n) ? null : whole ? Math.round(Math.min(hi, Math.max(lo, n))) : Math.min(hi, Math.max(lo, n));
    }
    next.brainSampling = out;
  }
  if (typeof patch.checkTheme === 'boolean') next.checkTheme = patch.checkTheme;
}

// The settings a prompt is written with: today's, with those it was lined up with over them (kept: how the Brain
// writes, and the ids of the prompt sets that were ticked). Nothing is saved.
export function withKept(settings, kept) {
  if (!kept || typeof kept !== 'object') return settings;
  const next = { ...settings };
  applyWriting(next, kept);
  if (Array.isArray(kept.promptSets)) next.promptSets = (settings.promptSets || []).map(set => ({ ...set, enabled: kept.promptSets.includes(set.id) }));
  return next;
}

export function updateSettings(patch) {
  return locked(async () => {
    const current = await getSettings();
    const next = { ...current };
    if (patch.modelSystemPrompt !== undefined) {
      const { id, text } = patch.modelSystemPrompt || {};
      if (typeof id !== 'string' || !id || slugify(id) !== id || !(await getModel(id))) throw httpError(400, 'Choose an existing model.');
      const prompt = cleanSystemPrompt(text);
      next.modelSystemPrompts = { ...current.modelSystemPrompts };
      if (prompt) next.modelSystemPrompts[id] = prompt;
      else delete next.modelSystemPrompts[id];
    }
    if (patch.promptSets !== undefined) next.promptSets = normalizePromptSets(patch.promptSets);
    if (typeof patch.lmStudioUrl === 'string') next.lmStudioUrl = patch.lmStudioUrl.trim().replace(/\/+$/, '');
    if (typeof patch.comfyUrl === 'string') next.comfyUrl = patch.comfyUrl.trim().replace(/\/+$/, '');
    if (typeof patch.llmModel === 'string') next.llmModel = patch.llmModel.trim();
    applyWriting(next, patch);
    // The model you made something with last, and its workflow, so the next session opens on them (at: when you picked it).
    if (patch.lastModel && typeof patch.lastModel === 'object') {
      const { modelId, workflowId, at } = patch.lastModel;
      if (typeof modelId === 'string' && modelId && slugify(modelId) === modelId) next.lastModel = { modelId, workflowId: String(workflowId || '').slice(0, 100), at: Number.isFinite(Number(at)) ? Number(at) : 0 };
    }
    if (typeof patch.assistantComputer === 'boolean') next.assistantComputer = patch.assistantComputer;
    if (typeof patch.masterPrompt === 'string') next.masterPrompt = patch.masterPrompt.trim() || DEFAULT_MASTER_PROMPT;
    if (typeof patch.comfyCleanup === 'boolean') next.comfyCleanup = patch.comfyCleanup;
    if (typeof patch.dodWipe === 'boolean') next.dodWipe = patch.dodWipe;
    if (patch.dodPasses !== undefined) {
      if (![3, 7].includes(patch.dodPasses)) throw httpError(400, 'Choose either 3 or 7 passes for DoD wipe.');
      next.dodPasses = patch.dodPasses;
    }
    if (typeof patch.comfyOutputDir === 'string') next.comfyOutputDir = patch.comfyOutputDir.trim().slice(0, 500);
    if (typeof patch.comfyDir === 'string') next.comfyDir = patch.comfyDir.trim().slice(0, 500);
    if (typeof patch.comfyArgs === 'string') next.comfyArgs = patch.comfyArgs.trim().slice(0, 1000);
    if (typeof patch.comfyAutostart === 'boolean') next.comfyAutostart = patch.comfyAutostart;
    if (typeof patch.secondCardAutostart === 'boolean') next.secondCardAutostart = patch.secondCardAutostart;
    if (patch.comfyLaunch && typeof patch.comfyLaunch === 'object') {
      const strings = v => (Array.isArray(v) ? v.map(String).slice(0, 60) : []);
      const { dir, python, pre, args } = patch.comfyLaunch;
      next.comfyLaunch = { dir: String(dir || ''), python: String(python || ''), pre: strings(pre), args: strings(args) };
    }
    if (Array.isArray(patch.batches)) {
      next.batches = patch.batches.slice(0, 30).filter(b => b && typeof b === 'object').map((b, i) => {
        const sweep = normalizeSweep(b.sweep);
        return {
          id: String(b.id || '').replace(/[^\w-]/g, '').slice(0, 40) || `batch-${i + 1}`,
          name: String(b.name || '').trim().slice(0, 60) || `Batch ${i + 1}`,
          count: sweep?.mode === 'combinations' ? sweepRows(sweep, 1).length : Math.round(clamp(Number(b.count), 1, BATCH_MAX, 4)),
          mode: b.mode === 'different' ? 'different' : 'same',
          ...(sweep ? { sweep } : {}),
        };
      });
    }
    // The ready-made tests on Batches: the Brains left out of the Brain test, and the models ticked for "the models you choose".
    if (patch.tests && typeof patch.tests === 'object') {
      const ids = list => [...new Set((Array.isArray(list) ? list : []).filter(x => typeof x === 'string' && x && x.length <= 300))].slice(0, 500);
      // The workflows ticked under a model, per card: { modelId: [workflow ids] }. A model that isn't in it runs with the
      // workflow picked on Create; an empty list leaves it out.
      const flows = map => Object.fromEntries(Object.entries(map && typeof map === 'object' && !Array.isArray(map) ? map : {})
        .filter(([id, list]) => slugify(id) === id && id && Array.isArray(list)).slice(0, 200).map(([id, list]) => [id, ids(list)]));
      // Who writes the prompt in a model test, per card: on = Brains do, and which; else your own words go as they are.
      // once: each Brain writes one prompt, and every model gets that same one.
      const writer = w => ({ on: w?.on === true, once: w?.once === true, brains: ids(w?.brains) });
      const writers = { models: writer(patch.tests.writers?.models), picked: writer(patch.tests.writers?.picked) };
      next.tests = { brainsOff: ids(patch.tests.brainsOff), models: ids(patch.tests.models), flows: flows(patch.tests.flows), pickedFlows: flows(patch.tests.pickedFlows), writers };
    }
    if (patch.loraFolders && typeof patch.loraFolders === 'object') {
      next.loraFolders = { ...current.loraFolders };
      for (const [id, folder] of Object.entries(patch.loraFolders)) {
        if (folder === null) delete next.loraFolders[slugify(id)];
        else next.loraFolders[slugify(id)] = String(folder).slice(0, 200);
      }
    }
    if (patch.loraBases && typeof patch.loraBases === 'object') {
      next.loraBases = { ...current.loraBases };
      for (const [id, bases] of Object.entries(patch.loraBases)) {
        const list = (Array.isArray(bases) ? bases : []).filter(b => typeof b === 'string' && b.trim()).map(b => b.trim().slice(0, 60)).slice(0, 6);
        if (list.length) next.loraBases[slugify(id)] = list; else delete next.loraBases[slugify(id)];
      }
    }
    if (patch.loraAdult !== undefined) next.loraAdult = Boolean(patch.loraAdult);
    if (patch.adultLooks !== undefined) next.adultLooks = Boolean(patch.adultLooks);
    // The built-in instructions aren't written out while they're the ones in use, so a newer version's improved
    // ones reach you; only your own edits are kept.
    const out = { ...next };
    if (out.masterPrompt.trim() === DEFAULT_MASTER_PROMPT.trim()) delete out.masterPrompt;
    await writeJson(SETTINGS_FILE, out);
    setDodWipe(next.dodWipe, next.dodPasses);
    return next;
  });
}

// ---------- target models ----------

export function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

function clamp(n, min, max, fallback) {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function toList(v) {
  const arr = Array.isArray(v) ? v : String(v ?? '').split(/[,\n]/);
  return [...new Set(arr.map(x => String(x).trim()).filter(Boolean))];
}

function pick(value, options) {
  return options.includes(value) ? value : (options[0] ?? '');
}

function guide(g) {
  if (!g || typeof g !== 'object') return null;
  const text = (x, n) => String(x || '').trim().slice(0, n);
  const list = (x, n) => (Array.isArray(x) ? x : []).map(y => text(y, n)).filter(Boolean).slice(0, 8);
  const out = { bestFor: text(g.bestFor, 600), youNeed: text(g.youNeed, 400), steps: list(g.steps, 400), tryThese: list(g.tryThese, 400) };
  return out.bestFor || out.youNeed || out.steps.length || out.tryThese.length ? out : null;
}

function megapixels(v) {
  const [lo, hi] = Array.isArray(v) ? v.map(Number) : [];
  return lo >= 0 && hi > 0 && hi >= lo && hi <= 100 ? [lo, hi] : null; // from 0: no size is too small
}

const TASKS = ['picture', 'edit', 'person', 'animate', 'motion', 'video'];
export function normalizeModel(input) {
  const kind = input.kind === 'video' ? 'video' : 'image';
  const name = String(input.name || '').trim();
  const id = slugify(input.id || name);
  if (!id || !name) throw httpError(400, 'A model needs a name.');
  const aspectRatios = toList(input.aspectRatios);
  const resolutions = toList(input.resolutions);
  const durations = kind === 'video' ? toList(input.durations) : [];
  const d = input.defaults || {};
  const lg = input.lengthGuide || {};
  const imageRoles = toList(input.imageRoles).filter(r => IMAGE_ROLES.includes(r) && (r !== 'animate' || kind === 'video'));
  const templates = (Array.isArray(input.comfyTemplates) ? input.comfyTemplates : [])
    .filter(t => t && /^[\w.-]{1,120}$/.test(t.name || ''))
    .slice(0, 8)
    .map(t => ({ name: t.name, title: String(t.title || t.name).trim().slice(0, 120), ...(t.note ? { note: String(t.note).trim().slice(0, 300) } : {}) }));
  return {
    id,
    name,
    kind,
    // What a creator does with it, for step ①'s "What do you want to make?" (a model without one is placed by its inputs).
    ...(TASKS.includes(input.task) ? { task: input.task } : {}),
    description: String(input.description || '').trim(),
    // The plain-words how-to under the model cards in step ①.
    ...(guide(input.guide) ? { guide: guide(input.guide) } : {}),
    color: /^#[0-9a-f]{6}$/i.test(input.color || '') ? input.color.toLowerCase() : '',
    instructions: String(input.instructions || '').trim(),
    examples: (Array.isArray(input.examples) ? input.examples : []).map(x => String(x).trim()).filter(Boolean),
    aspectRatios,
    resolutions,
    durations,
    defaults: {
      aspectRatio: pick(d.aspectRatio, aspectRatios),
      resolution: pick(d.resolution, resolutions),
      duration: pick(d.duration, durations),
      temperature: clamp(Number(d.temperature), 0, 2, 0.8),
      length: LENGTHS.includes(d.length) ? d.length : 'medium',
    },
    lengthGuide: {
      short: String(lg.short || '≈40–70 words').trim(),
      medium: String(lg.medium || '≈80–130 words').trim(),
      long: String(lg.long || '≈150–220 words').trim(),
    },
    // The ways an attached image can be used; unset means every role that fits the kind.
    ...(imageRoles.length ? { imageRoles } : {}),
    // Works from words alone (a text-to-video or text-to-image model): step ③ takes no picture.
    ...(input.noImage === true && !imageRoles.length ? { noImage: true } : {}),
    // Character animation (e.g. Wan Animate 2): Create takes a motion video, whose moves the character performs.
    ...(kind === 'video' && input.motionVideo === true ? { motionVideo: true } : {}),
    // The image is a person to keep (Krea 2 Character, MiniMax H3 Reference): the Brain writes their character sheet
    // once, and every take carries all of it (in the guide's section named by sheetSection, if any).
    ...(input.characterSheet === true ? { characterSheet: true, ...(/^\w{1,40}$/.test(input.sheetSection || '') ? { sheetSection: input.sheetSection } : {}) } : {}),
    // A LoRA trained on one caption (MiniMax H3 360 Orbit): every take is this prompt, word for word, and no Brain writes.
    ...(String(input.fixedPrompt || '').trim() ? { fixedPrompt: String(input.fixedPrompt).trim().slice(0, 7000) } : {}),
    // Who published the size guidance used by the Size menu.
    ...(String(input.maker || '').trim() ? { maker: String(input.maker).trim().slice(0, 60) } : {}),
    // The sizes they recommend, in megapixels [from, to] (from 0: none too small); else the span of its own sizes.
    ...(megapixels(input.megapixels) ? { megapixels: megapixels(input.megapixels) } : {}),
    // Its own workflow draws a smaller size at a recommended one and shrinks it, so no size is too small.
    ...(input.anySize === true ? { anySize: true } : {}),
    // ComfyUI's own templates for this model, offered first when adding a workflow.
    ...(templates.length ? { comfyTemplates: templates } : {}),
    sources: toList(input.sources),
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

// Shipped defaults (read-only, in the app folder) overlaid by yours (in the data folder): the same id in
// yours wins, and deleting a built-in leaves a { deleted: true } marker. Used for playbooks and chains.
function overlay(builtinDir, userDir, label) {
  const userFile = id => path.join(userDir, `${slugify(id)}.json`);
  const builtinFile = id => path.join(builtinDir, `${slugify(id)}.json`);
  async function readDir(dir) {
    const out = new Map();
    const files = (await fs.readdir(dir).catch(() => [])).filter(f => f.endsWith('.json'));
    for (const f of files) {
      try {
        const item = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
        if (item?.id) out.set(item.id, item);
      } catch (err) {
        console.warn(`Skipping unreadable ${label} file ${path.join(dir, f)}: ${err.message}`);
      }
    }
    return out;
  }
  // builtin: ships with the app. edited: you changed a built-in, so your copy is the one used.
  // An edited built-in saved before it had a guide borrows the shipped one.
  const tag = (item, builtin, edited, shipped) => ({ ...(shipped?.guide && !item.guide ? { guide: shipped.guide } : {}), ...item, builtin, edited });
  const isBuiltin = id => exists(builtinFile(id));
  return {
    isBuiltin,
    async list() {
      const [shipped, mine] = await Promise.all([readDir(builtinDir), readDir(userDir)]);
      const items = [];
      for (const [id, item] of mine) if (!item.deleted) items.push(tag(item, shipped.has(id), shipped.has(id), shipped.get(id)));
      for (const [id, item] of shipped) if (!mine.has(id)) items.push(tag(item, true, false));
      return items.sort((a, b) => a.name.localeCompare(b.name));
    },
    async get(id) {
      const shipped = await readJson(builtinFile(id), null);
      const mine = await readJson(userFile(id), null);
      if (mine) return mine.deleted ? null : tag(mine, Boolean(shipped), Boolean(shipped), shipped);
      return shipped && tag(shipped, true, false);
    },
    write: item => writeJson(userFile(item.id), item),
    async remove(id) {
      if (await isBuiltin(id)) await writeJson(userFile(id), { id: slugify(id), deleted: true });
      else await fs.rm(userFile(id), { force: true });
    },
    // Drops your copy of a built-in: undoes your edits, or brings it back if you deleted it.
    reset: id => fs.rm(userFile(id), { force: true }),
    async hidden() {
      const [shipped, mine] = await Promise.all([readDir(builtinDir), readDir(userDir)]);
      return [...shipped.values()].filter(item => mine.get(item.id)?.deleted).map(item => ({ id: item.id, name: item.name }));
    },
  };
}

const models = overlay(BUILTIN_DIR, MODELS_DIR, 'model');

export const listModels = () => models.list();
export const getModel = id => models.get(id);

export function saveModel(input, { overwrite = true, previousId } = {}) {
  return locked(async () => {
    const model = normalizeModel(input);
    const twin = (await listModels()).find(m => m.id !== model.id && m.id !== slugify(previousId || '') && m.name.toLowerCase() === model.name.toLowerCase());
    if (twin) throw httpError(409, `Another model is already called "${twin.name}".`);
    const taken = (await getModel(model.id)) !== null;
    if (taken && !overwrite) throw httpError(409, `A model with id "${model.id}" already exists.`);
    await models.write(model);
    if (previousId && slugify(previousId) !== model.id) await models.remove(previousId);
    return getModel(model.id);
  });
}

export function deleteModel(id) {
  return locked(() => models.remove(id));
}

export function resetModel(id) {
  return locked(async () => {
    if (!(await models.isBuiltin(id))) throw httpError(400, 'Only built-in models can be reset.');
    await models.reset(id);
    return getModel(id);
  });
}

export const hiddenBuiltins = () => models.hidden();

// ---------- chains (saved recipes of steps) ----------

const text = (v, max) => String(v ?? '').trim().slice(0, max);
const count = (v, max) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(1, Math.round(Number(v)))) : 1);

// One step of a chain (or of a run's snapshot). Step 0 is the Create form; later steps take a render as input.
export function normalizeStep(s = {}, index = 0) {
  const wf = s.workflow && typeof s.workflow === 'object' ? { id: text(s.workflow.id, 64), name: text(s.workflow.name, 120) } : null;
  const step = { modelId: slugify(s.modelId), workflow: wf?.id || wf?.name ? wf : null, takes: count(s.takes, 4), renders: count(s.renders, 4) };
  if (index === 0) {
    const d = s.dials || {};
    step.dials = {
      ...(d.aspectRatio ? { aspectRatio: text(d.aspectRatio, 20) } : {}),
      ...(d.resolution ? { resolution: text(d.resolution, 20) } : {}),
      ...(LENGTHS.includes(d.length) ? { length: d.length } : {}),
      ...(Number.isFinite(Number(d.temperature)) && d.temperature !== null && d.temperature !== '' ? { temperature: clamp(Number(d.temperature), 0, 2, 0.8) } : {}),
    };
  } else {
    step.use = IMAGE_ROLES.includes(s.use) ? s.use : 'animate';
    step.direction = text(s.direction, 2000);
    step.duration = text(s.duration, 20);
    step.gate = ['auto', 'brain'].includes(s.gate) ? s.gate : 'pick';
  }
  return step;
}

export function normalizeChain(input = {}) {
  const name = text(input.name, 80);
  const id = slugify(input.id || name);
  if (!id || !name) throw httpError(400, 'A chain needs a name.');
  const steps = (Array.isArray(input.steps) ? input.steps : []).slice(0, 10).map((s, i) => normalizeStep(s, i));
  if (steps.length < 2) throw httpError(400, 'A chain needs at least two steps.');
  if (steps.some(s => !s.modelId)) throw httpError(400, 'Every step of a chain needs a model.');
  return { format: 'prompt-maker-chain', version: 1, id, name, steps, updatedAt: new Date().toISOString().slice(0, 10) };
}

const chains = overlay(BUILTIN_CHAINS_DIR, CHAINS_DIR, 'chain');

export const listChains = () => chains.list();

export function saveChain(input, { overwrite = true } = {}) {
  return locked(async () => {
    const chain = normalizeChain(input);
    if (!overwrite && (await chains.get(chain.id))) throw httpError(409, `A chain called "${chain.name}" already exists.`);
    await chains.write(chain);
    return chains.get(chain.id);
  });
}

export function deleteChain(id) {
  return locked(() => chains.remove(id));
}

// ---------- images ----------

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

// sent: the editable page it was drawn from (see image-sources.js). Its name is then made from both.
export async function saveImage(dataUrl, sent = null) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(dataUrl || '');
  if (!m) throw httpError(400, 'Unsupported image. Use JPEG, PNG or WebP.');
  const buf = Buffer.from(m[2], 'base64');
  const source = sourceOf(sent);
  // (With the lock: what the page needs can't go meanwhile. A page that can't be kept never holds up its picture.)
  const made = source && await locked(() => keepWithPage(`${nameOf(buf, source)}.${IMAGE_TYPES[m[1]]}`, buf, source)
    .catch(err => { console.warn(`Couldn't keep the page behind a picture: ${err.message}`); return null; }));
  if (made) return made;
  const name = `${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20)}.${IMAGE_TYPES[m[1]]}`;
  const file = path.join(IMAGES_DIR, name);
  await fs.writeFile(file, buf, { flag: 'wx' }).catch(async err => {
    if (err.code !== 'EEXIST') throw err;
    const now = new Date();
    await fs.utimes(file, now, now); // added again: counts as new for the start-up sweep
  });
  return name;
}

async function keepWithPage(name, buf, source) {
  // What is on the page has to be here: a photo or a 3D model that isn't saved (yet) can't be opened again later.
  const needs = [...(source.kind === 'sketch' ? [...picturesOf({ pages: [source.page] })].map(file => path.join(SKETCH_PICTURES_DIR, file)) : []),
    ...(source.kind === 'scene' ? [...modelIds([source.page])].map(id => path.join(SCENE_MODELS_DIR, `${id}.glb`)) : [])];
  for (const file of needs) if (!(await exists(file))) return null;
  const file = path.join(IMAGES_DIR, name);
  if (await exists(file)) { // the very same one again: nothing is written over, it only counts as new for the start-up sweep
    if (!(await sources.read(name))) await sources.keep(name, source);
    const now = new Date();
    await fs.utimes(file, now, now);
    return name;
  }
  const tmp = path.join(IMAGE_SOURCES_DIR, `${crypto.randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmp, buf);
    await sources.keep(name, source);
    await fs.rename(tmp, file);
  } catch (err) {
    await removeFile(tmp).catch(() => {});
    await sources.remove(name).catch(() => {});
    throw err;
  }
  return name;
}

// Which pictures have an editable page behind them ({ picture: 'pose' | 'sketch' | 'scene' }), and that page.
export const imageSourceKinds = () => locked(() => sources.kinds());
const pageBehind = async name => (/^[a-f0-9]{20}\.\w+$/.test(name || '') && await exists(path.join(IMAGES_DIR, name)) ? sources.read(name) : null);
export const imageSource = name => locked(() => pageBehind(name));
// Sketches or scenes that couldn't be read were set aside: what they hold must not be taken for unused.
const setAside = async file => (await fs.readdir(DATA_DIR)).some(name => name.startsWith(`${path.basename(file)}.damaged-`));
// A photo in a sketch or a 3D model that just lost a use: from now on it may count as unused. It goes when nothing
// has used it for as long as earlier versions are kept (its time says since when), so what was deleted can come back whole.
async function rest(files) {
  const now = new Date();
  for (const file of files) await fs.utimes(file, now, now).catch(() => {});
}
// A picture goes with its page.
async function removeImage(name) {
  const source = await sources.read(name);
  await removeFile(path.join(IMAGES_DIR, name));
  await sources.remove(name);
  try { // What its page needed stays a while longer: the sketch or scene it came from may still be brought back.
    if (source?.kind === 'scene') await rest([...modelIds([source.page])].map(id => path.join(SCENE_MODELS_DIR, `${id}.glb`)));
    if (source?.kind === 'sketch') await rest([...picturesOf({ pages: [source.page] })].map(name => path.join(SKETCH_PICTURES_DIR, name)));
  } catch (err) { console.warn(`Couldn't tidy up after a picture: ${err.message}`); }
}

export async function readImageDataUrl(name) {
  if (!/^[a-f0-9]{20}\.(jpg|png|webp)$/.test(name || '')) throw httpError(400, 'Invalid image reference.');
  const ext = name.split('.').pop();
  const mime = Object.keys(IMAGE_TYPES).find(k => IMAGE_TYPES[k] === ext);
  const buf = await fs.readFile(path.join(IMAGES_DIR, name)).catch(() => {
    throw httpError(404, 'The stored image for this entry is missing.');
  });
  return `data:${mime};base64,${buf.toString('base64')}`;
}

// An image the Create form let go of, unless an entry uses it or a prompt is being written from it.
export function deleteImageIfUnused(name) {
  return locked(async () => {
    if (!/^[a-f0-9]{20}\.(jpg|png|webp)$/.test(name || '') || busyFiles.has(name) || filesInUse(await everyEntry()).images.has(name) || (await heldFiles()).has(name)) return false; // (held: a prompt in line needs it)
    await removeImage(name);
    return true;
  });
}

// ---------- motion videos ----------

export const VIDEO_TYPES = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'video/x-m4v': 'm4v' };
export const VIDEO_NAME = /^[a-f0-9]{20}\.(mp4|webm|mov|mkv|m4v)$/;
export const MAX_VIDEO = 500 * 1024 * 1024;

// Stores a motion video under its content hash, streamed to disk (videos can be big). Returns its name.
export async function saveVideo(stream, mime) {
  const ext = VIDEO_TYPES[String(mime || '').split(';')[0].trim().toLowerCase()];
  if (!ext) throw httpError(400, 'Unsupported video. Use MP4, WebM, MOV or MKV.');
  const tmp = path.join(VIDEOS_DIR, `upload-${crypto.randomUUID()}.tmp`);
  const hash = crypto.createHash('sha1');
  let size = 0;
  const out = await fs.open(tmp, 'w');
  try {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > MAX_VIDEO) throw httpError(413, `That video is too big (over ${MAX_VIDEO / 1024 / 1024} MB). Trim it to the part you need.`);
      hash.update(chunk);
      await out.write(chunk);
    }
  } catch (err) {
    await out.close();
    await removeFile(tmp);
    throw err;
  }
  await out.close();
  if (!size) {
    await removeFile(tmp);
    throw httpError(400, 'That video is empty.');
  }
  const name = `${hash.digest('hex').slice(0, 20)}.${ext}`;
  const file = path.join(VIDEOS_DIR, name);
  if (await exists(file)) {
    await removeFile(tmp);
    const now = new Date();
    await fs.utimes(file, now, now); // added again: counts as new for the start-up sweep
  } else {
    await fs.rename(tmp, file);
  }
  return name;
}

// A motion video, or the small preview made for the browser (<hash>.preview.mp4).
export const PREVIEW_NAME = /^[a-f0-9]{20}\.preview\.mp4$/;
export const videoPath = name => (VIDEO_NAME.test(name || '') || PREVIEW_NAME.test(name || '') ? path.join(VIDEOS_DIR, name) : null);

// ---------- history ----------

export async function listHistory() {
  return readJson(HISTORY_FILE, []);
}

export async function getHistory(id) {
  return (await listHistory()).find(e => e.id === id) || null;
}

// Entries as the page shows them: renders whose file was moved or deleted outside the app (out of the renders
// folder) are left out, so they don't show as blank tiles. Their records stay, so a file put back shows again.
export async function withPresentFiles(entries) {
  const present = new Set(await fs.readdir(RENDERS_DIR).catch(() => []));
  const gone = r => (r.files || []).some(f => !present.has(f.file));
  const one = e => (!e?.variations?.some(v => (v.renders || []).some(gone)) ? e : {
    ...e,
    variations: e.variations.map(v => (!v.renders?.some(gone) ? v : {
      ...v,
      renders: v.renders.map(r => (gone(r) ? { ...r, files: r.files.filter(f => present.has(f.file)) } : r)).filter(r => r.files.length),
    })),
  });
  return Array.isArray(entries) ? entries.map(one) : one(entries);
}

// A take's own id: when it was written, each a little later than the take before it. It stays the same when another take
// is deleted or comes back, and it says where among them the take belongs.
function nameTakes(entry) {
  const takes = entry.variations || [];
  let last = 0, top = Math.max(entry.lastTake || 0, ...takes.map(v => v.id || 0)); // (lastTake: also of one that is deleted now)
  for (const v of takes) { if (!(v.id > last)) v.id = top = Math.max(top + 1, Date.now()); last = v.id; }
  if (takes.length) entry.lastTake = top;
  return entry;
}
// Where a take is now, or -1. take: its id. Without one (a page from before takes had it): index, when that take has the words `was`.
export function takeAt(entry, { take = null, index = null, was = null } = {}) {
  const all = entry.variations || [], has = v => v.versions.some(x => x.text === was);
  if (take != null) return all.findIndex(v => v.id === take);
  if (Number.isInteger(index) && all[index] && (was == null || has(all[index]))) return index;
  return was != null && all.filter(has).length === 1 ? all.findIndex(has) : -1;
}

// since: how often everything had been deleted when the making of it began. Once more since then: it is not kept.
let erased = 0;
export const timesErased = () => erased;
export function addHistory({ since = erased, ...entry }) {
  return locked(async () => {
    if (since !== erased) throw httpError(409, 'Everything was deleted while this was being made, so it wasn’t kept.');
    const all = await listHistory();
    const full = nameTakes({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), favorite: false, ...entry });
    all.unshift(full);
    await writeJson(HISTORY_FILE, all);
    return full;
  });
}

export function updateHistory(id, mutate) {
  return locked(async () => {
    const all = await listHistory();
    const entry = all.find(e => e.id === id);
    if (!entry) throw httpError(404, 'History entry not found.');
    mutate(entry);
    nameTakes(entry);
    await writeJson(HISTORY_FILE, all);
    return entry;
  });
}

// Takes one variation (a take) out of an entry. Its renders go first (deleteRender). A take made from it
// (source) loses the link; one made from a later take of the entry keeps pointing at the same take.
// take: its id (its place may have changed since). Nothing is removed when it is gone already, or the only one left: see deleteHistory.
export function deleteVariation(id, take) {
  return locked(async () => {
    const all = await listHistory();
    const entry = all.find(e => e.id === id), index = entry ? entry.variations.findIndex(v => v.id === take) : -1;
    if (index < 0 || entry.variations.length < 2) return { entry, removed: null };
    const [removed] = entry.variations.splice(index, 1);
    for (const e of all) {
      if (e.source?.entryId !== id || !Number.isInteger(e.source.index)) continue;
      if (e.source.index === index) delete e.source;
      else if (e.source.index > index) e.source.index--;
    }
    await writeJson(HISTORY_FILE, all, { forget: true });
    await forgetFolderRenders(removed.renders || []);
    return { entry, removed, rest: [...all, ...entriesIn(await readDeleted())] };
  });
}

// Who is in it, to compare with: the photo of the one you keep, and of the second one.
const photosOf = e => [e.person?.photo, e.second?.photo].filter(Boolean);
// What a set of entries still uses: an image added twice is one file, so it stays while any entry needs it.
export function filesInUse(entries) {
  const images = new Set();
  const renders = new Set();
  const videos = new Set();
  const lines = new Set(); // clips of spoken lines (voice/clips)
  for (const e of entries) {
    if (e.imageFile) images.add(e.imageFile);
    for (const f of e.images || []) if (f) images.add(f); // the extra pictures of step ③'s other slots
    for (const f of photosOf(e)) images.add(f);
    if (e.line?.file) lines.add(e.line.file);
    if (e.video?.file) videos.add(e.video.file);
    if (e.video?.sheet) images.add(e.video.sheet); // the frames the Brain saw
    for (const v of e.variations || []) for (const r of v.renders || []) for (const f of r.files || []) renders.add(f.file);
  }
  return { images, renders, videos, lines };
}

// Deleting removes the entry, its renders and its input image (unless another entry uses the same one). Takes made
// from its renders keep their own image but lose the link and its prompt; the assistant conversation and the jobs
// lose any quote of its theme or prompts. Returns the entry, the entries left, and the deleted words (phrases).
// "Make the new picture": a take made from another one's (build gets that one, and ways to read the page behind a
// picture and to keep a new picture with its page). In one go, so a delete in another window comes before it or after it, never in between.
export function addHistoryFrom(id, build) {
  return locked(async () => {
    const all = await listHistory();
    const entry = all.find(e => e.id === id);
    if (!entry) throw httpError(409, 'That picture is no longer in the Library, so it can’t be made again.');
    let made = null; // a picture that wasn't here before
    const keep = async (dataUrl, sent) => {
      const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(dataUrl || ''), source = sourceOf(sent);
      if (!m || !source) return null;
      const buf = Buffer.from(m[2], 'base64');
      const name = `${nameOf(buf, source)}.${IMAGE_TYPES[m[1]]}`, there = await exists(path.join(IMAGES_DIR, name));
      const kept = await keepWithPage(name, buf, source);
      if (kept && !there) made = kept;
      return kept;
    };
    try {
      const full = nameTakes({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), favorite: false, ...await build(entry, { pageBehind, keep }) });
      for (const file of [full.imageFile, ...(full.images || [])]) if (file && !(await exists(path.join(IMAGES_DIR, file)))) throw httpError(409, 'One of the pictures it was made with is no longer here, so it can’t be made again.');
      all.unshift(full);
      await writeJson(HISTORY_FILE, all);
      return full;
    } catch (err) {
      if (made) await removeImage(made).catch(() => {});
      throw err;
    }
  });
}
// Such a take whose render never started goes again, with nothing else: its words are the finished picture's too, so
// they stay in the assistant's chat and the jobs (deleteHistory takes them out).
export function dropUnmade(id) {
  return locked(async () => {
    const all = await listHistory(), entry = all.find(e => e.id === id);
    // (One that was changed or marked meanwhile, in another window, is someone's work.)
    if (!entry?.changedFrom || entry.favorite || entry.variations.length !== 1 || entry.variations[0].versions.length !== 1 || entry.variations[0].renders?.length) return false;
    const rest = all.filter(e => e.id !== id);
    await writeJson(HISTORY_FILE, rest, { forget: true });
    const held = await heldFiles({ form: true }); // (Create may have the same picture)
    await removeFiles([], [entry.imageFile, ...(entry.images || []), ...photosOf(entry)].filter(file => !held.has(file)), [...rest, ...entriesIn(await readDeleted())]);
    return true;
  });
}

// take: only when this is all it has (another window may have added one).
export function deleteHistory(id, { take = null } = {}) {
  return locked(async () => {
    const all = await listHistory();
    const entry = all.find(e => e.id === id);
    if (!entry) return { entry: null, rest: all, phrases: [] };
    if (take != null && entry.variations.some(v => v.id !== take)) return { entry: null, others: true, rest: all, phrases: [] };
    const rest = all.filter(e => e.id !== id), alive = [...rest, ...entriesIn(await readDeleted())];
    for (const e of rest) if (e.source?.entryId === id) delete e.source;
    // Keep the card available for retry if wiping its media fails.
    const renders = entry.variations.flatMap(v => v.renders || []);
    await removeFiles(renders, [entry.imageFile, ...(entry.images || []), ...photosOf(entry)], alive, entry.video);
    const phrases = phrasesOf([entry.theme, entry.line?.text, ...entry.variations.flatMap(v => v.versions.map(x => x.text))]);
    await scrubFile(ASSISTANT_FILE, phrases);
    await scrubFile(JOBS_FILE, phrases);
    await writeJson(HISTORY_FILE, rest, { forget: true });
    await forgetFolderRenders(renders);
    return { entry, rest: alive, phrases };
  });
}

// Delete everything (Settings): all your work at once, the way one card goes, and what only your work used: every
// render, picture and motion video in the session folder (except one a request is using right now), the assistant
// conversation, the jobs, the order you dragged your renders into, the renders that were on their way and what each
// Create page held. And every other copy of those files in the data folder: the one from before the last save
// (.bak), one set aside as unreadable (.damaged-…), a save cut short (.tmp). Your setup stays.
// Returns the entries deleted.
const FOLDERS_FILE = path.join(DATA_DIR, 'library-folders.json');
export const DELETED_FILE = path.join(DATA_DIR, 'recently-deleted.json');
export const SOUNDS_FILE = path.join(DATA_DIR, 'sounds.json'); // the speech, effects and music you made (lib/sounds.js)
export const SOUNDS_DIR = path.join(DATA_DIR, 'sounds');
export const PEOPLE_FILE = path.join(DATA_DIR, 'people.json'); // the people you keep (lib/people.js)
export const PEOPLE_DIR = path.join(DATA_DIR, 'people');
export const FINISH_DIR = path.join(DATA_DIR, 'finish'); // repairs of pictures: see finish.js
export const SOUND_ORDERS_FILE = path.join(DATA_DIR, 'sound-orders.json'); // what is being made online right now: see lib/sounds.js
export const VOICE_DESIGNS_FILE = path.join(DATA_DIR, 'voice-designs.json'); // the last voices made from a description, to choose from
// Called inside the store lock when history is permanently removed.
// ---------- earlier versions of sketches, poses and 3D scenes ----------
const alike = (a, b) => JSON.stringify(bare(a)) === JSON.stringify(b);
const BLANK = {
  sketch: page => !page.items.length && !page.layers && !page.paper,
  pose: page => alike(page, newPose(page.frame)),
  scene: page => alike(page, newScene()),
  film: page => !page.clips.length && !page.title.trim() && !page.sounds?.length && !page.titles?.length,
  story: blankStory,
};
// Keeping how it was never holds up a save.
const noteSave = (kind, before, pages) => versions.noteSave(kind, before.pages, pages, BLANK[kind])
  .catch(err => console.warn(`Couldn't keep an earlier version: ${err.message}`));
// A page that was deleted with changes on it that were never saved: as it was at the end.
const VALID = { sketch: validSketchbook, pose: validPosebook, scene: validScenes, film: validFilms, story: validStories };
const BOOKS = { sketch: () => readSketchbook(), pose: () => readPosebook(), scene: () => readScenes(), film: () => readFilms(), story: () => readStories() };
export const noteDeleted = (kind, page) => locked(async () => {
  if (!page?.id || !VALID[kindOf(kind)]({ current: 0, pages: [page] })) throw httpError(400, 'That page can’t be kept.');
  if (BLANK[kind](page) || (await BOOKS[kind]()).pages.some(p => p.id === page.id)) return { ok: true };
  await versions.keepDeleted(kind, page);
  return { ok: true };
});
export const withNames = book => ({ ...book, pages: named(book.pages) });
const kindOf = kind => { if (!PAGE_KINDS.includes(kind)) throw httpError(404, 'Not found'); return kind; };
export const listVersions = kind => locked(() => versions.list(kindOf(kind)));
export const readVersion = (kind, name) => locked(async () => {
  const page = await versions.read(kindOf(kind), name);
  if (!page) throw httpError(404, 'That earlier version is gone.');
  return page;
});
// Delete for good: one version ({ name }), everything of some pages ({ ids }), or all of a kind; and the photos and 3D
// models that nothing else needs then.
export const forgetVersions = (kind, { name, ids } = {}) => locked(async () => {
  const going = (await versions.list(kindOf(kind))).filter(v => (!name || v.name === name) && (!ids || ids.includes(v.id)));
  const scene = kind === 'scene', needed = await versionUses(kind, going);
  const book = needed.size ? scene ? await readScenes() : await readSketchbook() : null;
  // (Undo on a page that is still there may need its photo or model: those go when nothing has used them for 30 days.)
  const there = new Set(book?.pages.map(p => p.id)), undo = await versionUses(kind, going.filter(v => there.has(v.id)));
  for (const v of going) await versions.remove(kind, v);
  if (needed.size) {
    if (await setAside(scene ? SCENES_FILE : SKETCHES_FILE)) return { gone: going.length };
    const used = new Set([...(scene ? modelIds(book.pages) : picturesOf(book)), ...await sources.uses(scene ? 'models' : 'pictures'), ...await versionUses(kind)]);
    const file = one => (scene ? path.join(SCENE_MODELS_DIR, `${one}.glb`) : path.join(SKETCH_PICTURES_DIR, one));
    const unused = [...needed].filter(one => !used.has(one));
    await rest(unused.filter(one => undo.has(one)).map(file));
    for (const one of unused) if (!undo.has(one)) await removeFile(file(one));
  }
  return { gone: going.length };
});
// The photos or models in these versions (all that are kept, if not said).
async function versionUses(kind, list = null) {
  const pages = [];
  for (const { name } of list || await versions.list(kind)) { const page = await versions.read(kind, name); if (page) pages.push(page); }
  return kind === 'scene' ? modelIds(pages) : kind === 'sketch' ? picturesOf({ pages }) : new Set();
}

// ---------- Pose ----------
// Saved the way sketches are: a new revision on every save, so a second window can't put back what was deleted.
async function readPosebook() {
  const book = upgradedBook(await readJson(POSES_FILE, emptyPosebook())); // (one person a pose, from before 1.111)
  if (!validPosebook(book)) throw httpError(500, "Couldn't read your poses.");
  return book;
}
export const getPoses = () => locked(readPosebook);
export async function savePoses(sent) {
  const book = upgradedBook(sent); // (a window opened before the update still sends the old shape)
  if (!validPosebook(book)) throw httpError(400, 'Check the pose. You can keep 100 poses, with up to six people in each.');
  const { current } = book;
  let { pages } = book;
  return locked(async () => {
    const before = await readPosebook();
    if (before.revision !== book.revision) throw httpError(409, 'Your poses changed elsewhere. Reload to see the latest poses.');
    pages = ownNames(pages, before.pages);
    const revision = crypto.randomUUID();
    await noteSave('pose', before, pages);
    await writeJson(POSES_FILE, { revision, epoch: before.epoch, current, pages }, { forget: true });
    return { revision };
  });
}

async function readScenes() {
  const book = await readJson(SCENES_FILE, emptyScenes());
  if (!validScenes(book)) throw httpError(500, "Couldn't read your scenes.");
  return book;
}
export const getScenes = () => locked(readScenes);
export async function saveScenes(book, files = new Map()) {
  if (!validScenes(book)) throw httpError(400, 'Check the scene. You can keep 100 scenes with up to 100 things in each.');
  const { current } = book;
  let { pages } = book;
  if (Buffer.byteLength(JSON.stringify(pages)) > 4 * 1024 * 1024) throw httpError(413, 'Your scenes are full. Delete a scene to make room.');
  return locked(async () => {
    const before = await readScenes();
    if (before.revision !== book.revision) throw httpError(409, 'Your scenes changed elsewhere. Reload to see the latest scenes.');
    pages = ownNames(pages, before.pages);
    const revision = crypto.randomUUID();
    await saveModels(SCENE_MODELS_DIR, pages, files, async () => {
      await noteSave('scene', before, pages);
      await writeJson(SCENES_FILE, { revision, epoch: before.epoch, current, pages }, { forget: true });
    }, readScenes);
    const used = modelIds(pages);
    await rest([...modelIds(before.pages)].filter(id => !used.has(id)).map(id => path.join(SCENE_MODELS_DIR, `${id}.glb`)));
    return { revision };
  });
}

async function readFilms() {
  const book = await readJson(FILMS_FILE, emptyFilms());
  if (!validFilms(book)) throw httpError(500, "Couldn't read your films.");
  return book;
}
export const getFilms = () => locked(readFilms);
export async function saveFilms(book) {
  if (!validFilms(book)) throw httpError(400, 'Check the film. You can keep 100 films with up to 60 clips in each.');
  const { current } = book;
  let { pages } = book;
  return locked(async () => {
    const before = await readFilms();
    if (before.revision !== book.revision) throw httpError(409, 'Your films changed elsewhere. Reload to see the latest films.');
    pages = ownNames(pages, before.pages);
    const revision = crypto.randomUUID();
    await noteSave('film', before, pages);
    await writeJson(FILMS_FILE, { revision, epoch: before.epoch, current, pages }, { forget: true });
    return { revision };
  });
}

async function readStories() {
  const book = await readJson(STORIES_FILE, emptyStories());
  // (What a story has had since it was kept begins as it does in a new one.)
  if (Array.isArray(book?.pages)) book.pages = book.pages.map(p => (p && typeof p === 'object' ? { ...newStory(), ...p } : p));
  if (!validStories(book)) throw httpError(500, "Couldn't read your stories.");
  return book;
}
export const getStories = () => locked(readStories);
export async function saveStories(book) {
  if (!validStories(book)) throw httpError(400, 'Check the story. It can have up to 60 scenes, and a line up to 600 letters.');
  const { current } = book;
  let { pages } = book;
  return locked(async () => {
    const before = await readStories();
    if (before.revision !== book.revision) throw httpError(409, 'Your stories changed elsewhere. Reload to see the latest ones.');
    pages = ownNames(pages, before.pages);
    const revision = crypto.randomUUID();
    await noteSave('story', before, pages);
    await writeJson(STORIES_FILE, { revision, epoch: before.epoch, current, pages }, { forget: true });
    return { revision };
  });
}

// ---------- recently deleted (the Library) ----------
// What is deleted is put aside whole for a month, with its files, and can be brought back: a card, a take, a render,
// a folder, a sound, or a person. Then, or with Delete for good, it goes the way a delete always went (server.js purge).
// { items: [{ id, kind, at, entry, place, folders, links, going }] }: entry is the card with only what was deleted in it (a
// take's id says where it was, place: a render's among its take's); folders: the Library folder of each render; links: the cards made from it; going: it is being
// deleted for good, and the next start finishes that when it was cut short.
async function readDeleted() {
  const d = await readJson(DELETED_FILE, { items: [] });
  if (!Array.isArray(d?.items) || d.items.some(t => typeof t?.id !== 'string')) throw httpError(500, 'Recently deleted was saved by a newer version of Prompt Maker. Update Prompt Maker to use it.');
  return d.items;
}
const saveDeleted = items => writeJson(DELETED_FILE, { items }, { forget: true });
const entriesIn = items => items.flatMap(t => (t.entry ? [t.entry] : []));
const rendersIn = entry => entry.variations.flatMap(v => v.renders || []);
// Every card there is, and what was deleted and can come back.
export const everyEntry = async () => [...await listHistory(), ...entriesIn(await readDeleted())];
export const listDeleted = () => locked(readDeleted);
export const deletedNow = readDeleted; // (called with the lock held)
// (Called with the lock held: a folder is deleted in library-folders.js.)
export const addDeleted = async item => saveDeleted([{ id: crypto.randomUUID(), at: Date.now(), ...item }, ...await readDeleted()]);

// which: { take, index, was } for a take (see takeAt), { render } for a render, nothing for the whole card.
export function putAside(id, { take = null, index = null, was = null, render = null } = {}) {
  return locked(async () => {
    const all = await listHistory(), entry = all.find(e => e.id === id);
    if (!entry) throw httpError(404, 'History entry not found.');
    const folders = await readJson(FOLDERS_FILE, { folders: [], items: {} }), links = [];
    const unlink = made => { for (const e of all) if (e.source && made(e.source)) { links.push({ id: e.id, source: e.source }); delete e.source; } };
    let kind = 'card', part = entry, rest = all, place = null;
    nameTakes(entry);
    if (take != null || index != null) index = takeAt(entry, { take, index, was });
    if (index === -1) throw httpError(404, 'Take not found.');
    if (render) {
      kind = 'render';
      index = entry.variations.findIndex(v => (v.renders || []).some(r => r.id === render));
      const v = entry.variations[index];
      if (!v) throw httpError(404, 'Render not found.');
      place = v.renders.findIndex(r => r.id === render);
      part = { ...entry, variations: [{ ...v, versions: structuredClone(v.versions), renders: v.renders.splice(place, 1) }] };
      unlink(s => s.renderId === render);
    } else if (index != null && entry.variations.length > 1) {
      kind = 'take';
      part = { ...entry, variations: entry.variations.splice(index, 1) };
      unlink(s => s.entryId === id && s.index === index);
      for (const e of all) if (e.source?.entryId === id && e.source.index > index) e.source.index--;
    } else {
      rest = all.filter(e => e !== entry);
      unlink(s => s.entryId === id);
    }
    const renders = rendersIn(part), places = Object.fromEntries(renders.filter(r => folders.items?.[r.id]).map(r => [r.id, folders.items[r.id]]));
    const item = { id: crypto.randomUUID(), kind, at: Date.now(), place, folders: places, links, entry: part };
    await saveDeleted([item, ...await readDeleted()]); // (first: cut short here, it is there twice, never gone)
    await writeJson(HISTORY_FILE, rest, { forget: true });
    await forgetFolderRenders(renders);
    return { item, entry: kind === 'card' ? null : entry };
  });
}

// Puts one back among the cards: the card itself, or what is missing from it.
function insert(all, { entry, place, links = [] }) {
  const card = all.find(e => e.id === entry.id);
  if (!card) {
    const at = all.findIndex(e => String(e.createdAt) < String(entry.createdAt));
    all.splice(at < 0 ? all.length : at, 0, structuredClone(entry));
  } else for (const take of structuredClone(entry.variations)) {
    const there = card.variations.find(v => v.id === take.id);
    if (there) for (const r of take.renders || []) { // (among the others by when it was made, else where it was)
      const renders = there.renders ||= [], later = renders.findIndex(x => x.createdAt > r.createdAt), same = renders.some(x => !x.createdAt || !r.createdAt || x.createdAt === r.createdAt);
      if (!renders.some(x => x.id === r.id)) renders.splice(same ? Math.min(place ?? Infinity, renders.length) : later < 0 ? renders.length : later, 0, r);
    } else {
      const later = card.variations.findIndex(v => v.id > take.id), at = later < 0 ? card.variations.length : later;
      card.variations.splice(at, 0, take);
      for (const e of all) if (e.source?.entryId === entry.id && e.source.index >= at) e.source.index++;
      for (const l of links) if (l.source.entryId === entry.id && Number.isInteger(l.source.index)) l.source = { ...l.source, index: at };
    }
  }
  for (const { id, source } of links) { const e = all.find(x => x.id === id); if (e && !e.source) e.source = source; }
}
// Brings one back. A take or a render whose card (or take) was deleted too brings that back with it.
export function bringBack(id) {
  return locked(async () => {
    const items = await readDeleted(), one = items.find(t => t.id === id && !t.going);
    if (!one) throw httpError(404, 'That is no longer in Recently deleted.');
    const all = await listHistory(), back = [one], folders = await readJson(FOLDERS_FILE, { folders: [], items: {} });
    if (one.kind === 'sound') {
      const sounds = await readJson(SOUNDS_FILE, []);
      if (!sounds.some(s => s.id === one.sound.id)) await writeJson(SOUNDS_FILE, [...sounds, one.sound].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
      await saveDeleted(items.filter(t => t !== one));
      return { kind: 'sound', sound: one.sound, entry: null, folder: null };
    }
    if (one.kind === 'person') {
      const people = await readJson(PEOPLE_FILE, []), names = new Set(people.map(p => p.name.toLowerCase())), person = { ...one.person };
      for (let n = 2; names.has(person.name.toLowerCase()); n++) person.name = `${one.person.name.slice(0, 55)} ${n}`;
      if (!people.some(p => p.id === person.id)) await writeJson(PEOPLE_FILE, [person, ...people]);
      await saveDeleted(items.filter(t => t !== one));
      return { kind: 'person', person, entry: null, folder: null };
    }
    if (one.kind === 'folder') {
      const names = new Set(folders.folders.map(f => f.name.toLowerCase())), there = new Set(all.flatMap(rendersIn).map(r => r.id));
      let { name } = one.folder;
      for (let n = 2; names.has(name.toLowerCase()); n++) name = `${one.folder.name.slice(0, 55)} ${n}`;
      if (!folders.folders.some(f => f.id === one.folder.id)) folders.folders.push({ ...one.folder, name });
      for (const render of one.renders) if (there.has(render) && !folders.items[render]) folders.items[render] = one.folder.id;
    } else {
      const card = one.kind !== 'card' && !all.some(e => e.id === one.entry.id) && items.find(t => t.kind === 'card' && !t.going && t.entry.id === one.entry.id);
      const take = one.kind === 'render' && items.find(t => t.kind === 'take' && !t.going && t.entry.id === one.entry.id && t.entry.variations[0].id === one.entry.variations[0].id);
      back.unshift(...[card, take].filter(Boolean));
      for (const t of back) insert(all, t);
      for (const t of back) for (const [render, folder] of Object.entries(t.folders || {})) if (folders.folders.some(f => f.id === folder)) folders.items[render] = folder;
      await writeJson(HISTORY_FILE, all);
    }
    await writeJson(FOLDERS_FILE, folders);
    await saveDeleted(items.filter(t => !back.includes(t)));
    return { kind: one.kind, entry: one.entry ? all.find(e => e.id === one.entry.id) : null, folder: one.folder || null, take: one.kind === 'card' ? null : one.entry?.variations[0].id ?? null, render: one.kind === 'render' ? one.entry.variations[0].renders[0].id : null };
  });
}
// What else in Recently deleted is of the same card (or take): its words are in those too, so they go for good with it.
export const deletedWith = (items, entryId, take = null) => items.filter(t => t.entry?.id === entryId && (take == null || t.entry.variations.some(v => v.id === take)) && (take == null || t.kind !== 'card'));
export const markGoing = ids => locked(async () => saveDeleted((await readDeleted()).map(t => (ids.includes(t.id) ? { ...t, going: true } : t))));
export const dropDeleted = id => locked(async () => saveDeleted((await readDeleted()).filter(t => t.id !== id)));
// The files of one that goes for good, unless something else uses them, and its words where they were kept. (It stays in
// the list as going until all is done: dropDeleted.)
export function forgetDeleted(id) {
  return locked(async () => {
    const items = await readDeleted(), one = items.find(t => t.id === id);
    const rest = [...await listHistory(), ...entriesIn(items.filter(t => t !== one && !t.going))];
    // (Unless it is among your sounds: brought back, and cut short before it left this list.)
    if (one?.kind === 'sound' && !(await readJson(SOUNDS_FILE, [])).some(s => s.file === one.sound.file)) await removeFile(path.join(SOUNDS_DIR, path.basename(String(one.sound.file))));
    if (one?.kind === 'person' && !(await readJson(PEOPLE_FILE, [])).some(p => p.id === one.person.id)) for (const x of one.person.photos) await removeFile(path.join(PEOPLE_DIR, path.basename(String(x.file))));
    if (!one?.entry) return { entry: null, rest };
    const { entry } = one;
    await removeFiles(rendersIn(entry), [entry.imageFile, ...(entry.images || []), ...photosOf(entry)], rest, entry.video, { form: true }); // (Create may have its picture again)
    const alive = new Set(rest.flatMap(e => [e.theme, e.line?.text, ...e.variations.flatMap(v => v.versions.map(x => x.text))]));
    const phrases = phrasesOf([entry.theme, entry.line?.text, ...entry.variations.flatMap(v => v.versions.map(x => x.text))].filter(t => t && !alive.has(t)));
    await scrubFile(ASSISTANT_FILE, phrases);
    await scrubFile(JOBS_FILE, phrases);
    return { entry, rest };
  });
}
// Those that have been there for a month, and the oldest when together they take more room than this. What you brought from
// your computer is counted by itself: one long video would push out everything else. The last one of each always stays.
const DELETED_ROOM = 2 * 1024 ** 3, BROUGHT_ROOM = 10 * 1024 ** 3;
export async function deletedTooLong({ room = DELETED_ROOM, brought = BROUGHT_ROOM, now = Date.now() } = {}) {
  const items = (await listDeleted()).sort((a, b) => b.at - a.at), going = [], all = { room: 0, brought: 0 }, seen = new Set();
  for (const t of items) {
    const where = t.entry?.brought ? 'brought' : 'room';
    let size = 0;
    for (const f of t.entry ? rendersIn(t.entry).flatMap(r => r.files || []) : []) size += (await fs.stat(path.join(RENDERS_DIR, path.basename(String(f.file)))).catch(() => null))?.size || 0;
    for (const x of t.person?.photos || []) size += (await fs.stat(path.join(PEOPLE_DIR, path.basename(String(x.file)))).catch(() => null))?.size || 0;
    if (t.kind === 'sound') size += (await fs.stat(path.join(SOUNDS_DIR, path.basename(String(t.sound.file)))).catch(() => null))?.size || 0;
    const first = !seen.has(where), much = all[where] + size > (where === 'room' ? room : brought);
    if (t.going || t.at < now - KEPT_FOR || much && !first) { going.push(t.id); continue; }
    seen.add(where);
    all[where] += size;
  }
  return going;
}

async function forgetFolderRenders(renders) {
  const data = await readJson(FOLDERS_FILE, { folders: [], items: {} });
  let changed = false;
  for (const r of renders) if (Object.hasOwn(data.items, r.id)) { delete data.items[r.id]; changed = true; }
  if (changed) await writeJson(FOLDERS_FILE, data, { forget: true });
}
const WORK_FILES = [DELETED_FILE, PEOPLE_FILE, SOUNDS_FILE, SOUND_ORDERS_FILE, VOICE_DESIGNS_FILE, SKETCHES_FILE, POSES_FILE, SCENES_FILE, FILMS_FILE, STORIES_FILE, STORY_WORK_FILE, FOLDERS_FILE, HISTORY_FILE, ASSISTANT_FILE, JOBS_FILE, ORDER_FILE, RENDERING_FILE, HOLDS_FILE];
export function deleteAllHistory() {
  return locked(async () => {
    erased++;
    const all = await listHistory();
    // .tmp: an upload on its way. (Not in LOCKED_DIRS.)
    const going = async dir => (await fs.readdir(dir, { withFileTypes: true })).filter(item => !busyFiles.has(item.name) && (!item.name.endsWith('.tmp') || LOCKED_DIRS.includes(dir)) && (item.isFile() || item.isSymbolicLink())).map(item => path.join(dir, item.name));
    const dirs = MEDIA_DIRS;
    for (const dir of dirs) await wipeAhead(await going(dir)); // (the progress bar knows how much there is)
    await removeRenderFiles(all.flatMap(e => e.variations.flatMap(v => v.renders || [])));
    for (const dir of dirs) {
      for (const file of await going(dir)) await removeFile(file);
    }
    sources.forget();
    versions.forget();
    // epoch: a window that was open before this must not put back what is deleted here (public/page-keeper.js).
    const epoch = crypto.randomUUID();
    await writeJson(SKETCHES_FILE, { ...emptySketchbook(crypto.randomUUID()), epoch }, { forget: true });
    await writeJson(SCENES_FILE, { ...emptyScenes(crypto.randomUUID()), epoch }, { forget: true });
    await writeJson(POSES_FILE, { ...emptyPosebook(crypto.randomUUID()), epoch }, { forget: true });
    await writeJson(FILMS_FILE, { ...emptyFilms(crypto.randomUUID()), epoch }, { forget: true });
    await writeJson(STORIES_FILE, { ...emptyStories(crypto.randomUUID()), epoch }, { forget: true });
    await writeJson(STORY_WORK_FILE, [], { forget: true });
    await writeJson(HISTORY_FILE, [], { forget: true });
    await writeJson(DELETED_FILE, { items: [] }, { forget: true });
    for (const file of [PEOPLE_FILE, SOUNDS_FILE, SOUND_ORDERS_FILE, VOICE_DESIGNS_FILE]) await writeJson(file, [], { forget: true });
    await writeJson(ASSISTANT_FILE, { messages: [], plan: null }, { forget: true });
    await writeJson(JOBS_FILE, { jobs: [] }, { forget: true });
    await writeJson(ORDER_FILE, { order: [] }, { forget: true });
    await writeJson(RENDERING_FILE, {}, { forget: true });
    await writeJson(HOLDS_FILE, {}, { forget: true });
    await writeJson(FOLDERS_FILE, { folders: [], items: {} }, { forget: true });
    const names = WORK_FILES.map(f => `${path.basename(f)}.`);
    for (const name of await fs.readdir(DATA_DIR)) {
      if (names.some(n => name.startsWith(n))) await removeFile(path.join(DATA_DIR, name));
    }
    return all;
  });
}

// What the data folder holds besides your work: your setup, the tools Prompt Maker installed and its window. 🗑 Delete
// everything leaves these, and takes whatever else is in there (a folder of renders sorted by rating, a zip of them,
// an old export). A new file or folder of the app's belongs in this list or in WORK_FILES: tests/wipe.test.mjs checks.
const SETUP = ['settings.json', 'providers.json', 'elevenlabs.json', 'huggingface.json', 'civitai.json', 'loras.json', 'model-files.json', 'brains.json', 'looks.json', 'sizes.json', 'dials.json', 'starters.json', 'window-prefs.json', 'comfyui.log', 'models', 'chains', 'workflows', 'voice', 'ffmpeg', 'ComfyUI', 'browser'];
const LOCKED_DIRS = [IMAGE_SOURCES_DIR, PAGE_VERSIONS_DIR, FINISH_DIR]; // written with the lock only, so a .tmp in there is left from a crash
const MEDIA_DIRS = [RENDERS_DIR, PEOPLE_DIR, SOUNDS_DIR, FINISH_DIR, IMAGES_DIR, IMAGE_SOURCES_DIR, PAGE_VERSIONS_DIR, VIDEOS_DIR, SCENE_MODELS_DIR, SKETCH_PICTURES_DIR];
const KNOWN = [...SETUP, ...[...WORK_FILES, ...MEDIA_DIRS].map(f => path.basename(f))].map(n => n.toLowerCase());
// A file's own copies (settings.json.bak, .tmp, .damaged-…) count as the file.
export const knownInDataFolder = name => KNOWN.some(k => name.toLowerCase() === k || (path.extname(k) && name.toLowerCase().startsWith(`${k}.`)));
// In a data folder you picked yourself (PROMPT_MAKER_DATA) other things of yours may live: only what is named after
// your work counts there.
const NAMED_AS_WORK = /^(renders|images|videos|history|prompts)([^a-z]|$)/i;

async function filesIn(p) {
  const st = await fs.lstat(p).catch(() => null);
  if (!st) return [];
  if (!st.isDirectory()) return [p];
  const out = [];
  for (const name of await fs.readdir(p).catch(() => [])) out.push(...await filesIn(path.join(p, name)));
  return out;
}

// What else is in the data folder: [{ name, files }]. protect: folders in use (ComfyUI's, when it's in there under
// another name), which never count, nor does a folder they are in.
export async function otherWork({ protect = [], picked = Boolean(process.env.PROMPT_MAKER_DATA) } = {}) {
  const safe = protect.filter(Boolean).map(p => path.resolve(p));
  const out = [];
  for (const name of await fs.readdir(DATA_DIR).catch(() => [])) {
    const full = path.join(DATA_DIR, name);
    if (knownInDataFolder(name) || (picked && !NAMED_AS_WORK.test(name)) || safe.some(p => p === full || p.startsWith(full + path.sep))) continue;
    out.push({ name, files: (await filesIn(full)).length });
  }
  return out;
}

// Deletes a file, or a folder with all that's in it. One that can't go doesn't keep the others: true if all went.
async function clear(p) {
  const st = await fs.lstat(p).catch(() => null);
  if (!st) return true;
  let ok = true;
  if (st.isDirectory()) for (const name of await fs.readdir(p).catch(() => [])) ok = (await clear(path.join(p, name))) && ok;
  return ok && (st.isDirectory() ? removeDir(p) : removeFile(p)).then(() => true, () => false);
}

// Empties a folder, but for the names keep says stay.
export async function emptyFolder(dir, keep = () => false) {
  const items = (await fs.readdir(dir).catch(() => [])).filter(name => !keep(name)).map(name => path.join(dir, name));
  for (const p of items) await wipeAhead(await filesIn(p));
  for (const p of items) await clear(p);
}

const inUse = name => busyFiles.has(name) || name.endsWith('.tmp'); // .tmp: an upload on its way

// The rest of 🗑 Delete everything in the data folder, after deleteAllHistory: folders inside renders, images and
// videos, and what otherWork finds. Returns the names of what is still there.
export function deleteOtherWork(options = {}) {
  return locked(async () => {
    erased++; // (what was begun since the first pass isn't kept either)
    for (const dir of MEDIA_DIRS) await emptyFolder(dir, LOCKED_DIRS.includes(dir) ? undefined : inUse);
    if ((await readJson(PEOPLE_FILE, [])).length) await writeJson(PEOPLE_FILE, [], { forget: true }); // (someone added between the two: their photos just went)
    sources.forget();
    const others = new Set((await otherWork(options)).map(o => o.name));
    await emptyFolder(DATA_DIR, name => !others.has(name));
    const stayed = (await otherWork(options)).map(o => o.name);
    for (const dir of MEDIA_DIRS) for (const name of await fs.readdir(dir).catch(() => [])) if (!name.endsWith('.tmp') || LOCKED_DIRS.includes(dir)) stayed.push(`${path.basename(dir)}/${name}`);
    return stayed;
  });
}

// ---------- Sketch ----------
// A new revision on every save (including Delete everything) keeps a second
// window or a late autosave from putting back work that was just deleted.
const emptySketchbook = (revision = '') => ({ revision, current: 0, pages: [{ frame: 'square', items: [] }] });
const SKETCHBOOK_ROOM = 16 * 1024 * 1024; // the pictures in the sketches are files of their own and don't count
async function readSketchbook() {
  const book = await readJson(SKETCHES_FILE, emptySketchbook());
  if (!validSketchbook(book)) throw httpError(500, "Couldn't read your sketches.");
  return book;
}
export const getSketches = () => locked(readSketchbook);
export async function saveSketches(book) {
  if (!validSketchbook(book)) throw httpError(400, 'Check the drawing. Each sketch can hold up to 5,000 marks and 30 layers, and you can keep 100 sketches.');
  const { current } = book;
  let { pages } = book;
  if (Buffer.byteLength(JSON.stringify(pages)) > SKETCHBOOK_ROOM) throw httpError(413, 'Your sketches are full. Download some and delete them to make room.');
  return locked(async () => {
    const before = await readSketchbook();
    if (before.revision !== book.revision) throw httpError(409, 'Your sketches changed elsewhere. Download your work and reload to see the latest sketches.');
    pages = ownNames(pages, before.pages);
    const revision = crypto.randomUUID();
    await noteSave('sketch', before, pages);
    await writeJson(SKETCHES_FILE, { revision, epoch: before.epoch, current, pages }, { forget: true });
    // A picture no sketch has any more stays for as long as the sketch can be brought back (see rest, sweepOrphans).
    // missing: the ones that are not here all the same; the page may still hold them and sends them again.
    const used = picturesOf(book);
    for (const name of used) unusedPictures.delete(name);
    await rest([...picturesOf(before)].filter(name => !used.has(name)).map(name => path.join(SKETCH_PICTURES_DIR, name)));
    const missing = [];
    for (const name of used) if (!(await exists(path.join(SKETCH_PICTURES_DIR, name)))) missing.push(name);
    return { revision, missing };
  });
}

// A picture for a sketch, under the hash of what is in it. Only once a sketch with it is saved does it count as used.
const unusedPictures = new Set(); // brought in, and in no saved sketch yet
export const MAX_SKETCH_PICTURE = 20 * 1024 * 1024;
export async function saveSketchPicture(stream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > MAX_SKETCH_PICTURE) throw httpError(413, 'That picture is too big (over 20 MB).');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks), kind = pictureKind(bytes);
  if (!kind) throw httpError(400, 'That picture can’t be used. Use PNG, JPEG or WebP.');
  const name = `${crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 20)}.${kind}`, file = path.join(SKETCH_PICTURES_DIR, name);
  return locked(async () => {
    unusedPictures.add(name);
    if (await exists(file)) {
      const now = new Date();
      await fs.utimes(file, now, now); // added again: counts as new for the start-up sweep
      return name;
    }
    const tmp = path.join(SKETCH_PICTURES_DIR, `upload-${crypto.randomUUID()}.tmp`);
    try {
      await fs.writeFile(tmp, bytes, { flag: 'wx' });
      await fs.rename(tmp, file);
    } catch (err) {
      await removeFile(tmp).catch(() => {});
      throw err;
    }
    return name;
  });
}
export const sketchPicturePath = name => (PICTURE_NAME.test(name || '') ? path.join(SKETCH_PICTURES_DIR, name) : null);

// ---------- the page's own settings, across a wipe of the window's storage ----------
// The page keeps how you left it (what's folded, sorted, picked) in the browser's storage, beside the idea you were
// typing. A browser keeps old values in that storage's files after the page removed them, so 🗑 Delete everything
// has the whole storage deleted (lib/browser-profile.js). The page hands its settings over first, and takes them
// back when it next opens with an empty storage. scrub: the window's storage is still to be deleted.
const NOT_KEPT = /^pm\.(theme|poseWords|image|imageSource|extras|video|line|sheet|manual|chain)$/; // the work itself

export async function getWindowPrefs() {
  const data = await readJson(WINDOW_FILE, null).catch(() => null);
  return data && typeof data === 'object' && data.prefs && typeof data.prefs === 'object' ? { prefs: data.prefs, scrub: data.scrub === true } : null;
}

export function keepWindowPrefs(prefs, { scrub = true } = {}) {
  const kept = {};
  let size = 0;
  for (const [k, v] of Object.entries(prefs && typeof prefs === 'object' && !Array.isArray(prefs) ? prefs : {}).slice(0, 2000)) {
    if (typeof v !== 'string' || k.length > 200 || NOT_KEPT.test(k) || (size += k.length + v.length) > 2e6) continue;
    kept[k] = v;
  }
  return locked(() => writeJson(WINDOW_FILE, { prefs: kept, scrub }, { forget: true }));
}

// The window's storage has been deleted: the settings stay until a page has taken them back.
export function windowScrubbed() {
  return locked(async () => {
    const data = await getWindowPrefs();
    if (data?.scrub) await writeJson(WINDOW_FILE, { prefs: data.prefs, scrub: false }, { forget: true });
  });
}

// A page took its settings back. They stay while the window's storage is still to be deleted: the page that opens
// after that needs them. force: the window turned out to have no storage, so nobody will ask for them.
export function dropWindowPrefs({ force = false } = {}) {
  return locked(async () => {
    if (!force && (await getWindowPrefs())?.scrub) return false;
    await removeFile(WINDOW_FILE);
    await removeFile(`${WINDOW_FILE}.bak`);
    return true;
  });
}

// ---------- held files ----------
// A picture or motion video can be needed before any entry uses it: it sits in the Create form, waits in the line,
// or a prompt is being written from it right now. The start-up sweep leaves all of those alone. Deleting an entry
// that shares the file leaves it to a prompt waiting in line or being written; the form lets go of a deleted
// entry's picture and video, so those go with it.

// Being used by a request right now: name → how many.
const busyFiles = new Map();

// Keeps files while a request works with them. Returns the function that lets them go.
export function holdFiles(names) {
  const mine = names.filter(Boolean);
  for (const n of mine) busyFiles.set(n, (busyFiles.get(n) || 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    for (const n of mine) { if (busyFiles.get(n) > 1) busyFiles.set(n, busyFiles.get(n) - 1); else busyFiles.delete(n); }
  };
}

const HELD_NAME = /^[a-f0-9]{20}\.(jpg|png|webp|mp4|webm|mov|mkv|m4v)$/;

// What a browser's Create page holds now, replacing what it said before: form (what step ③ shows) and line (what
// the prompts waiting in line use). A browser not heard from in 90 days no longer counts.
export function setHolds(client, { form, line } = {}) {
  return locked(async () => {
    if (!/^[\w-]{8,64}$/.test(client || '')) throw httpError(400, 'Invalid client.');
    const names = list => [...new Set((Array.isArray(list) ? list : []).filter(f => HELD_NAME.test(f || '')))].slice(0, 500);
    const all = await readJson(HOLDS_FILE, {}).catch(() => ({}));
    const cutoff = Date.now() - 90 * 864e5;
    for (const [id, h] of Object.entries(all)) if (!(Date.parse(h?.at) > cutoff)) delete all[id];
    all[client] = { at: new Date().toISOString(), form: names(form), line: names(line) };
    await writeJson(HOLDS_FILE, all);
    return all[client];
  });
}

// form: also what the Create forms show (the sweep), not only what a prompt in line or being written needs.
export async function heldFiles({ form = false } = {}) {
  const all = await readJson(HOLDS_FILE, {}).catch(() => ({})), asked = await readJson(STORY_WORK_FILE, []).catch(() => []);
  return new Set([...busyFiles.keys(), ...(Array.isArray(asked) ? asked : []).filter(i => i?.state !== 'done').flatMap(i => [i?.order?.imageFile, ...(i?.order?.images || [])].filter(Boolean)), // (pictures your story still waits to use)
    ...Object.values(all).flatMap(h => [...(h?.line || []), ...(form ? h?.form || [] : [])])]);
}

async function removeFiles(renders, imageFile, rest, video = null, { form = false } = {}) {
  const used = filesInUse(rest);
  const held = await heldFiles({ form });
  await removeRenderFiles(renders, used.renders);
  for (const image of [...(Array.isArray(imageFile) ? imageFile : [imageFile]), video?.sheet]) {
    if (/^[a-f0-9]{20}\.(jpg|png|webp)$/.test(image || '') && !used.images.has(image) && !held.has(image)) await removeImage(image);
  }
  if (VIDEO_NAME.test(video?.file || '') && !used.videos.has(video.file) && !held.has(video.file)) {
    await removeFile(videoPath(video.file));
    await removeFile(path.join(VIDEOS_DIR, `${video.file.slice(0, 20)}.preview.mp4`));
  }
}

export async function removeRenderFiles(renders, keep = new Set()) {
  const files = renders.flatMap(r => r.files || []).filter(f => /^[\w-]+\.\w+$/.test(f.file) && !keep.has(f.file)).map(f => path.join(RENDERS_DIR, f.file));
  await wipeAhead(files);
  for (const file of files) await removeFile(file);
}

export function deleteRender(entryId, renderId) {
  return locked(async () => {
    const all = await listHistory();
    const entry = all.find(e => e.id === entryId);
    if (!entry) throw httpError(404, 'History entry not found.');
    let removed = null;
    for (const v of entry.variations) {
      const i = (v.renders || []).findIndex(r => r.id === renderId);
      if (i >= 0) [removed] = v.renders.splice(i, 1);
    }
    if (!removed) throw httpError(404, 'Render not found.');
    for (const e of all) if (e.source?.renderId === renderId) delete e.source;
    const alive = [...all, ...entriesIn(await readDeleted())];
    await removeFiles([removed], null, alive);
    await writeJson(HISTORY_FILE, all, { forget: true });
    await forgetFolderRenders([removed]);
    return { entry, removed, rest: alive };
  });
}

// The words of a deleted entry: its theme, its spoken line, each prompt, and each one's first 140 characters (what
// the assistant is shown of a prompt). tails: the pieces LM Studio's log keeps of a long text, the first and last
// 50 characters of it as JSON writes it ("... <Truncated in logs> ..." between). Anything shorter than 12
// characters is too common to replace.
const LOG_KEEP = 50;
export function phrasesOf(texts, { tails = false } = {}) {
  const clean = texts.map(t => String(t || '').trim()).filter(t => t.length >= 12);
  const forms = t => {
    const esc = JSON.stringify(t).slice(1, -1);
    return [t, t.slice(0, 140), ...(tails ? [t.slice(0, LOG_KEEP), t.slice(-LOG_KEEP), esc.slice(0, LOG_KEEP), esc.slice(-LOG_KEEP)] : [])];
  };
  return [...new Set(clean.flatMap(forms))].filter(t => t.length >= 12);
}

// Replaces the phrases with "[deleted]" in a text, also where they sit inside JSON (escaped), longest first.
export function scrubText(text, phrases) {
  if (typeof text !== 'string' || !phrases.length) return text;
  const forms = [...new Set(phrases.flatMap(p => [p, JSON.stringify(p).slice(1, -1)]))].sort((a, b) => b.length - a.length);
  return forms.reduce((acc, p) => (acc.includes(p) ? acc.split(p).join('[deleted]') : acc), text);
}

const scrubDeep = (value, phrases) => {
  if (typeof value === 'string') return scrubText(value, phrases);
  if (Array.isArray(value)) return value.map(v => scrubDeep(v, phrases));
  if (value && typeof value === 'object') for (const k of Object.keys(value)) value[k] = scrubDeep(value[k], phrases);
  return value;
};

// Replaces quotes of deleted words wherever a JSON file (the assistant conversation, the jobs' plans and logs) has
// them, tool calls' JSON included.
async function scrubFile(file, phrases) {
  const data = await readJson(file, null);
  if (!phrases.length || data === null) return;
  const before = JSON.stringify(data);
  const after = scrubDeep(data, phrases);
  if (JSON.stringify(after) !== before) await writeJson(file, after, { forget: true });
}

// At start-up, removes what nothing in History uses anymore: leftovers of deletes from older versions, of a render
// interrupted between saving its file and its entry, or of a save cut short. An unused image or video goes after a
// day (it may have just been added), unless a Create page still holds it; before any page has said what it holds,
// none of them go. Nothing is swept without a history file to compare with.
export async function sweepOrphans() {
  // (Pages first: they are what may still need a photo. A folder that can't be read now is not an empty one.)
  const pages = await locked(async () => sources.leftovers(await fs.readdir(IMAGES_DIR))).catch(err => { console.warn(err.message); return 0; });
  return pages + await sweepSketchPictures() + await sweepUnused();
}
// Pictures brought into a sketch that no sketch has had for a while (see rest).
async function sweepSketchPictures(unusedFor = KEPT_FOR) {
  const book = await readSketchbook().catch(() => null), since = Date.now() - unusedFor;
  // (Sketches that couldn't be read were set aside: their pictures must not be taken for leftovers.)
  const behind = await sources.uses('pictures').catch(err => { console.warn(err.message); return null; });
  if (!book || !behind || await setAside(SKETCHES_FILE)) return 0;
  // (One just brought in, before the sketch with it is saved, is left alone too.)
  const used = new Set([...picturesOf(book), ...behind, ...unusedPictures, ...await versionUses('sketch')]);
  let removed = 0;
  for (const name of await fs.readdir(SKETCH_PICTURES_DIR).catch(() => [])) {
    const file = path.join(SKETCH_PICTURES_DIR, name), st = await fs.stat(file).catch(() => null);
    if (!st?.isFile() || used.has(name) || st.mtimeMs > since) continue;
    await removeFile(file);
    removed++;
  }
  return removed;
}
// Every card, deleted ones too, or null when there may be more than can be read (a file set aside as damaged, or one a
// newer version wrote): then nothing may be taken for a leftover.
export async function allKnown() {
  if (!(await exists(HISTORY_FILE))) return null;
  const all = await everyEntry(), deleted = await readDeleted();
  if (await setAside(DELETED_FILE) || deleted.some(t => t.kind !== 'folder' && t.kind !== 'sound' && t.kind !== 'person' && !Array.isArray(t.entry?.variations))) return null;
  if ((await fs.readdir(DATA_DIR)).some(name => name.startsWith(`${path.basename(HISTORY_FILE)}.damaged-`))) return null;
  return all;
}
async function sweepUnused() {
  const all = await allKnown();
  if (!all) return 0;
  const used = filesInUse(all);
  const pagesKnown = await exists(HOLDS_FILE);
  const held = await heldFiles({ form: true });
  const dayAgo = Date.now() - 864e5;
  let removed = 0;
  const sweep = async (dir, keep, old = () => true, remove = name => removeFile(path.join(dir, name))) => {
    for (const name of await fs.readdir(dir).catch(() => [])) {
      const file = path.join(dir, name);
      const st = await fs.stat(file).catch(() => null);
      if (!st?.isFile() || keep(name) || !old(st)) continue;
      await remove(name);
      removed++;
    }
  };
  await sweep(RENDERS_DIR, name => used.renders.has(name));
  await sweep(IMAGES_DIR, name => !pagesKnown || used.images.has(name) || held.has(name), st => st.mtimeMs < dayAgo, removeImage);
  const usedVideos = new Set([...used.videos, ...held].map(name => name.slice(0, 20))); // a preview goes with its video
  await sweep(VIDEOS_DIR, name => !pagesKnown || usedVideos.has(name.slice(0, 20)), st => st.mtimeMs < dayAgo);
  await sweep(DATA_DIR, name => !name.endsWith('.tmp'), st => st.mtimeMs < Date.now() - 6e5);
  return removed;
}

// ---------- brains (LM Studio models) ----------

// What the app knows about each LLM beyond LM Studio's facts, keyed by LM Studio model id:
//   thinking  its own Thinking level (else Settings → Thinking applies)
//   thinkOff  how "Thinking: Off" works on a Brain LM Studio can't switch, learned by using it: 'quiet' (it
//             doesn't think), 'trick' (it needs an empty thinking block), 'stubborn' (it thinks anyway)
//   stats     its prompt-writing runs: count, time, and how many ran out of room, came back empty or refused
//   check     the last Quick check
//   room      the context length (tokens) it was loaded with last, given back when it is loaded again
//   contextLength  the user's fixed size. Older versions marked a chosen room with roomPicked.
export async function getBrainNotes() {
  const notes = await readJson(BRAINS_FILE, {});
  for (const note of Object.values(notes)) {
    if (note.roomPicked) note.contextLength = note.room;
    delete note.roomPicked;
  }
  return notes;
}

export function setBrainContext(id, contextLength) {
  return updateBrain(id, b => {
    if (contextLength) b.contextLength = contextLength;
    else {
      delete b.contextLength;
      delete b.room; // Automatic starts fresh even after a size that failed to load.
    }
  });
}

function updateBrain(id, mutate) {
  return locked(async () => {
    const all = await getBrainNotes();
    const brain = { ...all[id] };
    mutate(brain);
    all[id] = { ...brain, updatedAt: new Date().toISOString() };
    await writeJson(BRAINS_FILE, all);
    return all[id];
  });
}

export const noteBrain = (id, patch) => updateBrain(id, b => Object.assign(b, patch));

function cleanSystemPrompt(text) {
  if (typeof text !== 'string') throw httpError(400, 'The system prompt must be text.');
  return text.trim();
}

export function setBrainSystemPrompt(id, text) {
  const prompt = cleanSystemPrompt(text);
  return updateBrain(id, b => { if (prompt) b.systemPrompt = prompt; else delete b.systemPrompt; });
}

// Your note on a Brain ("great with faces"), or on a workflow (lib/workflows.js: setAbout): your words, for you alone.
export const NOTE_MAX = 1000;
export function cleanNote(text) {
  if (typeof text !== 'string') throw httpError(400, 'A note must be text.');
  return text.trim().slice(0, NOTE_MAX);
}
export function setBrainNote(id, text) {
  const note = cleanNote(text);
  return updateBrain(id, b => { if (note) b.note = note; else delete b.note; });
}

export function setBrainRating(id, rating) {
  if (!Number.isInteger(rating) || rating < -1 || rating > 3) throw httpError(400, 'A Brain rating must be -1 (poor), 0 (none) or 1–3.');
  return updateBrain(id, b => { b.rating = rating; });
}

// 📌 Your picks: the models you keep this Brain for ("this one writes best for Krea 2 RAW"), as model ids. Your own
// word, apart from what the app works out from your runs: a kept Brain leads the Brain menu for that model.
export function setBrainKept(id, modelId, on) {
  const model = slugify(modelId);
  if (!model) throw httpError(400, 'Which model do you keep this Brain for?');
  return updateBrain(id, b => {
    const kept = new Set(Array.isArray(b.keptFor) ? b.keptFor : []);
    if (on) kept.add(model); else kept.delete(model);
    if (kept.size) b.keptFor = [...kept]; else delete b.keptFor;
  });
}

export function setBrainThinking(id, level) {
  if (level && !THINKING_LEVELS.includes(level)) throw httpError(400, `Unknown thinking level "${level}".`);
  return updateBrain(id, b => { if (level) b.thinking = level; else delete b.thinking; });
}

// outcome: 'ok' | 'refused' | 'room' (ran out of tokens) | 'empty'. seconds is null when the run included loading.
export function recordBrainRun(id, { outcome, seconds }) {
  return updateBrain(id, b => {
    const s = (b.stats = { runs: 0, timed: 0, seconds: 0, refused: 0, room: 0, empty: 0, ...b.stats });
    s.runs += 1;
    if (outcome !== 'ok') s[outcome] += 1;
    if (Number.isFinite(seconds) && (outcome === 'ok' || outcome === 'refused')) {
      s.timed += 1;
      s.seconds = Math.round((s.seconds + seconds) * 10) / 10;
    }
    s.lastUsed = new Date().toISOString();
  });
}

// ---------- your renders: your order ----------
// The cards of 🎞 Your renders in the order you dragged them, as "render id/file name" keys. Renders that aren't in
// it (made since) come first, newest first. Empty: newest first.

export async function getRenderOrder() {
  const data = await readJson(ORDER_FILE, {});
  return { order: Array.isArray(data.order) ? data.order : [] };
}

export function saveRenderOrder(order) {
  const keys = (Array.isArray(order) ? order : []).map(String).filter(k => k.length <= 300 && /^[\w-]+\/[^/\\]+$/.test(k));
  return locked(() => writeJson(ORDER_FILE, { order: [...new Set(keys)].slice(0, 100000) }));
}

// ---------- your own looks (step ②) ----------
// { id, name, emoji, still, move }: what the camera and light do (still) and the camera move on video (move), in the
// user's words. Whole list in, whole list out, like batches; a deleted look's words don't linger in the .bak.

export const LOOKS_MAX = 40;
const LOOK_ID = /^u-[a-z0-9]{1,24}$/;
const lookId = () => `u-${Date.now().toString(36)}${Math.floor(Math.random() * 36).toString(36)}`;
const oneLine = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
function normalizeLook(l) {
  if (!l || typeof l !== 'object') return null;
  const still = oneLine(l.still, 500);
  if (!still) return null;
  return {
    id: LOOK_ID.test(l.id || '') ? l.id : lookId(),
    name: oneLine(l.name, 40) || 'My look',
    emoji: [...oneLine(l.emoji, 32)].slice(0, 8).join(''),
    still,
    move: oneLine(l.move, 200),
  };
}

export async function listLooks() {
  const data = await readJson(LOOKS_FILE, {});
  return (Array.isArray(data.looks) ? data.looks : []).map(normalizeLook).filter(Boolean);
}

export function saveLooks(list) {
  const looks = (Array.isArray(list) ? list : []).slice(0, LOOKS_MAX).map(normalizeLook).filter(Boolean);
  return locked(async () => {
    await writeJson(LOOKS_FILE, { looks }, { forget: true });
    return looks;
  });
}

// ---------- renders in ComfyUI (survive a restart of Prompt Maker) ----------
// { [promptId]: { historyId, index, versionIndex, clientId, … } }: one per render sent to ComfyUI, gone once it's kept,
// failed or cancelled. Ids and settings only, none of your words: the prompt stays in its History entry (text is
// there only for a model that renders with its own fixed prompt). One that's gone isn't kept in the .bak either.

export async function listRendering() {
  const data = await readJson(RENDERING_FILE, {});
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}
export function noteRendering(promptId, record) {
  return locked(async () => {
    const all = await listRendering();
    all[promptId] = record;
    await writeJson(RENDERING_FILE, all);
  });
}
export function doneRendering(promptId) {
  return locked(async () => {
    const all = await listRendering();
    if (!(promptId in all)) return;
    delete all[promptId];
    await writeJson(RENDERING_FILE, all, { forget: true });
  });
}

// ---------- your own sizes (step ④) ----------
// { [modelId]: ["1000×700", …] }: the sizes you typed, the last 12 per model, oldest first. Whole map in, whole map out.

export const SIZES_MAX = 12;
const SIZE_RE = /^(\d{2,4})×(\d{2,4})$/;
const MODEL_KEY = /^[A-Za-z0-9._:-]{1,80}$/;
function normalizeSizes(map) {
  const out = {};
  if (!map || typeof map !== 'object' || Array.isArray(map)) return out;
  for (const [id, list] of Object.entries(map).slice(0, 200)) {
    if (!MODEL_KEY.test(id) || !Array.isArray(list)) continue;
    const sizes = [...new Set(list.map(s => String(s || '').trim().replace(/\s*[xX*]\s*/, '×')))].filter(s => {
      const m = SIZE_RE.exec(s);
      return m && [m[1], m[2]].every(n => Number(n) >= 64 && Number(n) <= 8192);
    }).slice(-SIZES_MAX);
    if (sizes.length) out[id] = sizes;
  }
  return out;
}

export async function listSizes() {
  return normalizeSizes((await readJson(SIZES_FILE, {})).sizes);
}

export function saveSizes(map) {
  const sizes = normalizeSizes(map);
  return locked(async () => {
    await writeJson(SIZES_FILE, { sizes });
    return sizes;
  });
}

// ---------- step ④ as you left it, per model ----------
// { [modelId]: { aspectRatio, resolution, duration, length, temperature } }: in the data folder, not the browser, so the
// app window and a browser tab, and every restart, open on the shape and size you picked last.

const DIAL_TEXT = /^[\w .:×x~-]{1,24}$/;
function normalizeDials(map) {
  const out = {};
  if (!map || typeof map !== 'object' || Array.isArray(map)) return out;
  for (const [id, d] of Object.entries(map).slice(0, 200)) {
    if (!MODEL_KEY.test(id) || !d || typeof d !== 'object') continue;
    const v = {};
    for (const k of ['aspectRatio', 'resolution', 'duration']) if (typeof d[k] === 'string' && DIAL_TEXT.test(d[k])) v[k] = d[k];
    if (LENGTHS.includes(d.length)) v.length = d.length;
    if (Number.isFinite(Number(d.temperature)) && d.temperature !== null && d.temperature !== '') v.temperature = Math.min(2, Math.max(0, Number(d.temperature)));
    if (Object.keys(v).length) out[id] = v;
  }
  return out;
}
export async function listDials() {
  return normalizeDials((await readJson(DIALS_FILE, {})).dials);
}
export function saveDials(map) {
  const dials = normalizeDials(map);
  return locked(async () => {
    await writeJson(DIALS_FILE, { dials });
    return dials;
  });
}

// ---------- assistant conversation ----------

// The conversation, and the assistant's plan for the task in hand (its to-do list), if any.
export async function getAssistantChat() {
  const data = await readJson(ASSISTANT_FILE, {});
  return { messages: Array.isArray(data.messages) ? data.messages : [], plan: data.plan && typeof data.plan === 'object' ? data.plan : null };
}

export function saveAssistantChat(messages, plan = null) {
  // Images the assistant looked at aren't kept: only their names (they're copies of renders, and those can be deleted).
  const textOnly = m => (Array.isArray(m?.content) ? { ...m, content: m.content.filter(p => p?.type === 'text').map(p => p.text).join('\n') } : m);
  return locked(() => writeJson(ASSISTANT_FILE, { messages: (Array.isArray(messages) ? messages : []).slice(-100).map(textOnly), plan }));
}

// ---------- jobs (the assistant's long tasks) ----------
// The page runs a job and saves it here after every step, so its log survives reloads. Newest first, at most 30.

const JOBS_MAX = 30;
export async function listJobs() {
  const data = await readJson(JOBS_FILE, {});
  return Array.isArray(data.jobs) ? data.jobs : [];
}

export function saveJob(job) {
  if (!job || typeof job !== 'object' || !/^[\w-]{1,64}$/.test(job.id || '')) throw httpError(400, 'A job needs an id.');
  if (JSON.stringify(job).length > 2e6) throw httpError(413, 'That job is too big to save.');
  return locked(async () => {
    const jobs = await listJobs();
    const i = jobs.findIndex(j => j.id === job.id);
    if (i >= 0) jobs[i] = job; else jobs.unshift(job);
    await writeJson(JOBS_FILE, { jobs: jobs.slice(0, JOBS_MAX) });
    return job;
  });
}

export function deleteJob(id) {
  return locked(async () => {
    const jobs = await listJobs();
    await writeJson(JOBS_FILE, { jobs: jobs.filter(j => j.id !== id) }, { forget: true });
  });
}

export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
