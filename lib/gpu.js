// One local GPU workload at a time. Do not kill unrelated processes or interrupt external renders.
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
async function releaseComfy(settings, signal, onStatus) {
  let q;
  try { q = await json(settings.comfyUrl, '/queue'); } catch { return; } // ComfyUI is optional for Brain/voice work
  const deadline = Date.now() + 30 * 60e3;
  while (q.queue_running?.length || q.queue_pending?.length) {
    if (Date.now() > deadline) throw new Error('ComfyUI is still busy. Finish or cancel its renders, then try again.');
    onStatus('Waiting for ComfyUI to finish before freeing graphics memory…');
    await delay(500, undefined, { signal });
    q = await json(settings.comfyUrl, '/queue');
  }
  await json(settings.comfyUrl, '/free', { unload_models: true, free_memory: true });
}
async function reserveGpu(signal, onStatus) {
  const before = tail;
  let unlock;
  tail = new Promise(resolve => { unlock = resolve; });
  if (waiting++) onStatus('Waiting for graphics memory…');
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
export async function acquireGpu(kind, settings, { signal, onStatus = () => {} } = {}) {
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

// comfyHost(): { local, restart } — whether ComfyUI runs on this computer, and whether Prompt Maker can restart it.
export async function loadedModels(settings, { comfyHost = async () => ({ local: false, restart: false }) } = {}) {
  const [brain, render] = await Promise.all([
    loadedBrains(settings).catch(() => ({ models: [], message: 'LM Studio is unavailable.' })),
    loadedRenderModels(settings).catch(async err => {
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

export async function releaseModel(settings, { kind, id }) {
  if (!['brain', 'render'].includes(kind) || typeof id !== 'string' || !id) throw store.httpError(400, 'Choose a loaded model.');
  if (waiting) throw store.httpError(409, 'The graphics card is busy. Try again when the current work finishes.');
  const release = await reserveGpu();
  try {
    if (kind === 'render') {
      const response = await json(settings.comfyUrl, renderMemory + '/release', { id });
      if (response.ok !== true) throw store.httpError(502, 'ComfyUI could not confirm the release. Refresh the list.');
    } else {
      const { models } = await loadedBrains(settings);
      const row = models.find(row => row.id === id);
      if (!row) throw store.httpError(409, 'This Brain has already left memory.');
      await json(settings.lmStudioUrl, '/api/v1/models/unload', { instance_id: id });
      await store.noteBrain(row.model, { ...(row.room ? { room: row.room } : {}), memoryReleasedAt: new Date().toISOString() });
    }
  } finally { release(); }
}
