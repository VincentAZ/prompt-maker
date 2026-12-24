// Client for LM Studio's local server (OpenAI-compatible API plus its REST model listing).
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { httpError } from './store.js';
import { thinksByLine } from './brains.js';

// The app is offline-only: refuse anything that isn't this machine or the local network.
export function assertLocalUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw httpError(400, `"${raw}" is not a valid URL.`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw httpError(400, 'The LM Studio URL must start with http:// or https://');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const local =
    host === 'localhost' ||
    host.endsWith('.local') ||
    (net.isIPv4(host) && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host)) ||
    (net.isIPv6(host) && (host === '::1' || /^f[cd]/i.test(host) || /^fe80/i.test(host)));
  if (!local) throw httpError(400, 'Offline mode: the LM Studio URL must be localhost or a local-network address.');
  return url.origin;
}

// Turns on LM Studio's local server with its own CLI. Works whether the desktop app is open
// (server switched off) or closed entirely (lms boots LM Studio's background service).
export function startServer(baseUrl) {
  const url = new URL(assertLocalUrl(baseUrl));
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw httpError(400, 'Can only start LM Studio on this computer. Start it on the other machine instead.');
  }
  const bin = process.env.LMS_BIN || path.join(os.homedir(), '.lmstudio', 'bin', 'lms');
  const port = url.port || '1234';
  return new Promise((resolve, reject) => {
    execFile(bin, ['server', 'start', '--port', port], { timeout: 60000 }, (err, stdout, stderr) => {
      const out = `${stdout}${stderr}`.replace(/\x1b\[[0-9;]*m/g, '').trim();
      if (err) {
        const missing = err.code === 'ENOENT';
        reject(httpError(502, missing
          ? 'Could not find LM Studio\'s "lms" tool. Open LM Studio once, then try again.'
          : `LM Studio could not start its server: ${out.split('\n').pop() || err.message}`));
      } else resolve(out);
    });
  });
}

async function getJson(base, pathname, timeoutMs = 4000) {
  const res = await fetch(new URL(pathname, base), { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export function modelLabel(name, quant) {
  return quant && !String(name).toLowerCase().includes(String(quant).toLowerCase()) ? `${name} · ${quant}` : name;
}

// LM Studio reports the publisher separately; never guess the creator from a model name or ID.
const modelPublisher = m => typeof m.publisher === 'string' ? m.publisher.trim() || null : null;

// Returns [{ id, name, publisher, vision, loaded, thinkSwitch, … }] for chat-capable models (flags are null when unknown).
// thinkSwitch: LM Studio knows how to switch this model's thinking off (it does only for models it recognizes).
// Newer LM Studio also tells: tools (trained for tool calling), params ("27B"), quant, sizeBytes, context.
export async function listLlms(baseUrl, { includeEmbeddings = false } = {}) {
  const base = assertLocalUrl(baseUrl);
  try {
    const v1 = await getJson(base, '/api/v1/models');
    if (Array.isArray(v1.models)) {
      return v1.models
        .filter(m => includeEmbeddings || (m.type !== 'embedding' && m.type !== 'embeddings'))
        .map(m => ({
          id: m.key,
          name: modelLabel(m.display_name || m.key, m.quantization?.name),
          publisher: modelPublisher(m),
          vision: m.capabilities?.vision ?? null,
          loaded: Array.isArray(m.loaded_instances) ? m.loaded_instances.length > 0 : null,
          thinkSwitch: Boolean(m.capabilities?.reasoning?.allowed_options?.includes('off')),
          reasoning: Boolean(m.capabilities?.reasoning),
          architecture: m.architecture || null,
          thinkLine: thinksByLine(m), // its thinking is set by a line in the system message (see brains.js)
          tools: m.capabilities?.trained_for_tool_use ?? null,
          params: m.params_string || null,
          quant: m.quantization?.name || null,
          sizeBytes: m.size_bytes || null,
          context: m.max_context_length || null,
          contextLoaded: m.loaded_instances?.[0]?.config?.context_length ?? m.loaded_instances?.[0]?.context_length ?? null, // the room it was loaded with (✦ Ask folds a long chat to fit it)
          ...(includeEmbeddings ? { instanceRooms: Object.fromEntries((m.loaded_instances || []).map(i => [i.id, i.config?.context_length ?? i.context_length])) } : {}),
          instances: (m.loaded_instances || []).map(i => i.id).filter(Boolean), // what to unload to load it again with more room
          batch: m.loaded_instances?.[0]?.config?.physical_batch_size ?? null, // tokens it takes in one step (a picture must fit in one)
        }));
    }
  } catch { /* older LM Studio: fall through */ }
  try {
    const v0 = await getJson(base, '/api/v0/models');
    return v0.data
      .filter(m => includeEmbeddings || m.type !== 'embeddings')
      .map(m => ({ id: m.id, name: modelLabel(m.id, m.quantization), publisher: modelPublisher(m), quant: m.quantization || null, vision: m.type === 'vlm', loaded: m.state === 'loaded', thinkSwitch: null, context: m.max_context_length || null, contextLoaded: m.loaded_context_length || null }));
  } catch { /* fall through */ }
  const oa = await getJson(base, '/v1/models').catch(() => {
    throw httpError(502, `Can't reach LM Studio at ${base}. Open LM Studio and start the local server (Developer tab, or run: lms server start).`);
  });
  return oa.data.map(m => ({ id: m.id, name: m.id, vision: null, loaded: null, thinkSwitch: null }));
}

// Loads a Brain so that it is the only one in LM Studio: every other model loaded there goes first (one at a
// time on the GPU, so a second Brain never sits beside the first eating its memory), then the Brain is loaded if
// it isn't, or loaded again when a room (its context length, in tokens) is asked for that differs from the one
// it has (every copy of it goes first, since LM Studio would add a second one beside it). Through LM Studio's
// load API; on an LM Studio without it, through its lms command. onUnload(id, room) says which others went and
// the room they had, so the caller can give it back when they load next; onStatus says what's happening.
// Returns { llm (as listLlms sees it afterwards), loaded (whether this call loaded it), unloaded: [names] }.
// Calls queue up, so two takes at once don't unload each other.
export const ROOM_SIZES = [4096, 8192, 16384, 32768, 65536, 131072];
// The most room a Brain gets without anyone choosing it. A Brain found loaded with more (LM Studio's own default
// can be the most the model takes, 1,048,576 tokens for some: gigabytes of the graphics card that a render then
// lacks) is loaded with this much the next time the app loads it. A context length saved on its card isn't capped.
export const MAX_AUTO_ROOM = ROOM_SIZES.at(-1);
export const autoRoom = room => (room ? Math.min(room, MAX_AUTO_ROOM) : null);
// A Brain that sees pictures takes each picture in one step (Gemma's picture attention looks both ways), and LM Studio
// loads with 512 tokens a step: a big picture is more, and the model process dies ("terminated"). Loaded with
// this many, a picture fits. A Brain loaded with fewer (by LM Studio on its own, or by hand) is loaded again.
export const PICTURE_BATCH = 2048;
// The room a Brain gets when the app loads it and nothing asks for another: LM Studio's own default (often 4,096
// or 8,192) is too little for a guide, its examples and a picture.
export const MIN_ROOM = 16384;
let queue = Promise.resolve();
export function loadAlone(baseUrl, id, options = {}) {
  const run = queue.catch(() => {}).then(() => loadAloneNow(baseUrl, id, options));
  queue = run;
  return run;
}
// floor: a room it gets at least (MIN_ROOM), up to the most it takes; when that much doesn't load (not enough memory),
// it's loaded with the room asked instead.
async function loadAloneNow(baseUrl, id, { contextLength = null, floor = null, onUnload = () => {}, onStatus = () => {} } = {}) {
  const base = assertLocalUrl(baseUrl);
  const llms = await listLlms(base);
  const llm = llms.find(m => m.id === id);
  if (!llm) throw httpError(404, 'LM Studio has no Brain by that name.');
  const asked = Number.isFinite(Number(contextLength)) && Number(contextLength) > 0 ? Math.round(Number(contextLength)) : null;
  if (llm.loaded == null && contextLength == null) return { llm, loaded: false, unloaded: [] }; // an LM Studio that doesn't say what's loaded: leave it
  const batch = llm.vision !== false ? PICTURE_BATCH : null;
  const smallBatch = Boolean(batch && llm.loaded && llm.batch != null && llm.batch < batch);
  const least = floor && llm.context ? Math.min(floor, llm.context) : null;
  const room = least && (asked ?? llm.contextLoaded ?? 0) < least ? least : asked ?? (smallBatch ? autoRoom(llm.contextLoaded) : null);
  const others = llms.filter(m => m.id !== id && m.loaded);
  const reload = (room != null && llm.loaded && room !== llm.contextLoaded) || smallBatch;
  const load = reload || !llm.loaded;
  if (!others.length && !load) return { llm, loaded: false, unloaded: [] };
  const post = async (pathname, body, timeoutMs) => {
    const res = await fetch(new URL(pathname, base), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 404) return null; // no such API: an older LM Studio
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw httpError(502, `LM Studio couldn't load ${llm.name}: ${data.error?.message || data.error || res.statusText}`);
    return data;
  };
  if (load) onStatus(`Loading ${llm.name}…`);
  let viaApi = true;
  for (const other of others) {
    for (const inst of other.instances || []) viaApi = (await post('/api/v1/models/unload', { instance_id: inst }, 120000)) !== null && viaApi;
    if (viaApi) await onUnload(other.id, other.contextLoaded);
  }
  if (viaApi && reload) for (const inst of llm.instances || []) viaApi = (await post('/api/v1/models/unload', { instance_id: inst }, 120000)) !== null && viaApi;
  if (viaApi && load) {
    const body = { model: id, ...(room != null ? { context_length: room } : {}) };
    const tries = [
      ...(batch ? [{ ...body, eval_batch_size: batch, physical_batch_size: batch }] : []),
      body, // an LM Studio that doesn't know the batch settings refuses them
      ...(room !== asked ? [{ model: id, ...(asked != null ? { context_length: asked } : {}) }] : []), // the floor didn't fit in memory
    ];
    let last;
    for (const b of tries) {
      try { viaApi = (await post('/api/v1/models/load', b, 900000)) !== null; last = null; break; } catch (err) { last = err; }
    }
    if (last) throw last;
  }
  if (!viaApi) {
    const bin = process.env.LMS_BIN || path.join(os.homedir(), '.lmstudio', 'bin', 'lms');
    const lms = args => new Promise((resolve, reject) => execFile(bin, args, { timeout: 900000 }, (err, stdout, stderr) => (err ? reject(httpError(502, `LM Studio couldn't load ${llm.name}: ${String(stderr || err.message).trim().split('\n').pop()}`)) : resolve(stdout))));
    if (load) await lms(['unload', '--all']).catch(() => {});
    else for (const other of others) await lms(['unload', other.id]).catch(() => {});
    for (const other of others) await onUnload(other.id, other.contextLoaded);
    if (load) await lms(['load', id, ...(room != null ? ['--context-length', String(room)] : []), '-y']);
  }
  return { llm: (await listLlms(base)).find(m => m.id === id) || llm, loaded: load, unloaded: others.map(m => m.name) };
}

// Saving a preference only reads the catalog. Leave any running models alone.
export async function validateRoom(baseUrl, id, room) {
  if (!Number.isSafeInteger(room) || room < 1024) throw httpError(400, 'The room must be at least 1,024 tokens.');
  const llm = (await listLlms(assertLocalUrl(baseUrl))).find(m => m.id === id);
  if (!llm) throw httpError(404, 'LM Studio has no Brain by that name.');
  if (llm.context && room > llm.context) throw httpError(400, `${llm.name} can take ${llm.context.toLocaleString('en-US')} tokens at most.`);
}

export async function setRoom(baseUrl, id, room, options = {}) {
  await validateRoom(baseUrl, id, room);
  return (await loadAlone(baseUrl, id, { ...options, contextLength: room })).llm;
}

// Separates visible output from <think>…</think> reasoning that some models emit inline.
function splitThinking(raw) {
  let s = raw.replace(/<think>[\s\S]*?<\/think>/g, '');
  const close = s.lastIndexOf('</think>');
  if (close >= 0) s = s.slice(close + '</think>'.length);
  const open = s.indexOf('<think>');
  if (open >= 0) return { text: s.slice(0, open), thinking: true };
  return { text: s, thinking: false };
}

// The start of an answer whose thinking is already over. Sent as the last message, the model continues after it,
// which switches thinking off for <think>-style models that LM Studio can't switch itself.
// LM Studio writes a chat template to a scratch folder inside its own data each time it loads a model, and fails
// the load with "ENOENT … mkdtemp '<folder>/lmstudio-chat-template-…'" when the folder is gone (its headless daemon
// takes the folder with it when closed while the desktop app is up, seen 2026-10-09 and 2026-10-16). Puts the
// folder back and says whether it did, so the call can be made once more.
export async function restoreTempDir(message) {
  const m = /ENOENT[^']*mkdtemp '([^']+)'/.exec(message);
  if (!m) return false;
  const home = path.resolve(lmStudioHome());
  const dir = path.dirname(path.resolve(m[1]));
  if (dir !== home && !dir.startsWith(home + path.sep)) return false;
  return fs.mkdir(dir, { recursive: true }).then(() => true, () => false);
}

export const EMPTY_THINK = { role: 'assistant', content: '<think>\n\n</think>\n\n' };

// Streams a chat completion: { text, toolCalls: [{ id, name, arguments }], finishReason, reasoningChars, thoughtAnyway }.
// Tool calls arrive in pieces (OpenAI style) and are put back together here. With stopIfThinking, the answer is
// cut off as soon as the model starts thinking, and comes back empty with thoughtAnyway set.
// target: LM Studio's address, or an OpenAI-compatible cloud endpoint { url, headers, name } (see cloud.js).
export async function streamCompletion(target, body, { signal, onUpdate, stopIfThinking = false }) {
  const t = typeof target === 'string'
    ? { url: new URL('/v1/chat/completions', assertLocalUrl(target)).href, headers: {}, name: 'LM Studio', local: true }
    : target;
  const stop = new AbortController();
  let thoughtAnyway = false;
  let res;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(t.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...t.headers },
        body: JSON.stringify({ ...body, stream: true }),
        signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal,
      });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      throw httpError(502, t.local ? `Can't reach LM Studio at ${new URL(t.url).origin}. Is its local server running?` : `Can't reach ${t.name}. Check your internet connection.`);
    }
    if (res.ok) break;
    const detail = await res.text().catch(() => '');
    let msg = detail;
    try { msg = JSON.parse(detail).error?.message || JSON.parse(detail).error || detail; } catch { /* keep raw */ }
    if (t.local && attempt === 0 && await restoreTempDir(String(msg))) continue;
    throw httpError(502, `${t.name} error (${res.status}): ${String(msg).slice(0, 400) || res.statusText}`);
  }

  const decoder = new TextDecoder();
  let buf = '';
  let raw = '';
  let reasoningChars = 0;
  let reasoning = '';
  let finishReason = null;
  const calls = [];
  let last = { text: '', thinking: false, reasoningChars: 0 };
  let lastSent = 0;

  const handle = data => {
    if (data === '[DONE]') return;
    let json;
    try { json = JSON.parse(data); } catch { return; }
    if (json.error) throw httpError(502, `LM Studio error: ${json.error.message || json.error}`);
    const choice = json.choices?.[0] || {};
    const delta = choice.delta || {};
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const thought = delta.reasoning_content || delta.reasoning || '';
    reasoningChars += thought.length;
    reasoning = (reasoning + thought).slice(0, 100000);
    if (delta.content) raw += delta.content;
    for (const tc of delta.tool_calls || []) {
      const c = (calls[tc.index ?? calls.length] ||= { id: '', name: '', arguments: '' });
      if (tc.id) c.id = tc.id;
      if (tc.function?.name) c.name += tc.function.name;
      if (tc.function?.arguments) c.arguments += tc.function.arguments;
    }
    const split = splitThinking(raw);
    const thinking = split.thinking || (reasoningChars > 0 && !split.text.trim());
    const inline = [...raw.matchAll(/<think>([\s\S]*?)(?:<\/think>|$)/g)].map(m => m[1]).join('\n');
    const next = { text: split.text.trimStart(), thinking, reasoning: (reasoning + inline).slice(0, 100000), reasoningChars: reasoningChars + inline.length };
    if (stopIfThinking && thinking) {
      thoughtAnyway = true;
      stop.abort();
      return;
    }
    // Visible text changes go out immediately; thinking progress at most ~4×/s.
    const changed = next.text !== last.text || next.thinking !== last.thinking;
    if (changed || (thinking && Date.now() - lastSent > 250)) {
      last = next;
      lastSent = Date.now();
      onUpdate?.(next);
    }
  };

  try {
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0 && !thoughtAnyway) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line.startsWith('data:')) handle(line.slice(5).trim());
      }
      if (thoughtAnyway) break;
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    if (thoughtAnyway) return { text: '', toolCalls: [], finishReason: null, reasoningChars, thoughtAnyway };
    if (err.name === 'AbortError') throw err;
    const partial = splitThinking(raw).text.trim();
    const e = err.status ? err : httpError(502, 'LM Studio stopped responding in the middle of an answer. Is it still running?');
    throw Object.assign(e, { partial });
  }
  if (thoughtAnyway) return { text: '', toolCalls: [], finishReason: null, reasoningChars, thoughtAnyway };
  if (buf.trim().startsWith('data:')) handle(buf.trim().slice(5).trim());
  const text = splitThinking(raw).text.trim();
  const toolCalls = calls.filter(c => c?.name).map((c, i) => ({ id: c.id || `call_${i + 1}`, name: c.name, arguments: c.arguments }));
  const inline = [...raw.matchAll(/<think>([\s\S]*?)(?:<\/think>|$)/g)].map(m => m[1]).join('\n');
  const thoughts = (reasoning + inline).slice(0, 100000);
  onUpdate?.({ text, thinking: false, reasoning: thoughts, reasoningChars: reasoningChars + inline.length });
  return { text, toolCalls, finishReason, reasoning: thoughts, reasoningChars: reasoningChars + inline.length, thoughtAnyway };
}

export const lmStudioHome = () => process.env.LMSTUDIO_HOME || path.join(os.homedir(), '.lmstudio');

// LM Studio writes every request and answer to its server logs (<its folder>/server-logs/<month>/<day>.log): your
// ideas and the prompts written from them, word for word. 🗑 Delete everything deletes those logs, all of them: a
// log doesn't say which app asked. remove: how a file is deleted (store.removeFile). Returns { removed, failed }.
export async function forgetServerLogs(remove) {
  const root = path.join(lmStudioHome(), 'server-logs');
  let removed = 0;
  let failed = 0;
  const walk = async (dir, depth) => {
    for (const d of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) {
        if (depth < 3) await walk(p, depth + 1);
        await fs.rmdir(p).catch(() => {}); // a month's folder left empty
      } else if (d.isFile()) {
        if (await remove(p).catch(() => false)) removed++; else failed++;
      }
    }
  };
  await walk(root, 0);
  return { removed, failed };
}



// ---------- 🗑 a Brain, off the disk ----------
// LM Studio has no delete of its own to call (its lms tool lists, gets and loads), so Prompt Maker deletes the files.
// LM Studio watches its models folder and drops a Brain whose file is gone within a few seconds.

const lmsBin = () => process.env.LMS_BIN || path.join(os.homedir(), '.lmstudio', 'bin', process.platform === 'win32' ? 'lms.exe' : 'lms');
// Only an LM Studio on this computer: its files are on this disk.
export const onThisComputer = baseUrl => {
  try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(assertLocalUrl(baseUrl)).hostname); } catch { return false; }
};
// Where LM Studio keeps what it downloads: its own setting, else <its folder>/models.
export async function modelsFolder() {
  const s = await fs.readFile(path.join(lmStudioHome(), 'settings.json'), 'utf8').then(JSON.parse, () => null);
  return path.resolve(typeof s?.downloadsFolder === 'string' && s.downloadsFolder ? s.downloadsFolder : path.join(lmStudioHome(), 'models'));
}
// LM Studio's own list of the models on the disk, with where each file is (lms ls --json): [{ modelKey, path, … }].
function modelsOnDisk() {
  return new Promise((resolve, reject) => {
    execFile(lmsBin(), ['ls', '--json'], { timeout: 60000, windowsHide: true, maxBuffer: 16 << 20 }, (err, stdout) => {
      if (err) return reject(httpError(502, err.code === 'ENOENT' ? 'Could not find LM Studio\'s "lms" tool, which says where each Brain is. Open LM Studio once, then try again.' : `LM Studio didn't say where its Brains are: ${err.message}`));
      try { resolve(JSON.parse(stdout.slice(stdout.indexOf('[')))); } catch { reject(httpError(502, 'LM Studio didn\'t say where its Brains are. Try again in a moment.')); }
    });
  });
}
const SPLIT = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i; // one part of a Brain that comes in several files
const COMPANION = /mmproj.*\.gguf$/i; // what lets a Brain see pictures, beside it
async function filesUnder(dir) {
  const out = [];
  for (const d of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...await filesUnder(p));
    else out.push(p);
  }
  return out;
}
const bytesOf = async files => (await Promise.all(files.map(f => fs.stat(f).then(st => st.size, () => 0)))).reduce((a, b) => a + b, 0);

/**
 * A Brain's files on this computer, for 🗑: { id, root, items: [{ role, file, bytes, paths, on, notes }] }.
 * Its own file (every part of one that comes in several, or the whole folder of an MLX Brain) is ticked. The file
 * that lets it see pictures, beside it, is ticked too unless another Brain in that folder uses it. The last Brain in
 * its folder takes the rest of the folder with it (a config, a read-me…), so the folder goes too.
 * Throws for an LM Studio on another computer, and for a Brain that came with LM Studio itself.
 */
export async function brainFiles(baseUrl, id) {
  if (!onThisComputer(baseUrl)) throw httpError(400, 'LM Studio runs on another computer: delete the Brain there, in LM Studio.');
  const [all, root] = [await modelsOnDisk(), await modelsFolder()];
  const entry = all.find(m => m.modelKey === id);
  if (!entry?.path) throw httpError(404, 'LM Studio doesn\'t list that Brain any more.');
  const full = path.resolve(root, entry.path);
  const st = full.startsWith(root + path.sep) ? await fs.stat(full).catch(() => null) : null;
  if (!st) throw httpError(400, 'That Brain isn\'t in LM Studio\'s models folder (it came with LM Studio), so Prompt Maker leaves it alone.');
  if (st.isDirectory()) { // an MLX Brain: a folder of files
    const paths = await filesUnder(full);
    return { id, root, items: [{ role: 'The Brain', file: path.basename(full), bytes: await bytesOf(paths), paths, on: true, notes: [`A folder of ${paths.length} files`] }] };
  }
  const dir = path.dirname(full);
  const here = (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).filter(d => d.isFile() && /\.gguf$/i.test(d.name)).map(d => d.name);
  const split = path.basename(full).match(SPLIT);
  const own = split ? here.filter(n => n.match(SPLIT)?.[1] === split[1] && n.match(SPLIT)[3] === split[3]).sort() : [path.basename(full)];
  const items = [{ role: 'The Brain', file: path.basename(full), bytes: await bytesOf(own.map(n => path.join(dir, n))), paths: own.map(n => path.join(dir, n)), on: true, notes: own.length > 1 ? [`In ${own.length} parts`] : [] }];
  const rest = here.filter(n => !own.includes(n));
  const others = rest.filter(n => !COMPANION.test(n));
  for (const n of rest.filter(n => COMPANION.test(n))) {
    const p = path.join(dir, n);
    items.push({ role: 'What lets it see pictures', file: n, bytes: await bytesOf([p]), paths: [p], on: !others.length, notes: others.length ? [`Other Brains in its folder use it too (${others.length} ${others.length === 1 ? 'file' : 'files'})`] : [] });
  }
  // What else is in the folder, once no other Brain is (nor one still downloading): its own maker/Brain folder, never
  // LM Studio's models folder itself or a maker's.
  const known = new Set(items.flatMap(i => i.paths));
  const left = others.length || path.relative(root, dir).split(path.sep).length < 2 ? [] : (await filesUnder(dir)).filter(p => !known.has(p));
  if (left.length && !left.some(p => /\.(gguf|part|safetensors)$/i.test(p))) {
    items.push({ role: 'The rest of its folder', file: left.length === 1 ? path.basename(left[0]) : `${left.length} small files`, bytes: await bytesOf(left), paths: left, on: true, notes: left.length > 1 ? [left.slice(0, 4).map(p => path.basename(p)).join(', ') + (left.length > 4 ? '…' : '')] : [] });
  }
  return { id, root, items };
}

// Takes a Brain out of LM Studio's memory before its file goes (a file in use can't be deleted on Windows).
export async function unloadBrain(baseUrl, id) {
  const base = assertLocalUrl(baseUrl);
  const m = (await listLlms(base).catch(() => [])).find(x => x.id === id);
  if (!m?.loaded) return;
  for (const inst of m.instances || []) {
    await fetch(new URL('/api/v1/models/unload', base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ instance_id: inst }), signal: AbortSignal.timeout(60000) }).catch(() => {});
  }
  if (!m.instances?.length) await new Promise(r => execFile(lmsBin(), ['unload', id], { timeout: 60000, windowsHide: true }, () => r()));
}
