// A small cutting room: edits describe source clips; originals are never changed.
import { earlierVersions, freshPageId, pageKeeper } from './page-keeper.js';

const MOST_FILMS = 100, MOST_CLIPS = 60;
export function createVideoEditor({ api, items, esc, save, watch, library, toast }) {
  const $ = id => document.getElementById(id);
  const root = $('view-video-editor');
  const player = $('vePlayer');
  // A film is { id, title, clips: [{ id, render, file, start, end }] } and never changed as it is: every edit makes a
  // new one, so Undo and the server can keep the one before.
  const EMPTY = { title: '', clips: [] };
  let pages = null, current = 0, revision = '', dirty = false, saving = false, oldServer = false;
  const undo = [], redo = [];
  let merging = ''; // what is being typed or slid: that is one step for Undo
  let videos = new Map(), known = false; // render/file → { entry, render, file }, once the Library has been read
  const lengths = new Map(); // render/file → seconds
  let available = [], selected = null, busy = false, playing = false, result = null, drag = null;
  let loading = 0, asked = 0;
  let dropIndex = null, dragX = 0, scrollFrame = 0;
  let sliding = false; // a trim slider is being moved
  const strip = $('veTimeline');
  const wrap = $('veTimelineWrap');
  const marker = $('veDropMarker');
  const key = it => `${it.render.id}/${it.file.file}`;
  const source = it => `/renders/${encodeURIComponent(it.file.file)}`;
  const film = () => pages?.[current] || EMPTY;
  const clips = () => film().clips;
  const ref = c => `${c.render}/${c.file}`;
  const clipOf = it => ({ id: freshPageId(), render: it.render.id, file: it.file.file, start: 0, end: null });
  const found = c => videos.get(ref(c));
  const length = c => lengths.get(ref(c));
  const chosen = () => clips().find(c => c.id === selected);
  const seconds = c => Math.max(0, (c.end ?? length(c) ?? 0) - c.start);
  const time = n => `${Number(n || 0).toFixed(2)}s`;
  const title = it => it.entry.theme || it.file.name || 'Untitled video';
  const called = c => (found(c) ? title(found(c)) : known ? 'This video was deleted' : '…');
  const ready = () => clips().length > 0 && clips().every(c => found(c) && Number.isFinite(length(c)) && seconds(c) >= 0.0999);

  // ---------- opening and saving ----------
  const keeper = pageKeeper({
    kind: 'film', what: 'Video editor', toast: (...say) => toast(...say),
    get: () => (pages ? { pages, current } : null), read: () => api('/api/films'), busy: () => Boolean(drag || busy || sliding), api,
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
      $('veKept').textContent = 'Saved';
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
    root.inert = true;
    try {
      const book = await api('/api/films');
      if (pages && (book.revision === revision || dirty || saving || busy)) return;
      const kept = await keeper.opened(book);
      ({ pages, current, revision } = kept);
      $('veEarlier').hidden = !keeper.able;
      $('veKept').textContent = 'Saves automatically';
      showFilm();
      if (kept.recovered) keep();
    } catch (err) {
      if (pages) return; // (the next save says so)
      // The page can be newer than the running app: it cuts and saves videos all the same, and keeps no unfinished film.
      oldServer = err.status === 404;
      if (oldServer) { pages = [EMPTY]; showFilm(); }
      $('veKept').textContent = oldServer ? 'Unfinished films aren’t kept yet. Restart Prompt Maker in Settings → Updates to finish the update.' : `Couldn’t open your films. ${err.message}`;
    } finally { root.inert = false; }
  }

  // ---------- one film ----------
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
    $('veNew').disabled = busy || !pages || !clips().length;
    $('veDelete').disabled = busy || !pages || (pages.length < 2 && !clips().length && !film().title);
  }
  function showFilm() {
    stop();
    merging = '';
    result = null;
    $('veResult').hidden = true;
    $('veTitle').value = film().title;
    $('veStatus').textContent = 'The original clips stay in your Library. Your saved film appears there too.';
    resume();
    select((clips().find(c => c.id === selected) || clips()[0])?.id ?? null);
    timeline(); renderLibrary();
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
    $('veStatus').textContent = 'Changed since you saved the video. The saved one is in your Library.';
  }
  // step: what is being typed or slid; the same one again is the same step.
  function edit(change, step = '') {
    if (!pages) return;
    if (!step || step !== merging) undo.push(film());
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
    if (busy || drag || !from.length) return;
    stop();
    merging = '';
    to.push(film());
    pages[current] = { ...from.pop(), id: film().id };
    changedSince();
    keeper.noteSteps(film(), undo, redo);
    $('veTitle').value = film().title;
    if (!chosen()) select(clips()[0]?.id ?? null);
    timeline(); renderLibrary();
    if (chosen() && Number.isFinite(player.duration)) player.currentTime = chosen().start;
    keep();
  }
  $('veUndo').addEventListener('click', () => history(undo, redo));
  $('veRedo').addEventListener('click', () => history(redo, undo));
  document.addEventListener('keydown', e => {
    if (!root.classList.contains('active') || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]')) return;
    if (e.target.closest?.('#assistant') || (e.target.matches?.('input:not([type=range]), textarea') && e.target.id !== 'veTitle')) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    if (key === 'y' || e.shiftKey) history(redo, undo); else history(undo, redo);
  });
  // A film beside the ones there are; an empty one that is open is used for it.
  function addFilm(made) {
    if (clips().length || film().title) {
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
    const had = clips().length;
    keeper.leaving(film());
    pages = pages.length > 1 ? pages.filter((_, i) => i !== current) : [{ ...EMPTY }];
    switchFilm(Math.min(current, pages.length - 1));
    toast(had && keeper.able ? 'Film deleted. 🕘 Earlier versions can bring it back for up to 30 days.' : 'Film deleted.');
  });
  $('veTitle').addEventListener('input', () => edit({ title: $('veTitle').value }, 'title'));
  for (const id of ['veTitle', 'veStartRange', 'veEndRange']) $(id).addEventListener('change', () => { merging = ''; });
  for (const id of ['veStartRange', 'veEndRange']) $(id).addEventListener('pointerdown', () => { sliding = true; });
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
    say: made => `${made.title || 'No name yet'} · ${made.clips.length} clip${made.clips.length === 1 ? '' : 's'}`,
    back(made, deleted) {
      if (busy) throw new Error('Your film is being saved. Try again in a moment.');
      if (!deleted) { edit({ title: made.title, clips: made.clips }); $('veTitle').value = film().title; select(clips()[0]?.id ?? null); timeline(); return renderLibrary(); }
      if (pages.length >= MOST_FILMS) throw new Error('Delete a film first to make room for this one.');
      pages = [...pages, made];
      switchFilm(pages.length - 1);
    },
  });

  function stop() {
    playing = false;
    player.pause();
    $('vePlay').textContent = '▶ Preview film';
  }
  function summary() {
    $('veSummary').textContent = `${clips().length} clip${clips().length === 1 ? '' : 's'} · ${time(clips().reduce((n, c) => n + seconds(c), 0))}`;
    $('veSave').disabled = busy || !ready();
    $('vePlay').disabled = busy || !ready();
    for (const el of $('veTimeline').querySelectorAll('[data-length]')) {
      const c = clips().find(c => c.id === el.dataset.length);
      if (c) el.textContent = `${time(c.start)} – ${time(c.end ?? length(c))} · ${time(seconds(c))}`;
    }
  }
  function trimFields() {
    const c = chosen(), long = c && length(c);
    const enabled = !busy && Boolean(long && found(c));
    $('veTrim').disabled = !enabled;
    $('veClipTitle').textContent = c ? called(c) : 'Preview';
    $('veClipNumber').textContent = c ? `Clip ${clips().indexOf(c) + 1} of ${clips().length}` : '';
    $('vePreviewEmpty').hidden = Boolean(c);
    player.hidden = !c;
    if (!enabled) return;
    const end = c.end ?? long;
    for (const id of ['veStart', 'veStartRange', 'veEnd', 'veEndRange']) $(id).max = long.toFixed(3);
    $('veStart').value = $('veStartRange').value = c.start.toFixed(2);
    $('veEnd').value = $('veEndRange').value = end.toFixed(2);
    $('veTrimNote').textContent = `Keeping ${time(seconds(c))} of ${time(long)}. Pause the preview, then choose Start here or End here.`;
  }
  function select(k, autoplay = false) {
    if (!autoplay) stop();
    selected = k;
    const c = chosen();
    $('vePreviewError').hidden = true;
    for (const el of $('veTimeline').children) {
      el.classList.toggle('active', el.dataset.key === k);
      el.querySelector('[data-action="select"]')?.setAttribute('aria-pressed', String(el.dataset.key === k));
    }
    trimFields();
    if (!c || !found(c)) {
      if (player.hasAttribute('src')) { player.removeAttribute('src'); player.load(); }
      if (c && known) { $('vePreviewError').textContent = 'This video was deleted. Remove the clip, or put another in its place.'; $('vePreviewError').hidden = false; }
      return;
    }
    const url = new URL(source(found(c)), location.href).href;
    if (player.src !== url) player.src = source(found(c));
    else if (player.readyState >= 1) startPreview();
  }
  function startPreview() {
    const c = chosen();
    if (!c) return;
    if (Number.isFinite(player.duration)) lengths.set(ref(c), player.duration);
    player.currentTime = c.start;
    trimFields(); summary();
    if (playing) player.play().catch(() => { stop(); $('vePreviewError').textContent = 'Press play on the preview to continue.'; $('vePreviewError').hidden = false; });
  }
  player.addEventListener('loadedmetadata', startPreview);
  player.addEventListener('error', () => {
    if (!player.hasAttribute('src')) return;
    stop();
    $('vePreviewError').textContent = 'This video could not be previewed. Refresh your videos or choose another clip.';
    $('vePreviewError').hidden = false;
  });
  function advance() {
    const c = chosen();
    if (!c) return;
    if (playing) {
      const next = clips()[clips().indexOf(c) + 1];
      if (next) select(next.id, true); else stop();
    } else { player.pause(); if (player.currentTime > (c.end ?? length(c))) player.currentTime = c.end ?? length(c); }
  }
  function checkEnd() {
    const c = chosen();
    if (c && !player.paused && player.currentTime >= (c.end ?? length(c)) - 0.025) advance();
  }
  let previewFrame = 0;
  function checkFrame() {
    checkEnd();
    if (!player.paused) previewFrame = requestAnimationFrame(checkFrame);
  }
  player.addEventListener('timeupdate', checkEnd);
  player.addEventListener('pause', () => cancelAnimationFrame(previewFrame));
  player.addEventListener('ended', () => { if (playing) advance(); });
  player.addEventListener('play', () => {
    cancelAnimationFrame(previewFrame);
    previewFrame = requestAnimationFrame(checkFrame);
    const c = chosen();
    if (c && (player.currentTime < c.start || player.currentTime >= (c.end ?? length(c)) - 0.025)) player.currentTime = c.start;
  });

  function gotLength(k, long) {
    if (!Number.isFinite(long)) return;
    lengths.set(k, long);
    if (!clips().some(c => ref(c) === k)) return;
    summary();
    if (chosen() && ref(chosen()) === k) trimFields();
  }
  // (A clip can be from a video that isn't in the list: hidden, or left out by the search.)
  strip.addEventListener('loadedmetadata', e => {
    const c = clips().find(c => c.id === e.target.closest('[data-key]')?.dataset.key);
    if (c) gotLength(ref(c), e.target.duration);
  }, true);
  function renderLibrary() {
    const q = $('veSearch').value.toLowerCase().trim();
    const shown = available.filter(it => title(it).toLowerCase().includes(q));
    $('veLibraryNote').textContent = !available.length ? 'Your rendered videos will appear here. Make a video in Create first.' : !shown.length ? 'No videos match that search.' : `${available.length} video${available.length === 1 ? '' : 's'} to choose from`;
    $('veLibrary').replaceChildren();
    for (const it of shown) {
      const k = key(it), added = clips().some(c => ref(c) === k);
      const tile = document.createElement('div');
      tile.className = 've-source';
      tile.innerHTML = `<video muted playsinline preload="metadata" src="${esc(source(it))}#t=0.1"></video><span title="${esc(title(it))}">${esc(title(it))}</span><button type="button" class="btn small" data-add="${esc(k)}" ${added || busy ? 'disabled' : ''}>${added ? '✓ Added' : '＋ Add'}</button>`;
      tile.querySelector('video').addEventListener('loadedmetadata', e => {
        gotLength(k, e.target.duration);
      });
      $('veLibrary').append(tile);
    }
  }
  function timeline(focusKey, action) {
    $('veTimeline').innerHTML = clips().map((c, i) => `<li class="ve-clip${selected === c.id ? ' active' : ''}" draggable="${!busy && clips().length > 1}" data-key="${c.id}" data-video="${esc(ref(c))}">
      <button type="button" class="ve-drag-handle" data-action="drag" title="Drag to reorder, or use the Left and Right arrow keys" aria-label="Rearrange clip ${i + 1}: drag or use Left and Right arrow keys"><svg viewBox="0 0 16 20" aria-hidden="true"><circle cx="5" cy="4" r="1.4"/><circle cx="11" cy="4" r="1.4"/><circle cx="5" cy="10" r="1.4"/><circle cx="11" cy="10" r="1.4"/><circle cx="5" cy="16" r="1.4"/><circle cx="11" cy="16" r="1.4"/></svg><span>Drag to move</span><b>Clip ${i + 1}</b></button>
      <button type="button" data-action="select" aria-pressed="${selected === c.id}" aria-label="Edit clip ${i + 1}: ${esc(called(c))}"><video muted playsinline preload="metadata"${found(c) ? ` src="${esc(source(found(c)))}#t=${c.start || 0.1}"` : ''}></video><b>${esc(called(c))}</b><small data-length="${c.id}">${time(c.start)} – ${time(c.end ?? length(c))} · ${time(seconds(c))}</small></button>
      <div class="ve-clip-actions"><button class="btn small" type="button" data-action="earlier" aria-label="Move clip ${i + 1} earlier" ${!i || busy ? 'disabled' : ''}>←</button><button class="btn small" type="button" data-action="later" aria-label="Move clip ${i + 1} later" ${i === clips().length - 1 || busy ? 'disabled' : ''}>→</button><button class="btn small" type="button" data-action="remove" aria-label="Remove clip ${i + 1}" ${busy ? 'disabled' : ''}>Remove</button></div></li>`).join('');
    $('veEmpty').hidden = Boolean(clips().length);
    summary(); trimFields(); filmBar();
    if (focusKey) {
      const el = [...$('veTimeline').children].find(el => el.dataset.key === focusKey);
      (el?.querySelector(`[data-action="${action || 'select'}"]:not(:disabled)`) || el?.querySelector('[data-action="select"]'))?.focus();
    }
  }
  function add(it) {
    if (busy || !pages || clips().some(c => ref(c) === key(it))) return;
    if (clips().length >= MOST_CLIPS) { $('veStatus').textContent = 'Use up to 60 clips in one film.'; return; }
    const made = clipOf(it);
    edit({ clips: [...clips(), made] });
    select(made.id); timeline(); renderLibrary();
  }
  $('veLibrary').addEventListener('click', e => {
    const b = e.target.closest('[data-add]');
    const it = b && available.find(it => key(it) === b.dataset.add);
    if (it) add(it);
  });
  function move(from, to, action) {
    stop();
    const next = clips().slice(), [c] = next.splice(from, 1);
    next.splice(to, 0, c);
    edit({ clips: next });
    timeline(c.id, action);
    $('veOrderStatus').textContent = `Moved clip ${from + 1} to position ${to + 1} of ${next.length}. Trims stay with each clip.`;
  }
  $('veTimeline').addEventListener('click', e => {
    if (busy) return;
    const b = e.target.closest('[data-action]'), el = b?.closest('[data-key]');
    if (!el) return;
    const i = clips().findIndex(c => c.id === el.dataset.key);
    if (b.dataset.action === 'select') select(el.dataset.key);
    else if (b.dataset.action === 'earlier' && i > 0) move(i, i - 1, 'earlier');
    else if (b.dataset.action === 'later' && i < clips().length - 1) move(i, i + 1, 'later');
    else if (b.dataset.action === 'remove') {
      stop();
      edit({ clips: clips().filter(c => c.id !== el.dataset.key) });
      const beside = clips()[Math.min(i, clips().length - 1)]?.id ?? null;
      if (selected === el.dataset.key) select(beside);
      timeline(beside); renderLibrary();
    }
  });
  strip.addEventListener('keydown', e => {
    if (busy || !e.target.closest('[data-action="drag"]')) return;
    const from = clips().findIndex(c => c.id === e.target.closest('[data-key]')?.dataset.key);
    const to = e.key === 'ArrowLeft' ? from - 1 : e.key === 'ArrowRight' ? from + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? clips().length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    if (to >= 0 && to < clips().length && to !== from) move(from, to, 'drag');
  });
  function clearDrag() {
    cancelAnimationFrame(scrollFrame);
    drag = null; dropIndex = null;
    marker.hidden = true;
    wrap.classList.remove('drag-active');
    strip.querySelector('.dragging')?.classList.remove('dragging');
  }
  function showDrop(x) {
    const others = [...strip.children].filter(el => el.dataset.key !== drag);
    const slot = others.findIndex(el => x < el.getBoundingClientRect().left + el.offsetWidth / 2);
    dropIndex = slot < 0 ? others.length : slot;
    const before = others[dropIndex], last = others.at(-1);
    const edge = before ? before.getBoundingClientRect().left - 10 : last ? last.getBoundingClientRect().right + 10 : strip.getBoundingClientRect().left + 14;
    const bounds = wrap.getBoundingClientRect();
    const markerX = Math.max(9, Math.min(bounds.width - 10, edge - bounds.left));
    marker.style.left = `${markerX}px`;
    marker.querySelector('span').style.left = `${Math.max(65, Math.min(bounds.width - 65, markerX)) - markerX}px`;
    marker.querySelector('span').textContent = `Drop as clip ${dropIndex + 1}`;
    marker.hidden = false;
    const message = `Release to place this as clip ${dropIndex + 1} of ${clips().length}.`;
    if ($('veOrderStatus').textContent !== message) $('veOrderStatus').textContent = message;
  }
  function scrollDrag() {
    if (!drag) return;
    const rect = strip.getBoundingClientRect();
    const speed = dragX < rect.left + 46 ? -9 : dragX > rect.right - 46 ? 9 : 0;
    if (speed) { strip.scrollLeft += speed; showDrop(dragX); }
    scrollFrame = requestAnimationFrame(scrollDrag);
  }
  strip.addEventListener('dragstart', e => {
    if (busy || clips().length < 2 || e.target.closest('.ve-clip-actions')) { e.preventDefault(); return; }
    const el = e.target.closest('[data-key]');
    drag = el?.dataset.key;
    if (!drag) return;
    stop();
    e.dataTransfer.setData('text/plain', drag);
    e.dataTransfer.effectAllowed = 'move';
    wrap.classList.add('drag-active');
    dragX = e.clientX;
    requestAnimationFrame(() => { if (drag === el.dataset.key) el.classList.add('dragging'); });
    $('veOrderStatus').textContent = 'Move the clip to a green line, then release to place it.';
    scrollFrame = requestAnimationFrame(scrollDrag);
  });
  wrap.addEventListener('dragover', e => {
    if (!drag || busy) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    dragX = e.clientX; showDrop(dragX);
  });
  wrap.addEventListener('dragleave', e => {
    if (e.relatedTarget && wrap.contains(e.relatedTarget)) return;
    const rect = wrap.getBoundingClientRect();
    if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) return;
    dropIndex = null; marker.hidden = true;
    cancelAnimationFrame(scrollFrame);
  });
  wrap.addEventListener('dragenter', () => {
    if (drag) { cancelAnimationFrame(scrollFrame); scrollFrame = requestAnimationFrame(scrollDrag); }
  });
  wrap.addEventListener('drop', e => {
    if (!drag || busy) return;
    e.preventDefault();
    showDrop(e.clientX);
    const from = clips().findIndex(c => c.id === drag), to = dropIndex;
    clearDrag();
    if (from >= 0 && to != null && from !== to) move(from, to, 'drag');
    else $('veOrderStatus').textContent = 'Clip kept in the same position.';
  });
  strip.addEventListener('dragend', () => {
    if (drag) $('veOrderStatus').textContent = 'Order unchanged. Drag a clip to a green line to move it.';
    clearDrag();
  });
  function trim(which, value, sliding = false) {
    const c = chosen(), long = c && length(c);
    if (busy || !long || !Number.isFinite(value)) return;
    stop();
    const at = which === 'start' ? Math.max(0, Math.min(value, (c.end ?? long) - 0.1)) : Math.min(long, Math.max(value, c.start + 0.1));
    if (at !== (which === 'start' ? c.start : c.end ?? long)) editClip(c.id, { [which]: at }, sliding ? `${which} ${c.id}` : '');
    player.currentTime = at;
    trimFields(); summary();
  }
  for (const [id, which] of [['veStart', 'start'], ['veEnd', 'end'], ['veStartRange', 'start'], ['veEndRange', 'end']]) {
    $(id).addEventListener(id.endsWith('Range') ? 'input' : 'change', e => trim(which, e.target.value === '' ? NaN : Number(e.target.value), id.endsWith('Range')));
  }
  $('veSetStart').addEventListener('click', () => trim('start', player.currentTime));
  $('veSetEnd').addEventListener('click', () => trim('end', player.currentTime));
  $('veResetTrim').addEventListener('click', () => { const c = chosen(); if (!c || busy) return; stop(); if (c.start || c.end !== null) editClip(c.id, { start: 0, end: null }); player.currentTime = 0; trimFields(); summary(); });
  $('vePlay').addEventListener('click', () => {
    if (playing) return stop();
    if (!ready()) return;
    playing = true; $('vePlay').textContent = '■ Stop preview'; select(clips()[0].id, true);
  });
  $('veSearch').addEventListener('input', renderLibrary);
  async function load() {
    const request = ++loading;
    openFilms();
    try {
      const history = await api('/api/history');
      if (request !== loading) return known;
      const all = items(history).filter(it => it.file.kind === 'video'), had = known ? clips().map(c => Boolean(found(c))).join() : null;
      videos = new Map(all.map(it => [key(it), it]));
      known = true;
      available = all.filter(it => !it.render.hidden);
      renderLibrary();
      if (!busy && !drag && had !== clips().map(c => Boolean(found(c))).join()) { if (!playing) select(selected); timeline(); }
      return true;
    } catch (err) { $('veLibraryNote').textContent = `Couldn't load your videos: ${err.message}`; return false; }
  }
  $('veRefresh').addEventListener('click', () => load());
  $('veSave').addEventListener('click', async () => {
    if (busy || !ready()) return;
    stop(); busy = true;
    for (const el of root.querySelectorAll('button, input, select')) el.disabled = true;
    $('veResult').hidden = true;
    $('veSave').textContent = 'Saving video…';
    $('veStatus').textContent = 'Putting your film together… You can keep working in another tab.';
    try {
      result = await save(clips().map(c => ({ id: c.render, file: c.file, start: c.start, end: c.end ?? length(c) })), film().title.trim() || 'My film');
      $('veStatus').textContent = `Saved “${result.entry.theme}” · ${time(result.seconds)}. The original clips are kept, and this film stays here to change.`;
      $('veDownload').href = `/renders/${encodeURIComponent(result.render.files[0].file)}`;
      $('veDownload').download = result.render.files[0].name;
      $('veResult').hidden = false;
    } catch (err) { $('veStatus').textContent = `Couldn't save the video: ${err.message}. Your edits are still here.`; }
    finally {
      busy = false;
      for (const el of root.querySelectorAll('button, input, select')) el.disabled = false;
      $('veSave').textContent = 'Save video'; timeline(); renderLibrary();
    }
  });
  $('veViewResult').addEventListener('click', () => { if (result) watch(result); });
  $('veOpenLibrary').addEventListener('click', library);
  select(null); timeline();
  return {
    enableSaveTo(open, download) {
      $('veDownload').onclick = e => { if (result && download) { e.preventDefault(); download([result.render.files[0]]); } };
      $('veSaveTo').hidden = false;
      $('veSaveTo').onclick = () => { if (result) open([result.render.files[0]]); };
    },
    load,
    pause() { stop(); clearDrag(); },
    // The videos picked in the Library, as a film of their own beside the unfinished ones.
    async open(initial) {
      if (busy) return toast('Your film is being saved. Try again in a moment.', true);
      await openFilms();
      if (!pages) return toast('Couldn’t open your films. Try again.', true);
      const picked = new Map(initial.filter(it => it.file.kind === 'video').map(it => [key(it), it]));
      for (const [k, it] of picked) videos.set(k, it);
      const some = [...picked.values()].slice(0, MOST_CLIPS);
      if (!addFilm({ title: '', clips: some.map(clipOf) })) return;
      if (picked.size > some.length) $('veStatus').textContent = `A film holds up to 60 clips, so the first 60 of your ${picked.size} are in it.`;
    },
    // A film that was made, to change it: its clips again, in their order and with their trims.
    async openMade(entry, render) {
      if (busy) return toast('Your film is being saved. Try again in a moment.', true);
      const turn = ++asked, [, read] = await Promise.all([openFilms(), load()]);
      if (!pages) return toast('Couldn’t open your films. Try again.', true);
      if (busy) return toast('Your film is being saved. Try again in a moment.', true);
      if (turn !== asked) return; // (another one was asked for since)
      if (!read) return toast('Couldn’t read your videos. Try again.', true);
      const made = {
        title: String(entry.theme || '').slice(0, 120),
        clips: render.joined.slice(0, MOST_CLIPS).map(({ renderId, file, start, end }) => {
          const it = [...videos.values()].find(v => v.render.id === renderId && (!file || v.file.file === file));
          return { id: freshPageId(), render: renderId, file: file || it?.file.file || 'gone', start: start || 0, end: end ?? null };
        }),
      };
      const till = c => { const end = c.end ?? length(c); return end == null ? null : Number(end.toFixed(2)); }; // (a whole clip is stored with its length)
      const bare = p => JSON.stringify([p.title.trim() || 'My film', p.clips.map(c => [c.render, c.file, c.start, till(c)])]);
      const there = pages.findIndex(p => bare(p) === bare(made)); // (it may still be here, as it was made)
      if (there >= 0) { if (there !== current) switchFilm(there); } else if (!addFilm(made)) return;
      const gone = clips().filter(c => !found(c)).length;
      $('veStatus').textContent = gone ? `${gone === 1 ? 'One of its videos was' : `${gone} of its videos were`} deleted. The rest is as you made it.` : 'As you made it. Save video keeps the new one beside the first.';
    },
  };
}
