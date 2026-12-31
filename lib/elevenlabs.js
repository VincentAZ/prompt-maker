// ElevenLabs: voices, sound effects and music made online, with your own account. Off until you add your key; after
// that only what a click asks for is sent. The key stays in the data folder and is never shown to the page.
//
// A request that makes something costs credits, so none is ever sent twice by itself: only an answer that says
// "busy, nothing was made" (429) is tried again.
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DATA_DIR, httpError, removeFile } from './store.js';

const API = () => (process.env.PROMPT_MAKER_ELEVENLABS || 'https://api.elevenlabs.io').replace(/\/+$/, ''); // (the tests' stand-in)
const FILE = () => path.join(DATA_DIR, 'elevenlabs.json'); // { key }: readable by you only
export const KEY_PAGE = 'https://elevenlabs.io/app/settings/api-keys';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clean = (s, max) => String(s ?? '').trim().slice(0, max);
const between = (value, low, high, fallback) => (Number.isFinite(Number(value)) && value !== '' && value !== null && value !== undefined ? Math.min(high, Math.max(low, Number(value))) : fallback);

let cachedKey; // undefined: not read yet
async function readKey() {
  if (cachedKey !== undefined) return cachedKey;
  const saved = await fs.readFile(FILE(), 'utf8').then(JSON.parse).catch(() => null);
  return (cachedKey = typeof saved?.key === 'string' && saved.key ? saved.key : null);
}
export const connected = async () => Boolean(await readKey());
let connection = 0; // another number for every account: an order goes on only with the account it was placed on
export const currentConnection = () => connection;

// ---------- asking ----------

const MAYBE = ' It may have made it, and charged for it, all the same: look in the history on their site before you try again.';
const SAYS = {
  invalid_api_key: [401, 'ElevenLabs doesn\'t know this key. Make a new one on their site and paste it on the Voices & sound page.'],
  missing_api_key: [401, 'ElevenLabs needs your key first: paste it on the Voices & sound page.'],
  insufficient_credits: [402, 'Not enough ElevenLabs credits left for this. Nothing was made.'],
  quota_exceeded: [402, 'Not enough ElevenLabs credits left for this. Nothing was made.'],
  insufficient_permissions: [403, 'Your ElevenLabs key isn\'t allowed to do this. On their site, give the key access to it (or make one with full access).'],
  missing_permissions: [403, 'Your ElevenLabs key isn\'t allowed to do this. On their site, give the key access to it (or make one with full access).'],
  feature_not_available: [403, 'Your ElevenLabs plan doesn\'t include this.'],
  subscription_required: [403, 'This needs a paid ElevenLabs plan.'],
  paid_plan_required: [403, 'This needs a paid ElevenLabs plan.'],
  detected_unusual_activity: [403, 'ElevenLabs has blocked free use from this connection. That often happens with a VPN. Turn the VPN off, or use a paid plan. Your key is fine.'],
  voice_not_found: [404, 'ElevenLabs no longer has this voice. Pick another one.'],
  voice_limit_reached: [409, 'Your ElevenLabs account has no room for another voice. Delete one on their site first.'],
  concurrent_limit_exceeded: [429, 'ElevenLabs is still busy with your other requests. Try again in a moment.'],
  rate_limit_exceeded: [429, 'ElevenLabs asks to slow down. Try again in a minute.'],
};
async function failure(res, making) {
  const body = await res.json().catch(() => null);
  const d = body?.detail && typeof body.detail === 'object' && !Array.isArray(body.detail) ? body.detail : {};
  const theirs = clean(Array.isArray(body?.detail) ? body.detail.map(x => x?.msg).filter(Boolean).join('. ') : d.message || (typeof body?.detail === 'string' ? body.detail : ''), 300);
  // (An answer we don't know is told in their words: "wrong key" or "no credits" is only said when it is so.)
  const byStatus = { 401: 'invalid_api_key', 402: 'insufficient_credits', 429: 'rate_limit_exceeded' }[res.status];
  const code = [d.code, d.status, d.type].find(c => SAYS[c]) || (byStatus && (!theirs || res.status === 429) ? byStatus : d.code || d.status || ''), known = SAYS[code];
  const suggestion = clean(d.data?.prompt_suggestion, 4000);
  const err = suggestion || /^bad_(prompt|composition_plan)$/.test(code)
    ? httpError(422, 'ElevenLabs won\'t make music from these words: they name an artist or a song, or use lyrics that belong to someone. Nothing was made.')
    : known ? httpError(known[0], known[1])
      // (A fault on their side can come after the sound was made.)
      : httpError(502, `ElevenLabs couldn't do this${theirs ? `: ${theirs}` : ` (it answered ${res.status}).${making && res.status >= 500 ? '' : ' Try again in a moment.'}`}${making && res.status >= 500 ? MAYBE : ''}`);
  err.code = code || String(res.status);
  if (suggestion) err.suggestion = suggestion;
  return err;
}

// (Not fetch: that gives up after five minutes without an answer, and a long piece of music may take longer.)
function send(url, { method, headers, body, signal }) {
  return new Promise((resolve, reject) => {
    let sent = false;
    const req = (url.protocol === 'https:' ? https : http).request(url, { method, agent: false, signal, headers: { ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) } }, res =>
      resolve(new Response([204, 205, 304].includes(res.statusCode) ? null : Readable.toWeb(res), { status: res.statusCode, headers: Object.entries(res.headers).filter(([, v]) => typeof v === 'string') })));
    req.on('finish', () => { sent = true; });
    req.on('error', err => reject(Object.assign(err, { sent })));
    req.end(body || undefined);
  });
}

// One request. making: it costs credits, so a lost connection says that it may have been made all the same. signal: no
// more requests (one that was sent is waited for: it is paid for). account: the connection the order was placed on.
async function ask(pathname, { method = 'GET', body = null, query = {}, signal = null, timeout = 30_000, making = false, key = null, account = null } = {}) {
  key ||= await readKey();
  if (!key) throw httpError(409, SAYS.missing_api_key[1]);
  const url = new URL(API() + pathname);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') for (const one of [v].flat()) url.searchParams.append(k, one);
  for (let turn = 0; ; turn++) {
    if (signal?.aborted) throw Object.assign(httpError(499, 'Stopped.'), { stopped: true });
    if (account !== null && account !== connection) throw httpError(409, 'The ElevenLabs account was changed, so the rest of this order wasn\'t made.');
    let res;
    try {
      res = await send(url, {
        method,
        headers: { 'xi-api-key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      const slow = /^(TimeoutError|AbortError)$/.test(err.name);
      throw httpError(502, `${slow ? 'ElevenLabs took too long to answer' : making && err.sent ? 'The connection to ElevenLabs broke' : 'Couldn\'t reach ElevenLabs. Check your internet connection'}.${making && err.sent ? MAYBE : ''}`);
    }
    if (res.ok) return res;
    const err = await failure(res, making);
    if (res.status === 429 && turn < 3 && !signal?.aborted) { await sleep(1500 * 2 ** turn); continue; }
    throw err;
  }
}
const json = async (...args) => (await ask(...args)).json().catch(() => { throw httpError(502, 'The answer from ElevenLabs couldn\'t be read. Try again in a moment.'); });

// What came back: the sound, and what it cost as far as they say.
async function sound(pathname, options) {
  const order = quality => ask(pathname, { method: 'POST', making: true, query: { output_format: `mp3_44100_${quality}` }, ...options });
  const best = await readPlan().then(p => p.paid && p.plan !== 'starter', () => false); // (the better quality comes with the bigger plans)
  // (A plan that turns out not to have it says so before anything is made.)
  const res = best ? await order(192).catch(err => { if (err.status === 403) return order(128); throw err; }) : await order(128);
  let bytes;
  try { bytes = Buffer.from(await res.arrayBuffer()); } catch (err) {
    throw httpError(502, 'The connection broke while the sound was coming in. It was made and is in the history on the ElevenLabs site.');
  }
  const seconds = mp3Seconds(bytes);
  if (!seconds) throw httpError(502, `ElevenLabs answered, but not with a sound.${MAYBE}`);
  plan = null; // the credits left have changed
  const cost = Number(res.headers.get('character-cost') ?? NaN);
  return { bytes, seconds, cost: Number.isFinite(cost) ? cost : null };
}

// How long an MP3 is, by counting its frames (so it needs no ffmpeg).
export function mp3Seconds(buf) {
  const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
  const V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  let at = 0, seconds = 0;
  if (buf.length > 10 && buf.toString('latin1', 0, 3) === 'ID3') at = 10 + ((buf[6] & 127) << 21 | (buf[7] & 127) << 14 | (buf[8] & 127) << 7 | buf[9] & 127);
  while (at + 4 <= buf.length) {
    const version = buf[at + 1] >> 3 & 3, layer = buf[at + 1] >> 1 & 3, bits = buf[at + 2] >> 4, rate = RATES[version]?.[buf[at + 2] >> 2 & 3];
    const kbps = (version === 3 ? V1 : V2)[bits];
    if (buf[at] !== 0xff || (buf[at + 1] & 0xe0) !== 0xe0 || layer !== 1 || !rate || !kbps) { at++; continue; }
    const samples = version === 3 ? 1152 : 576;
    at += Math.floor(samples / 8 * kbps * 1000 / rate) + (buf[at + 2] >> 1 & 1);
    if (at <= buf.length) seconds += samples / rate; // (one that is cut off isn't heard)
  }
  return Math.round(seconds * 100) / 100;
}

// ---------- the account ----------

let plan = null; // { at, value }
async function readPlan(key = null) {
  if (!key && plan && Date.now() - plan.at < 60_000) return plan.value;
  let value;
  try {
    const s = await json('/v1/user/subscription', { key });
    const used = Number(s.character_count) || 0, limit = Number(s.character_limit) || 0;
    value = {
      plan: clean(s.tier, 40), used, limit, left: Math.max(0, limit - used), more: Boolean(s.can_extend_character_limit),
      resets: s.next_character_count_reset_unix ? new Date(s.next_character_count_reset_unix * 1000).toISOString() : null,
      paid: Boolean(s.tier) && s.tier !== 'free', voices: Number(s.voice_slots_used) || 0, voiceLimit: Number(s.voice_limit) || 0,
    };
  } catch (err) {
    // A key that may only make sounds can't read the account: it works, only the credits can't be shown.
    if (!['insufficient_permissions', 'missing_permissions'].includes(err.code)) throw err;
    await json('/v2/voices', { query: { page_size: 1 }, key }).catch(e => { if (e.code === 'invalid_api_key') throw e; });
    value = { plan: '', used: null, limit: null, left: null, resets: null, paid: null };
  }
  if (!key) plan = { at: Date.now(), value };
  return value;
}

export async function status() {
  const key = await readKey();
  if (!key) return { connected: false, keyPage: KEY_PAGE };
  const base = { connected: true, keyHint: key.length > 8 ? `…${key.slice(-4)}` : '…', keyPage: KEY_PAGE };
  try { const ways = await speechModels(); return { ...base, ...(await readPlan()), models: ways, ...(ways.unread ? { waysUnread: true } : {}) }; } catch (err) { return { ...base, error: err.message, badKey: err.code === 'invalid_api_key', models: [] }; }
}
// Keeps the key once ElevenLabs has said that it works.
export async function connect(raw) {
  const key = clean(raw, 200).replace(/\s+/g, '');
  if (!key) throw httpError(400, 'Paste your ElevenLabs key.');
  if (!/^[\x21-\x7e]+$/.test(key)) throw httpError(400, 'That doesn\'t look like a key. Copy it once more from the ElevenLabs site.');
  await readPlan(key);
  await fs.writeFile(FILE(), `${JSON.stringify({ key })}\n`, { mode: 0o600 });
  await fs.chmod(FILE(), 0o600).catch(() => {});
  cachedKey = key; plan = null; models = null; connection++;
  return status();
}
export async function disconnect() {
  await removeFile(FILE());
  cachedKey = null; plan = null; models = null; connection++;
  return status();
}

// ---------- speech ----------

// The three choices people make, best first, as far as the account has them. (speed: it can be told how fast to speak.)
const WAYS = [
  { id: 'eleven_v4', name: 'Most natural', note: 'The most feeling, and it follows directions like [whispers]', tags: true },
  { id: 'eleven_v3', name: 'Dramatic', note: 'Lots of feeling, follows directions like [whispers]', tags: true },
  { id: 'eleven_multilingual_v2', name: 'Steady', note: 'Sounds the same from line to line, and you set its speed: good for long narration', tags: false, speed: true },
  { id: 'eleven_flash_v2_5', name: 'Quick', note: 'Costs about half, and you set its speed', tags: false, speed: true },
];
let models = null;
async function speechModels() {
  if (models && Date.now() - models.at < 3600_000) return models.list;
  const all = await json('/v1/models').catch(() => null);
  if (!Array.isArray(all) && models) return models.list; // (can't be asked now: as it was)
  const have = Array.isArray(all) ? new Map(all.filter(m => m?.can_do_text_to_speech).map(m => [m.model_id, m])) : null;
  const list = WAYS.filter(w => (have ? have.has(w.id) : w.id === 'eleven_multilingual_v2')).map(w => ({
    ...w, most: Math.min(10_000, Number(have?.get(w.id)?.maximum_text_length_per_request) || 5000), rate: Number(have?.get(w.id)?.model_rates?.character_cost_multiplier) || null,
  }));
  if (have) models = { at: Date.now(), list };
  else list.unread = true; // (a key that may not read them)
  return list;
}

// calm: 0 (expressive) to 1 (steady).
export async function speak({ voiceId, text, model, calm, speed, seed, signal, account }) {
  const list = await speechModels(), wanted = WAYS.find(w => w.id === model);
  // (Never another way of speaking than the one whose price was shown.)
  const way = list.find(m => m.id === model) || (wanted && !models ? { ...wanted, most: 5000 } : null) || (model ? null : list[0]);
  if (!way && model) throw httpError(409, `“${wanted?.name || 'This way of speaking'}” isn't available on your ElevenLabs account now. Pick another one. Nothing was made.`);
  if (!way) throw httpError(502, 'Your ElevenLabs account has no speech model Prompt Maker can use.');
  if (!way.tags) text = text.replace(/\s*\[[a-z][a-z ,'-]{1,40}\]\s*/gi, ' ').trim(); // (it would read the directions out loud)
  if (!text) throw httpError(400, 'Write what it should say.');
  if (text.length > way.most) throw httpError(400, `That's ${text.length.toLocaleString('en')} characters; “${way.name}” takes ${way.most.toLocaleString('en')} at a time. Split it in parts.`);
  const r = await sound(`/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
    timeout: 180_000, signal, account,
    body: { text, model_id: way.id, voice_settings: { stability: between(calm, 0, 1, .5), ...(way.speed ? { speed: between(speed, .7, 1.2, 1) } : {}) }, ...(Number.isInteger(seed) ? { seed } : {}) },
  });
  return { ...r, model: way.id };
}

export async function effect({ text, seconds, loop, follow, signal, account }) {
  const r = await sound('/v1/sound-generation', {
    timeout: 180_000, signal, account,
    body: { text, model_id: 'eleven_text_to_sound_v3', loop: Boolean(loop), prompt_influence: between(follow, 0, 1, .3), ...(seconds ? { duration_seconds: between(seconds, .5, 30, null) } : {}) },
  });
  return { ...r, model: 'eleven_text_to_sound_v3' };
}

export async function music({ text, seconds, instrumental, signal, account }) {
  const r = await sound('/v1/music', {
    timeout: 900_000, signal, account,
    body: { prompt: text, model_id: 'music_v2_5', force_instrumental: Boolean(instrumental), ...(seconds ? { music_length_ms: Math.round(between(seconds, 3, 600, 30) * 1000) } : {}) },
  });
  return { ...r, model: 'music_v2_5' };
}

// ---------- voices ----------

const previews = new Map(); // voice id → the address of its sample (the page gets it from here: it never goes online itself)
const label = v => clean(v, 60).replace(/_/g, ' ');
function shown(v, from) {
  if (typeof v.preview_url === 'string' && v.preview_url) previews.set(v.voice_id, v.preview_url);
  if (previews.size > 2000) previews.delete(previews.keys().next().value);
  const l = v.labels || {};
  return {
    id: v.voice_id, from, owner: v.public_owner_id || '', name: clean(v.name, 80), description: clean(v.description, 400),
    about: [v.gender || l.gender, v.age || l.age, v.accent || l.accent, v.language || l.language, v.use_case || l.use_case, v.descriptive || l.descriptive].filter(Boolean).map(label),
    // (Its maker's own price: so many times the credits, or dollars for a thousand of them.)
    sample: Boolean(v.preview_url), ...(Number(v.rate ?? v.sharing?.rate) > 1 ? { rate: Number(v.rate ?? v.sharing.rate) } : {}), ...(Number(v.fiat_rate ?? v.sharing?.fiat_rate) > 0 ? { dollars: Number(v.fiat_rate ?? v.sharing.fiat_rate) } : {}),
  };
}
// mine: the voices in the account; else everyone's, from their library. page: '' first, then what the last answer gave.
export async function findVoices({ mine, search, gender, age, accent, language, use, page }) {
  const common = { page_size: 24, search: clean(search, 100), gender: clean(gender, 30), age: clean(age, 30), accent: clean(accent, 40), language: clean(language, 10) };
  if (mine) {
    const r = await json('/v2/voices', { query: { ...common, use_cases: clean(use, 40), next_page_token: clean(page, 500), include_total_count: false } });
    return { voices: (r.voices || []).map(v => shown(v, 'mine')), next: r.has_more ? r.next_page_token || '' : '' };
  }
  const n = Math.max(0, Math.floor(Number(page) || 0));
  const r = await json('/v1/shared-voices', { query: { ...common, use_cases: clean(use, 40), page: n, sort: common.search ? '' : 'trending' } });
  return { voices: (r.voices || []).map(v => shown(v, 'library')), next: r.has_more ? String(n + 1) : '' };
}
const mostSample = 6_000_000;
export async function sampleOf(voiceId) {
  let url = previews.get(voiceId);
  if (!url) { // (after a restart)
    const r = await json('/v2/voices', { query: { voice_ids: voiceId, page_size: 1 } }).catch(() => null);
    url = r?.voices?.[0]?.preview_url;
  }
  if (!url) throw httpError(404, 'This voice has no sample to hear.');
  const at = new URL(url), test = Boolean(process.env.PROMPT_MAKER_ELEVENLABS) && at.origin === new URL(API()).origin;
  if (at.protocol !== 'https:' && !test) throw httpError(502, 'This sample can\'t be played.');
  const res = await fetch(at, { signal: AbortSignal.timeout(20_000) }).catch(() => null); // (no key: samples are open to everyone)
  if (!res?.ok || Number(res.headers.get('content-length')) > mostSample) throw httpError(502, 'Couldn\'t fetch this sample. Try again in a moment.');
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > mostSample) throw httpError(502, 'This sample is too big.');
  return bytes;
}
// A voice from their library joins the account (that's what lets it speak); one already there is used as it is.
export async function takeVoice({ id, owner, name }) {
  if (!/^[\w-]{4,80}$/.test(String(id || ''))) throw httpError(400, 'Pick a voice.');
  if (!owner) return id;
  if (!/^[\w-]{4,120}$/.test(String(owner))) throw httpError(400, 'Pick a voice.');
  const r = await json(`/v1/voices/add/${owner}/${id}`, { method: 'POST', body: { new_name: clean(name, 80) || 'Voice' } });
  plan = null;
  return r.voice_id || id;
}
// Three voices made from a description, to choose from.
export async function designVoices({ description, text, account }) {
  const say = clean(text, 1000);
  const r = await json('/v1/text-to-voice/design', { method: 'POST', making: true, timeout: 180_000, account, body: { voice_description: description, model_id: 'eleven_ttv_v3', ...(say.length >= 100 ? { text: say } : { auto_generate_text: true }) } });
  plan = null;
  const made = (r.previews || []).filter(p => p?.generated_voice_id && p.audio_base_64).map(p => ({ id: p.generated_voice_id, bytes: Buffer.from(p.audio_base_64, 'base64') }));
  if (!made.length) throw httpError(502, 'ElevenLabs made no voice from this. Describe it another way.');
  return { text: clean(r.text, 1000), voices: made.map(v => ({ ...v, seconds: mp3Seconds(v.bytes) })) };
}
export async function keepDesigned({ id, name, description }) {
  const r = await json('/v1/text-to-voice', { method: 'POST', body: { voice_name: clean(name, 80), voice_description: clean(description, 1000).padEnd(20, '.'), generated_voice_id: id } });
  plan = null;
  if (!r.voice_id) throw httpError(502, 'ElevenLabs didn\'t keep the voice. Try again.');
  return r.voice_id;
}
