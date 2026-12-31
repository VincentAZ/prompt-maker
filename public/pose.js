// The Pose tab. The big canvas is always the finished PNG at its real size: stick figures on black, the way
// pose-control models see people. What is on that canvas is exactly what is sent: zoom in and only that part goes. What helps while posing (the floor, the seat, a faint body, the handles) is
// drawn on a second canvas on top, and is never sent.
import { FRAMES, FRAME_NAMES, HANDS, MOST_PEOPLE, PARTS, PAN, PART_ORDER, PLACE, PRESETS, SEAT, ZOOM, addPerson, anyoneShown, camera, cutOff, depthAt, drag, fitted, inRoom, inWords, lookFrom, marksOf, mirrored, moved, newPose, onPicture, onPictureLimbs, paint, putter, setSlider, sliderValue, solve, startFrom, unputter, upgraded, withPerson, zoomOf, zoomedAt, zoomedTo } from './pose-figure.js';
import { zoomBar } from './zoom-bar.js';

const SIDE = [520, 700]; // the side view's own picture, drawn small
const AXIS = ['X', 'Y', 'Z'];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
const TIPS = {
  Wrist: 'Drag it: the elbow follows. Out of reach? Move it closer, or turn the shoulder.',
  Ankle: 'Drag it: the knee follows. Out of reach? Move it closer, or turn the hip.',
  Elbow: 'Drag it to swing the upper arm.', Knee: 'Drag it to swing the thigh.',
  Shoulder: 'It has no drag of its own: use its sliders, or drag the elbow or the hand.', Hip: 'It has no drag of its own: use its sliders, or drag the knee or the foot.',
  head: 'Drag it to nod or tilt the head.', chest: 'Drag it to bend or lean the upper body.',
  hips: 'Drag the hips to crouch or sit: the feet stay where they are while the legs can reach.', base: 'Drag it to move this person across the floor.',
};
const tipFor = part => TIPS[part] || TIPS[part.slice(1)];
const FIXED = /^[lr](Shoulder|Hip)$/; // dots to pick, not to drag
const SKETCH_FRAME = { square: 'square', portrait: 'portrait2', tall: 'tall', landscape: 'landscape2', wide: 'wide' }; // Sketch's names for the same sizes

export function createPose(root, { api, toast, use, sketch, savePicture }) {
  root.innerHTML = `
    <header class="page-head sk-row">
      <div><h1>Pose</h1><p>Pose one person or several, then choose Use on Create to make a picture of them in that pose.</p></div>
      <div class="sk-row">
        <button class="btn" id="poDownload">↓ Download PNG</button>
        <button class="btn" id="poSketch" title="Makes a sketch with these people in it, so you can draw a room or a place around them. A sketch is a reference picture for models that take one. MOSS Image Pose follows the stick figures only.">Add a setting in Sketch →</button>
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
              <button class="btn small" id="poMirror" title="Swap this person's left and right">⇄ Mirror</button>
            </div>
          </div>
          <div class="sk-row sk-zoom"><div id="poZoom"></div></div>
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
              <small>Drag a dot here to move it nearer or farther.</small>
            </div>
          </div>
          <div class="sk-row sk-bottom"><span id="poTip" aria-live="polite"></span><span id="poNote"></span></div>
          <div class="sk-row sk-bottom po-words">
            <label for="poSay"><input type="checkbox" id="poSay" checked> Add these words to Your idea</label>
            <span id="poWords"></span>
          </div>
        </div>
        <aside class="sk-tools po-tools" aria-label="Pose tools">
          <div><h2>People</h2><p>Click a person in the picture to pick them. Up to ${MOST_PEOPLE}.</p>
            <div class="po-people" id="poPeople" role="group" aria-label="People in this pose"></div>
            <div class="sk-three po-views"><button class="btn small" id="poAdd" aria-label="Add person" title="Add a person">＋ Add</button><button class="btn small" id="poTwin" aria-label="Copy person" title="Add a copy of the picked person">Copy</button><button class="btn small danger" id="poDrop" aria-label="Remove person" title="Remove the picked person">Remove</button></div>
          </div>
          <div><h2>Start with a pose</h2><p id="poPresetNote">Choosing one replaces this person’s pose.</p>
            <div class="sk-shapes po-presets">${Object.entries(PRESETS).map(([id, [name]]) => `<button class="btn small" data-preset="${id}">${name}</button>`).join('')}</div>
          </div>
          <div id="poPart">
            <h2 id="poPartName">Pick a body part</h2><p id="poPartNote">Click a dot on the person. Left and right are the person’s own.</p>
            <details id="poExact" open><summary>Fine adjustments</summary><div id="poSliders"></div>
              <button class="btn small" id="poStraighten">Straighten</button></details>
          </div>
          <div><h2>Hands</h2>
            <div class="po-pair">${['Left', 'Right'].map((side, i) => `<label>${side} hand<select data-hand="${i}">${Object.entries(HANDS).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></label>`).join('')}</div>
          </div>
          <div><h2>View</h2><p>Drag the background to turn your view. Zoom and slide it above the picture. What you see in the picture is what is sent.</p>
            <div class="sk-three po-views"><button class="btn small" data-view="0">Front</button><button class="btn small" data-view="90">Side</button><button class="btn small" data-view="180">Back</button></div>
                      </div>
          <div><h2>Guides</h2><p>Guides only: they are not in the picture.</p>
            <div class="po-pair"><label><input type="checkbox" data-guide="floor"> Show floor</label><label><input type="checkbox" data-guide="seat"> Show seat</label></div>
          </div>
          <details><summary>Keyboard controls</summary><p id="poKeys">Focus the picture. Use [ and ] to pick a body part and the arrows to move it (Shift for bigger steps). Tab reaches the People buttons to pick someone else. Escape lets go of a part or of Slide. + and − zoom, and 0 fits everyone. With no part picked, the arrows slide the picture. Ctrl and the mouse wheel (or a pinch) zoom where you point.</p></details>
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
  let who = 0, picked = null, sliding = false, hover = null, gesture = null, shown = null, oldServer = false;
  const undo = [], redo = [];
  const page = () => pages[current];
  // The picked person, and a page with them changed.
  const person = (p = page()) => p.people[Math.min(who, p.people.length - 1)];
  const change = (p, next) => withPerson(p, Math.min(who, p.people.length - 1), next);
  const withBody = (p, body) => change(p, { ...person(p), body });
  // The app page can be newer than the app that serves it, until Prompt Maker restarts: old poses are read here too.
  const take = book => { oldServer = book.pages.some(p => p.rig === 1); return { ...book, pages: book.pages.map(upgraded) }; };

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
      status.textContent = oldServer ? 'Not saved yet. Restart Prompt Maker in Settings → Updates to finish the update, then try again.' : `Not saved. ${err.message}`;
      $('#poRetry').hidden = false;
    } finally { saving = false; }
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault(); });

  async function open() {
    if (pages && (dirty || saving || gesture || loading)) return draw();
    if (loading) return;
    if (pages) { // another window may have changed them: take the latest while nothing here is unsaved
      loading = true;
      try {
        const book = await api('/api/poses');
        if (book.revision !== revision && !dirty && !saving) {
          ({ pages, current, revision } = take(book));
          picked = shown = null;
          who = 0;
          undo.length = redo.length = 0;
          thumbnails();
        }
      } catch { /* the next save says so */ } finally { loading = false; }
      return refresh();
    }
    loading = true;
    $('#poRetry').hidden = true;
    $('#poDownload').disabled = useButton.disabled = $('#poSketch').disabled = true;
    try {
      const book = await api('/api/poses');
      ({ pages, current, revision } = take(book));
      $('#poEditor').hidden = false;
      $('#poDownload').disabled = useButton.disabled = $('#poSketch').disabled = false;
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
    picked = shown = null;
    who = 0;
    undo.length = redo.length = 0;
    thumbnails();
    refresh();
    save();
    canvas.focus();
  }

  // An edit to the body can be undone. The view, the picture's shape and the guides change in place.
  function commit(next) {
    undo.push({ page: page(), whole: !cutOff(page()) });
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
    const { page: back, whole } = from.pop();
    to.push({ page: page(), whole: !cutOff(page()) });
    const { frame, view, floor } = page();
    // The people come back and where you look from stays. When everyone was whole in the picture before the change
    // and is whole now, they are whole again after it is taken back: a standing person in a sitting person's
    // view has no head. A close-up chosen on purpose stays a close-up.
    const next = { ...back, frame, view, floor };
    if (!next.people[who]) { who = next.people.length - 1; picked = null; }
    apply(whole && !cutOff(page()) && cutOff(next) ? fitted(next) : next);
  }
  // A change that may push someone out of the picture: the view fits again only when it did, and only when
  // everyone was in the picture before (a close-up chosen on purpose stays a close-up).
  function commitFitting(next) {
    commit(cutOff(next) && !cutOff(page()) ? fitted(next) : next);
  }

  // ---------- drawing ----------
  // The side view shows the picked person: six people overlap there. The others are faint.
  const sideOf = p => fitted({ ...p, view: [p.view[0] + 90, 0, 1, 0, 0] }, SIDE, [person(p)]).view;
  const shots = p => ({ main: undefined, side: { size: SIDE, view: gesture?.side || sideOf(p), people: [person(p)] } });
  const ports = { main: [canvas, $('#poGuides')], side: [$('#poSideCanvas'), $('#poSideGuides')] };
  // Where each handle of the picked person is in a view, in that view's picture pixels, with how far away it is.
  function handles(p, cam) {
    const one = person(p), s = solve(one.body), put = putter(one.place);
    return PART_ORDER.map(part => ({ part, spot: onPicture(cam, put(PARTS[part].at(s))) })).filter(h => h.spot);
  }
  // Each person's faint body in a view: its limbs on the picture.
  const bodies = (p, cam) => p.people.map(one => onPictureLimbs(one.body, cam, putter(one.place)));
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
      for (let i = -8; i <= 8; i++) { line([i / 2, 0, -4], [i / 2, 0, 4]); line([-4, 0, i / 2], [4, 0, i / 2]); }
      ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = px; ctx.stroke();
    }
    const mine = Math.min(who, p.people.length - 1);
    p.people.forEach((one, index) => {
      const put = putter(one.place);
      if (one.body.seat) { // where this person stands, whichever way they face
        const [x1, x2] = SEAT.x, [z1, z2] = SEAT.z, y = SEAT.top;
        const top = [[x1, y, z1], [x2, y, z1], [x2, y, z2], [x1, y, z2]].map(put);
        const flat = top.map(c => onPicture(cam, c));
        if (flat.every(Boolean)) {
          ctx.beginPath(); flat.forEach((c, i) => (i ? ctx.lineTo(c[0], c[1]) : ctx.moveTo(c[0], c[1]))); ctx.closePath();
          ctx.fillStyle = 'rgba(255,255,255,.09)'; ctx.fill();
        }
        ctx.beginPath();
        top.forEach((c, i) => { line(c, top[(i + 1) % 4]); line(c, [c[0], one.place.at[1], c[2]]); });
        ctx.strokeStyle = 'rgba(255,255,255,.34)'; ctx.lineWidth = 1.5 * px; ctx.stroke();
      }
    });
    // A faint body for everyone, so it shows which way they face and what is in front. The picked person's is brighter.
    bodies(p, cam).forEach((limbs, index) => {
      ctx.strokeStyle = ctx.fillStyle = index === mine ? 'rgba(255,255,255,.14)' : 'rgba(150,200,255,.1)';
      for (const [x1, y1, x2, y2, wide] of limbs) {
        ctx.beginPath();
        if (x1 === x2 && y1 === y2) { ctx.arc(x1, y1, wide / 2, 0, Math.PI * 2); ctx.fill(); continue; }
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineWidth = Math.max(wide, 2 * px); ctx.stroke();
      }
    });
    // A number over each head, when there are several people.
    if (p.people.length > 1 && port === 'main') {
      p.people.forEach((one, index) => {
        const s = solve(one.body), top = onPicture(cam, putter(one.place)([s.at.head[0], s.at.head[1] + .34, s.at.head[2]]));
        if (!top) return;
        const r = 10 * px, y = Math.max(top[1], r + 2 * px);
        ctx.beginPath(); ctx.arc(top[0], y, r, 0, Math.PI * 2);
        ctx.fillStyle = index === mine ? '#2f8cff' : 'rgba(255,255,255,.2)'; ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = `600 ${12 * px}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(index + 1), top[0], y + px);
      });
    }
    // The handles of the picked person: nearer ones are bigger.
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
    const [wide, high] = FRAMES[p.frame];
    $('#poPaper').style.setProperty('--ratio', wide / high); // before the guides are measured
    let found;
    for (const port of ['main', 'side']) {
      const [picture, overlay] = ports[port];
      const made = paint(picture, p, port === 'main' ? 1 : .5, shot[port]);
      guides(overlay, made.cam, p, port);
      if (port === 'main') found = made.found;
    }
    // A close-up is a choice, not a mistake: a plain note, and the words under the picture say the framing.
    const note = found.some(f => f.outside.length) ? 'Parts outside the picture won’t be sent. Zoom out or choose Fit to include more.' : '';
    $('#poTip').textContent = picked ? `${PARTS[picked].name}. ${tipFor(picked)}` : note || 'Drag a hand or foot to move it: the elbow or knee follows. Drag the background to turn your view.';
    if (sliding) $('#poTip').textContent = 'Drag to slide the picture. Choose Slide again to go back to posing.';
    $('#poNote').textContent = picked ? note : '';
    $('#poWords').textContent = inWords(p);
  }
  function sliders() {
    const one = person();
    const part = picked;
    // Every row reads and writes a person: a joint's turn in their body, or where they stand, face and how tall they are.
    const rows = part && PARTS[part].sliders ? PARTS[part].sliders.map(([name, low, high, axis, , lo, hi], i) => ({ name, low, high, letter: AXIS[axis], lo, hi, value: sliderValue(one.body, part, i), set: (q, v) => ({ ...q, body: setSlider(q.body, part, i, v) }), unit: '°' })) : [];
    const within = (v, lo, hi) => clamp(Number(v) || 0, lo, hi);
    if (part === 'hips') rows.push({ name: 'Up / down', low: 'down', high: 'up', letter: 'Y', lo: 0, hi: 220, value: Math.round(one.body.at[1] * 100), set: (q, v) => ({ ...q, body: { ...q.body, at: q.body.at.with(1, within(v, 0, 220) / 100) } }), unit: ' cm' });
    if (part === 'base') {
      const far = PLACE.far * 100;
      rows.push({ name: 'Facing', low: 'to their right', high: 'to their left', letter: 'Y', lo: -180, hi: 180, value: Math.round(one.place.turn), set: (q, v) => moved(q, { turn: within(v, -180, 180) }), unit: '°' });
      for (const [i, name, low, high] of [[0, 'Left / right', 'left', 'right'], [2, 'Near / far', 'far', 'near']]) {
        rows.push({ name, low, high, letter: AXIS[i], lo: -far, hi: far, value: Math.round(one.place.at[i] * 100), set: (q, v) => moved(q, { at: q.place.at.with(i, within(v, -far, far) / 100) }), unit: ' cm' });
      }
      rows.push({ name: 'Height', low: 'shorter', high: 'taller', letter: '%', lo: PLACE.size[0] * 100, hi: PLACE.size[1] * 100, value: Math.round(one.place.size * 100), set: (q, v) => moved(q, { size: within(v, PLACE.size[0] * 100, PLACE.size[1] * 100) / 100 }), unit: ' %' });
    }
    $('#poPartName').textContent = picked ? PARTS[picked].name : 'Pick a body part';
    $('#poPartNote').textContent = !picked ? 'Click a dot on the person. Left and right are the person’s own.'
      : part === 'base' ? 'Where this person stands, which way they face and how tall they are.' : part === 'hips' ? 'Tilt or turn the body, or move the hips up and down.' : rows.length ? 'Left and right are the person’s own.' : 'Drag it on the picture. Its knee and hip have the exact turns.';
    $('#poExact').hidden = !rows.length;
    const key = `${part}:${rows.length}`, box = $('#poSliders');
    if (box.dataset.for === key && rows.length) {
      [...box.children].forEach((label, i) => {
        label.querySelector('input').value = rows[i].value;
        label.querySelector('output').textContent = `${rows[i].value}${rows[i].unit}`;
      });
      return;
    }
    box.dataset.for = key;
    box.replaceChildren(...rows.map(row => {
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
        shown = change(from, row.set(person(from), input.value));
        out.textContent = `${input.value}${row.unit}`;
        draw();
      };
      // A browser sends no 'change' when a slider is let go where it started, so letting go settles it too.
      const settle = () => {
        if (!from) return;
        const next = change(from, row.set(person(from), input.value));
        from = null;
        shown = null;
        if (JSON.stringify(next) !== JSON.stringify(page())) commit(next);
        else draw();
      };
      input.onchange = settle;
      input.onpointerup = input.onblur = () => setTimeout(settle);
      return label;
    }));
  }
  function refresh() {
    const p = page();
    draw();
    sliders();
    $('#poFrame').value = p.frame;
    bar.show(zoomOf(p));
    bar.slide(sliding);
    $('#poSize').textContent = `${canvas.width} × ${canvas.height}`;
    $('#poUndo').disabled = !undo.length;
    $('#poRedo').disabled = !redo.length;
    $('#poRemove').disabled = pages.length === 1;
    useButton.disabled = sending;
    who = Math.min(who, p.people.length - 1);
    const chips = $('#poPeople');
    if (chips.children.length !== p.people.length) {
      chips.replaceChildren(...p.people.map((_, index) => {
        const chip = document.createElement('button');
        chip.className = 'btn small';
        chip.textContent = `Person ${index + 1}`;
        chip.dataset.person = index;
        return chip;
      }));
    }
    [...chips.children].forEach((chip, index) => chip.setAttribute('aria-pressed', String(index === who)));
    $('#poAdd').disabled = $('#poTwin').disabled = p.people.length >= MOST_PEOPLE;
    $('#poDrop').disabled = p.people.length === 1;
    $('#poPresetNote').textContent = p.people.length > 1 ? `Choosing one replaces the pose of person ${who + 1}.` : 'Choosing one replaces this pose.';
    for (const select of root.querySelectorAll('[data-hand]')) select.value = person(p).body.hands[select.dataset.hand];
    for (const box of root.querySelectorAll('[data-guide]')) box.checked = Boolean(box.dataset.guide === 'seat' ? person(p).body.seat : p[box.dataset.guide]);
    for (const b of root.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(((p.view[0] % 360) + 360) % 360 === Number(b.dataset.view)));
  }

  // ---------- buttons ----------
  const keepView = next => apply(next); // (no undo step)
  $('#poFrame').onchange = () => keepView(fitted({ ...page(), frame: $('#poFrame').value }));
  $('#poUndo').onclick = () => history(undo, redo);
  $('#poRedo').onclick = () => history(redo, undo);
  $('#poMirror').onclick = () => commit(withBody(page(), mirrored(person().body)));
  const zoomTo = zoom => { if (!gesture) keepView(zoomedTo(page(), zoom)); };
  const bar = zoomBar($('#poZoom'), {
    min: ZOOM[0], max: ZOOM[1], onZoom: zoomTo, onFit: () => { if (!gesture) keepView(fitted(page())); },
    onSlide: on => { sliding = on; if (on) picked = null; refresh(); canvas.focus({ preventScroll: true }); },
  });
  $('#poStraighten').onclick = () => {
    const { body } = person();
    if (picked === 'base') commit(change(page(), moved(person(), { turn: 0 })));
    else if (picked && body.turn[picked]) commit(withBody(page(), { ...body, turn: { ...body.turn, [picked]: [0, 0, 0] } }));
  };
  $('.po-tools').onclick = e => {
    const button = e.target.closest('button');
    if (!button || gesture) return;
    const { preset, view, person: index } = button.dataset;
    if (preset) { picked = null; commitFitting(change(page(), startFrom(person(), preset))); }
    else if (view) keepView({ ...page(), view: lookFrom(page(), Number(view), 4) });
    else if (index !== undefined) { who = Number(index); picked = null; refresh(); canvas.focus({ preventScroll: true }); }
  };
  // One more person is picked, and in the picture: a close-up opens up to show them.
  function joined(next) {
    if (next === page()) return;
    who = next.people.length - 1;
    picked = null;
    commit(cutOff({ ...next, people: [next.people.at(-1)] }) ? fitted(next) : next);
  }
  $('#poAdd').onclick = () => joined(addPerson(page()));
  $('#poTwin').onclick = () => joined(addPerson(page(), person()));
  $('#poDrop').onclick = () => {
    if (page().people.length === 1) return;
    const gone = Math.min(who, page().people.length - 1);
    who = Math.max(0, gone - 1);
    picked = null;
    commit({ ...page(), people: page().people.filter((_, index) => index !== gone) });
  };
  $('.po-tools').onchange = e => {
    const { hand, guide } = e.target.dataset;
    const { body } = person();
    if (hand) commit(withBody(page(), { ...body, hands: body.hands.with(Number(hand), e.target.value) }));
    else if (guide === 'seat') commit(withBody(page(), { ...body, seat: e.target.checked })); // part of the pose: a starting pose brings its own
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
  // A picture with nobody in it (zoomed in on the gap between two limbs) is not sent: it would be all black.
  const empty = () => !anyoneShown(page()) && (toast('Nobody is in the picture. Choose Fit, then try again.', true), true);
  $('#poDownload').onclick = () => {
    if (empty()) return;
    draw(page());
    savePicture(`pose-${current + 1}.png`, canvas.toDataURL());
  };
  // The people go to a new sketch as simple bodies, where they are in this picture, to draw a setting around them.
  $('#poSketch').onclick = async () => {
    const marks = marksOf(page());
    if (!marks.length) return toast('Nobody is in the picture. Choose Fit, then try again.', true);
    $('#poSketch').disabled = true;
    try { await sketch(SKETCH_FRAME[page().frame], marks); }
    catch (err) { toast(err.message, true); }
    finally { $('#poSketch').disabled = false; }
  };
  useButton.onclick = async () => {
    if (empty()) return;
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
  // Which other person's body is under the pointer in the big picture, or -1: also when the picked person is in
  // front of them there. (Not in the side view: it is the picked person's, and the others stand across it.)
  function bodyUnder(e, port) {
    if (port !== 'main') return -1;
    const { cam, x, y, px } = pointer(e, port);
    const p = shown || page(), mine = Math.min(who, p.people.length - 1);
    const near = ([x1, y1, x2, y2, wide]) => {
      const dx = x2 - x1, dy = y2 - y1, t = clamp(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      return Math.hypot(x - x1 - dx * t, y - y1 - dy * t) <= wide / 2 + 5 * px;
    };
    const far = index => onPicture(cam, putter(p.people[index].place)(p.people[index].body.at))?.[2] ?? Infinity;
    const nearest = bodies(p, cam).flatMap((limbs, index) => (limbs.some(near) ? [index] : [])).sort((a, b) => far(a) - far(b))[0] ?? -1;
    return nearest === mine ? -1 : nearest;
  }
  // The spot on a person's floor under a place on the picture, or null when that looks above the horizon.
  function floorUnder(cam, x, y, height) {
    const a = cam.from, b = inRoom(cam, x, y, 1), down = b[1] - a[1];
    if (Math.abs(down) < 1e-6) return null;
    const t = (height - a[1]) / down;
    return t > 0 && t < 400 ? [a[0] + (b[0] - a[0]) * t, height, a[2] + (b[2] - a[2]) * t] : null;
  }
  // What the pose becomes when a part of the picked person is dragged to a spot on the picture.
  function dragged(from, part, cam, x, y, far) {
    const one = person(from);
    if (part === 'base') {
      const spot = floorUnder(cam, x, y, one.place.at[1]);
      if (!spot) return from;
      const s = solve(one.body), under = putter(one.place)(PARTS.base.at(s)); // the diamond sits under the hips
      return change(from, moved(one, { at: [one.place.at[0] + spot[0] - under[0], one.place.at[1], one.place.at[2] + spot[2] - under[2]] }));
    }
    const body = drag(one.body, part, unputter(one.place)(inRoom(cam, x, y, far)));
    return body === one.body ? from : withBody(from, body); // a dot that is only for picking: nothing to undo
  }
  root.onpointerdown = e => {
    const port = portOf(e.target);
    if (!port || gesture || e.button !== 0 || !e.isPrimary || !pages) return;
    const slide = port === 'main' && (sliding || e.shiftKey);
    const hits = slide ? [] : under(e, port);
    const { x, y } = pointer(e, port);
    e.target.setPointerCapture(e.pointerId);
    if (hits.length) {
      // Handles on top of each other (a hand on a hip): the first click takes the nearest, the next click the next one.
      const again = hits.findIndex(h => h.part === picked);
      const hit = again >= 0 && hits.length > 1 ? hits[again] : hits[0];
      gesture = { id: e.pointerId, port, part: hit.part, far: hit.spot[2], off: [hit.spot[0] - x, hit.spot[1] - y], from: page(), x, y, next: again >= 0 && hits.length > 1 ? hits[(again + 1) % hits.length].part : null, side: port === 'side' ? sideOf(page()) : null };
      picked = hit.part;
      refresh();
    } else if (port === 'main') {
      // The background turns the view. A click on another person's body picks them.
      gesture = { id: e.pointerId, port, view: page().view, slide, x, y, far: slide && depthAt(page(), camera(page()), x, y), pick: slide ? -1 : bodyUnder(e, port) }; // far: what is under the pointer stays there
      if (picked) { picked = null; refresh(); }
    } else e.target.releasePointerCapture(e.pointerId);
    canvas.focus({ preventScroll: true }); // the keyboard (Undo, the arrows) works after a drag in either view
  };
  function track(e) {
    const { cam, x, y, px } = pointer(e, gesture.port, gesture.from || page());
    const dx = x - gesture.x, dy = y - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 3 * px) return;
    gesture.moved = true;
    if (gesture.part) shown = dragged(gesture.from, gesture.part, cam, x + gesture.off[0], y + gesture.off[1], gesture.far);
    else {
      const [around, raised, zoom, across, upward, toward = 0] = gesture.view;
      const metres = (gesture.far || cam.reach) / cam.focal;
      const pan = n => Math.round(clamp(n, -PAN, PAN) * 1000) / 1000;
      shown = { ...page(), view: gesture.slide ? [around, raised, zoom, pan(across - dx * metres), pan(upward + dy * metres), toward]
        : lookFrom({ ...page(), view: gesture.view }, Math.round(around - dx / px * .45), clamp(Math.round(raised + dy / px * .3), -80, 80)) };
    }
    draw();
  }
  root.onpointermove = e => {
    if (gesture?.id === e.pointerId) return track(e);
    const port = portOf(e.target);
    if (!pages || gesture) return;
    if (sliding && port === 'main') { canvas.style.cursor = 'grab'; canvas.title = ''; if (hover) { hover = null; draw(); } return; }
    const hit = port && under(e, port)[0];
    const other = port && !hit ? bodyUnder(e, port) : -1;
    const now = hit ? { port, part: hit.part } : null;
    if (now?.part !== hover?.part || now?.port !== hover?.port) {
      hover = now;
      for (const [picture] of Object.values(ports)) { picture.style.cursor = hit && picture === e.target ? (FIXED.test(hit.part) ? 'pointer' : 'grab') : picture === canvas ? 'move' : 'default'; picture.title = ''; }
      if (hit) e.target.title = PARTS[hit.part].name;
      draw();
    }
    if (port && !hit) { e.target.style.cursor = other >= 0 ? 'pointer' : e.target === canvas ? 'move' : 'default'; e.target.title = other >= 0 ? `Person ${other + 1}: click to pick` : ''; }
  };
  root.onpointerup = e => {
    if (gesture?.id !== e.pointerId) return;
    const done = gesture, next = shown;
    gesture = null;
    if (done.moved && next && next !== done.from) (done.part ? commit : keepView)(next);
    else {
      shown = null;
      if (done.next) picked = done.next;
      if (done.pick >= 0) { who = done.pick; picked = null; }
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
    if ((!e.ctrlKey && !e.metaKey) || gesture) return;
    e.preventDefault();
    const { x, y } = pointer(e, 'main');
    keepView({ ...page(), view: zoomedAt(page(), page().view[2] * Math.exp(-e.deltaY / 300), x, y) }); // towards the pointer
  }, { passive: false });
  new ResizeObserver(() => { if (pages && !root.closest('.view:not(.active)')) draw(); }).observe($('.po-mat'));

  root.onkeydown = e => {
    if (dialog.open || !pages || gesture) return;
    const key = e.key.toLowerCase();
    if (e.target.matches('input:not([type=range], [type=checkbox])')) return; // typing: Ctrl+Z is the box's own
    if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
      e.preventDefault();
      if (key === 'y' || e.shiftKey) history(redo, undo);
      else history(undo, redo);
      return;
    }
    if (e.target !== canvas) return; // (a slider or a menu keeps its own arrow keys)
    const arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (key === 'escape') { picked = null; sliding = false; refresh(); }
    else if (['+', '=', '-', '_'].includes(key) && !e.ctrlKey && !e.metaKey) zoomTo(zoomOf(page()) * (key === '-' || key === '_' ? 1 / 1.1 : 1.1));
    else if (key === '0' && !e.ctrlKey && !e.metaKey) keepView(fitted(page()));
    else if (key === '[' || key === ']') {
      const at = PART_ORDER.indexOf(picked);
      picked = PART_ORDER[key === ']' ? (at + 1) % PART_ORDER.length : (Math.max(at, 0) + PART_ORDER.length - 1) % PART_ORDER.length];
      refresh();
    } else if (arrows[key] && picked) {
      const cam = camera(page());
      const spot = handles(page(), cam).find(h => h.part === picked)?.spot;
      if (!spot) return;
      const step = e.shiftKey ? 40 : 10;
      const next = dragged(page(), picked, cam, spot[0] + arrows[key][0] * step, spot[1] + arrows[key][1] * step, spot[2]);
      if (JSON.stringify(next) !== JSON.stringify(page())) commit(next);
    } else if (arrows[key]) {
      const cam = camera(page()), [dx, dy] = arrows[key], step = cam.H * .05 * cam.reach / cam.focal;
      const [around, raised, zoom, across, upward, toward = 0] = page().view, pan = n => Math.round(clamp(n, -PAN, PAN) * 1000) / 1000;
      keepView({ ...page(), view: [around, raised, zoom, pan(across + dx * step), pan(upward - dy * step), toward] });
    } else return;
    e.preventDefault();
  };
  return { open };
}
