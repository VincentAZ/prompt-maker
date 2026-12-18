// One local GPU workload at a time (and one render at a time on a second graphics card, when GPU Routing offers
// one). Do not kill unrelated processes or interrupt external renders.
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalUrl, listLlms } from './lmstudio.js';
import * as store from './store.js';

let tail = Promise.resolve();
let waiting = 0;
const releasers = new Map();
export const registerGpuRelease = (kind, release) => releasers.set(kind, release);
export const isOutOfMemory = err => /out.?of.?memory|CUDA.*alloc|not enough.*(?:VRAM|memory)/i.test(err?.message || String(err));
export function memoryError(err) {
  if (!isOutOfMemory(err) || err.status === 507) return err;
  return Object.assign(new Error('The graphics card ran out of memory. Prompt Maker releases idle Brain, render and voice models before switching tasks. Other apps may still be using the card: close their loaded models, or choose a smaller model, picture size or video duration, then try again. ' + (err.message || String(err)).slice(0, 650)), { status: 507 });
}
async function json(base, route, body, timeout = 120000) {
  const res = await fetch(new URL(route, assertLocalUrl(base)), { ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), signal: AbortSignal.timeout(timeout) });
  if (!res.ok) {
    const reason = route.startsWith('/prompt-maker/') && res.status === 409 ? await res.text() : '';
    throw store.httpError(res.status, reason || `Memory release failed (${res.status}) at ${route}. Update the local service and try again.`);
  }
  return res.json().catch(() => ({}));
}
async function releaseBrain(settings) {
  const llms = await listLlms(settings.lmStudioUrl).catch(() => []); // LM Studio need not run to render or speak
  for (const m of llms.filter(m => m.loaded)) {
    if (!m.instances?.length) throw new Error('Update LM Studio to enable automatic GPU memory release, or unload its models before rendering or using Voices.');
    for (const id of m.instances) await json(settings.lmStudioUrl, '/api/v1/models/unload', { instance_id: id });
    await store.noteBrain(m.id, { ...(m.contextLoaded ? { room: m.contextLoaded } : {}), memoryReleasedAt: new Date().toISOString() });
  }
}
// Whether ComfyUI is rendering on this computer's card. With GPU Routing, a render the second graphics card is
// making is in ComfyUI's queue too, but holds none of this card's memory: it doesn't count.
async function comfyBusy(settings) {
  const duo = await json(settings.comfyUrl, '/duo/status', undefined, 3000).catch(() => null);
  if (Number.isInteger(duo?.local?.jobs)) return duo.local.jobs > 0;
  const q = await json(settings.comfyUrl, '/queue');
  return Boolean(q.queue_running?.length || q.queue_pending?.length);
}
async function releaseComfy(settings, signal, onStatus) {
  let busy;
  try { busy = await comfyBusy(settings); } catch { return; } // ComfyUI is optional for Brain/voice work
  const deadline = Date.now() + 30 * 60e3;
  while (busy) {
    if (Date.now() > deadline) throw new Error('ComfyUI is still busy. Finish or cancel its renders, then try again.');
    onStatus('Waiting for ComfyUI to finish before freeing graphics memory…');
    await delay(500, undefined, { signal });
    busy = await comfyBusy(settings);
  }
  await json(settings.comfyUrl, '/free', { unload_models: true, free_memory: true });
}
async function reserveGpu(signal, onStatus) {
  const before = tail;
  let unlock;
  tail = new Promise(resolve => { unlock = resolve; });
  if (waiting++) onStatus('Waiting for graphics memory…', { line: true }); // (line: it waits for the work before it, nothing else)
  const release = () => { waiting--; unlock(); };
  // A cancelled waiter leaves its place in the queue intact until the earlier work finishes.
  let onAbort;
  try {
    await Promise.race([before, signal && new Promise((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      else { onAbort = () => reject(signal.reason); signal.addEventListener('abort', onAbort, { once: true }); }
    })].filter(Boolean));
  } catch (err) { before.finally(release); throw err; } finally { if (onAbort) signal.removeEventListener('abort', onAbort); }
  return release;
}
// A second graphics card on another computer (GPU Routing) is a line of its own: one render at a time there.
// A render joins it only when this computer's card is taken (by a render, the Brain or a voice) and the other
// card can make the render by itself. It then leaves the Brain and this card's render models as they are.
let secondTail = Promise.resolve();
let secondWaiting = 0;
async function reserveSecond(signal, onStatus) {
  const before = secondTail;
  let unlock;
  secondTail = new Promise(resolve => { unlock = resolve; });
  if (secondWaiting++) onStatus('Waiting for the second graphics card…', { line: true });
  const release = () => { secondWaiting--; unlock(); };
  let onAbort;
  try {
    await Promise.race([before, signal && new Promise((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      else { onAbort = () => reject(signal.reason); signal.addEventListener('abort', onAbort, { once: true }); }
    })].filter(Boolean));
  } catch (err) { before.finally(release); throw err; } finally { if (onAbort) signal.removeEventListener('abort', onAbort); }
  return release;
}
// second: for a render, asks whether the second graphics card can make it ({ name } or null; see comfy.secondCard).
// The release it returns then carries that card as .second, and the render is to be sent there.
export async function acquireGpu(kind, settings, { signal, onStatus = () => {}, second } = {}) {
  if (kind === 'render' && second && waiting) {
    const card = await second().catch(() => null);
    signal?.throwIfAborted();
    if (card) return Object.assign(await reserveSecond(signal, onStatus), { second: card });
  }
  const release = await reserveGpu(signal, onStatus);
  try {
    signal?.throwIfAborted();
    for (const [owner, release] of releasers) if (owner !== kind) await release();
    if (kind !== 'brain') await releaseBrain(settings);
    if (kind !== 'render') await releaseComfy(settings, signal, onStatus);
    signal?.throwIfAborted();
    return release;
  } catch (err) { release(); throw memoryError(err); }
}
export async function withGpu(kind, settings, options, work) {
  const release = await acquireGpu(kind, settings, options);
  try { return await work(); } catch (err) { throw memoryError(err); } finally { release(); }
}

const renderMemory = '/prompt-maker/memory';

async function loadedBrains(settings) {
  const models = await listLlms(settings.lmStudioUrl, { includeEmbeddings: true });
  const rows = models.filter(m => m.loaded).flatMap(m => {
    const instances = m.instances?.length ? m.instances : [null];
    return instances.map(id => ({ id, model: m.id, name: m.name, detail: instances.length > 1 ? id : '', room: m.instanceRooms?.[id] }));
  });
  const outdated = models.some(m => m.loaded == null) || rows.some(row => !row.id);
  return { models: rows, message: outdated ? 'Update LM Studio to see and release individual loaded copies.' : '' };
}

async function loadedRenderModels(settings) {
  const data = await json(settings.comfyUrl, renderMemory, undefined, 4000);
  if (!Array.isArray(data.models)) throw store.httpError(404, 'Missing render model controls');
  return data;
}

// The files a part was loaded from: "a.safetensors", "a.safetensors + b.safetensors" (two text encoders), or
// "a.safetensors · Kind" for a part whose job isn't known.
const partFiles = part => String(part.name || '').split(' · ')[0].split(' + ').map(s => s.trim()).filter(Boolean);

/**
 * ComfyUI's loaded parts (main model, text encoder, VAE…), one group per workflow that loads them: what a creator
 * rendered with, not a list of files. flows: [{ id, name, modelName, files: [file names it loads], usedAt, nodes }].
 * A part goes to one group only. Workflows that share files (an 8-bit and a Full variant share the VAE; a model
 * and its Edit version share everything) are told apart by which holds a main model here, then by which rendered
 * last, then by how many of the loaded parts are its own, then the plainer one (fewer nodes: the model itself rather
 * than its Edit version, when neither has rendered). Parts no workflow loads (ComfyUI's own work) come last, in a
 * group without a workflow. Returns [{ workflowId, name, modelName, bytes, models }].
 */
export function groupRenderModels(parts, flows) {
  const left = new Set(parts);
  const groups = [];
  const mine = flow => [...left].filter(p => partFiles(p).some(f => flow.files.includes(f)));
  for (;;) {
    const best = flows.map(flow => ({ flow, got: mine(flow) })).filter(c => c.got.length)
      .sort((a, b) => b.got.some(p => p.role === 'main') - a.got.some(p => p.role === 'main')
        || (b.flow.usedAt || 0) - (a.flow.usedAt || 0) || b.got.length - a.got.length
        || (a.flow.nodes || 0) - (b.flow.nodes || 0) || a.flow.name.localeCompare(b.flow.name))[0];
    if (!best) break;
    for (const p of best.got) left.delete(p);
    groups.push({ workflowId: best.flow.id, name: best.flow.name, modelName: best.flow.modelName || '', models: best.got });
  }
  if (left.size) groups.push({ workflowId: null, name: '', modelName: '', models: [...left] });
  const order = { main: 0, text: 1, vae: 2 };
  for (const g of groups) {
    g.models.sort((a, b) => (order[a.role] ?? 3) - (order[b.role] ?? 3));
    g.bytes = g.models.reduce((n, m) => n + (m.bytes > 0 ? m.bytes : 0), 0);
  }
  return groups;
}

// comfyHost(): { local, restart } — whether ComfyUI runs on this computer, and whether Prompt Maker can restart it.
// flows(): the workflows and the files each loads (see groupRenderModels), to list ComfyUI's models per workflow.
export async function loadedModels(settings, { comfyHost = async () => ({ local: false, restart: false }), flows = async () => [] } = {}) {
  const [brain, render] = await Promise.all([
    loadedBrains(settings).catch(() => ({ models: [], message: 'LM Studio is unavailable.' })),
    loadedRenderModels(settings).then(async data => ({ ...data, groups: groupRenderModels(data.models, await flows().catch(() => [])) })).catch(async err => {
      if (err.status !== 404) return { models: [], message: 'ComfyUI is unavailable.' };
      // ComfyUI answers, but without the part that lists its models: it started before the update that brought
      // this list, or outside Prompt Maker. It loads at ComfyUI's next start from here.
      const { local, restart } = await comfyHost().catch(() => ({ local: true, restart: false }));
      return { models: [], restart, message: restart ? 'ComfyUI needs one restart before its models can be listed here. Restarting also frees everything it holds.'
        : local ? 'Close ComfyUI, then start it from Settings → Services to list its models here.'
        : 'ComfyUI runs on another computer. Install the Prompt Maker memory extension there to list its models here.' };
    }),
  ]);
  return { brain, render };
}

// ids: every part of one workflow's render model (the group's Release), freed one after the other.
export async function releaseModel(settings, { kind, id, ids }) {
  const parts = kind === 'render' && Array.isArray(ids) ? ids.slice(0, 32) : [id];
  if (!['brain', 'render'].includes(kind) || !parts.length || !parts.every(x => typeof x === 'string' && x)) throw store.httpError(400, 'Choose a loaded model.');
  if (waiting) throw store.httpError(409, 'The graphics card is busy. Try again when the current work finishes.');
  const release = await reserveGpu();
  try {
    if (kind === 'render') {
      for (const part of parts) {
        // One of several that left memory by itself meanwhile (ComfyUI made room) isn't a failure: the rest still go.
        const response = await json(settings.comfyUrl, renderMemory + '/release', { id: part }).catch(err => { if (parts.length > 1 && /already left memory/.test(err.message)) return { ok: true }; throw err; });
        if (response.ok !== true) throw store.httpError(502, 'ComfyUI could not confirm the release. Refresh the list.');
      }
    } else {
      const { models } = await loadedBrains(settings);
      const row = models.find(row => row.id === id);
      if (!row) throw store.httpError(409, 'This Brain has already left memory.');
      await json(settings.lmStudioUrl, '/api/v1/models/unload', { instance_id: id });
      await store.noteBrain(row.model, { ...(row.room ? { room: row.room } : {}), memoryReleasedAt: new Date().toISOString() });
    }
  } finally { release(); }
}

// A model file is about to be deleted: ComfyUI drops every part it loaded from it (all: everything it holds, for a
// file it still has open on Windows). Does nothing while the card is at work or ComfyUI can't be asked: the file
// then goes anyway, and its room on the disk comes back once ComfyUI lets go of it. Returns how many parts went.
export async function releaseFile(settings, file, { all = false } = {}) {
  if (waiting) return 0;
  const release = await reserveGpu();
  try {
    if (all) {
      await json(settings.comfyUrl, '/free', { unload_models: true, free_memory: true }, 15000);
      return 1;
    }
    const { models } = await loadedRenderModels(settings);
    const parts = models.filter(m => partFiles(m).includes(file));
    for (const part of parts) await json(settings.comfyUrl, renderMemory + '/release', { id: part.id }, 60000).catch(() => {});
    return parts.length;
  } catch {
    return 0;
  } finally { release(); }
}
