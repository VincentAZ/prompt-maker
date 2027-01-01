// Finish a picture: repairs of spots, one after another, and an enlarged version at the end. The original is never
// changed: a repair is a small piece with its place, and the finished picture is put together when you keep it.
//
// Everything lies flat in finish/: <id>.json is the work on one picture, <id>-….png its masks and pieces.
//   { id, revision, createdAt, changedAt,
//     source: { entryId, renderId, file, width, height },   the picture in the Library it is about
//     base,                                                  a plain copy of it, when its own file isn't a plain PNG
//     steps: [{ id, kind, chosen: the try that counts,
//       asked: { words, change, workflowId, workflowName, spot },   what was asked for last
//       spots: [{ strokes, box, size, grow, soft, mask, edited }],  where it was painted; painted anew later: one more
//       tries: [{ id, file, mask, seed, ...asked }],                each with what it was asked with; mask: when more than
//                                                              the paint changed (what stuck out of it)
//       instead: [steps] }],                                 what had been undone when it began: gone once it has a try
//     at,                                                    how many steps count (Undo takes one back, Redo puts it back)
//     draft: { stamp, kind, change, words, strokes, step },  what is painted and typed, but not asked for yet
//     large: { file, width, height, of, off },               enlarged; of: which repairs were in it; off: not used
//     kept: [{ renderId, at, state, large }] }               which repairs each finished picture has
// A try is made here on the server, so a page that is closed or reloaded loses nothing.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from './store.js';
import * as comfy from './comfy.js';
import { memoryError } from './gpu.js';
import { decode, encode, pngInfo } from './png.js';
import { EDIT_SIZES, editGraph, editPlan, enlargeGraph, enlargeNeeds, modelFile, repairGraph, repairPlan } from './finish-graph.js';
import { covered, cut, distances, grown, painted, pieceFor, putIn, reach, seeThrough, solid, strayed } from '../public/finish-pixels.js';

const { httpError, FINISH_DIR: DIR } = store;
export const KINDS = ['fix', 'remove', 'replace'];
export const CHANGES = ['little', 'more'];
export const FILE = /^[a-f0-9]{12}-(?:base|[a-f0-9]{8})\.png$/;
const ID = /^[a-f0-9]{12}$/, MOST_STEPS = 60, MOST_TRIES = 12, MOST_WORDS = 1000, MOST_PIXELS = 40e6, MOST_AT_ONCE = 3;
const DAY = 864e5, hex = n => crypto.randomBytes(n).toString('hex'), at = name => path.join(DIR, name);
// How far from the old picture a model that makes pictures from words may go: ComfyUI's "denoise". Further than this it
// draws another hand or face over the old one. (Replace starts from nothing but what is around it. Remove isn't for
// these: they always put something there.)
const STRENGTH = { fix: { little: 0.35, more: 0.55 }, replace: 1 };

// ---------- the work on a picture, as a file ----------

async function read(id) {
  const p = ID.test(String(id || '')) ? await store.readJson(at(`${id}.json`), null) : null;
  if (!p || p.id !== id || !Array.isArray(p.steps)) throw httpError(404, 'This work on a picture is no longer here.');
  return p;
}
// A try that came in isn't a change by another window, so it leaves the revision alone (the file is read afresh for every change).
async function write(p, { mine = true, touch = true } = {}) {
  if (mine) p.revision = hex(8);
  if (touch) p.changedAt = new Date().toISOString();
  await store.writeJson(at(`${p.id}.json`), p, { forget: true });
  return p;
}
const all = async () => {
  const out = [];
  for (const name of await fs.readdir(DIR).catch(() => [])) if (/^[a-f0-9]{12}\.json$/.test(name)) await read(name.slice(0, 12)).then(p => out.push(p), err => { if (err.status !== 404) console.warn(`Couldn't read the work on a picture (${name}): ${err.message}`); });
  return out;
};
// since: how often everything had been deleted when this began. What was made before that isn't kept.
async function keepFile(name, bytes, since) {
  const tmp = at(`${name}.tmp`);
  await fs.mkdir(DIR, { recursive: true });
  try {
    await fs.writeFile(tmp, bytes);
    if (store.timesErased() !== since) throw httpError(410, 'Everything was deleted meanwhile, so this wasn’t kept.');
    await fs.rename(tmp, at(name));
  } catch (err) { await store.removeFile(tmp).catch(() => {}); throw err; } // (a full disk leaves no half picture)
  return name;
}
const filesOf = p => new Set([p.base, p.large?.file, ...p.steps.flatMap(s => [s, ...(s.instead || [])]).flatMap(s => [...s.spots.map(x => x.mask), ...s.tries.flatMap(t => [t.file, t.mask])])].filter(Boolean));
async function removeUnused(p, before) {
  const now = filesOf(p);
  for (const name of before) if (!now.has(name)) await store.removeFile(at(name)).catch(err => console.warn(`Couldn't remove ${name}: ${err.message}`));
}
async function removeWork(id) {
  jobs.get(id)?.abort.abort();
  jobs.delete(id);
  for (const name of await fs.readdir(DIR).catch(() => [])) if (name.startsWith(id)) await store.removeFile(at(name));
}

const sourceIn = (entries, renderId) => {
  for (const e of entries) for (const [index, v] of (e.variations || []).entries()) for (const r of v.renders || []) if (r.id === renderId) return { entry: e, take: v, index, render: r };
  return null;
};
export async function filePath(name) {
  if (!FILE.test(String(name || ''))) return null;
  return fs.access(at(name)).then(() => at(name), () => null);
}
// Which repairs the picture has: the enlarged one goes with exactly these.
const state = p => p.steps.slice(0, p.at).map(s => s.chosen).join('.') || 'as it was';
const larger = p => (p.large && !p.large.off && p.large.of === state(p) ? p.large : null);
// What a try was asked with; before its first one, what was asked for.
const how = s => s.tries.find(t => t.id === s.chosen) || s.asked;
// A repair nothing came of (stopped, closed after it failed, or cut off by a restart): what had been undone before it is
// back, and its paint and words are a draft again, unless something else was painted since. true: p was changed.
function takeBack(p) {
  if (jobs.has(p.id)) return false;
  const i = p.steps.findIndex(s => !s.tries.length), s = p.steps[i], again = (x, step) => { const spot = x.spots.at(-1); p.draft ||= { stamp: hex(4), kind: x.kind, change: x.asked.change, words: x.asked.words, strokes: spot.strokes, step }; };
  if (s) { p.steps.splice(i, p.steps.length, ...(s.instead || [])); p.at = Math.min(p.at, i); again(s, null); }
  let changed = Boolean(s);
  for (const x of p.steps) while (x.spots.length > 1 && !x.tries.some(t => t.spot === x.spots.length - 1)) { if (x.spots.at(-1).edited) again(x, x.id); x.spots.pop(); changed = true; }
  return changed;
}
const view = p => {
  const job = jobs.get(p.id);
  return { ...p, state: state(p), inLibrary: p.kept.findLast(k => k.state === state(p) && k.large === (larger(p)?.file || null))?.renderId || null, url: p.base ? `/finish/${p.base}` : `/renders/${encodeURIComponent(p.source.file)}`,
    job: job ? { kind: job.kind, step: job.step, state: job.state, title: job.title, nth: job.nth, of: job.of, share: job.share, error: job.error, missing: job.missing, preview: job.preview, since: job.since } : null };
};

// Opens the work on a picture, or begins it. A finished picture opens the work it came from.
export const open = ({ renderId, file }) => store.locked(async () => {
  const list = await store.listHistory(), from = sourceIn(list, String(renderId || ''));
  if (!from) throw httpError(404, 'That picture is no longer in the Library.');
  const works = await all(), made = works.find(p => p.id === from.render.finished?.id && sourceIn(list, p.source.renderId)), as = made?.kept.find(k => k.renderId === renderId);
  // A finished picture opens the work it came from while that still is this very picture. Once the work has gone on, or is
  // full, or its original was deleted, the finished one is a picture to begin with like any other.
  const own = works.find(p => p.source.renderId === renderId && (!file || p.source.file === file)), same = as && as.state === state(made) && as.large === (larger(made)?.file || null) && made.at < MOST_STEPS;
  const mine = own && (begun(own) || !same) ? own : same ? made : null;
  if (mine) return shown(await looked(mine));
  const one = from.render.files.find(f => f.kind === 'image' && (!file || f.file === file)), full = one && path.join(store.RENDERS_DIR, path.basename(one.file));
  const bytes = full && await fs.readFile(full).catch(() => null);
  if (!bytes) throw httpError(404, 'The file of that picture is no longer here.');
  const info = pngInfo(bytes), now = new Date().toISOString();
  await fs.mkdir(DIR, { recursive: true });
  return view(await write({ id: hex(6), createdAt: now, source: { entryId: from.entry.id, renderId, file: one.file, width: info?.width || 0, height: info?.height || 0 }, base: null, plain: Boolean(info?.plain), steps: [], at: 0, draft: null, large: null, kept: [] }));
});
// (A finished picture that was deleted since isn't in the Library anymore.)
const shown = async p => { const v = view(p); return v.inLibrary && !sourceIn(await store.listHistory(), v.inLibrary) ? { ...v, inLibrary: null } : v; };
const looked = async p => { const before = filesOf(p); if (takeBack(p)) { await write(p, { mine: false, touch: false }); await removeUnused(p, before); } return p; };
export const get = id => store.locked(async () => shown(await looked(await read(id))));
// What was begun and not finished, the last touched first.
export const list = () => store.locked(async () => {
  const entries = await store.listHistory();
  return (await all()).filter(p => begun(p) && !(p.kept.length && p.kept.at(-1).at >= p.changedAt) && sourceIn(entries, p.source.renderId)).sort((a, b) => b.changedAt.localeCompare(a.changedAt))
    .map(p => ({ id: p.id, renderId: p.source.renderId, url: view(p).url, steps: p.steps.slice(0, p.at).length, changedAt: p.changedAt }));
});
const begun = p => p.steps.length > 0 || Boolean(p.draft || p.large || p.kept.length);

// A picture that isn't a plain PNG (a JPEG, a WebP): the page reads it and sends it as one, dot for dot.
export async function setBase(id, bytes) {
  const since = store.timesErased(), info = pngInfo(bytes);
  if (!info?.plain || info.width * info.height > MOST_PIXELS * 3) throw httpError(400, 'This picture could not be read.');
  await decode(bytes).catch(() => { throw httpError(400, 'This picture could not be read.'); });
  return store.locked(async () => {
    const p = await read(id);
    if (p.plain || p.base) return view(p);
    p.base = await keepFile(`${id}-base.png`, bytes, since);
    Object.assign(p.source, { width: info.width, height: info.height });
    return view(await write(p));
  });
}

const words = s => String(s ?? '').replace(/\r\n?/g, '\n').trim().slice(0, MOST_WORDS);
// What was painted: lines of points (x, y, x, y, …) in the picture's own dots, each as wide as its brush.
function cleanStrokes(list) {
  const strokes = Array.isArray(list) ? list.slice(0, 2000) : [];
  const ok = strokes.every(s => Number.isFinite(s?.size) && s.size > 0 && s.size < 1e5 && Array.isArray(s.points) && s.points.length <= 40_000 && s.points.every(n => Number.isFinite(n) && Math.abs(n) < 1e6));
  if (!ok || JSON.stringify(strokes).length > 4e6) throw httpError(400, 'What you painted could not be saved.');
  return strokes.map(s => ({ size: s.size, erase: s.erase === true, points: s.points }));
}
const cleanDraft = d => (d === null ? null : { stamp: hex(4), step: /^[a-f0-9]{8}$/.test(d?.step || '') ? d.step : null, kind: KINDS.includes(d?.kind) ? d.kind : 'fix', change: CHANGES.includes(d?.change) ? d.change : 'more', words: words(d?.words), strokes: cleanStrokes(d?.strokes), ...(KINDS.some(k => words(d?.said?.[k])) ? { said: Object.fromEntries(KINDS.map(k => [k, words(d.said[k])])) } : {}) }); // said: what was typed for each of the three
// revision: what the page had. Another window's work is never written over.
const change = (id, revision, fn) => store.locked(async () => {
  const p = await read(id);
  if (revision !== p.revision) throw Object.assign(httpError(409, 'This picture was changed in another window.'), { work: view(p) });
  const before = filesOf(p);
  await fn(p);
  await write(p);
  await removeUnused(p, before);
  return shown(p);
});
export const update = (id, { revision, ...to }) => change(id, revision, p => {
  if (Number.isInteger(to.at) && to.at >= 0 && to.at <= p.steps.length) p.at = to.at;
  if (to.choose) {
    const s = p.steps.find(x => x.id === to.choose.step);
    if (!s?.tries.some(t => t.id === to.choose.try)) throw httpError(404, 'That try is no longer here.');
    s.chosen = to.choose.try;
  }
  if (typeof to.large === 'boolean' && p.large) p.large.off = !to.large;
});
// What is painted and typed isn't an edit: it is kept for the next time you open the picture, whatever else goes on.
// was: the stamp of the draft this window knows. Paint from another window is never written over, unless asked (over).
export const noteDraft = (id, { draft, was, over }) => store.locked(async () => {
  const p = await read(id);
  if (p.draft && p.draft.stamp !== was && !over) throw httpError(409, 'Another window has paint on this picture.');
  p.draft = cleanDraft(draft ?? null);
  await write(p, { mine: false });
  return { stamp: p.draft?.stamp || null };
});
export const forget = id => store.locked(async () => { await read(id); await removeWork(id); return { ok: true }; });

// ---------- the picture as it is now ----------

const pixels = async name => decode(await fs.readFile(name));
const maskOf = picture => { const data = new Uint8ClampedArray(picture.width * picture.height); for (let i = 0; i < data.length; i++) data[i] = picture.data[i * 4]; return { width: picture.width, height: picture.height, data }; };
const pictureOf = mask => { const data = new Uint8ClampedArray(mask.data.length * 4); for (let i = 0; i < mask.data.length; i++) { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = mask.data[i]; data[i * 4 + 3] = 255; } return { width: mask.width, height: mask.height, data }; };
// The picture with its first `count` repairs in it.
async function compose(p, count) {
  if (!p.base && !p.plain) throw httpError(409, 'Open this picture in Finish first.');
  const picture = await pixels(p.base ? at(p.base) : path.join(store.RENDERS_DIR, path.basename(p.source.file))).catch(err => { throw err.code === 'ENOENT' ? httpError(404, 'The picture you are finishing was deleted. Bring it back from Recently deleted.') : err; });
  for (const s of p.steps.slice(0, count)) {
    const it = s.tries.find(t => t.id === s.chosen), spot = s.spots[it?.spot];
    if (it) putIn(picture, await pixels(at(it.file)), maskOf(await pixels(at(it.mask || spot.mask))), spot.box, spot);
  }
  return picture;
}

// ---------- making a try ----------
// jobs: work id → { kind, step, state: 'making' | 'failed', title, nth, of, share, error, missing, preview, since, abort,
//   left: the ComfyUI job it is waiting to hear about, after a restart }
const jobs = new Map(), running = new Set();
export const busy = () => [...jobs.values()].some(j => j.state === 'making');
// (Delete everything: it waits until what was being sent to ComfyUI has been taken back.)
export async function stopAll() {
  for (const job of jobs.values()) job.abort.abort();
  jobs.clear();
  let late;
  await Promise.race([Promise.allSettled(running), new Promise(r => { late = setTimeout(r, 8000); })]);
  clearTimeout(late);
}
export async function stop(id) {
  const job = jobs.get(id);
  job?.abort.abort();
  jobs.delete(id);
  if (job?.left) await letGo(job.left, { cancel: true });
  return get(id);
}
// What the server gives: settings(), workflows() (every one, whole), graph(workflow, { words, seed, render }) (as it would
// be sent for that picture), lead(render, workflow) (words its LoRAs need), info(afresh) (what ComfyUI has), gpu(settings,
// { signal, onStatus }), forget(settings, promptId, uploads), cant() (ids of workflows that can't render now), lacks(workflow,
// afresh) (what it needs and ComfyUI doesn't have: { missing, nodes }, or null when ComfyUI doesn't answer), near(settings)
// (is ComfyUI on this computer? Only then can files be put in its folders).
let host = null;
export const setUp = given => { host = given; };

function begin(id, kind, step) {
  if (jobs.get(id)?.state === 'making') throw httpError(409, 'One moment: the last one is still being made.');
  const job = { kind, step, state: 'making', title: 'Getting ready…', nth: 1, of: 1, share: null, error: null, missing: null, preview: null, since: Date.now(), abort: new AbortController() };
  jobs.set(id, job);
  return job;
}
function failed(id, job, err) {
  if (jobs.get(id) !== job) return;
  if (err.name === 'AbortError' || job.abort.signal.aborted) { jobs.delete(id); return; }
  const error = err.missingModels?.length && job.kind === 'repair' ? 'The workflow that draws it needs files that aren’t in ComfyUI yet. Get them on Models & workflows, or pick another workflow under More options.' : memoryError(err).message;
  Object.assign(job, { state: 'failed', error, missing: err.missingModels || null, preview: null });
}

// Which of your workflows can repair this picture, the best first: one that edits pictures, then the picture's own, then
// one with the same model file. edits: it changes a picture it is given, and can take things out.
export async function helpers(id) {
  const p = await read(id), from = sourceIn(await store.everyEntry(), p.source.renderId), own = from?.render.workflowId, flows = await host.workflows();
  const file = modelFile(flows.find(w => w.id === own)?.prompt);
  const same = w => w.id === own || Boolean(file && modelFile(w.prompt) === file), cant = new Set(await host.cant().catch(() => [])); // cant: lacks a file or a node right now
  const can = (await Promise.all(flows.filter(able).map(async w => (await takes(w)) && w))).filter(Boolean), editors = can.filter(w => editPlan(w.prompt).ok).sort((a, b) => editPlan(a.prompt).edits - editPlan(b.prompt).edits);
  // What cant() knows may be old, so the best one that edits pictures is looked at now, and the next ones when it can't.
  // get: what the best one still needs, when none of them can.
  let get = null;
  for (const w of editors) {
    const lacks = await host.lacks(w, w === editors[0]).catch(() => null);
    if (!lacks) break; // (ComfyUI doesn't answer)
    if (!lacks.nodes.length && !lacks.missing.length) { cant.delete(w.id); get = null; break; }
    cant.add(w.id);
    if (w === editors[0]) get = { name: w.name.split(':')[0].trim(), old: lacks.nodes.length > 0, files: host.near(await host.settings()) && lacks.missing.every(f => f.download && EDIT_SIZES[f.file]) ? lacks.missing.map(f => ({ name: f.name, file: f.file, folder: f.folder, url: f.url, size: EDIT_SIZES[f.file] })) : [] };
  }
  const list = can.map(w => { const plan = editPlan(w.prompt); return { id: w.id, name: w.name, own: w.id === own, edits: plan.ok, cant: cant.has(w.id), rank: (cant.has(w.id) ? 10 : 0) + (plan.ok ? plan.edits : w.id === own ? 5 : same(w) ? 6 : 7) }; });
  const sizes = largerSizes(p.source), needs = sizes.length ? await enlarger().catch(() => null) : null;
  return { get, sizes, needs: needs && { old: needs.old, missing: needs.missing, away: !host.near(await host.settings()) }, list: list.sort((a, b) => a.rank - b.rank).map(({ rank, ...w }) => w) }; // eslint-disable-line no-unused-vars
}
const able = w => editPlan(w.prompt).ok || repairPlan(w.prompt).ok;
// One that edits pictures gets a piece as its only picture. Does it take that, or does it ask for a second one?
async function takes(flow) {
  if (!editPlan(flow.prompt).ok) return true;
  const size = { width: 1024, height: 1024 };
  try { return Boolean(editGraph(await host.graph(flow, { words: 'a test', seed: 1, image: 'piece.png', trial: true }), { piece: 'piece.png', size, box: size, seed: 1 })); } catch { return false; }
}

const dotted = s => (/[.!?]$/.test(s) ? s : `${s}.`);
// What a model that makes pictures from words is asked for: what is to be seen in the piece.
export function wordsFor({ words: said, change: much, text = '', lead = '' }) {
  const what = said ? `${said}${/[.!?]$/.test(said) ? ' In' : ', in'} the same style and light as what is around it.` : (much === 'little' ? text : 'A close-up detail of a photograph or picture: natural, correct and finely detailed, in the same style and light as what is around it.');
  return [lead, what].filter(Boolean).join(', ');
}
// What a model that edits pictures is told to do. where: see placeOf; colour: what the spot is covered with.
export function orderFor({ kind, words: said, where = 'in the middle', colour = 'pink' }) {
  const rest = `Keep ${kind === 'fix' ? 'the background and everything else in the picture' : `everything outside the ${colour} ${kind === 'remove' ? 'shape' : 'area'}`} exactly the same.`;
  if (kind === 'remove') return `Erase the solid ${colour} shape from this picture. Nothing stands there: show only the empty background that continues behind it, with the same textures, lines and light as directly beside it.${said ? ` Behind it is this: ${dotted(said)}` : ''} Do not add any object, person or dark shape. ${rest}`;
  if (kind === 'replace') return `Replace the solid ${colour} area with this: ${dotted(said)} It is complete and fits inside the ${colour} area, with the right scale, light and shadow for this picture. Around it, continue the surroundings. No ${colour} remains. ${rest}`;
  const it = said ? ` It should be this: ${dotted(said)}` : '';
  return `The part ${where} of this picture came out wrong. Redraw it correctly in its place.${it} It is sharp, natural and well formed, with the right anatomy, in the same pose, position, size, colours, light and style. ${rest}`;
}
// Where a spot is in the piece around it, in words.
export function placeOf(spot, box) {
  const third = (a, size, all) => { const m = (a + size / 2) / all; return m < 0.36 ? 0 : m > 0.64 ? 2 : 1; }, x = third(spot.x, spot.width, box.width), y = third(spot.y, spot.height, box.height);
  return x === 1 && y === 1 ? 'in the middle' : y === 1 ? `on the ${x ? 'right' : 'left'}` : x === 1 ? `at the ${y ? 'bottom' : 'top'}` : `at the ${y ? 'bottom' : 'top'} ${x ? 'right' : 'left'}`;
}
// What is covered for Remove: a little more than the paint, or the model makes something new out of an edge that is left.
const coverFor = (kind, mask) => { const p = painted(mask); return kind === 'remove' ? grown(mask, Math.max(3, Math.round(Math.max(p.width, p.height) * 0.05))) : mask; };

// Where you painted, as a spot: what the model gets to see around it, and how large it draws it.
// wider: the spot of this try (its mask, as far as it went) is covered as well, and this much around it.
async function spotFrom(work, flow, { mask: url, strokes, edited, wider }, since, tried = null) {
  const nothing = () => httpError(400, 'Paint over what should change first.');
  const [, data] = /^data:image\/png;base64,(.+)$/s.exec(String(url || '')) || [], file = data && Buffer.from(data, 'base64'), info = file && pngInfo(file);
  if (!info?.plain || info.width !== work.source.width || info.height !== work.source.height) throw nothing();
  const mask = maskOf(await decode(file)), by = Math.max(0, Math.min(400, Math.round(Number(wider) || 0)));
  if (by && tried?.mask) {
    const { box } = tried, far = distances(maskOf(await pixels(at(tried.mask))), false);
    for (let y = 0, i = 0; y < box.height; y++) for (let x = 0; x < box.width; x++, i++) if (far[i] <= by / 2) mask.data[(box.y + y) * mask.width + box.x + x] = 255;
  }
  const spot = painted(mask);
  if (!spot) throw nothing();
  const { box, size } = pieceFor(spot, work.source, { snap: Math.max(16, Number(flow.options?.snap) || 16), square: editPlan(flow.prompt).ok });
  // One cell of what the model draws in is about 16 dots of its picture: the mask is made that much wider for it.
  const cell = 16 * Math.max(box.width / size.width, box.height / size.height);
  return { strokes: cleanStrokes(strokes), box, size, grow: Math.max(4, Math.round(cell * 1.5)), soft: Math.round(Math.max(3, Math.min(30, Math.min(spot.width, spot.height) * 0.1))),
    mask: await keepFile(`${work.id}-${hex(4)}.png`, await encode(pictureOf(cut(mask, box))), since), ...(edited === true ? { edited } : {}) };
}

// Paints over a spot anew. Either a new step (kind, words, change, mask: a picture that is white where you painted), or one
// more try of a step (step: its id): over the spot of the try that counts, or over another one (mask), and as that try was
// asked for, but for what is given here. retry: as the last one that was asked for. count: this many, to pick from.
// draft: the stamp of the draft this was painted from.
export async function attempt(id, body) {
  const since = store.timesErased(), job = begin(id, 'repair', null);
  let p;
  try {
    const flows = await host.workflows();
    p = await change(id, body.revision, async work => {
      let s = body.step ? work.steps.find(x => x.id === body.step) : null;
      if (body.step && !s) throw httpError(404, 'That repair is no longer here.');
      if (s && s.tries.length >= MOST_TRIES) throw httpError(400, `That is ${MOST_TRIES} tries for one spot. Paint it again to go on.`);
      const base = !s ? null : body.retry ? s.asked : how(s), said = body.words === undefined && base ? base.words : words(body.words), kind = s?.kind || body.kind;
      const flow = flows.find(w => w.id === (body.workflowId || base?.workflowId));
      if (!flow || !able(flow)) throw httpError(400, flow ? `“${flow.name}” can’t repair a spot. ${repairPlan(flow.prompt).why} Pick another one under More options.` : 'Pick which of your workflows repairs it, under More options.');
      if (!(await takes(flow))) throw httpError(400, `“${flow.name}” needs more than one picture, so it can’t repair a spot. Pick another one under More options.`);
      if (!KINDS.includes(kind)) throw httpError(400, 'Pick Fix, Remove or Replace.');
      if (kind === 'remove' && !editPlan(flow.prompt).ok) throw httpError(400, `“${flow.name}” can’t take things out: it would put something else there. That needs a model that edits pictures, such as Qwen Image Edit.`);
      if (kind === 'replace' && !said) throw httpError(400, 'Say what should be there instead.');
      const asked = { words: said, change: CHANGES.includes(body.change) ? body.change : base?.change || 'more', workflowId: flow.id, workflowName: flow.name, spot: base?.spot ?? 0 };
      if (!s) {
        if (work.at >= MOST_STEPS) throw httpError(400, `A picture can have ${MOST_STEPS} repairs. Save it to your Library, then open the new one here to go on.`);
        s = { id: hex(4), kind, asked, spots: [await spotFrom(work, flow, body, since)], tries: [], chosen: null };
        // What was undone stays until this one has worked (see takeBack); then it goes, as in any editor.
        const failed = work.steps[work.at], undone = failed && !failed.tries.length ? failed.instead || [] : work.steps.slice(work.at);
        if (undone.length) s.instead = undone;
        work.steps.length = work.at;
        work.steps.push(s);
      } else {
        if (work.steps.indexOf(s) !== work.at - 1 && work.steps.indexOf(s) !== work.at) throw httpError(409, 'Undo the repairs after it first.');
        if (body.mask) { const was = s.tries.find(t => t.id === s.chosen); asked.spot = s.spots.push(await spotFrom(work, flow, body, since, was && { mask: was.mask || s.spots[was.spot].mask, box: s.spots[was.spot].box })) - 1; }
        s.asked = asked;
      }
      if (!body.retry && (!body.step || body.edited) && (!work.draft || work.draft.stamp === body.draft)) work.draft = null; // (paint of another window stays)
      job.step = s.id;
      job.of = Math.max(1, Math.min(MOST_AT_ONCE, MOST_TRIES - s.tries.length, Number(body.count) || 1));
    });
  } catch (err) { if (jobs.get(id) === job) jobs.delete(id); throw err; }
  track(makeTries(id, job, since).catch(err => failed(id, job, err)));
  return view(p);
}
const track = work => { running.add(work); work.finally(() => running.delete(work)).catch(() => {}); return work; };

// from: where to go on after a restart: the number of the try, and how often it may still be drawn.
const GOES = 3;
async function makeTries(id, job, since, from = { nth: 1, go: GOES }) {
  const p = await read(id), s = p.steps.find(x => x.id === job.step), settings = await host.settings();
  const { asked } = s, made = sourceIn(await store.everyEntry(), p.source.renderId), flow = (await host.workflows()).find(w => w.id === asked.workflowId), spot = s.spots[asked.spot];
  const picture = await compose(p, p.steps.indexOf(s)), mask = maskOf(await pixels(at(spot.mask))), piece = solid(cut(picture, spot.box)), size = { width: spot.box.width, height: spot.box.height };
  const edits = editPlan(flow.prompt).ok, cover = edits && s.kind !== 'fix' ? covered(piece, coverFor(s.kind, mask)) : null;
  const text = edits ? orderFor({ kind: s.kind, words: asked.words, where: placeOf(painted(mask), size), colour: cover?.name })
    : wordsFor({ words: asked.words, change: asked.change, text: made?.render.text || '', lead: await host.lead(made?.render, flow) });
  const strength = STRENGTH[s.kind], denoise = typeof strength === 'number' ? strength : strength?.[asked.change];
  const sent = edits ? [await encode(cover?.picture || piece)] : [await encode(piece), await encode(pictureOf(grown(mask, spot.grow)))];
  for (job.nth = from.nth; job.nth <= job.of; job.nth++) for (let go = !edits ? 1 : job.nth === from.nth ? from.go : GOES; go > 0; go--) { // (a miss is drawn again, by itself)
    job.abort.signal.throwIfAborted();
    Object.assign(job, { title: 'Getting ready…', share: null, preview: null, redo: edits && go < GOES });
    const tid = hex(4), seed = crypto.randomInt(2 ** 47), names = [`prompt-maker_finish-${id}-${tid}.png`, `prompt-maker_finish-${id}-${tid}m.png`].slice(0, sent.length);
    const whole = await host.graph(flow, { words: text, seed, render: made?.render, image: edits ? names[0] : null });
    const graph = edits ? editGraph(whole, { piece: names[0], size: spot.size, box: size, seed }) : repairGraph(whole, { piece: names[0], mask: names[1], size: spot.size, box: size, denoise, seed });
    if (await run(id, job, settings, graph, names.map((name, i) => [name, sent[i]]), { step: s.id, try: tid, seed, since, again: go > 1, nth: job.nth, of: job.of, go }) !== false) break;
  }
  if (jobs.get(id) === job) jobs.delete(id);
}

// Sends a graph to ComfyUI, follows it and keeps what comes back. mark says what it is for, also after a restart.
async function run(id, job, settings, graph, uploads, mark) {
  const base = settings.comfyUrl, { signal } = job.abort, clientId = comfy.newClientId(), inputs = uploads.map(([name]) => name);
  let promptId = null, release = null;
  try {
    release = await host.gpu(settings, { signal, onStatus: title => { job.title = title; } });
    for (const [name, bytes] of uploads) await comfy.uploadImage(base, bytes, name, 'image/png');
    signal.throwIfAborted();
    promptId = await comfy.queuePrompt(base, graph, clientId);
    if (signal.aborted) { await comfy.cancel(base, promptId); signal.throwIfAborted(); }
    await store.noteRendering(promptId, { finish: { id, kind: job.kind, ...mark }, inputs, clientId, comfyUrl: base });
    return await follow(id, job, settings, { promptId, clientId, graph, mark });
  } finally {
    release?.();
    if (promptId) await store.doneRendering(promptId).catch(() => {});
    await host.forget(settings, promptId, inputs).catch(err => console.warn(`ComfyUI may still have a piece of a repair: ${err.message}`));
  }
}
async function follow(id, job, settings, { promptId, clientId, graph, mark }) {
  const base = settings.comfyUrl, { signal } = job.abort, cancel = () => comfy.cancel(base, promptId);
  signal.addEventListener('abort', cancel, { once: true });
  let seen = 0;
  try {
    if (signal.aborted) { await cancel(); signal.throwIfAborted(); }
    const done = await comfy.watch(base, promptId, clientId, graph, { signal, onEvent: ev => {
      if (ev.type === 'queued') job.title = ev.position > 0 ? 'Waiting for another render…' : 'Getting ready…';
      else if (ev.type === 'progress') Object.assign(job, { title: job.kind === 'enlarge' ? 'Enlarging…' : job.redo ? 'That one went wrong. Painting it again…' : 'Painting…', share: ev.max ? ev.value / ev.max : null });
      else if (ev.type === 'node' && !job.share) job.title = /Loader/.test(ev.title || '') ? 'Loading the model…' : 'Getting ready…';
      else if (ev.type === 'preview' && Date.now() - seen > 350) { seen = Date.now(); job.preview = `data:${ev.mime};base64,${ev.data.toString('base64')}`; }
    } });
    const out = comfy.outputFiles(done).find(f => f.kind === 'image');
    if (!out) throw httpError(502, 'ComfyUI finished but gave no picture back.');
    const made = await decode(await comfy.download(base, out)).catch(err => { throw httpError(502, `What ComfyUI gave back can’t be used: ${err.message}`); });
    return await (job.kind === 'enlarge' ? keepLarge : keepTry)(id, made, mark, signal);
  } finally { signal.removeEventListener('abort', cancel); }
}
// What a model that edits pictures changed hangs together with the paint but may stick out of it, like the tail of a bird:
// then the whole bird goes in. { wide: that as a mask, null when the paint is enough; miss: it made another picture around
// the spot }.
async function judged(p, i, made) {
  const s = p.steps[i], spot = s.spots[s.asked.spot], flow = (await host.workflows()).find(w => w.id === s.asked.workflowId);
  if (!editPlan(flow?.prompt).ok) return { wide: null, miss: false };
  const mask = maskOf(await pixels(at(spot.mask))), place = painted(mask), from = coverFor(s.kind, mask), before = solid(cut(await compose(p, i), spot.box)), most = Math.max(place.width, place.height) * (s.kind === 'fix' ? 0.25 : 0.4);
  const miss = strayed(before, made, from, most) > 0.4, wide = miss ? from : reach(before, made, from, { most, grow: spot.grow, soft: spot.soft });
  return { wide: wide === mask ? null : await encode(pictureOf(wide)), miss };
}
// signal: Stop, pressed while the answer was already on its way in, still counts.
// false: it is a miss and isn't kept, because there is another go (again).
async function keepTry(id, made, { step, try: tid, seed, since, again }, signal) {
  const bytes = await encode({ ...made, keep: [] });
  return store.locked(async () => {
    signal.throwIfAborted();
    const p = await read(id), i = p.steps.findIndex(x => x.id === step), s = p.steps[i];
    if (!s || s.tries.some(t => t.id === tid)) return; // (kept just before a restart)
    const { box } = s.spots[s.asked.spot], before = filesOf(p);
    if (made.width !== box.width || made.height !== box.height) throw httpError(502, 'What ComfyUI gave back has another size than the spot.');
    const erased = since ?? store.timesErased(), { wide, miss } = await judged(p, i, made);
    if (miss && again) return false;
    const files = { file: await keepFile(`${id}-${tid}.png`, bytes, erased), ...(wide ? { mask: await keepFile(`${id}-${hex(4)}.png`, wide, erased) } : {}) };
    if (signal.aborted) { for (const name of Object.values(files)) await store.removeFile(at(name)).catch(() => {}); signal.throwIfAborted(); } // (looking at it took a moment)
    s.tries.push({ id: tid, ...files, seed, ...s.asked });
    s.chosen = tid;
    delete s.instead;
    if (p.at >= i) p.at = Math.max(p.at, i + 1); // (another window may have gone further back)
    await write(p, { mine: false });
    await removeUnused(p, before);
  });
}

// ---------- enlarging ----------

// What enlarging needs. (When something is missing ComfyUI is asked afresh: it may have been updated, or the file may have come.)
async function enlarger() {
  let info = await host.info(), needs = enlargeNeeds(info);
  if (needs.old || needs.missing.length) { info = await host.info(true); needs = enlargeNeeds(info); }
  return { info, ...needs };
}
// What it can be made: { factor, width, height } for 2 and 4 times, as far as the size stays reasonable.
export const largerSizes = ({ width, height }) => [2, 4].map(factor => ({ factor, width: width * factor, height: height * factor })).filter(s => s.width * s.height <= MOST_PIXELS && Math.max(s.width, s.height) <= 12_000);
export async function enlarge(id, { revision, factor }) {
  const since = store.timesErased(), job = begin(id, 'enlarge', null);
  try {
    const p = await get(id);
    if (p.revision !== revision) throw Object.assign(httpError(409, 'This picture was changed in another window.'), { work: p });
    const size = largerSizes(p.source).find(s => s.factor === factor);
    if (!size) throw httpError(400, 'This picture is large enough already.');
    const { info, old, missing } = await enlarger();
    if (old) throw httpError(400, 'Your ComfyUI is too old to enlarge pictures. Update it in Settings → ComfyUI, then try again.');
    if (missing.length) throw Object.assign(httpError(409, 'Enlarging needs two free model files first.'), { missingModels: missing });
    const work = async () => {
      const settings = await host.settings(), name = `prompt-maker_finish-${id}-${hex(4)}.png`, seed = crypto.randomInt(2 ** 47);
      const image = await encode({ ...solid(await compose(p, p.at)), keep: [] });
      await run(id, job, settings, enlargeGraph(info, { image: name, size, seed }), [[name, image]], { of: p.state, width: size.width, height: size.height, since });
    };
    track(work().then(() => { if (jobs.get(id) === job) jobs.delete(id); }).catch(err => failed(id, job, err)));
    return await get(id);
  } catch (err) { if (jobs.get(id) === job && job.state === 'making') jobs.delete(id); throw err; }
}
async function keepLarge(id, made, { of, width, height, since }, signal) {
  if (made.width !== width || made.height !== height) throw httpError(502, `It came back at ${made.width} × ${made.height} instead of ${width} × ${height}.`);
  // Its see-through parts come back, if it has any. They are those of the picture it was made from.
  const now = await read(id), same = state(now) === of, small = await compose(now, same ? now.at : 0);
  if (!same && solid(small) !== small) throw httpError(409, 'The picture was changed while it was being made larger. Make it larger again.');
  const bytes = await encode({ ...(same ? seeThrough(made, small) : made), keep: [] });
  await store.locked(async () => {
    signal.throwIfAborted();
    const p = await read(id), before = filesOf(p);
    p.large = { file: await keepFile(`${id}-${hex(4)}.png`, bytes, since ?? store.timesErased()), width, height, of };
    await write(p, { mine: false });
    await removeUnused(p, before);
  });
}

// ---------- keeping it ----------

// The finished picture goes beside the original, on the same take. It can be opened again and carried on.
export async function keep(id, { revision }) {
  const since = store.timesErased(), p = await get(id);
  if (p.revision !== revision) throw Object.assign(httpError(409, 'This picture was changed in another window.'), { work: p });
  if (p.job?.state === 'making') throw httpError(409, 'One moment: the last one is still being made.');
  if (p.inLibrary) throw httpError(400, 'This one is in your Library already.');
  const large = larger(p), steps = p.steps.slice(0, p.at).filter(s => s.chosen).length;
  if (!steps && !large) throw httpError(400, 'Nothing has changed yet.');
  const picture = large ? await pixels(at(large.file)) : await compose(p, p.at), rid = crypto.randomUUID(), file = `${rid}_0.png`, target = path.join(store.RENDERS_DIR, file);
  const colours = p.base ? [] : (await pixels(path.join(store.RENDERS_DIR, path.basename(p.source.file))).catch(() => ({ keep: [] }))).keep;
  const bytes = await encode({ ...picture, keep: colours });
  let render = null;
  try {
    await fs.writeFile(`${target}.tmp`, bytes);
    const now = await get(id);
    if (now.revision !== p.revision || now.state !== p.state) throw Object.assign(httpError(409, 'This picture was changed in another window.'), { work: now });
    if (store.timesErased() !== since) throw httpError(410, 'Everything was deleted meanwhile, so this wasn’t kept.');
    await fs.rename(`${target}.tmp`, target);
    await store.updateHistory(p.source.entryId, e => {
      const v = (e.variations || []).find(x => (x.renders || []).some(r => r.id === p.source.renderId)), was = v?.renders.find(r => r.id === p.source.renderId);
      if (!was) throw httpError(404, 'The picture you are finishing was deleted. Bring it back from Recently deleted, then keep this one.');
      const { promptId, secs, rating, likeness, likeness2, ...same } = was, name = (was.files.find(f => f.file === p.source.file)?.name || 'picture.png').replace(/\.\w+$/, ''); // eslint-disable-line no-unused-vars
      render = { ...same, id: rid, createdAt: new Date().toISOString(), size: `${picture.width}×${picture.height}`, files: [{ file, kind: 'image', name: `${name}-finished.png` }], finished: { id, from: was.id, repairs: steps, ...(large ? { enlarged: true } : {}) } };
      v.renders.splice(v.renders.indexOf(was) + 1, 0, render);
    });
  } catch (err) {
    await store.removeFile(target).catch(() => {});
    await store.removeFile(`${target}.tmp`).catch(() => {});
    throw err;
  }
  // (It is in the Library now. When this note can't be written it still is, and a second click must not make another.)
  const note = { renderId: rid, at: render.createdAt, state: p.state, large: large?.file || null };
  const now = await store.locked(async () => { const work = await read(id); work.kept.push(note); return view(await write(work, { mine: false, touch: false })); }).catch(err => { console.warn(`Couldn't note that a finished picture was kept: ${err.message}`); return { ...p, kept: [...p.kept, note], inLibrary: rid }; });
  return { work: now, render, entryId: p.source.entryId };
}

// ---------- after a restart, and cleaning up ----------

// Prompt Maker starts: what ComfyUI was making when it stopped is on its way, until ComfyUI says otherwise.
export async function recover() {
  for (const [promptId, { finish: it, comfyUrl, inputs }] of Object.entries(await store.listRendering())) {
    if (it && !jobs.has(it.id)) Object.assign(begin(it.id, it.kind, it.step || null), { title: 'Waiting for ComfyUI…', nth: it.nth || 1, of: it.of || 1, left: { promptId, comfyUrl, inputs } });
  }
}
async function letGo({ promptId, comfyUrl, inputs }, { cancel = false } = {}) {
  const settings = await host.settings(), base = comfyUrl || settings.comfyUrl;
  if (cancel) await comfy.cancel(base, promptId);
  await store.doneRendering(promptId).catch(() => {});
  await host.forget({ ...settings, comfyUrl: base }, promptId, inputs || []).catch(err => console.warn(`ComfyUI may still have a piece of a repair: ${err.message}`));
}
// Such a one, once ComfyUI is there: followed again and kept where it belongs. false: this isn't one.
export async function adopt(settings, promptId, record) {
  const it = record?.finish;
  if (!it) return false;
  const base = record.comfyUrl || settings.comfyUrl, here = { ...settings, comfyUrl: base }, left = { promptId, comfyUrl: base, inputs: record.inputs };
  let job = jobs.get(it.id);
  if (job?.state === 'making' && !job.left) return true; // (ComfyUI was away for a moment; it is being followed)
  let known;
  try { const done = await comfy.history(base, promptId); known = { done, queued: done ? null : await comfy.queueItem(base, promptId) }; } catch { return true; } // (no answer isn't a no: the next time)
  if (!(await read(it.id).catch(() => null))) { jobs.delete(it.id); await letGo(left, { cancel: true }); return true; }
  if (!job || job.state !== 'making') job = Object.assign(begin(it.id, it.kind, it.step || null), { nth: it.nth || 1, of: it.of || 1 });
  job.left = null;
  const work = async () => {
    if (!known.done && !known.queued) throw new Error('ComfyUI was restarted too, so this one is gone. Try it again.');
    // (The rest would go to the ComfyUI that is set now. Another one than where it began doesn't get your picture by itself.)
    const on = (await host.settings()).comfyUrl === base;
    const kept = await follow(it.id, job, here, { promptId, clientId: record.clientId, graph: known.done?.prompt?.[2] || known.queued?.[2] || {}, mark: { ...it, since: undefined, again: on && it.again } });
    // It was a miss, or the first of three: on with the rest, as it would have gone.
    const next = kept === false ? { nth: it.nth, go: it.go - 1 } : { nth: (it.nth || 1) + 1, go: GOES };
    if (on && it.kind === 'repair' && next.nth <= (it.of || 1)) track(makeTries(it.id, job, undefined, next).catch(err => failed(it.id, job, err)));
    else if (jobs.get(it.id) === job) jobs.delete(it.id);
  };
  await track(work().catch(err => failed(it.id, job, err)));
  await letGo(left);
  return true;
}
// The work goes with its picture (one in Recently deleted still counts), and a month after it was last touched when nothing
// was kept. Tries you didn't pick go a month after you kept the picture. Work that can't be read isn't work that is gone:
// nothing of it is touched.
export const tidy = () => store.locked(async () => {
  const entries = await store.allKnown().catch(() => null);
  if (!entries) return 0; // (a list that can't be read may have the picture)
  const works = await all(), now = Date.now(), used = new Set(), names = await fs.readdir(DIR).catch(() => []), read = new Set(works.map(p => p.id));
  const closed = new Set(names.filter(name => /^[a-f0-9]{12}\.json/.test(name) && !read.has(name.slice(0, 12))).map(name => name.slice(0, 12)));
  let removed = 0;
  for (const p of works) {
    if (jobs.has(p.id)) { for (const name of filesOf(p)) used.add(name); continue; }
    if (!sourceIn(entries, p.source.renderId) || (!p.kept.length && now - Date.parse(p.changedAt) > (begun(p) ? 30 : 1) * DAY)) { await removeWork(p.id); removed++; continue; }
    const kept = p.kept.filter(k => sourceIn(entries, k.renderId));
    if (kept.length !== p.kept.length) { p.kept = kept; await write(p, { mine: false, touch: false }); }
    const last = p.kept.at(-1);
    if (last && now - Math.max(Date.parse(last.at), Date.parse(p.changedAt)) > 30 * DAY && p.steps.some(s => s.tries.length > 1)) {
      const before = filesOf(p);
      for (const s of p.steps) s.tries = s.tries.filter(t => t.id === s.chosen);
      await write(p, { touch: false });
      await removeUnused(p, before);
    }
    for (const name of filesOf(p)) used.add(name);
  }
  for (const name of names) {
    if (/^[a-f0-9]{12}\.json(\.bak)?$/.test(name) || used.has(name) || closed.has(name.slice(0, 12))) continue;
    const st = await fs.stat(at(name)).catch(() => null);
    if (st?.isFile() && now - st.mtimeMs > 36e5) await store.removeFile(at(name)).catch(() => {}); // (left by something cut short)
  }
  return removed;
});
