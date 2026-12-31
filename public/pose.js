// The Pose tab. The big canvas is always the finished PNG at its real size: a stick figure on black, the way
// pose-control models see a person. What helps while posing (the floor, the seat, a faint body, the handles) is
// drawn on a second canvas on top, and is never sent.
import { FRAMES, FRAME_NAMES, HANDS, PARTS, PART_ORDER, PRESETS, SEAT, ZOOM, camera, drag, fitted, inRoom, inWords, mirrored, newPose, onPicture, paint, setSlider, sliderValue, solve, startFrom } from './pose-figure.js';

const SIDE = [520, 700]; // the side view's own picture, drawn small
const AXIS = ['X', 'Y', 'Z'];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
const TIPS = {
  Wrist: 'Drag it: the elbow follows. Out of reach? Move it closer, or turn the shoulder.',
  Ankle: 'Drag it: the knee follows. Out of reach? Move it closer, or turn the hip.',
  Elbow: 'Drag it to swing the upper arm.', Knee: 'Drag it to swing the thigh.',
  Shoulder: 'Move it with the sliders, or drag the elbow or the hand.', Hip: 'Move it with the sliders, or drag the knee or the foot.',
  head: 'Drag it to nod or tilt the head.', chest: 'Drag it to bend or lean the upper body.',
  hips: 'Drag the hips to crouch or sit: the feet stay where they are.', base: 'Drag it to move the whole figure in the picture.',
};
const tipFor = part => TIPS[part] || TIPS[part.slice(1)];

export function createPose(root, { api, toast, use }) {
  root.innerHTML = `
    <header class="page-head sk-row">
      <div><h1>Pose</h1><p>Pose a figure to guide the person in your picture.</p></div>
      <div class="sk-row">
        <button class="btn" id="poDownload">↓ Download PNG</button>
        <button class="btn primary" id="poUse">Use on Create →</button>
      </div>
    </header>
    <div class="sk-row sk-save"><span id="poStatus" role="status">Opening poses…</span><button class="btn small" id="poRetry" hidden>Try again</button></div>
    <div id="poEditor" hidden>
      <div class="sk-work">
        <div class="sk-board">
          <div class="sk-row sk-bar">
            <select id="poFrame" aria-label="Picture shape">${Object.entries(FRAME_NAMES).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select>
            <span id="poSize"></span>
            <div class="sk-row">
              <button class="btn small" id="poUndo" title="Undo (Ctrl or ⌘ Z)">↶ Undo</button>
              <button class="btn small" id="poRedo" title="Redo (Ctrl or ⌘ Shift Z)">↷ Redo</button>
              <button class="btn small" id="poMirror" title="Swap the figure's left and right">⇄ Mirror</button>
            </div>
          </div>
          <div class="sk-mat po-mat">
            <div class="po-stage">
              <div id="poPaper">
                <canvas id="poCanvas" tabindex="0" aria-label="Pose picture" aria-describedby="poTip poKeys"></canvas>
                <canvas id="poGuides" aria-hidden="true"></canvas>
              </div>
            </div>
            <div id="poSide">
              <span>From the side</span>
              <div><canvas id="poSideCanvas" aria-label="The pose seen from the side"></canvas><canvas id="poSideGuides" aria-hidden="true"></canvas></div>
              <small>Drag here to move a hand or foot nearer or farther.</small>
            </div>
          </div>
          <div class="sk-row sk-bottom"><span id="poTip" aria-live="polite"></span></div>
          <div class="sk-row sk-bottom po-words">
            <label for="poSay"><input type="checkbox" id="poSay" checked> Add these words to Your idea</label>
            <span id="poWords"></span>
          </div>
        </div>
        <aside class="sk-tools po-tools" aria-label="Pose tools">
          <div><h2>Start with a pose</h2><p>Choosing one replaces this pose.</p>
            <div class="sk-shapes po-presets">${Object.entries(PRESETS).map(([id, [name]]) => `<button class="btn small" data-preset="${id}">${name}</button>`).join('')}</div>
          </div>
          <div id="poPart">
            <h2 id="poPartName">Pick a body part</h2><p id="poPartNote">Click a dot on the figure. Left and right are the figure’s own.</p>
            <details id="poExact" open><summary>Exact turns</summary><div id="poSliders"></div>
              <button class="btn small" id="poStraighten">Straighten</button></details>
          </div>
          <div><h2>Hands</h2>
            <div class="po-pair">${['Left', 'Right'].map((side, i) => `<label>${side} hand<select data-hand="${i}">${Object.entries(HANDS).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></label>`).join('')}</div>
          </div>
          <div><h2>View</h2><p>Drag the background to turn your view. Hold Shift to slide it.</p>
            <div class="sk-three po-views"><button class="btn small" data-view="0">Front</button><button class="btn small" data-view="90">Side</button><button class="btn small" data-view="180">Back</button></div>
            <div class="sk-three po-views"><button class="btn small" data-zoom="-1" aria-label="Smaller" title="Smaller">−</button><button class="btn small" data-zoom="1" aria-label="Bigger" title="Bigger">＋</button><button class="btn small" id="poFit" title="Show the whole figure">Fit</button></div>
          </div>
          <div><h2>Guides</h2><p>Guides only: they are not in the picture.</p>
            <div class="po-pair"><label><input type="checkbox" data-guide="floor"> Show floor</label><label><input type="checkbox" data-guide="seat"> Show seat</label></div>
          </div>
          <details><summary>Keyboard controls</summary><p id="poKeys">Focus the picture. Use [ and ] to pick a body part and the arrows to move it (Shift for bigger steps). Escape lets go of it.</p></details>
        </aside>
      </div>
      <div class="sk-row sk-shelf"><h2>Your poses</h2>
        <button class="btn small" id="poNew">＋ New</button><button class="btn small" id="poCopy">Make a copy</button>
        <button class="btn small danger" id="poRemove">Delete pose</button>
      </div>
      <div id="poPages"></div>
    </div>
    <dialog id="poDialog" class="modal" aria-labelledby="poQuestion" data-not-assistant>
      <form method="dialog">
        <h2 id="poQuestion">Delete this pose?</h2>
        <div class="sk-row"><button class="btn" type="button" id="poCancel">Cancel</button><button class="btn primary" value="ok">Delete</button></div>
      </form>
    </dialog>`;
  const $ = selector => root.querySelector(selector);
  const canvas = $('#poCanvas');
  const status = $('#poStatus');
  const useButton = $('#poUse');
  let pages, current, revision, loading = false, dirty = false, saving = false, sending = false;
  let picked = null, hover = null, gesture = null, shown = null, sideShot = null;
  const undo = [], redo = [];
  const page = () => pages[current];

  // Keep just the latest pending edit while a write is on its way.
  async function save() {
    dirty = true;
    if (saving) return;
    saving = true;
    $('#poRetry').hidden = true;
    status.textContent = 'Saving…';
    try {
      while (dirty) {
        dirty = false;
        const saved = await api('/api/poses', { method: 'PUT', body: { pages, current, revision } });
        revision = saved.revision;
      }
      status.textContent = 'Saved';
    } catch (err) {
      dirty = true;
      status.textContent = `Not saved. ${err.message}`;
      $('#poRetry').hidden = false;
    } finally { saving = false; }
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault(); });

  async function open() {
    if (pages) return draw();
    if (loading) return;
    loading = true;
    $('#poRetry').hidden = true;
    $('#poDownload').disabled = useButton.disabled = true;
    try {
      const book = await api('/api/poses');
      ({ pages, current, revision } = book);
      $('#poEditor').hidden = false;
      $('#poDownload').disabled = useButton.disabled = false;
      status.textContent = 'Saves automatically';
      thumbnails();
      refresh();
    } catch (err) {
      status.textContent = `Couldn’t open your poses. ${err.message}`;
      $('#poRetry').hidden = false;
    } finally { loading = false; }
  }
  $('#poRetry').onclick = () => (pages ? save() : open());

  function thumbnails() {
    $('#poPages').replaceChildren(...pages.map((p, index) => {
      const button = document.createElement('button');
      button.setAttribute('aria-label', `Pose ${index + 1}`);
      button.setAttribute('aria-pressed', index === current);
      const thumb = document.createElement('canvas');
      paint(thumb, p, 1 / 10);
      button.append(thumb);
      button.onclick = () => { if (index !== current) switchPage(index); };
      return button;
    }));
  }
  function switchPage(index) {
    current = index;
    picked = null;
    undo.length = redo.length = 0;
    thumbnails();
    refresh();
    save();
    canvas.focus();
  }

  // An edit to the body can be undone. The view, the picture's shape and the guides change in place.
  function commit(next) {
    undo.push(page());
    if (undo.length > 60) undo.shift();
    redo.length = 0;
    apply(next);
  }
  function apply(next) {
    pages[current] = next;
    shown = null;
    paint($('#poPages').children[current].firstChild, next, 1 / 10);
    refresh();
    save();
  }
  function history(from, to) {
    if (!from.length || gesture) return;
    to.push(page());
    const { frame, view, floor } = page();
    apply({ ...from.pop(), frame, view, floor }); // the body comes back; where you look from stays
  }

  // ---------- drawing ----------
  const sideOf = p => fitted({ ...p, view: [p.view[0] + 90, 0, 1, 0, 0] }, SIDE).view;
  const shots = p => ({ main: undefined, side: { size: SIDE, view: gesture?.side || sideOf(p) } });
  const ports = { main: [canvas, $('#poGuides')], side: [$('#poSideCanvas'), $('#poSideGuides')] };
  // Where each handle is in a view, in that view's picture pixels, with how far away it is.
  function handles(p, cam) {
    const s = solve(p);
    return PART_ORDER.map(part => ({ part, spot: onPicture(cam, PARTS[part].at(s)) })).filter(h => h.spot);
  }
  function guides(overlay, cam, p, port) {
    const box = overlay.getBoundingClientRect();
    const dense = Math.min(devicePixelRatio || 1, 2);
    const W = Math.max(1, Math.round(box.width * dense)), H = Math.max(1, Math.round(box.height * dense));
    if (overlay.width !== W) overlay.width = W;
    if (overlay.height !== H) overlay.height = H;
    const ctx = overlay.getContext('2d');
    const k = W / cam.W; // picture pixels to overlay pixels
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, cam.W, cam.H);
    const px = dense / k; // one screen pixel, in picture pixels
    const line = (a, b) => { const p1 = onPicture(cam, a), p2 = onPicture(cam, b); if (p1 && p2) { ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); } };
    ctx.lineCap = ctx.lineJoin = 'round';
    if (p.floor) {
      ctx.beginPath();
      for (let i = -4; i <= 4; i++) { line([i / 2, 0, -2], [i / 2, 0, 2]); line([-2, 0, i / 2], [2, 0, i / 2]); }
      ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = px; ctx.stroke();
    }
    if (p.seat) {
      const [x1, x2] = SEAT.x, [z1, z2] = SEAT.z, y = SEAT.top;
      const top = [[x1, y, z1], [x2, y, z1], [x2, y, z2], [x1, y, z2]];
      const flat = top.map(c => onPicture(cam, c));
      if (flat.every(Boolean)) {
        ctx.beginPath(); flat.forEach((c, i) => (i ? ctx.lineTo(c[0], c[1]) : ctx.moveTo(c[0], c[1]))); ctx.closePath();
        ctx.fillStyle = 'rgba(255,255,255,.09)'; ctx.fill();
      }
      ctx.beginPath();
      top.forEach((c, i) => { line(c, top[(i + 1) % 4]); line(c, [c[0], 0, c[2]]); });
      ctx.strokeStyle = 'rgba(255,255,255,.34)'; ctx.lineWidth = 1.5 * px; ctx.stroke();
    }
    // A faint body, so it shows which way the figure faces and what is in front.
    const s = solve(p);
    const wide = (a, b, metres) => {
      const p1 = onPicture(cam, a), p2 = onPicture(cam, b);
      if (!p1 || !p2) return;
      ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]);
      ctx.lineWidth = Math.max(cam.focal * metres / ((p1[2] + p2[2]) / 2), 2 * px); ctx.stroke();
    };
    const part = (name, v) => s.at[name].map((n, i) => n + (v ? s.turn[name][i * 3] * v[0] + s.turn[name][i * 3 + 1] * v[1] + s.turn[name][i * 3 + 2] * v[2] : 0));
    ctx.strokeStyle = 'rgba(255,255,255,.13)';
    for (const k2 of ['l', 'r']) {
      wide(s.at[`${k2}Shoulder`], s.at[`${k2}Elbow`], .085); wide(s.at[`${k2}Elbow`], s.at[`${k2}Wrist`], .07);
      wide(s.at[`${k2}Hip`], s.at[`${k2}Knee`], .13); wide(s.at[`${k2}Knee`], s.at[`${k2}Ankle`], .095);
      wide(s.at[`${k2}Ankle`], part(`${k2}Knee`, [0, -.47, .17]), .07); // the foot: it shows which way the leg points
    }
    wide(part('chest', [0, .36, 0]), part('hips', [0, .02, 0]), .3);
    wide(part('head', [0, .14, .02]), part('head', [0, .25, .02]), .17);
    wide(part('head', [0, .2, .08]), part('head', [0, .2, .13]), .03); // the nose
    // The handles: nearer ones are bigger.
    const all = handles(p, cam);
    const far = all.reduce((sum, h) => sum + h.spot[2], 0) / Math.max(all.length, 1);
    for (const h of all.toSorted((a, b) => b.spot[2] - a.spot[2])) {
      const on = picked === h.part, over = hover?.port === port && hover.part === h.part;
      const r = clamp(6.5 * far / h.spot[2], 4.5, 10) * px * (on ? 1.35 : over ? 1.2 : 1);
      ctx.beginPath();
      if (h.part === 'base') { ctx.moveTo(h.spot[0], h.spot[1] - r * 1.3); ctx.lineTo(h.spot[0] + r * 1.3, h.spot[1]); ctx.lineTo(h.spot[0], h.spot[1] + r * 1.3); ctx.lineTo(h.spot[0] - r * 1.3, h.spot[1]); ctx.closePath(); }
      else ctx.arc(h.spot[0], h.spot[1], r, 0, Math.PI * 2);
      ctx.fillStyle = on ? '#2f8cff' : over ? '#fff' : 'rgba(255,255,255,.82)';
      ctx.fill();
      ctx.lineWidth = (on ? 2.5 : 1.5) * px; ctx.strokeStyle = on ? '#fff' : 'rgba(0,0,0,.7)'; ctx.stroke();
    }
  }
  function draw(p = shown || page()) {
    const shot = shots(p);
    let found;
    for (const port of ['main', 'side']) {
      const [picture, overlay] = ports[port];
      const made = paint(picture, p, port === 'main' ? 1 : .5, shot[port]);
      guides(overlay, made.cam, p, port);
      if (port === 'main') found = made.found;
    }
    $('#poPaper').style.setProperty('--ratio', canvas.width / canvas.height);
    const cut = found.outside.map(part => PARTS[part].name.toLowerCase());
    const warning = cut.length ? `⚠ ${cut.length > 2 ? `${cut.length} parts are` : `The ${cut.join(' and the ')} ${cut.length > 1 ? 'are' : 'is'}`} outside the picture, and the model can’t follow what it can’t see. Press Fit, or move the figure. ` : '';
    $('#poTip').textContent = warning || (picked ? `${PARTS[picked].name}. ${tipFor(picked)}` : 'Drag a hand or foot to move it: the elbow or knee follows. Drag the background to turn your view.');
    $('#poTip').classList.toggle('po-warn', Boolean(warning));
    $('#poWords').textContent = inWords(p);
  }
  function sliders() {
    const p = page();
    const part = picked === 'base' ? 'hips' : picked;
    const rows = part && PARTS[part].sliders ? PARTS[part].sliders.map(([name, low, high, axis, , lo, hi], i) => ({ name, low, high, letter: AXIS[axis], lo, hi, value: sliderValue(p, part, i), set: (q, v) => setSlider(q, part, i, v), unit: '°' })) : [];
    if (part === 'hips') {
      for (const [i, name, low, high, lo, hi] of [[0, 'Left / right', 'to its right', 'to its left', -200, 200], [1, 'Up / down', 'down', 'up', 0, 220], [2, 'Near / far', 'back', 'forward', -200, 200]]) {
        rows.push({ name, low, high, letter: AXIS[i], lo, hi, value: Math.round(p.at[i] * 100), set: (q, v) => ({ ...q, at: q.at.with(i, clamp(Number(v) || 0, lo, hi) / 100) }), unit: ' cm' });
      }
    }
    $('#poPartName').textContent = picked ? PARTS[picked].name : 'Pick a body part';
    $('#poPartNote').textContent = !picked ? 'Click a dot on the figure. Left and right are the figure’s own.'
      : part === 'hips' ? 'These turn and move the whole figure.' : rows.length ? 'Left and right are the figure’s own.' : 'Drag it on the picture. Its knee and hip have the exact turns.';
    $('#poExact').hidden = !rows.length;
    $('#poSliders').replaceChildren(...rows.map(row => {
      const label = document.createElement('label');
      label.className = 'po-slider';
      label.innerHTML = `<span><b></b><em></em><output></output></span><input type="range" step="1"><span class="po-ends"><i></i><i></i></span>`;
      label.querySelector('b').textContent = row.name;
      label.querySelector('em').textContent = row.letter;
      const [input, out] = [label.querySelector('input'), label.querySelector('output')];
      Object.assign(input, { min: row.lo, max: row.hi, value: row.value });
      out.textContent = `${row.value}${row.unit}`;
      const ends = label.querySelectorAll('i');
      ends[0].textContent = row.low; ends[1].textContent = row.high;
      let from = null;
      input.oninput = () => { // the slider is the truth while it moves: nothing is worked back out of the pose
        from ||= page();
        shown = row.set(from, input.value);
        out.textContent = `${input.value}${row.unit}`;
        draw();
      };
      input.onchange = () => { const next = row.set(from || page(), input.value); from = null; commit(next); };
      return label;
    }));
  }
  function refresh() {
    const p = page();
    draw();
    sliders();
    $('#poFrame').value = p.frame;
    $('#poSize').textContent = `${canvas.width} × ${canvas.height}`;
    $('#poUndo').disabled = !undo.length;
    $('#poRedo').disabled = !redo.length;
    $('#poRemove').disabled = pages.length === 1;
    useButton.disabled = sending;
    for (const select of root.querySelectorAll('[data-hand]')) select.value = p.hands[select.dataset.hand];
    for (const box of root.querySelectorAll('[data-guide]')) box.checked = Boolean(p[box.dataset.guide]);
    for (const b of root.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(((p.view[0] % 360) + 360) % 360 === Number(b.dataset.view)));
  }

  // ---------- buttons ----------
  const keepView = next => apply(next); // (no undo step)
  $('#poFrame').onchange = () => keepView(fitted({ ...page(), frame: $('#poFrame').value }));
  $('#poUndo').onclick = () => history(undo, redo);
  $('#poRedo').onclick = () => history(redo, undo);
  $('#poMirror').onclick = () => commit(mirrored(page()));
  $('#poFit').onclick = () => keepView(fitted(page()));
  $('#poStraighten').onclick = () => { const part = picked === 'base' ? 'hips' : picked; if (part && page().turn[part]) commit({ ...page(), turn: { ...page().turn, [part]: [0, 0, 0] } }); };
  $('.po-tools').onclick = e => {
    const button = e.target.closest('button');
    if (!button || gesture) return;
    const { preset, view, zoom } = button.dataset;
    if (preset) { picked = null; commit(fitted(startFrom(page(), preset))); }
    else if (view) keepView({ ...page(), view: [Number(view), 4, ...page().view.slice(2)] });
    else if (zoom) keepView({ ...page(), view: page().view.with(2, clamp(page().view[2] * (zoom > 0 ? 1.15 : 1 / 1.15), ...ZOOM)) });
  };
  $('.po-tools').onchange = e => {
    const { hand, guide } = e.target.dataset;
    if (hand) commit({ ...page(), hands: page().hands.with(Number(hand), e.target.value) });
    else if (guide) keepView({ ...page(), [guide]: e.target.checked });
  };
  function newPage(copy) {
    if (pages.length >= 100) return toast('Delete a pose first to make room for another.', true);
    pages.push(copy ? page() : newPose(page().frame)); // an edit always replaces a page, so a copy can share it until then
    switchPage(pages.length - 1);
  }
  $('#poNew').onclick = () => newPage(false);
  $('#poCopy').onclick = () => newPage(true);
  const dialog = $('#poDialog');
  $('#poCancel').onclick = () => dialog.close();
  $('#poRemove').onclick = () => {
    dialog.returnValue = '';
    dialog.onclose = () => {
      if (dialog.returnValue !== 'ok') return;
      pages.splice(current, 1);
      switchPage(Math.min(current, pages.length - 1));
    };
    dialog.showModal();
    $('#poCancel').focus();
  };
  $('#poDownload').onclick = () => {
    draw(page());
    const link = document.createElement('a');
    link.download = `pose-${current + 1}.png`;
    link.href = canvas.toDataURL();
    link.click();
  };
  useButton.onclick = async () => {
    sending = useButton.disabled = true;
    draw(page());
    try { await use(canvas.toDataURL(), canvas.width / canvas.height, $('#poSay').checked ? inWords(page()) : ''); }
    catch (err) { toast(err.message, true); }
    finally { sending = false; if (pages) refresh(); }
  };

  // ---------- dragging ----------
  // A handle can be dragged in either view. The spot under the pointer is taken at the handle's own distance from
  // that view's camera, so the big picture moves it up, down and sideways, and the side view moves it nearer and farther.
  const portOf = target => (target === canvas ? 'main' : target === ports.side[0] ? 'side' : null);
  function pointer(e, port, p = shown || page()) {
    const picture = ports[port][0];
    const cam = camera(p, shots(p)[port]);
    const box = picture.getBoundingClientRect();
    return { cam, x: (e.clientX - box.left) * cam.W / box.width, y: (e.clientY - box.top) * cam.H / box.height, px: cam.W / box.width };
  }
  function under(e, port) {
    const { cam, x, y, px } = pointer(e, port);
    const reach = (e.pointerType === 'touch' ? 24 : 15) * px;
    return handles(shown || page(), cam).map(h => ({ ...h, off: Math.hypot(h.spot[0] - x, h.spot[1] - y) }))
      .filter(h => h.off <= reach).sort((a, b) => a.off - b.off || a.spot[2] - b.spot[2]);
  }
  root.onpointerdown = e => {
    const port = portOf(e.target);
    if (!port || gesture || e.button !== 0 || !e.isPrimary || !pages) return;
    const hits = under(e, port);
    const { x, y } = pointer(e, port);
    e.target.setPointerCapture(e.pointerId);
    if (hits.length) {
      // Handles on top of each other (a hand on a hip): the first click takes the nearest, the next click the next one.
      const again = hits.findIndex(h => h.part === picked);
      const hit = again >= 0 && hits.length > 1 ? hits[again] : hits[0];
      gesture = { id: e.pointerId, port, part: hit.part, far: hit.spot[2], from: page(), x, y, next: again >= 0 && hits.length > 1 ? hits[(again + 1) % hits.length].part : null, side: port === 'side' ? sideOf(page()) : null };
      picked = hit.part;
      refresh();
    } else if (port === 'main') {
      gesture = { id: e.pointerId, port, view: page().view, slide: e.shiftKey, x, y };
      if (picked) { picked = null; refresh(); }
    } else e.target.releasePointerCapture(e.pointerId);
    if (port === 'main') canvas.focus();
  };
  function track(e) {
    const { cam, x, y, px } = pointer(e, gesture.port, gesture.from || page());
    const dx = x - gesture.x, dy = y - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 3 * px) return;
    gesture.moved = true;
    if (gesture.part) shown = drag(gesture.from, gesture.part, inRoom(cam, x, y, gesture.far));
    else {
      const [around, raised, zoom, across, upward] = gesture.view;
      const metres = 4.2 / zoom / cam.focal;
      shown = { ...page(), view: gesture.slide ? [around, raised, zoom, Math.round((across - dx * metres) * 1000) / 1000, Math.round((upward + dy * metres) * 1000) / 1000]
        : [Math.round(around - dx / px * .45), clamp(Math.round(raised + dy / px * .3), -80, 80), zoom, across, upward] };
    }
    draw();
  }
  root.onpointermove = e => {
    if (gesture?.id === e.pointerId) return track(e);
    const port = portOf(e.target);
    if (!pages || gesture) return;
    const hit = port && under(e, port)[0];
    const now = hit ? { port, part: hit.part } : null;
    if (now?.part !== hover?.part || now?.port !== hover?.port) {
      hover = now;
      for (const [picture] of Object.values(ports)) { picture.style.cursor = hit && picture === e.target ? 'grab' : picture === canvas ? 'move' : 'default'; picture.title = ''; }
      if (hit) e.target.title = PARTS[hit.part].name;
      draw();
    }
  };
  root.onpointerup = e => {
    if (gesture?.id !== e.pointerId) return;
    const done = gesture, next = shown;
    gesture = null;
    if (done.moved && next) (done.part ? commit : keepView)(next);
    else {
      shown = null;
      if (done.next) picked = done.next;
      refresh();
    }
  };
  root.onlostpointercapture = root.onpointercancel = e => {
    if (gesture?.id !== e.pointerId) return;
    gesture = null;
    shown = null;
    draw();
  };
  root.onpointerleave = () => { if (hover) { hover = null; if (pages && !gesture) draw(); } };
  canvas.addEventListener('wheel', e => { // pinch, or Ctrl + wheel: the plain wheel still scrolls the page
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    keepView({ ...page(), view: page().view.with(2, clamp(page().view[2] * Math.exp(-e.deltaY / 300), ...ZOOM)) });
  }, { passive: false });
  new ResizeObserver(() => { if (pages && !root.closest('.view:not(.active)')) draw(); }).observe($('.po-mat'));

  root.onkeydown = e => {
    if (dialog.open || !pages || gesture || e.target.matches('input, select')) return;
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
      e.preventDefault();
      if (key === 'y' || e.shiftKey) history(redo, undo);
      else history(undo, redo);
      return;
    }
    if (e.target !== canvas) return;
    const arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (key === 'escape') { picked = null; refresh(); }
    else if (key === '[' || key === ']') {
      const at = PART_ORDER.indexOf(picked);
      picked = PART_ORDER[key === ']' ? (at + 1) % PART_ORDER.length : (Math.max(at, 0) + PART_ORDER.length - 1) % PART_ORDER.length];
      refresh();
    } else if (arrows[key] && picked) {
      const cam = camera(page());
      const spot = onPicture(cam, PARTS[picked].at(solve(page())));
      if (!spot) return;
      const step = e.shiftKey ? 40 : 10;
      const next = drag(page(), picked, inRoom(cam, spot[0] + arrows[key][0] * step, spot[1] + arrows[key][1] * step, spot[2]));
      if (next !== page()) commit(next);
    } else return;
    e.preventDefault();
  };
  return { open };
}
