// The timeline of the Video editor: the clips in their order, and under them the voices, effects and music, all on one
// scale of time. It draws what the film is and reports what is done with the mouse and keys; the film itself is changed
// in video-editor.js.
import { KINDS, SHORTEST, dipPoints, fadePoints, levelAt } from './film-sound.js';

export const NAMES = { speech: 'Voices', effect: 'Effects', music: 'Music' };
export const clock = (t, exact = true) => { const n = Math.max(0, Math.round(t * 10) / 10), m = Math.floor(n / 60), s = n - m * 60; return `${m}:${exact ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0')}`; };
const NEAR = 8; // so many pixels from an edge, a sound jumps to it
const LANE = 48, TITLES = 30; // the height of a row of sounds, and of titles
const high = kind => (kind === 'title' ? TITLES : LANE);
// What lies in the lanes: the titles and the sounds.
const inLanes = plan => [...plan.titles.map(t => ({ ...t, kind: 'title', over: 0 })), ...plan.sounds];

// get(): { film, plan, selected, picked, busy, time }. on: what the user does. peaks(sound id): how loud it is, 100 times a
// second. called(clip), nameOf(sound id): what they are called. urlOf(clip): its video, or nothing when it was deleted.
export function filmTimeline({ $, get, on, peaks, called, urlOf, nameOf, pictureName }) {
  const wrap = $('veTimelineWrap'), wide = $('veWide'), strip = $('veTimeline'), lanes = $('veLanes'), ruler = $('veRuler'), head = $('vePlayhead'), marker = $('veDropMarker'), snapLine = $('veSnap'), zoom = $('veZoom');
  let scale = 60, drag = null, brought = null, dropIndex = null, dragX = 0, scrollFrame = 0, grabbed = null, moving = null, frame = 0;
  let held = -1e3; // when a drag ended: the click that follows isn't one
  let ghost = null; // while the beginning of a clip is dragged, that end stays under the mouse and what follows stays where it was
  const x = t => t * scale;
  const push = (at, whole) => (ghost && (at > ghost.at + 0.001 || whole && at >= ghost.at) ? x(ghost.by) : 0);
  const least = () => Math.max(20, wrap.clientWidth - 40) / Math.max(4, get().plan.total);
  const most = () => Math.max(240, least() * 4);
  // On a phone a whole film would be too small to read or touch: until you zoom yourself, you see a part of it.
  let untouched = true;
  const setScale = () => {
    const a = least(), b = most();
    if (untouched && wrap.clientWidth && wrap.clientWidth < 600) zoom.value = a >= 26 ? 0 : Math.log(26 / a) / Math.log(b / a);
    scale = a * (b / a) ** Number(zoom.value);
  };

  // ---------- drawing ----------
  function draw(focus) {
    const { film, plan, selected, busy } = get();
    if (!moving) setScale(); // (what you drag stays under the mouse)
    const there = new Map([...strip.children].map(el => [el.dataset.key, el]));
    focus ||= document.activeElement?.closest?.('.ve-clip')?.dataset.key;
    const drawn = film.clips.map((c, i) => {
      const el = there.get(c.id) || document.createElement('li'), url = urlOf(c), title = called(c), at = plan.clips[i];
      if (!there.has(c.id)) {
        el.className = 've-clip';
        el.dataset.key = c.id;
        el.innerHTML = '<canvas aria-hidden="true"></canvas><button type="button" data-action="select"><b></b><small></small></button><i class="ve-edge" data-edge="start" title="Drag to choose where it starts"></i><i class="ve-edge" data-edge="end" title="Drag to choose where it ends"></i>';
      }
      el.dataset.video = `${c.render}/${c.file}`;
      el.dataset.url = url || '';
      el.style.width = `${at.seconds ? x(at.seconds) : 80}px`;
      el.style.marginLeft = ghost?.id === c.id || at.mix ? `${(ghost?.id === c.id ? x(ghost.by) : 0) - x(at.mix)}px` : ''; // (they overlap while one goes over into the other)
      el.style.setProperty('--join', `${x(at.mix || at.black / 2)}px`);
      el.classList.toggle('mixes', at.mix > 0);
      el.classList.toggle('darkens', at.black > 0);
      el.classList.toggle('still', Boolean(c.still));
      el.draggable = !busy && film.clips.length > 1;
      el.classList.toggle('active', c.id === selected);
      el.classList.toggle('gone', !url);
      el.classList.toggle('silent', c.gain === 0);
      const b = el.querySelector('button');
      b.setAttribute('aria-pressed', String(c.id === selected));
      b.setAttribute('aria-label', `Clip ${i + 1}: ${title}, ${at.seconds.toFixed(1)} seconds. Enter picks it, left and right arrow keys move it, Delete takes it out.`);
      b.querySelector('b').textContent = title;
      b.querySelector('small').textContent = `${at.seconds.toFixed(1)} s${c.gain === 0 ? ' · silent' : ''}`;
      el.title = title;
      return el;
    });
    if (drawn.length !== strip.children.length || drawn.some((el, i) => el !== strip.children[i])) strip.replaceChildren(...drawn);
    drawLanes();
    wide.style.width = `${Math.max(x(plan.total) + 40, wrap.clientWidth)}px`;
    paintSoon();
    const at = focus && [...strip.children].find(el => el.dataset.key === focus)?.querySelector('button');
    if (at && at !== document.activeElement) at.focus({ preventScroll: true });
  }
  // Sounds that are heard at the same time go under each other in their lane.
  function drawLanes() {
    const { film, plan, picked } = get(), focus = document.activeElement?.closest?.('.ve-cue')?.dataset.id;
    for (const kind of ['title', ...KINDS]) {
      const lane = lanes.querySelector(`[data-kind="${kind}"]`), its = inLanes(plan).filter(s => s.kind === kind).sort((a, b) => a.at - b.at), rows = [], there = new Map([...lane.querySelectorAll('.ve-cue')].map(el => [el.dataset.id, el]));
      const drawn = its.map(s => {
        const el = there.get(s.id) || document.createElement('button'), width = Math.max(s.gone || s.seconds <= 0 ? 60 : 14, x(s.seconds)), left = Math.min(x(s.at), Math.max(0, x(plan.total) - 14)) + (s.clip ? push(s.at, true) : 0);
        let row = rows.findIndex(end => end <= left + 0.5);
        if (row < 0) row = rows.push(0) - 1;
        rows[row] = left + width;
        if (!there.has(s.id)) {
          el.type = 'button';
          el.className = 've-cue';
          el.dataset.id = s.id;
          el.innerHTML = '<canvas aria-hidden="true"></canvas><b></b><i class="ve-edge" data-edge="start"></i><i class="ve-edge" data-edge="end"></i>';
        }
        el.style.cssText = `left:${left}px;width:${width}px;top:${row * high(kind) + 4}px`;
        el.classList.toggle('active', s.id === picked);
        el.classList.toggle('gone', s.gone);
        el.classList.toggle('over', s.over > 0.05);
        el.classList.toggle('tiny', width < 40); // (no room for ends to drag: it is all to move it by)
        el.setAttribute('aria-pressed', String(s.id === picked));
        const name = s.picture ? `◩ ${pictureName(s)}` : kind === 'title' ? s.text.trim().split('\n')[0] || 'No words yet' : nameOf(s.sound);
        el.querySelector('b').textContent = name;
        el.title = s.over > 0.05 ? (s.seconds > 0 ? `${name}: the film ends ${s.over.toFixed(1)} seconds before this does` : `${name}: the film ends before this starts`) : name;
        el.setAttribute('aria-label', `${name}, ${s.gone ? (kind === 'title' ? 'not shown' : 'deleted') : `from ${s.at.toFixed(1)} to ${(s.at + s.seconds).toFixed(1)} seconds`}. Enter picks it, left and right arrow keys move it, Delete takes it out.`);
        return el;
      });
      for (const [id, el] of there) if (!its.some(s => s.id === id)) el.remove();
      const cues = [...lane.querySelectorAll('.ve-cue')]; // (in time, so Tab goes from left to right; not while one is held)
      if (moving) { for (const el of drawn) if (!there.has(el.dataset.id)) lane.append(el); } else if (drawn.some((el, i) => el !== cues[i])) lane.append(...drawn);
      const tall = `${rows.length ? rows.length * high(kind) + 4 : 34}px`; // (an empty one is low: the picture can use the room)
      lane.style.height = tall;
      $('veLaneNames').querySelector(`[data-kind="${kind}"]`).style.height = tall;
      lane.classList.toggle('bare', !its.length);
    }
    if (focus && document.activeElement?.closest?.('.ve-cue')?.dataset.id !== focus) lanes.querySelector(`[data-id="${focus}"]`)?.focus({ preventScroll: true });
    lanes.hidden = $('veLaneNames').hidden = !film.clips.length && !film.sounds?.length;
  }
  const paintSoon = () => { frame ||= requestAnimationFrame(() => { frame = 0; paint(); }); };
  // Only what is in sight is painted: a long film would make pictures too wide for the browser.
  function sheet(canvas, left, width, height) {
    const from = Math.max(0, wrap.scrollLeft - 100 - left), till = Math.min(width, wrap.scrollLeft + wrap.clientWidth + 100 - left), w = Math.ceil(till - from), dots = devicePixelRatio || 1;
    if (w <= 0) { canvas.hidden = true; return null; }
    canvas.hidden = false;
    canvas.width = w * dots; canvas.height = height * dots;
    canvas.style.cssText = `left:${from}px;width:${w}px;height:${height}px`;
    const pen = canvas.getContext('2d');
    pen.scale(dots, dots);
    return { pen, from, w };
  }
  function paint() {
    const { plan, film } = get(), colors = getComputedStyle(wrap), line = colors.getPropertyValue('--line-2'), muted = colors.getPropertyValue('--text-2');
    // the ruler
    const all = Math.max(x(plan.total) + 40, wrap.clientWidth), s = sheet(ruler, 0, all, 22);
    if (s) {
      const step = [0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(n => n * scale >= (n < 1 ? 100 : 56)) || 1200, parts = step === 0.5 || step === 15 ? 5 : step === 30 ? 6 : 4;
      s.pen.fillStyle = muted; s.pen.strokeStyle = line; s.pen.font = '12px system-ui'; s.pen.textBaseline = 'top';
      for (let i = Math.floor(s.from / scale / step * parts); i * step / parts * scale < s.from + s.w; i++) {
        const t = i * step / parts, at = Math.round(x(t) - s.from) + 0.5, whole = i % parts === 0;
        s.pen.beginPath(); s.pen.moveTo(at, whole ? 14 : 18); s.pen.lineTo(at, 22); s.pen.stroke();
        if (whole && t <= plan.total + step) s.pen.fillText(clock(t, step < 1), at + 3, 1);
      }
    }
    // the clips: their own pictures
    for (const [i, el] of [...strip.children].entries()) {
      const at = plan.clips[i];
      if (at) filmstrip(el, at, film.clips[i]);
    }
    // the sounds: how loud they are, with their fades and where the music makes room
    const room = dipPoints(plan.dips);
    for (const el of lanes.querySelectorAll('.ve-cue')) {
      const cue = plan.sounds.find(c => c.id === el.dataset.id), its = cue && peaks(cue.sound), left = parseFloat(el.style.left), width = parseFloat(el.style.width), g = cue && sheet(el.querySelector('canvas'), left, width, LANE - 8);
      if (!g) continue;
      const half = (LANE - 25) / 2, mid = LANE - 9 - half; // (under its name)
      g.pen.fillStyle = getComputedStyle(el).color;
      const fades = fadePoints(cue), level = t => cue.gain * levelAt(fades, t) * (cue.kind === 'music' ? levelAt(room, t) : 1);
      for (let px = 0; px < g.w; px += 2) {
        const t = (g.from + px) / scale, inside = cue.every ? t % cue.every : t, k = Math.floor((cue.from + inside) * 100), n = Math.max(1, Math.round(200 / scale));
        let loud = its ? 0 : 0.12;
        if (its) for (let j = k; j < k + n; j++) loud = Math.max(loud, its[j] || 0);
        const h = Math.max(0.5, Math.min(1, loud * Math.min(1.2, level(cue.at + t))) ** 0.7 * half);
        g.pen.globalAlpha = 0.75;
        g.pen.fillRect(px, mid - h, 1.3, h * 2);
      }
    }
    place();
  }
  // Pictures from the video itself, fetched one after another and kept.
  const frames = new Map(), queue = []; // (null: on its way, or it can't be read)
  let reader = null, reading = false;
  function frameOf(url, t, still = false) {
    const key = `${url} ${t.toFixed(1)}`;
    if (!frames.has(key)) { frames.set(key, null); queue.push({ key, url, t, still }); read(); }
    return frames.get(key);
  }
  async function read() {
    if (reading) return;
    reading = true;
    reader ||= Object.assign(document.createElement('video'), { muted: true, preload: 'auto', playsInline: true });
    while (queue.length) {
      const { key, url, t, still } = queue.pop(); // (what you look at now comes first)
      if (!get().film.clips.some(c => urlOf(c) === url)) { frames.delete(key); continue; } // (that film isn't open any more)
      if (still) { try { frames.set(key, await createImageBitmap(await (await fetch(url)).blob(), { resizeHeight: 112, resizeQuality: 'medium' })); paintSoon(); } catch { /* it stays dark */ } continue; }
      try {
        const there = new Promise((done, no) => { const timer = setTimeout(no, 4000), end = go => () => { clearTimeout(timer); reader.onseeked = reader.onloadeddata = reader.onerror = null; go(); }; reader.onerror = end(no); if (reader.dataset.url !== url) { reader.onloadeddata = () => { if (t < 0.05) end(done)(); else { reader.onseeked = end(done); reader.currentTime = Math.min(t, reader.duration - 0.05); } }; reader.dataset.url = url; reader.src = url; } else { reader.onseeked = end(done); reader.currentTime = Math.min(t + 0.001, reader.duration - 0.05); } });
        await there;
        frames.set(key, await createImageBitmap(reader, { resizeHeight: 112, resizeWidth: Math.max(1, Math.round(112 * reader.videoWidth / reader.videoHeight)), resizeQuality: 'medium' }));
        if (frames.size > 600) { const [oldest, pic] = frames.entries().next().value; frames.delete(oldest); pic?.close(); }
        paintSoon();
      } catch { reader.dataset.url = ''; }
    }
    reading = false;
  }
  function filmstrip(el, at, c) {
    const url = el.dataset.url, width = x(at.seconds), g = sheet(el.querySelector('canvas'), x(at.at) + push(at.at, true), width, 56);
    if (!g || !url) return;
    const first = frameOf(url, Math.round(c.start * 2) / 2, c.still), one = first ? 56 * first.width / first.height : 100;
    for (let i = Math.floor(g.from / one); i * one < g.from + g.w; i++) {
      const pic = c.still ? first : frameOf(url, Math.round((at.start + Math.min(at.seconds, (i + 0.5) * one / scale)) * 2) / 2) || first;
      if (pic) g.pen.drawImage(pic, i * one - g.from, 0, one, 56);
    }
  }
  // Where the film is now.
  function place(follow = false) {
    const { time, plan } = get(), at = x(Math.min(time, plan.total));
    head.style.transform = `translateX(${at}px)`;
    head.hidden = !plan.total;
    head.dataset.time = clock(Math.min(time, plan.total));
    head.classList.toggle('late', at > parseFloat(wide.style.width) - 54);
    if (follow && !moving && (at < wrap.scrollLeft || at > wrap.scrollLeft + wrap.clientWidth - 60)) wrap.scrollLeft = at - 40;
  }
  wrap.addEventListener('scroll', paintSoon);
  new MutationObserver(paintSoon).observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui-theme'] }); // (in its colors)
  let was = 0;
  new ResizeObserver(() => { if (wrap.clientWidth && wrap.clientWidth !== was) { was = wrap.clientWidth; draw(); } }).observe(wrap);

  // ---------- zoom ----------
  function zoomTo(value, around = get().time) {
    untouched = false;
    const at = x(around) - wrap.scrollLeft;
    zoom.value = Math.max(0, Math.min(1, value));
    draw();
    wrap.scrollLeft = x(around) - at;
  }
  zoom.addEventListener('input', () => { untouched = false; const v = Number(zoom.value), t = get().time, at = x(t) - wrap.scrollLeft; zoom.value = v; draw(); wrap.scrollLeft = x(t) - Math.max(20, Math.min(wrap.clientWidth - 20, at)); });
  $('veZoomIn').addEventListener('click', () => zoomTo(Number(zoom.value) + 0.2));
  $('veZoomOut').addEventListener('click', () => zoomTo(Number(zoom.value) - 0.2));
  $('veZoomAll').addEventListener('click', () => zoomTo(0));
  wrap.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomTo(Number(zoom.value) - Math.sign(e.deltaY) * 0.08, (e.clientX - wrap.getBoundingClientRect().left + wrap.scrollLeft) / scale);
  }, { passive: false });

  // ---------- the moment that is shown ----------
  const timeAt = e => (e.clientX - wide.getBoundingClientRect().left) / scale;
  function hold(e, el, { move, end }) { // (a drag with the mouse, a finger or a pen, wherever it goes)
    el.setPointerCapture(e.pointerId);
    let last = null, rolling = 0;
    const go = ev => { if (ev.pointerId !== e.pointerId) return; last = ev; move(ev); };
    const roll = () => { // (at the edge of what you see, the timeline goes along)
      rolling = requestAnimationFrame(roll);
      const r = wrap.getBoundingClientRect(), by = !last || Math.abs(last.clientX - e.clientX) < 4 ? 0 : last.clientX > r.right - 20 ? 8 : last.clientX < r.left + 20 ? -8 : 0, had = wrap.scrollLeft;
      if (by) wrap.scrollLeft += by;
      if (wrap.scrollLeft !== had) move(last);
    };
    rolling = requestAnimationFrame(roll);
    const done = ev => {
      if (ev.pointerId !== e.pointerId) return;
      cancelAnimationFrame(rolling);
      el.removeEventListener('pointermove', go); el.removeEventListener('pointerup', done); el.removeEventListener('pointercancel', done);
      moving = null; snapLine.hidden = true; held = performance.now();
      end?.(ev);
    };
    el.addEventListener('pointermove', go); el.addEventListener('pointerup', done); el.addEventListener('pointercancel', done);
  }
  for (const el of [ruler, lanes]) el.addEventListener('pointerdown', e => {
    if (e.button || e.target.closest('.ve-cue, .ve-lane-add') || get().busy) return;
    if (el === lanes) on.pick(null);
    on.seek(timeAt(e));
    moving = 'time';
    hold(e, el, { move: ev => on.seek(timeAt(ev)) });
  });

  // ---------- a sound: move it, or drag its ends ----------
  // Where it may jump to: the clips' edges, the moment on screen, and where the other sounds start and end.
  function snap(moments, own) {
    const { plan, time } = get(), marks = [0, plan.total, time, ...plan.clips.map(c => c.at), ...inLanes(plan).filter(s => s.id !== own && !s.gone).flatMap(s => [s.at, s.at + s.seconds])];
    let best = null;
    for (const [i, m] of moments.entries()) for (const mark of marks) { const off = Math.abs(mark - m) * scale; if (off <= NEAR && (!best || off < best.off)) best = { off, by: mark - m, mark, i }; }
    snapLine.hidden = !best;
    if (best) snapLine.style.transform = `translateX(${x(best.mark)}px)`;
    return best?.by ?? 0;
  }
  lanes.addEventListener('pointerdown', e => {
    const el = e.target.closest('.ve-cue');
    if (!el || e.button || get().busy) return;
    const { plan, film } = get(), id = el.dataset.id, was = inLanes(plan).find(s => s.id === id), its = film.sounds?.find(s => s.id === id), edge = e.target.dataset.edge, from = timeAt(e), step = `${edge || 'move'} ${id} ${Date.now()}`;
    on.pick(id);
    el.focus({ preventScroll: true });
    if (was.gone) return;
    let begun = false;
    moving = 'sound';
    hold(e, el, {
      move(ev) {
        let by = timeAt(ev) - from;
        if (!begun && Math.abs(by) * scale < 4) return;
        begun = true;
        el.classList.add('moving');
        if (!edge) {
          by += snap([was.at + by, was.at + was.seconds + by], id);
          on.move(id, Math.max(0, was.at + by), step);
        } else if (was.kind === 'title') {
          by += snap([edge === 'start' ? was.at + by : was.at + was.seconds + by], id);
          by = edge === 'start' ? Math.max(-was.at, Math.min(was.seconds - 0.3, by)) : Math.max(0.3 - was.seconds, by);
          on.trimTitle(id, edge === 'start' ? { at: was.at + by, seconds: was.seconds - by } : { seconds: was.seconds + by }, step);
        } else if (edge === 'start') {
          by += snap([was.at + by], id);
          by = Math.max(was.every ? -was.at : -Math.min(was.from, was.at), Math.min(was.seconds - SHORTEST, by)); // (what plays over and over still begins with its beginning)
          on.trim(id, { at: was.at + by, from: was.every ? was.from : was.from + by, long: its.long == null ? null : its.long - by }, step);
        } else {
          by += snap([was.at + was.seconds + by], id);
          on.trim(id, { long: Math.max(SHORTEST, was.seconds + by) }, step);
        }
      },
      end() { el.classList.remove('moving'); on.done(); },
    });
  });
  lanes.addEventListener('keydown', e => {
    const id = e.target.closest?.('.ve-cue')?.dataset.id, { plan, busy } = get(), s = inLanes(plan).find(c => c.id === id);
    if (!s || busy || moving) return;
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by) { e.preventDefault(); on.pick(id); on.move(id, Math.max(0, s.at + by * (e.shiftKey ? 1 : 0.1)), `keys ${id}`); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (!e.repeat) on.removeSound(id); }
  });
  lanes.addEventListener('click', e => { const id = e.target.closest('.ve-cue')?.dataset.id; if (!id || e.detail || get().busy) return; if (id === get().picked) on.settings(); else on.pick(id); }); // (Enter, not the mouse)

  // ---------- a clip: choose it, drag its ends, put it elsewhere ----------
  strip.addEventListener('pointerdown', e => {
    grabbed = e.target;
    const edge = e.target.dataset.edge, el = e.target.closest('[data-key]');
    if (!edge || e.button || get().busy) return;
    const { film, plan } = get(), id = el.dataset.key, c = film.clips.find(c => c.id === id), at = plan.clips.find(c => c.id === id), from = timeAt(e), end = c.end ?? c.start + at.seconds, step = `${edge} ${id} ${Date.now()}`;
    if (!el.dataset.url) return;
    e.preventDefault();
    on.select(id);
    moving = 'clip';
    hold(e, el, {
      move(ev) {
        if (edge === 'start') ghost = { id, at: at.at, by: 0 };
        const now = on.trimClip(id, edge, (edge === 'start' ? c.start : end) + timeAt(ev) - from, step);
        if (edge === 'start') { ghost.by = now - c.start; draw(); }
      },
      end() { ghost = null; on.done(); },
    });
  });
  strip.addEventListener('click', e => { const id = e.target.closest('[data-key]')?.dataset.key; if (!id || get().busy || performance.now() - held <= 250) return; if (!e.detail && id === get().selected) on.settings(); else on.select(id, e.detail ? timeAt(e) : null); });
  strip.addEventListener('keydown', e => {
    const id = e.target.closest?.('[data-key]')?.dataset.key, all = get().film.clips, from = all.findIndex(c => c.id === id);
    if (from < 0 || get().busy) return;
    if (moving) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (!e.repeat) on.removeClip(id); return; }
    const to = e.key === 'ArrowLeft' ? from - 1 : e.key === 'ArrowRight' ? from + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    if (to >= 0 && to < all.length && to !== from) on.moveClip(from, to);
  });
  function clearDrag() {
    cancelAnimationFrame(scrollFrame);
    drag = null; brought = null; dropIndex = null;
    marker.hidden = true;
    wrap.classList.remove('drag-active');
    strip.querySelector('.dragging')?.classList.remove('dragging');
  }
  function showDrop(at) {
    const others = [...strip.children].filter(el => el.dataset.key !== drag);
    const slot = others.findIndex(el => at < el.getBoundingClientRect().left + el.offsetWidth / 2);
    dropIndex = slot < 0 ? others.length : slot;
    const before = others[dropIndex], last = others.at(-1), left = wide.getBoundingClientRect().left;
    const edge = (before ? before.getBoundingClientRect().left : last ? last.getBoundingClientRect().right : left) - left;
    marker.style.left = `${edge}px`;
    marker.querySelector('span').textContent = `Drop as clip ${dropIndex + 1}`;
    marker.hidden = false;
    on.say(`Release to place this as clip ${dropIndex + 1} of ${others.length + 1}.`);
  }
  function scrollDrag() {
    if (!drag) return;
    const rect = wrap.getBoundingClientRect(), speed = dropIndex == null ? 0 : dragX < rect.left + 46 ? -9 : dragX > rect.right - 46 ? 9 : 0;
    if (speed) { wrap.scrollLeft += speed; showDrop(dragX); }
    scrollFrame = requestAnimationFrame(scrollDrag);
  }
  strip.addEventListener('dragstart', e => {
    const el = e.target.closest('[data-key]');
    if (get().busy || get().film.clips.length < 2 || grabbed?.dataset.edge || !el) { e.preventDefault(); return; }
    drag = el.dataset.key;
    on.grab();
    e.dataTransfer.setData('text/plain', drag);
    e.dataTransfer.effectAllowed = 'move';
    wrap.classList.add('drag-active');
    dragX = e.clientX;
    requestAnimationFrame(() => { if (drag === el.dataset.key) el.classList.add('dragging'); });
    on.say('Move the clip to a green line, then release to place it.');
    scrollFrame = requestAnimationFrame(scrollDrag);
  });
  const files = e => [...e.dataTransfer?.types || []].includes('Files');
  wrap.addEventListener('dragover', e => {
    if (files(e) && !get().busy) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; wrap.classList.add('drop-file'); return; }
    if (!drag || get().busy) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    dragX = e.clientX; showDrop(dragX);
  });
  wrap.addEventListener('dragleave', e => {
    if (e.relatedTarget && wrap.contains(e.relatedTarget)) return;
    wrap.classList.remove('drop-file');
    const rect = wrap.getBoundingClientRect();
    if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) return;
    dropIndex = null; marker.hidden = true;
    cancelAnimationFrame(scrollFrame);
  });
  wrap.addEventListener('dragenter', () => {
    if (drag) { cancelAnimationFrame(scrollFrame); scrollFrame = requestAnimationFrame(scrollDrag); }
  });
  wrap.addEventListener('drop', e => {
    wrap.classList.remove('drop-file');
    if (files(e) && !get().busy) { e.preventDefault(); e.stopPropagation(); return on.files([...e.dataTransfer.files], timeAt(e), e.target.closest?.('[data-kind]')?.dataset.kind || ''); }
    if (!drag || get().busy) return;
    e.preventDefault();
    showDrop(e.clientX);
    const from = get().film.clips.findIndex(c => c.id === drag), to = dropIndex, video = brought;
    clearDrag();
    if (video) return on.insert(video, to);
    if (from >= 0 && to != null && from !== to) on.moveClip(from, to);
    else on.say('Clip kept in the same position.');
  });
  strip.addEventListener('dragend', () => {
    if (drag) on.say('Order unchanged. Drag a clip to a green line to move it.');
    clearDrag();
  });

  return {
    draw, place, paint: paintSoon, clearDrag,
    // A video that is dragged here from the list beside it.
    bring(video, e) {
      brought = video; drag = 'new'; dragX = e.clientX;
      e.dataTransfer.setData('text/plain', video);
      e.dataTransfer.effectAllowed = 'copyMove';
      wrap.classList.add('drag-active');
      scrollFrame = requestAnimationFrame(scrollDrag);
    },
    get dragging() { return Boolean(drag || moving); },
    // A sound that was just put in, where you can see it; the keys work on it, unless you are doing something else.
    reveal(id) {
      const el = lanes.querySelector(`[data-id="${CSS.escape(id)}"]`), left = el && parseFloat(el.style.left), had = document.activeElement;
      if (!el) return;
      if (left < wrap.scrollLeft || left > wrap.scrollLeft + wrap.clientWidth - 60) wrap.scrollLeft = left - 60;
      if (!had || had === document.body || had.matches('#veAddSound, #veAddTitle, .ve-lane-add, [data-film]')) el.focus({ preventScroll: true });
    },
  };
}
