// The tests' ElevenLabs: the same addresses and answers as theirs (docs read on 31 December 2026), a tone for every
// sound, and a list of what was asked for. Nothing here goes online.
//   key "good-key-1234": a paid account; "free-key-1234": a free one; "limited-key-1": may not read the account;
//   "models-key-1": may not read the models.
//   "blocked-key-1": a free account they block. Words in a request that change the answer: "slow" (takes a while),
//   "no credits", "busy once", "like the beatles" (music), "hangs up" (no answer), "half" (cut off), "a page" (no sound),
//   "a fault" (a 504, as when their side breaks).
import http from 'node:http';

// Silence as a real MP3 (MPEG-1 layer III, 128 kbps, 44.1 kHz): players and ffmpeg read it. (With tone: see loud.)
const frame = () => { const b = Buffer.alloc(417); b.set([0xff, 0xfb, 0x90, 0xc4]); return b; };
export const mp3 = seconds => Buffer.concat(Array.from({ length: Math.max(2, Math.round(seconds * 44100 / 1152)) }, frame));

const VOICES = [
  ['rachel00000000000001', 'Rachel', 'female', 'young', 'american', 'narration', 'Calm and clear, close to the microphone'],
  ['george00000000000002', 'George', 'male', 'middle_aged', 'british', 'narration', 'Warm storyteller'],
  ['mimi0000000000000003', 'Mimi', 'female', 'young', 'swedish', 'characters', 'Playful and childlike'],
];
export function startMockElevenLabs(port, { sound = mp3 } = {}) {
  const base = `http://127.0.0.1:${port}`, asked = [], mine = new Map(VOICES.slice(0, 1).map(v => [v[0], v]));
  let used = 1200, made = 0, busy = 1;
  const voice = v => ({ voice_id: v[0], name: v[1], category: 'premade', description: v[6], labels: { gender: v[2], age: v[3], accent: v[4], use_case: v[5] }, preview_url: `${base}/samples/${v[0]}.mp3` });
  const shared = v => ({ public_owner_id: `owner${v[0]}`, voice_id: v[0], name: v[1], gender: v[2], age: v[3], accent: v[4], use_case: v[5], description: v[6], preview_url: `${base}/samples/${v[0]}.mp3`, rate: v[1] === 'George' ? 2 : 1 });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, base), chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null, key = req.headers['xi-api-key'] || '';
    asked.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, key: Boolean(key) });
    const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    const no = (status, code, message, more = {}) => json(status, { detail: { type: 'error', code, status: code, message, request_id: 'r1', ...more } });
    const audio = (seconds, cost) => { used += cost; made++; res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'character-cost': String(cost), 'request-id': `r${made}` }); res.end(sound(seconds, made)); };
    if (key === 'blocked-key-1') return no(401, 'detected_unusual_activity', 'Unusual activity detected. Free Tier usage disabled.');
    if (url.pathname.startsWith('/samples/')) { res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); return res.end(sound(1, 0)); }
    if (!['good-key-1234', 'free-key-1234', 'limited-key-1', 'models-key-1'].includes(key)) return no(401, 'invalid_api_key', 'Invalid API key');
    const words = String(body?.text || body?.prompt || '');
    if (/slow/i.test(words)) await new Promise(r => { const t = setTimeout(r, 2500); res.on('close', () => { clearTimeout(t); r(); }); });
    if (res.destroyed) return;
    if (/hangs up/i.test(words)) return req.socket.destroy();
    if (/a fault/i.test(words)) { res.writeHead(504); return res.end(); }
    if (/\bhalf\b/i.test(words)) { res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': 90000 }); return res.write(mp3(1), () => req.socket.destroy()); }
    if (/a page/i.test(words)) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(`<p>${'Busy. '.repeat(100)}</p>`); }
    if (/no credits/i.test(words)) return no(402, 'insufficient_credits', 'You have no credits left');
    if (/busy once/i.test(words) && busy-- > 0) return no(429, 'concurrent_limit_exceeded', 'Too many requests');
    if (url.pathname === '/v1/user/subscription') {
      if (key.startsWith('limited')) return no(401, 'missing_permissions', 'The API key you used is missing the permission user_read');
      return json(200, { tier: key.startsWith('free') ? 'free' : 'creator', status: 'active', character_count: used, character_limit: 100000, next_character_count_reset_unix: 1798761600, voice_slots_used: mine.size, voice_limit: 30 });
    }
    if (url.pathname === '/v1/models' && key.startsWith('models')) return no(401, 'missing_permissions', 'The API key you used is missing the permission models_read');
    if (url.pathname === '/v1/models') return json(200, [['eleven_v4', 100000, 1], ['eleven_multilingual_v2', 10000, 1], ['eleven_flash_v2_5', 40000, 0.5]].map(([model_id, n, x]) => ({ model_id, name: model_id, can_do_text_to_speech: true, maximum_text_length_per_request: n, model_rates: { character_cost_multiplier: x } })));
    if (url.pathname === '/v2/voices') return json(200, { voices: [...mine.values()].map(voice), has_more: false, next_page_token: null });
    if (url.pathname === '/v1/shared-voices') {
      const q = url.searchParams, has = (a, b) => !b || String(a).toLowerCase().includes(b.toLowerCase());
      return json(200, { voices: VOICES.filter(v => has(`${v[1]} ${v[6]}`, q.get('search')) && (!q.get('gender') || v[2] === q.get('gender')) && has(v[4], q.get('accent'))).map(shared), has_more: false });
    }
    let m = url.pathname.match(/^\/v1\/voices\/add\/([^/]+)\/([^/]+)$/);
    if (m) { const v = VOICES.find(x => x[0] === m[2]); if (!v) return no(404, 'voice_not_found', 'No such voice'); mine.set(v[0], v); return json(200, { voice_id: v[0] }); }
    if (url.pathname === '/v1/text-to-voice/design') {
      used += 100;
      return json(200, { text: body.text || 'The mornings here are quiet, and the light comes slowly over the water while the boats are still asleep in the harbor.', previews: [1, 2, 3].map(n => ({ generated_voice_id: `made${n}`, audio_base_64: sound(1 + n / 2, n).toString('base64'), media_type: 'audio/mpeg', duration_secs: 1 + n / 2 })) });
    }
    if (url.pathname === '/v1/text-to-voice') { const id = `kept${body.generated_voice_id}0000000`; mine.set(id, [id, body.voice_name, 'neutral', 'young', 'american', 'narration', body.voice_description]); return json(200, { voice_id: id }); }
    m = url.pathname.match(/^\/v1\/text-to-speech\/([^/]+)$/);
    if (url.searchParams.get('output_format') === 'mp3_44100_192' && !key.startsWith('good')) return no(403, 'feature_not_available', 'Not on this plan');
    if (m) return mine.has(m[1]) ? audio(Math.max(1, words.length / 15), Math.ceil(words.length * (body.model_id === 'eleven_flash_v2_5' ? 0.5 : 1) * (mine.get(m[1])[1] === 'George' ? 2 : 1))) : no(404, 'voice_not_found', 'No such voice');
    if (url.pathname === '/v1/sound-generation') return audio(body.duration_seconds || 4, 40);
    if (url.pathname === '/v1/music') {
      if (key.startsWith('free')) return no(403, 'paid_plan_required', 'Music needs a paid plan');
      if (/beatles/i.test(words)) return no(400, 'bad_prompt', 'Your prompt names an artist', { data: { prompt_suggestion: 'Warm sixties guitar pop with close harmonies' } });
      return audio((body.music_length_ms || 30000) / 1000, 300);
    }
    no(404, 'not_found', 'Not found');
  });
  return { asked, start: () => new Promise(r => server.listen(port, '127.0.0.1', r)), stop: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }), get used() { return used; } };
}
