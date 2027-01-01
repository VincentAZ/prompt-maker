// What lies over the picture in the Video editor: the titles, which you drag to their place, and the subtitles. They are
// drawn as large as in the saved video (film-words.js) and shown smaller, and drawnFor() gives those same pictures to the
// server, so the saved video looks like the preview. Also: which part of a clip that fills the film stays in sight.
import { CAPTION_STYLES, captionPlace, drawTitle, drawWords, shows, titleAt } from './film-words.js';
import { artNow, artwork } from './film-logo.js';

const ALIGN = 0.012; // this close to the middle, a title jumps to it
const canvas = () => document.createElement('canvas');
const within = (n, least, most) => Math.min(most, Math.max(least, n));

// Everything the saved video needs of them, as the server takes it (null: a title whose moment was cut out of the film).
// captions: what captionsOf made, or nothing.
export async function drawnFor(titles, captions, [w, h], look = 'plain', place = 'bottom') {
  await fonts();
  const png = async c => { const blob = await new Promise(done => c.toBlob(done, 'image/png')), read = new FileReader(); return new Promise((done, no) => { read.onload = () => done(read.result.split(',')[1]); read.onerror = no; read.readAsDataURL(blob); }); };
  const out = { titles: {} };
  for (const t of titles) if (shows(t)) {
    out.titles[t.id] = null;
    if (t.gone) continue;
    const d = drawTitle(canvas(), t, { w, h }, t.picture && await artwork(t.picture.file));
    if (!d) throw new Error('A logo or picture on your film can’t be read any more. Take it off, or put another in its place.');
    out.titles[t.id] = { left: d.x, top: d.y, png: await png(d.canvas) };
  }
  if (captions?.length) {
    // (One strip across the film for each thing that is said, all as high as the highest: ffmpeg shows them one after another.)
    // (Measured first and then drawn one by one: a long film says hundreds of things.)
    const texts = [...new Set(captions.map(c => c.text))], pen = canvas(), put = t => drawWords(pen, t, CAPTION_STYLES[look], { w, h }), high = Math.max(...texts.map(t => put(t).h)), pngs = [];
    for (const t of texts) {
      const d = put(t), strip = Object.assign(canvas(), { width: w, height: high });
      strip.getContext('2d').drawImage(d.canvas, Math.round((w - d.w) / 2), place === 'top' ? 0 : place === 'middle' ? Math.round((high - d.h) / 2) : high - d.h);
      pngs.push(await png(strip));
    }
    out.captions = { top: captionPlace({ w, h: high }, { w, h, place }).y, pngs, all: captions.map(c => ({ i: texts.indexOf(c.text), at: c.at, till: c.till })) };
  }
  return out;
}
let loaded = null;
const fonts = () => (loaded ||= Promise.all([480, 650, 780].map(n => document.fonts.load(`${n} 40px Bricolage`))).catch(() => {}));

// frame: the box of the film. layer: what lies over it. get(): { titles, captions, style, size: [w, h], picked, busy, playing,
// framing: { view, wide } of the clip you can move in its frame, or nothing }. on.pick(id), on.move(id, { x, y }, step),
// on.remove(id), on.view(view, step), on.done(), on.play().
export function filmStage({ frame, layer, get, on }) {
  const words = new Map(), said = layer.querySelector('.ve-said'), guide = { x: layer.querySelector('.ve-guide-x'), y: layer.querySelector('.ve-guide-y') };
  let now = 0, saidKey = '', held = -1e3;
  // A title on the picture: drawn again only when its words or its looks change.
  function word(t, size) {
    let el = words.get(t.id);
    if (!el) {
      el = Object.assign(document.createElement('button'), { type: 'button', className: 've-word' });
      el.dataset.id = t.id;
      el.append(canvas());
      words.set(t.id, el);
      layer.append(el);
    }
    const art = t.picture && artNow(t.picture.file), key = JSON.stringify([t.text, t.style, t.size, size, t.picture?.file, t.solid, Boolean(art)]);
    if (t.picture && art === undefined) artwork(t.picture.file).then(() => draw());
    if (el.dataset.key !== key) { el.dataset.key = key; const d = drawTitle(el.firstChild, t, { w: size[0], h: size[1] }, art, 'Your words'); el.box = d ? [d.w / size[0], d.h / size[1]] : [0, 0]; el.style.width = `${el.box[0] * 100}%`; }
    el.style.left = `${(t.x - el.box[0] / 2) * 100}%`; el.style.top = `${(t.y - el.box[1] / 2) * 100}%`;
    return el;
  }
  function draw(at = now) {
    now = at;
    const { titles, captions, style, place, size, picked, playing, busy } = get();
    for (const [id, el] of words) if (!titles.some(t => t.id === id)) { el.remove(); words.delete(id); }
    for (const [i, t] of titles.entries()) {
      const mine = t.id === picked && !playing && !t.gone && at >= t.at - 0.02 && at <= t.at + t.seconds + 0.02, shown = mine ? 1 : shows(t) ? titleAt(t, at) : 0; // (the one you work on is there in full)
      if (!shown && !words.has(t.id)) continue;
      const el = word(t, size);
      el.hidden = !shown;
      el.style.zIndex = i + 1; // (as in the saved video: a later one lies over an earlier one)
      el.disabled = busy;
      el.style.opacity = shown;
      el.classList.toggle('picked', mine);
      el.classList.toggle('empty', !shows(t));
      el.setAttribute('aria-label', `${t.picture ? 'Logo or picture' : `Title: ${t.text.trim() || 'no words yet'}`}. Arrow keys move it on the picture.`);
    }
    const c = captions.find(c => at >= c.at && at < c.till), key = c ? JSON.stringify([c.text, style, size, place]) : '';
    said.hidden = !c;
    if (c && key !== saidKey) {
      const d = captionPlace(drawWords(said, c.text, CAPTION_STYLES[style], { w: size[0], h: size[1] }), { w: size[0], h: size[1], place });
      said.style.cssText = `left:${d.x / size[0] * 100}%;top:${d.y / size[1] * 100}%;width:${d.w / size[0] * 100}%`;
      saidKey = key;
    }
  }
  fonts().then(() => { for (const el of words.values()) el.dataset.key = ''; saidKey = ''; draw(); });

  // ---------- by hand ----------
  function follow(e, el, move) {
    const box = frame.getBoundingClientRect();
    let begun = false;
    el.setPointerCapture(e.pointerId);
    const go = ev => {
      if (ev.pointerId !== e.pointerId || (!begun && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4)) return;
      begun = true;
      move((ev.clientX - e.clientX) / box.width, (ev.clientY - e.clientY) / box.height);
    };
    const done = ev => {
      if (ev.pointerId !== e.pointerId) return;
      el.removeEventListener('pointermove', go); el.removeEventListener('pointerup', done); el.removeEventListener('pointercancel', done);
      guide.x.hidden = guide.y.hidden = true;
      if (begun) { held = performance.now(); on.done(); }
    };
    el.addEventListener('pointermove', go); el.addEventListener('pointerup', done); el.addEventListener('pointercancel', done);
  }
  layer.addEventListener('pointerdown', e => {
    const { titles, busy, framing } = get(), el = e.target.closest('.ve-word'), step = `place ${Date.now()}`;
    if (e.button || busy) return;
    if (el) {
      const t = titles.find(t => t.id === el.dataset.id);
      on.pick(t.id);
      el.focus({ preventScroll: true });
      // (It stays where it can be seen whole, and the middle holds it a little.)
      const keep = (n, half) => (half >= 0.5 ? 0.5 : within(n, half, 1 - half));
      follow(e, el, (dx, dy) => {
        let x = keep(t.x + dx, el.box[0] / 2), y = keep(t.y + dy, el.box[1] / 2);
        if (Math.abs(x - 0.5) < ALIGN) x = 0.5;
        if (Math.abs(y - 0.5) < ALIGN) y = 0.5;
        guide.x.hidden = x !== 0.5; guide.y.hidden = y !== 0.5;
        on.move(t.id, { x, y }, step);
      });
      return;
    }
    if (!framing) return;
    const [vx, vy] = framing.view, { wide } = framing; // (wide: how much wider than the film the clip is when it fills it; below 1: higher)
    layer.classList.add('moving');
    follow(e, layer, (dx, dy) => on.view([wide > 1.001 ? within(vx - dx / (wide - 1), 0, 1) : vx, wide < 0.999 ? within(vy - dy / (1 / wide - 1), 0, 1) : vy], step));
    layer.addEventListener('lostpointercapture', () => layer.classList.remove('moving'), { once: true });
  });
  layer.addEventListener('click', e => {
    e.stopPropagation();
    if (performance.now() - held < 250) return;
    const id = e.target.closest('.ve-word')?.dataset.id;
    if (id) { if (!e.detail) on.pick(id); } else on.play();
  });
  layer.addEventListener('keydown', e => {
    const id = e.target.closest('.ve-word')?.dataset.id, t = id && get().titles.find(t => t.id === id), by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!t || get().busy) return;
    if (by) { e.preventDefault(); e.stopPropagation(); const n = e.shiftKey ? 0.05 : 0.01; on.pick(id); on.move(id, { x: within(t.x + by[0] * n, 0, 1), y: within(t.y + by[1] * n, 0, 1) }, `keys place ${id}`); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) on.remove(id); }
  });
  return { draw };
}
