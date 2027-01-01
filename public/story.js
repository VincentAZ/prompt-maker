// Story: paste a script, or write what it is about, and go from scenes to pictures, clips and a film. What a story is, and
// everything that can be worked out without a page, is in story-plan.js; which model makes what in story-orders.js. What you
// said yes to is made on the server (lib/story-work.js), so it goes on when you leave this page.
//
// Nothing that was made is written down in the story unless you picked it: the results of a scene are found in the Library by
// the note on their card (entry.story), and the first one counts until you pick another.
import { earlierVersions, freshPageId, pageKeeper } from './page-keeper.js';
import { layOut } from './film-sound.js';
import { phrases, SHAPES } from './film-words.js';
import { filmPlayer } from './film-player.js';
import { storyOrders } from './story-orders.js';
import { castOf, clipIdea, filmOf, lengthOf, MOST_CAST, MOST_PLACES, MOST_SCENES, nextStep, partsOf, placeIdea, placeOf, putOf, readAgain, sayingFor, secondsOf, SHOTS, splitScene, stillIdea, withNews } from './story-plan.js';

const NEW = () => ({ title: '', script: '', read: '', shape: 'wide', look: '', long: 0, teller: null, cast: [], places: [], scenes: [], music: null, film: null, put: {}, folder: null, models: {} });
const clock = s => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const same = s => String(s || '').replace(/\s+/g, ' ').trim();
const MOST_STORIES = 100;

// made(): every picture and clip in the Library ([{ entry, index, render, file }], the newest first). refresh(): reads it again.
// voices(), hear(voice): yours. people(): a promise of those you keep. editor: what the Video editor does for a story. how:
// see story-orders.js. words(seconds): "about 4 minutes". watch(items, at): the viewer. folder(name): a new Library folder.
// library(kind, onPick): picks one from it. paid(voice), credits(voice, letters), known(): what saying something costs.
export function createStory({ api, stream, esc, toast, friendly, made, refresh, voices, hear, people, editor, how, words, watch, folder, library, brain, paid, credits, known, openPage, soundsChanged = () => {} }) {
  const $ = id => document.getElementById(id), root = $('view-story');
  let pages = null, current = 0, revision = '', dirty = false, saving = false, chosen = null, tab = 'scene';
  let work = [], sounds = [], kept = [], voiceList = [], writing = null, film = null, ordering = false;
  const undo = [], redo = [], without = new Set(), heldSays = new Map(); // without: stories that go on without a voice for everybody. heldSays: who said it, of a line you emptied
  let merging = '', edits = 0;
  const here = () => root.classList.contains('active'), story = () => pages?.[current] || NEW();
  const scene = id => story().scenes.find(s => s.id === id) || null, now = () => scene(chosen);
  const fail = err => toast(friendly(err), true);

  // ---------- what there is ----------
  let items = new Map(), mine = new Map(); // `${render} ${file}` → item; `${scene} ${what}` → what was made for it, the first one first
  function index() {
    items = new Map(); mine = new Map();
    for (const it of made()) {
      items.set(`${it.render.id} ${it.file.file}`, it);
      const r = it.entry.story;
      if (r && it.file.kind === (r.what === 'clip' ? 'video' : 'image')) mine.set(`${r.scene} ${r.what}`, [it, ...(mine.get(`${r.scene} ${r.what}`) || [])]);
    }
  }
  const item = ref => (ref ? items.get(`${ref.render} ${ref.file}`) || null : null);
  const results = (id, what) => mine.get(`${id} ${what}`) || [];
  const refOf = it => ({ render: it.render.id, file: it.file.file });
  // Whether it was made from what the story says now. (With the same words a picture can be made in several ways: by the picture
  // of its place, with someone you keep, or from words.)
  function fits(thing, what, it) {
    const all = story();
    if (what === 'place') return same(it.entry.theme) === same(placeIdea(all, thing));
    if (what === 'clip') {
      const at = pick(thing, 'still'), line = it.entry.line, v = voiceOf(thing), said = saidOf(thing);
      if (at && it.entry.source && it.entry.source.renderId !== at.render.id) return false;
      if (Boolean(line) !== Boolean(thing.says?.text && !thing.says.over && v)) return false;
      if (line && (same(line.text) !== same(thing.says.text) || line.voice?.id !== v.id || (line.sound && said && line.sound !== said.id))) return false;
      return same(it.entry.theme) === same(clipIdea(all, thing, { speaks: Boolean(line) })) && orders.covers(it.entry.modelId, it.entry.duration, secondsOf(thing, said?.seconds || 0));
    }
    const by = it.entry.person?.id;
    return !(by && by !== (castOf(all, thing.who)?.person || null)) && [[false, false], [true, false], [false, true], [true, true]].some(([there, kept]) => same(stillIdea(all, thing, { there, kept })) === same(it.entry.theme));
  }
  // The one that counts: what you picked. Else the first that was made from what the story says now, or the first of the last words.
  function pick(thing, what) {
    const own = item(what === 'clip' ? thing.clip : thing.still), all = results(thing.id, what);
    if (own || all.length < 2) return own || all[0] || null;
    return all.find(it => fits(thing, what, it)) || all.find(it => it.entry.theme === all.at(-1).entry.theme);
  }
  // The story with what counts filled in, for everything that is worked out from it.
  function whole() {
    const s = story(), ref = it => (it ? refOf(it) : null);
    return { ...s, places: s.places.map(p => ({ ...p, still: ref(pick(p, 'place')) })), scenes: s.scenes.map(x => ({ ...x, still: ref(pick(x, 'still')), clip: ref(pick(x, 'clip')) })) };
  }
  const url = it => `/renders/${encodeURIComponent(it.file.file)}`;
  // Who says it, and the recording of it: one of Your sounds with the same voice and words (the one with a star first).
  function voiceOf(s) {
    if (!s.says?.text) return null;
    const c = castOf(story(), s.says.by), v = c ? c.voice || kept.find(p => p.id === c.person)?.voice : story().teller;
    return v ? voiceList.find(x => x.id === v.id) || null : null;
  }
  function saidOf(s) {
    const v = voiceOf(s);
    if (!v) return null;
    const all = sounds.filter(x => x.kind === 'speech' && x.voice?.id === v.id && same(x.text) === same(s.says.text));
    return all.find(x => x.star) || all[0] || null;
  }
  const spoken = s => saidOf(s)?.seconds || 0;
  const orders = storyOrders({ ...how, item, brain, person: id => kept.find(p => p.id === id) || null });
  // The words or the picture it was made from are others by now.
  const outdated = (thing, what) => { const it = pick(thing, what); return Boolean(it && it.entry.story?.scene === thing.id && !fits(thing, what, it)); };

  // ---------- kept while you work ----------
  const keeper = pageKeeper({
    kind: 'story', what: 'Story', api, toast, most: MOST_STORIES,
    read: () => api('/api/stories'), get: () => (pages ? { pages, current } : null),
    set(book) { const open = story(); ({ pages, current, revision } = book); if (story() !== open) show(); else bar(); },
    renamed(was, id, all) { const copy = all.find(p => p.id === id); if (copy) Object.assign(copy, { film: null, put: {} }); }, // (two windows: the copy gets a film of its own)
  });
  async function keep() {
    if (!pages) return;
    dirty = true;
    keeper.changed();
    if (saving) return;
    saving = true;
    $('stRetry').hidden = true;
    $('stKept').textContent = 'Saving…';
    try {
      while (dirty) { dirty = false; ({ revision } = await keeper.save(() => api('/api/stories', { method: 'PUT', body: { pages, current, revision } }))); }
      $('stKept').textContent = 'Saved';
    } catch (err) { dirty = true; $('stKept').textContent = `Not saved. ${err.message}`; $('stRetry').hidden = false; } finally { saving = false; }
  }
  addEventListener('beforeunload', e => { if (dirty || saving || writing || ordering) e.preventDefault(); });
  // (What is made is made for the story as it is kept.)
  async function settled() {
    for (let i = 0; i < 300 && saving; i++) await new Promise(r => setTimeout(r, 50));
    if (dirty && !saving) await keep();
    if (dirty || saving) throw new Error('Your story couldn’t be saved, so nothing was started. Press Try again at the top first.');
  }
  function edit(change, step = '') {
    if (!pages) return;
    edits++;
    if (!step || step !== merging) undo.push(story());
    if (undo.length > 200) undo.shift();
    merging = step;
    redo.length = 0;
    pages = pages.map((p, i) => (i === current ? { ...p, ...change } : p));
    keeper.noteSteps(story(), undo, redo);
    bar(); keep();
  }
  const editScene = (id, change, step) => edit({ scenes: story().scenes.map(s => (s.id === id ? { ...s, ...change } : s)) }, step);
  const editIn = (list, id, change, step) => edit({ [list]: story()[list].map(x => (x.id === id ? { ...x, ...change } : x)) }, step);
  function back(from, to) {
    if (!from.length || writing || ordering) return;
    merging = ''; edits++;
    to.push(story());
    const was = from.pop();
    pages = pages.map((p, i) => (i === current ? { ...was, id: p.id, film: p.film, put: p.put, folder: p.folder } : p));
    keeper.noteSteps(story(), undo, redo);
    draw(); keep();
  }
  $('stUndo').addEventListener('click', () => back(undo, redo));
  $('stRedo').addEventListener('click', () => back(redo, undo));
  $('stRetry').addEventListener('click', keep);

  // ---------- opening ----------
  let opening = null;
  async function open() {
    opening ||= read().finally(() => { opening = null; });
    await opening;
    if (here()) { index(); draw(); poll(); }
  }
  async function read() {
    const before = edits;
    root.inert = !pages; // (nothing to type in yet: it would be lost)
    try {
      const [book, all] = await Promise.all([pages && (dirty || saving) ? null : api('/api/stories'), people().catch(() => kept), heard(), voices().then(v => { voiceList = v; }, () => {}), refresh(), look(), how.check()]);
      kept = all;
      index();
      if (!book || (pages && (book.revision === revision || dirty || saving || ordering || writing || edits !== before))) return; // (you went on meanwhile: the next save puts it together)
      const opened = await keeper.opened(book);
      ({ pages, current, revision } = opened);
      $('stEarlier').hidden = !keeper.able;
      $('stKept').textContent = 'Saved';
      show();
      if (opened.recovered) keep();
    } catch (err) { $('stKept').textContent = err.status === 404 ? 'Restart Prompt Maker in Settings → Updates to finish the update.' : `Couldn’t open your stories. ${err.message}`; } finally { root.inert = false; }
  }
  async function heard() { sounds = (await api('/api/sounds').catch(() => ({ sounds }))).sounds; }
  function show() {
    player.pause();
    undo.length = redo.length = 0; merging = '';
    const at = story(), take = had => { undo.splice(0, undo.length, ...had.undo); redo.splice(0, redo.length, ...had.redo); };
    take(keeper.stepsOf(at));
    if (!undo.length) keeper.storedSteps(at).then(had => { if (had && story() === at && !undo.length && !redo.length) { take(had); bar(); } });
    chosen = story().scenes[0]?.id || null;
    film = null;
    if (story().film) editor.film(story().film).then(f => { film = f; drawGo(); }, () => {});
    draw();
    player.show(0);
  }
  const blank = p => !p.title.trim() && !p.script.trim() && !p.scenes.length;
  function bar() {
    const all = pages || [NEW()];
    $('stPick').replaceChildren(...all.map((p, i) => new Option(`${i + 1}. ${p.title || (p.scenes.length ? many(p.scenes.length, 'scene') : 'New story')}`, i)));
    $('stPick').value = String(current);
    const wait = Boolean(writing) || ordering;
    $('stUndo').disabled = !undo.length || wait;
    $('stRedo').disabled = !redo.length || wait;
    $('stNew').disabled = !pages || blank(story()) || wait;
    $('stDelete').disabled = !pages || (pages.length < 2 && blank(story())) || wait;
    $('stPick').disabled = $('stEarlier').disabled = wait;
  }
  function go(at) { current = at; keeper.name(pages); keep(); show(); }
  $('stPick').addEventListener('change', () => go(Number($('stPick').value)));
  $('stNew').addEventListener('click', () => { if (pages.length >= MOST_STORIES) return toast('You can keep 100 stories. Delete one to make room.', true); pages = [...pages, NEW()]; go(pages.length - 1); $('stScript').focus(); });
  $('stDelete').addEventListener('click', () => {
    const was = story();
    keeper.leaving(was);
    if (active().length) stopWork();
    pages = pages.length > 1 ? pages.filter((_, i) => i !== current) : [NEW()];
    go(Math.min(current, pages.length - 1));
    toast('Story deleted. What was made for it stays in your Library. 🕘 Earlier versions can bring it back for up to 30 days.');
  });
  earlierVersions({
    button: $('stEarlier'), kind: 'story', one: 'story', api, toast, pages: () => pages, page: story,
    say: p => `${p.title || 'No name yet'} · ${p.scenes.length ? many(p.scenes.length, 'scene') : 'only the script'}`,
    async paint(canvas, p) {
      canvas.width = 192; canvas.height = 108;
      const pen = canvas.getContext('2d'), some = p.scenes.map(s => pick(s, 'still')).filter(Boolean).slice(0, 4), side = some.length > 1 ? 2 : 1;
      pen.fillStyle = '#151b19'; pen.fillRect(0, 0, 192, 108);
      await Promise.all(some.map(async (it, i) => { const pic = Object.assign(new Image(), { src: url(it) }); try { await pic.decode(); } catch { return; } const w = 192 / side, h = 108 / side, k = Math.max(w / pic.naturalWidth, h / pic.naturalHeight); pen.drawImage(pic, (pic.naturalWidth - w / k) / 2, (pic.naturalHeight - h / k) / 2, w / k, h / k, (i % side) * w, Math.floor(i / side) * h, w, h); }));
    },
    back(p, deleted) {
      if (!deleted) { const { id, film: f, put: w, folder: d, ...rest } = p; edit(rest); return show(); } // eslint-disable-line no-unused-vars
      if (pages.length >= MOST_STORIES) throw new Error('Delete a story first to make room for this one.');
      pages = [...pages, { ...NEW(), ...p }]; // (it can be from before a story had everything it has now)
      return go(pages.length - 1);
    },
  });

  // ---------- a script becomes scenes ----------
  // again: the script was changed. What is the same stays as it is, with its pictures.
  async function makeScenes(again = false) {
    if (writing) return writing.abort();
    if (ordering) return undefined;
    const s = story();
    if (!s.script.trim()) { $('stScript').focus(); return toast('Paste your script first, or write what your film is about.', true); }
    if (again && same(s.read) === same(s.script)) return toast('The script is as it was, so your scenes are too. Change something in it first. For a whole new try, put it in a new story.');
    if (!brain()) return toast('Pick a Brain in the top bar first: it reads your script.', true);
    const run = writing = new AbortController(), id = s.id, got = [];
    let last = null, bad = '', plain = [];
    drawStart('Reading your script…');
    bar();
    try {
      await stream('/api/stories/scenes', { script: s.script, long: s.long, look: s.look, cast: s.cast, places: s.places, llmModel: brain().id }, ev => {
        if (ev.type === 'status') drawStart(ev.text);
        else if (ev.type === 'scenes') { got.push(...ev.scenes); last = ev; drawStart(`${many(got.length, 'scene')} so far…`); }
        else if (ev.type === 'done') ({ plain } = ev);
        else if (ev.type === 'error') bad = ev.message;
      }, run.signal);
    } catch (err) { if (err.name !== 'AbortError') bad = friendly(err); }
    writing = null;
    const at = pages.findIndex(p => p.id === id);
    if (run.signal.aborted || !last || at !== current) { drawStart(''); bar(); drawGo(); if (bad) toast(bad, true); return undefined; }
    // (Something went wrong halfway: what is there stays. read says how far the script was read, so reading it again gets the rest.)
    const r = again ? readAgain(s.scenes, got, { was: s.read, script: s.script, cast: last.cast }) : { scenes: got }, scenes = r.scenes.slice(0, MOST_SCENES);
    // (Never at the cost of scenes you have.)
    if (again && r.scenes.length > MOST_SCENES) { drawStart(''); bar(); drawGo(); return toast(`That would make ${r.scenes.length} scenes, and a story has up to ${MOST_SCENES}. Nothing was changed. Take some out first, or put the new part in a story of its own.`, true); }
    edit({ title: s.title || last.title, look: s.look || last.look, cast: last.cast, places: last.places, scenes, read: !bad ? s.script : again ? s.read : s.script.trim().slice(0, partsOf(s.script)[last.part - 1]?.to || 0) });
    if (!again || !now()) chosen = scenes[0]?.id || null;
    tab = 'scene';
    draw(true);
    player.show(0);
    if (bad) toast(`${bad} The scenes up to there are here. “Read it again” on The whole film gets the rest.`, true);
    else if (r.scenes.length > MOST_SCENES) toast(`A story has up to ${MOST_SCENES} scenes. The first ${MOST_SCENES} are here; make a second story of the rest.`, true);
    else if (again) toast(`${[r.changed && `${many(r.changed, 'scene')} changed`, r.fresh && `${r.fresh} new`, r.gone && `${r.gone} no longer in the script`].filter(Boolean).join(', ') || 'Nothing changed'}. The rest is as it was.`);
    else if (plain.length) toast(`${brain()?.name || 'The Brain'} couldn’t make scenes of ${plain.length > 1 ? 'some parts' : 'a part'}, so those come straight from your script. Write what you see in each.`, true);
    else toast(`${many(scenes.length, 'scene')}, ${clock(lengthOf(story(), spoken))}. Press ▶ to see how it runs, and change what you like.`);
    return undefined;
  }
  function drawStart(say = '') {
    const s = story(), empty = !s.scenes.length, busy = Boolean(writing);
    // (What the Brain is reading can't change under it.)
    for (const el of [$('stScript'), $('stLook').closest('.st-start-row'), $('stTabs'), $('stStrip')]) el.inert = busy;
    for (const el of $('stSide').children) el.inert = busy && !['stAgain', 'stAgainSay'].includes(el.id);
    $('stStart').hidden = !empty;
    $('stBoard').hidden = empty;
    for (const b of [$('stMake'), $('stAgain')]) if (b) { b.textContent = busy ? '■ Stop' : b.id === 'stMake' ? 'Make the scenes' : 'Read it again'; b.classList.toggle('primary', !busy); }
    for (const p of [$('stMakeSay'), $('stAgainSay')]) if (p) p.textContent = say || (p.id === 'stMakeSay' ? (!brain() ? 'Pick a Brain in the top bar first: it reads your script.' : brain().cloud ? `${brain().name} runs online: your script goes there to be read.` : 'What people say is used word for word.') : 'Scenes that stay the same keep their pictures and everything you changed.');
    if (!empty) return;
    if (document.activeElement !== $('stScript')) $('stScript').value = s.script;
    if (document.activeElement !== $('stLook')) $('stLook').value = s.look;
    $('stLong').value = String(s.long);
    $('stShape').innerHTML = shapeButtons(s);
  }
  const shapeButtons = s => Object.entries(SHAPES).map(([k, x]) => `<button type="button" data-shape="${k}" aria-pressed="${s.shape === k}" title="${esc(x.use)}">${esc(x.name)}</button>`).join('');
  $('stMake').addEventListener('click', () => makeScenes());
  $('stScript').addEventListener('input', () => edit({ script: $('stScript').value.slice(0, 40_000) }, 'script'));
  $('stLook').addEventListener('input', () => edit({ look: $('stLook').value }, 'look'));
  $('stLong').addEventListener('change', () => edit({ long: Number($('stLong').value) }));

  // ---------- Watch ----------
  const player = filmPlayer({
    screens: [...$('stScreen').querySelectorAll('video')], veil: $('stVeil'),
    onTime(t) { $('stTime').textContent = `${clock(t)} / ${clock(plan.total)}`; $('stHead').value = t; caption(t); },
    onClip(id) { if (id && id !== chosen && player.playing) { chosen = id; drawStrip(); drawSide(); } },
    onState(on) { $('stPlay').textContent = on ? '❚❚' : '▶'; $('stPlay').setAttribute('aria-label', on ? 'Pause' : 'Play your story'); if (!on && here()) drawSide(); },
    onTrouble: () => toast(`The clip of scene ${story().scenes.findIndex(s => s.id === chosen) + 1} can’t be played. Make another one, or pick another.`, true),
  });
  let plan = { total: 0, clips: [], sounds: [], dips: [] }, shown = { clips: [], sounds: [] };
  const lengths = new Map(), cards = new Map(); // a clip's file → its seconds; the words of a scene without a picture → its card
  function card(s) {
    const text = s.see || s.moves || 'Nothing to see yet', key = `${story().shape} ${text}`;
    if (cards.has(key)) return cards.get(key);
    const [w, h] = SHAPES[story().shape].size.map(n => n / 2), c = Object.assign(document.createElement('canvas'), { width: w, height: h }), pen = c.getContext('2d'), size = Math.round(Math.min(w, h) / 17);
    pen.fillStyle = '#1b2421'; pen.fillRect(0, 0, w, h);
    pen.fillStyle = '#c9d6cf'; pen.font = `${size}px Bricolage, system-ui, sans-serif`; pen.textAlign = 'center'; pen.textBaseline = 'middle';
    const lines = ['']; for (const word of text.split(' ')) { const next = `${lines.at(-1)} ${word}`.trim(); if (pen.measureText(next).width > w * 0.78 && lines.at(-1)) lines.push(word); else lines[lines.length - 1] = next; }
    const some = lines.slice(0, 7); if (lines.length > 7) some[6] += '…';
    some.forEach((l, i) => pen.fillText(l, w / 2, h / 2 + (i - (some.length - 1) / 2) * size * 1.45));
    cards.set(key, c.toDataURL('image/png'));
    return cards.get(key);
  }
  // How long a clip is: its card says so about, the file exactly.
  function secondsIn(it) {
    const k = it.file.file;
    if (!lengths.has(k)) {
      lengths.set(k, Number.parseFloat(it.render.duration) || 5);
      const v = Object.assign(document.createElement('video'), { muted: true, preload: 'metadata', src: url(it) }), end = () => { v.removeAttribute('src'); v.load(); };
      v.onloadedmetadata = () => { if (Number.isFinite(v.duration)) lengths.set(k, v.duration); end(); setPlan(); };
      v.onerror = end;
    }
    return lengths.get(k);
  }
  const parts = more => ({
    newId: freshPageId, said: saidOf, still: s => { const it = pick(s, 'still'); return it && refOf(it); },
    clip(s) { const it = pick(s, 'clip'); return it && { ...refOf(it), seconds: secondsIn(it), talks: Boolean(s.says?.text && !s.says.over && (it.entry.line ? same(it.entry.line.text) === same(s.says.text) : !saidOf(s))) }; },
    ...more,
  });
  function setPlan() {
    shown = filmOf(story(), parts({ card: true }));
    plan = layOut(shown, { lengthOf: c => lengths.get(c.file), soundOf: id => { const s = sounds.find(x => x.id === id); return s && { seconds: s.seconds, loop: Boolean(s.options?.loop) }; } });
    const byId = id => shown.clips.find(c => c.id === id);
    player.set(plan, {
      videoOf: id => { const c = byId(id); return !c ? '' : c.render === 'card' ? card(scene(id)) : `/renders/${encodeURIComponent(c.file)}`; },
      soundUrl: id => { const s = sounds.find(x => x.id === id); return s ? `/sounds/${encodeURIComponent(s.file)}` : ''; },
      lookOf: id => byId(id) || {},
    });
    $('stHead').max = Math.max(plan.total, 0.01);
    if (!player.playing) player.show(Math.min(player.time, plan.total));
    const wanted = story().long, all = plan.total;
    $('stTotal').textContent = wanted ? `You asked for about ${clock(wanted)}.${all > wanted * 1.15 ? ` It is ${clock(all - wanted)} longer.` : all < wanted * 0.85 ? ` It is ${clock(wanted - all)} shorter.` : ''}` : story().scenes.some(s => !pick(s, 'clip')) ? 'A preview, until the clips are made.' : '';
    $('stTotal').classList.toggle('off', Boolean(wanted && Math.abs(all - wanted) > wanted * 0.15));
  }
  function caption(t) {
    const c = plan.clips.findLast(x => x.at <= t + 1e-3), s = c && scene(c.id), text = s?.says?.text;
    const at = text ? phrases(text, spoken(s) || sayingFor(text)).find(p => t - c.at - 0.15 < p.till) : null;
    $('stSaid').textContent = at?.text || '';
  }
  $('stPlay').addEventListener('click', () => player.toggle());
  $('stScreen').addEventListener('click', () => player.toggle());
  $('stHead').addEventListener('input', () => {
    const t = Number($('stHead').value), at = plan.clips.findLast(c => c.at <= t + 1e-3)?.id;
    player.seek(t);
    if (at && at !== chosen) { chosen = at; drawStrip(); drawSide(); bring(); }
  });
  // How long it is in the film: as long as its clip, once there is one.
  const runs = s => plan.clips.find(c => c.id === s.id)?.seconds || secondsOf(s, spoken(s));
  const begins = id => plan.clips.find(c => c.id === id)?.at ?? 0;
  function choose(id, { move = true } = {}) {
    chosen = id;
    if (tab !== 'scene') tab = 'scene';
    if (move) player.seek(begins(id) + 0.01);
    drawStrip(); drawSide();
  }

  // ---------- the strip ----------
  const LABEL = { waiting: 'Waiting', saying: 'Saying the line…', writing: 'Writing the prompt…', written: 'Waiting', making: 'Making it…', failed: 'Didn’t work', left: 'Stopped' };
  const jobOf = (id, what) => work.findLast(i => i.story === story().id && i.scene === id && (!what || i.what === what) && i.state !== 'done');
  const active = () => work.filter(i => i.story === story().id && !['done', 'failed', 'left'].includes(i.state));
  const face = it => (it.file.kind === 'video' ? `<video src="${url(it)}#t=0.1" muted playsinline preload="metadata"></video>` : `<img src="${url(it)}" alt="" loading="lazy" draggable="false">`);
  let laterStrip = false;
  function drawStrip() {
    if (pressing) { laterStrip = true; return; }
    laterStrip = false;
    const all = story().scenes, had = document.activeElement?.closest?.('#stStrip') ? document.activeElement.dataset.scene : '';
    const html = all.map((s, i) => {
      const it = pick(s, 'still') || pick(s, 'clip'), clip = pick(s, 'clip'), job = jobOf(s.id), old = outdated(s, 'still') || outdated(s, 'clip');
      const mark = job ? `${LABEL[job.state] || ''}${job.pct ? ` ${Math.round(job.pct)}%` : ''}` : old ? 'Changed since' : clip ? '' : it ? 'No clip yet' : 'No picture yet';
      return `<li style="--long:${runs(s)}"><button type="button" data-scene="${s.id}" draggable="true" aria-pressed="${s.id === chosen}" aria-label="Scene ${i + 1}: ${esc((s.see || s.says?.text || 'empty').slice(0, 90))}"><span class="st-face">${it ? face(it) : `<em>${esc((s.see || s.moves || '…').slice(0, 80))}</em>`}${clip ? '<i class="st-has" title="It has a clip">▶</i>' : ''}</span><span class="st-row"><b>${i + 1}</b><small>${clock(runs(s))}</small></span><small class="st-mark${job?.state === 'failed' ? ' bad' : job ? ' on' : ''}">${esc(mark)}</small></button></li>`;
    }).join('') + (all.length < MOST_SCENES ? '<li class="st-more"><button type="button" id="stAdd" title="A new scene after the one you picked">＋<small>Scene</small></button></li>' : '');
    if ($('stStrip').dataset.was === html) return;
    $('stStrip').dataset.was = html;
    const left = $('stStrip').scrollLeft;
    $('stStrip').innerHTML = html;
    $('stStrip').scrollLeft = left;
    if (had) $('stStrip').querySelector(`[data-scene="${had}"]`)?.focus({ preventScroll: true });
  }
  const bring = () => $('stStrip').querySelector(`[data-scene="${chosen}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('stStrip').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'stAdd') return addScene();
    choose(b.dataset.scene);
  });
  $('stStrip').addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const all = story().scenes, at = all.findIndex(s => s.id === chosen) + (e.key === 'ArrowLeft' ? -1 : 1);
    if (!all[at]) return;
    if (e.altKey) return shift(e.key === 'ArrowLeft' ? -1 : 1);
    choose(all[at].id); bring();
    $('stStrip').querySelector(`[data-scene="${chosen}"]`)?.focus();
  });
  let dragged = '';
  $('stStrip').addEventListener('dragstart', e => { dragged = e.target.closest?.('[data-scene]')?.dataset.scene || ''; e.dataTransfer.effectAllowed = 'move'; });
  $('stStrip').addEventListener('dragover', e => {
    if (!dragged) return;
    e.preventDefault();
    const over = e.target.closest('[data-scene]'), r = over?.getBoundingClientRect();
    for (const b of $('stStrip').querySelectorAll('.before, .after')) b.classList.remove('before', 'after');
    if (over && over.dataset.scene !== dragged) over.classList.add(e.clientX < r.left + r.width / 2 ? 'before' : 'after');
  });
  $('stStrip').addEventListener('drop', e => {
    const to = $('stStrip').querySelector('.before, .after');
    if (!dragged || !to) return;
    e.preventDefault();
    const all = story().scenes, one = scene(dragged), rest = all.filter(s => s.id !== dragged), at = rest.findIndex(s => s.id === to.dataset.scene) + (to.classList.contains('after') ? 1 : 0);
    edit({ scenes: [...rest.slice(0, at), one, ...rest.slice(at)] });
    chosen = one.id; draw();
  });
  $('stStrip').addEventListener('dragend', () => { dragged = ''; for (const b of $('stStrip').querySelectorAll('.before, .after')) b.classList.remove('before', 'after'); });
  function shift(by) {
    const all = story().scenes.slice(), at = all.findIndex(s => s.id === chosen);
    if (!all[at + by]) return;
    [all[at], all[at + by]] = [all[at + by], all[at]];
    edit({ scenes: all }); draw(); bring();
  }
  function addScene() {
    const all = story().scenes, at = all.findIndex(s => s.id === chosen), near = all[at];
    const one = { id: freshPageId(), see: '', shot: '', moves: '', place: near?.place || null, who: near?.who || null, says: null, seconds: 3, still: null, clip: null };
    edit({ scenes: [...all.slice(0, at + 1), one, ...all.slice(at + 1)] });
    chosen = one.id; tab = 'scene'; draw(); bring();
    $('stSide').querySelector('[data-f="see"]')?.focus();
  }

  // ---------- beside it: the scene, who and where, the film ----------
  const option = (v, name, on) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(name)}</option>`;
  const thumbs = (thing, what, name) => {
    const all = results(thing.id, what), on = pick(thing, what), extra = on && !all.includes(on) ? [on] : [];
    return [...extra, ...all].map(it => `<button type="button" class="st-thumb" data-pick="${it.render.id} ${esc(it.file.file)}" data-what="${what}" data-of="${thing.id}" aria-pressed="${it === on}" title="${it === on ? 'This one is in your story. Click to see it large' : `Use this ${name}`}">${face(it)}</button>`).join('');
  };
  function jobLine(job) {
    if (!job) return '';
    if (job.state === 'failed') return `<p class="st-bad">${esc(job.error)} <button type="button" class="link-btn" data-again="${job.id}">Try again</button></p>`;
    if (job.state === 'left') return `<p class="hint">Stopped. <button type="button" class="link-btn" data-again="${job.id}">Go on</button></p>`;
    return `<p class="hint">${esc(job.stage || LABEL[job.state])}${job.pct ? ` ${Math.round(job.pct)}%` : ''} <button type="button" class="link-btn" data-halt="${job.id}">Stop</button></p>`;
  }
  const busyWith = (id, what) => { const j = jobOf(id, what); return Boolean(j && !['failed', 'left'].includes(j.state)); };
  // A part that changes while you type beside it: pictures, how far it is, who says it.
  const live = (key, html, cls = 'st-made') => `<div class="${cls}" data-live="${key}">${html}</div>`;
  function voiceHtml(s) {
    if (!s.says?.text) return '';
    const s0 = story(), c = castOf(s0, s.says.by), v = voiceOf(s), said = saidOf(s), job = jobOf(s.id, 'line');
    const how = !v ? `${c ? `${esc(c.name || 'They')} has no voice yet. <button type="button" class="link-btn" data-tab="cast">Pick one</button>` : 'The voice that tells it isn’t picked yet. <button type="button" class="link-btn" data-tab="film">Pick one</button>'}`
      : said ? `<button type="button" class="btn small" data-do="hearline">▶ Hear it</button> <button type="button" class="link-btn" data-do="sayagain">Say it again</button>` : '<button type="button" class="btn small" data-do="say">🎙 Say it</button>';
    return `<div class="st-two"><select data-f="by" aria-label="Who says it">${option('', 'The voice that tells it', !s.says.by)}${s0.cast.map(x => option(x.id, x.name || 'No name', s.says.by === x.id)).join('')}</select>${s.says.by ? `<label class="check"><input type="checkbox" data-f="over"${s.says.over ? ' checked' : ''}> <span>Heard, not seen saying it</span></label>` : ''}</div>${job ? jobLine(job) : `<div class="row">${how}</div>`}`;
  }
  function sceneHtml(s) {
    const s0 = story(), n = s0.scenes.indexOf(s) + 1, stills = results(s.id, 'still'), still = pick(s, 'still'), clip = pick(s, 'clip'), full = s0.scenes.length >= MOST_SCENES, long = secondsOf(s, spoken(s));
    return `<div class="st-head"><h2>Scene ${n}</h2><button type="button" class="icon-btn" data-do="left" title="Earlier (Alt ←)" aria-label="Move this scene earlier"${n < 2 ? ' disabled' : ''}>←</button><button type="button" class="icon-btn" data-do="right" title="Later (Alt →)" aria-label="Move this scene later"${n === s0.scenes.length ? ' disabled' : ''}>→</button><button type="button" class="icon-btn" data-do="split" title="Make two scenes of it: its line is cut in two" aria-label="Make two scenes of it"${full ? ' disabled' : ''}>✂</button><button type="button" class="icon-btn" data-do="copy" title="Another shot of the same" aria-label="Add another shot of the same"${full ? ' disabled' : ''}>⧉</button><button type="button" class="icon-btn" data-do="drop" title="Delete this scene" aria-label="Delete this scene">🗑</button></div>
      <label class="st-field"><span>What you see</span><textarea data-f="see" rows="3" maxlength="2000">${esc(s.see)}</textarea></label>
      <div class="st-field"><span id="stShotName">How close</span><div class="seg" role="group" aria-labelledby="stShotName">${Object.entries(SHOTS).map(([k, name]) => `<button type="button" data-shot="${k}" aria-pressed="${s.shot === k}">${name}</button>`).join('')}</div></div>
      ${live('still', `<div class="st-thumbs">${thumbs(s, 'still', 'picture')}</div>${jobLine(jobOf(s.id, 'still'))}${outdated(s, 'still') ? '<p class="hint">You changed this scene since this picture was made.</p>' : ''}<div class="row"><button type="button" class="btn small" data-do="draw"${busyWith(s.id, 'still') ? ' disabled' : ''}>${!still ? 'Draw it' : outdated(s, 'still') ? 'Draw it again' : stills.length ? 'Draw 3 more' : 'Draw one'}</button><button type="button" class="link-btn" data-do="libstill">One from your Library</button></div>`)}
      <label class="st-field"><span>What happens</span><textarea data-f="moves" rows="2" maxlength="2000" placeholder="One simple action, and how the camera moves">${esc(s.moves)}</textarea></label>
      <label class="st-field"><span>What is said</span><textarea data-f="text" rows="2" maxlength="600" placeholder="Nobody says anything">${esc(s.says?.text || '')}</textarea></label>
      ${live('voice', voiceHtml(s))}
      ${live('clip', `<div class="st-thumbs">${thumbs(s, 'clip', 'clip')}</div>${jobLine(jobOf(s.id, 'clip'))}${clip && outdated(s, 'clip') ? '<p class="hint">You changed this scene since this clip was made.</p>' : ''}<div class="row"><button type="button" class="btn small" data-do="clip"${!still || busyWith(s.id, 'clip') ? ' disabled' : ''}>${clip ? 'Make another clip' : 'Make the clip'}</button><button type="button" class="link-btn" data-do="libclip">One from your Library</button></div>`)}
      <details class="st-fold"${foldOpen ? ' open' : ''}><summary>Who, where and how long</summary>
        <label class="st-field"><span>Who it is about</span><select data-f="who">${option('', 'Nobody', !s.who)}${s0.cast.map(x => option(x.id, x.name || 'No name', s.who === x.id)).join('')}</select></label>
        <label class="st-field"><span>Where</span><select data-f="place">${option('', 'As “What you see” says', !s.place)}${s0.places.map(x => option(x.id, x.name || 'No name', s.place === x.id)).join('')}</select></label>
        <label class="st-field"><span>Seconds</span><input type="number" data-f="seconds" min="1" max="20" step="0.5" value="${s.seconds}"></label>${live('long', s.says?.text && long > s.seconds ? `<p class="hint">It stays ${clock(long)}: as long as the line takes.</p>` : '')}
      </details>`;
  }
  let foldOpen = false;
  const voiceOptions = (v, none) => `${option('', none, !v)}${v && !voiceList.some(x => x.id === v.id) ? option(v.id, `${v.name} (deleted)`, true) : ''}${voiceList.map(x => option(x.id, x.name, v?.id === x.id)).join('')}`;
  function castHtml() {
    const s = story();
    return `<h2>Who is in it</h2><p class="hint">Someone you keep on People looks the same in every scene.</p>
      ${s.cast.map(c => { const p = kept.find(x => x.id === c.person); return `<section class="st-who" data-cast="${c.id}">${p ? `<img src="/people/${esc(p.photos[0].file)}" alt="">` : '<i aria-hidden="true">?</i>'}<div><input data-c="name" maxlength="60" value="${esc(c.name)}" aria-label="Name"><select data-c="person" aria-label="Someone you keep">${option('', kept.length ? 'Nobody you keep: as described' : 'As described', !p)}${kept.map(x => option(x.id, `${x.name}, from People`, x.id === c.person)).join('')}</select>${p ? '' : `<textarea data-c="looks" rows="2" maxlength="2000" placeholder="Age, build, hair" aria-label="What they look like">${esc(c.looks)}</textarea>`}<input data-c="wears" maxlength="300" value="${esc(c.wears)}" placeholder="What they wear, in every scene" aria-label="What they wear"><div class="st-two"><select data-c="voice" aria-label="Voice">${voiceOptions(c.voice || p?.voice, 'No voice yet')}</select><button type="button" class="icon-btn" data-hear="${esc((c.voice || p?.voice)?.id || '')}" aria-label="Hear this voice" title="Hear it"${c.voice || p?.voice ? '' : ' disabled'}>▶</button><button type="button" class="icon-btn" data-do="uncast" aria-label="Take ${esc(c.name || 'them')} out" title="Take them out">✕</button></div></div></section>`; }).join('')}
      <div class="row"><button type="button" class="btn small" data-do="cast"${s.cast.length >= MOST_CAST ? ' disabled' : ''}>＋ Someone</button><button type="button" class="link-btn" data-page="people">Keep a new person</button>${voiceList.length ? '' : '<button type="button" class="link-btn" data-page="voices">Make a voice</button>'}</div>
      <h2>Places</h2><p class="hint">The picture of a place is what every wide and medium scene there goes by.</p>
      ${s.places.map(p => `<section class="st-place" data-place="${p.id}"><div class="st-two"><input data-p="name" maxlength="60" value="${esc(p.name)}" aria-label="Name of the place"><button type="button" class="icon-btn" data-do="unplace" aria-label="Take ${esc(p.name || 'this place')} out" title="Take it out">✕</button></div><textarea data-p="looks" rows="2" maxlength="2000" placeholder="What is there, the light, the time of day" aria-label="What it looks like">${esc(p.looks)}</textarea>${live(`place ${p.id}`, `<div class="st-thumbs">${thumbs(p, 'place', 'picture')}</div>${jobLine(jobOf(p.id, 'place'))}${outdated(p, 'place') ? '<p class="hint">You changed this place since this picture was made.</p>' : ''}<div class="row"><button type="button" class="btn small" data-do="place"${busyWith(p.id, 'place') ? ' disabled' : ''}>${outdated(p, 'place') ? 'Draw it again' : pick(p, 'place') ? 'Draw 3 more' : 'Draw it'}</button><button type="button" class="link-btn" data-do="libplace">One from your Library</button></div>`)}</section>`).join('')}
      <button type="button" class="btn small" data-do="newplace"${s.places.length >= MOST_PLACES ? ' disabled' : ''}>＋ Place</button>`;
  }
  const MODELS = [['still', 'words', 'Pictures'], ['person', 'person', 'Pictures with someone you keep'], ['place', 'place', 'Pictures by the picture of a place'], ['clip', 'clip', 'Clips']];
  function filmHtml() {
    const s = story(), music = sounds.filter(x => x.kind === 'music');
    return `<label class="st-field"><span>Name</span><input data-s="title" maxlength="120" value="${esc(s.title)}" placeholder="Name your story"></label>
      <div class="st-field"><span id="stShapeName">Shape</span><div class="seg" role="group" aria-labelledby="stShapeName">${shapeButtons(s)}</div></div>
      <label class="st-field"><span>The look of it all</span><textarea data-s="look" rows="2" maxlength="300" placeholder="Light, colours, mood">${esc(s.look)}</textarea></label>
      <label class="st-field"><span>How long you want it</span><select data-s="long">${LONGS(s.long)}</select></label>
      <div class="st-field"><span>The voice that tells it</span><div class="st-two"><select data-s="teller" aria-label="The voice that tells it">${voiceOptions(s.teller, 'No voice yet')}</select><button type="button" class="icon-btn" data-hear="${esc(s.teller?.id || '')}" aria-label="Hear this voice" title="Hear it"${s.teller ? '' : ' disabled'}>▶</button></div></div>
      <label class="st-field"><span>Music under it</span><select data-s="music">${option('', music.length ? 'None' : 'None yet: make some on Voices', !s.music)}${s.music && !music.some(x => x.id === s.music) ? option(s.music, 'Deleted', true) : ''}${music.map(x => option(x.id, x.title, s.music === x.id)).join('')}</select></label>
      <label class="st-field"><span>Script</span><textarea data-s="script" rows="8" maxlength="40000">${esc(s.script)}</textarea></label>
      <button type="button" class="btn small" id="stAgain">Read it again</button><p class="hint" id="stAgainSay" role="status"></p>
      <div class="row"><button type="button" class="btn small" data-do="large"${s.scenes.some(x => pick(x, 'still')) ? '' : ' disabled'}>See all pictures large</button><button type="button" class="btn small" data-do="print" title="Every scene with its picture and words, to print or save as a PDF">Storyboard on paper</button><button type="button" class="btn small" data-do="early"${shown.clips.some(c => c.render !== 'card') ? '' : ' disabled'} title="What there is now, as a film you can cut">Open in the Video editor</button></div>
      <details class="st-fold"><summary>Which models make it</summary>${MODELS.map(([key, kind, name]) => `<label class="st-field"><span>${name}</span><select data-m="${key}">${option('', `Automatic${orders.best({ ...s, models: {} }, kind) ? `: ${orders.best({ ...s, models: {} }, kind).name}` : ''}`, !s.models[key])}${orders.able(kind).map(m => option(m.id, m.name, s.models[key] === m.id)).join('')}</select></label>`).join('')}</details>`;
  }
  const LONGS = on => [[0, 'As long as it takes'], [15, 'About 15 seconds'], [30, 'About 30 seconds'], [45, 'About 45 seconds'], [60, 'About a minute'], [90, 'About a minute and a half'], [120, 'About 2 minutes'], [180, 'About 3 minutes'], [300, 'About 5 minutes']].map(([n, name]) => option(n, name, n === on)).join('');
  $('stLong').innerHTML = LONGS(0);
  let drawnSide = '', drawnHtml = '';
  // (What you are typing in, or pressing on, stays as it is; what changes beside it does.)
  function drawSide(force = false) {
    if (!here() || !story().scenes.length) return;
    for (const b of $('stTabs').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
    if (!now()) chosen = story().scenes[0].id;
    const html = tab === 'scene' ? sceneHtml(now()) : tab === 'cast' ? castHtml() : filmHtml(), key = `${story().id} ${tab} ${tab === 'scene' ? chosen : ''}`, side = $('stSide');
    if (drawnHtml === html) { later = false; return; }
    const typing = document.activeElement, inIt = side.contains(typing) && typing.matches('textarea, select, input:not([type=checkbox])');
    if (key === drawnSide && (pressing || inIt && !force)) {
      later = true;
      if (pressing) return;
      const fresh = Object.assign(document.createElement('template'), { innerHTML: html });
      for (const part of fresh.content.querySelectorAll('[data-live]')) { const had = side.querySelector(`[data-live="${part.dataset.live}"]`); if (had && !had.contains(typing) && had.innerHTML !== part.innerHTML) had.innerHTML = part.innerHTML; }
      return;
    }
    const at = inIt || !side.contains(typing) ? null : ['do', 'shot', 'pick', 'f', 'shape', 'c', 'p', 's', 'm'].map(k => typing.dataset[k] && `[data-${k}="${CSS.escape(typing.dataset[k])}"]`).find(Boolean), top = key === drawnSide ? side.scrollTop : 0;
    drawnHtml = html; side.dataset.scene = tab === 'scene' ? chosen : ''; side.innerHTML = html; side.scrollTop = top; drawnSide = key; later = false;
    if (at) side.querySelector(at)?.focus({ preventScroll: true });
    if (tab === 'film') drawStart(writing ? 'Reading your script…' : '');
  }
  let later = false, pressing = false;
  // (Between pressing a button and letting go nothing is drawn anew: the click would be lost.)
  root.addEventListener('pointerdown', e => {
    if (!e.target.closest('#stSide, #stStrip') || e.target.closest('select')) return;
    pressing = true;
    if (player.playing && e.target.closest('#stSide')) player.pause();
  }, true);
  const letGo = () => { pressing = false; if (laterStrip) drawStrip(); if (later) drawSide(); };
  root.addEventListener('click', () => { pressing = false; }, true); // (before what the click does, so that is seen at once)
  addEventListener('pointerup', () => setTimeout(letGo, 0));
  addEventListener('pointercancel', letGo);
  $('stSide').addEventListener('focusin', () => { if (player.playing) player.pause(); }); // (or the next scene would come under what you type)
  $('stSide').addEventListener('focusout', () => { merging = ''; if (later) setTimeout(() => { if (later) drawSide(); }, 0); });
  $('stTabs').addEventListener('click', e => { const t = e.target.closest('button')?.dataset.tab; if (t) { tab = t; drawSide(true); } });
  $('stSide').addEventListener('toggle', e => { if (e.target.matches?.('.st-fold') && tab === 'scene') foldOpen = e.target.open; }, true);

  $('stSide').addEventListener('input', e => {
    const d = e.target.dataset, v = e.target.value, text = e.target.matches('textarea, input:not([type=checkbox]):not([type=number])');
    if (!text) return;
    const s = shownScene();
    if (d.f === 'text') {
      // (A line you emptied to write it anew is still said by the same one.)
      if (s.says) heldSays.set(s.id, s.says);
      const had = heldSays.get(s.id), by = had ? castOf(story(), had.by)?.id || null : s.who;
      editScene(s.id, { says: v.trim() ? { text: v, by, over: had ? had.over || !by : !by } : null }, `text ${s.id}`);
    } else if (d.f) editScene(s.id, { [d.f]: v }, `${d.f} ${s.id}`);
    else if (d.c) editIn('cast', e.target.closest('[data-cast]').dataset.cast, { [d.c]: v }, `${d.c} ${e.target.closest('[data-cast]').dataset.cast}`);
    else if (d.p) editIn('places', e.target.closest('[data-place]').dataset.place, { [d.p]: v }, `${d.p} ${e.target.closest('[data-place]').dataset.place}`);
    else if (d.s) edit({ [d.s]: v }, d.s);
    setPlan(); drawStrip(); drawSide(); drawGo();
  });
  const shownScene = () => scene($('stSide').dataset.scene) || now();
  const voiceFrom = el => (el.value ? { id: el.value, name: el.selectedOptions[0].textContent.slice(0, 80) } : null);
  $('stSide').addEventListener('change', e => {
    const d = e.target.dataset, el = e.target, s = shownScene();
    if (el.matches('textarea, input:not([type=checkbox]):not([type=number])')) { merging = ''; return; }
    if (d.f === 'seconds') editScene(s.id, { seconds: Math.min(20, Math.max(1, Number(el.value) || 3)) });
    // (Who is seen saying it is who the scene is about.)
    else if (d.f === 'by') { const by = el.value || null, over = !by || (s.says.by ? s.says.over : false); editScene(s.id, { says: { ...s.says, by, over }, ...(by && !over ? { who: by } : {}) }); }
    else if (d.f === 'over') editScene(s.id, { says: { ...s.says, over: el.checked }, ...(el.checked ? {} : { who: s.says.by }) });
    else if (d.f === 'who') editScene(s.id, { who: el.value || null, ...(s.says && !s.says.over && s.says.by !== (el.value || null) ? { says: { ...s.says, over: true } } : {}) });
    else if (d.f) editScene(s.id, { [d.f]: el.value || null });
    else if (d.c) { const id = el.closest('[data-cast]').dataset.cast; editIn('cast', id, d.c === 'voice' ? { voice: voiceFrom(el) } : { person: el.value || null }); }
    else if (d.s === 'teller') edit({ teller: voiceFrom(el) });
    else if (d.s === 'long') edit({ long: Number(el.value) });
    else if (d.s) edit({ [d.s]: el.value || null });
    else if (d.m) { const { [d.m]: _, ...rest } = story().models; edit({ models: el.value ? { ...rest, [d.m]: el.value } : rest }); } // eslint-disable-line no-unused-vars
    draw(true);
  });
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return undefined;
    const d = b.dataset, s = b.closest('#stSide') ? shownScene() : now();
    if (d.shape) { edit({ shape: d.shape }); return draw(true); }
    if (d.shot) { editScene(s.id, { shot: s.shot === d.shot ? '' : d.shot }); return draw(true); }
    if (d.tab && b.closest('#stSide')) { tab = d.tab; return drawSide(true); }
    if (d.page) return openPage(d.page);
    if (d.hear) return hear(d.hear);
    if (d.again) return act('again', { story: story().id, item: d.again });
    if (d.halt) return act('stop', { story: story().id, item: d.halt });
    if (b.id === 'stAgain') return makeScenes(true);
    if (d.pick) return pickOne(d);
    const place = b.closest('[data-place]')?.dataset.place, who = b.closest('[data-cast]')?.dataset.cast;
    if (d.do === 'left') return shift(-1);
    if (d.do === 'right') return shift(1);
    if (d.do === 'drop') return dropScene(s);
    if (d.do === 'draw') return start('stills', [s], pick(s, 'still') && !outdated(s, 'still') && results(s.id, 'still').length ? 3 : 1);
    if (b.id === 'stFresh') { if (step().step === 'voices') { without.add(story().id); return drawGo(); } return start(changedNow().kind, changedNow().scenes); }
    if (d.do === 'split' || d.do === 'copy') {
      const all = story().scenes, two = d.do === 'split' ? splitScene(s, freshPageId) : [s, { ...s, id: freshPageId(), shot: '', says: null, still: null, clip: null }];
      edit({ scenes: all.flatMap(x => (x === s ? two : [x])) });
      draw(true); choose(two[1].id); bring();
      return toast(d.do === 'split' ? 'Two scenes now. Say how close each one is, and what you see.' : 'Another shot of the same. Say how close it is, and what you see.');
    }
    if (d.do === 'hearline') return hearLine(saidOf(s));
    if (d.do === 'say') return start('lines', [s]);
    if (d.do === 'sayagain') return start('lines', [s], 1, { again: true });
    if (d.do === 'large') { const all = story().scenes.map(x => pick(x, 'still')).filter(Boolean); return watch(all, Math.max(0, all.indexOf(s && pick(s, 'still')))); }
    if (['libstill', 'libclip', 'libplace'].includes(d.do)) {
      const into = d.do === 'libplace' ? place : s.id;
      return library(d.do === 'libclip' ? 'video' : 'image', it => {
        const ref = { render: it.render.id, file: it.file.file };
        if (d.do === 'libplace') editIn('places', into, { still: ref }); else editScene(into, { [d.do === 'libclip' ? 'clip' : 'still']: ref });
        refresh().then(() => { index(); draw(true); });
      });
    }
    if (d.do === 'clip') return start('clips', [s]);
    if (d.do === 'place') { const p = story().places.find(x => x.id === place); return start('places', [p], pick(p, 'place') && !outdated(p, 'place') ? 3 : 1); }
    if (d.do === 'cast') { edit({ cast: [...story().cast, { id: freshPageId(), name: '', looks: '', wears: '', person: null, voice: null }] }); draw(true); return [...$('stSide').querySelectorAll('[data-c="name"]')].at(-1)?.focus(); }
    if (d.do === 'newplace') { edit({ places: [...story().places, { id: freshPageId(), name: '', looks: '', still: null }] }); draw(true); return [...$('stSide').querySelectorAll('[data-p="name"]')].at(-1)?.focus(); }
    if (d.do === 'uncast') { edit({ cast: story().cast.filter(c => c.id !== who), scenes: story().scenes.map(x => ({ ...x, who: x.who === who ? null : x.who, says: x.says?.by === who ? { ...x.says, by: null, over: true } : x.says })) }); return draw(true); }
    if (d.do === 'unplace') { edit({ places: story().places.filter(p => p.id !== place), scenes: story().scenes.map(x => (x.place === place ? { ...x, place: null } : x)) }); return draw(true); }
    if (d.do === 'print') return printBoard();
    if (d.do === 'early') { const news = film ? story().scenes.filter(x => pick(x, 'still') || pick(x, 'clip')).filter(x => !inFilm(x)) : []; return news.length ? updateFilm(news) : toFilm(); }
    return undefined;
  });
  function dropScene(s) {
    const all = story().scenes, at = all.indexOf(s);
    edit({ scenes: all.filter(x => x !== s) });
    chosen = (story().scenes[at] || story().scenes[at - 1])?.id || null;
    draw(true);
    toast(`Scene ${at + 1} is out.`, false, { label: '↶ Undo', run: () => back(undo, redo) });
  }
  function pickOne({ pick: key, what, of }) {
    const it = items.get(key), thing = what === 'place' ? story().places.find(p => p.id === of) : scene(of);
    if (!it || !thing) return;
    if (pick(thing, what) === it) return watch(results(of, what).includes(it) ? results(of, what) : [it], Math.max(0, results(of, what).indexOf(it)));
    if (what === 'place') editIn('places', of, { still: refOf(it) }); else editScene(of, { [what]: refOf(it) });
    draw(true);
    if (what !== 'place') player.seek(begins(of) + 0.01);
  }

  // ---------- the one button ----------
  const unsaid = s => Boolean(voiceOf(s) && !saidOf(s));
  const mute = s => Boolean(s.says?.text && !voiceOf(s) && !without.has(story().id));
  // What went into the film of it is what it is now. (Also when you took it out of the film: it isn't put back.)
  let nowPut = {};
  const inFilm = s => { const a = story().put[s.id], b = nowPut[s.id]; return Boolean(a && b && a.render === b.render && a.file === b.file && a.sound === b.sound); };
  const step = () => { const s = { ...whole(), film: film ? story().film : null }; if (film) nowPut = putOf(filmOf(story(), parts())); return nextStep(s, ref => Boolean(item(ref)), { mute, unsaid, inFilm }); };
  const some = (n, what) => (n === 1 ? what : many(n, what));
  const DO = {
    voices: () => 'Pick the voices',
    lines: n => `Say the ${some(n, 'line')}`, places: n => `Draw the ${some(n, 'place')}`, stills: n => `Draw the ${some(n, 'picture')}`, clips: n => `Make the ${some(n, 'clip')}`,
    film: () => 'Open it as a film', update: n => `Put ${n === 1 ? 'the new scene' : `${n} new scenes`} in your film`,
  };
  // Who speaks and has no voice yet.
  function voiceless(scenes) {
    const names = [...new Set(scenes.map(s => castOf(story(), s.says.by)?.name || 'the voice that tells it'))], some = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
    return some.length > 1 ? `${some.slice(0, -1).join(', ')} and ${some.at(-1)}` : some[0];
  }
  const DOING = { line: 'Saying the lines', place: 'Drawing the places', still: 'Drawing the pictures', clip: 'Making the clips' };
  const WHY = {
    lines: 'Then every scene is as long as its line really takes.', places: 'First the places: every scene there goes by this picture, so it stays the same place.',
    stills: 'One picture for every scene. You can ask for more where one isn’t right.', clips: 'Every picture comes alive. Look through them first: a clip starts from its picture.',
    film: 'Cut it, add titles and sounds, and export it in the Video editor.', update: 'What you cut and changed in the film stays.',
  };
  const WHAT = { lines: 'line', places: 'place', stills: 'still', clips: 'clip' };
  function timeOf(next) {
    const what = WHAT[next.step], list = next.step === 'places' ? next.places : next.scenes;
    if (!what || what === 'line') return null;
    return orders.time(whole(), list, what);
  }
  // Scenes that say something else than what their picture was drawn from, or their clip made from.
  function changedNow() {
    const all = story().scenes, stills = all.filter(s => outdated(s, 'still'));
    return stills.length ? { kind: 'stills', scenes: stills } : { kind: 'clips', scenes: all.filter(s => outdated(s, 'clip')) };
  }
  // What ElevenLabs takes for what wasn't said yet. (The same words in the same voice are paid for once.)
  // wanted: [{ x: scene, voice, said }], as it was at the click.
  function costs(wanted, what, again = false) {
    const all = new Map(wanted.filter(w => w.voice && paid(w.voice) && (again || !w.said) && (what === 'line' || !w.x.says.over)).map(w => [`${w.voice.id} ${same(w.x.says.text)}`, w]));
    return [...all.values()].reduce((n, w) => n + credits(w.voice, same(w.x.says.text).length), 0);
  }
  const nameOf = i => { const at = story().scenes.findIndex(s => s.id === i.scene); return at >= 0 ? `Scene ${at + 1}` : placeOf(story(), i.scene)?.name || 'A place'; };
  const namesOf = list => `${list.slice(0, 3).map(nameOf).join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`;
  function drawGo() {
    if (!story().scenes.length) return;
    const on = active(), all = work.filter(i => i.story === story().id), bad = all.filter(i => i.state === 'failed'), left = all.filter(i => i.state === 'left'), next = step();
    const n = next.step === 'places' ? next.places.length : next.scenes.length, secs = timeOf(next);
    $('stGo').hidden = on.length > 0;
    $('stGo').disabled = ordering || Boolean(writing);
    $('stGo').textContent = ordering ? 'One moment…' : `${DO[next.step](n)}${secs ? ` · ${words(secs)}` : ''}`;
    $('stStop').hidden = !on.length;
    $('stOn').hidden = on.length > 0 || !left.length;
    $('stOn').textContent = left.length > 1 ? `Go on with these ${left.length}` : 'Go on with it';
    $('stOff').hidden = on.length > 0 || !(bad.length + left.length);
    const busy = on.find(i => ['saying', 'writing', 'making'].includes(i.state)), total = batch.size || on.length, ready = total - on.length;
    const old = on.length || bad.length || left.length ? null : changedNow();
    $('stFresh').hidden = !old || !(old.scenes.length || next.step === 'voices');
    $('stFresh').disabled = ordering;
    if (old) $('stFresh').textContent = next.step === 'voices' ? 'Go on without' : `${old.kind === 'stills' ? 'Draw' : 'Make'} the ${old.scenes.length === 1 ? `changed ${old.kind === 'stills' ? 'picture' : 'clip'}` : `${old.scenes.length} changed ones`} again`;
    $('stShare').hidden = !on.length;
    $('stShare').value = on.length ? (ready + (busy?.pct || 0) / 100) / total : 0;
    $('stSays').textContent = on.length ? `${DOING[(busy || on[0]).what]}: ${ready} of ${total} done. ${busy ? `${nameOf(busy)}: ${busy.stage || LABEL[busy.state]}` : 'Waiting its turn…'} You can leave this page: it goes on while Prompt Maker runs.`
      : bad.length ? `${namesOf(bad)} didn’t work: ${bad[0].error}${left.length ? ` ${left.length} more stopped.` : ''}` : left.length ? `${namesOf(left)} stopped before ${left.length === 1 ? 'it was' : 'they were'} done. Nothing starts again by itself.` : next.step === 'voices' && !voiceList.length ? 'Somebody speaks, and you have no voices yet. Make one on Voices & sound, or go on without.' : next.step === 'voices' ? `No voice yet for ${voiceless(next.scenes)}. With one, they sound the same all through.` : WHY[next.step];
  }
  const batch = new Set();
  $('stGo').addEventListener('click', () => {
    const next = step();
    if (next.step === 'voices') {
      if (!voiceList.length) return openPage('voices');
      const c = next.scenes.map(s => castOf(story(), s.says.by)).find(Boolean);
      tab = c ? 'cast' : 'film';
      drawSide(true);
      const pickIt = $('stSide').querySelector(c ? `[data-cast="${c.id}"] [data-c="voice"]` : '[data-s="teller"]');
      pickIt?.closest('section, .st-field').scrollIntoView({ block: 'nearest' });
      return pickIt?.focus({ preventScroll: true });
    }
    if (next.step === 'film') return toFilm();
    if (next.step === 'update') return updateFilm(next.scenes);
    return start(next.step, next.step === 'places' ? next.places : next.scenes);
  });
  $('stOn').addEventListener('click', () => act('again', { story: story().id }));
  $('stStop').addEventListener('click', () => stopWork());
  $('stOff').addEventListener('click', () => act('seen', { ids: work.filter(i => i.story === story().id && ['failed', 'left'].includes(i.state)).map(i => i.id) }));
  const stopWork = () => act('stop', { story: story().id });
  async function act(what, body) { try { took((await api(`/api/stories/work/${what}`, { method: 'POST', body })).items); } catch (err) { fail(err); } }

  // Asks before something that is paid for, or takes long.
  const ask = (title, text, yes) => new Promise(done => {
    const box = $('stAsk');
    $('stAskTitle').textContent = title; $('stAskText').textContent = text; $('stAskYes').textContent = yes;
    box.returnValue = '';
    box.addEventListener('close', () => done(box.returnValue === 'yes'), { once: true });
    box.showModal();
  });
  // (Everything is as it was at the click: what you change or pick while it is being got ready isn't in it.)
  async function start(kind, list, count = 1, { again = false } = {}) {
    if (ordering || writing) return undefined;
    const s = whole(), id = s.id, what = WHAT[kind], mind = brain(), where = what === 'place' ? 'places' : 'scenes';
    if (what !== 'line' && !mind) return toast('Pick a Brain in the top bar first: it writes the prompts.', true);
    const wanted = list.map(x => ({ x: s[where].find(k => k.id === x.id) || x, voice: what === 'place' ? null : voiceOf(x), said: what === 'place' ? null : saidOf(x) }));
    const redo = new Set(what === 'line' ? [] : list.filter(x => outdated(story()[where].find(k => k.id === x.id) || x, what)).map(x => x.id)), key = what === 'clip' ? 'clip' : 'still';
    ordering = true; orders.hold(mind); bar(); drawGo();
    try {
      if (wanted.some(w => w.voice && paid(w.voice))) await known().catch(() => {});
      const asks = what === 'line' || what === 'clip' ? costs(wanted, what, again) : 0, secs = what === 'line' ? null : orders.time(s, list, what);
      if (asks || (secs && secs * count > 600) || (what === 'clip' && list.length > 2)) {
        const names = [...new Set(wanted.filter(w => w.voice && paid(w.voice) && (again || !w.said)).map(w => w.voice.name))], alone = what === 'clip' ? wanted.filter(w => w.x.says?.text && !w.x.says.over && !w.voice).length : 0, model = what === 'clip' && orders.best(s, 'clip');
        const text = [asks ? `${names.join(', ')} ${names.length > 1 ? 'are ElevenLabs voices' : 'is an ElevenLabs voice'}: this uses about ${asks.toLocaleString('en')} credits.` : '', secs ? `It takes ${words(secs * count)} on your graphics card.` : what === 'clip' ? 'Each clip can take several minutes.' : '',
          model ? `Made with ${model.name}.` : '', alone ? `In ${many(alone, 'scene')} somebody speaks without a voice you picked: the model makes one up each time.` : '', what === 'line' ? '' : 'You can leave this page: it goes on while Prompt Maker runs.'].filter(Boolean).join(' ');
        if (!await ask(again ? 'Say it again?' : `${DO[kind](list.length)}?`, text, 'Yes, start')) return undefined;
      }
      if (!story().folder && what !== 'line') { const f = await folder(s.title || 'My story').catch(() => null); if (f) { pages = pages.map(p => (p.id === id ? { ...p, folder: f } : p)); keep(); } }
      const made = [];
      for (const { x, voice, said } of wanted) {
        made.push(what === 'line' ? { scene: x.id, what, title: x.says.text.slice(0, 120), order: { voice: voice.id, text: x.says.text, ...(again ? { again: true } : {}) } }
          : what === 'place' ? await orders.place(s, x, count) : what === 'still' ? await orders.still(s, x, count) : await orders.clip(s, x, { still: x.still, voice, said }));
      }
      await settled();
      const { items: all } = await api('/api/stories/work', { method: 'POST', body: { story: id, items: made.map(i => ({ ...i, folder: pages.find(p => p.id === id)?.folder || null })) } });
      // (What you picked makes room for what you have made again.)
      if (story().id === id && story()[where].some(x => redo.has(x.id) && x[key])) edit({ [where]: story()[where].map(x => (redo.has(x.id) ? { ...x, [key]: null } : x)) });
      took(all);
    } catch (err) { toast(friendly(err), true, err.page ? { label: err.page === 'people' ? 'Open People' : 'Open Models', run: () => openPage(err.page) } : null); } finally { ordering = false; orders.hold(null); bar(); drawGo(); }
    return undefined;
  }
  // One recording, to hear it on its own.
  const line = new Audio();
  function hearLine(s) { if (!s) return; player.pause(); line.src = `/sounds/${encodeURIComponent(s.file)}`; line.play().catch(() => toast('This recording can’t be played. Say it again.', true)); }

  // ---------- what is being made ----------
  let timer = 0, before = new Map();
  async function look() { const r = await api('/api/stories/work').catch(() => null); if (r) work = r.items; }
  function took(all) { work = all; changed().catch(() => {}); poll(); }
  async function changed() {
    const was = before, mineNow = work.filter(i => i.story === story().id);
    before = new Map(work.map(i => [i.id, i.state]));
    for (const i of mineNow) if (!['done', 'failed', 'left'].includes(i.state)) batch.add(i.id);
    if (!active().length) batch.clear();
    // (Something is ready, or another window saw it first and it is gone from the list.)
    const ready = work.filter(i => i.state === 'done'), news = [...was].some(([id, state]) => !['done', 'failed', 'left'].includes(state) && !work.some(i => i.id === id && !['done'].includes(i.state)));
    if (ready.length || news) {
      await Promise.all([refresh(), heard(), people().then(p => { kept = p; }, () => {})]);
      index(); soundsChanged();
      if (ready.length) api('/api/stories/work/seen', { method: 'POST', body: { ids: ready.map(i => i.id) } }).catch(() => {});
      work = work.filter(i => i.state !== 'done');
      if (here()) setPlan();
      if (!active().length && ready.length && !here()) toast('Your story is ready for the next step.', false, { label: 'Open Story', run: () => openPage('story') });
    }
    if (here()) { drawStrip(); drawSide(); drawGo(); }
  }
  function poll() {
    clearTimeout(timer);
    if (!work.some(i => !['done', 'failed', 'left'].includes(i.state))) return;
    timer = setTimeout(async () => { await look(); await changed().catch(() => {}); poll(); }, here() && !document.hidden ? 1200 : 5000);
  }

  // ---------- the film ----------
  async function toFilm() {
    const had = story().film && await editor.film(story().film).catch(() => null);
    if (had) { openPage('video-editor'); return editor.show(story().film); }
    const fresh = filmOf(story(), parts()), id = story().id;
    if (!fresh.clips.length) return toast('Draw a picture first.', true);
    const at = await editor.add(fresh);
    if (!at) return undefined;
    pages = pages.map(p => (p.id === id ? { ...p, film: at, put: putOf(fresh) } : p));
    keep();
    film = await editor.film(at).catch(() => null);
    const less = story().scenes.length - fresh.clips.length;
    openPage('video-editor');
    return toast(`Your story is a film now.${less ? ` ${many(less, 'scene')} without a picture ${less === 1 ? 'is' : 'are'} left out.` : ''} Cut it, add titles, and press Export video.`);
  }
  async function updateFilm(scenes) {
    film = await editor.film(story().film).catch(() => null);
    if (!film) return toFilm(); // (you deleted it meanwhile)
    const s = story(), fresh = filmOf(s, parts()), ids = scenes.map(x => x.id), all = putOf(fresh);
    try {
      film = await editor.change(s.film, f => withNews(f, fresh, ids, { put: s.put, seconds: id => { const it = pick(scene(id), 'clip'); return it && secondsIn(it); } }));
      pages = pages.map(p => (p.id === s.id ? { ...p, put: { ...p.put, ...Object.fromEntries(ids.filter(id => all[id]).map(id => [id, all[id]])) } } : p));
      keep();
      openPage('video-editor'); await editor.show(s.film);
      toast(`${scenes.length === 1 ? 'The new scene is' : `${scenes.length} new scenes are`} in your film, and what you cut is as it was. ↶ Undo takes ${scenes.length === 1 ? 'it' : 'them'} out again.`);
    } catch (err) { fail(err); }
    return undefined;
  }

  // ---------- on paper ----------
  async function printBoard() {
    const s = story(), sheet = $('stPaper');
    sheet.innerHTML = `<h1>${esc(s.title || 'Storyboard')}</h1><p>${many(s.scenes.length, 'scene')} · ${clock(plan.total)} · ${esc(SHAPES[s.shape].name)}${s.look ? ` · ${esc(s.look)}` : ''}</p><ol>${s.scenes.map((x, i) => { const it = pick(x, 'still'), by = x.says && castOf(s, x.says.by); return `<li><div class="st-paper-face" style="aspect-ratio:${SHAPES[s.shape].ratio}">${it ? `<img src="${url(it)}" alt="">` : ''}</div><b>${i + 1}</b> <small>${clock(secondsOf(x, spoken(x)))}${x.shot ? ` · ${SHOTS[x.shot]}` : ''}${placeOf(s, x.place) ? ` · ${esc(placeOf(s, x.place).name)}` : ''}</small><p>${esc(x.see)}</p>${x.moves ? `<p><i>${esc(x.moves)}</i></p>` : ''}${x.says?.text ? `<p>${esc(by?.name || 'Voice')}: “${esc(x.says.text)}”</p>` : ''}</li>`; }).join('')}</ol>`;
    await Promise.all([...sheet.querySelectorAll('img')].map(i => i.decode().catch(() => {})));
    document.body.classList.add('st-printing');
    try { window.print(); } finally { document.body.classList.remove('st-printing'); sheet.replaceChildren(); }
  }

  // ---------- all of it ----------
  function draw(force = false) {
    bar(); drawStart(writing ? 'Reading your script…' : '');
    if (!story().scenes.length) { player.pause(); setPlan(); return; }
    if (!now()) chosen = story().scenes[0].id;
    $('stFrame').style.setProperty('--ratio', SHAPES[story().shape].ratio);
    setPlan(); drawStrip(); drawSide(force); drawGo();
  }
  document.addEventListener('keydown', e => {
    if (!here() || document.querySelector('dialog[open]') || e.target.closest?.('#assistant')) return;
    const typing = e.target.matches?.('input, textarea, select');
    if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase()) && !typing) { e.preventDefault(); if (e.key.toLowerCase() === 'y' || e.shiftKey) back(redo, undo); else back(undo, redo); }
    else if (e.key === ' ' && !typing && !e.target.closest?.('button, summary, a') && story().scenes.length) { e.preventDefault(); player.toggle(); }
  });
  return { open, close() { player.pause(); }, brainChanged() { if (here()) { drawStart(writing ? 'Reading your script…' : ''); drawGo(); } }, get busy() { return active().length > 0; } };
}
