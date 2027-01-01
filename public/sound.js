// Voices & sound: speech, sound effects and music, and every one you made. Speech comes from the voices on this
// computer or, like the effects and the music, from your own ElevenLabs account. The server makes them
// (lib/sounds.js), so leaving this page or reloading it loses nothing.
import { sure } from './page-keeper.js';

const icon = d => `<svg class="snd-i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const KINDS = {
  speech: [icon('<path d="M4 5h16v11H11l-5 4v-4H4z"/><path d="M8 9h8M8 12h5"/>'), 'Speech'],
  effect: [icon('<path d="M3 12h2M7 8v8M11 4v16M15 7v10M19 10v4"/>'), 'Sound effect'],
  voice: [icon('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'), 'New voice'],
  music: [icon('<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>'), 'Music'],
};
const DIRECTIONS = ['whispers', 'laughs', 'sighs', 'excited', 'curious', 'sad', 'sarcastic', 'crying'];
const EXAMPLES = {
  effect: ['Heavy rain on a tin roof, distant thunder', 'An old wooden door creaks open slowly', 'Busy café: cups, low voices, an espresso machine', 'A fast whoosh, then a deep cinematic hit'],
  music: ['Warm, hopeful piano and strings that grow slowly', 'Laid-back lo-fi beat with soft electric piano', 'Tense, pulsing electronic score for a chase at night', 'Bright acoustic guitar and claps for a travel video'],
};
const USES = [['narrative_story', 'Telling a story'], ['conversational', 'Talking'], ['characters_animation', 'Characters'], ['social_media', 'Social media'], ['advertisement', 'Advertising'], ['informative_educational', 'Explaining'], ['entertainment_tv', 'Entertainment']];
// "Female, middle-aged, British, narration"
const aboutVoice = words => words.map((w, i) => { const t = w.replace(/^middle.aged$/, 'middle-aged'); return !i || /^(american|british|australian|irish|scottish|indian|african|swedish|italian|french|german|spanish)/.test(t) ? t[0].toUpperCase() + t.slice(1) : t; }).join(', ');
const number = n => Math.round(n).toLocaleString('en');
export const clockTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const menu = (inside, of) => `<details class="snd-menu"><summary class="btn small" aria-label="More for ${of}" title="More">⋯</summary><div>${inside}</div></details>`;
const several = (n, one) => `${number(n)} ${one}${n === 1 ? '' : 's'}`;
const when = at => { const d = new Date(at), today = new Date().toDateString() === d.toDateString(); return today ? `today ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : d.toLocaleDateString([], { day: 'numeric', month: 'short' }); };

// About how many credits saying this takes. (What this voice really cost before, this way, beats any price list.)
function creditsFor(voice, length, model, made) {
  const before = made.find(s => s.kind === 'speech' && s.cost > 0 && s.text && s.voice?.id === voice.id && s.model === model?.id);
  return Math.ceil(length * (before ? before.cost / before.text.length : (model?.rate || 1) * (voice.rate || 1)));
}
// What an order costs, in the words under the button. made: your earlier sounds (what they cost tells the next one).
export function costWords({ kind, voice, length, takes, seconds, model, made = [] }) {
  if (kind === 'speech') {
    if (!voice) return 'Pick a voice to see what it costs.';
    if (voice.source !== 'elevenlabs') return 'Free: made on this computer.';
    if (!length) return 'Costs ElevenLabs credits: about one a character.';
    const one = creditsFor(voice, length, model, made);
    return `About ${several(one, 'ElevenLabs credit')}${takes > 1 ? ` a take, ${number(one * takes)} in all` : ''}.${voice.dollars ? ` This voice has its own price: $${voice.dollars.toFixed(2)} for 1,000 credits.` : ''}`;
  }
  const paid = made.filter(s => s.kind === kind && s.cost > 0 && s.seconds > 0), last = paid.slice(0, 5);
  if (last.length) {
    // (A length left open: what the last ones cost.)
    const each = seconds ? last.reduce((n, s) => n + s.cost / s.seconds, 0) / last.length * seconds : last.reduce((n, s) => n + s.cost, 0) / last.length;
    const all = Math.max(1, each * takes), step = 10 ** Math.max(0, Math.floor(Math.log10(all)) - 1);
    return `About ${several(Math.ceil(Math.round(all) / step) * step, 'ElevenLabs credit')}, going by your last ones.`;
  }
  // (ElevenLabs' price list, read on 31 December 2026: an effect 40 credits a second, or 200 when the length is left open; music 900 a minute.)
  if (kind === 'music' && !seconds) return 'About 900 ElevenLabs credits a minute, by their price list.';
  return `About ${several(Math.ceil(kind === 'music' ? 15 * seconds * takes : (seconds ? 40 * seconds : 200) * takes), 'ElevenLabs credit')}, by their price list.`;
}
// How long words take to say, before they are made: by how fast this voice was before, else about 15 characters a second.
export function saidIn(text, { voice, made = [], speed = 1 } = {}) {
  const bare = s => s.replace(/\[[^\]]{1,40}\]/g, '').replace(/\s+/g, ' ').trim().length, n = bare(text);
  const before = made.filter(s => s.kind === 'speech' && s.seconds > 1 && s.voice?.id === voice?.id && bare(s.text || '') >= 20).slice(0, 5);
  const pace = before.length ? before.reduce((n, s) => n + bare(s.text) / s.seconds / (s.options?.speed || 1), 0) / before.length : 15;
  return n / pace / speed;
}
const lasts = s => (s < 60 ? several(Math.max(1, Math.round(s)), 'second') : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')} minutes`);

// toFilm(sound): puts one in the film that is open in the Video editor.
export function createSound({ api, toast, friendly, saved, esc, voices, saveTo, view, toFilm }) {
  const $ = id => document.getElementById(id), page = $('view-voices');
  const forms = { speech: $('sndSpeech'), effect: $('sndEffect'), music: $('sndMusic') };
  let tab = '', account = null, sounds = [], making = [], loaded = false, timer = 0, kindShown = '', starsOnly = false, asked = 0;
  const mine = new Set(); // the orders placed on this page: the first take plays when it is ready
  const online = () => Boolean(account?.connected), free = () => account?.paid === false;

  // ---------- a row of buttons where one is picked ----------
  const pick = (seg, v) => { for (const b of seg.children) b.setAttribute('aria-pressed', b.dataset.v === String(v)); };
  const picked = seg => seg.querySelector('[aria-pressed=true]')?.dataset.v ?? '';
  for (const seg of page.querySelectorAll('.seg')) seg.addEventListener('click', e => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    pick(seg, b.dataset.v);
    if (seg.id === 'sndKinds') { kindShown = b.dataset.v; drawSounds(); } else { remember(); drawCosts(); }
  });

  // ---------- what you typed stays ----------
  const FIELDS = ['spVoice', 'spText', 'spModel', 'spSpeed', 'fxText', 'fxSeconds', 'fxLoop', 'muText', 'muSeconds'], SEGS = ['spCalm', 'spTakes', 'fxTakes', 'muSung', 'muTakes'];
  function remember() {
    const was = saved.get('sound', {});
    saved.set('sound', { ...was, tab, ...Object.fromEntries(FIELDS.map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value || (/^sp(Voice|Model)$/.test(id) ? was[id] : '') || ''])), ...Object.fromEntries(SEGS.map(id => [id, picked($(id))])) });
  }
  function recall() {
    const was = saved.get('sound', null);
    if (!was) return;
    for (const id of FIELDS) if (was[id] !== undefined && !/^sp(Voice|Model)$/.test(id)) { if ($(id).type === 'checkbox') $(id).checked = Boolean(was[id]); else $(id).value = was[id]; }
    for (const id of SEGS) if (was[id] !== undefined) pick($(id), was[id]);
  }
  recall();

  // ---------- the tabs ----------
  function show(name, { user = false } = {}) {
    tab = ['speech', 'effect', 'music', 'voices'].includes(name) ? name : 'speech';
    for (const b of page.querySelectorAll('[data-snd]')) { const on = b.dataset.snd === tab; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; }
    draw();
    if (user) remember();
  }
  const tabs = [...page.querySelectorAll('[data-snd]')];
  for (const b of tabs) {
    b.addEventListener('click', () => show(b.dataset.snd, { user: true }));
    b.addEventListener('keydown', e => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (step) { const next = tabs[(tabs.indexOf(b) + step + tabs.length) % tabs.length]; next.focus(); next.click(); }
    });
  }
  function draw() {
    const inVoices = tab === 'voices', needs = !online() && (tab === 'effect' || tab === 'music');
    for (const [kind, form] of Object.entries(forms)) form.hidden = kind !== tab || needs;
    $('sndGrid').classList.toggle('in-voices', inVoices);
    $('voiceListCard').hidden = $('sndVoices').hidden = !inVoices;
    $('sndList').hidden = inVoices;
    $('sndConnect').hidden = !needs;
    if (needs) $('sndConnect').innerHTML = `<h2>${tab === 'music' ? 'Music for your videos' : 'Any sound you can describe'}</h2><p>${tab === 'music' ? 'Describe the mood and the instruments, and get a finished piece of music, as long as you need it.' : 'Rain, footsteps, a door, a spaceship: describe it and get up to four to choose from.'}</p><p class="hint">It is made online by ElevenLabs, with your own account.</p><div class="snd-go"><button type="button" class="btn primary" data-el="connect">Connect ElevenLabs</button></div>`;
    drawAccount(); drawVoicePicker(); drawElVoices(); drawCosts(); drawSounds();
  }

  // ---------- ElevenLabs: connect, credits, disconnect ----------
  function drawAccount() {
    const box = $('elStatus'), a = account;
    if (!a) { box.replaceChildren(); return; }
    if (!a.connected) { if (tab !== 'speech') { box.replaceChildren(); return; } box.innerHTML = '<button type="button" class="btn" data-el="connect" title="Studio voices, sound effects and music from your own ElevenLabs account">Connect ElevenLabs</button>'; return; }
    const plan = a.plan ? a.plan[0].toUpperCase() + a.plan.slice(1).replace(/_/g, ' ') : '';
    const low = a.limit > 0 && a.left / a.limit < 0.05;
    box.innerHTML = `<details class="el-menu"><summary><span class="dot ${a.error || low ? 'warn' : 'ok'}"></span><span><b>ElevenLabs</b> ${a.badKey ? 'needs a new key' : a.error ? 'can’t be reached' : a.left == null ? 'connected' : `${number(a.left)} credits left`}</span></summary>
      <div class="el-more">
        ${a.error ? `<p class="test-result bad">${esc(a.error)}</p>` : ''}
        ${a.left != null ? `<p>${plan ? `${esc(plan)} plan. ` : ''}${number(a.used)} of ${number(a.limit)} credits used${a.resets ? `; they start again on ${new Date(a.resets).toLocaleDateString([], { day: 'numeric', month: 'long' })}` : ''}.</p>` : '<p class="hint">This key may not read your account, so the credits can’t be shown here.</p>'}
        ${a.paid === false ? '<p class="hint">Free plan: ElevenLabs doesn’t allow these sounds in paid work and asks to be named. Music, and voices from the library, need a paid plan.</p>' : ''}
        <p class="hint">Key ${esc(a.keyHint)}, kept on this computer. Only the words you ask to be made, and the voice, are sent.</p>
        <div class="row"><button type="button" class="btn small" data-el="refresh">↻ Check again</button><button type="button" class="btn small" data-el="connect">Change key</button><button type="button" class="btn small" data-el="disconnect">Disconnect</button></div>
      </div></details>`;
  }
  // A menu closes when you click elsewhere, choose something in it, or press Escape.
  document.addEventListener('click', e => { for (const m of page.querySelectorAll('.el-menu[open], .snd-menu[open]')) if (!m.contains(e.target) || (m.matches('.snd-menu') && e.target.closest('.snd-menu > div'))) m.open = false; });
  page.addEventListener('keydown', e => { const m = e.key === 'Escape' && e.target.closest('.el-menu[open], .snd-menu[open]'); if (m) { m.open = false; m.querySelector('summary').focus(); } });
  const connectBox = document.createElement('dialog');
  connectBox.className = 'modal el-connect';
  connectBox.dataset.notAssistant = ''; // (your key is between you and ElevenLabs)
  connectBox.innerHTML = `<form method="dialog" autocomplete="off"><div class="modal-head"><h2>Connect ElevenLabs</h2><button type="button" class="icon-btn" aria-label="Close">✕</button></div>
    <div class="el-body"><p>Studio voices, sound effects and music, made online with your own ElevenLabs account. Making one uses credits there; the button always says about how many first.</p>
    <ol><li><a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noopener">Open your keys at ElevenLabs</a> (a free account works too, for sound effects and ElevenLabs’ standard voices, but not for paid work).</li><li>Press <b>Create key</b> there and copy it. If you limit what the key may do, allow speech, sound effects, music, voices, making new voices, and reading your account and the models.</li><li>Paste it here.</li></ol>
    <label class="field"><span>Your key</span><input type="password" id="elKey" autocomplete="off" spellcheck="false"></label>
    <p class="test-result bad" role="alert" hidden></p>
    <p class="hint">The key stays on this computer. Only what you ask to be made is sent: the words and the voice. Your pictures, videos and prompts are not.</p></div>
    <div class="modal-foot"><button type="submit" class="btn primary">Connect</button></div></form>`;
  document.body.append(connectBox);
  const keyBox = connectBox.querySelector('#elKey'), keyWrong = connectBox.querySelector('[role=alert]'), keyGo = connectBox.querySelector('[type=submit]');
  connectBox.querySelector('.icon-btn').onclick = () => connectBox.close();
  connectBox.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (keyGo.disabled) return;
    if (!keyBox.value.trim()) return keyBox.focus();
    keyGo.disabled = true; keyGo.textContent = 'Checking…'; keyWrong.hidden = true;
    try {
      account = await api('/api/elevenlabs', { method: 'POST', body: { key: keyBox.value } });
      connectBox.close();
      draw();
      toast('ElevenLabs is connected');
    } catch (err) { keyWrong.textContent = friendly(err); keyWrong.hidden = false; keyBox.select(); }
    finally { keyGo.disabled = false; keyGo.textContent = 'Connect'; }
  });
  connectBox.addEventListener('close', () => { keyBox.value = ''; });
  async function refresh() { account = await api('/api/elevenlabs').catch(err => account || (err.status === 404 ? { connected: false, old: true } : { connected: false })); drawAccount(); drawModels(); drawCosts(); }
  page.addEventListener('click', async e => {
    const b = e.target.closest('[data-el]');
    if (!b) return;
    const act = b.dataset.el;
    if (act === 'connect') { if (account?.old) return toast('Restart Prompt Maker in Settings → Updates to finish the update, then try again.', true); keyWrong.hidden = true; connectBox.showModal(); keyBox.focus(); }
    if (act === 'refresh') { b.disabled = true; await refresh(); $('elStatus').querySelector('details').open = true; }
    if (act === 'disconnect') sure(b, 'Sure?', async () => { try { account = await api('/api/elevenlabs', { method: 'DELETE' }); draw(); toast('Disconnected. The key is gone from this computer; the sounds you made stay.'); } catch (err) { toast(friendly(err), true); } });
    if (act === 'find') openFinder();
    if (act === 'design') openDesigner();
  });

  // ---------- the voices ----------
  const chosenVoice = () => voices.list().find(v => v.id === $('spVoice').value);
  const spoken = v => v.source === 'elevenlabs' ? online() : voices.installed();
  function drawVoicePicker() {
    const all = voices.list(), select = $('spVoice'), want = select.value || saved.get('sound', {}).spVoice;
    const group = (label, list) => list.length ? `<optgroup label="${label}">${list.map(v => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('')}</optgroup>` : '';
    const html = group('On this computer (free)', all.filter(v => v.source !== 'elevenlabs')) + group('ElevenLabs', all.filter(v => v.source === 'elevenlabs'));
    if (select.dataset.html !== html) { select.innerHTML = html || '<option value="">No voices yet</option>'; select.dataset.html = html; }
    // (Never a voice that costs money unless it was picked.)
    const v = all.find(x => x.id === want) || all.find(x => x.source !== 'elevenlabs') || (all.length === 1 ? all[0] : null);
    if (all.length && !v && select.value !== '') select.prepend(new Option('Pick a voice…', ''));
    select.value = v?.id || '';
    select.disabled = !all.length;
    $('spSample').disabled = !v?.file;
    $('spMore').textContent = all.length ? '＋ More voices' : '＋ Get a voice';
    $('spMore').classList.toggle('primary', !all.length);
    drawModels();
  }
  const model = () => account?.models?.find(m => m.id === $('spModel').value) || account?.models?.[0];
  function drawModels() {
    const el = chosenVoice()?.source === 'elevenlabs', list = account?.models || [], select = $('spModel'), want = select.value || saved.get('sound', {}).spModel;
    const html = list.map(m => `<option value="${esc(m.id)}" title="${esc(m.note)}">${esc(m.name)}: ${esc(m.note[0].toLowerCase() + m.note.slice(1))}</option>`).join('');
    if (select.dataset.html !== html) { select.innerHTML = html; select.dataset.html = html; }
    select.value = list.some(m => m.id === want) ? want : list[0]?.id || '';
    $('spCalmField').hidden = $('spMoreOptions').hidden = !el;
    $('spTags').hidden = !el || !model()?.tags;
    $('spSpeed').closest('.field').hidden = !model()?.speed;
    $('spWays').hidden = !(el && account?.waysUnread);
    $('spSpeedOut').textContent = Number($('spSpeed').value) === 1 ? 'normal' : `${Number($('spSpeed').value).toFixed(2)}×`;
  }
  function drawElVoices() {
    $('elVoices').innerHTML = online()
      ? '<h2>From ElevenLabs</h2><p class="hint">Thousands of studio voices: listen first, then add the ones you like. Listening is free.</p><div class="row"><button type="button" class="btn primary" data-el="find">Find a voice</button><button type="button" class="btn" data-el="design">Describe a new one</button></div>'
      : '<h2>Studio voices from ElevenLabs</h2><p class="hint">Thousands of voices, in many languages and accents, that whisper, laugh and act. Made online with your own account.</p><div class="row"><button type="button" class="btn" data-el="connect">Connect ElevenLabs</button></div>';
  }
  $('spTags').append(...DIRECTIONS.map(d => Object.assign(document.createElement('button'), { type: 'button', className: 'chip-btn', textContent: d })));
  $('spTags').addEventListener('click', e => {
    if (!e.target.matches('button')) return;
    const box = $('spText'), at = box.selectionStart ?? box.value.length, before = box.value.slice(0, at), tag = `${before && !/\s$/.test(before) ? ' ' : ''}[${e.target.textContent}] `;
    box.focus(); box.setSelectionRange(at, box.selectionEnd);
    if (!document.execCommand?.('insertText', false, tag)) box.setRangeText(tag, at, box.selectionEnd, 'end'); // (insertText: Ctrl+Z takes it back)
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  $('spMore').addEventListener('click', () => (online() && voices.list().length ? openFinder() : show('voices', { user: true })));
  $('spSample').addEventListener('click', () => { const v = chosenVoice(); if (v?.file) playSample(`/voice/${encodeURIComponent(v.file)}`, $('spSample')); });

  // ---------- making ----------
  for (const [kind, list] of Object.entries(EXAMPLES)) {
    const box = forms[kind].querySelector('[data-examples]');
    box.append(...list.map(t => Object.assign(document.createElement('button'), { type: 'button', className: 'chip-btn', textContent: t })));
    box.addEventListener('click', e => { if (!e.target.matches('button')) return; const field = $(kind === 'effect' ? 'fxText' : 'muText'); field.value = e.target.textContent; field.dispatchEvent(new Event('input', { bubbles: true })); field.focus(); });
  }
  const order = {
    speech: () => ({ kind: 'speech', text: $('spText').value.trim(), voice: $('spVoice').value, takes: Number(picked($('spTakes'))), model: $('spModel').value, calm: Number(picked($('spCalm'))), speed: model()?.speed ? Number($('spSpeed').value) : 1 }),
    effect: () => ({ kind: 'effect', text: $('fxText').value.trim(), takes: Number(picked($('fxTakes'))), seconds: Number($('fxSeconds').value) || null, loop: $('fxLoop').checked }),
    music: () => ({ kind: 'music', text: $('muText').value.trim(), takes: Number(picked($('muTakes'))), seconds: Number($('muSeconds').value) || null, instrumental: !picked($('muSung')) }),
  };
  const waits = new Map(); // the order each form just sent: the same one again waits a second (the rest of a double click)
  function drawCosts() {
    if (!forms[tab]) return;
    const o = order[tab](), note = forms[tab].querySelector('[data-cost]'), most = tab === 'speech' && chosenVoice()?.source === 'elevenlabs' ? model()?.most : tab === 'speech' ? 600 : 0;
    const long = most && o.text.length > most;
    const paid = tab !== 'speech' || chosenVoice()?.source === 'elevenlabs', go = forms[tab].querySelector('[type=submit]');
    const wrong = long || (paid && account?.badKey) || (tab === 'music' && free());
    note.classList.toggle('bad', Boolean(wrong));
    go.disabled = Boolean(wrong) || waits.get(tab) === JSON.stringify(o);
    note.textContent = long ? `${number(o.text.length)} characters: this voice takes ${number(most)} at a time. Make it in parts.`
      : paid && account?.badKey ? 'ElevenLabs doesn’t take your key any more: change it under ElevenLabs, at the top of this page.'
      : tab === 'music' && free() ? 'Music needs a paid ElevenLabs plan.'
        : `${costWords({ ...o, voice: chosenVoice(), length: o.text.length, model: model(), made: sounds })}${tab === 'speech' && o.text.length > 15 ? ` It takes about ${lasts(saidIn(o.text, { voice: chosenVoice(), made: sounds, speed: paid && model()?.speed ? Number(o.speed) || 1 : 1 }))} to say.` : ''}${paid && free() ? ' On the free plan: not for paid work.' : ''}`;
    if (paid) go.dataset.costs = note.textContent; else delete go.dataset.costs; // (the assistant asks you before it presses one)
  }
  for (const [kind, form] of Object.entries(forms)) {
    form.addEventListener('input', () => { if (kind === 'speech') { drawModels(); $('spSample').disabled = !chosenVoice()?.file; } remember(); drawCosts(); });
    form.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!e.repeat) form.requestSubmit(); } });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const go = form.querySelector('[type=submit]'), body = order[kind]();
      if (go.disabled) return;
      if (kind === 'speech' && !body.voice) return voices.list().length ? ($('spVoice').focus(), toast('Pick a voice first', true)) : show('voices', { user: true });
      const who = kind === 'speech' && chosenVoice();
      if (who && !spoken(who)) { toast(who.source === 'elevenlabs' ? `“${who.name}” speaks through ElevenLabs: connect it first.` : `“${who.name}” is made on this computer: install those voices first.`, true); return show('voices', { user: true }); }
      if (!body.text) { form.querySelector('textarea').focus(); return toast({ speech: 'Write what it should say first', effect: 'Describe the sound first', music: 'Describe the music first' }[kind], true); }
      const sent = JSON.stringify(body);
      waits.set(kind, sent); go.disabled = true;
      let wait = 0;
      try {
        const job = await api('/api/sounds', { method: 'POST', body: { ...body, key: crypto.randomUUID() } });
        mine.add(job.id);
        wait = 1000;
        making = [job, ...making.filter(j => j.id !== job.id)];
        drawMaking();
        if (matchMedia('(max-width: 900px)').matches) $('sndList').scrollIntoView({ behavior: 'smooth', block: 'start' });
        watch(300);
      } catch (err) { toast(friendly(err), true); }
      setTimeout(() => { if (waits.get(kind) !== sent) return; waits.delete(kind); if (tab === kind) drawCosts(); else go.disabled = false; }, wait);
    });
  }

  // ---------- what is being made ----------
  function watch(ms = 1000) { clearTimeout(timer); timer = setTimeout(load, ms); }
  async function load() {
    const turn = ++asked;
    let r;
    try { r = await api('/api/sounds'); } catch (err) { if (making.some(j => j.state === 'making')) watch(3000); if (!loaded) { $('sndEmpty').hidden = false; $('sndEmpty').textContent = err.status === 404 ? 'Restart Prompt Maker in Settings → Updates to finish the update.' : friendly(err); } return; }
    if (turn !== asked) return;
    const had = new Set(sounds.map(s => s.id)), fresh = loaded ? r.sounds.filter(s => !had.has(s.id)) : [];
    ({ sounds, making } = r);
    loaded = true;
    const left = drawMaking();
    drawSounds(); drawCosts();
    if (left && document.activeElement === document.body) $('sndGroups').querySelector(`[data-group="${CSS.escape(left)}"] [data-play]`)?.focus({ preventScroll: true }); // (■ Stop had the focus)
    const ready = [...new Set(fresh.filter(s => mine.has(s.group)).map(s => s.title))];
    if (ready.length && view()) $('sndSaid').textContent = `Ready: ${ready.join(', ')}`;
    for (const s of [...fresh].reverse()) if (mine.has(s.group) && s.take === 1) { if (view() && !playing()) play(s.id); else if (!view()) toast(`Ready: “${s.title}”`); }
    if (fresh.some(s => s.by === 'elevenlabs')) refresh();
    for (const j of making) if (j.state === 'done' || j.state === 'stopped') { api(`/api/sounds/making/${j.id}`, { method: 'DELETE' }).catch(() => {}); making = making.filter(x => x !== j); }
    if (!view()) for (const j of making) if (j.state === 'error' && mine.delete(j.id)) toast(j.error, true);
    if (making.some(j => j.state === 'making')) watch();
  }
  // Each order keeps its own row, changed in place. Returns the order whose row went while its button had the focus.
  function drawMaking() {
    const box = $('sndMaking'), list = making.filter(j => j.state === 'making' || j.state === 'error');
    let left = '';
    for (const el of [...box.children]) if (!list.some(j => j.id === el.dataset.id)) { if (el.contains(document.activeElement)) left = el.dataset.id; el.remove(); }
    list.forEach((j, i) => {
      let el = [...box.children].find(x => x.dataset.id === j.id);
      if (!el) { el = document.createElement('div'); el.dataset.id = j.id; }
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
      if (el.dataset.state !== j.state) drawJob(el, j);
      if (j.state !== 'making') return;
      const says = `${j.total > 1 ? `${Math.min(j.total, j.made.length + 1)} of ${j.total}. ` : ''}${j.stopping ? 'Stopping. The one on its way was ordered already, so it is finished and kept.' : j.kind === 'music' ? 'Making the music, usually under a minute…' : 'Making it…'}`, small = el.querySelector('small'), b = el.querySelector('[data-stop]');
      if (small.textContent !== says) small.textContent = says;
      b.hidden = j.total === 1; b.setAttribute('aria-disabled', Boolean(j.stopping)); b.textContent = j.stopping ? 'Stopping…' : '■ Stop';
    });
    return left;
  }
  function drawJob(el, j) {
      const had = el.contains(document.activeElement);
      el.className = `snd-job ${j.state}`;
      el.dataset.state = j.state;
      el.innerHTML = j.state === 'making'
        ? `<div><b>${KINDS[j.kind][0]} ${esc(j.title)}</b><small></small><progress aria-hidden="true"></progress></div><button type="button" class="btn small" data-stop aria-label="Stop making ${esc(j.title)}" title="No more takes are made. The one on its way was ordered already, so it is finished and kept.">■ Stop</button>`
        : `<div><b>${KINDS[j.kind][0]} ${esc(j.title)}</b><p class="test-result bad">${esc(j.error)}</p>${j.suggestion ? `<p class="hint">They suggest: “${esc(j.suggestion)}”</p><button type="button" class="btn small primary" data-suggest>Use these words</button>` : ''}</div><button type="button" class="icon-btn" data-stop aria-label="Close this message">✕</button>`;
      if (had) el.querySelector('[data-stop]').focus({ preventScroll: true });
  }
  $('sndMaking').addEventListener('click', async e => {
    const job = making.find(j => j.id === e.target.closest('.snd-job')?.dataset.id);
    if (!job || !e.target.matches('button')) return;
    if (job.stopping) return;
    if (e.target.matches('[data-suggest]')) { $('muText').value = job.suggestion; show('music', { user: true }); drawCosts(); $('muText').focus(); }
    // (Only said once the server knows: until then more takes may still be ordered.)
    try {
      const { job: now } = await api(`/api/sounds/making/${job.id}`, { method: 'DELETE' });
      making = making.flatMap(j => (j.id !== job.id ? [j] : now ? [now] : []));
      drawMaking();
      if (now) watch(300);
    } catch (err) { toast(`${job.state === 'making' ? 'Not stopped: ' : ''}${friendly(err)}`, true); }
  });

  // ---------- your sounds ----------
  const audio = new Audio();
  audio.preload = 'auto';
  let now = null; // { id } of the sound, or { button } of a sample, that plays
  const playing = () => Boolean(now) && !audio.paused;
  const urlOf = s => `/sounds/${encodeURIComponent(s.file)}`;
  const soundOf = id => sounds.find(s => s.id === id);
  function start(what, url) {
    stop();
    voices.stopOthers();
    now = what;
    if (audio.getAttribute('src') !== url) audio.src = url;
    audio.currentTime = 0;
    audio.play().catch(err => { if (err.name === 'NotSupportedError') { toast('This sound can’t be played.', true); stop(); } else marks(); });
    marks();
  }
  function stop() { audio.pause(); audio.loop = false; now = null; marks(); }
  function play(id, at = 0) {
    const s = soundOf(id);
    if (!s) return;
    if (now?.id === id && !at) { if (audio.paused) audio.play().catch(() => {}); else audio.pause(); return marks(); }
    if (now?.id !== id) { start({ id }, urlOf(s)); audio.loop = Boolean(s.options?.loop); }
    if (at) { audio.currentTime = at; if (audio.paused) audio.play().catch(() => {}); }
  }
  function playSample(url, button) {
    if (now?.button === button) return stop();
    start({ button, label: button.textContent }, url);
    button.textContent = '■ Stop';
  }
  function marks() {
    for (const b of document.querySelectorAll('[data-was-sample]')) if (now?.button !== b) { b.textContent = b.dataset.wasSample; delete b.dataset.wasSample; }
    if (now?.button && !now.button.dataset.wasSample) now.button.dataset.wasSample = now.label;
    for (const row of $('sndGroups').querySelectorAll('.snd-take')) {
      const on = now?.id === row.dataset.id, b = row.querySelector('[data-play]');
      row.classList.toggle('playing', on);
      b.textContent = on && !audio.paused ? '❚❚' : '▶';
      b.setAttribute('aria-label', `${on && !audio.paused ? 'Pause' : 'Play'} ${row.dataset.name}`);
      if (on || row.dataset.drawn === 'on') paint(row);
      row.dataset.drawn = on ? 'on' : 'off';
    }
  }
  for (const type of ['play', 'pause', 'ended', 'seeked']) audio.addEventListener(type, () => { if (type === 'ended') now = null; marks(); });
  let frame = 0;
  audio.addEventListener('play', () => { cancelAnimationFrame(frame); const step = () => { const row = now?.id && $('sndGroups').querySelector(`[data-id="${CSS.escape(now.id)}"]`); if (row) paint(row); if (!audio.paused) frame = requestAnimationFrame(step); }; step(); });

  // The shape of a sound, to see where it is loud and to click where to listen.
  const shapes = new Map(), BARS = 120;
  let reader = null;
  async function shapeOf(s) {
    if (shapes.has(s.file)) return shapes.get(s.file);
    shapes.set(s.file, null);
    try {
      reader ||= new OfflineAudioContext(1, 1, 22050);
      const data = (await reader.decodeAudioData(await (await fetch(urlOf(s))).arrayBuffer())).getChannelData(0), size = Math.max(1, Math.floor(data.length / BARS)), bars = [];
      for (let i = 0; i < BARS; i++) { let most = 0; for (let k = i * size, end = Math.min(data.length, k + size); k < end; k += 4) most = Math.max(most, Math.abs(data[k])); bars.push(most); }
      const top = Math.max(...bars, 0.02);
      shapes.set(s.file, bars.map(b => b / top));
    } catch { shapes.set(s.file, Array(BARS).fill(0.1)); }
    return shapes.get(s.file);
  }
  function paint(row) {
    const s = soundOf(row.dataset.id), canvas = row.querySelector('canvas');
    if (!s || !canvas?.clientWidth) return;
    const scale = devicePixelRatio || 1, w = canvas.width = canvas.clientWidth * scale, h = canvas.height = canvas.clientHeight * scale, g = canvas.getContext('2d'), style = getComputedStyle(canvas);
    const bars = shapes.get(s.file), here = now?.id === s.id ? audio.currentTime / (audio.duration || s.seconds || 1) : 0, n = Math.max(20, Math.min(BARS, Math.floor(canvas.clientWidth / 4)));
    for (let i = 0; i < n; i++) {
      const v = bars ? Math.max(...bars.slice(Math.floor(i * BARS / n), Math.max(Math.floor(i * BARS / n) + 1, Math.floor((i + 1) * BARS / n)))) : 0.08, high = Math.max(2 * scale, v * h);
      g.fillStyle = i / n < here ? style.getPropertyValue('--hot') : style.getPropertyValue('--line-2');
      g.beginPath(); g.roundRect(i * w / n, (h - high) / 2, w / n * 0.6, high, scale); g.fill();
    }
    if (here > 0) { g.fillStyle = style.getPropertyValue('--text'); g.fillRect(Math.min(w - 2 * scale, here * w), 0, 2 * scale, h); }
    canvas.setAttribute('aria-valuenow', Math.round(here * 100));
    row.querySelector('time').textContent = here > 0 ? `${clockTime(audio.currentTime)} / ${clockTime(s.seconds)}` : clockTime(s.seconds);
  }
  const seen = new IntersectionObserver(entries => { for (const { isIntersecting, target } of entries) if (isIntersecting) { seen.unobserve(target); const s = soundOf(target.dataset.id); paint(target); if (s) shapeOf(s).then(() => paint(target)); } });
  new ResizeObserver(() => { for (const row of $('sndGroups').querySelectorAll('.snd-take')) paint(row); }).observe($('sndGroups'));

  let drawn = '', most = 30;
  function drawSounds() {
    if ($('sndList').hidden) return;
    const words = $('sndFind').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const has = s => (!kindShown || s.kind === kindShown) && (!starsOnly || s.star) && words.every(w => `${s.title} ${s.text} ${s.voice?.name || ''}`.toLowerCase().includes(w));
    const groups = new Map();
    for (const s of sounds) if (has(s)) groups.set(s.group, [...groups.get(s.group) || [], s]);
    $('sndCount').textContent = sounds.length || '';
    $('sndList').classList.toggle('none-yet', !sounds.length);
    $('sndEmpty').hidden = !loaded || groups.size > 0;
    $('sndEmpty').textContent = sounds.length ? 'Nothing here fits. Change the search, or show All.' : 'Everything you make lands here: listen, compare the takes, give the best one a star.';
    const sign = JSON.stringify([[...groups.values()].slice(0, most), groups.size, voices.list().length]);
    if (sign === drawn) return;
    drawn = sign;
    const naming = $('sndGroups').querySelector('.snd-name input'), focus = document.activeElement?.closest?.('.snd-take')?.dataset.id, part = [...document.activeElement?.attributes || []].find(a => a.name.startsWith('data-'))?.name;
    if (naming) return; // (a name is being typed: drawn again when it is saved)
    $('sndGroups').replaceChildren(...[...groups].slice(0, most).map(([group, list]) => {
      const s = list[0], el = document.createElement('article'), cost = list.reduce((n, x) => n + (x.cost || 0), 0);
      list.sort((a, b) => a.take - b.take);
      el.className = 'snd-group';
      el.dataset.group = group;
      const how = s.kind === 'speech' ? s.voice?.name : s.kind === 'music' ? (s.options?.instrumental === false ? 'With singing' : 'Music') : `Sound effect${s.options?.loop ? ', repeats' : ''}`;
      el.innerHTML = `<header><div class="snd-name"><b title="${esc(s.text)}">${KINDS[s.kind][0]} ${esc(s.title)}</b><small>${[how, when(s.createdAt), s.by === 'local' ? 'made here' : cost ? several(cost, 'credit') : ''].filter(Boolean).map(esc).join(' · ')}</small></div>
        <button type="button" class="btn small" data-again ${s.text ? '' : 'hidden'} title="Puts its words and settings back in the form: this one stays as it is">Edit and make again</button>${menu('<button type="button" data-rename>Rename</button>', esc(s.title))}</header>
        ${list.map(x => [x, esc(`${s.title}${list.length > 1 ? `, take ${x.take}` : ''}`)]).map(([x, name]) => `<div class="snd-take${x.star ? ' best' : ''}" data-id="${esc(x.id)}" data-name="${name}"><button type="button" class="snd-play" data-play>▶</button>${list.length > 1 ? `<span class="snd-n">${x.take}</span>` : ''}<canvas role="slider" tabindex="0" aria-label="Where ${name} plays" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></canvas><time>${clockTime(x.seconds)}</time><button type="button" class="snd-star" data-star aria-pressed="${Boolean(x.star)}" aria-label="Best take: ${name}" title="${x.star ? 'Your best take. Click to unmark it' : 'Mark as your best take'}">${x.star ? '★ Best' : '☆'}</button><button type="button" class="btn small" data-film aria-label="Use ${name} in your film" title="Puts it in the film that is open in the Video editor">Use in film</button>${menu(`<button type="button" data-film>Use in film</button><a data-down href="${urlOf(x)}" download="${esc(nameOf(x, list.length))}">Download</a><button type="button" data-delete>Delete</button>`, name)}</div>`).join('')}`;
      return el;
    }), ...(groups.size > most ? [Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: `Show ${groups.size - most} more`, onclick: () => { most += 60; drawSounds(); } })] : []));
    for (const row of $('sndGroups').querySelectorAll('.snd-take')) seen.observe(row);
    if (focus) $('sndGroups').querySelector(`[data-id="${CSS.escape(focus)}"] ${part ? `[${part}]` : 'canvas'}`)?.focus({ preventScroll: true });
    marks();
  }
  const nameOf = (s, of) => `${s.title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/[ .…]+$/, '').slice(0, 60) || 'Sound'}${of > 1 ? ` (take ${s.take})` : ''}${/\.\w+$/.exec(s.file)[0]}`;
  $('sndFind').addEventListener('input', () => { most = 30; drawSounds(); });
  $('sndStars').addEventListener('click', () => { starsOnly = !starsOnly; $('sndStars').setAttribute('aria-pressed', starsOnly); drawSounds(); });
  const change = async (list, body) => { try { for (const s of list) Object.assign(s, await api(`/api/sounds/${s.id}`, { method: 'PATCH', body })); } catch (err) { toast(friendly(err), true); } drawn = ''; drawSounds(); };
  $('sndGroups').addEventListener('click', async e => {
    const row = e.target.closest('.snd-take'), s = row && soundOf(row.dataset.id), group = e.target.closest('.snd-group')?.dataset.group, list = sounds.filter(x => x.group === group), b = e.target.closest('button, a, canvas');
    if (!b) return;
    if (b.matches('[data-play]')) play(s.id);
    if (b.matches('canvas')) { const r = b.getBoundingClientRect(); play(s.id, Math.max(0.01, (e.clientX - r.left) / r.width * s.seconds)); }
    if (b.matches('[data-star]')) change([s], { star: !s.star });
    if (b.matches('[data-down]') && saveTo().downloads()) { e.preventDefault(); saveTo().download([{ sound: s.file, name: nameOf(s, list.length) }]); }
    if (b.matches('[data-film]')) { stop(); toFilm(s); }
    if (b.matches('[data-again]')) again(list[0]);
    if (b.matches('[data-rename]')) rename(e.target.closest('.snd-group'), list);
    if (b.matches('[data-delete]')) {
      if (now?.id === s.id) stop();
      try { const { kept } = await api(`/api/sounds/${s.id}`, { method: 'DELETE' }); sounds = sounds.filter(x => x !== s); drawSounds(); toast(kept ? 'Deleted. You can bring it back from Recently deleted, below the list.' : 'Deleted.'); } catch (err) { toast(friendly(err), true); }
    }
  });
  $('sndGroups').addEventListener('keydown', e => {
    if (!e.target.matches('canvas')) return;
    const id = e.target.closest('.snd-take').dataset.id, step = { ArrowRight: 2, ArrowLeft: -2 }[e.key];
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); play(id); }
    if (step) { e.preventDefault(); play(id, Math.max(0.01, (now?.id === id ? audio.currentTime : 0) + step)); }
  });
  function rename(el, list) {
    const box = el.querySelector('.snd-name'), input = Object.assign(document.createElement('input'), { value: list[0].title, maxLength: 120 });
    input.setAttribute('aria-label', 'Name');
    box.querySelector('b').replaceWith(input);
    let done = false;
    const end = save => { if (done) return; done = true; input.remove(); if (save && input.value.trim() && input.value.trim() !== list[0].title) change(list, { title: input.value.trim() }); else { drawn = ''; drawSounds(); } };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); end(true); } if (e.key === 'Escape') { e.stopPropagation(); end(false); } });
    input.addEventListener('blur', () => end(true));
    input.focus(); input.select();
  }
  function again(s) {
    const o = s.options || {};
    if (s.kind === 'speech') {
      $('spText').value = s.text;
      if (voices.list().some(v => v.id === s.voice?.id)) $('spVoice').value = s.voice.id; else toast(`The voice “${s.voice?.name}” is gone: pick another one.`);
      if (o.model) $('spModel').value = o.model;
      pick($('spCalm'), o.calm ?? 0.5); $('spSpeed').value = o.speed || 1;
    } else if (s.kind === 'effect') { $('fxText').value = s.text; $('fxSeconds').value = [...$('fxSeconds').options].some(x => x.value === String(o.seconds || '')) ? String(o.seconds || '') : ''; $('fxLoop').checked = Boolean(o.loop); }
    else { $('muText').value = s.text; $('muSeconds').value = [...$('muSeconds').options].some(x => x.value === String(o.seconds || '')) ? String(o.seconds || '') : ''; pick($('muSung'), o.instrumental === false ? '1' : ''); }
    show(s.kind, { user: true });
    const box = forms[s.kind].querySelector('textarea'); box.focus({ preventScroll: true }); box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // ---------- 🔎 a voice from ElevenLabs ----------
  const finder = document.createElement('dialog');
  finder.className = 'modal el-finder';
  const choice = (name, first, list) => `<select name="${name}" aria-label="${first}"><option value="">${first}</option>${list.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>`;
  finder.innerHTML = `<div class="modal-head"><h2>Find a voice</h2><button type="button" class="icon-btn" aria-label="Close">✕</button></div>
    <form class="el-filters" autocomplete="off"><input type="search" name="search" placeholder="A name, or how it sounds: warm, deep, storyteller…" aria-label="Search voices">
      <div class="el-row"><div class="seg" role="group" aria-label="Where to look"><button type="button" data-from="" aria-pressed="true">All of ElevenLabs</button><button type="button" data-from="1" aria-pressed="false">My account</button></div>
      ${choice('gender', 'Female or male', [['female', 'Female'], ['male', 'Male'], ['neutral', 'Neutral']])}
      ${choice('language', 'Any language', [['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['pl', 'Polish'], ['hi', 'Hindi'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese'], ['ar', 'Arabic']])}
      <button type="button" class="btn small" data-more aria-expanded="false">More filters</button></div>
      <div class="el-row" data-extra hidden>${choice('age', 'Any age', [['young', 'Young'], ['middle_aged', 'Middle-aged'], ['old', 'Older']])}
      ${choice('accent', 'Any accent', [['american', 'American'], ['british', 'British'], ['australian', 'Australian'], ['irish', 'Irish'], ['scottish', 'Scottish'], ['indian', 'Indian']])}
      ${choice('use', 'Good for anything', USES)}</div></form>
    <p class="hint el-free" hidden>Your free ElevenLabs plan has the voices in My account. Those from the library need a paid plan: you can listen to them here.</p>
    <div class="el-found" aria-live="polite"></div>`;
  document.body.append(finder);
  const found = finder.querySelector('.el-found'), filters = finder.querySelector('.el-filters');
  let look = 0, typing = 0, foundOf = ''; // foundOf: the account the list is of
  finder.querySelector('.icon-btn').onclick = () => finder.close();
  finder.addEventListener('close', () => { if (now?.button) stop(); });
  const where = own => { for (const x of filters.querySelectorAll('[data-from]')) x.setAttribute('aria-pressed', x.dataset.from === (own ? '1' : '')); };
  function openFinder() { finder.showModal(); finder.querySelector('.el-free').hidden = !free(); filters.elements.search.focus(); const of = JSON.stringify([account?.keyHint, account?.plan]); if (of !== foundOf || !found.querySelector('.el-voice')) { foundOf = of; where(free()); search(); } }
  filters.addEventListener('submit', e => { e.preventDefault(); search(); });
  filters.addEventListener('input', e => { clearTimeout(typing); typing = setTimeout(search, e.target.type === 'search' ? 400 : 0); });
  filters.querySelector('[data-more]').addEventListener('click', e => { const extra = filters.querySelector('[data-extra]'); extra.hidden = !extra.hidden; e.target.setAttribute('aria-expanded', !extra.hidden); });
  filters.addEventListener('click', e => { const b = e.target.closest('[data-from]'); if (!b) return; where(b.dataset.from); search(); });
  async function search(next = '') {
    const turn = ++look, q = new URLSearchParams([...new FormData(filters)].filter(([, v]) => v));
    if (filters.querySelector('[data-from="1"]').getAttribute('aria-pressed') === 'true') q.set('mine', '1');
    if (typeof next === 'string' && next) q.set('page', next); else next = '';
    if (!next) found.innerHTML = '<p class="hint">Looking…</p>'; else found.querySelector('[data-next]')?.remove();
    let r;
    try { r = await api(`/api/elevenlabs/voices?${q}`); } catch (err) { if (turn === look) found.innerHTML = `<p class="test-result bad">${esc(friendly(err))}</p>`; return; }
    if (turn !== look) return;
    if (!next) found.replaceChildren();
    const paidPlan = free() && !q.has('mine');
    if (!r.voices.length && !next) found.innerHTML = '<p class="hint">No voice fits. Use fewer words or filters.</p>';
    const have = new Set(voices.list().map(v => v.voiceId));
    found.append(...r.voices.map(v => {
      const el = document.createElement('div');
      el.className = 'el-voice';
      el.innerHTML = `<button type="button" class="btn small" data-hear ${v.sample ? '' : 'disabled'}>▶ Hear it</button><div><b>${esc(v.name)}</b><small>${esc(aboutVoice(v.about))}</small>${v.description ? `<p>${esc(v.description)}</p>` : ''}${v.rate || v.dollars ? `<small class="el-rate" title="Its maker asks more for it">${v.rate ? `Costs ${v.rate}× the credits` : `Has its own price: $${v.dollars.toFixed(2)} for 1,000 credits`}</small>` : ''}</div><button type="button" class="btn small primary" data-take>${have.has(v.id) ? '✓ Added' : paidPlan ? 'Paid plan' : 'Add this voice'}</button>`;
      el.querySelector('[data-hear]').onclick = e => playSample(`/api/elevenlabs/sample/${encodeURIComponent(v.id)}`, e.currentTarget);
      const take = el.querySelector('[data-take]');
      take.disabled = have.has(v.id) || paidPlan;
      take.setAttribute('aria-label', `${take.textContent}: ${v.name}`); el.querySelector('[data-hear]').dataset.of = v.name;
      take.onclick = async () => {
        take.disabled = true; take.textContent = 'Adding…';
        try { added(await api('/api/elevenlabs/voices', { method: 'POST', body: { id: v.id, owner: v.owner, name: v.name, rate: v.rate, dollars: v.dollars, description: [aboutVoice(v.about), v.description].filter(Boolean).join('. ') } })); take.textContent = '✓ Added'; }
        catch (err) { take.disabled = false; take.textContent = 'Add this voice'; toast(friendly(err), true); }
      };
      return el;
    }));
    if (r.next) found.append(Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: 'Show more', onclick: () => search(r.next) }));
    if (r.next) found.lastChild.dataset.next = '1';
  }
  function added(v) {
    voices.add(v);
    saved.set('sound', { ...saved.get('sound', {}), spVoice: v.id });
    $('spVoice').value = '';
    draw();
    toast(`“${v.name}” is one of your voices now`);
  }

  // ---------- ✨ a new voice from a description ----------
  const designer = document.createElement('dialog');
  designer.className = 'modal el-designer';
  designer.innerHTML = `<form autocomplete="off"><div class="modal-head"><h2>Describe a new voice</h2><button type="button" class="icon-btn" aria-label="Close">✕</button></div>
    <div class="el-body"><label class="field"><span>What does it sound like?</span><textarea rows="3" maxlength="1000" placeholder="e.g. A woman in her sixties, gravelly and amused, from the west of Ireland, taking her time"></textarea></label>
    <div class="snd-go"><button type="submit" class="btn primary" data-costs="Uses some ElevenLabs credits.">Make three to choose from</button><p class="hint">Uses some ElevenLabs credits. Each says a few sentences they write for it.</p></div>
    <p class="test-result bad" data-note role="alert" hidden></p><progress aria-label="Making the voices" hidden></progress><div class="el-made"></div></div></form>`;
  document.body.append(designer);
  const words = designer.querySelector('textarea'), madeBox = designer.querySelector('.el-made'), designGo = designer.querySelector('[type=submit]');
  designer.querySelector('.icon-btn').onclick = () => designer.close();
  designer.addEventListener('close', () => { if (now?.button) stop(); });
  function openDesigner() { designer.showModal(); words.focus(); loadDesigns(); }
  // The last ones made are here too, so a reload or another try loses none.
  async function loadDesigns() {
    try { drawDesigns(await api('/api/elevenlabs/design')); } catch (err) { if (!madeBox.children.length) designSays(friendly(err)); }
  }
  const designNote = designer.querySelector('[data-note]');
  function designSays(wrong) { designNote.textContent = wrong || ''; designNote.hidden = !wrong; }
  let designTimer = 0, designSent = false;
  function drawDesigns({ making: busy, designs }) {
    clearTimeout(designTimer);
    if (busy && designer.open) designTimer = setTimeout(loadDesigns, 2000); // (asked for before a reload, or in another window)
    const waiting = designSent || Boolean(busy);
    designGo.disabled = waiting; designGo.textContent = waiting ? 'Making three voices…' : 'Make three to choose from';
    designer.querySelector('progress').hidden = !waiting;
    const there = new Map([...madeBox.children].map(el => [el.dataset.id, el]));
    madeBox.replaceChildren(...designs.map(d => there.get(d.id) || designOf(d)));
  }
  function designOf(d) {
    const box = document.createElement('section');
    box.className = 'el-design'; box.dataset.id = d.id;
    box.innerHTML = `<h3>${esc(d.description)}</h3><p class="hint">“${esc(d.text)}”</p>`;
    box.append(...d.voices.map((v, i) => {
      const el = document.createElement('div');
      el.className = 'el-voice';
      el.innerHTML = `<button type="button" class="btn small" data-hear>▶ Voice ${i + 1}</button><input maxlength="60" placeholder="Give it a name to keep it" aria-label="Name for voice ${i + 1}"><button type="button" class="btn small primary" data-take>Keep</button>`;
      const name = el.querySelector('input'), keep = el.querySelector('[data-take]');
      const kept = as => { name.value = as; name.disabled = keep.disabled = true; keep.textContent = '✓ Added'; };
      if (v.kept) kept(v.kept);
      el.querySelector('[data-hear]').onclick = x => playSample(`/voice/${encodeURIComponent(v.file)}`, x.currentTarget);
      name.onkeydown = x => { if (x.key === 'Enter') { x.preventDefault(); if (!x.repeat) keep.click(); } };
      keep.onclick = async () => {
        if (!name.value.trim()) { name.focus(); return toast('Give the voice a name', true); }
        keep.disabled = true;
        try { const one = await api('/api/elevenlabs/design/keep', { method: 'POST', body: { id: v.id, file: v.file, name: name.value, description: d.description, text: d.text } }); added(one); kept(one.name); }
        catch (err) { keep.disabled = false; toast(friendly(err), true); }
      };
      return el;
    }));
    return box;
  }
  designer.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (designGo.disabled) return;
    const description = words.value.trim();
    if (description.length < 20) { words.focus(); return toast('Use a few more words: who, what age, how they speak', true); }
    designSent = true; designSays('');
    designGo.disabled = true; designGo.textContent = 'Making three voices…'; designer.querySelector('progress').hidden = false;
    let made = null;
    try { made = await api('/api/elevenlabs/design', { method: 'POST', body: { description } }); } catch (err) { designSays(friendly(err)); }
    designSent = false;
    if (made) { drawDesigns(made); refresh(); } else loadDesigns();
  });

  return {
    async open() {
      const first = !tab && !saved.get('sound', {}).tab && !voices.list().length;
      if (!tab) show(saved.get('sound', {}).tab || (first ? 'voices' : 'speech')); else draw();
      await Promise.all([refresh(), load()]);
      if (first && tab === 'voices' && sounds.length) show('speech'); // (where they are)
      draw();
    },
    // Speech, with this voice.
    use(v) { $('spVoice').value = v.id; show('speech', { user: true }); $('spText').focus(); },
    make: kind => show(kind, { user: true }), // speech, effect or music
    redraw: () => { if (tab) draw(); }, reload: load, stop,
    // What saying a line for a video costs, in words.
    lineCost(voice, text) {
      const words = text.replace(/\s+/g, ' ').trim();
      if (sounds.some(s => s.kind === 'speech' && s.voice?.id === voice.id && (s.text || '').replace(/\s+/g, ' ').trim() === words)) return 'You have it already, so it costs nothing.';
      return costWords({ kind: 'speech', voice, length: text.length, takes: 1, model: account?.models?.[0], made: sounds });
    },
    credits: (voice, length) => creditsFor(voice, length, account?.models?.[0], sounds),
    // The account and your sounds, for lineCost on another page.
    async known() { if (!account) await refresh(); await load(); },
    // This one, in the list (it came back from Recently deleted).
    async show(id) {
      await load();
      const s = soundOf(id);
      if (!s) return;
      if (tab === 'voices' || !tab) show(s.kind);
      $('sndFind').value = ''; kindShown = ''; starsOnly = false; pick($('sndKinds'), ''); $('sndStars').setAttribute('aria-pressed', false);
      most = Math.max(most, new Set(sounds.slice(0, sounds.indexOf(s) + 1).map(x => x.group)).size);
      drawSounds();
      const row = $('sndGroups').querySelector(`[data-id="${CSS.escape(id)}"]`);
      row?.scrollIntoView({ block: 'center' });
      row?.querySelector('[data-play]').focus({ preventScroll: true });
    },
    connected: online,
  };
}
