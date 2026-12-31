// The two panels beside the paper that are more than a row of buttons: Colour and Layers. Neither knows what a
// sketch is: they show what they are told and say what was asked for.
import { INKS, asHex, clamp, darkness, fromHsv, toHsv } from './sketch-marks.js';

const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

// onPick(colour, 'live' while dragging | 'done' | 'cancel' (Escape: what was there before))
export function colourPanel(host, { onPick }) {
  host.innerHTML = `
    <div class="sk-pad" role="slider" tabindex="0" aria-label="Strength and light of the colour" aria-valuemin="0" aria-valuemax="100"><i></i></div>
    <input class="sk-hue" type="range" min="0" max="359" step="1" aria-label="Hue">
    <div class="sk-row sk-code"><i class="sk-now" aria-hidden="true"></i><input type="text" aria-label="Colour code" title="A colour code, like #245aca" maxlength="9" spellcheck="false" autocomplete="off"></div>
    <div class="sk-inks" role="group" aria-label="Colours">${Object.entries(INKS).map(([name, ink]) => `<button type="button" data-ink="${ink}" title="${name}" aria-label="${name}" style="--swatch: ${ink}"></button>`).join('')}</div>
    <div class="sk-inks sk-used" role="group" aria-label="Colours you used lately" hidden></div>`;
  const pad = host.querySelector('.sk-pad'), hue = host.querySelector('.sk-hue'), code = host.querySelector('.sk-code input'), used = host.querySelector('.sk-used');
  let hsv = [0, 0, 0], now = '', drag = null;
  function draw() {
    pad.style.setProperty('--hue', hsv[0]);
    pad.firstElementChild.style.left = `${hsv[1] * 100}%`;
    pad.firstElementChild.style.top = `${100 - hsv[2] * 100}%`;
    pad.firstElementChild.style.borderColor = hsv[2] > .6 && hsv[1] < .5 ? '#222' : '#fff';
    pad.setAttribute('aria-valuenow', Math.round(hsv[2] * 100));
    pad.setAttribute('aria-valuetext', `Strength ${Math.round(hsv[1] * 100)}%, light ${Math.round(hsv[2] * 100)}%`);
    if (document.activeElement !== hue) hue.value = Math.round(hsv[0]) % 360;
    if (document.activeElement !== code) code.value = now;
    host.querySelector('.sk-now').style.background = now;
    for (const b of host.querySelectorAll('[data-ink]')) b.setAttribute('aria-pressed', String(b.dataset.ink === now));
  }
  // (A grey has no hue and black no strength: the ones you had stay, so the pad doesn't jump.)
  function show(colour) {
    colour = colour.toLowerCase();
    if (colour === now) return draw();
    now = colour;
    if (fromHsv(hsv) !== colour) { const [h, s, v] = toHsv(colour); hsv = [s && v ? h : hsv[0], v ? s : hsv[1], v]; }
    draw();
  }
  function lately(colours) {
    used.hidden = !colours.length;
    if (used.dataset.has === colours.join()) return;
    used.dataset.has = colours.join();
    used.replaceChildren(...colours.map(c => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.ink = c;
      b.title = c;
      b.setAttribute('aria-label', `Colour ${c}, ${darkness(c) > .5 ? 'dark' : 'light'}`);
      b.setAttribute('aria-pressed', String(c === now));
      b.style.setProperty('--swatch', c);
      return b;
    }));
  }
  const pick = (next, phase) => { hsv = next; now = fromHsv(hsv); draw(); onPick(now, phase); };
  const at = e => { const r = pad.getBoundingClientRect(); return [hsv[0], clamp((e.clientX - r.left) / r.width, 0, 1), 1 - clamp((e.clientY - r.top) / r.height, 0, 1)]; };
  pad.onpointerdown = e => {
    if (e.button !== 0 || drag) return;
    pad.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, was: hsv };
    pick(at(e), 'live');
  };
  pad.onpointermove = e => { if (drag?.id === e.pointerId) pick(at(e), 'live'); };
  pad.onpointerup = e => { if (drag?.id !== e.pointerId) return; drag = null; pick(at(e), 'done'); };
  const back = () => { if (!drag) return; const { was } = drag; drag = null; pick(was, 'cancel'); };
  pad.onlostpointercapture = pad.onpointercancel = back;
  pad.onkeydown = e => {
    if (e.key === 'Escape' && drag) { e.stopPropagation(); return back(); }
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (!move) return;
    e.preventDefault();
    e.stopPropagation();
    const by = e.shiftKey ? .1 : .02;
    pick([hsv[0], clamp(hsv[1] + move[0] * by, 0, 1), clamp(hsv[2] + move[1] * by, 0, 1)], 'done');
  };
  hue.oninput = () => pick([Number(hue.value), hsv[1], hsv[2]], 'live');
  hue.onchange = () => pick([Number(hue.value), hsv[1], hsv[2]], 'done');
  code.onchange = () => { const colour = asHex(code.value); if (colour) { show(colour); onPick(colour, 'done'); } code.value = now; };
  code.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); code.onchange(); code.select(); } };
  host.addEventListener('click', e => { const b = e.target.closest('[data-ink]'); if (b) { show(b.dataset.ink); onPick(b.dataset.ink, 'done'); } });
  return { show, lately };
}

const EYE = 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6', SHUT = 'M3 3l18 18M10.6 5.2A9 9 0 0 1 12 5c6 0 10 7 10 7a18 18 0 0 1-3.2 3.9M6.5 7A18 18 0 0 0 2 12s4 7 10 7a9 9 0 0 0 4.2-1M9.9 9.9a3 3 0 0 0 4.2 4.2';
const LOCK = 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3', OPEN = 'M6 11h12v9H6zM8.5 11V7a3.5 3.5 0 0 1 6.8-1.2';
const GRIP = 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01';

// The layers, the top one first, as they lie. does: { pick(id), change(id, changes), move(id, place), rename(id), thumb(id, canvas) }
// place: counted from the bottom.
export function layersPanel(host, does) {
  const list = document.createElement('ul');
  list.className = 'sk-layers';
  host.prepend(list);
  let said = '', layers = [], drag = null;
  const rows = () => [...list.children];
  function show(next, picked) {
    layers = next;
    const now = JSON.stringify([next.map(l => [l.id, l.name, !!l.hidden, !!l.locked]), picked]);
    if (now === said || drag) return;
    said = now;
    const at = document.activeElement?.closest('.sk-layer') && [document.activeElement.closest('.sk-layer').dataset.layer, document.activeElement.className];
    const canvases = new Map(rows().map(r => [r.dataset.layer, r.querySelector('canvas')]));
    list.replaceChildren(...next.toReversed().map(l => {
      const row = document.createElement('li');
      row.className = 'sk-layer';
      row.dataset.layer = l.id;
      row.classList.toggle('picked', l.id === picked);
      row.classList.toggle('off', Boolean(l.hidden));
      row.innerHTML = `<button type="button" class="sk-grip" title="Drag to reorder">${icon(GRIP)}</button><button type="button" class="sk-name" aria-pressed="${l.id === picked}"><span></span></button>
        <button type="button" class="sk-eye" aria-pressed="${!l.hidden}">${icon(l.hidden ? SHUT : EYE)}</button><button type="button" class="sk-lock" aria-pressed="${Boolean(l.locked)}">${icon(l.locked ? LOCK : OPEN)}</button>`;
      const [grip, name, eye, lock] = row.children;
      grip.setAttribute('aria-label', `Move ${l.name} up or down: drag, or use the arrow keys`);
      name.lastElementChild.textContent = l.name;
      name.title = `Draw on ${l.name} (double-click to rename)`;
      eye.setAttribute('aria-label', `Show ${l.name}`);
      eye.title = l.hidden ? 'Show' : 'Hide';
      lock.setAttribute('aria-label', `Lock ${l.name}`);
      lock.title = l.locked ? 'Unlock' : 'Lock';
      const canvas = canvases.get(l.id) || document.createElement('canvas');
      name.prepend(canvas);
      if (!canvases.has(l.id)) does.thumb(l.id, canvas);
      return row;
    }));
    if (at) list.querySelector(`[data-layer="${at[0]}"] .${at[1]}`)?.focus({ preventScroll: true });
    list.querySelector('.picked')?.scrollIntoView({ block: 'nearest' });
  }
  const thumbs = ids => { for (const row of rows()) if (!ids || ids.has(row.dataset.layer)) does.thumb(row.dataset.layer, row.querySelector('canvas')); };
  list.onclick = e => {
    const button = e.target.closest('button'), id = button?.closest('.sk-layer').dataset.layer, l = layers.find(o => o.id === id);
    if (!l) return;
    if (button.className === 'sk-name') does.pick(id);
    if (button.className === 'sk-eye') does.change(id, { hidden: !l.hidden });
    if (button.className === 'sk-lock') does.change(id, { locked: !l.locked });
  };
  list.ondblclick = e => { const row = e.target.closest('.sk-name')?.closest('.sk-layer'); if (row) does.rename(row.dataset.layer); };
  // Reordering: the row follows the pointer and the others make room. It lands when you let go.
  function landing(e) {
    const { row, y, tops, high } = drag, by = e.clientY - y, from = rows().indexOf(row), middle = tops[from] + by + high / 2;
    let to = 0;
    while (to < tops.length - 1 && middle > tops[to] + high) to++;
    return { by, from, to };
  }
  const settle = () => { for (const r of rows()) { r.style.transform = ''; r.classList.remove('dragged'); } };
  list.onpointerdown = e => {
    const grip = e.target.closest('.sk-grip');
    if (!grip || e.button !== 0 || drag || layers.length < 2) return;
    grip.setPointerCapture(e.pointerId);
    const row = grip.closest('.sk-layer');
    drag = { id: e.pointerId, row, y: e.clientY, tops: rows().map(r => r.getBoundingClientRect().top), high: row.getBoundingClientRect().height };
    row.classList.add('dragged');
  };
  list.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const { by, from, to } = landing(e);
    rows().forEach((r, i) => { r.style.transform = i === from ? `translateY(${by}px)` : i > from && i <= to ? `translateY(${-drag.high - 4}px)` : i < from && i >= to ? `translateY(${drag.high + 4}px)` : ''; });
  };
  list.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    const { from, to } = landing(e), id = drag.row.dataset.layer;
    drag = null;
    settle();
    if (from !== to) does.move(id, layers.length - 1 - to);
  };
  const drop = () => { drag = null; settle(); };
  list.addEventListener('lostpointercapture', () => { if (drag) drop(); });
  list.onkeydown = e => {
    if (e.key === 'Escape' && drag) { e.stopPropagation(); return drop(); }
    const id = e.target.closest('.sk-grip')?.closest('.sk-layer').dataset.layer, by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (!id || !by) return;
    e.preventDefault();
    e.stopPropagation();
    const place = layers.findIndex(l => l.id === id) + by;
    if (place >= 0 && place < layers.length) does.move(id, place);
  };
  return { show, thumbs };
}
