// Finish a picture: paint over what is wrong and have it drawn again, taken out or replaced; then make it larger.
// The server keeps the work (lib/finish.js) and makes each try; this page paints, shows and compares. The original picture
// is never changed: what you keep is a new picture beside it.
import { goodFor, painted, printsAt, putIn } from './finish-pixels.js';
import { takesPhotos } from './from-photo.js';
import { zoomBar } from './zoom-bar.js';

const ZOOM = [0.05, 16], BRUSH = [8, 300];
// What each button does, in words, and the spots people mend most: what the model is told for them, and how far it may go.
const KINDS = {
  fix: { name: 'Fix', go: 'Fix it', makes: 'Fixing', does: 'The same thing, drawn better. For a hand, a face or eyes that came out wrong.', ask: 'What is it? (helps a lot)', hint: 'a hand holding a cup' },
  remove: { name: 'Remove', go: 'Remove it', makes: 'Removing', does: 'Takes it out and fills the spot with what is around it. Paint over its shadow too.', ask: 'What is behind it? (only if the result is wrong)', hint: 'a plain white wall' },
  replace: { name: 'Replace', go: 'Replace it', makes: 'Replacing', does: 'Puts something else there. Paint as large as the new thing should be.', ask: 'What should be there?', hint: 'a small wooden bowl with apples' },
};
const SPOTS = [
  ['Hand', 'a natural human hand with five fingers, correct anatomy, detailed skin', 'more'],
  ['Face', 'a natural face, sharp and finely detailed, the same expression', 'little'],
  ['Eyes', 'clear natural eyes that look the same way, finely detailed', 'little'],
  ['Mouth', 'a natural mouth with even teeth', 'more'],
  ['Foot', 'a natural human foot with five toes, correct anatomy', 'more'],
  ['Hair', 'natural hair with fine separate strands', 'more'],
  ['Skin', 'natural skin with fine pores and soft light', 'little'],
  ['Clothes', 'cloth with natural folds and a fine weave', 'more'],
];
const CHANGES = [['little', 'A little', 'Keeps its shape'], ['more', 'More', 'May change its shape']]; // (only for a model that makes pictures from words; one that edits them sees for itself)
const size = s => `${s.width} × ${s.height}`;

// items(): the pictures in the Library, newest first ([{ entry, render, file }]). kept(answer): a finished picture was
// kept. show(renderId): opens a picture of the Library. goTo(id): this page's address. library(), flows(model): open those pages.
// back(id): opens this page on that work. brought(entry): a picture from this computer came in.
export function createFinish({ api, esc, toast, friendly, items, kept, brought, show, goTo, back, library, flows }) {
  const $ = id => document.getElementById(id), root = $('view-finish'), screen = $('fnScreen'), picture = $('fnPicture'), paint = $('fnPaint');
  let work = null, help = null, seq = 0, poll = null, trouble = '';
  let strokes = [], redo = [], stroke = null, cleared = null, editing = null, redoAt = 0; // what is painted and not asked for yet; editing: the repair it is the paint of; redoAt: after how many repairs the strokes in redo were painted
  let said = {}; // what was typed for Fix, Remove and Replace: each has its own words
  let kind = 'fix', change = 'more', erase = false, brush = 60, flow = '';
  let look = { zoom: 1, x: 0, y: 0 }, fitted = true, slide = false, space = false; // x, y: the dot of the picture in the middle
  let before = ''; // what is shown instead of the picture as it is: 'last', as it was before the last change; 'first', the original
  let drawn = { key: '' };
  const files = { draws: null, larger: null }; // model files on their way: { share, say }
  const here = () => root.classList.contains('active'), making = () => work?.job?.state === 'making';
  const last = () => (work && work.at ? work.steps[work.at - 1] : null), how = s => s.tries.find(t => t.id === s.chosen) || s.asked, spotOf = s => s.spots[how(s).spot];
  const reviewing = () => Boolean(last()?.chosen) && !strokes.length && !work.job;
  const mending = () => Boolean(editing) && last()?.id === editing;
  const fits = () => Boolean(work?.large && work.large.of === work.state), fresh = () => (fits() && !work.large.off ? work.large : null);

  // ---------- pictures ----------
  const loaded = new Map();
  function load(url) {
    if (!loaded.has(url)) {
      const img = new Image();
      img.src = url;
      loaded.set(url, img.decode().then(() => img, () => { loaded.delete(url); throw new Error('A picture could not be read.'); }));
      if (loaded.size > 60) loaded.delete(loaded.keys().next().value);
    }
    return loaded.get(url);
  }
  const sheet = (width, height) => Object.assign(document.createElement('canvas'), { width, height });
  async function pixels(file) {
    const img = await load(`/finish/${file}`), c = sheet(img.naturalWidth, img.naturalHeight), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    return x.getImageData(0, 0, c.width, c.height);
  }
  const maskFrom = m => { const data = new Uint8ClampedArray(m.width * m.height); for (let i = 0; i < data.length; i++) data[i] = m.data[i * 4]; return { width: m.width, height: m.height, data }; };
  const copyOf = c => { const to = sheet(c.width, c.height); to.getContext('2d').drawImage(c, 0, 0); return to; };
  // The picture with the repairs that count in it, and as it was before the last one (under).
  async function compose() {
    const p = work, key = `${p.id} ${p.state}`;
    if (drawn.key === key) return;
    const img = await load(p.url), c = sheet(p.source.width, p.source.height), x = c.getContext('2d'), steps = p.steps.slice(0, p.at).filter(s => s.chosen);
    let under = null;
    x.drawImage(img, 0, 0, c.width, c.height);
    for (const s of steps) {
      if (s === steps.at(-1)) under = copyOf(c);
      await put(x, spotOf(s), how(s));
    }
    if (work?.id === p.id && work.state === p.state) { drawn = { key, canvas: c, under, first: img, large: null }; draw(); thumbs().catch(() => {}); }
  }
  async function put(x, spot, one) {
    const { box } = spot, [piece, m] = await Promise.all([pixels(one.file), pixels(one.mask || spot.mask)]);
    x.putImageData(putIn(x.getImageData(box.x, box.y, box.width, box.height), piece, maskFrom(m), { x: 0, y: 0, width: box.width, height: box.height }, spot), box.x, box.y);
  }
  // Each try as it looks in the picture, close up: the same cut-out for all, so they can be compared.
  async function thumbs() {
    const s = last(), { under } = drawn, tries = [...$('fnTries').querySelectorAll('canvas')];
    if (!s?.chosen || !under || !tries.length) return;
    let left = 1e9, top = 1e9, right = 0, bottom = 0;
    for (const spot of s.spots) { const p = painted(maskFrom(await pixels(spot.mask))); if (p) { left = Math.min(left, spot.box.x + p.x); top = Math.min(top, spot.box.y + p.y); right = Math.max(right, spot.box.x + p.x + p.width); bottom = Math.max(bottom, spot.box.y + p.y + p.height); } }
    const wide = Math.min(under.width, under.height, Math.max(48, Math.max(right - left, bottom - top) * 1.35)), place = (a, b, all) => Math.max(0, Math.min(all - wide, (a + b - wide) / 2)), x0 = place(left, right, under.width), y0 = place(top, bottom, under.height);
    for (const c of tries) {
      const t = s.tries.find(one => one.id === c.dataset.of), key = `${wide} ${x0} ${y0}`;
      if (!t || c.dataset.key === key) continue;
      const whole = copyOf(under);
      await put(whole.getContext('2d'), s.spots[t.spot], t);
      const x = c.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(whole, x0, y0, wide, wide, 0, 0, c.width, c.height);
      c.dataset.key = key;
    }
  }
  async function showLarge() {
    const f = fresh();
    if (!f || drawn.large?.file === f.file) return;
    const img = await load(`/finish/${f.file}`);
    if (fresh()?.file === f.file) { drawn.large = { file: f.file, img }; draw(); }
  }

  // ---------- the screen ----------
  const room = () => ({ width: screen.clientWidth, height: screen.clientHeight });
  const spotOn = e => { const r = screen.getBoundingClientRect(); return [(e.clientX - r.left - r.width / 2) / look.zoom + look.x, (e.clientY - r.top - r.height / 2) / look.zoom + look.y]; };
  function fit() {
    const s = work.source;
    if (s.width) screen.style.setProperty('--shape', s.height / s.width);
    const r = room();
    if (!s.width || !r.width) return;
    fitted = true;
    look = { zoom: Math.min(r.width / s.width, r.height / s.height) * 0.97, x: s.width / 2, y: s.height / 2 };
    draw();
  }
  // at: the dot of the picture that stays where it is (the middle without one).
  function zoomTo(zoom, at = [look.x, look.y]) {
    zoom = Math.max(ZOOM[0], Math.min(ZOOM[1], zoom));
    const k = look.zoom / zoom;
    look = { zoom, x: at[0] + (look.x - at[0]) * k, y: at[1] + (look.y - at[1]) * k };
    fitted = false;
    within();
  }
  function within() {
    look.x = Math.max(0, Math.min(work.source.width, look.x));
    look.y = Math.max(0, Math.min(work.source.height, look.y));
    draw();
  }
  // The last spot at its real size (of the enlarged picture, when that is what is shown).
  function closer() {
    const b = last() ? spotOf(last()).box : { x: 0, y: 0, width: work.source.width, height: work.source.height }, f = fresh();
    look = { zoom: f ? f.width / work.source.width : 1, x: b.x + b.width / 2, y: b.y + b.height / 2 };
    fitted = false;
    draw();
  }
  function line(x, s, white) {
    x.globalCompositeOperation = s.erase && !white ? 'destination-out' : 'source-over';
    x.strokeStyle = white ? (s.erase ? '#000' : '#fff') : '#ff2d6f';
    x.lineWidth = s.size;
    x.beginPath();
    x.moveTo(s.points[0], s.points[1]);
    if (s.points.length < 4) x.lineTo(s.points[0] + 0.01, s.points[1]);
    for (let i = 2; i < s.points.length; i += 2) x.lineTo(s.points[i], s.points[i + 1]);
    x.stroke();
  }
  let queued = 0;
  function draw() { queued ||= requestAnimationFrame(() => { queued = 0; drawNow(); }); }
  function drawNow() {
    if (!here() || !work) return;
    const r = room(), dpr = Math.min(3, devicePixelRatio || 1), w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    for (const c of [picture, paint]) if (c.width !== w || c.height !== h) Object.assign(c, { width: w, height: h });
    const set = x => x.setTransform(look.zoom * dpr, 0, 0, look.zoom * dpr, w / 2 - look.x * look.zoom * dpr, h / 2 - look.y * look.zoom * dpr);
    const a = picture.getContext('2d'), b = paint.getContext('2d');
    for (const x of [a, b]) { x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, w, h); Object.assign(x, { lineCap: 'round', lineJoin: 'round' }); set(x); }
    a.imageSmoothingEnabled = look.zoom * dpr < 3;
    a.imageSmoothingQuality = 'high';
    if (drawn.canvas) {
      const big = fresh() && drawn.large?.file === fresh().file ? drawn.large.img : null, anew = mending() && strokes.length > 0;
      const shown = before === 'first' ? drawn.first : before ? (big ? drawn.canvas : drawn.under) : anew ? drawn.under : big; // (its paint is changed on the picture as it was)
      a.drawImage(shown || drawn.canvas, 0, 0, work.source.width, work.source.height);
    }
    b.save();
    b.beginPath(); b.rect(0, 0, work.source.width, work.source.height); b.clip();
    const s = work.job && work.steps.find(x => x.id === work.job.step), spot = s?.spots[s.asked.spot], shown = s && !strokes.length ? spot.strokes : strokes;
    for (const one of [...shown, ...(stroke ? [stroke] : [])]) line(b, one);
    b.globalCompositeOperation = 'source-in';
    if (s && preview.img) b.drawImage(preview.img, spot.box.x, spot.box.y, spot.box.width, spot.box.height); // (what the model has so far, inside the paint)
    b.restore();
    paint.classList.toggle('coming', Boolean(s && preview.img));
    paint.classList.toggle('waiting', Boolean(s && making() && !preview.img));
    paint.hidden = Boolean(before);
    $('fnHint').hidden = !drawn.canvas || Boolean(work.at || work.job || strokes.length || stroke || before || slide || work.steps.length);
    bar.show(look.zoom);
    $('fnSay').hidden = Boolean(drawn.canvas) && !trouble;
    $('fnSay').textContent = trouble || 'Opening the picture…';
  }
  const preview = { src: '', img: null };
  function showPreview(src) {
    if (!src) { preview.src = ''; preview.img = null; return; }
    if (src === preview.src) return;
    preview.src = src;
    const img = new Image();
    img.onload = () => { if (preview.src === src) { preview.img = img; draw(); } };
    img.src = src;
  }
  const bar = zoomBar($('fnZoom'), { min: ZOOM[0], max: ZOOM[1], onZoom: z => work && zoomTo(z), onFit: () => work && fit(), onSlide: on => { slide = on; cursor(); } });
  function cursor() { const pan = slide || space; bar.slide(pan); screen.classList.toggle('slide', pan); if (pan) $('fnRing').hidden = true; }
  new ResizeObserver(() => requestAnimationFrame(() => { if (work && here()) { if (fitted) fit(); else draw(); } })).observe(screen);

  // ---------- painting ----------
  const fingers = new Map();
  let pan = null, pinch = null;
  const canPaint = () => work && drawn.canvas && !making() && !asking && !before;
  function ring(e) {
    const r = screen.getBoundingClientRect(), el = $('fnRing');
    el.hidden = slide || space || !canPaint() || e.pointerType === 'touch';
    Object.assign(el.style, { width: `${brush}px`, height: `${brush}px`, left: `${e.clientX - r.left}px`, top: `${e.clientY - r.top}px` });
  }
  screen.addEventListener('pointerdown', e => {
    if (!work || e.button > 1 || e.target.closest('button')) return;
    e.preventDefault();
    screen.classList.add('by-hand'); // (no frame round it while you paint: that is for the keyboard)
    screen.focus({ preventScroll: true });
    screen.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) { stroke = null; pan = null; const [a, b] = [...fingers.values()]; pinch = { far: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: look.zoom, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; return draw(); }
    if (fingers.size > 2) return;
    if (slide || space || e.button === 1) { pan = [e.clientX, e.clientY]; screen.classList.add('sliding'); return; }
    if (before) return compareTo('');
    if (!canPaint()) return;
    if (erase && !strokes.length) { erase = false; panel(); }
    stroke = { size: brush / look.zoom, erase, points: spotOn(e).map(Math.round) };
    draw();
  });
  screen.addEventListener('pointermove', e => {
    ring(e);
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && fingers.size === 2) {
      const [a, b] = [...fingers.values()], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], at = spotOn({ clientX: mid[0], clientY: mid[1] });
      look.x -= (mid[0] - pinch.x) / look.zoom; look.y -= (mid[1] - pinch.y) / look.zoom;
      Object.assign(pinch, { x: mid[0], y: mid[1] });
      return zoomTo(pinch.zoom * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.far, at);
    }
    if (pan) { look.x -= (e.clientX - pan[0]) / look.zoom; look.y -= (e.clientY - pan[1]) / look.zoom; pan = [e.clientX, e.clientY]; fitted = false; return within(); }
    if (!stroke) return;
    for (const c of e.getCoalescedEvents?.() || [e]) {
      const [x, y] = spotOn(c).map(Math.round), n = stroke.points.length;
      if (Math.hypot(x - stroke.points[n - 2], y - stroke.points[n - 1]) >= Math.max(1, stroke.size / 30)) stroke.points.push(x, y);
    }
    draw();
  });
  for (const type of ['pointerup', 'pointercancel']) screen.addEventListener(type, e => {
    fingers.delete(e.pointerId);
    if (fingers.size < 2) pinch = null;
    if (!fingers.size) { pan = null; screen.classList.remove('sliding'); }
    if (stroke && !fingers.size) {
      const s = stroke, { width, height } = work.source, reach = s.size / 2;
      stroke = null;
      let on = false; // (a stroke beside the picture paints nothing)
      for (let i = 0; i < s.points.length && !on; i += 2) on = s.points[i] > -reach && s.points[i + 1] > -reach && s.points[i] < width + reach && s.points[i + 1] < height + reach;
      if (type === 'pointerup' && on) { if (!strokes.length) editing = null; strokes.push(s); redo = []; cleared = null; noteDraft(); panel(); }
      draw();
    }
  });
  screen.addEventListener('blur', () => screen.classList.remove('by-hand'));
  screen.addEventListener('pointerleave', () => { $('fnRing').hidden = true; });
  screen.addEventListener('wheel', e => {
    if (!work) return;
    e.preventDefault();
    zoomTo(look.zoom * Math.exp(-e.deltaY / (e.ctrlKey ? 150 : 400)), spotOn(e)); // towards the pointer
  }, { passive: false });

  // ---------- the work, and the server ----------
  const call = (id, what, body, method = 'POST') => api(`/api/finish/${id}${what ? `/${what}` : ''}`, { method, body });
  // What is painted and typed is saved a moment after each change. was: the stamp of the draft this window knows, so paint
  // from another window isn't written over. saving: '' when it is saved, 'now', 'failed' or 'elsewhere' (see status()).
  const HELD = 'pm.finishDraft', stamps = new Map();
  let noting = null, sending = Promise.resolve(), saving = '';
  function noteDraft() { clearTimeout(noting); if (saving !== 'elsewhere') saving = 'now'; noting = setTimeout(sendDraft, 700); status(); }
  const draft = () => { const words = { ...said, [kind]: $('fnWords').value }; return strokes.length || Object.values(words).some(w => w?.trim()) ? { kind, change, words: $('fnWords').value, said: words, strokes, step: mending() ? editing : null } : null; };
  // What couldn't be saved (the app was off, the disk full, the window closed) waits in the window itself.
  const held = () => { try { return JSON.parse(localStorage.getItem(HELD)); } catch { return null; } };
  const hold = (id, one) => { try { if (one) localStorage.setItem(HELD, JSON.stringify({ id, draft: one, was: stamps.get(id) || null })); else if (held()?.id === id) localStorage.removeItem(HELD); } catch { /* no room: it is still on the screen */ } };
  function sendDraft({ over = false, closing = false } = {}) {
    clearTimeout(noting);
    noting = null;
    const { id } = work, now = draft();
    if (closing) { hold(id, now); navigator.sendBeacon?.(`/api/finish/${id}/draft`, new Blob([JSON.stringify({ draft: now, was: stamps.get(id) })], { type: 'application/json' })); return sending; }
    return sending = sending.then(async () => {
      let how = '';
      try { const r = await call(id, 'draft', { draft: now, over, was: stamps.get(id) }); stamps.set(id, r.stamp); hold(id, null); } catch (err) { how = err.status === 409 ? 'elsewhere' : 'failed'; hold(id, now); }
      if (work?.id !== id) return;
      saving = how || (noting ? 'now' : '');
      if (how === 'failed') noting ||= setTimeout(sendDraft, 5000);
      status();
    });
  }
  function status() {
    const on = Boolean(work?.source.width), mine = $('fnMine');
    $('fnKept').textContent = !on ? '' : saving === 'failed' ? 'Your paint couldn’t be saved. Trying again…' : saving === 'elsewhere' ? 'Another window has paint on this picture, so yours isn’t saved.' : saving ? 'Saving…' : work.inLibrary ? 'In your Library' : work.at || fresh() ? 'Saved here, not in your Library yet' : 'Saved as you go';
    $('fnKept').classList.toggle('bad', saving === 'failed' || saving === 'elsewhere');
    mine.hidden = !on || saving !== 'elsewhere';
  }
  function restore(d) {
    strokes = d.strokes; redo = []; cleared = null; kind = d.kind; change = d.change; $('fnWords').value = d.words; said = { ...d.said };
    editing = d.step && last()?.id === d.step ? d.step : null;
  }
  // Another window was faster: this page takes over what is there and says so.
  async function edit(body) {
    const { id, revision } = work;
    cleared = null;
    try { take(await call(id, '', { revision, ...body }, 'PATCH')); } catch (err) { await changed(id, err); }
  }
  async function changed(id, err) {
    if (err.status === 409) await refresh(id).catch(() => {});
    if (work?.id === id) toast(friendly(err).replace(/(changed in another window\.)$/, '$1 Here it is as it is now.'), true);
  }
  async function refresh(id) { take(await call(id, '', undefined, 'GET')); }
  const triesIn = p => p.steps.reduce((n, s) => n + s.tries.length, 0);
  // (An answer about a picture that isn't open anymore changes nothing.)
  function take(p) {
    const was = work;
    if (was?.id !== p.id) return;
    work = p;
    if (was.job?.state === 'making' && !making()) {
      const came = p.large?.file !== was.large?.file || triesIn(p) > triesIn(was) || was.job.of > 1;
      before = '';
      if (!here()) { if (p.job || came) toast(p.job ? 'The change to your picture didn’t work.' : was.job.kind === 'enlarge' ? 'Your larger picture is ready.' : 'The spot in your picture is done.', Boolean(p.job), { label: 'Look', run: () => back(p.id) }); } else if (was.job.kind === 'enlarge' && fresh()) toast('The larger picture is ready.', false, { label: 'Look closely', run: closer });
    }
    showPreview(p.job?.preview);
    watch();
    compose().then(showLarge).catch(err => { trouble = err.message; draw(); });
    panel();
    draw();
  }
  // While something is being made: asked again and again, more slowly when there is no answer, until there is one.
  let misses = 0;
  function watch() {
    clearTimeout(poll);
    if (!making()) { misses = 0; return; }
    const { id } = work;
    poll = setTimeout(async () => {
      try { misses = misses && 1; await refresh(id); misses = 0; } catch (err) {
        if (work?.id !== id) return;
        if (err.status === 404) { toast('This picture isn’t here anymore.', true); return leave(); }
        misses++;
        panel();
        watch();
      }
    }, misses ? Math.min(5000, 1000 * misses) : 600);
  }
  async function readHelp() {
    const { id } = work, h = await call(id, 'helpers', undefined, 'GET').catch(() => null);
    if (work?.id !== id) return;
    help = h;
    panel();
    // (A download that is still on its way, begun before this page was opened, is shown again.)
    const waits = ['draws', 'larger'].filter(what => !files[what] && needed(what).length);
    if (!waits.length) return;
    const on = (await api('/api/comfy/downloads').catch(() => [])).filter(d => d.state === 'running').map(d => d.file);
    for (const what of waits) { const coming = needed(what).filter(f => on.includes(f.file || f.name)); if (coming.length) getFiles(what, coming); }
  }
  // Who may draw it (only a model that edits pictures can take things out), and who does: the one you picked, else what
  // drew the last repair, else the best.
  const flowsFor = k => (help?.list || []).filter(f => k !== 'remove' || f.edits);
  const flowFor = k => { const list = flowsFor(k), can = id => list.find(f => f.id === id && !f.cant); return (list.find(f => f.id === flow) || can(last() && how(last()).workflowId) || list[0])?.id || ''; };
  const edits = k => Boolean(help?.list.find(f => f.id === flowFor(k))?.edits);
  // A picture that isn't a plain PNG is read here and given to the server as one.
  async function readBase(p) {
    const img = await load(p.url), c = sheet(img.naturalWidth, img.naturalHeight);
    c.getContext('2d').drawImage(img, 0, 0);
    const blob = await new Promise(done => c.toBlob(done, 'image/png'));
    return answer(await fetch(`/api/finish/${p.id}/base`, { method: 'PUT', body: blob }));
  }
  const answer = async res => { const p = await res.json().catch(() => ({})); if (!res.ok) throw new Error(p.error || 'Prompt Maker didn’t answer.'); return p; };
  async function start(getting) {
    const n = ++seq;
    clearTimeout(poll);
    if (noting && work) sendDraft();
    $('fnWords').value = '';
    work = null; help = null; flow = ''; strokes = []; redo = []; cleared = null; editing = null; drawn = { key: '' }; trouble = ''; before = ''; erase = false; next = false; said = {}; asking = null; saving = ''; misses = 0; kind = 'fix'; change = 'more';
    showPreview(null);
    page();
    try {
      let p = await getting();
      if (n !== seq) return;
      work = p;
      if (!p.plain && !p.base) { page(); draw(); p = await readBase(p); }
      if (n !== seq) return;
      work = p;
      stamps.set(p.id, p.draft?.stamp || null);
      const mine = held(), late = mine?.id === p.id && (p.draft?.stamp || null) === mine.was ? mine.draft : null; // (not saved when this window was closed)
      if (late || p.draft) restore(late || p.draft);
      if (late) noteDraft(); else hold(p.id, null);
      goTo(p.id);
      page();
      fit();
      take(p);
      readHelp();
    } catch (err) {
      if (n !== seq) return;
      work = null;
      page();
      toast(friendly(err), true);
      goTo('');
      pick();
    }
  }
  // A picture from this computer: it goes in the Library, and is opened here. The open one stays when it can't be read.
  async function bring(file) {
    const n = seq;
    try {
      const img = await createImageBitmap(file).catch(() => { throw new Error('This file can’t be read as a picture. Pick a PNG, JPEG or WebP.'); }), size = { width: img.width, height: img.height };
      img.close();
      const r = await answer(await fetch(`/api/finish/picture?${new URLSearchParams({ name: file.name || '', ...size })}`, { method: 'POST', body: file }));
      brought(r.entry);
      if (n === seq) await start(async () => r.work); // (unless another one was opened meanwhile)
    } catch (err) { toast(friendly(err), true); }
  }

  // ---------- asking for something ----------
  function maskOf(list) {
    const { width, height } = work.source, c = sheet(width, height), x = c.getContext('2d');
    x.fillRect(0, 0, width, height);
    Object.assign(x, { lineCap: 'round', lineJoin: 'round' });
    for (const s of list) line(x, s, true);
    return c.toDataURL('image/png');
  }
  const nudge = (el, say) => { toast(say, true); el.classList.remove('fn-look'); void el.offsetWidth; el.classList.add('fn-look'); };
  let asking = null, next = false; // next: after a try, something else is being set up already
  // Does one thing at a time with the picture that is open. What comes back for another picture is left alone.
  async function busy(fn) {
    if (asking || making()) return false;
    const { id } = work, mine = asking = {};
    panel();
    try {
      await sending;
      return work?.id === id && await fn(id);
    } catch (err) { await changed(id, err); return false; } finally { if (asking === mine) asking = null; panel(); draw(); }
  }
  // uses: it takes what is painted now.
  const ask = (body, uses = false) => busy(async id => {
    cleared = null;
    if (uses) { clearTimeout(noting); noting = null; } else if (noting) await sendDraft();
    const p = await call(id, 'try', { revision: work.revision, workflowId: flowFor(body.kind || last()?.kind), draft: stamps.get(id), ...body });
    if (work?.id !== id) return false;
    if (uses) { strokes = []; redo = []; cleared = null; editing = null; $('fnWords').value = ''; said = {}; next = false; if (!p.draft) { stamps.set(id, null); saving = ''; } hold(id, null); }
    take(p);
    return true;
  });
  // Nothing that can draw it (and it wasn't picked on purpose). Asked afresh: its files may have come.
  const stuck = () => { const f = help?.list.find(x => x.id === flowFor(kind)); return Boolean(help) && (!f || (f.cant && f.id !== flow)); };
  async function go(count = 1) {
    if (!strokes.some(s => !s.erase)) return nudge(screen, 'Paint over the spot in the picture first.');
    if (kind === 'replace' && !$('fnWords').value.trim()) { nudge($('fnWords'), 'Say what should be there.'); return $('fnWords').focus(); }
    if (stuck()) { const { id } = work, asked = kind; await readHelp(); if (work?.id !== id || kind !== asked || !strokes.length) return; if (stuck() && $('fnWhy').textContent) return nudge($('fnWhy'), $('fnWhy').textContent); }
    const words = $('fnWords').value;
    return ask({ ...(mending() ? { step: editing, edited: true } : { kind }), change, words, strokes, mask: maskOf(strokes), count }, true);
  }
  function again(more = {}) {
    const s = last(), words = $('fnTriedWords').value;
    if (s.kind === 'replace' && !words.trim()) return nudge($('fnTriedWords'), 'Say what should be there.');
    return ask({ step: s.id, words, ...more });
  }
  // The same once more, over a spot that is a little larger.
  function wider() {
    const spot = spotOf(last()), by = Math.max(6, Math.round(Math.min(spot.box.width, spot.box.height) * 0.08));
    const list = spot.strokes.map(x => ({ ...x, size: Math.max(1, x.size + (x.erase ? -by : by)) }));
    return again({ strokes: list, mask: maskOf(list), wider: by });
  }
  // Its paint back on the picture, to add to it or rub some out.
  function repaint() {
    const s = last(), h = how(s);
    restore({ strokes: spotOf(s).strokes.map(x => ({ ...x })), kind: s.kind, change: h.change, words: $('fnTriedWords').value, step: s.id });
    noteDraft(); panel(); draw();
  }
  const enlarge = factor => busy(async id => {
    try { take(await call(id, 'enlarge', { revision: work.revision, factor })); } catch (err) {
      if (!err.missing) throw err;
      if (work?.id === id) help = { ...help, needs: { old: false, missing: err.missing } };
    }
  });
  const keep = () => busy(async id => {
    const r = await call(id, 'keep', { revision: work.revision });
    kept(r);
    take(r.work);
    toast('Saved to your Library, beside the original.', false, { label: 'Show it', run: () => show(r.render.id) });
  });
  // The model files that are still needed, for repairs (draws) or for enlarging: fetched with one click, like any other
  // model file. begun: those of them that are on their way already.
  const needed = what => (what === 'draws' ? help?.get?.files : help?.needs?.missing) || [];
  const gigabytes = list => `${(list.reduce((n, f) => n + f.size, 0) / 1e9).toFixed(1)} GB`;
  async function getFiles(what, begun = null) {
    const need = begun || needed(what), name = help?.get?.name, all = need.reduce((n, f) => n + f.size, 0);
    if (!need.length || files[what]) return;
    files[what] = { say: 'Starting…', share: 0 };
    panel();
    try {
      if (!begun) for (const f of need) await api('/api/comfy/downloads', { method: 'POST', body: { name: f.name, folder: f.folder, url: f.url } });
      for (;;) {
        await new Promise(r => setTimeout(r, 1000));
        const list = await api('/api/comfy/downloads').catch(() => null);
        if (!list) continue;
        const mine = need.map(f => list.find(d => d.file === (f.file || f.name)));
        if (!mine.some(Boolean)) throw new Error('The download stopped. Click again to go on from there.');
        const got = need.reduce((n, f, i) => n + (mine[i]?.state === 'done' ? f.size : Math.min(f.size, mine[i]?.received || 0)), 0);
        files[what] = { share: got / all, say: `${(got / 1e9).toFixed(1)} of ${gigabytes(need)}. You can go on with other things.` };
        panel();
        if (mine.some(d => d?.state === 'running')) continue; // (when one fails, the others still come)
        const bad = mine.find(d => d?.state === 'error');
        if (bad) throw new Error(`${bad.error} Click again to get what is missing.`);
        break;
      }
      files[what] = null;
      if (work) await readHelp();
      toast(needed(what).length ? 'Part of it is here now. Click again to get the rest.' : what === 'draws' ? `Ready. ${name} draws your repairs now.` : 'Ready. You can make pictures larger now.');
    } catch (err) { files[what] = null; if (work) await readHelp(); toast(friendly(err), true); panel(); }
  }

  // ---------- undo ----------
  const more = () => work.at < work.steps.length && Boolean(work.steps[work.at].chosen), wasLarge = () => fits() && Boolean(work.large.off);
  const canUndo = () => Boolean(work) && !making() && !asking && (strokes.length > 0 || Boolean(cleared) || Boolean(fresh()) || work.at > 0), canRedo = () => Boolean(work) && !making() && !asking && ((redo.length > 0 && redoAt === work.at) || (!strokes.length && (wasLarge() || more())));
  const repainted = () => { noteDraft(); panel(); draw(); };
  function undo() {
    if (!canUndo()) return;
    before = '';
    if (strokes.length) { if (redoAt !== work.at) redo = []; redoAt = work.at; redo.push(strokes.pop()); repainted(); } else if (cleared) { strokes = cleared.strokes; editing = cleared.editing; cleared = null; repainted(); } else edit(fresh() ? { large: false } : { at: work.at - 1 });
  }
  function redoOne() {
    if (!canRedo()) return;
    before = '';
    if (redo.length && redoAt === work.at) { strokes.push(redo.pop()); repainted(); } else edit(wasLarge() ? { large: true } : { at: work.at + 1 });
  }

  // ---------- the panel ----------
  const label = s => { const { words } = how(s); return `${KINDS[s.kind].name}${words ? `: ${SPOTS.find(([, w]) => w === words)?.[0].toLowerCase() || words}` : ''}`; };
  function html(el, text) { if (el.dataset.now === text) return false; el.innerHTML = text; el.dataset.now = text; return true; }
  function panel() {
    const on = Boolean(work) && Boolean(work.source.width), job = work?.job, s = last(), k = KINDS[kind], review = reviewing(), waits = Boolean(asking) || making(), anew = mending() && strokes.length > 0;
    for (const [id, off] of [['fnUndo', !canUndo()], ['fnRedo', !canRedo()], ['fnKeep', waits || !on || work.inLibrary || (!(s?.chosen) && !fresh())], ['fnClear', !strokes.length || waits], ['fnGo', waits], ['fnThree', waits], ['fnAgain', waits], ['fnAgainThree', waits], ['fnMore', waits], ['fnWider', waits], ['fnRepaint', waits]]) $(id).disabled = off;
    const compare = Boolean(s?.chosen || fresh()) && !making();
    $('fnBefore').disabled = !compare;
    $('fnBefore').setAttribute('aria-pressed', String(before === 'last'));
    $('fnKeep').textContent = on && work.inLibrary ? '✓ In your Library' : 'Save to Library';
    $('fnBefore').textContent = before === 'last' ? 'This is before' : before ? 'The original' : 'Before';
    // being made, or failed
    $('fnJob').hidden = !job;
    if (job) {
      const mine = work.steps.find(x => x.id === job.step);
      $('fnJobWhat').textContent = job.state === 'failed' ? 'That didn’t work' : job.kind === 'enlarge' ? 'Making it larger…' : `${KINDS[mine?.kind || 'fix'].makes}…`;
      $('fnJobSay').textContent = job.state === 'failed' ? job.error : misses > 1 ? 'Prompt Maker isn’t answering. Trying again…' : `${job.of > 1 ? `${job.nth} of ${job.of}: ` : ''}${job.title}`;
      $('fnJobBar').hidden = job.state === 'failed';
      if (job.share == null) $('fnJobBar').removeAttribute('value'); else $('fnJobBar').value = job.share;
      $('fnStop').textContent = job.state === 'failed' ? 'Close' : 'Stop';
      $('fnRetry').hidden = job.state !== 'failed' || job.kind === 'enlarge';
    }
    // what came of the last one
    $('fnTried').hidden = !review;
    if (review) {
      if (html($('fnTries'), s.tries.length > 1 ? s.tries.map((t, i) => `<button type="button" data-try="${t.id}" title="Try ${i + 1}"><canvas width="192" height="192" data-of="${t.id}"></canvas><span>${i + 1}</span></button>`).join('') : '')) thumbs().catch(() => {});
      for (const b of $('fnTries').children) b.setAttribute('aria-pressed', String(b.dataset.try === s.chosen));
      const words = $('fnTriedWords');
      if (words.dataset.of !== s.chosen) { words.value = how(s).words; words.dataset.of = s.chosen; }
      $('fnTriedLabel').textContent = s.kind === 'remove' ? 'What is behind it' : 'What should be there';
      $('fnMore').hidden = s.kind !== 'fix' || how(s).change === 'more' || edits('fix');
      $('fnWider').hidden = $('fnRepaint').hidden = !spotOf(s).strokes.length;
    }
    // what to do
    $('fnTool').classList.toggle('resting', making() || (review && !next));
    $('fnToolHead').textContent = anew ? 'Change the paint' : review ? 'Something else?' : 'What would you like to do?';
    $('fnKinds').hidden = anew;
    for (const b of $('fnKinds').children) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    $('fnDoes').textContent = anew ? 'Add to it, or erase some. Then try again.' : k.does;
    $('fnPaintOn').setAttribute('aria-pressed', String(!erase)); $('fnErase').setAttribute('aria-pressed', String(erase));
    $('fnErase').disabled = !strokes.length;
    $('fnSize').value = Math.round(1000 * Math.log(brush / BRUSH[0]) / Math.log(BRUSH[1] / BRUSH[0]));
    $('fnChips').hidden = kind !== 'fix'; $('fnChange').hidden = kind !== 'fix' || edits('fix');
    for (const b of $('fnChips').children) b.setAttribute('aria-pressed', String(SPOTS[b.dataset.spot][1] === $('fnWords').value));
    for (const b of $('fnChanges').children) b.setAttribute('aria-pressed', String(b.dataset.change === change));
    $('fnAsk').textContent = k.ask; $('fnWords').placeholder = k.hint; $('fnGo').textContent = anew ? 'Try again' : k.go;
    const undone = on ? work.steps.slice(work.at).filter(x => x.chosen).length : 0;
    $('fnUndone').hidden = !undone || anew;
    $('fnUndone').textContent = undone === 1 ? 'The repair you undid goes for good once this one has worked.' : `The ${undone} repairs you undid go for good once this one has worked.`;
    // who draws it
    const what = anew ? last().kind : kind, flows = flowsFor(what), best = help?.list.find(f => f.edits), none = help && !flows.some(f => !f.cant);
    const get = help?.get, here = get && (get.old || get.files.length), model = get?.name || best?.name.split(':')[0] || 'Qwen Image Edit';
    const why = !help || (best && !best.cant) ? '' : `${what === 'remove' ? 'Taking things out needs' : none ? 'Repairs need' : 'Repairs come out far better with'} ${here ? `${model}, a free model` : `a model that edits pictures, such as ${model}. It is free`}${get?.old ? '. Your ComfyUI is too old for it: update it in Settings, under ComfyUI.' : here ? ` (${gigabytes(get.files)}, once).` : `. ${best ? 'Its files aren’t in your ComfyUI yet: get them' : 'Add it'} on Models & workflows.`}`;
    $('fnWhy').hidden = !why;
    if ($('fnWhy').textContent !== why) $('fnWhy').textContent = why;
    $('fnFlows').hidden = !(why && !here) && !job?.missing;
    $('fnGetDraws').hidden = !why || !get?.files.length || get.old || Boolean(files.draws); $('fnGettingDraws').hidden = !files.draws;
    if (files.draws) { $('fnGetDrawsBar').value = files.draws.share; $('fnGetDrawsSay').textContent = files.draws.say; }
    $('fnWith').hidden = !(what === 'remove' ? flows.some(f => !f.cant) : flows.length); // (nothing to pick from yet)
    html($('fnFlow'), flows.map(f => `<option value="${esc(f.id)}">${esc(f.name)}${f.own ? ' (made this picture)' : ''}${f.cant ? ' (can’t run now)' : ''}</option>`).join(''));
    $('fnFlow').value = flowFor(what);
    // larger
    const sizes = help?.sizes || [], needs = help?.needs, f = work?.large;
    $('fnLarge').hidden = !help;
    $('fnLargeNow').hidden = !f;
    if (f) $('fnLargeNow').textContent = fresh() ? `It is ${size(f)} now: good for ${goodFor(f)}, and sharp in print up to ${printsAt(f)}.` : fits() ? `It is at its own size, ${size(work.source)}.` : 'You changed the picture after making it larger. Do it again as the last step, or it is saved at its own size.';
    $('fnLargeUse').hidden = !fits(); $('fnLargeUse').disabled = waits;
    $('fnLargeUse').textContent = fresh() ? 'Back to its own size' : 'Use the larger one again';
    $('fnLargeSay').textContent = !sizes.length ? 'This picture is large enough already.' : needs?.old ? 'Your ComfyUI is too old for this. Update it in Settings, under ComfyUI.' : needs?.missing.length ? `This needs ${needs.missing.length === 1 ? 'one free model file' : 'two free model files'} first (${gigabytes(needs.missing)}, once).${needs.away ? ` ComfyUI runs on another computer, so they go in its models folder there: ${needs.missing.map(f => `${f.name} in ${f.folder}`).join(' and ')}, from huggingface.co/Comfy-Org/SeedVR2.` : ''}` : needs ? 'Adds fine detail. Do this last, after your repairs.' : 'ComfyUI isn’t running, so this can’t be made larger now.';
    const can = needs && !needs.old && !needs.missing.length;
    html($('fnSizes'), can ? sizes.map(x => `<button type="button" class="btn small" data-factor="${x.factor}"><b>${x.factor}× larger</b><small>${size(x)}: ${goodFor(x)}, print up to ${printsAt(x)}</small></button>`).join('') : '');
    for (const b of $('fnSizes').children) b.disabled = waits;
    $('fnGet').hidden = !needs?.missing.length || needs.away || Boolean(files.larger); $('fnGetting').hidden = !files.larger;
    if (files.larger) { $('fnGetBar').value = files.larger.share; $('fnGetSay').textContent = files.larger.say; }
    // what was done
    const done = work?.steps.filter(x => x.chosen) || [];
    $('fnDone').hidden = !done.length;
    html($('fnSteps'), [`<button type="button" data-at="0" aria-pressed="${before === 'first'}" title="Shows the original. Your repairs stay">${before === 'first' ? 'This is the original' : 'Look at the original'}</button>`, ...done.map(x => { const n = work.steps.indexOf(x) + 1; return `<button type="button" data-at="${n}" aria-pressed="${n === work.at && before !== 'first'}"${n > work.at ? ' class="later"' : ''}>${n}. ${esc(label(x))}</button>`; })].join(''));
    for (const b of $('fnSteps').children) b.disabled = waits;
    status();
  }

  // ---------- which page: the work, or what to begin with ----------
  function page() {
    const on = Boolean(work);
    $('fnWork').hidden = !on; $('fnStart').hidden = on;
    for (const el of root.querySelectorAll('[data-fn-work]')) el.hidden = !on;
    panel();
  }
  let most = 24;
  async function pick() {
    const n = seq, [carry, all] = await Promise.all([api('/api/finish').catch(() => []), items()]);
    if (n !== seq || work) return;
    const tile = (at, url, name, more = '') => `<button type="button" class="fn-tile" ${at}><img src="${esc(url)}" alt="" loading="lazy" draggable="false"><span>${esc(name)}</span>${more}</button>`;
    const named = new Map(all.map(it => [it.render.id, it.entry.theme || 'From an image']));
    $('fnCarry').hidden = !carry.length;
    $('fnCarryList').innerHTML = carry.slice(0, 12).map(c => tile(`data-work="${c.id}"`, c.url, named.get(c.renderId) || 'A picture', `<small>${c.steps ? `${c.steps} ${c.steps === 1 ? 'repair' : 'repairs'}` : 'just begun'}</small>`)).join('');
    $('fnNewest').innerHTML = all.slice(0, most).map(it => tile(`data-render="${esc(it.render.id)}" data-file="${esc(it.file.file)}"`, `/renders/${encodeURIComponent(it.file.file)}`, it.entry.theme || 'From an image')).join('');
    $('fnNone').hidden = all.length > 0;
    $('fnMoreOnes').hidden = all.length <= most;
  }
  $('fnStart').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b?.dataset.work) open(b.dataset.work); else if (b?.dataset.render) begin(b.dataset.render, b.dataset.file);
    else if (b?.id === 'fnMoreOnes') { most += 48; pick(); } else if (b?.id === 'fnLibrary') library();
  });

  // ---------- buttons and keys ----------
  $('fnChips').innerHTML = SPOTS.map(([name], i) => `<button type="button" class="chip-btn" data-spot="${i}">${name}</button>`).join('');
  $('fnChanges').innerHTML = CHANGES.map(([id, name, say]) => `<button type="button" class="chip-btn" data-change="${id}" title="${say}">${name}</button>`).join('');
  $('fnKinds').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (editing && !strokes.length) { editing = null; redo = []; } said[kind] = $('fnWords').value; kind = b.dataset.kind; $('fnWords').value = said[kind] || ''; next = true; noteDraft(); panel(); });
  $('fnChips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const [, words, much] = SPOTS[b.dataset.spot], off = $('fnWords').value === words; $('fnWords').value = off ? '' : words; if (!off) change = much; noteDraft(); panel(); });
  $('fnChanges').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { change = b.dataset.change; noteDraft(); panel(); } });
  $('fnWords').addEventListener('input', () => { noteDraft(); panel(); });
  $('fnPaintOn').onclick = () => { erase = false; panel(); };
  $('fnErase').onclick = () => { erase = true; panel(); };
  $('fnClear').onclick = () => { cleared = { strokes, editing }; strokes = []; redo = []; editing = null; erase = false; repainted(); };
  $('fnMine').onclick = () => sendDraft({ over: true });
  const sized = () => { const r = $('fnRing'), box = room(); Object.assign(r.style, { width: `${brush}px`, height: `${brush}px`, left: `${box.width / 2}px`, top: `${box.height / 2}px` }); r.hidden = false; clearTimeout(sized.off); sized.off = setTimeout(() => { r.hidden = true; }, 900); };
  $('fnSize').oninput = () => { brush = BRUSH[0] * Math.exp(Math.log(BRUSH[1] / BRUSH[0]) * $('fnSize').value / 1000); sized(); };
  $('fnGo').onclick = () => go(); $('fnThree').onclick = () => go(3); $('fnAgainThree').onclick = () => again({ count: 3 }); $('fnRepaint').onclick = repaint;
  $('fnLargeUse').onclick = () => edit({ large: !fresh() });
  $('fnKeep').onclick = keep; $('fnUndo').onclick = undo; $('fnRedo').onclick = redoOne;
  $('fnAgain').onclick = () => again(); $('fnWider').onclick = wider; $('fnCloser').onclick = closer;
  $('fnMore').onclick = () => again({ change: 'more' });
  $('fnRetry').onclick = () => { const s = work.steps.find(x => x.id === work.job?.step); if (s) ask({ step: s.id, retry: true, count: work.job.of - work.job.nth + 1 }); }; // (only the tries that are still missing)
  $('fnStop').onclick = async () => {
    const { id } = work;
    try {
      const p = await call(id, 'stop');
      if (work?.id !== id) return;
      take(p);
      if (p.draft && !strokes.length && !$('fnWords').value.trim()) { stamps.set(id, p.draft.stamp); restore(p.draft); panel(); draw(); } // (its paint comes back: to do it differently)
    } catch (err) { toast(friendly(err), true); }
  };
  $('fnTries').addEventListener('click', e => { const b = e.target.closest('button'); if (b) edit({ choose: { step: last().id, try: b.dataset.try } }); });
  $('fnSteps').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const n = Number(b.dataset.at); if (!n) return compareTo(before === 'first' ? '' : 'first'); before = ''; if (n === work.at) { panel(); draw(); } else edit({ at: n }); });
  $('fnSizes').addEventListener('click', e => { const b = e.target.closest('button'); if (b) enlarge(Number(b.dataset.factor)); });
  $('fnGet').onclick = () => getFiles('larger'); $('fnGetDraws').onclick = () => getFiles('draws'); $('fnFlows').onclick = () => flows(help?.list.some(f => f.edits && !f.cant) ? null : 'qwen-image-edit');
  $('fnFlow').onchange = () => { flow = $('fnFlow').value; };
  // Before: a click switches, holding it shows it just as long.
  let pressed = 0;
  const compareTo = on => { before = on; panel(); draw(); };
  $('fnBefore').addEventListener('pointerdown', () => { pressed = before ? 0 : performance.now(); if (pressed) compareTo('last'); });
  $('fnBefore').addEventListener('click', e => { if (!e.detail || !pressed) compareTo(before ? '' : 'last'); else if (performance.now() - pressed > 350) compareTo(''); pressed = 0; });
  const typing = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range';
  document.addEventListener('keydown', e => {
    if (!here() || !work || typing(e) || document.querySelector('dialog[open], #lightbox:not([hidden])')) return;
    const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    if (mod && key === 'z') { e.preventDefault(); return e.shiftKey ? redoOne() : undo(); }
    if (mod && key === 'y') { e.preventDefault(); return redoOne(); }
    if (mod || e.altKey) return;
    if (key === '[' || key === ']') { e.preventDefault(); brush = Math.max(BRUSH[0], Math.min(BRUSH[1], brush * (key === ']' ? 1.15 : 1 / 1.15))); panel(); return sized(); }
    if (key === '\\' && !e.repeat && !$('fnBefore').disabled) return compareTo('last');
    if (e.target !== screen && e.target !== document.body) return;
    if (key === ' ') { e.preventDefault(); if (!space) { space = true; cursor(); } } else if (key === '0') fit(); else if (key === '1') zoomTo(1);
    else if (key === 'p' || key === 'e') { erase = key === 'e' && strokes.length > 0; panel(); }
  });
  document.addEventListener('keyup', e => { if (e.key === ' ' && space) { space = false; cursor(); } if (e.key === '\\' && before && here()) compareTo(''); });
  window.addEventListener('blur', () => { if (space) { space = false; cursor(); } });
  window.addEventListener('pagehide', () => { if (work && saving) sendDraft({ closing: true }); });
  // A picture from this computer: chosen, dropped anywhere on this page, or pasted.
  takesPhotos(root, { button: $('fnPick'), words: 'Drop the picture to open it here', onPhoto: bring, toast });

  const begin = (renderId, file) => start(() => api('/api/finish', { method: 'POST', body: { renderId, file } }));
  function open(id) {
    if (work && (!id || work.id === id)) { goTo(work.id); page(); fit(); return refresh(work.id).catch(() => leave()); } // (back on this page: the picture is still here)
    if (id) return start(() => api(`/api/finish/${id}`));
    leave();
  }
  function leave() {
    if (noting && work) sendDraft();
    seq++; clearTimeout(poll); work = null; asking = null; trouble = ''; goTo(''); page(); pick();
  }
  $('fnOther').onclick = leave;
  return { begin, open, close() { if (noting && work) sendDraft(); space = false; } };
}
