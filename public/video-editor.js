// The Video editor: your videos in the order you want, the moments you keep, and the voices, effects and music under them.
// A film only describes this: the videos and the sounds themselves are never changed.
import { FPS, LONGEST_FADE, LOUDEST, MOST_SOUNDS, SHORTEST, STARTS_AT, anchor, layOut, rateOf, round, splitClip, withoutClip } from './film-sound.js';
import { filmPicker } from './film-picker.js';
import { filmPlayer } from './film-player.js';
import { filmPanels, sizeName } from './film-panels.js';
import { drawnFor, filmStage } from './film-stage.js';
import { NAMES, clock, filmTimeline } from './film-timeline.js';
import { filmSize, titlesOf, tidied, placed } from './film-words.js';
import { earlierVersions, freshPageId, pageKeeper } from './page-keeper.js';
import { bringFile, isPicture, isSound } from './own-files.js';
import { openCamera } from './camera.js';
import { artNow, logoPicker, lookAgain } from './film-logo.js';

const MOST_FILMS = 100, MOST_CLIPS = 60, STILL_FOR = 4, STILL_MOST = 600, SHELF = 60; // (a picture: how many seconds at first, and at most; and how many you see at once to choose from)
// makeSound(kind): opens the page where sounds are made.
// create(): the page where videos are made. brought(entry): a file of yours came into the Library.
export function createVideoEditor({ api, items, esc, save, watch, library, toast, makeSound, create, brought, saveCapture }) {
  const $ = id => document.getElementById(id);
  const root = $('view-video-editor');
  // A film is { id, title, clips, sounds, dip, shape, titles, captions, even, fps } (see film-sound.js and film-words.js) and never changed as it is: every edit makes a new one,
  // so Undo and the server can keep the one before.
  const EMPTY = { title: '', clips: [] };
  let pages = null, current = 0, revision = '', dirty = false, saving = false, oldServer = false;
  const undo = [], redo = [];
  let merging = '', edited = 0; // what is being typed or slid (that is one step for Undo), and when the last edit was
  let videos = new Map(), known = false; // render/file → { entry, render, file }, once the Library has been read
  const lengths = new Map(), sizes = new Map(); // render/file → seconds, and [width, height]
  let mine = new Map(), heard = null; // sound id → what was made on Voices & sound; heard: it has been read (false: it couldn't be)
  let soundtrack = true, own = true; // false: the running app is older than this page and knows no sounds in a film, or takes in no files of yours
  let available = [], pictures = [], shelf = 'video', onShelf = SHELF, busy = false, playing = false, result = null;
  let selected = null, picked = null; // the clip, or the sound or title, that is picked: one of the two
  let panel = ''; // what is beside the picture instead: 'captions', 'shape' or 'checks'
  let loading = 0, asked = 0, reading = 0; // reading: the Library is being asked for
  let sliding = false; // a slider is being moved
  let typing = ''; // the number that is being typed: it isn't written over
  const key = it => `${it.render.id}/${it.file.file}`;
  const source = it => `/renders/${encodeURIComponent(it.file.file)}`;
  const soundFile = s => `/sounds/${encodeURIComponent(s.file)}`;
  const film = () => pages?.[current] || EMPTY;
  const elsewhere = () => root.inert || !root.classList.contains('active') || document.querySelector('dialog[open], #lightbox:not([hidden])'); // (keys are for something else)
  const clips = () => film().clips;
  const ref = c => `${c.render}/${c.file}`;
  const clipOf = it => ({ id: freshPageId(), render: it.render.id, file: it.file.file, start: 0, ...(it.file.kind === 'image' ? { end: STILL_FOR, still: true } : { end: null }) });
  const found = c => videos.get(ref(c));
  const length = c => (c.still ? STILL_MOST : lengths.get(ref(c)));
  const ratioOf = c => { const s = sizes.get(ref(c)); return s && s[0] / s[1]; };
  const seconds = c => Math.max(0, (c.end ?? length(c) ?? 0) - c.start);
  const title = it => it.entry.theme || it.file.name || (it.file.kind === 'image' ? 'Untitled picture' : 'Untitled video');
  const pictureLost = t => known && !videos.has(`${t.picture.render}/${t.picture.file}`);
  const pictureName = t => { const it = videos.get(`${t.picture.render}/${t.picture.file}`); return it ? title(it) : known ? 'a deleted picture' : '…'; };
  const called = c => (found(c) ? title(found(c)) : known ? `This ${c.still ? 'picture' : 'video'} was deleted` : '…');

  // ---------- opening and saving ----------
  const keeper = pageKeeper({
    kind: 'film', what: 'Video editor', toast: (...say) => toast(...say),
    renamed(was, id) { for (const w of coming?.queue || []) if (w.into === was) w.into = id; },
    get: () => (pages ? { pages, current } : null), read: () => api('/api/films'), busy: () => Boolean(line.dragging || busy || sliding), api,
    set(book) { // (another window saved first: its work and ours)
      const open = film();
      ({ pages, current, revision } = book);
      if (film() !== open) showFilm(); else filmBar();
    },
  });
  // Keep just the latest edit while a write is on its way.
  async function keep() {
    if (oldServer || !pages) return;
    dirty = true;
    keeper.changed();
    if (saving) return;
    saving = true;
    $('veRetry').hidden = true;
    $('veKept').textContent = 'Saving…';
    try {
      while (dirty) {
        dirty = false;
        ({ revision } = await keeper.save(() => api('/api/films', { method: 'PUT', body: { pages, current, revision } })));
      }
      $('veKept').textContent = 'Edits saved';
    } catch (err) {
      dirty = true;
      $('veKept').textContent = `Not saved. ${err.message}`;
      $('veRetry').hidden = false;
    } finally { saving = false; }
  }
  $('veRetry').addEventListener('click', keep);
  window.addEventListener('beforeunload', e => { if (dirty || saving || coming) e.preventDefault(); });

  let opening = null;
  function openFilms() {
    if (pages && (dirty || saving || busy || oldServer)) return Promise.resolve();
    return opening ||= readFilms().finally(() => { opening = null; });
  }
  async function readFilms() {
    if (!pages) root.inert = true; // (nothing to change yet)
    try {
      const book = await api('/api/films');
      if (pages && (book.revision === revision || dirty || saving || busy)) return;
      soundtrack = book.soundtrack === true; own = book.own === true;
      $('veOwn').hidden = $('veCamera').hidden = $('veAddLogo').hidden = !own;
      root.inert = true; // (another window changed your films: nothing to edit until they are here)
      const kept = await keeper.opened(book);
      ({ pages, current, revision } = kept);
      $('veEarlier').hidden = !keeper.able;
      $('veKept').textContent = 'Edits saved';
      showFilm();
      if (kept.recovered) keep();
    } catch (err) {
      if (pages) return; // (the next save says so)
      // The page can be newer than the running app: it cuts and saves videos all the same, and keeps no unfinished film.
      oldServer = err.status === 404;
      if (oldServer) { pages = [EMPTY]; soundtrack = false; showFilm(); }
      $('veKept').textContent = oldServer ? 'Unfinished films aren’t kept yet. Restart Prompt Maker in Settings → Updates to finish the update.' : `Couldn’t open your films. ${err.message}`;
    } finally { root.inert = false; }
  }

  // ---------- one film ----------
  const blank = p => !p.clips.length && !p.title && !p.sounds?.length && !p.titles?.length;
  // Undo goes on where it was on this film.
  function resume() {
    const take = had => { undo.splice(0, undo.length, ...had.undo); redo.splice(0, redo.length, ...had.redo); };
    const open = film();
    take(keeper.stepsOf(open));
    if (!undo.length) keeper.storedSteps(open).then(had => { if (had && film() === open && !undo.length && !redo.length) { take(had); filmBar(); } });
  }
  function filmBar() {
    $('veFilm').replaceChildren(...(pages || [EMPTY]).map((p, i) => new Option(`${i + 1}. ${p.title || (p.clips.length ? `${p.clips.length} clip${p.clips.length === 1 ? '' : 's'}` : 'New film')}`, i)));
    $('veFilm').value = String(current);
    $('veUndo').disabled = busy || !undo.length;
    $('veRedo').disabled = busy || !redo.length;
    $('veNew').disabled = busy || !pages || blank(film());
    $('veDelete').disabled = busy || !pages || (pages.length < 2 && blank(film()));
  }
  function showFilm() {
    stop();
    merging = '';
    result = null;
    $('veResult').hidden = true;
    $('veTitle').value = film().title;
    status(''); trouble('');
    say('');
    resume();
    player.forget();
    picked = null; panel = '';
    selected = (clips().find(c => c.id === selected) || clips()[0])?.id ?? null;
    filmBar(); renderLibrary(); refresh();
    player.seek(0);
  }
  function switchFilm(index) {
    current = index;
    keeper.name(pages);
    keep();
    showFilm();
  }
  // The video that was just made is of the film as it was then: it is in the Library, and no longer beside this one.
  function changedSince() {
    if (!result) return;
    result = null;
    $('veResult').hidden = true;
    status('Changed since you exported it. The video you made is in your Library.');
  }
  // step: what is being typed or slid; the same one again is the same step.
  function edit(change, step = '') {
    if (!pages) return;
    trouble('');
    // (Arrow keys: what you press in one go is one step.)
    if (!step || step !== merging || step.startsWith('keys') && performance.now() - edited > 1200) undo.push(film());
    edited = performance.now();
    if (undo.length > 200) undo.shift();
    merging = step;
    redo.length = 0;
    // (A film that only begins now is as loud as the web wants; one from before stays as loud as it was.)
    pages[current] = tidied({ ...film(), ...(!clips().length && film().even === undefined && !('even' in change) ? { even: true } : {}), ...change });
    changedSince();
    keeper.noteSteps(film(), undo, redo);
    filmBar();
    keep();
  }
  const editClip = (id, change, step) => edit({ clips: clips().map(c => (c.id === id ? { ...c, ...change } : c)) }, step);
  function history(from, to) {
    if (busy || line.dragging || !from.length) return;
    stop();
    merging = '';
    to.push(film());
    pages[current] = { ...from.pop(), id: film().id };
    changedSince();
    keeper.noteSteps(film(), undo, redo);
    $('veTitle').value = film().title;
    if (!chosen() && !chosenSound() && !chosenTitle()) { picked = null; selected = clips()[0]?.id ?? null; }
    say('');
    filmBar(); renderLibrary(); refresh();
    keep();
  }
  $('veUndo').addEventListener('click', () => history(undo, redo));
  $('veRedo').addEventListener('click', () => history(redo, undo));
  document.addEventListener('keydown', e => {
    if (elsewhere() || !(e.ctrlKey || e.metaKey)) return;
    if (e.target.closest?.('#assistant') || (e.target.matches?.('input:not([type=range]):not([type=checkbox]), textarea') && e.target.id !== 'veTitle')) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    if (key === 'y' || e.shiftKey) history(redo, undo); else history(undo, redo);
  });
  // A film beside the ones there are; an empty one that is open is used for it.
  function addFilm(made) {
    if (!blank(film())) {
      if (pages.length >= MOST_FILMS) return toast('You can keep 100 films. Delete one to make room.', true);
      pages = [...pages, made];
      switchFilm(pages.length - 1);
    } else { edit({ ...Object.fromEntries(['sounds', 'dip', 'shape', 'titles', 'captions', 'even', 'fps'].map(k => [k, undefined])), ...made }); showFilm(); }
    return true;
  }
  $('veFilm').addEventListener('change', () => switchFilm(Number($('veFilm').value)));
  $('veNew').addEventListener('click', () => { if (addFilm({ ...EMPTY })) $('veTitle').focus(); });
  $('veDelete').addEventListener('click', () => {
    if (busy || !pages) return;
    const had = !blank(film());
    keeper.leaving(film());
    pages = pages.length > 1 ? pages.filter((_, i) => i !== current) : [{ ...EMPTY }];
    switchFilm(Math.min(current, pages.length - 1));
    toast(had && keeper.able ? 'Film deleted. 🕘 Earlier versions can bring it back for up to 30 days.' : 'Film deleted.');
  });
  $('veTitle').addEventListener('input', () => edit({ title: $('veTitle').value }, 'title'));
  root.addEventListener('input', e => { if (e.target.type === 'number') typing = e.target.id; }, true);
  root.addEventListener('focusout', () => { if (typing) { typing = ''; side(); } });
  root.addEventListener('change', e => { typing = ''; if (e.target.type === 'range' || e.target.id === 'veTitle') merging = ''; }, true);
  root.addEventListener('pointerdown', e => { sliding = e.target.type === 'range'; }, true);
  for (const what of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(what, () => { sliding = false; });
  // The first frames of a film's clips, as its small picture.
  async function paint(canvas, made) {
    canvas.width = 192;
    canvas.height = 108;
    const pen = canvas.getContext('2d'), some = made.clips.filter(found).slice(0, 4), side = some.length > 1 ? 2 : 1, rows = some.length > 2 ? 2 : 1;
    pen.fillStyle = '#151b19';
    pen.fillRect(0, 0, 192, 108);
    await Promise.all(some.map(async (c, i) => {
      const put = (pic, w0, h0) => { const w = 192 / side, h = 108 / rows, k = Math.min(w / w0, h / h0), dw = w0 * k, dh = h0 * k; pen.drawImage(pic, (i % side) * w + (w - dw) / 2, Math.floor(i / side) * h + (h - dh) / 2, dw, dh); };
      if (c.still) { const pic = Object.assign(new Image(), { src: source(found(c)) }); try { await pic.decode(); put(pic, pic.naturalWidth, pic.naturalHeight); } catch { /* it stays dark */ } return; }
      const video = document.createElement('video');
      video.muted = true;
      video.preload = 'auto';
      const drawn = new Promise((resolve, reject) => { video.onseeked = resolve; video.onerror = reject; setTimeout(reject, 5000); });
      video.onloadeddata = () => { video.currentTime = Math.min(c.start + .1, video.duration || 0); };
      video.src = source(found(c));
      try {
        await drawn;
        put(video, video.videoWidth, video.videoHeight);
      } catch { /* it stays dark */ } finally { video.removeAttribute('src'); video.load(); }
    }));
  }
  earlierVersions({
    button: $('veEarlier'), kind: 'film', one: 'film', api, toast, paint, pages: () => pages, page: film,
    say: made => `${made.title || 'No name yet'} · ${made.clips.length} clip${made.clips.length === 1 ? '' : 's'}${made.sounds?.length ? ` · ${made.sounds.length} sound${made.sounds.length === 1 ? '' : 's'}` : ''}`,
    back(made, deleted) {
      if (busy) throw new Error('Your film is being saved. Try again in a moment.');
      if (!deleted) { edit({ title: made.title, clips: made.clips, sounds: made.sounds, dip: made.dip, shape: made.shape, titles: made.titles, captions: made.captions, even: made.even, fps: made.fps }); $('veTitle').value = film().title; picked = null; selected = clips()[0]?.id ?? null; renderLibrary(); return refresh(); }
      if (pages.length >= MOST_FILMS) throw new Error('Delete a film first to make room for this one.');
      pages = [...pages, made];
      switchFilm(pages.length - 1);
    },
  });

  // ---------- what the film is, in time ----------
  let planned = null;
  const soundOf = id => mine.get(id);
  const layout = film => layOut(film, { lengthOf: length, soundOf: id => { const s = soundOf(id); return s && { seconds: s.seconds, loop: Boolean(s.options?.loop) }; }, talksIn: c => Boolean(found(c)?.entry.line) });
  const plan = () => { if (!planned) { planned = layout(film()); planned.titles = titlesOf(film(), planned); } return planned; };
  // How many pixels the film has: its words are drawn for that.
  const size = () => { const c = clips()[0], [width, height] = (c && sizes.get(ref(c))) || [1920, 1080]; return filmSize(film().shape, { width, height, still: c?.still }); };
  // What a sound or a clip says, word for word, when the app made it.
  function saidIn(id) {
    const s = soundIn(id), its = s && soundOf(s.sound), c = !s && clips().find(c => c.id === id), line = c && found(c)?.entry.line;
    if (its?.kind === 'speech' && its.text) return { text: its.text, seconds: its.seconds };
    return line?.text ? { text: line.text, seconds: line.seconds > 0 ? line.seconds : length(c) || 0 } : null;
  }
  const from = { videoOf: id => { const c = clips().find(c => c.id === id), it = c && found(c); return it ? source(it) : ''; }, soundUrl: id => { const s = soundOf(id); return s ? soundFile(s) : ''; }, lookOf: id => clips().find(c => c.id === id) || {} };
  const begins = p => p.at + (p.mix || p.black / 2); // where a clip is there in full: after it came over the one before it
  const ready = () => clips().length > 0 && clips().every(c => found(c) && (!c.still || sizes.has(ref(c))) && Number.isFinite(length(c)) && seconds(c) >= 0.0999) && (film().sounds || []).every(s => soundOf(s.sound));
  // Small pictures of a clip, to see what it is about: three moments of a video, or the picture itself.
  async function glimpses(c) {
    const it = found(c), out = [];
    if (!it) return out;
    let pen = null;
    const keep = el => {
      const size = [el.videoWidth || el.naturalWidth, el.videoHeight || el.naturalHeight], k = 96 / Math.max(...size), [w, h] = size.map(n => Math.max(4, Math.round(n * k)));
      pen ||= Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
      pen.drawImage(el, 0, 0, w, h); out.push(pen.getImageData(0, 0, w, h));
    };
    const video = c.still ? null : Object.assign(document.createElement('video'), { muted: true, preload: 'auto' });
    const until = name => new Promise((done, no) => { video.addEventListener(name, done, { once: true }); video.addEventListener('error', no, { once: true }); setTimeout(no, 5000); });
    try {
      if (!video) { const pic = Object.assign(new Image(), { src: source(it) }); await pic.decode(); keep(pic); return out; }
      const there = until('loadeddata');
      video.src = source(it);
      await there;
      for (const share of [0.1, 0.5, 0.9]) { const seen = until('seeked'); video.currentTime = c.start + (seconds(c) || Math.max(0, video.duration - c.start) || 0) * share; await seen; keep(video); }
    } catch { /* (then it stays in the middle, or goes by what was seen) */ }
    finally { if (video) { video.removeAttribute('src'); video.load(); } }
    return out;
  }
  const chosen = () => clips().find(c => c.id === selected);
  const chosenSound = () => (film().sounds || []).find(s => s.id === picked);
  const chosenTitle = () => (film().titles || []).find(t => t.id === picked);

  // ---------- what lies over the picture, and the panels beside it ----------
  const done = () => { merging = ''; };
  const panels = filmPanels({
    $, film, plan, edit, refresh, say, toast, size, saidIn, ratioOf, glimpses, undone: () => redo.length > 0, reveal: id => line.reveal(id), busy: () => busy || !pages, pictureName, pictureLost, swapPicture: id => openLogos(id),
    here: () => player.time, seek: t => { trouble(''); player.seek(t); }, pick: pickSound, open: show,
    nameOf: id => { const s = soundIn(id), c = clips().find(c => c.id === id); return s ? soundOf(s.sound)?.title || 'a sound' : c ? called(c) : ''; },
    copy() { const { id, ...same } = film(); if (addFilm({ ...same, title: `${same.title.trim() || 'My film'} (copy)`.slice(0, 120) })) { show('shape'); toast('This is the copy. Choose its shape.'); } }, // eslint-disable-line no-unused-vars
  });
  const stage = filmStage({
    frame: $('veFrame'), layer: $('veWords'),
    get() {
      const c = !playing && !picked && chosen(), p = c && plan().clips.find(x => x.id === c.id), on = p && player.time >= p.at - 0.05 && player.time <= p.at + p.seconds + 0.05;
      const [w, h] = size();
      return { titles: plan().titles.map(t => (t.corner ? placed(t, artNow(t.picture.file), { w, h }) : t)), captions: panels.captions(), style: panels.captionStyle(), place: panels.captionPlace(), size: size(), picked, busy, playing, framing: on && !busy && c.fit === 'fill' && panels.other(c) ? { view: c.view || [0.5, 0.5], wide: ratioOf(c) / panels.ratio() } : null };
    },
    on: { pick: pickSound, move: (id, to, step) => panels.editTitle(id, { ...to, corner: undefined }, step), remove: id => panels.removeTitle(id), view: panels.view, done, play: () => { if (plan().total) player.toggle(); } },
  });
  // (The same one again closes it.)
  function show(what) { panel = panel === what && what !== 'checks' ? '' : what; side(); if (panel) root.querySelector('.ve-side').scrollTop = 0; }
  $('veSubs').addEventListener('click', () => { show('captions'); if (panel) panels.firstTime(); });
  $('veResultChecks').addEventListener('click', () => show('checks'));
  $('veShape').addEventListener('click', () => show('shape'));
  $('veChecks').addEventListener('click', () => show('checks'));

  const player = filmPlayer({
    screens: [...$('veScreen').querySelectorAll('video')], veil: $('veVeil'),
    onTime(t) {
      const { total } = plan();
      $('veClock').textContent = `${clock(t)} / ${clock(total)}`;
      $('veScrub').value = t;
      if (!playing) $('veScrub').setAttribute('aria-valuetext', `${t.toFixed(1)} of ${total.toFixed(1)} seconds`);
      line.place(playing || document.activeElement === $('veScrub'));
      stage.draw(t);
      if (panel === 'captions') panels.follow(t);
    },
    onClip(id) { const c = clips().find(c => c.id === id); trouble(c && known && !found(c) ? `This ${c.still ? 'picture' : 'video'} was deleted. Remove the clip, or put another in its place.` : ''); },
    onState(now) {
      playing = Boolean(now);
      $('veWords').classList.toggle('playing', playing);
      $('vePlay').textContent = playing ? '❚❚' : '▶';
      $('vePlay').classList.toggle('loading', now === 'loading');
      $('vePlay').setAttribute('aria-label', playing ? 'Pause' : 'Play your film');
    },
    onTrouble: trouble,
    onMissing(ids) { if (ids.length) trouble(`${ids.length === 1 ? `“${soundOf(ids[0])?.title || 'One sound'}”` : `${new Set(ids).size} sounds`} couldn’t be read, so you don’t hear ${ids.length === 1 ? 'it' : 'them'} now. Press ❚❚ and ▶ to try again.`); },
  });
  function trouble(says) { $('vePreviewError').textContent = says; $('vePreviewError').hidden = !says; }
  const line = filmTimeline({
    $, peaks: id => { const s = soundOf(id); return s && player.sound(soundFile(s))?.peaks; }, called, nameOf: id => (soundOf(id) ? soundOf(id).title : heard ? 'This sound was deleted' : '…'), pictureName,
    urlOf: c => (found(c) ? source(found(c)) : ''),
    get: () => ({ film: film(), plan: plan(), selected: picked ? null : selected, picked, busy, time: player.time }),
    on: {
      say, pick: pickSound, grab: stop,
      settings() { (chosenTitle()?.picture ? $('veCorners').querySelector('button') : chosenTitle() ? $('veWordsText') : picked ? $('veHear') : chosen()?.still ? $('veStill') : $('veStart')).focus(); }, // (Esc goes back, see below)
      seek: t => { trouble(''); player.seek(t); },
      select(id, t) { select(id); const c = plan().clips.find(c => c.id === id); player.seek(t ?? begins(c)); },
      trimTitle: panels.trimTitle,
      move(id, at, step) { const s = soundIn(id); if (!s) return panels.moveTitle(id, at, step); editSound(id, anchored(s, at), step); },
      trim(id, { at, ...change }, step) { // (one end of a sound)
        const s = soundIn(id), its = soundOf(s.sound), left = its.seconds - (change.from ?? s.from), repeats = s.kind === 'music' || its.options?.loop, now = plan().sounds.find(x => x.id === id), start = at ?? now.at;
        if (change.from !== undefined) change.from = round(Math.max(0, change.from));
        if (change.long != null) {
          // (Up to its own end, or for music the end of the film: then it stays with that end.)
          if (s.kind === 'music' && start + change.long >= plan().total - 0.02 || !repeats && change.long >= left - 0.02) change.long = null;
          else change.long = round(change.long);
        }
        editSound(id, { ...change, ...(at === undefined ? {} : anchored(s, at)) }, step);
      },
      trimClip: trim, removeSound: removePicked, removeClip, moveClip: move, insert: (k, at) => { const it = onTheShelf().find(it => key(it) === k); if (it) add(it, at); },
      files: dropped,
      done() { merging = ''; line.draw(); const c = chosen(); if (c && peeked) player.seek(peeked === 'end' ? plan().clips.find(x => x.id === c.id).at + seconds(c) - 0.02 : begins(plan().clips.find(x => x.id === c.id))); peeked = ''; },
    },
  });
  function say(text) { if ($('veOrderStatus').textContent !== text) $('veOrderStatus').textContent = text; }

  // Everything that follows from the film. quiet: a drag is going on, and shows its own picture.
  let peeked = '', looking = 0;
  // The picture takes the room that is left under what is above it (a notice, the film that is ready) and over the timeline.
  const frameBox = root.querySelector('.ve-layout');
  function room() {
    // (How the page lays itself out goes by the room the editor has: the assistant may be open beside it.)
    const wide = root.classList.contains('active') ? root.clientWidth : 0;
    if (wide) { root.classList.toggle('ve-slim', wide <= 845); root.classList.toggle('ve-snug', wide > 845 && wide <= 1135); }
    const above = Math.round(frameBox.getBoundingClientRect().top + scrollY + 18);
    if (above > 18 && root.classList.contains('active')) frameBox.style.setProperty('--ve-above', `${above}px`);
  }
  new ResizeObserver(room).observe(root.querySelector('.ve-top'));
  addEventListener('resize', room);
  function refresh({ focus, quiet } = {}) {
    planned = null;
    panels.forget();
    const p = plan(), n = clips().length, [wide, high] = size(), sounds = film().sounds || [], gone = sounds.filter(s => heard && !soundOf(s.sound)).length;
    if (picked && !chosenSound() && !chosenTitle()) picked = null;
    $('veFrame').style.setProperty('--ratio', wide / high);
    $('veFrame').hidden = !n;
    if (selected && !chosen()) selected = null;
    $('veScrub').max = p.total;
    $('veEmpty').hidden = n > 0;
    const none = known && !available.length && !pictures.length;
    $('veFirst').textContent = !none ? '＋ Choose your first video' : own ? '＋ Choose videos from your computer' : 'Make a video in Create';
    $('veEmptySays').textContent = none && own ? 'or drop them here.' : own ? 'or drag one here, also from your computer' : 'or drag one here';
    $('veMake').hidden = !none || !own;
    $('vePreviewEmpty').hidden = n > 0;
    const why = missing(), away = lost().length + gone;
    $('veTakeOut').hidden = !away || busy;
    $('veTakeOut').textContent = away === 1 ? 'Take it out' : 'Take them out';
    $('veSummary').textContent = why || (n ? `${n} clip${n === 1 ? '' : 's'}${sounds.length ? ` · ${sounds.length} sound${sounds.length === 1 ? '' : 's'}` : ''} · ${clock(p.total)}${gone ? ` · ${gone === 1 ? 'One sound was' : `${gone} sounds were`} deleted: take ${gone === 1 ? 'it' : 'them'} out, or bring ${gone === 1 ? 'it' : 'them'} back from Recently deleted on Voices & sound.` : ''}${notes()}` : '');
    $('veSave').title = why || 'Make one video of your film. It goes in your Library';
    $('veSave').disabled = busy || !ready();
    $('vePlay').disabled = !p.total;
    $('veSplit').disabled = busy || !n;
    $('veAddSound').disabled = busy || !pages;
    for (const id of ['veAddTitle', 'veAddLogo', 'veSubs', 'veShape']) $(id).disabled = busy || !n || !soundtrack;
    $('veShape').textContent = `▭ ${film().shape ? sizeName(film().shape) : 'Shape'}`;
    if (!quiet) panels.look(); else { clearTimeout(looking); looking = setTimeout(() => { panels.look(); if (panel === 'checks') panels.checkSide(); }, 350); }
    $('veDip').checked = film().dip !== false;
    $('veDip').disabled = busy;
    $('veDipRow').hidden = !sounds.some(s => s.kind === 'music');
    line.draw(focus);
    side();
    player.set(p, from);
    for (const s of sounds) { const its = soundOf(s.sound); if (its && !player.sound(soundFile(its))?.peaks) player.load(soundFile(its)).then(() => line.paint()); }
    repeatRange();
    room();
    if (!player.playing && (!quiet || !line.dragging && !peeked)) player.show(Math.min(player.time, p.total));
    measure();
  }
  // What stands in the way of the video, if anything.
  const lost = () => (known ? clips().filter(c => !found(c)) : []); // clips whose video was deleted
  function missing() {
    const all = clips(), gone = lost().map(c => all.indexOf(c) + 1);
    if (!all.length) return '';
    if (gone.length === 1) return `The ${lost()[0].still ? 'picture' : 'video'} of clip ${gone[0]} was deleted. Take it out to export your film.`;
    if (gone.length) return `The videos of clips ${gone.slice(0, -1).join(', ')} and ${gone.at(-1)} were deleted. Take them out to export your film.`;
    if (!known || all.some(c => !Number.isFinite(length(c)))) return 'Reading your videos…';
    if (film().sounds?.length && heard === false) return 'Your sounds can’t be read right now. ↻ beside Your videos tries again.';
    return '';
  }
  function notes() {
    const one = size()[0] / size()[1], other = clips().findIndex(c => sizes.has(ref(c)) && !c.fit && Math.abs(ratioOf(c) / one - 1) > 0.02);
    return (other > 0 || film().shape && !other ? ` · Clip ${other + 1} has another shape than ${film().shape ? 'your film' : 'clip 1'}, so it gets black bars` : '');
  }
  // How long a video is that isn't in the list (hidden, or left out by the search).
  const measuring = new Set();
  function measure() {
    for (const c of clips()) {
      const k = ref(c), it = found(c);
      if (!it || (c.still ? sizes.has(k) : Number.isFinite(length(c))) || measuring.has(k)) continue;
      measuring.add(k);
      if (c.still) { const pic = Object.assign(new Image(), { src: source(it) }); pic.onload = () => { sizes.set(k, [pic.naturalWidth, pic.naturalHeight]); measuring.delete(k); refresh(); }; pic.onerror = () => trouble(`“${title(it)}” can’t be read. Take it out of your film.`); continue; }
      const video = Object.assign(document.createElement('video'), { muted: true, preload: 'metadata', src: source(it) }), end = () => { video.removeAttribute('src'); video.load(); };
      video.onloadedmetadata = () => { sizes.set(k, [video.videoWidth, video.videoHeight]); gotLength(k, video.duration); measuring.delete(k); end(); };
      video.onerror = () => { if (clips().some(c => ref(c) === k)) trouble(`“${title(it)}” can’t be read. Take it out of your film.`); end(); }; // (of another film by now: said when that one is open)
    }
  }
  function gotLength(k, long) {
    if (!Number.isFinite(long) || lengths.get(k) === long) return;
    lengths.set(k, long);
    if (clips().some(c => ref(c) === k)) refresh();
  }

  // ---------- what is picked, and what can be changed about it ----------
  function select(id) { selected = id; picked = null; panel = ''; line.draw(); side(); repeatRange(); stage.draw(); }
  function pickSound(id) { if (picked === id && !(id && panel)) return; picked = id; if (id) { selected = null; panel = ''; } line.draw(); side(); repeatRange(); stage.draw(); } // (a sound or a title)
  function repeatRange() {
    const on = $('veRepeat').getAttribute('aria-pressed') === 'true', p = plan(), it = picked ? p.sounds.find(s => s.id === picked) || p.titles.find(t => t.id === picked) : p.clips.find(c => c.id === selected);
    player.repeat(!on || !p.total ? null : it?.seconds ? [it.at, it.at + it.seconds] : [0, p.total]);
  }
  const put = (id, value, says) => { if (typing !== id) $(id).value = value; if (says) $(id).setAttribute('aria-valuetext', says); };
  const percent = n => `${Math.round(n * 100)}%`, lasts = n => (n ? `${Number(n.toFixed(1))} s` : 'none');
  function side() {
    const c = !panel && !picked && chosen(), s = !panel && chosenSound(), t = !panel && chosenTitle();
    $('veNothing').hidden = Boolean(c || s || t || panel);
    $('veTitleSide').hidden = !t || Boolean(t.picture); $('vePictureSide').hidden = !t?.picture;
    for (const [what, id, button] of [['captions', 'veSubSide', 'veSubs'], ['shape', 'veShapeSide', 'veShape'], ['checks', 'veCheckSide', '']]) { $(id).hidden = panel !== what; if (button) $(button).setAttribute('aria-expanded', String(panel === what)); }
    panels.titleSide(t, put);
    panels.clipSide(c, clips().indexOf(c), put);
    if (panel === 'captions') panels.captionSide();
    if (panel === 'shape') panels.shapeSide();
    if (panel === 'checks') panels.checkSide();
    $('veClipSide').hidden = !c;
    $('veSoundSide').hidden = !s;
    if (c) {
      const long = length(c), i = clips().indexOf(c);
      $('veClipNumber').textContent = `Clip ${i + 1} of ${clips().length}`;
      $('veClipTitle').textContent = called(c);
      $('veTrim').hidden = Boolean(c.still);
      $('veTrim').disabled = busy || !long || !found(c);
      if (long && !c.still) {
        for (const id of ['veStart', 'veStartRange', 'veEnd', 'veEndRange']) $(id).max = long.toFixed(3);
        put('veStart', Number(c.start.toFixed(2))); put('veStartRange', c.start, `${c.start.toFixed(1)} seconds`);
        put('veEnd', Number((c.end ?? long).toFixed(2))); put('veEndRange', c.end ?? long, `${(c.end ?? long).toFixed(1)} seconds`);
        $('veTrimNote').textContent = `${seconds(c).toFixed(2)} of ${long.toFixed(2)} seconds`;
      }
      $('veClipSound').hidden = !soundtrack || Boolean(c.still);
      put('veClipGain', c.gain ?? 1, percent(c.gain ?? 1));
      $('veClipLoud').textContent = c.gain === 0 ? 'off' : percent(c.gain ?? 1);
      $('veClipTalks').checked = plan().clips[i].talks;
      $('veClipSide').querySelector('[data-clip=earlier]').disabled = busy || !i;
      $('veClipSide').querySelector('[data-clip=later]').disabled = busy || i === clips().length - 1;
    }
    if (s) {
      const its = soundOf(s.sound), p = plan().sounds.find(x => x.id === s.id), takes = its ? [...mine.values()].filter(x => x.group === its.group).sort((a, b) => a.take - b.take) : [];
      $('veSoundKind').textContent = its?.kind === 'speech' && its.voice?.name ? `${NAMES.speech} · ${its.voice.name}` : NAMES[s.kind];
      $('veSoundTitle').textContent = its?.title || (heard ? 'This sound was deleted' : '…');
      $('veTakesRow').hidden = takes.length < 2;
      $('veTakes').innerHTML = takes.map(x => `<button type="button" data-take="${esc(x.id)}" aria-pressed="${x.id === s.sound}"${x.star ? ' title="Your best"' : ''}>${x.take}${x.star ? ' ★' : ''}</button>`).join('');
      $('veCut').hidden = !(p.over > 0.05);
      $('veCut').textContent = p.seconds > 0 ? `Your film ends ${p.over.toFixed(1)} seconds before this does.` : 'You don’t hear this: your film ends before it starts.';
      $('veKindRow').hidden = its?.by !== 'you'; // (what the app made knows what it is)
      for (const b of $('veKindPick').children) b.setAttribute('aria-pressed', String(b.dataset.is === s.kind));
      put('veGain', s.gain, percent(s.gain)); $('veLoud').textContent = percent(s.gain);
      put('veAt', Number(p.at.toFixed(2)));
      put('veFadeIn', s.fadeIn, lasts(s.fadeIn)); $('veFadeInSays').textContent = lasts(s.fadeIn);
      put('veFadeOut', s.fadeOut, lasts(s.fadeOut)); $('veFadeOutSays').textContent = lasts(s.fadeOut);
      put('veFrom', s.from); put('veLong', Number(p.seconds.toFixed(2)));
      $('veStaysRow').hidden = s.kind === 'music' || clips().length < 2;
      for (const b of $('veStays').children) b.setAttribute('aria-pressed', String((b.dataset.stays === 'film') === (s.clip === null)));
      for (const el of $('veSoundSide').querySelectorAll('input, button:not([data-sound=remove], [data-sound=swap])')) el.disabled = busy || !its;
    }
  }

  // ---------- the sounds ----------
  const soundIn = id => (film().sounds || []).find(s => s.id === id);
  const anchored = (s, t) => anchor(plan(), s.clip === null ? 'music' : s.kind, t); // (one that stays with the film goes on doing so)
  // (Always something the server keeps too: one wrong number would hold up the saving of all your films.)
  const within = (n, least, most) => Math.min(most, Math.max(least, Number(n) || 0)), DAY = 86400;
  const sane = s => ({ ...s, at: within(s.at, 0, DAY), from: within(s.from, 0, DAY), long: s.long == null ? null : within(s.long, SHORTEST, DAY), gain: within(s.gain, 0, LOUDEST), fadeIn: within(s.fadeIn, 0, LONGEST_FADE), fadeOut: within(s.fadeOut, 0, LONGEST_FADE) });
  function editSound(id, change, step) {
    edit({ sounds: film().sounds.map(s => (s.id === id ? sane({ ...s, ...change }) : s)) }, step);
    refresh({ quiet: true });
  }
  // Music that is the first in a film plays from its start; everything else goes where the film is now.
  const hereOr0 = () => (player.time >= plan().total - 0.05 ? 0 : player.time);
  function addSound(s, t = null, like = null, here = hereOr0(), twin = '') { // (twin: the one it is a copy of, with the lines you wrote for it)
    if (busy || !pages) return;
    const all = film().sounds || [];
    if (all.length >= MOST_SOUNDS) return toast(`A film holds up to ${MOST_SOUNDS} sounds.`, true);
    const at = t ?? (s.kind === 'music' && !all.some(x => x.kind === 'music') ? 0 : here);
    const made = { id: freshPageId(), sound: s.id, kind: s.kind, ...anchor(plan(), s.kind, at), from: 0, long: null, ...STARTS_AT[s.kind], ...like };
    mine.set(s.id, s);
    edit({ sounds: [...all, made], ...(film().captions?.lines[twin] ? { captions: { ...film().captions, lines: { ...film().captions.lines, [made.id]: film().captions.lines[twin] } } } : {}) });
    picked = made.id; selected = null;
    refresh();
    line.reveal(made.id);
    say(like ? `Another “${s.title}”, at ${clock(at)}.` : `“${s.title}” is in your film${s.kind === 'music' && !at ? ', from the start' : ` at ${clock(at)}`}. Drag it to move it.`);
  }
  // Another sound in the place of one: as loud, with the same fades and at the same moment. Lines you corrected stay when
  // the words are the same, and go with their new times; other words get lines of their own.
  function swapSound(id, s) {
    const was = soundIn(id), old = was && soundOf(was.sound);
    if (busy || !was || was.sound === s.id) return;
    const words = x => String(x?.text || '').trim(), same = Boolean(old) && (old.group === s.group || Boolean(words(old)) && words(old) === words(s)), k = old?.seconds > 0 ? s.seconds / old.seconds : 1, all = film().captions?.lines, own = all?.[id];
    const left = own && !same ? Object.fromEntries(Object.entries(all).filter(([of]) => of !== id)) : own && { ...all, [id]: own.map(l => ({ ...l, at: round(l.at * k), till: Math.max(round(l.at * k) + 0.05, round(l.till * k)) })) };
    const other = s.kind !== was.kind ? { kind: s.kind, ...anchor(plan(), s.kind, plan().sounds.find(x => x.id === id).at), ...STARTS_AT[s.kind] } : {}; // (a line in the place of music doesn't go on like music)
    mine.set(s.id, s);
    edit({ sounds: film().sounds.map(x => (x.id === id ? sane({ ...x, ...other, sound: s.id, ...(same ? { from: Math.min(x.from, Math.max(0, round(s.seconds - SHORTEST))) } : { from: 0, long: null }) }) : x)), ...(left ? { captions: { ...film().captions, lines: left } } : {}) });
    refresh();
    return own && !same;
  }
  function removePicked(id) { if (soundIn(id)) removeSound(id); else panels.removeTitle(id); }
  function removeSound(id) {
    const s = soundIn(id);
    if (busy || !s) return;
    const rest = film().sounds.filter(x => x !== s);
    const at = plan().sounds.find(x => x.id === id).at, beside = plan().sounds.filter(x => x.id !== id && x.kind === s.kind).sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
    edit({ sounds: rest.length ? rest : undefined });
    picked = null;
    refresh();
    if (beside) line.reveal(beside.id); else $('veAddSound').focus({ preventScroll: true });
    say(`Took out “${soundOf(s.sound)?.title || 'the deleted sound'}”. ↶ Undo brings it back.`);
  }
  const finishUpdate = () => toast('Restart Prompt Maker in Settings → Updates to finish the update. Then sounds can go in your film.', true);
  // (From the list of sounds: into the film, or in the place of the one you are replacing.)
  // (id: that one, as it was when you picked it or chose your file.)
  let instead = '';
  function take(s, id, ...how) {
    if (!soundIn(id)) return addSound(s, ...how);
    const old = soundOf(soundIn(id).sound)?.title, anew = swapSound(id, s);
    say(`“${s.title}” is in the place of ${old ? `“${old}”` : 'the deleted sound'}.${anew ? ' Its subtitles were made again, from the new words.' : ''} ↶ Undo brings it back.`);
    line.reveal(id);
  }
  async function upload(files, kind, t = null, id = '') {
    if (!soundtrack) return finishUpdate();
    const into = film().id, here = hereOr0();
    for (const f of files.slice(0, id ? 1 : 20)) {
      say(`Adding “${f.name}”…`);
      $('veAddSound').textContent = 'Adding…';
      try {
        const res = await fetch(`/api/sounds/file?name=${encodeURIComponent(f.name)}&kind=${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f }), made = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(made.error || 'It could not be added.');
        listing++; // (a list that was asked for before this doesn't have it)
        mine.set(made.id, made);
        while (busy) await new Promise(r => setTimeout(r, 200)); // (the film is being made)
        if (film().id === into) take(made, id, t, null, here);
        else { say(''); toast(`“${made.title}” is among your sounds. You opened another film meanwhile: ＋ Add sound puts it in the one you want.`); }
        if (f.type.startsWith('video/')) toast(`The sound of “${f.name}” was added. To see it too, drop it on your clips.`);
      } catch (err) { say(''); toast(err.message, true); }
    }
    $('veAddSound').textContent = '＋ Add sound';
  }
  const picker = filmPicker({ esc, sounds: () => [...mine.values()], known: () => heard, add: s => take(s, instead), upload: (files, kind) => upload(files, kind, null, instead), make: kind => makeSound(kind), hush: stop });
  function openPicker(kind = '', id = '') {
    if (!soundtrack) return finishUpdate();
    instead = id;
    if (id) { picker.open(kind, 'It comes in the place of the one you have: as loud, with the same fades, at the same moment.', 'Replace this sound', 'Use this'); return readSounds(); }
    const p = plan(), t = player.time >= p.total - 0.05 ? 0 : player.time;
    picker.open(kind, p.total ? `It goes in at ${clock(t)}, where your film is now. The first music starts at the beginning.` : 'It goes in at the start.');
    readSounds();
  }
  // (Asked each time: you may just have made one.)
  let listing = 0;
  async function readSounds() {
    const turn = ++listing, all = await api('/api/sounds').then(r => r.sounds, () => null);
    if (turn !== listing) return heard; // (a newer list is on its way)
    if (all) { const same = heard && all.length === mine.size && all.every(s => mine.has(s.id)); mine = new Map(all.map(s => [s.id, s])); heard = true; if (!same) refresh({ quiet: true }); } else heard ||= false;
    picker.draw();
    return heard;
  }
  $('veAddSound').addEventListener('click', () => openPicker());
  $('veLanes').addEventListener('click', e => { const kind = e.target.closest('[data-add-kind]')?.dataset.addKind; if (kind === 'title' && !busy) panels.addTitle(); else if (kind && !busy) openPicker(kind); });
  $('veDip').addEventListener('change', () => { edit({ dip: $('veDip').checked ? undefined : false }); refresh(); });
  for (const [id, what] of [['veGain', 'gain'], ['veFadeIn', 'fadeIn'], ['veFadeOut', 'fadeOut']]) $(id).addEventListener('input', () => { if (picked) editSound(picked, { [what]: Number($(id).value) }, `${what} ${picked}`); });
  $('veAt').addEventListener('change', () => { const s = chosenSound(), n = Number($('veAt').value); if (s && $('veAt').value !== '' && n >= 0) editSound(s.id, anchored(s, n)); });
  $('veAtHere').addEventListener('click', () => { const s = chosenSound(); if (s) editSound(s.id, anchored(s, player.time)); });
  $('veStays').addEventListener('click', e => {
    const to = e.target.closest('[data-stays]')?.dataset.stays, s = chosenSound(), p = s && plan().sounds.find(x => x.id === s.id);
    if (!p || p.gone || (to === 'film') === (s.clip === null)) return;
    editSound(s.id, anchor(plan(), to === 'film' ? 'music' : s.kind, p.at));
    say(to === 'film' ? 'It stays at its moment now, also when you move clips.' : 'It goes along with its clip now.');
  });
  $('veFrom').addEventListener('change', () => { const s = chosenSound(), its = s && soundOf(s.sound), n = Number($('veFrom').value); if (its && n >= 0) editSound(s.id, { from: round(Math.max(0, Math.min(n, its.seconds - SHORTEST))) }); });
  $('veLong').addEventListener('change', () => { const s = chosenSound(), n = Number($('veLong').value); if (s && n >= SHORTEST) editSound(s.id, { long: round(n) }); });
  $('veWhole').addEventListener('click', () => { const s = chosenSound(); if (s) editSound(s.id, { from: 0, long: null }); });
  $('veTakes').addEventListener('click', e => {
    const id = e.target.closest('[data-take]')?.dataset.take, s = chosenSound(), its = soundOf(id);
    if (!s || !its || s.sound === id) return;
    swapSound(s.id, its);
    $('veTakes').querySelector(`[data-take="${CSS.escape(id)}"]`)?.focus();
    if (!player.playing) hear();
  });
  $('veKindPick').addEventListener('click', async e => {
    const kind = e.target.closest('[data-is]')?.dataset.is, s = chosenSound(), its = s && soundOf(s.sound);
    if (busy || !its || !kind || s.kind === kind) return;
    editSound(s.id, { kind, ...anchor(plan(), kind, plan().sounds.find(x => x.id === s.id).at), ...STARTS_AT[kind] });
    line.reveal(s.id);
    $('veKindPick').querySelector(`[data-is=${kind}]`).focus();
    try { mine.set(its.id, await api(`/api/sounds/${its.id}`, { method: 'PATCH', body: { kind } })); } catch { /* in this film it is one all the same */ }
  });
  function hear() { const p = plan().sounds.find(s => s.id === picked); if (p) { player.pause(); player.seek(Math.max(0, p.at - 0.4)); player.play(); } }
  $('veHear').addEventListener('click', hear);
  $('veSoundSide').addEventListener('click', e => {
    const what = e.target.closest('[data-sound]')?.dataset.sound, s = chosenSound();
    if (!s) return;
    if (what === 'remove') removeSound(s.id);
    if (what === 'swap') openPicker(s.kind, s.id);
    if (what === 'copy') { const p = plan().sounds.find(x => x.id === s.id), { from, long, gain, fadeIn, fadeOut } = s; addSound(soundOf(s.sound), Math.min(p.at + p.seconds, Math.max(0, plan().total - 0.5)), { from, long, gain, fadeIn, fadeOut }, 0, s.id); }
  });

  // ---------- the clips ----------
  // (Only the videos you can see are read: there may be hundreds.)
  const inSight = new IntersectionObserver(seen => { for (const { target: video, isIntersecting } of seen) if (isIntersecting && video.dataset.src) { video.src = video.dataset.src; delete video.dataset.src; inSight.unobserve(video); } }, { root: $('veLibrary'), rootMargin: '200px' });
  function onTheShelf() { return shelf === 'image' ? pictures : available; }
  function renderLibrary() {
    $('veSearch').placeholder = `Search your ${shelf === 'image' ? 'pictures' : 'videos'}…`; $('veSearch').setAttribute('aria-label', $('veSearch').placeholder);
    const q = $('veSearch').value.toLowerCase().trim(), here = onTheShelf(), one = shelf === 'image' ? 'picture' : 'video';
    const all = here.filter(it => title(it).toLowerCase().includes(q)), shown = shelf === 'image' ? all.slice(0, onShelf) : all; // (there may be thousands of pictures)
    for (const b of $('veShelf').children) b.setAttribute('aria-pressed', String(b.dataset.shelf === shelf));
    $('veLibraryNote').textContent = !here.length ? (shelf === 'image' ? 'Your pictures appear here. Make one on Create, or bring in your own.' : 'Your videos appear here. Make one on Create, or bring in your own.') : !shown.length ? `No ${one}s match that search.` : `${q ? `${all.length} of ${here.length}` : here.length} ${one}${here.length === 1 ? '' : 's'} · ＋ puts one in your film`;
    $('veMore').hidden = all.length <= shown.length;
    const there = new Map([...$('veLibrary').children].map(el => [el.dataset.key, el]));
    for (const [k, tile] of there) if (tile.querySelector('video') && !shown.some(it => key(it) === k)) inSight.unobserve(tile.querySelector('video'));
    $('veLibrary').replaceChildren(...shown.map(it => {
      const k = key(it), times = clips().filter(c => ref(c) === k).length, tile = there.get(k) || document.createElement('div');
      if (!there.has(k)) {
        tile.className = 've-source';
        tile.dataset.key = k;
        tile.draggable = true;
        tile.title = title(it);
        if (it.file.kind === 'image') tile.innerHTML = `<img loading="lazy" alt="" draggable="false" src="${esc(source(it))}"><span>${esc(title(it))}</span><button type="button" data-add="${esc(k)}">＋</button><i></i><small></small>`;
        else {
        tile.innerHTML = `<video muted playsinline loop preload="metadata" data-src="${esc(source(it))}#t=0.1"></video><span>${esc(title(it))}</span><button type="button" data-add="${esc(k)}">＋</button><i></i><small></small>`;
        const video = tile.querySelector('video');
        video.addEventListener('loadedmetadata', () => { sizes.set(k, [video.videoWidth, video.videoHeight]); gotLength(k, video.duration); tile.querySelector('small').textContent = clock(video.duration); });
        tile.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && !playing) video.play().catch(() => {}); });
        tile.addEventListener('pointerleave', () => { if (!video.paused) { video.pause(); video.currentTime = 0.1; } });
        inSight.observe(video);
        }
      }
      const b = tile.querySelector('button');
      b.setAttribute('aria-label', `Add “${title(it)}” to your film${times ? ' again' : ''}`);
      b.disabled = busy;
      tile.querySelector('i').textContent = times ? `✓${times > 1 ? ` ${times}×` : ''}` : '';
      return tile;
    }));
  }
  const isOwnVideo = it => Boolean(it?.render.own) && it.file.kind === 'video';
  // As many pictures a second as the first video of yours was filmed with, unless you chose: at 24, what was filmed at 30 stutters.
  function rateWith(its) {
    const first = own && film().fps === undefined && !clips().some(c => isOwnVideo(found(c))) && its.find(isOwnVideo), n = first ? rateOf(first.render.fps) : FPS;
    return n === FPS ? {} : { fps: n };
  }
  // These as clips, from that place on. Gives back their ids. quiet: they came in while you were at something else, so what
  // is picked, what you type and the picture on screen stay as they are.
  function insert(its, place = clips().length, { quiet = false, step = '' } = {}) {
    const some = its.slice(0, MOST_CLIPS - clips().length);
    if (some.length < its.length) toast(`A film holds up to 60 clips.${some.length ? ` The first ${some.length} of these are in it.` : ''}`, true);
    if (!some.length) return [];
    // (A film with a shape of its own is filled. When all clips go over into each other the same way, so does a new one.)
    const made = some.map(it => ({ ...clipOf(it), ...(film().shape ? { fit: 'fill' } : {}) })), [, second, ...rest] = clips(), goes = second?.join && rest.every(c => c.join === second.join && c.joinFor === second.joinFor) ? { join: second.join, ...(second.joinFor ? { joinFor: second.joinFor } : {}) } : null;
    const t = player.time, on = quiet && plan().clips.findLast(c => c.at <= t + 1e-4), ids = made.map(c => c.id);
    let next = clips().slice();
    next.splice(place, 0, ...made);
    if (goes) next = next.map((c, i) => (i && !c.join ? { ...c, ...goes } : c));
    step ||= `add ${ids[0]}`;
    edit({ clips: next, ...rateWith(some) }, step);
    if (!on) { selected = ids[0]; picked = null; panel = ''; }
    renderLibrary(); refresh();
    player.seek(on ? t + plan().clips.find(c => c.id === on.id).at - on.at : begins(plan().clips.find(c => c.id === ids[0])));
    say(some.length === 1 ? `“${title(some[0])}” is clip ${place + 1}.` : `${some.length} clips are in your film. ↶ Undo takes them out again.`);
    if (film().shape) panels.framed(ids, step);
    return ids;
  }
  function add(it, place) {
    if (busy || !pages) return;
    if (it.file.kind === 'image' && !soundtrack) return finishUpdate();
    insert([it], place);
  }
  // ---------- a logo ----------
  let logoFor = ''; // the one that gets another picture
  const asPicture = it => ({ render: it.render.id, file: it.file.file });
  const logos = logoPicker({ esc, pictures: () => pictures, titleOf: title, hush: stop, own: () => $('veLogoFile').click(), pick: it => putLogo(it, logoFor) });
  const putLogo = (it, id) => (id ? panels.changePicture(id, asPicture(it)) : panels.addPicture(asPicture(it)));
  function openLogos(id = '') { if (!own) return finishUpdate(); logoFor = id; logos.open(id ? 'Replace this picture' : undefined); }
  $('veAddLogo').addEventListener('click', () => openLogos());
  $('veLogoFile').addEventListener('change', () => { const [file] = $('veLogoFile').files, id = logoFor; $('veLogoFile').value = ''; if (file) bringOwn([file], null, it => putLogo(it, id)); });

  // ---------- your own files ----------
  // One after another into the Library, and from there into the film when they were dropped on it. at: as which clip. then: what
  // else to do with it. They go in by name, which is the order they were filmed in.
  let coming = null, held = false; // coming: { queue, stop } while they come in. held: the mouse is down, so something may be being dragged
  root.addEventListener('pointerdown', () => { held = true; }, true);
  for (const what of ['pointerup', 'pointercancel', 'blur']) addEventListener(what, () => { held = false; }, true);
  const free = async () => { while (busy || held || sliding || line.dragging || player.playing) await new Promise(r => setTimeout(r, 150)); };
  async function bringOwn(list, at = null, then = null) {
    const files = [...list].filter(f => !isSound(f)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!files.length || !pages) return;
    if (!own) return finishUpdate();
    // (Where: after which clip. You may move, add or take out others while these are on their way.)
    const spot = at === null ? null : { after: clips()[at - 1]?.id ?? null, step: `drop ${freshPageId()}` };
    const wanted = files.map(file => ({ file, spot, into: film().id, then }));
    if (coming) return coming.queue.push(...wanted);
    const stop = new AbortController(), queue = wanted, came = [], loose = [], failed = [];
    coming = { queue, stop };
    $('veCame').hidden = true;
    $('veComing').hidden = false; $('veComingStop').disabled = false;
    let ended = false;
    for (let i = 0; i < queue.length && !stop.signal.aborted; i++) {
      const w = queue[i], { file, spot, then } = w, many = queue.length > 1 ? `${i + 1} of ${queue.length} · ` : '';
      const said = (what, share) => { $('veComingSays').textContent = `${many}${what === 'copy' ? 'Copying' : 'Getting ready'} “${file.name}”`; if (share > 0) $('veComingShare').value = what === 'copy' ? share * 0.3 : 0.3 + share * 0.7; else if (what === 'copy') $('veComingShare').value = 0; };
      said('copy', 0);
      try {
        const { entry, note } = await bringFile(file, { job: freshPageId(), said, signal: stop.signal }), render = entry.variations[0].renders[0], it = { entry, index: 0, render, file: render.files[0] };
        brought(entry); came.push(it);
        if (note) toast(note, true);
        videos.set(key(it), it);
        (it.file.kind === 'image' ? pictures : available).unshift(it);
        if (reading) load(); // (a list that was asked for before this doesn't have it)
        if (!then && shelf !== it.file.kind) { shelf = it.file.kind; onShelf = SHELF; $('veSearch').value = ''; }
        $('veLibrary').scrollTop = 0;
        renderLibrary();
        if (!spot && !then) { loose.push(it); if (!clips().length) refresh(); }
        if (!spot && !then || stop.signal.aborted) continue;
        await free();
        if (film().id !== w.into) toast(`“${title(it)}” is in your Library. You opened another film meanwhile: ＋ puts it in the one you want.`);
        else if (then) await then(it);
        else {
          const before = spot.after === null ? -1 : clips().findIndex(c => c.id === spot.after), lost = spot.after !== null && before < 0;
          spot.after = insert([it], lost ? clips().length : before + 1, { quiet: true, step: spot.step })[0] ?? spot.after;
        }
      } catch (err) {
        if (err.ended) { ended = true; stop.abort(); } else if (!err.stopped) failed.push({ name: file.name, why: err.message });
      }
    }
    coming = null;
    $('veComing').hidden = true;
    if (stop.signal.aborted) say(came.length ? `Stopped. ${came.length} of ${queue.length} came in.` : ended ? 'This was stopped. Nothing was added.' : 'Stopped. Nothing was added.');
    else if (loose.length === 1) say(`“${title(loose[0])}” is here. Press ＋ to put it in your film.`);
    if (failed.length === 1) toast(failed[0].why, true);
    arrived(loose, failed);
  }
  // What came in, to put in the film in one go, and what could not be read.
  let waiting = [];
  function arrived(its, failed = []) {
    waiting = its.length > 1 ? its : [];
    $('veCame').hidden = !waiting.length && failed.length < 2;
    $('veCameSays').textContent = [waiting.length ? `${waiting.length} files are here.` : '', failed.length > 1 ? `${failed.length} could not be added: ${failed.map(f => f.name).join(', ')}` : ''].filter(Boolean).join(' ');
    $('veCameSays').title = failed.map(f => f.why).join('\n');
    $('veCameAll').hidden = !waiting.length;
    $('veCameAll').textContent = `＋ Put all ${waiting.length} in your film`;
  }
  $('veCameAll').addEventListener('click', () => { if (busy || !pages) return; const its = waiting; arrived([]); insert(its); });
  $('veCameNot').addEventListener('click', () => arrived([]));
  $('veOwn').addEventListener('click', () => $('veOwnFile').click());
  $('veCamera').addEventListener('click', () => {
    stop();
    openCamera({ mode: shelf === 'image' ? 'photo' : 'video', async save(file, signal, said) {
      await saveCapture(file, signal, said);
      shelf = isPicture(file) ? 'image' : 'video';
      onShelf = SHELF;
      $('veSearch').value = '';
      $('veLibrary').scrollTop = 0;
      await load();
    } });
  });
  $('veOwnFile').addEventListener('change', () => { const files = [...$('veOwnFile').files]; $('veOwnFile').value = ''; bringOwn(files); upload(files.filter(isSound), ''); });
  $('veComingStop').addEventListener('click', () => { $('veComingStop').disabled = true; coming?.stop.abort(); });
  // Dropped on the timeline: on a lane of sounds it is the sound you want; anywhere else, what is seen.
  function dropped(files, t, lane = '', moment = t) {
    const heard = files.filter(f => isSound(f) || ['speech', 'effect', 'music'].includes(lane) && !isPicture(f)), seen = files.filter(f => !heard.includes(f));
    if (heard.length) upload(heard, lane === 'title' ? '' : lane, moment);
    if (lane === 'title' && seen.length && seen.every(isPicture) && clips().length) return bringOwn(seen, null, it => panels.addPicture(asPicture(it), Math.max(0, Math.min(t, plan().total - 0.5)))); // (on the lane of titles: over the film)
    if (seen.length) { const at = plan().clips.findIndex(c => t < c.at + c.seconds / 2); bringOwn(seen, at < 0 ? clips().length : at); }
  }
  const shelfBox = $('veLibrary').closest('.ve-library'), hasFiles = e => [...e.dataTransfer?.types || []].includes('Files');
  shelfBox.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; shelfBox.classList.add('drop-file'); });
  shelfBox.addEventListener('dragleave', e => { if (!e.relatedTarget || !shelfBox.contains(e.relatedTarget)) shelfBox.classList.remove('drop-file'); });
  shelfBox.addEventListener('drop', e => { shelfBox.classList.remove('drop-file'); if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); const files = [...e.dataTransfer.files]; bringOwn(files); upload(files.filter(isSound), ''); });
  // Anywhere else in the editor: on the picture, or where an empty film waits for its first clip, they go in the film; beside that, in the Library.
  const light = el => { for (const it of [$('veStage'), $('veEmpty')]) it.classList.toggle('drop-file', it === el); }, landing = e => e.target.closest?.('#veStage, #veEmpty') || null;
  root.addEventListener('dragover', e => { if (!hasFiles(e)) return; if (e.defaultPrevented) return light(null); e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; light(landing(e)); });
  root.addEventListener('dragleave', e => { if (!e.relatedTarget || !root.contains(e.relatedTarget)) light(null); });
  root.addEventListener('drop', e => {
    light(null);
    if (!hasFiles(e) || root.inert) return;
    e.preventDefault(); e.stopPropagation();
    const files = [...e.dataTransfer.files];
    if (landing(e)) return dropped(files, plan().total, '', player.time);
    bringOwn(files); upload(files.filter(isSound), '');
  });
  $('veLibrary').addEventListener('click', e => {
    const b = e.target.closest('[data-add]');
    const it = b && onTheShelf().find(it => key(it) === b.dataset.add);
    if (it) add(it);
  });
  $('veShelf').addEventListener('click', e => { const to = e.target.closest('[data-shelf]')?.dataset.shelf; if (to && to !== shelf) { shelf = to; onShelf = SHELF; $('veLibrary').scrollTop = 0; renderLibrary(); } });
  $('veMore').addEventListener('click', () => { onShelf += SHELF; renderLibrary(); });
  $('veLibrary').addEventListener('dragstart', e => { const k = e.target.closest?.('[data-key]')?.dataset.key; if (!k || busy || !pages) return e.preventDefault(); line.bring(k, e); });
  $('veLibrary').addEventListener('dragend', () => line.clearDrag());
  function move(from, to) {
    stop();
    const next = clips().slice(), [c] = next.splice(from, 1), at = player.time, was = plan().clips.find(x => x.id === c.id);
    next.splice(to, 0, c);
    edit({ clips: next });
    refresh({ focus: c.id });
    if (at >= was.at && at < was.at + was.seconds) player.seek(plan().clips.find(x => x.id === c.id).at + at - was.at); // (the same picture stays on screen)
    say(`Moved clip ${from + 1} to position ${to + 1} of ${next.length}. Its voices and effects went along.`);
  }
  function removeClip(id) {
    if (busy) return;
    const i = clips().findIndex(c => c.id === id), name = called(clips()[i]), had = film().sounds?.length || 0;
    stop();
    const next = withoutClip(film(), id, plan(), heard !== true);
    if (next.sounds && !next.sounds.length) next.sounds = undefined;
    if (next.titles && !next.titles.length) next.titles = undefined;
    const words = (film().titles?.length || 0) - (next.titles?.length || 0);
    edit(next);
    const beside = clips()[Math.min(i, clips().length - 1)]?.id ?? null, went = had - (film().sounds?.length || 0);
    selected = beside;
    renderLibrary(); refresh({ focus: beside });
    const also = [went && (went === 1 ? 'the sound' : `the ${went} sounds`), words && (words === 1 ? 'the title' : `the ${words} titles`)].filter(Boolean);
    say(`Took out “${name}”${also.length ? ` and ${also.join(' and ')} that went with it` : ''}. ↶ Undo brings it back.`);
  }
  // Every clip and sound that was deleted, out in one go (and back in one ↶ Undo).
  $('veTakeOut').addEventListener('click', () => {
    const gone = lost(), all = film().sounds || [], silent = heard ? all.filter(s => !soundOf(s.sound)) : [], many = gone.length + silent.length;
    if (busy || !many) return;
    stop();
    let next = { ...film(), ...(silent.length ? { sounds: all.filter(s => !silent.includes(s)) } : {}) };
    for (const c of gone) next = { ...next, ...withoutClip(next, c.id, layout(next), heard !== true) };
    edit({ clips: next.clips, ...(next.sounds ? { sounds: next.sounds.length ? next.sounds : undefined } : {}), ...(next.titles ? { titles: next.titles.length ? next.titles : undefined } : {}) });
    if (!clips().some(c => c.id === selected)) selected = clips()[0]?.id ?? null;
    renderLibrary(); refresh({ focus: selected });
    say(`Took out what was deleted. ↶ Undo brings ${many === 1 ? 'it' : 'them'} back.`);
  });
  $('veFirst').addEventListener('click', () => {
    if (known && !available.length && !pictures.length) return own ? $('veOwnFile').click() : create();
    const first = $('veLibrary').querySelector('[data-add]'), box = $('veLibrary').closest('.ve-library');
    box.scrollIntoView({ block: 'nearest' });
    first?.focus({ preventScroll: true });
    box.classList.remove('look'); void box.offsetWidth; box.classList.add('look');
  });
  $('veMake').addEventListener('click', () => create());
  function split() {
    if (busy) return;
    if (clips().length >= MOST_CLIPS) return toast('A film holds up to 60 clips.', true);
    const cut = splitClip(film(), plan(), player.time, freshPageId());
    if (!cut) return say('Go to the picture where you want to cut first, a little away from where a clip starts, ends or blends.');
    const { second, ...change } = cut;
    stop();
    edit(change);
    selected = second; picked = null;
    refresh();
    say('Cut in two. Each half can be moved, shortened or taken out.');
  }
  // One end of a clip, at a moment of its video. Gives back where it ended up.
  function trim(id, which, value, step = '') {
    const c = clips().find(c => c.id === id), long = c && length(c);
    if (busy || !long || !Number.isFinite(value) || c.still && which === 'start') return which === 'start' ? c?.start : c?.end;
    const end = c.end ?? long, at = round(which === 'start' ? Math.max(0, Math.min(value, end - 0.1)) : Math.min(long, Math.max(value, c.start + 0.1)));
    if (player.playing) stop();
    if (at !== (which === 'start' ? c.start : end)) { edit({ clips: clips().map(x => (x.id === id ? { ...x, [which]: which === 'end' && !c.still && at >= long - 0.005 ? null : at } : x)) }, step); peeked = which; refresh({ quiet: true }); }
    player.peek(which === 'end' ? Math.max(0, at - Math.min(0.03, 0.7 / plan().fps)) : at);
    return at;
  }
  // The first or last picture of the picked clip, on the screen.
  function shown(which) { const p = plan().clips.find(c => c.id === selected); peeked = ''; player.seek(which === 'start' ? begins(p) : p.at + p.seconds - 0.45 / plan().fps); }
  // The picture on screen, as a moment of the picked clip's video.
  function here() {
    const p = plan().clips.find(c => c.id === selected), t = player.time;
    return p && t >= p.at - 0.05 && t <= p.at + p.seconds + 0.05 ? p.start + t - p.at : null;
  }
  for (const [id, which] of [['veStart', 'start'], ['veEnd', 'end'], ['veStartRange', 'start'], ['veEndRange', 'end']]) {
    const slides = id.endsWith('Range');
    $(id).addEventListener(slides ? 'input' : 'change', () => { if ($(id).value === '') return side(); if (slides ? peeked !== which : here() == null) player.seek(plan().clips.find(c => c.id === selected).at); trim(selected, which, Number($(id).value), slides ? `${which} ${selected}` : ''); if (!slides) { shown(which); side(); } });
    if (slides) $(id).addEventListener('change', () => { merging = ''; shown(which); });
  }
  for (const [id, which] of [['veSetStart', 'start'], ['veSetEnd', 'end']]) $(id).addEventListener('click', () => {
    const at = here();
    if (at == null) return say('The picture on screen is from another clip. Go to a moment in this one first.');
    trim(selected, which, at);
    shown(which);
  });
  $('veResetTrim').addEventListener('click', () => { const c = chosen(); if (!c || busy) return; stop(); if (c.start || c.end !== null) editClip(c.id, { start: 0, end: null }); refresh(); });
  $('veClipGain').addEventListener('input', () => { const c = chosen(), n = Number($('veClipGain').value); if (c) { editClip(c.id, { gain: n === 1 ? undefined : n }, `gain ${c.id}`); refresh({ quiet: true }); } });
  $('veClipTalks').addEventListener('change', () => { const c = chosen(), on = $('veClipTalks').checked; if (c) { editClip(c.id, { talks: on === Boolean(found(c)?.entry.line) ? undefined : on }); refresh(); } });
  $('veClipSide').addEventListener('click', e => {
    const what = e.target.closest('[data-clip]')?.dataset.clip, i = clips().findIndex(c => c.id === selected);
    if (!what || i < 0 || busy) return;
    if (what === 'earlier' && i) move(i, i - 1);
    if (what === 'later' && i < clips().length - 1) move(i, i + 1);
    if (what === 'split') split();
    if (what === 'remove') removeClip(selected);
    if (what === 'earlier' || what === 'later') { const b = $('veClipSide').querySelector(`[data-clip=${what}]`); (b.disabled ? $('veClipSide').querySelector('[data-clip=split]') : b).focus(); }
  });
  $('veSplit').addEventListener('click', split);

  // ---------- playing ----------
  function stop() { player.pause(); }
  $('vePlay').addEventListener('click', () => { trouble(''); player.toggle(); });
  $('veScreen').addEventListener('click', e => { if (plan().total && !e.target.closest('#veWords')) player.toggle(); });
  $('veScrub').addEventListener('input', () => { trouble(''); player.seek(Number($('veScrub').value)); });
  $('veRepeat').addEventListener('click', () => { $('veRepeat').setAttribute('aria-pressed', String($('veRepeat').getAttribute('aria-pressed') !== 'true')); repeatRange(); });
  $('veFull').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else $('veStage').requestFullscreen?.().catch(() => toast('Full screen isn’t possible here.', true)); });
  document.addEventListener('keydown', e => {
    if (elsewhere() || line.dragging || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const typing = e.target.matches?.('input:not([type=range]):not([type=checkbox]), textarea, select') || e.target.closest?.('#assistant'), press = e.target.closest?.('button, a, summary, [type=checkbox]') && !e.target.closest?.('.ve-clip, .ve-cue');
    if (typing) return;
    // One picture back or on; a second with Shift. (On a clip or a sound the arrows move that.)
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by && plan().total && (e.target === document.body || e.target.id === 'veScrub' || e.target.closest?.('#veStage'))) { e.preventDefault(); trouble(''); stop(); player.seek(player.time + by * (e.shiftKey ? 1 : 1 / plan().fps)); }
    if (e.key === 'Escape' && e.target.closest?.('.ve-side')) { e.preventDefault(); root.querySelector('.ve-cue.active, .ve-clip.active > button')?.focus(); }
    if (e.key === ' ' && !press && plan().total) { e.preventDefault(); trouble(''); player.toggle(); }
    if (e.key.toLowerCase() === 's' && !busy && clips().length) { e.preventDefault(); split(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.repeat && !e.target.closest?.('#veTimelineWrap, .ve-library, input, select')) { if (picked) { e.preventDefault(); removePicked(picked); } else if (selected) { e.preventDefault(); removeClip(selected); } }
  });
  $('veSearch').addEventListener('input', () => { onShelf = SHELF; renderLibrary(); });

  // ---------- your videos and sounds ----------
  async function load() {
    const request = ++loading;
    reading++;
    measuring.clear();
    openFilms();
    const list = readSounds();
    try {
      const history = await api('/api/history');
      await list;
      if (request !== loading) return known;
      const all = items(history).filter(it => it.file.kind === 'video' || it.file.kind === 'image');
      videos = new Map(all.map(it => [key(it), it]));
      lookAgain(f => all.some(it => it.file.file === f));
      known = true;
      available = all.filter(it => it.file.kind === 'video' && !it.render.hidden);
      pictures = all.filter(it => it.file.kind === 'image' && !it.render.hidden);
      renderLibrary();
      if (!busy && !line.dragging) refresh();
      return true;
    } catch (err) { $('veLibraryNote').textContent = `Couldn't load your videos: ${err.message}`; return false; } finally { reading--; }
  }
  $('veRefresh').addEventListener('click', () => load());
  const status = text => { $('veStatus').textContent = text; $('veStatus').hidden = !text; };
  $('veSave').addEventListener('click', async () => {
    if (busy || !ready()) return;
    panels.look();
    stop(); busy = true;
    const off = [...root.querySelectorAll('button, input, select, textarea')].filter(el => !el.disabled && el !== $('veStop') && el !== $('veComingStop')), job = freshPageId();
    let halted = false, asking = null;
    const ask = async () => { const { share } = await api(`/api/renders/join/${job}`).catch(() => ({})); if (share > 0) $('veShare').value = share; if (busy) asking = setTimeout(ask, 700); };
    for (const el of off) el.disabled = true;
    $('veResult').hidden = true;
    $('veSave').textContent = 'Making it…';
    status('Putting your film together… You can go on with something else meanwhile.');
    $('veShare').value = 0;
    $('veStop').disabled = false;
    $('veStop').onclick = () => { halted = true; $('veStop').disabled = true; api(`/api/renders/join/${job}`, { method: 'DELETE' }).catch(() => {}); };
    if (soundtrack) { $('veShare').hidden = $('veStop').hidden = false; asking = setTimeout(ask, 700); }
    try {
      await panels.settled();
      const { sounds, dip, shape, titles, captions, even, fps } = film(), drawn = soundtrack ? await drawnFor(plan().titles, panels.captions(), size(), panels.captionStyle(), panels.captionPlace()) : undefined;
      if (halted) throw new Error('Stopped.');
      result = await save(clips().map(c => { const { id, render, end, ...rest } = c; return { ...rest, id: render, end: end ?? length(c), clip: id }; }), film().title.trim() || 'My film', { sounds, dip, shape, titles, captions, fps, drawn, even: even === true, ...(soundtrack ? { job } : {}) });
      status('');
      $('veSaved').textContent = `Your video “${result.entry.theme}” is ready · ${clock(result.seconds)}`;
      $('veDownload').href = `/renders/${encodeURIComponent(result.render.files[0].file)}`;
      $('veDownload').download = result.render.files[0].name;
      $('veResultChecks').hidden = $('veChecks').hidden; $('veResultChecks').textContent = $('veChecks').textContent;
      $('veResult').hidden = false;
    } catch (err) { status(halted ? 'Stopped. Your film is still here.' : `Couldn't make the video: ${err.message}. Your film is still here.`); }
    finally {
      busy = false;
      clearTimeout(asking);
      $('veShare').hidden = $('veStop').hidden = true;
      for (const el of off) el.disabled = false;
      $('veSave').textContent = 'Export video'; filmBar(); renderLibrary(); refresh();
    }
  });
  $('veViewResult').addEventListener('click', () => { if (result) watch(result); });
  $('veOpenLibrary').addEventListener('click', library);
  refresh(); filmBar();
  return {
    enableSaveTo(open, download) {
      $('veDownload').onclick = e => { if (result && download) { e.preventDefault(); download([result.render.files[0]]); } };
      $('veSaveTo').hidden = false;
      $('veSaveTo').onclick = () => { if (result) open([result.render.files[0]]); };
    },
    load,
    pause() { stop(); line.clearDrag(); },
    // A sound from Voices & sound, into the film that is open.
    async addSound(s) {
      if (busy) return toast('Your film is being saved. Try again in a moment.', true);
      await Promise.all([openFilms(), load()]);
      if (!pages) return toast('Couldn’t open your films. Try again.', true);
      if (!soundtrack) return openPicker();
      addSound(s);
    },
    // Nothing more comes in (everything is being deleted).
    halt() { coming?.stop.abort(); },
    // The videos picked in the Library, as a film of their own beside the unfinished ones.
    async open(initial) {
      if (busy) return toast('Your film is being saved. Try again in a moment.', true);
      await openFilms();
      if (!pages) return toast('Couldn’t open your films. Try again.', true);
      const chose = new Map(initial.filter(it => it.file.kind === 'video' || it.file.kind === 'image' && soundtrack).map(it => [key(it), it]));
      for (const [k, it] of chose) videos.set(k, it);
      const some = [...chose.values()].slice(0, MOST_CLIPS);
      const first = own && some.find(isOwnVideo), fps = first ? rateOf(first.render.fps) : FPS;
      if (!addFilm({ title: '', clips: some.map(clipOf), even: true, ...(fps === FPS ? {} : { fps }) })) return;
      if (chose.size > some.length) status(`A film holds up to 60 clips, so the first 60 of your ${chose.size} are in it.`);
    },
    // For a story (public/story.js): a film as it is now (or null), on the screen, a new one (gives its id), and one with
    // better clips in it.
    async film(id) { await openFilms(); return pages?.find(p => p.id === id) || null; },
    async showFilm(id) { await openFilms(); const at = pages ? pages.findIndex(p => p.id === id) : -1; if (at >= 0 && at !== current && !busy) switchFilm(at); },
    async add(made) {
      if (busy) return toast('Your film is being saved. Try again in a moment.', true);
      await Promise.all([openFilms(), load()]);
      if (!pages) return toast('Couldn’t open your films. Try again.', true);
      if (!addFilm(made)) return null;
      keeper.name(pages);
      keep();
      return film().id;
    },
    async change(id, how) {
      if (busy) throw new Error('Your film is being saved. Try again in a moment.');
      await Promise.all([openFilms(), load()]);
      const at = pages ? pages.findIndex(p => p.id === id) : -1;
      if (at < 0) throw new Error('That film was deleted.');
      if (at !== current) switchFilm(at);
      const { clips: next, sounds, captions, titles } = how(film());
      if (next.length > MOST_CLIPS) throw new Error(`Your film would have ${next.length} clips, and ${MOST_CLIPS} is the most. Take some out of it first.`);
      if (sounds.length > MOST_SOUNDS) throw new Error(`Your film would have ${sounds.length} sounds, and ${MOST_SOUNDS} is the most. Take some out of it first.`);
      edit({ clips: next, sounds, ...(titles ? { titles } : {}), ...(captions ? { captions } : {}) });
      showFilm();
      for (let i = 0; i < 400 && saving; i++) await new Promise(r => setTimeout(r, 50));
      if (dirty || saving) throw new Error('Your film couldn’t be saved. Look at the top of the Video editor, and press Try again there.');
      return film();
    },
    // A film that was made, to change it: its clips again, in their order and with their trims, and its sounds.
    async openMade(entry, render) {
      if (busy) return toast('Your film is being saved. Try again in a moment.', true);
      const turn = ++asked, [, read] = await Promise.all([openFilms(), load()]);
      if (!pages) return toast('Couldn’t open your films. Try again.', true);
      if (busy) return toast('Your film is being saved. Try again in a moment.', true);
      if (turn !== asked) return; // (another one was asked for since)
      if (!read) return toast('Couldn’t read your videos. Try again.', true);
      const made = {
        title: String(entry.theme || '').slice(0, 120),
        clips: render.joined.slice(0, MOST_CLIPS).map(({ renderId, file, start, end, clip, gain, talks, still, fit, view, join, joinFor }) => {
          const it = [...videos.values()].find(v => v.render.id === renderId && (!file || v.file.file === file));
          return { id: clip || freshPageId(), render: renderId, file: file || it?.file.file || 'gone', start: start || 0, end: end ?? null, ...(gain === undefined ? {} : { gain }), ...(talks === undefined ? {} : { talks }), ...(still ? { still } : {}), ...(fit ? { fit } : {}), ...(view ? { view } : {}), ...(join ? { join } : {}), ...(joinFor ? { joinFor } : {}) };
        }),
        ...Object.fromEntries(['shape', 'titles', 'captions', 'fps'].filter(k => render[k]).map(k => [k, render[k]])), ...{ even: render.even === true },
        ...(render.sounds?.length ? { sounds: render.sounds } : {}), ...(render.dip === false ? { dip: false } : {}),
      };
      const till = c => { const end = c.end ?? length(c); return end == null ? null : Number(end.toFixed(2)); }; // (a whole clip is stored with its length)
      const bare = p => JSON.stringify([p.title.trim() || 'My film', p.clips.map(c => [c.render, c.file, c.start, till(c), c.gain ?? 1, c.talks ?? null, c.fit || '', c.view || null, c.join || '', c.joinFor || 0]), p.dip !== false, p.shape || '', p.fps || FPS, p.even === true, p.captions || null, (p.titles || []).map(t => [t.text, t.style, t.picture?.file || '', t.solid ?? 1, Boolean(t.whole), t.corner || '', p.clips.findIndex(c => c.id === t.clip), t.at, t.seconds, t.x, t.y, t.size]),
        (p.sounds || []).map(s => [s.sound, p.clips.findIndex(c => c.id === s.clip), s.at, s.from, s.long, s.gain, s.fadeIn, s.fadeOut])]);
      const there = pages.findIndex(p => bare(p) === bare(made)); // (it may still be here, as it was made)
      if (there >= 0) { if (there !== current) switchFilm(there); } else if (!addFilm(made)) return;
      const gone = clips().filter(c => !found(c)).length;
      status(gone ? `${gone === 1 ? 'One of its videos was' : `${gone} of its videos were`} deleted. The rest is as you made it.` : 'As you made it. Export video makes a new one beside the first.');
    },
  };
}
