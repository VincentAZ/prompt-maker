// The Video editor: your videos in the order you want, the moments you keep, and the voices, effects and music under them.
// A film only describes this: the videos and the sounds themselves are never changed.
import { FPS, LONGEST_FADE, LOUDEST, MOST_SOUNDS, SHORTEST, STARTS_AT, anchor, layOut, round, splitClip, withoutClip } from './film-sound.js';
import { filmPicker } from './film-picker.js';
import { filmPlayer } from './film-player.js';
import { NAMES, clock, filmTimeline } from './film-timeline.js';
import { earlierVersions, freshPageId, pageKeeper } from './page-keeper.js';

const MOST_FILMS = 100, MOST_CLIPS = 60;
// makeSound(kind): opens the page where sounds are made.
// create(): the page where videos are made.
export function createVideoEditor({ api, items, esc, save, watch, library, toast, makeSound, create }) {
  const $ = id => document.getElementById(id);
  const root = $('view-video-editor');
  // A film is { id, title, clips, sounds, dip } (see film-sound.js) and never changed as it is: every edit makes a new one,
  // so Undo and the server can keep the one before.
  const EMPTY = { title: '', clips: [] };
  let pages = null, current = 0, revision = '', dirty = false, saving = false, oldServer = false;
  const undo = [], redo = [];
  let merging = '', edited = 0; // what is being typed or slid (that is one step for Undo), and when the last edit was
  let videos = new Map(), known = false; // render/file → { entry, render, file }, once the Library has been read
  const lengths = new Map(), shapes = new Map(); // render/file → seconds, and how wide it is for its height
  let mine = new Map(), heard = null; // sound id → what was made on Voices & sound; heard: it has been read (false: it couldn't be)
  let soundtrack = true; // false: the running app is older than this page and knows no sounds in a film
  let available = [], busy = false, playing = false, result = null;
  let selected = null, picked = null; // the clip, or the sound, that is picked: one of the two
  let loading = 0, asked = 0;
  let sliding = false; // a slider is being moved
  let typing = ''; // the number that is being typed: it isn't written over
  const key = it => `${it.render.id}/${it.file.file}`;
  const source = it => `/renders/${encodeURIComponent(it.file.file)}`;
  const soundFile = s => `/sounds/${encodeURIComponent(s.file)}`;
  const film = () => pages?.[current] || EMPTY;
  const elsewhere = () => root.inert || !root.classList.contains('active') || document.querySelector('dialog[open], #lightbox:not([hidden])'); // (keys are for something else)
  const clips = () => film().clips;
  const ref = c => `${c.render}/${c.file}`;
  const clipOf = it => ({ id: freshPageId(), render: it.render.id, file: it.file.file, start: 0, end: null });
  const found = c => videos.get(ref(c));
  const length = c => lengths.get(ref(c));
  const seconds = c => Math.max(0, (c.end ?? length(c) ?? 0) - c.start);
  const title = it => it.entry.theme || it.file.name || 'Untitled video';
  const called = c => (found(c) ? title(found(c)) : known ? 'This video was deleted' : '…');

  // ---------- opening and saving ----------
  const keeper = pageKeeper({
    kind: 'film', what: 'Video editor', toast: (...say) => toast(...say),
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
  window.addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault(); });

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
      soundtrack = book.soundtrack === true;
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
  const blank = p => !p.clips.length && !p.title && !p.sounds?.length;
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
    status('');
    say('');
    resume();
    player.forget();
    picked = null;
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
    pages[current] = { ...film(), ...change };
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
    if (!chosen() && !chosenSound()) { picked = null; selected = clips()[0]?.id ?? null; }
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
    } else { edit(made); showFilm(); }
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
      const video = document.createElement('video');
      video.muted = true;
      video.preload = 'auto';
      const drawn = new Promise((resolve, reject) => { video.onseeked = resolve; video.onerror = reject; setTimeout(reject, 5000); });
      video.onloadeddata = () => { video.currentTime = Math.min(c.start + .1, video.duration || 0); };
      video.src = source(found(c));
      try {
        await drawn;
        const w = 192 / side, h = 108 / rows, k = Math.min(w / video.videoWidth, h / video.videoHeight), dw = video.videoWidth * k, dh = video.videoHeight * k;
        pen.drawImage(video, (i % side) * w + (w - dw) / 2, Math.floor(i / side) * h + (h - dh) / 2, dw, dh);
      } catch { /* it stays dark */ } finally { video.removeAttribute('src'); video.load(); }
    }));
  }
  earlierVersions({
    button: $('veEarlier'), kind: 'film', one: 'film', api, toast, paint, pages: () => pages, page: film,
    say: made => `${made.title || 'No name yet'} · ${made.clips.length} clip${made.clips.length === 1 ? '' : 's'}${made.sounds?.length ? ` · ${made.sounds.length} sound${made.sounds.length === 1 ? '' : 's'}` : ''}`,
    back(made, deleted) {
      if (busy) throw new Error('Your film is being saved. Try again in a moment.');
      if (!deleted) { edit({ title: made.title, clips: made.clips, sounds: made.sounds, dip: made.dip }); $('veTitle').value = film().title; picked = null; selected = clips()[0]?.id ?? null; renderLibrary(); return refresh(); }
      if (pages.length >= MOST_FILMS) throw new Error('Delete a film first to make room for this one.');
      pages = [...pages, made];
      switchFilm(pages.length - 1);
    },
  });

  // ---------- what the film is, in time ----------
  let planned = null;
  const soundOf = id => mine.get(id);
  const layout = film => layOut(film, { lengthOf: length, soundOf: id => { const s = soundOf(id); return s && { seconds: s.seconds, loop: Boolean(s.options?.loop) }; }, talksIn: c => Boolean(found(c)?.entry.line) });
  const plan = () => (planned ||= layout(film()));
  const from = { videoOf: id => { const c = clips().find(c => c.id === id), it = c && found(c); return it ? source(it) : ''; }, soundUrl: id => { const s = soundOf(id); return s ? soundFile(s) : ''; } };
  const ready = () => clips().length > 0 && clips().every(c => found(c) && Number.isFinite(length(c)) && seconds(c) >= 0.0999) && (film().sounds || []).every(s => soundOf(s.sound));
  const chosen = () => clips().find(c => c.id === selected);
  const chosenSound = () => (film().sounds || []).find(s => s.id === picked);

  const player = filmPlayer({
    screens: [...$('veScreen').querySelectorAll('video')],
    onTime(t) {
      const { total } = plan();
      $('veClock').textContent = `${clock(t)} / ${clock(total)}`;
      $('veScrub').value = t;
      if (!playing) $('veScrub').setAttribute('aria-valuetext', `${t.toFixed(1)} of ${total.toFixed(1)} seconds`);
      line.place(playing || document.activeElement === $('veScrub'));
    },
    onClip(id) { const c = clips().find(c => c.id === id); trouble(c && known && !found(c) ? 'This video was deleted. Remove the clip, or put another in its place.' : ''); },
    onState(now) {
      playing = Boolean(now);
      $('vePlay').textContent = playing ? '❚❚' : '▶';
      $('vePlay').classList.toggle('loading', now === 'loading');
      $('vePlay').setAttribute('aria-label', playing ? 'Pause' : 'Play your film');
    },
    onTrouble: trouble,
    onMissing(ids) { if (ids.length) trouble(`${ids.length === 1 ? `“${soundOf(ids[0])?.title || 'One sound'}”` : `${new Set(ids).size} sounds`} couldn’t be read, so you don’t hear ${ids.length === 1 ? 'it' : 'them'} now. Press ❚❚ and ▶ to try again.`); },
  });
  function trouble(says) { $('vePreviewError').textContent = says; $('vePreviewError').hidden = !says; }
  const line = filmTimeline({
    $, peaks: id => { const s = soundOf(id); return s && player.sound(soundFile(s))?.peaks; }, called, nameOf: id => (soundOf(id) ? soundOf(id).title : heard ? 'This sound was deleted' : '…'),
    urlOf: c => (found(c) ? source(found(c)) : ''),
    get: () => ({ film: film(), plan: plan(), selected: picked ? null : selected, picked, busy, time: player.time }),
    on: {
      say, pick: pickSound, grab: stop,
      settings() { (picked ? $('veHear') : $('veStart')).focus(); }, // (Esc goes back, see below)
      seek: t => { trouble(''); player.seek(t); },
      select(id, t) { select(id); const c = plan().clips.find(c => c.id === id); player.seek(t ?? c.at); },
      move(id, at, step) { const s = soundIn(id); if (s) editSound(id, anchor(plan(), s.kind, at), step); },
      trim(id, { at, ...change }, step) { // (one end of a sound)
        const s = soundIn(id), its = soundOf(s.sound), left = its.seconds - (change.from ?? s.from), repeats = s.kind === 'music' || its.options?.loop, now = plan().sounds.find(x => x.id === id), start = at ?? now.at;
        if (change.from !== undefined) change.from = round(Math.max(0, change.from));
        if (change.long != null) {
          // (Up to its own end, or for music the end of the film: then it stays with that end.)
          if (s.kind === 'music' && start + change.long >= plan().total - 0.02 || !repeats && change.long >= left - 0.02) change.long = null;
          else change.long = round(change.long);
        }
        editSound(id, { ...change, ...(at === undefined ? {} : anchor(plan(), s.kind, at)) }, step);
      },
      trimClip: trim, removeSound, removeClip, moveClip: move, insert: (k, at) => { const it = available.find(it => key(it) === k); if (it) add(it, at); },
      files: (files, t, kind) => upload(files, kind, t),
      done() { merging = ''; line.draw(); const c = chosen(); if (c && peeked) player.seek(peeked === 'end' ? plan().clips.find(x => x.id === c.id).at + seconds(c) - 0.02 : plan().clips.find(x => x.id === c.id).at); peeked = ''; },
    },
  });
  function say(text) { if ($('veOrderStatus').textContent !== text) $('veOrderStatus').textContent = text; }

  // Everything that follows from the film. quiet: a drag is going on, and shows its own picture.
  let peeked = '';
  function refresh({ focus, quiet } = {}) {
    planned = null;
    const p = plan(), n = clips().length, sounds = film().sounds || [], gone = sounds.filter(s => heard && !soundOf(s.sound)).length;
    if (picked && !chosenSound()) picked = null;
    if (selected && !chosen()) selected = null;
    $('veScrub').max = p.total;
    $('veEmpty').hidden = n > 0;
    $('veFirst').textContent = known && !available.length ? 'Make a video in Create' : '＋ Choose your first video';
    $('vePreviewEmpty').hidden = n > 0;
    const why = missing(), away = lost().length + gone;
    $('veTakeOut').hidden = !away || busy;
    $('veTakeOut').textContent = away === 1 ? 'Take it out' : 'Take them out';
    $('veSummary').textContent = why || (n ? `${n} clip${n === 1 ? '' : 's'}${sounds.length ? ` · ${sounds.length} sound${sounds.length === 1 ? '' : 's'}` : ''} · ${clock(p.total)}${gone ? ` · ${gone === 1 ? 'One sound was' : `${gone} sounds were`} deleted: take ${gone === 1 ? 'it' : 'them'} out, or bring ${gone === 1 ? 'it' : 'them'} back from Recently deleted on Voices & sound.` : ''}${notes(p)}` : '');
    $('veSave').title = why || 'Make one video of your film. It goes in your Library';
    $('veSave').disabled = busy || !ready();
    $('vePlay').disabled = !p.total;
    $('veSplit').disabled = busy || !n;
    $('veAddSound').disabled = busy || !pages;
    $('veDip').checked = film().dip !== false;
    $('veDip').disabled = busy;
    $('veDipRow').hidden = !sounds.some(s => s.kind === 'music');
    line.draw(focus);
    side();
    player.set(p, from);
    for (const s of sounds) { const its = soundOf(s.sound); if (its && !player.sound(soundFile(its))?.peaks) player.load(soundFile(its)).then(() => line.paint()); }
    repeatRange();
    if (!player.playing && !quiet) player.show(Math.min(player.time, p.total));
    measure();
  }
  // What stands in the way of the video, if anything.
  const lost = () => (known ? clips().filter(c => !found(c)) : []); // clips whose video was deleted
  function missing() {
    const all = clips(), gone = lost().map(c => all.indexOf(c) + 1);
    if (!all.length) return '';
    if (gone.length === 1) return `The video of clip ${gone[0]} was deleted. Take it out to export your film.`;
    if (gone.length) return `The videos of clips ${gone.slice(0, -1).join(', ')} and ${gone.at(-1)} were deleted. Take them out to export your film.`;
    if (!known || all.some(c => !Number.isFinite(length(c)))) return 'Reading your videos…';
    if (film().sounds?.length && heard === false) return 'Your sounds can’t be read right now. ↻ beside Your videos tries again.';
    return '';
  }
  function notes(p) {
    const cut = p.sounds.filter(s => s.kind !== 'music' && !s.gone && s.over > 0.05), one = shapes.get(ref(clips()[0] || {})), other = clips().findIndex(c => one && shapes.has(ref(c)) && Math.abs(shapes.get(ref(c)) / one - 1) > 0.02);
    return (cut.length ? ` · ${cut.length === 1 ? `“${soundOf(cut[0].sound).title}” is` : `${cut.length} sounds are`} cut off where your film ends` : '') + (other > 0 ? ` · Clip ${other + 1} has another shape than clip 1, so it gets black bars` : '');
  }
  // How long a video is that isn't in the list (hidden, or left out by the search).
  const measuring = new Set();
  function measure() {
    for (const c of clips()) {
      const k = ref(c), it = found(c);
      if (!it || Number.isFinite(length(c)) || measuring.has(k)) continue;
      measuring.add(k);
      const video = Object.assign(document.createElement('video'), { muted: true, preload: 'metadata', src: source(it) }), end = () => { video.removeAttribute('src'); video.load(); };
      video.onloadedmetadata = () => { shapes.set(k, video.videoWidth / video.videoHeight); gotLength(k, video.duration); measuring.delete(k); end(); };
      video.onerror = () => { trouble(`“${title(it)}” can’t be read. Take it out of your film.`); end(); };
    }
  }
  function gotLength(k, long) {
    if (!Number.isFinite(long) || lengths.get(k) === long) return;
    lengths.set(k, long);
    if (clips().some(c => ref(c) === k)) refresh();
  }

  // ---------- what is picked, and what can be changed about it ----------
  function select(id) { selected = id; picked = null; line.draw(); side(); repeatRange(); }
  function pickSound(id) { if (picked === id) return; picked = id; if (id) selected = null; line.draw(); side(); repeatRange(); }
  function repeatRange() {
    const on = $('veRepeat').getAttribute('aria-pressed') === 'true', p = plan(), it = picked ? p.sounds.find(s => s.id === picked) : p.clips.find(c => c.id === selected);
    player.repeat(!on || !p.total ? null : it?.seconds ? [it.at, it.at + it.seconds] : [0, p.total]);
  }
  const put = (id, value, says) => { if (typing !== id) $(id).value = value; if (says) $(id).setAttribute('aria-valuetext', says); };
  const percent = n => `${Math.round(n * 100)}%`, lasts = n => (n ? `${Number(n.toFixed(1))} s` : 'none');
  function side() {
    const c = !picked && chosen(), s = chosenSound();
    $('veNothing').hidden = Boolean(c || s);
    $('veClipSide').hidden = !c;
    $('veSoundSide').hidden = !s;
    if (c) {
      const long = length(c), i = clips().indexOf(c);
      $('veClipNumber').textContent = `Clip ${i + 1} of ${clips().length}`;
      $('veClipTitle').textContent = called(c);
      $('veTrim').disabled = busy || !long || !found(c);
      if (long) {
        for (const id of ['veStart', 'veStartRange', 'veEnd', 'veEndRange']) $(id).max = long.toFixed(3);
        put('veStart', Number(c.start.toFixed(2))); put('veStartRange', c.start, `${c.start.toFixed(1)} seconds`);
        put('veEnd', Number((c.end ?? long).toFixed(2))); put('veEndRange', c.end ?? long, `${(c.end ?? long).toFixed(1)} seconds`);
        $('veTrimNote').textContent = `${seconds(c).toFixed(2)} of ${long.toFixed(2)} seconds`;
      }
      $('veClipSound').hidden = !soundtrack;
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
      for (const el of $('veSoundSide').querySelectorAll('input, button:not([data-sound=remove])')) el.disabled = busy || !its;
    }
  }

  // ---------- the sounds ----------
  const soundIn = id => (film().sounds || []).find(s => s.id === id);
  // (Always something the server keeps too: one wrong number would hold up the saving of all your films.)
  const within = (n, least, most) => Math.min(most, Math.max(least, Number(n) || 0)), DAY = 86400;
  const sane = s => ({ ...s, at: within(s.at, 0, DAY), from: within(s.from, 0, DAY), long: s.long == null ? null : within(s.long, SHORTEST, DAY), gain: within(s.gain, 0, LOUDEST), fadeIn: within(s.fadeIn, 0, LONGEST_FADE), fadeOut: within(s.fadeOut, 0, LONGEST_FADE) });
  function editSound(id, change, step) {
    edit({ sounds: film().sounds.map(s => (s.id === id ? sane({ ...s, ...change }) : s)) }, step);
    refresh({ quiet: true });
  }
  // Music that is the first in a film plays from its start; everything else goes where the film is now.
  const hereOr0 = () => (player.time >= plan().total - 0.05 ? 0 : player.time);
  function addSound(s, t = null, like = null, here = hereOr0()) {
    if (busy || !pages) return;
    const all = film().sounds || [];
    if (all.length >= MOST_SOUNDS) return toast('A film holds up to 60 sounds.', true);
    const at = t ?? (s.kind === 'music' && !all.some(x => x.kind === 'music') ? 0 : here);
    const made = { id: freshPageId(), sound: s.id, kind: s.kind, ...anchor(plan(), s.kind, at), from: 0, long: null, ...STARTS_AT[s.kind], ...like };
    mine.set(s.id, s);
    edit({ sounds: [...all, made] });
    picked = made.id; selected = null;
    refresh();
    line.reveal(made.id);
    say(like ? `Another “${s.title}”, at ${clock(at)}.` : `“${s.title}” is in your film${s.kind === 'music' && !at ? ', from the start' : ` at ${clock(at)}`}. Drag it to move it.`);
  }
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
  async function upload(files, kind, t = null) {
    if (!soundtrack) return finishUpdate();
    const into = film().id, here = hereOr0();
    for (const f of files.slice(0, 20)) {
      say(`Adding “${f.name}”…`);
      $('veAddSound').textContent = 'Adding…';
      try {
        const res = await fetch(`/api/sounds/file?name=${encodeURIComponent(f.name)}&kind=${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f }), made = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(made.error || 'It could not be added.');
        listing++; // (a list that was asked for before this doesn't have it)
        mine.set(made.id, made);
        while (busy) await new Promise(r => setTimeout(r, 200)); // (the film is being made)
        if (film().id === into) addSound(made, t, null, here);
        else { say(''); toast(`“${made.title}” is among your sounds. You opened another film meanwhile: ＋ Add sound puts it in the one you want.`); }
        if (f.type.startsWith('video/')) toast(`The sound of “${f.name}” was added. The videos of a film come from your Library.`);
      } catch (err) { say(''); toast(err.message, true); }
    }
    $('veAddSound').textContent = '＋ Add sound';
  }
  const picker = filmPicker({ esc, sounds: () => [...mine.values()], known: () => heard, add: s => addSound(s), upload, make: kind => makeSound(kind), hush: stop });
  function openPicker(kind = '') {
    if (!soundtrack) return finishUpdate();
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
  $('veLanes').addEventListener('click', e => { const kind = e.target.closest('[data-add-kind]')?.dataset.addKind; if (kind && !busy) openPicker(kind); });
  $('veDip').addEventListener('change', () => { edit({ dip: $('veDip').checked ? undefined : false }); refresh(); });
  for (const [id, what] of [['veGain', 'gain'], ['veFadeIn', 'fadeIn'], ['veFadeOut', 'fadeOut']]) $(id).addEventListener('input', () => { if (picked) editSound(picked, { [what]: Number($(id).value) }, `${what} ${picked}`); });
  $('veAt').addEventListener('change', () => { const s = chosenSound(), n = Number($('veAt').value); if (s && $('veAt').value !== '' && n >= 0) editSound(s.id, anchor(plan(), s.kind, n)); });
  $('veAtHere').addEventListener('click', () => { const s = chosenSound(); if (s) editSound(s.id, anchor(plan(), s.kind, player.time)); });
  $('veFrom').addEventListener('change', () => { const s = chosenSound(), its = s && soundOf(s.sound), n = Number($('veFrom').value); if (its && n >= 0) editSound(s.id, { from: round(Math.max(0, Math.min(n, its.seconds - SHORTEST))) }); });
  $('veLong').addEventListener('change', () => { const s = chosenSound(), n = Number($('veLong').value); if (s && n >= SHORTEST) editSound(s.id, { long: round(n) }); });
  $('veWhole').addEventListener('click', () => { const s = chosenSound(); if (s) editSound(s.id, { from: 0, long: null }); });
  $('veTakes').addEventListener('click', e => {
    const id = e.target.closest('[data-take]')?.dataset.take, s = chosenSound(), its = soundOf(id);
    if (!s || !its || s.sound === id) return;
    editSound(s.id, { sound: id, from: Math.min(s.from, Math.max(0, round(its.seconds - SHORTEST))) });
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
    if (what === 'copy') { const p = plan().sounds.find(x => x.id === s.id), { from, long, gain, fadeIn, fadeOut } = s; addSound(soundOf(s.sound), Math.min(p.at + p.seconds, Math.max(0, plan().total - 0.5)), { from, long, gain, fadeIn, fadeOut }); }
  });

  // ---------- the clips ----------
  // (Only the videos you can see are read: there may be hundreds.)
  const inSight = new IntersectionObserver(seen => { for (const { target: video, isIntersecting } of seen) if (isIntersecting && video.dataset.src) { video.src = video.dataset.src; delete video.dataset.src; inSight.unobserve(video); } }, { root: $('veLibrary'), rootMargin: '200px' });
  function renderLibrary() {
    const q = $('veSearch').value.toLowerCase().trim();
    const shown = available.filter(it => title(it).toLowerCase().includes(q));
    $('veLibraryNote').textContent = !available.length ? 'Your rendered videos will appear here. Make a video in Create first.' : !shown.length ? 'No videos match that search.' : `${q ? `${shown.length} of ${available.length}` : available.length} video${available.length === 1 ? '' : 's'} · ＋ puts one in your film`;
    const there = new Map([...$('veLibrary').children].map(el => [el.dataset.key, el]));
    for (const [k, tile] of there) if (!shown.some(it => key(it) === k)) inSight.unobserve(tile.querySelector('video'));
    $('veLibrary').replaceChildren(...shown.map(it => {
      const k = key(it), times = clips().filter(c => ref(c) === k).length, tile = there.get(k) || document.createElement('div');
      if (!there.has(k)) {
        tile.className = 've-source';
        tile.dataset.key = k;
        tile.draggable = true;
        tile.title = title(it);
        tile.innerHTML = `<video muted playsinline loop preload="metadata" data-src="${esc(source(it))}#t=0.1"></video><span>${esc(title(it))}</span><button type="button" data-add="${esc(k)}">＋</button><i></i><small></small>`;
        const video = tile.querySelector('video');
        video.addEventListener('loadedmetadata', () => { shapes.set(k, video.videoWidth / video.videoHeight); gotLength(k, video.duration); tile.querySelector('small').textContent = clock(video.duration); });
        tile.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && !playing) video.play().catch(() => {}); });
        tile.addEventListener('pointerleave', () => { if (!video.paused) { video.pause(); video.currentTime = 0.1; } });
        inSight.observe(video);
      }
      const b = tile.querySelector('button');
      b.setAttribute('aria-label', `Add “${title(it)}” to your film${times ? ' again' : ''}`);
      b.disabled = busy;
      tile.querySelector('i').textContent = times ? `✓${times > 1 ? ` ${times}×` : ''}` : '';
      return tile;
    }));
  }
  function add(it, place = clips().length) {
    if (busy || !pages) return;
    if (clips().length >= MOST_CLIPS) return toast('A film holds up to 60 clips.', true);
    const made = clipOf(it), next = clips().slice();
    next.splice(place, 0, made);
    edit({ clips: next });
    selected = made.id; picked = null;
    renderLibrary(); refresh();
    player.seek(plan().clips.find(c => c.id === made.id).at);
    say(`“${title(it)}” is clip ${place + 1}.`);
  }
  $('veLibrary').addEventListener('click', e => {
    const b = e.target.closest('[data-add]');
    const it = b && available.find(it => key(it) === b.dataset.add);
    if (it) add(it);
  });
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
    edit(next);
    const beside = clips()[Math.min(i, clips().length - 1)]?.id ?? null, went = had - (film().sounds?.length || 0);
    selected = beside;
    renderLibrary(); refresh({ focus: beside });
    say(`Took out “${name}”${went ? ` and ${went === 1 ? 'the sound' : `the ${went} sounds`} that went with it` : ''}. ↶ Undo brings it back.`);
  }
  // Every clip and sound that was deleted, out in one go (and back in one ↶ Undo).
  $('veTakeOut').addEventListener('click', () => {
    const gone = lost(), all = film().sounds || [], silent = heard ? all.filter(s => !soundOf(s.sound)) : [], many = gone.length + silent.length;
    if (busy || !many) return;
    stop();
    let next = { ...film(), ...(silent.length ? { sounds: all.filter(s => !silent.includes(s)) } : {}) };
    for (const c of gone) next = { ...next, ...withoutClip(next, c.id, layout(next), heard !== true) };
    edit({ clips: next.clips, ...(next.sounds ? { sounds: next.sounds.length ? next.sounds : undefined } : {}) });
    if (!clips().some(c => c.id === selected)) selected = clips()[0]?.id ?? null;
    renderLibrary(); refresh({ focus: selected });
    say(`Took out what was deleted. ↶ Undo brings ${many === 1 ? 'it' : 'them'} back.`);
  });
  $('veFirst').addEventListener('click', () => {
    if (known && !available.length) return create();
    const first = $('veLibrary').querySelector('[data-add]'), box = $('veLibrary').closest('.ve-library');
    box.scrollIntoView({ block: 'nearest' });
    first?.focus({ preventScroll: true });
    box.classList.remove('look'); void box.offsetWidth; box.classList.add('look');
  });
  function split() {
    if (busy) return;
    if (clips().length >= MOST_CLIPS) return toast('A film holds up to 60 clips.', true);
    const cut = splitClip(film(), plan(), player.time, freshPageId());
    if (!cut) return say('Go to the picture where you want to cut first, a little away from where a clip starts or ends.');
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
    if (busy || !long || !Number.isFinite(value)) return which === 'start' ? c?.start : c?.end;
    const end = c.end ?? long, at = round(which === 'start' ? Math.max(0, Math.min(value, end - 0.1)) : Math.min(long, Math.max(value, c.start + 0.1)));
    if (player.playing) stop();
    if (at !== (which === 'start' ? c.start : end)) { edit({ clips: clips().map(x => (x.id === id ? { ...x, [which]: which === 'end' && at >= long - 0.005 ? null : at } : x)) }, step); peeked = which; refresh({ quiet: true }); }
    player.peek(which === 'end' ? Math.max(0, at - 0.03) : at);
    return at;
  }
  // The first or last picture of the picked clip, on the screen.
  function shown(which) { const p = plan().clips.find(c => c.id === selected); peeked = ''; player.seek(which === 'start' ? p.at : p.at + p.seconds - 0.02); }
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
  $('veScreen').addEventListener('click', () => { if (plan().total) player.toggle(); });
  $('veScrub').addEventListener('input', () => { trouble(''); player.seek(Number($('veScrub').value)); });
  $('veRepeat').addEventListener('click', () => { $('veRepeat').setAttribute('aria-pressed', String($('veRepeat').getAttribute('aria-pressed') !== 'true')); repeatRange(); });
  $('veFull').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else $('veStage').requestFullscreen?.().catch(() => toast('Full screen isn’t possible here.', true)); });
  document.addEventListener('keydown', e => {
    if (elsewhere() || line.dragging || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const typing = e.target.matches?.('input:not([type=range]):not([type=checkbox]), textarea, select') || e.target.closest?.('#assistant'), press = e.target.closest?.('button, a, summary, [type=checkbox]') && !e.target.closest?.('.ve-clip, .ve-cue');
    if (typing) return;
    // One picture back or on; a second with Shift. (On a clip or a sound the arrows move that.)
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by && plan().total && (e.target === document.body || e.target.id === 'veScrub' || e.target.closest?.('#veStage'))) { e.preventDefault(); trouble(''); stop(); player.seek(player.time + by * (e.shiftKey ? 1 : 1 / FPS)); }
    if (e.key === 'Escape' && e.target.closest?.('.ve-side')) { e.preventDefault(); root.querySelector('.ve-cue.active, .ve-clip.active > button')?.focus(); }
    if (e.key === ' ' && !press && plan().total) { e.preventDefault(); trouble(''); player.toggle(); }
    if (e.key.toLowerCase() === 's' && !busy && clips().length) { e.preventDefault(); split(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.repeat && !e.target.closest?.('#veTimelineWrap, .ve-library, input, select')) { if (picked) { e.preventDefault(); removeSound(picked); } else if (selected) { e.preventDefault(); removeClip(selected); } }
  });
  $('veSearch').addEventListener('input', renderLibrary);

  // ---------- your videos and sounds ----------
  async function load() {
    const request = ++loading;
    measuring.clear();
    openFilms();
    const list = readSounds();
    try {
      const history = await api('/api/history');
      await list;
      if (request !== loading) return known;
      const all = items(history).filter(it => it.file.kind === 'video');
      videos = new Map(all.map(it => [key(it), it]));
      known = true;
      available = all.filter(it => !it.render.hidden);
      renderLibrary();
      if (!busy && !line.dragging) refresh();
      return true;
    } catch (err) { $('veLibraryNote').textContent = `Couldn't load your videos: ${err.message}`; return false; }
  }
  $('veRefresh').addEventListener('click', () => load());
  const status = text => { $('veStatus').textContent = text; $('veStatus').hidden = !text; };
  $('veSave').addEventListener('click', async () => {
    if (busy || !ready()) return;
    stop(); busy = true;
    const off = [...root.querySelectorAll('button, input, select')].filter(el => !el.disabled);
    for (const el of off) el.disabled = true;
    $('veResult').hidden = true;
    $('veSave').textContent = 'Making it…';
    status('Putting your film together… You can keep working in another tab.');
    try {
      const { sounds, dip } = film();
      result = await save(clips().map(c => ({ id: c.render, file: c.file, start: c.start, end: c.end ?? length(c), clip: c.id, gain: c.gain, talks: c.talks })), film().title.trim() || 'My film', { sounds, dip });
      status('');
      $('veSaved').textContent = `Your video “${result.entry.theme}” is ready · ${clock(result.seconds)}`;
      $('veDownload').href = `/renders/${encodeURIComponent(result.render.files[0].file)}`;
      $('veDownload').download = result.render.files[0].name;
      $('veResult').hidden = false;
    } catch (err) { status(`Couldn't make the video: ${err.message}. Your film is still here.`); }
    finally {
      busy = false;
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
    // The videos picked in the Library, as a film of their own beside the unfinished ones.
    async open(initial) {
      if (busy) return toast('Your film is being saved. Try again in a moment.', true);
      await openFilms();
      if (!pages) return toast('Couldn’t open your films. Try again.', true);
      const chose = new Map(initial.filter(it => it.file.kind === 'video').map(it => [key(it), it]));
      for (const [k, it] of chose) videos.set(k, it);
      const some = [...chose.values()].slice(0, MOST_CLIPS);
      if (!addFilm({ title: '', clips: some.map(clipOf) })) return;
      if (chose.size > some.length) status(`A film holds up to 60 clips, so the first 60 of your ${chose.size} are in it.`);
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
        clips: render.joined.slice(0, MOST_CLIPS).map(({ renderId, file, start, end, clip, gain, talks }) => {
          const it = [...videos.values()].find(v => v.render.id === renderId && (!file || v.file.file === file));
          return { id: clip || freshPageId(), render: renderId, file: file || it?.file.file || 'gone', start: start || 0, end: end ?? null, ...(gain === undefined ? {} : { gain }), ...(talks === undefined ? {} : { talks }) };
        }),
        ...(render.sounds?.length ? { sounds: render.sounds } : {}), ...(render.dip === false ? { dip: false } : {}),
      };
      const till = c => { const end = c.end ?? length(c); return end == null ? null : Number(end.toFixed(2)); }; // (a whole clip is stored with its length)
      const bare = p => JSON.stringify([p.title.trim() || 'My film', p.clips.map(c => [c.render, c.file, c.start, till(c), c.gain ?? 1, c.talks ?? null]), p.dip !== false,
        (p.sounds || []).map(s => [s.sound, p.clips.findIndex(c => c.id === s.clip), s.at, s.from, s.long, s.gain, s.fadeIn, s.fadeOut])]);
      const there = pages.findIndex(p => bare(p) === bare(made)); // (it may still be here, as it was made)
      if (there >= 0) { if (there !== current) switchFilm(there); } else if (!addFilm(made)) return;
      const gone = clips().filter(c => !found(c)).length;
      status(gone ? `${gone === 1 ? 'One of its videos was' : `${gone} of its videos were`} deleted. The rest is as you made it.` : 'As you made it. Export video makes a new one beside the first.');
    },
  };
}
