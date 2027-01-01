// Your sounds: every spoken line, sound effect and piece of music you made, kept in sounds.json with its file in
// sounds/. Making one runs here on the server, so a page that is closed or reloaded doesn't lose what was paid for.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from './store.js';
import * as eleven from './elevenlabs.js';
import * as voice from './voice.js';
import * as videotools from './videotools.js';

const { httpError } = store;
export const KINDS = ['speech', 'effect', 'music'];
export const SOUND_FILE = /^[a-f0-9]{16}\.(mp3|wav)$/;
const MOST_TAKES = { speech: 4, effect: 4, music: 2 };
const MOST_TEXT = { speech: 10_000, effect: 1000, music: 4000 };
const clean = (s, max) => String(s ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);
const fileName = ext => `${crypto.randomBytes(8).toString('hex')}.${ext}`;
const exists = p => fs.access(p).then(() => true, () => false);

async function read() {
  const list = await store.readJson(store.SOUNDS_FILE, []);
  return Array.isArray(list) ? list : [];
}
export async function list() {
  const all = await read(), here = [];
  for (const s of all) if (SOUND_FILE.test(s.file) && await exists(path.join(store.SOUNDS_DIR, s.file))) here.push(s);
  return here;
}
export async function filePath(file) {
  if (!SOUND_FILE.test(String(file || ''))) return null;
  const p = path.join(store.SOUNDS_DIR, file);
  return await exists(p) ? p : null;
}
// Keeps one, in the file its order named (see "orders"). What was paid for is never thrown away: only Delete everything
// (since: it ran while this was being made) does that.
async function add(entry, bytes, file, since) {
  const target = path.join(store.SOUNDS_DIR, file), tmp = `${target}.tmp`;
  try {
    await fs.mkdir(store.SOUNDS_DIR, { recursive: true });
    await fs.writeFile(tmp, bytes);
    await fs.rename(tmp, target); // (a file with this name is always whole)
  } catch (err) {
    await store.removeFile(tmp).catch(() => {});
    throw httpError(507, `It was made, but it couldn't be saved on this computer: ${err.message}.${entry.by === 'elevenlabs' ? ' It is in the history on the ElevenLabs site.' : ''}`);
  }
  return store.locked(async () => {
    if (store.timesErased() !== since) { await store.removeFile(target).catch(() => {}); throw httpError(410, 'Everything was deleted while this was being made, so it wasn\'t kept.'); }
    const s = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), star: false, ...entry, file };
    try { await store.writeJson(store.SOUNDS_FILE, [s, ...await read()]); } catch (err) {
      throw Object.assign(httpError(507, `It was made and its file is saved, but your list of sounds couldn't be: ${err.message}. Restart Prompt Maker once that is solved, and it is there.`), { keep: true });
    }
    return s;
  });
}
// A file of your own (a song, a recording), as one of your sounds: name is what it is called, kind what it is.
const MOST_FILE = 300 * 1024 * 1024;
export async function addFile(stream, { name, kind }) {
  await fs.mkdir(store.SOUNDS_DIR, { recursive: true });
  const since = store.timesErased(), from = path.join(store.SOUNDS_DIR, `own-${crypto.randomUUID()}.tmp`), made = `${from}.mp3.tmp`, called = clean(name, 200);
  try {
    const out = await fs.open(from, 'w');
    let size = 0;
    try {
      for await (const chunk of stream) {
        if ((size += chunk.length) > MOST_FILE) throw httpError(413, 'That file is too big (over 300 MB).');
        await out.write(chunk);
      }
    } finally { await out.close(); }
    if (!size) throw httpError(400, 'That file is empty.');
    const ffmpeg = await videotools.hasFfmpeg();
    if (ffmpeg) await videotools.toMp3(from, made).catch(() => { throw httpError(400, `“${called}” has no sound that can be read. Use an MP3, WAV, M4A, OGG or FLAC file, or a video with sound.`); });
    const bytes = await fs.readFile(ffmpeg ? made : from), wav = bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE', seconds = wav ? wavSeconds(bytes) : eleven.mp3Seconds(bytes);
    if (seconds < 0.05) throw httpError(400, ffmpeg ? `“${called}” has no sound in it.` : 'Without ffmpeg only MP3 and WAV files can be added. Settings → Services sets it up.');
    const title = called.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_\s]+/g, ' ').trim().slice(0, 120) || 'My sound';
    return await add({ kind: KINDS.includes(kind) ? kind : seconds > 20 ? 'music' : 'effect', title, text: '', seconds, group: crypto.randomUUID(), take: 1, takes: 1, model: '', by: 'you', cost: null, options: {} }, bytes, fileName(wav ? 'wav' : 'mp3'), since);
  } finally { for (const f of [from, made]) await store.removeFile(f).catch(() => {}); }
}
export const change = (id, { title, star, kind }) => store.locked(async () => {
  const all = await read(), s = all.find(x => x.id === id);
  if (!s) throw httpError(404, 'This sound is no longer here.');
  if (title !== undefined) s.title = clean(title, 120).replace(/\s+/g, ' ') || s.title;
  if (star !== undefined) s.star = Boolean(star);
  if (kind !== undefined && s.by === 'you' && KINDS.includes(kind)) s.kind = kind; // (only you know what your own file is)
  await store.writeJson(store.SOUNDS_FILE, all, { forget: title !== undefined });
  return s;
});
// aside: into Recently deleted, for a month (it may have been paid for).
export const remove = (id, { aside = true } = {}) => store.locked(async () => {
  const all = await read(), s = all.find(x => x.id === id);
  if (!s) return null;
  if (aside) await store.addDeleted({ kind: 'sound', sound: s });
  else await store.removeFile(path.join(store.SOUNDS_DIR, s.file)); // (first: a file without its line in the list comes back, see recover)
  await store.writeJson(store.SOUNDS_FILE, all.filter(x => x !== s), { forget: true });
  return s;
});

// ---------- orders ----------
// What is being made online is written down before it is asked for: { id, kind, title, text, options, voice, total,
// files, startedAt }, with the names its files will get. When Prompt Maker is closed halfway, the next start puts back
// what had come in, and says what may have been paid for without getting here.
const readOrders = async () => { const list = await store.readJson(store.SOUND_ORDERS_FILE, []); return Array.isArray(list) ? list : []; };
const changeOrders = how => store.locked(async () => store.writeJson(store.SOUND_ORDERS_FILE, how(await readOrders()), { forget: true }));
const writeDown = order => changeOrders(all => [order, ...all]);
const crossOff = id => changeOrders(all => all.filter(o => o.id !== id));
const LOST = 'Prompt Maker was closed while this was being made. It may have been made, and cost credits, all the same: look in the history on the ElevenLabs site before you make it again.';

const wavSeconds = b => (b.toString('latin1', 0, 4) === 'RIFF' && b.length > 44 ? Math.round((b.length - 44) / (b.readUInt32LE(28) || Infinity) * 100) / 100 : 0);
// When the app starts: a file that is in no list goes back among your sounds, never away.
export async function recover() {
  await store.locked(async () => {
    const list = await read(), orders = await readOrders(), known = new Set([...list, ...(await store.deletedNow()).flatMap(t => (t.sound ? [t.sound] : []))].map(s => s.file)), back = [];
    for (const name of await fs.readdir(store.SOUNDS_DIR).catch(() => [])) {
      if (name.endsWith('.tmp')) await store.removeFile(path.join(store.SOUNDS_DIR, name));
      if (!SOUND_FILE.test(name) || known.has(name)) continue;
      const at = path.join(store.SOUNDS_DIR, name), bytes = await fs.readFile(at), seconds = name.endsWith('.mp3') ? eleven.mp3Seconds(bytes) : wavSeconds(bytes), o = orders.find(x => x.files?.includes(name));
      if (!seconds) continue;
      back.push({
        id: crypto.randomUUID(), createdAt: (await fs.stat(at)).mtime.toISOString(), star: false, kind: o?.kind || 'effect', title: o?.title || 'Recovered sound', text: o?.text || '', seconds,
        group: o?.id || crypto.randomUUID(), take: o ? o.files.indexOf(name) + 1 : 1, takes: o?.total || 1, model: '', by: name.endsWith('.wav') ? 'local' : 'elevenlabs', cost: null, ...(o?.voice ? { voice: o.voice } : {}), options: o?.options || {}, file: name,
      });
    }
    if (back.length) await store.writeJson(store.SOUNDS_FILE, [...back, ...list].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
    const here = new Set([...list, ...back].map(s => s.file)), lost = orders.filter(o => !o.files?.length || o.files.some(f => !here.has(f)));
    if (lost.length !== orders.length) await store.writeJson(store.SOUND_ORDERS_FILE, lost, { forget: true });
    for (const o of lost) jobs.set(o.id, { id: o.id, kind: o.kind, title: o.title, voice: o.voice?.name || '', total: o.total, made: [], state: 'error', error: LOST, startedAt: o.startedAt });
  });
}

// ---------- making ----------

const jobs = new Map(); // id → { id, kind, title, total, made: [], state: making|done|error|stopped, stopping, error, suggestion }
const open = job => { const { abort, ...rest } = job; return rest; };
export const making = () => [...jobs.values()].map(open);
export const busy = () => [...jobs.values()].some(j => j.state === 'making') || saying.size > 0 || Boolean(designing);
// ■ Stop: no more takes. The one that is on its way was ordered already, so it is waited for and kept. On one that
// ended: its message goes.
export async function dismiss(id) {
  const job = jobs.get(id);
  if (job?.state === 'making') { job.stopping = true; job.abort.abort(); return open(job); }
  if (job?.state === 'error') await crossOff(id);
  jobs.delete(id);
  return null;
}
export function stopAll() { for (const job of jobs.values()) job.abort?.abort(); jobs.clear(); } // (Delete everything: what still comes in isn't kept)

const titleOf = text => { const t = text.replace(/\[[^\]]{1,40}\]/g, ' ').replace(/\s+/g, ' ').trim() || text; return t.length > 60 ? `${t.slice(0, 59).trimEnd()}…` : t; };

// body: { kind, text, takes, … }. key: made by the page at the click. The same click sent twice, or a second click right
// after the first, makes one order.
const placed = new Map(); // key or order → { at, job, said }
const words = s => String(s || '').replace(/\s+/g, ' ').trim();
export function make(settings, body) {
  const id = /^[a-f0-9-]{36}$/.test(String(body.key || '')) ? body.key : crypto.randomUUID(), { key, ...order } = body, same = JSON.stringify(order);
  const now = Date.now();
  for (const [k, p] of placed) if (now - p.at > (k === p.id ? 3600_000 : 3000)) placed.delete(k);
  const had = placed.get(id) || placed.get(same);
  if (had) return had.job.then(j => (jobs.has(j.id) ? open(jobs.get(j.id)) : j));
  const p = { id, at: now, said: body.kind === 'speech' ? `${body.voice} ${words(body.text)}` : '', job: begin(settings, body, id) };
  placed.set(id, p); placed.set(same, p);
  p.job.catch(() => { placed.delete(id); placed.delete(same); }); // (nothing was ordered: the next click tries again)
  return p.job;
}
async function begin(settings, body, id) {
  const kind = KINDS.includes(body.kind) ? body.kind : null;
  if (!kind) throw httpError(400, 'What should be made?');
  const who = kind === 'speech' ? await voice.findVoice(body.voice) : null;
  if (kind === 'speech' && !who) throw httpError(400, 'Pick a voice.');
  const online = kind !== 'speech' || who.source === 'elevenlabs', most = online ? MOST_TEXT[kind] : 600;
  const text = clean(body.text, most + 1);
  if (!text) throw httpError(400, { speech: 'Write what it should say.', effect: 'Describe the sound.', music: 'Describe the music.' }[kind]);
  if (text.length > most) throw httpError(400, `That's too long: ${most.toLocaleString('en')} characters is the most. Make it in parts.`);
  if (online && !(await eleven.connected())) throw httpError(409, 'Connect ElevenLabs first: paste your key on the Voices & sound page.');
  const total = Math.min(MOST_TAKES[kind], Math.max(1, Math.floor(Number(body.takes) || 1)));
  const options = {
    speech: { model: clean(body.model, 60), calm: body.calm, speed: body.speed },
    effect: { seconds: Number(body.seconds) || null, loop: Boolean(body.loop), follow: body.follow },
    music: { seconds: Number(body.seconds) || null, instrumental: body.instrumental !== false },
  }[kind];
  const since = store.timesErased(), account = eleven.currentConnection(), title = titleOf(text), startedAt = new Date().toISOString(), said = who ? { id: who.id, name: who.name } : null;
  const files = Array.from({ length: total }, () => fileName(online ? 'mp3' : 'wav'));
  if (online) await writeDown({ id, kind, title, text, options, ...(said ? { voice: said } : {}), total, files, startedAt }); // (not on paper: not ordered)
  const job = { id, kind, title, voice: said?.name || '', total, made: [], state: 'making', error: '', startedAt, abort: new AbortController() }, { signal } = job.abort;
  jobs.set(id, job);
  const one = async n => {
    let r;
    if (!online) {
      const spoken = await voice.say(settings, { voice: who.id, text, seconds: true }), from = await voice.clipPath(spoken.file);
      r = { bytes: await fs.readFile(from), seconds: spoken.seconds, cost: null, model: '' };
      await store.removeFile(from).catch(() => {});
    } else if (kind === 'speech') r = await eleven.speak({ ...options, voiceId: who.voiceId, text, signal, account });
    else r = await eleven[kind === 'effect' ? 'effect' : 'music']({ ...options, text, signal, account });
    const s = await add({ kind, title, text, seconds: r.seconds, group: id, take: n + 1, takes: total, model: r.model, by: online ? 'elevenlabs' : 'local', cost: r.cost, ...(said ? { voice: said } : {}), options }, r.bytes, files[n], since);
    job.made.push(s.id);
  };
  (async () => {
    let keep = false;
    try {
      // One after another: music and big orders hit an account's limits otherwise, and Stop then saves the rest.
      for (let n = 0; n < total && !signal.aborted; n++) await one(n);
      job.state = signal.aborted && job.made.length < total ? 'stopped' : 'done';
    } catch (err) {
      ({ keep = false } = err);
      if (err.stopped) { job.state = 'stopped'; return; }
      job.state = 'error';
      job.error = job.made.length ? `${job.made.length} of ${total} are ready. The next one: ${err.message}` : err.message;
      if (err.suggestion) job.suggestion = err.suggestion;
    } finally {
      if (online && !keep) await crossOff(id).catch(err => console.warn(`Couldn't cross off an order: ${err.message}`));
      setTimeout(() => { if (jobs.get(id) === job) jobs.delete(id); }, job.state === 'error' ? 3600_000 : 60_000).unref();
    }
  })();
  return open(job);
}

// ---------- a line for a video ----------

const same = words;
const saying = new Map(); // voice and words → the take, being looked for or made: whoever asks for the same waits for it
// The words said in a voice, as a sound file a video model follows: { file, seconds, voice }. In an ElevenLabs voice
// the same words are never paid for twice: the take there is already (your ⭐ first, else the newest) is used.
export async function sayLine(settings, { voice: which, text, language }) {
  const who = await voice.findVoice(which);
  if (who?.source !== 'elevenlabs') return voice.say(settings, { voice: which, text, language });
  const line = same(text).slice(0, 600);
  if (!line) throw httpError(400, 'Give it a line to say.');
  if (!(await videotools.hasFfmpeg())) throw httpError(400, 'An ElevenLabs voice on a video needs ffmpeg on this computer (Settings → Services). Nothing was made.');
  const key = `${who.id} ${line}`;
  if (!saying.has(key)) saying.set(key, takeOf(who, line).finally(() => saying.delete(key)));
  const take = await saying.get(key);
  await fs.mkdir(voice.CLIPS_DIR, { recursive: true });
  const file = voice.clipName();
  await videotools.toWav(path.join(store.SOUNDS_DIR, take.file), path.join(voice.CLIPS_DIR, file));
  return { file, seconds: take.seconds, voice: { id: who.id, name: who.name }, sound: take.id };
}
// A line as one of your sounds: the one that is there when that voice said it before (the one with a star first), else it is
// made now and kept. Also when the Voices page is making the same one this minute: nothing is paid for twice.
const keeping = new Map();
// again: you want it said once more, so the ones that are there don't count, and the new one is the one that is used; order:
// its own number (the same one after a restart finds what it made, and is never paid for twice). signal: nothing is ordered
// any more after Stop. What was ordered already is waited for, and kept.
export async function lineFor(settings, { voice: which, text }, { again = false, order: mine = crypto.randomUUID(), signal = null } = {}) {
  const stopped = () => { if (signal?.aborted) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' }); };
  const who = await voice.findVoice(which), line = same(text);
  if (!who) throw httpError(404, 'That voice is no longer here. Pick another one.');
  if (!line) throw httpError(400, 'Give it a line to say.');
  if (line.length > 600) throw httpError(400, 'That line is too long: 600 letters is the most. Say it in two scenes.');
  if (again) {
    const made = (await list()).find(s => s.group === mine);
    if (made) return made;
    if (jobs.get(mine)?.state === 'error' && jobs.get(mine).error === LOST) { await dismiss(mine); throw httpError(409, `${LOST} Asked for once more, it is made again.`); }
  }
  const key = `${who.id} ${line}`, owner = !keeping.has(key);
  if (owner) keeping.set(key, (async () => {
    for (const p of placed.values()) if (p.said === `${which} ${line}` || p.said === `${who.id} ${line}`) await p.job.then(j => over(j.id), () => {}); // (the Voices page is making it this moment)
    const order = (await readOrders()).find(o => o.kind === 'speech' && o.voice?.id === who.id && same(o.text) === line && jobs.get(o.id)?.state === 'making');
    if (order) await over(order.id);
    const takes = await takesOf(who, line), there = takes.find(s => s.star) || takes[0];
    if (there && !again) return there;
    if (there) {
      const made = await said(mine);
      if (there.star) await change(made.id, { star: true }); // (the newest with a star is the one that is used)
      return made;
    }
    if (who.source === 'elevenlabs') { stopped(); if (!saying.has(key)) saying.set(key, takeOf(who, line, signal).finally(() => saying.delete(key))); return saying.get(key); }
    return said(crypto.randomUUID());
  })().finally(() => keeping.delete(key)));
  try { return await keeping.get(key); } catch (err) {
    if ((err.name === 'AbortError' || err.stopped) && !owner && !signal?.aborted) return lineFor(settings, { voice: which, text }, { again, order: mine, signal }); // (somebody else stopped it, not you)
    if (err.stopped) err.name = 'AbortError';
    throw err;
  }
  async function said(id) {
    stopped();
    const job = await make(settings, { kind: 'speech', voice: who.id, text: line, takes: 1, key: id }), stop = () => { dismiss(job.id).catch(() => {}); };
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
    try {
      const done = await over(job.id), made = (await list()).find(s => s.group === id || done?.made.includes(s.id));
      if (made) return made;
      stopped();
      throw httpError(502, done?.error || 'The line couldn’t be said.');
    } finally { signal?.removeEventListener('abort', stop); }
  }
}
async function over(id) {
  for (let job; (job = jobs.get(id)); await new Promise(r => setTimeout(r, 200))) if (job.state !== 'making') return job;
  return null;
}
// One of your sounds as the recording a clip follows: a copy of its own, with silence after it until the scene is over (hold).
export async function clipOf(id, hold = 0) {
  const s = (await list()).find(x => x.id === id && x.kind === 'speech');
  if (!s) throw httpError(404, 'The recording of this line is no longer here. Say it again.');
  if (!(await videotools.hasFfmpeg())) throw httpError(400, 'A line in a clip needs ffmpeg on this computer (Settings → Services).');
  await fs.mkdir(voice.CLIPS_DIR, { recursive: true });
  const file = voice.clipName();
  await videotools.toWav(path.join(store.SOUNDS_DIR, s.file), path.join(voice.CLIPS_DIR, file), { pad: hold > s.seconds ? hold : 0 });
  return { file, seconds: s.seconds, voice: s.voice || null, text: s.text };
}
export const takesOf = async (who, text) => (await list()).filter(s => s.kind === 'speech' && s.voice?.id === who.id && same(s.text) === same(text).slice(0, 600));
async function takeOf(who, line, signal = null) {
  const takes = await takesOf(who, line), there = takes.find(s => s.star) || takes[0];
  if (there) return there;
  // (The same line was on its way when the app was closed. That is said once, before it is paid for again.)
  const lost = (await readOrders()).find(o => o.kind === 'speech' && o.voice?.id === who.id && same(o.text).slice(0, 600) === line && jobs.get(o.id)?.state === 'error');
  if (lost) { await dismiss(lost.id); throw httpError(409, `${LOST} Asked for once more, it is made again.`); }
  const since = store.timesErased(), account = eleven.currentConnection(), id = crypto.randomUUID(), file = fileName('mp3'), said = { id: who.id, name: who.name }, title = titleOf(line);
  await writeDown({ id, kind: 'speech', title, text: line, options: {}, voice: said, total: 1, files: [file], startedAt: new Date().toISOString() });
  let keep = false;
  try {
    const r = await eleven.speak({ voiceId: who.voiceId, text: line, account, signal });
    return await add({ kind: 'speech', title, text: line, seconds: r.seconds, group: id, take: 1, takes: 1, model: r.model, by: 'elevenlabs', cost: r.cost, voice: said, options: {} }, r.bytes, file, since);
  } catch (err) { ({ keep = false } = err); throw err; } finally { if (!keep) await crossOff(id).catch(err => console.warn(`Couldn't cross off an order: ${err.message}`)); }
}

// ---------- a voice from a description ----------
// The last ones made stay (they were paid for), so a reload or a second try doesn't lose them:
// [{ id, at, description, text, voices: [{ id, file, seconds, kept }] }], newest first.
let designing = null; // { description, promise }
const MOST_DESIGNS = 6;
const readDesigns = async () => { const list = await store.readJson(store.VOICE_DESIGNS_FILE, []); return Array.isArray(list) ? list : []; };
export const voiceDesigns = async () => ({ making: designing?.description || '', designs: await readDesigns() });
export function designVoices({ description: words, text }) {
  const description = clean(words, 1000);
  if (description.length < 20) throw httpError(400, 'Describe the voice in a few more words: who, what age, how they speak.');
  if (designing?.description === description) return designing.promise;
  if (designing) throw httpError(409, 'Three voices are being made already. Wait for them first.');
  const id = crypto.randomUUID(), since = store.timesErased();
  const promise = (async () => {
    await writeDown({ id, kind: 'voice', title: titleOf(description), text: description, options: {}, total: 1, files: [], startedAt: new Date().toISOString() });
    try {
      const made = await eleven.designVoices({ description, text, account: eleven.currentConnection() });
      const voices = await Promise.all(made.voices.map(async v => ({ id: v.id, seconds: v.seconds, file: await voice.saveClip(v.bytes, 'mp3') })));
      await store.locked(async () => {
        if (store.timesErased() !== since) {
          for (const v of voices) await store.removeFile(path.join(voice.CLIPS_DIR, v.file)).catch(() => {});
          throw httpError(410, 'Everything was deleted while this was being made, so it wasn\'t kept.');
        }
        await store.writeJson(store.VOICE_DESIGNS_FILE, [{ id, at: new Date().toISOString(), description, text: made.text, voices }, ...await readDesigns()].slice(0, MOST_DESIGNS));
      });
    } finally { await crossOff(id).catch(() => {}); }
  })().finally(() => { designing = null; });
  designing = { description, promise };
  return promise;
}
export const designKept = (id, name) => store.locked(async () => store.writeJson(store.VOICE_DESIGNS_FILE, (await readDesigns()).map(d => ({ ...d, voices: d.voices.map(v => (v.id === id ? { ...v, kept: name } : v)) }))));
