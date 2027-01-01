// The Pose tab. The big canvas is always the finished PNG at its real size: stick figures on black, the way
// pose-control models see people. What is on that canvas is exactly what is sent: zoom in and only that part goes. What helps while posing (the floor, the seat, a faint body, the handles) is
// drawn on a second canvas on top, and is never sent.
import { FRAMES, FRAME_NAMES, HANDS, MOST_PEOPLE, PARTS, PAN, PART_ORDER, PLACE, PRESETS, SEAT, ZOOM, addPerson, anyoneShown, camera, cutOff, depthAt, drag, fitted, gripOf, held, inRoom, inWords, limbsSeen, lookFrom, marksOf, mirrored, moved, moves, newPose, onPicture, pageFromPhoto, paint, PINS, pinned, pivotOf, putter, ringsOf, setSlider, sliderValue, solve, startFrom, swing, swings, towards, turnedBy, unputter, upgraded, withPerson, zoomOf, zoomedAt, zoomedTo } from './pose-figure.js';
import { leftBehind, prepared, readPhoto, takesPhotos } from './from-photo.js';
import { earlierVersions, pageKeeper } from './page-keeper.js';
import { changeLine, openedIn } from './change-page.js';
import { answer, inspector } from './inspector.js';
import { zoomBar } from './zoom-bar.js';
import { addPosePicker, onPoseAccessChange, poseAllowed } from './pose-collections.js';

const SIDE = [520, 700]; // the side view's own picture, drawn small
const AXIS = ['X', 'Y', 'Z'];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
const LETTER = ['x', 'y', 'z'], RING = ['#f2596e', '#5bc267', '#5b96ff']; // red X, green Y, blue Z, as in Properties
const TIPS = {
  Wrist: 'Drag it to move the hand: the arm follows. The rings turn the hand.',
  Ankle: 'Drag it to move the foot: the leg follows.',
  Elbow: 'Drag to swing the forearm. The upper arm stays.', Knee: 'Drag to swing the lower leg. The thigh stays.',
  Shoulder: 'Drag to swing the whole arm.', Hip: 'Drag to swing the whole leg.',
  head: 'Drag to nod or tilt the head.', chest: 'Drag to bend the upper body. Arms and head go with it.',
  hips: 'Drag to crouch or rise: the feet stay. The rings turn the whole body.', base: 'Drag to move this person across the floor. The green ring turns them.',
};
const tipFor = part => TIPS[part] || TIPS[part.slice(1)];
const PIN_NAMES = { lWrist: 'Left hand', rWrist: 'Right hand', lAnkle: 'Left foot', rAnkle: 'Right foot' };
const LIMB_NAMES = { Shoulder: 'arm', Elbow: 'forearm', Wrist: 'hand', Hip: 'leg', Knee: 'lower leg', Ankle: 'foot' };
// What a part is called where you point at it: the bone you see there, not the joint's name.
const boneName = part => (LIMB_NAMES[part.slice(1)] ? `${part[0] === 'l' ? 'Left' : 'Right'} ${LIMB_NAMES[part.slice(1)]}` : PARTS[part].name);
const SKETCH_FRAME = { square: 'square', portrait: 'portrait2', tall: 'tall', landscape: 'landscape2', wide: 'wide' }; // Sketch's names for the same sizes

export function createPose(root, { api, toast, use, sketch, savePicture }) {
  root.innerHTML = `
    <header class="page-head sk-row">
      <div><h1>Pose</h1><p>Pose one person or several, then choose Use on Create to make a picture of them in that pose.</p></div>
      <div class="sk-row">
        <button class="btn" id="poPhoto" title="Turns the people in a photo into poses you can change. You can also drop or paste a photo here.">From a photo</button>
        <button class="btn" id="poDownload">↓ Download PNG</button>
        <button class="btn" id="poSketch" title="Makes a sketch with these people in it, so you can draw a room or a place around them. A sketch is a reference picture for models that take one. MOSS Image Pose follows the stick figures only.">Add a setting in Sketch →</button>
        <button class="btn primary" id="poUse">Use on Create →</button>
      </div>
    </header>
    <div class="sk-row sk-save"><span id="poStatus" role="status">Opening poses…</span><button class="btn small" id="poRetry" hidden>Try again</button></div>
    <div id="poEditor" hidden>
      <p id="poEmpty" hidden>Choose New to start a pose.</p>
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
              <small id="poSideNote"></small>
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
          <div id="poPart">
            <div class="sk-row po-part"><h2 id="poPartName">Properties</h2>
              <select id="poPick" aria-label="Body part"><option value="">Whole person</option>${PART_ORDER.filter(part => part !== 'base').map(part => `<option value="${part}">${boneName(part)}</option>`).join('')}</select></div>
            <p id="poPartNote"></p>
            <div id="poProps"></div>
            <button class="btn small" id="poStraighten" title="Turn this part back to straight">Straighten</button>
          </div>
          <div><h2>Keep in place</h2><p>These stay where they are when you move something else.</p>
            <div class="po-pair" id="poPins">${PINS.map(end => `<label><input type="checkbox" data-pin="${end}"> ${PIN_NAMES[end]}</label>`).join('')}</div>
          </div>
          <div><h2>Hands</h2>
            <div class="po-pair">${['Left', 'Right'].map((side, i) => `<label>${side} hand<select data-hand="${i}">${Object.entries(HANDS).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></label>`).join('')}</div>
          </div>
          <div><h2>Start with a pose</h2><p id="poPresetNote">Choosing one replaces this person’s pose.</p>
            <div class="sk-shapes po-presets">${Object.entries(PRESETS).map(([id, [name]]) => `<button class="btn small" data-preset="${id}">${name}</button>`).join('')}</div>
          </div>
          <div><h2>View</h2><p>Drag the background, or drag anywhere with the right mouse button, to turn your view. What you see in the picture is what is sent.</p>
            <div class="sk-three po-views"><button class="btn small" data-view="0">Front</button><button class="btn small" data-view="90">Side</button><button class="btn small" data-view="180">Back</button></div>
          </div>
          <div><h2>Guides</h2><p>Guides only: they are not in the picture.</p>
            <div class="po-pair"><label><input type="checkbox" data-guide="floor"> Show floor</label><label><input type="checkbox" data-guide="seat"> Show seat</label><label id="poTraceBox" hidden><input type="checkbox" id="poTrace" checked> Show photo</label></div>
          </div>
          <details><summary>Keyboard controls</summary><p id="poKeys">Focus the picture. Use [ and ] to pick a body part and the arrows to move it (Shift for bigger steps). Tab reaches the People buttons to pick someone else. Escape takes back a drag you are in the middle of, or lets go of a part or of Slide. + and − zoom, and 0 fits everyone. With no part picked, the arrows slide the picture. Ctrl and the mouse wheel (or a pinch) zoom where you point.</p></details>
        </aside>
      </div>
      <div class="sk-row sk-shelf"><h2>Your poses</h2>
        <button class="btn small" id="poNew">＋ New</button><button class="btn small" id="poCopy">Make a copy</button><button class="btn small" id="poEarlier">🕘 Earlier versions</button>
        <button class="btn small danger" id="poRemove">Delete pose</button>
      </div>
      <div id="poPages"></div>
    </div>
    <dialog id="poDialog" class="modal" aria-labelledby="poQuestion" data-not-assistant>
      <form method="dialog">
        <h2 id="poQuestion">Delete this pose?</h2><p id="poComesBack">You can bring it back from Earlier versions for up to 30 days.</p>
        <div class="sk-row"><button class="btn" type="button" id="poCancel">Cancel</button><button class="btn primary" value="ok">Delete</button></div>
      </form>
    </dialog>`;
  const $ = selector => root.querySelector(selector);
  const canvas = $('#poCanvas');
  const status = $('#poStatus');
  const useButton = $('#poUse');
  const changing = changeLine(root, useButton, () => inWords(page()));
  let pages, current, revision, loading = false, dirty = false, saving = false, sending = false;
  let who = 0, picked = null, sliding = false, hover = null, gesture = null, shown = null, oldServer = false;
  const undo = [], redo = [];
  let tracing = null; // the photo this pose came from
  const page = () => pages[current];
  // The picked person, and a page with them changed.
  const person = (p = page()) => p.people[Math.min(who, p.people.length - 1)];
  const change = (p, next) => withPerson(p, Math.min(who, p.people.length - 1), next);
  const withBody = (p, body) => change(p, { ...person(p), body });
  // The app page can be newer than the app that serves it, until Prompt Maker restarts: old poses are read here too.
  const take = book => { oldServer = !book.collections; return { ...book, pages: book.pages.map(upgraded) }; };

  const keeper = pageKeeper({
    kind: 'pose', what: 'Pose', toast: (...say) => toast(...say),
    get: () => (pages ? { pages, current } : null), read: async () => take(await api('/api/poses')), busy: () => Boolean(gesture), api,
    set(book) { // (another window saved first: its work and ours)
      const open = page();
      ({ pages, current, revision } = book);
      if (page() !== open) showPage(); else thumbnails();
    },
  });
  // Undo goes on where it was on this page.
  function resume() {
    const fill = had => { undo.splice(0, undo.length, ...had.undo); redo.splice(0, redo.length, ...had.redo); };
    const open = page();
    fill(keeper.stepsOf(open));
    if (!undo.length) keeper.storedSteps(open).then(had => { if (had && page() === open && !undo.length && !redo.length) { fill(had); refresh(); } });
  }
  function showPage() {
    // Keep the whole book for saving, including any pages this browser doesn't show.
    if (!poseAllowed(page())) {
      const available = pages.findIndex(poseAllowed);
      if (available !== -1) current = available;
    }
    gesture = picked = shown = hover = tracing = null;
    who = 0;
    const empty = !poseAllowed(page());
    $('.sk-work').hidden = empty;
    $('#poEmpty').hidden = !empty;
    for (const id of ['poDownload', 'poSketch', 'poCopy', 'poEarlier', 'poRemove', 'poUse']) $('#' + id).disabled = empty;
    thumbnails();
    if (empty) {
      for (const canvas of root.querySelectorAll('.sk-work canvas')) canvas.width = 0;
      $('#poWords').textContent = '';
      return;
    }
    resume();
    refresh();
  }

  // Keep just the latest pending edit while a write is on its way.
  async function save() {
    dirty = true;
    keeper.changed();
    if (saving) return;
    saving = true;
    $('#poRetry').hidden = true;
    status.textContent = 'Saving…';
    try {
      while (dirty) {
        dirty = false;
        const saved = await keeper.save(() => api('/api/poses', { method: 'PUT', body: { pages, current, revision } }));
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
      loading = $('#poEditor').inert = true;
      try {
        const book = await api('/api/poses');
        if (book.revision !== revision && !dirty && !saving) {
          const now = await keeper.opened(take(book));
          ({ pages, current, revision } = now);
          showPage();
          if (now.recovered) save();
        }
      } catch { /* the next save says so */ } finally { loading = $('#poEditor').inert = false; }
      return refresh();
    }
    loading = true;
    $('#poRetry').hidden = true;
    $('#poDownload').disabled = useButton.disabled = $('#poSketch').disabled = true;
    try {
      const book = await keeper.opened(take(await api('/api/poses')));
      ({ pages, current, revision } = book);
      $('#poEditor').hidden = false;
      $('#poDownload').disabled = useButton.disabled = $('#poSketch').disabled = false;
      status.textContent = 'Saves automatically';
      $('#poEarlier').hidden = $('#poComesBack').hidden = !keeper.able;
      showPage();
      if (book.recovered) save();
    } catch (err) {
      status.textContent = `Couldn’t open your poses. ${err.message}`;
      $('#poRetry').hidden = false;
    } finally { loading = false; }
  }
  $('#poRetry').onclick = () => (pages ? save() : open());

  function thumbnails() {
    $('#poPages').replaceChildren(...pages.map((p, index) => {
      if (!poseAllowed(p)) return null;
      const button = document.createElement('button');
      button.setAttribute('aria-label', `Pose ${index + 1}`);
      button.setAttribute('aria-pressed', index === current);
      const thumb = document.createElement('canvas');
      paint(thumb, p, 1 / 10);
      button.append(thumb);
      button.onclick = () => { if (index !== current && poseAllowed(p)) switchPage(index); };
      return button;
    }).filter(Boolean));
  }
  function switchPage(index) {
    current = index;
    keeper.name(pages);
    showPage();
    save();
    canvas.focus();
  }

  // An edit to the body can be undone. The view, the picture's shape and the guides change in place.
  function commit(next) {
    undo.push({ page: page(), whole: !cutOff(page()) });
    if (undo.length > 60) undo.shift();
    redo.length = 0;
    apply(next);
    keeper.noteSteps(page(), undo, redo);
  }
  function apply(next) {
    if (!poseAllowed(next)) return;
    pages[current] = next;
    shown = null;
    paint($('#poPages [aria-pressed=true] canvas'), next, 1 / 10);
    refresh();
    save();
  }
  function history(from, to) {
    if (!from.length || gesture) return;
    const { page: back, whole, all = false } = from.pop(); // all: an earlier version was brought back, with its shape and view
    to.push({ page: page(), whole: !cutOff(page()), all });
    const { frame, view, floor } = page();
    // The people come back and where you look from stays. When everyone was whole in the picture before the change
    // and is whole now, they are whole again after it is taken back: a standing person in a sitting person's
    // view has no head. A close-up chosen on purpose stays a close-up.
    const next = all ? { ...back, id: page().id } : { ...back, id: page().id, frame, view, floor };
    if (!next.people[who]) { who = next.people.length - 1; picked = null; }
    apply(!all && whole && !cutOff(page()) && cutOff(next) ? fitted(next) : next);
    keeper.noteSteps(page(), undo, redo);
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
  // Each person's body in a view: its limbs on the picture, the farthest first, each with the part it belongs to.
  const bodies = (p, cam) => p.people.map(one => limbsSeen(one.body, cam, putter(one.place)));
  // The turn rings of the picked part, each as points on the picture (near: on the side that faces you).
  const RADIUS = { mouse: 54, touch: 66 };
  function rings(p, cam, px) {
    if (!picked || port2(cam)) return [];
    const one = person(p), put = putter(one.place), middle = put(pivotOf(one.body, picked)), seen = onPicture(cam, middle);
    if (!seen) return [];
    const wide = RADIUS[coarse() ? 'touch' : 'mouse'] * px * seen[2] / cam.focal; // the same size on screen at any zoom
    const zero = put([0, 0, 0]), way = v => { const w = put(v).map((n, i) => n - zero[i]), l = Math.hypot(...w); return w.map(n => n / l); };
    return ringsOf(one.body, picked).map(({ axis, along, name, sign }) => {
      const up = way(along), low = Math.abs(up[1]) < .9 ? [0, 1, 0] : [1, 0, 0];
      const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], one1 = v => { const l = Math.hypot(...v); return v.map(n => n / l); };
      const u = one1(cross(up, low)), v = cross(up, u);
      const points = Array.from({ length: 61 }, (_, i) => {
        const a = i * Math.PI / 30, spot = middle.map((n, k) => n + wide * (u[k] * Math.cos(a) + v[k] * Math.sin(a))), on = onPicture(cam, spot);
        return on && [on[0], on[1], on[2] <= seen[2] + wide * .02];
      });
      return { axis, name, sign, up, u, v, middle, wide, points };
    });
  }
  const port2 = cam => cam.W === SIDE[0] && cam.H === SIDE[1]; // the side view has no rings
  const coarse = () => matchMedia('(pointer: coarse)').matches;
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
    const traced = tracing && tracing.frame === p.frame && tracing.view === p.view.join();
    if (port === 'main') $('#poTraceBox').hidden = !traced;
    if (traced && port === 'main' && $('#poTrace').checked) { // the photo covers the picture, its middle in the middle
      const { width: w, height: h } = tracing.photo, by = Math.max(cam.W / w, cam.H / h);
      ctx.globalAlpha = .42; ctx.drawImage(tracing.photo, (cam.W - w * by) / 2, (cam.H - h * by) / 2, w * by, h * by); ctx.globalAlpha = 1;
    }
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
    // A body for everyone, so it shows which way they face and what is in front. The picked person's is brighter, and
    // what a drag would move is lit up before anything moves.
    const target = gesture?.part || (hover?.port === port && hover.part) || picked, lit = new Set(target ? moves(target) : []);
    bodies(p, cam).forEach((limbs, index) => {
      for (const { limb: [x1, y1, x2, y2, wide], part } of limbs) {
        const on = index === mine && lit.has(part);
        const paintLimb = (colour, extra) => {
          ctx.strokeStyle = ctx.fillStyle = colour;
          ctx.beginPath();
          if (x1 === x2 && y1 === y2) { ctx.arc(x1, y1, wide / 2 + extra, 0, Math.PI * 2); ctx.fill(); return; }
          ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineWidth = Math.max(wide + 2 * extra, 2 * px); ctx.stroke();
        };
        paintLimb('rgba(0,0,0,.3)', 1.2 * px); // an edge, so an arm shows in front of the body
        paintLimb(on ? 'rgba(74,152,255,.34)' : index === mine ? 'rgba(215,222,230,.2)' : 'rgba(150,200,255,.12)', 0);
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
    // The rings of the picked part: the far half is faint. While one is dragged it is alone, with its angle.
    const shownRings = port === 'main' && (!gesture || gesture.ring || !gesture.part) ? rings(p, cam, px) : [];
    for (const ring of shownRings) {
      if (gesture?.ring && gesture.ring.axis !== ring.axis) continue;
      const over = gesture?.ring || (hover?.port === port && hover.ring === ring.axis);
      for (const near of [false, true]) {
        ctx.beginPath();
        ring.points.forEach((b, i) => { const a = ring.points[i - 1]; if (a && b && b[2] === near) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } });
        ctx.globalAlpha = near ? 1 : .28; ctx.lineWidth = (over ? 4.5 : 2.5) * px; ctx.strokeStyle = RING[ring.axis]; ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // The handles of the picked person: nearer ones are bigger. In the side view only the picked part has one.
    const all = handles(p, cam).filter(h => port === 'main' || h.part === picked);
    const far = all.reduce((sum, h) => sum + h.spot[2], 0) / Math.max(all.length, 1);
    for (const h of all.toSorted((a, b) => b.spot[2] - a.spot[2])) {
      const on = picked === h.part, over = hover?.port === port && hover.part === h.part;
      if (gesture?.part && !on) continue; // only what moves is marked while it moves
      const r = clamp(6 * far / h.spot[2], 4.5, 9) * px * (on ? 1.4 : over ? 1.3 : 1);
      ctx.beginPath();
      if (h.part === 'base') { ctx.moveTo(h.spot[0], h.spot[1] - r * 1.3); ctx.lineTo(h.spot[0] + r * 1.3, h.spot[1]); ctx.lineTo(h.spot[0], h.spot[1] + r * 1.3); ctx.lineTo(h.spot[0] - r * 1.3, h.spot[1]); ctx.closePath(); }
      else if (person(p).body.pins?.includes(h.part)) ctx.rect(h.spot[0] - r, h.spot[1] - r, 2 * r, 2 * r); // kept in place: a square
      else ctx.arc(h.spot[0], h.spot[1], r, 0, Math.PI * 2);
      ctx.fillStyle = on ? '#2f8cff' : person(p).body.pins?.includes(h.part) ? '#ffb020' : over ? '#fff' : 'rgba(255,255,255,.82)';
      ctx.fill();
      ctx.lineWidth = (on ? 2.5 : 1.5) * px; ctx.strokeStyle = on ? '#fff' : 'rgba(0,0,0,.7)'; ctx.stroke();
    }
    // Its name, where you point, or the angle while a ring is dragged.
    const says = gesture?.ring ? `${gesture.ring.name} ${gesture.ring.by * gesture.ring.sign > 0 ? '+' : ''}${Math.round(gesture.ring.by * gesture.ring.sign) + 0}°` : !gesture && hover?.port === port && port === 'main' ? hover.says : '';
    if (says) {
      const at = gesture?.ring ? gesture.now : hover.at;
      ctx.font = `600 ${12 * px}px sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const w = ctx.measureText(says).width + 14 * px, x = clamp(at[0] + 14 * px, 0, cam.W - w), y = clamp(at[1] - 20 * px, 12 * px, cam.H - 12 * px);
      ctx.fillStyle = 'rgba(12,16,20,.88)'; ctx.beginPath(); ctx.roundRect(x, y - 11 * px, w, 22 * px, 6 * px); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(says, x + 7 * px, y);
    }
  }
  function draw(p = shown || page()) {
    if (!poseAllowed(p)) return;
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
    $('#poTip').textContent = picked ? `${boneName(picked)}. ${tipFor(picked)}` : note || 'Click a body part to pick it, then drag it. Nothing else is picked by accident. Drag the background to turn your view.';
    if (sliding) $('#poTip').textContent = 'Drag to slide the picture. Choose Slide again to go back to posing.';
    $('#poNote').textContent = picked ? note : '';
    $('#poWords').textContent = inWords(p);
    $('#poSideNote').textContent = picked ? 'Drag the dot here to move it nearer or farther.' : 'Pick a body part, then move it nearer or farther here.';
    properties(p);
  }
  // Properties: the picked part's turns, and always the person. Both are worked out from what is drawn, so the numbers
  // follow a drag, and a number dragged there moves the figure.
  const props = inspector($('#poProps'));
  function properties(p) {
    const { body, place } = person(p), sections = [], part = picked;
    if (part && part !== 'base' && PARTS[part].sliders) {
      const rows = PARTS[part].sliders.map(([name, low, high, axis, , lo, hi], i) => ({ id: name, label: name, title: `${name}: from ${low} to ${high}. Drag left or right to change it`, fields: [{ axis: LETTER[axis], name, value: sliderValue(body, part, i), reset: 0, min: lo, max: hi, step: 1, unit: '°', bar: true }] }));
      if (part === 'hips') rows.push({ id: 'height', label: 'Up / down', fields: [{ axis: 'y', name: 'Hips up or down', value: body.at[1] * 100, reset: 97, min: 0, max: 220, step: 1, unit: 'cm' }] });
      sections.push({ id: 'turn', title: 'Turn', rows });
    }
    const most = PLACE.far * 100, spot = (axis, i, name, min = -most) => ({ axis, name, value: place.at[i] * 100, reset: 0, min, max: i === 1 ? 300 : most, step: 1, unit: 'cm' });
    sections.push({ id: 'person', title: p.people.length > 1 ? `Person ${Math.min(who, p.people.length - 1) + 1}` : 'Person', rows: [
      { id: 'position', label: 'Position', title: 'X is left and right, Y is up from the floor, Z is near and far', fields: [spot('x', 0, 'Left or right'), spot('y', 1, 'Up from the floor', 0), spot('z', 2, 'Near or far')] },
      { id: 'facing', label: 'Facing', fields: [{ axis: 'y', name: 'Facing', value: place.turn, reset: 0, min: -180, max: 180, step: 1, unit: '°' }] },
      { id: 'height', label: 'Height', fields: [{ name: 'Height', value: place.size * 100, reset: 100, min: PLACE.size[0] * 100, max: PLACE.size[1] * 100, step: 1, unit: '%', bar: true }] },
    ] });
    props.show(sections, asked, text => toast(text));
    // One number of a person changed.
    function set(q, section, row, index, edit) {
      const field = sections.find(s => s.id === section).rows.find(r => r.id === row).fields[index], n = start => answer(edit, start, field);
      if (section === 'turn') {
        const i = PARTS[part].sliders.findIndex(([name]) => name === row);
        if (i >= 0) return { ...q, body: held(q.body, setSlider(q.body, part, i, n(sliderValue(q.body, part, i)))) };
        const next = drag(q.body, 'hips', q.body.at.with(1, n(q.body.at[1] * 100) / 100)); // (the feet stay, as when it is dragged)
        return { ...q, body: held(q.body, next) };
      }
      if (row === 'position') return moved(q, { at: q.place.at.with(index, n(q.place.at[index] * 100) / 100) });
      return row === 'facing' ? moved(q, { turn: n(q.place.turn) }) : moved(q, { size: n(q.place.size * 100) / 100 });
    }
    function asked(edit) {
      if (gesture) return;
      const from = page();
      if (edit.phase === 'cancel') { shown = null; return draw(); }
      const next = change(from, edit.set
        ? edit.set.reduce((q, { row, index, value }) => set(q, edit.section, row, index, { value, by: null, times: null }), person(from))
        : set(person(from), edit.section, edit.row, edit.index, edit));
      if (edit.phase === 'live') { shown = next; return draw(); }
      shown = null;
      if (JSON.stringify(next) === JSON.stringify(from)) draw(); else commit(next);
    }
  }
  function refresh() {
    const p = page();
    if (!poseAllowed(p)) return;
    draw();
    $('#poPick').value = picked && picked !== 'base' ? picked : '';
    $('#poPartNote').textContent = !picked || picked === 'base' ? 'Click a body part in the picture, or choose one here. Drag a name or a letter sideways to change its number.' : PARTS[picked].sliders ? 'Left and right are the person’s own.' : 'Drag it in the picture. The leg and lower leg have the exact turns.';
    $('#poStraighten').hidden = !picked || picked === 'base' || !person(p).body.turn[picked];
    for (const box of root.querySelectorAll('[data-pin]')) box.checked = Boolean(person(p).body.pins?.includes(box.dataset.pin));
    $('#poFrame').value = p.frame;
    bar.show(zoomOf(p));
    bar.slide(sliding);
    $('#poSize').textContent = `${canvas.width} × ${canvas.height}`;
    $('#poUndo').disabled = !undo.length;
    $('#poRedo').disabled = !redo.length;
    $('#poRemove').disabled = $('#poPages').childElementCount === 1;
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
    if (picked && body.turn[picked]) commit(withBody(page(), held(body, { ...body, turn: { ...body.turn, [picked]: [0, 0, 0] } })));
  };
  $('#poPick').onchange = () => { if (!gesture) { picked = $('#poPick').value || null; refresh(); } };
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
    const { hand, guide, pin } = e.target.dataset;
    const { body } = person();
    if (pin) return commit(withBody(page(), pinned(body, pin, e.target.checked)));
    if (hand) commit(withBody(page(), { ...body, hands: body.hands.with(Number(hand), e.target.value) }));
    else if (guide === 'seat') commit(withBody(page(), { ...body, seat: e.target.checked })); // part of the pose: a starting pose brings its own
    else if (guide) keepView({ ...page(), [guide]: e.target.checked });
  };
  function newPage(copy) {
    if (pages.length >= 100) return toast('Delete a pose first to make room for another.', true);
    pages.push(copy ? page() : newPose(poseAllowed(page()) ? page().frame : 'portrait'));
    switchPage(pages.length - 1);
  }
  addPosePicker({
    after: $('#poPhoto'), id: 'poAdult', toast,
    hint: () => 'Choose a pose to open a new copy. You can move each person separately.',
    use(made) {
      if (!pages || gesture || loading) return;
      if (oldServer) return toast('Restart Prompt Maker in Settings → Services to use these poses.', true);
      if (pages.length >= 100) return toast('Delete a pose first to make room for another.', true);
      pages.push(made);
      switchPage(pages.length - 1);
    },
  });
  // A photo becomes a new pose: everyone in it, as they stood, seen from where the photo was taken. The photo shows
  // faintly behind them until the view changes, to compare. It is never part of the picture, and is not kept.
  let reading = false;
  async function fromPhoto(file) {
    if (reading || !pages || gesture) return;
    if (pages.length >= 100) return toast('Delete a pose first to make room for another.', true);
    reading = $('#poPhoto').disabled = true;
    $('#poPhoto').textContent = 'Reading the photo…';
    try {
      const photo = await prepared(file), seen = await readPhoto(api, photo);
      if (!seen) return;
      const made = seen.people.length && pageFromPhoto(seen.people, photo.size, page().floor);
      if (!made) return toast(`No people were found in that photo. Try one where they are bigger and easier to see.${leftBehind(seen)}`, true);
      while (gesture) await new Promise(r => setTimeout(r, 60)); // a drag under way belongs to the pose it began on
      if (pages.length >= 100) return toast('Delete a pose first to make room for another.', true);
      pages.push(made);
      switchPage(pages.length - 1);
      tracing = { photo: photo.canvas, frame: made.frame, view: made.view.join() };
      refresh();
      toast(seen.crowd > made.people.length ? `The ${made.people.length} biggest of ${seen.crowd} people in your photo.${seen.crowd > MOST_PEOPLE ? ` A pose holds up to ${MOST_PEOPLE}; 3D scene holds more.` : ''}` : made.people.length > 1 ? `${made.people.length} people from your photo. Click a body part to change it.` : 'The pose from your photo. Click a body part to change it.');
      if (seen.kept) toast(leftBehind(seen).trim(), true);
    } catch (err) { toast(err.message, true); }
    finally { reading = $('#poPhoto').disabled = false; $('#poPhoto').textContent = 'From a photo'; }
  }
  takesPhotos(root, { button: $('#poPhoto'), words: 'Drop a photo to get the poses in it', onPhoto: fromPhoto, toast });
  $('#poTrace').onchange = () => draw();
  const clearVersions = earlierVersions({
    button: $('#poEarlier'), kind: 'pose', one: 'pose', api, toast, pages: () => pages, page, allowed: poseAllowed,
    paint: (el, p) => paint(el, upgraded(p), 1 / 7),
    back(p, deleted) {
      if (!deleted) { who = 0; picked = null; commit(upgraded(p)); undo.at(-1).all = true; return; }
      if (pages.length >= 100) throw new Error('Delete a pose first to make room for this one.');
      pages.push(upgraded(p));
      switchPage(pages.length - 1);
    },
  });
  $('#poNew').onclick = () => newPage(false);
  $('#poCopy').onclick = () => newPage(true);
  const dialog = $('#poDialog');
  onPoseAccessChange(() => {
    clearVersions();
    if (!pages) return;
    if (dialog.open) dialog.close('cancel');
    if (!poseAllowed(page())) changing.end();
    if (!poseAllowed(page()) || $('.sk-work').hidden) showPage();
    else { thumbnails(); refresh(); }
  });
  $('#poCancel').onclick = () => dialog.close();
  $('#poRemove').onclick = () => {
    dialog.returnValue = '';
    dialog.onclose = () => {
      if (dialog.returnValue !== 'ok') return;
      keeper.leaving(page());
      pages.splice(current, 1);
      switchPage(Math.min(current, pages.length - 1));
    };
    dialog.showModal();
    $('#poCancel').focus();
  };
  // A picture with nobody in it (zoomed in on the gap between two limbs) is not sent: it would be all black.
  const empty = () => !poseAllowed(page()) || (!anyoneShown(page()) && (toast('Nobody is in the picture. Choose Fit, then try again.', true), true));
  $('#poDownload').onclick = () => {
    if (empty()) return;
    draw(page());
    savePicture(`pose-${current + 1}.png`, canvas.toDataURL());
  };
  // The people go to a new sketch as simple bodies, where they are in this picture, to draw a setting around them.
  $('#poSketch').onclick = async () => {
    if (!poseAllowed(page())) return;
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
    const words = $('#poSay').checked ? inWords(page()) : '';
    const source = { kind: 'pose', page: page(), ...(words && { words }) };
    try {
      if (changing.make) await changing.make(canvas.toDataURL(), source, canvas.width / canvas.height);
      else await use(canvas.toDataURL(), canvas.width / canvas.height, source);
    }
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
  // What is under the pointer: the one answer for pointing and for pressing, so what lights up is what you get.
  //   { ring } a turn ring of the picked part      { part, own: true } the picked part itself: a drag moves it
  //   { part } another part: a press picks it       { person } someone else: a press picks them       null: the background
  function under(e, port) {
    const { cam, x, y, px } = pointer(e, port);
    const p = shown || page(), mine = Math.min(who, p.people.length - 1), finger = e.pointerType === 'touch';
    const at = [x, y], off = h => Math.hypot(h.spot[0] - x, h.spot[1] - y);
    const all = handles(p, cam), own = picked && all.find(h => h.part === picked);
    if (own && off(own) <= (finger ? 24 : 12) * px) return { part: picked, own: true, at, says: boneName(picked) };
    if (port !== 'main') return null; // the side view moves the picked part, and nothing else
    let ring = null;
    for (const one of rings(p, cam, px)) one.points.forEach((b, i) => {
      const a = one.points[i - 1];
      if (!a || !b) return;
      const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      const gap = Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) + (b[2] ? 0 : 3 * px); // the near half first
      if (gap <= (finger ? 14 : 7) * px && (!ring || gap < ring.gap)) ring = { gap, one };
    });
    if (ring) return { ring: ring.one, at, says: ring.one.name };
    const dot = all.filter(h => off(h) <= (finger ? 18 : 9) * px).sort((a, b) => off(a) - off(b) || a.spot[2] - b.spot[2])[0];
    if (dot) return { part: dot.part, at, says: boneName(dot.part) };
    // The body itself: the limb in front, and of several under the pointer the picked one keeps the drag.
    const hits = bodies(p, cam).flatMap((limbs, index) => limbs.filter(({ limb: [x1, y1, x2, y2, wide] }) => {
      const dx = x2 - x1, dy = y2 - y1, t = clamp(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      return Math.hypot(x - x1 - dx * t, y - y1 - dy * t) <= wide / 2 + (finger ? 8 : 3) * px;
    }).map(({ part, far }) => ({ index, part, far }))).sort((a, b) => a.far - b.far);
    if (!hits.length) return null;
    if (hits.some(h => h.index === mine && h.part === picked)) return { part: picked, own: true, at, says: boneName(picked) };
    const front = hits[0];
    return front.index === mine ? { part: front.part, at, says: boneName(front.part) } : { person: front.index, at, says: `Person ${front.index + 1}` };
  }
  // The spot on a person's floor under a place on the picture, or null when that looks above the horizon.
  function floorUnder(cam, x, y, height) {
    const a = cam.from, b = inRoom(cam, x, y, 1), down = b[1] - a[1];
    if (Math.abs(down) < 1e-6) return null;
    const t = (height - a[1]) / down;
    return t > 0 && t < 400 ? [a[0] + (b[0] - a[0]) * t, height, a[2] + (b[2] - a[2]) * t] : null;
  }
  // Where a part is held while it is dragged: on the picture, and which side of its joint it is on.
  function grip(p, part, cam) {
    const one = person(p), spot = onPicture(cam, putter(one.place)(gripOf(one.body, part)));
    return spot && { spot, near: swings(part) && towards(one, part, cam) };
  }
  // What the pose becomes when a part of the picked person is dragged to a spot on the picture: a hand or a foot is
  // put there, any other part swings its own bone. What is kept in place goes back to where it was.
  function dragged(from, part, cam, x, y, { spot: [, , far], near }) {
    const one = person(from);
    if (part === 'base') {
      const spot = floorUnder(cam, x, y, one.place.at[1]);
      if (!spot) return from;
      const s = solve(one.body), under = putter(one.place)(PARTS.base.at(s)); // the diamond sits under the hips
      return change(from, moved(one, { at: [one.place.at[0] + spot[0] - under[0], one.place.at[1], one.place.at[2] + spot[2] - under[2]] }));
    }
    const body = swings(part) ? swing(one, part, cam, x, y, near) : drag(one.body, part, unputter(one.place)(inRoom(cam, x, y, far)));
    return withBody(from, held(one.body, body, part));
  }
  // How far round a ring the pointer is, in degrees. A ring seen from its edge follows the pointer along it instead.
  function ringAngle(ring, cam, x, y) {
    const to = inRoom(cam, x, y, 1), ray = to.map((n, i) => n - cam.from[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const t = dot(ring.middle.map((n, i) => n - cam.from[i]), ring.up) / dot(ray, ring.up), spot = cam.from.map((n, i) => n + ray[i] * t - ring.middle[i]);
    return Math.atan2(dot(spot, ring.v), dot(spot, ring.u)) * 180 / Math.PI;
  }
  function takeRing(ring, cam, x, y) {
    const middle = onPicture(cam, ring.middle), facing = Math.abs(ring.middle.reduce((sum, n, i) => sum + (n - cam.from[i]) * ring.up[i], 0)) / middle[2];
    const taken = { ...ring, by: 0, flat: facing > .3 };
    if (taken.flat) taken.last = ringAngle(ring, cam, x, y);
    else { // which way the ring runs on the picture where it was taken, and how many pixels a degree is there
      let best = 0;
      ring.points.forEach((q, i) => { if (q?.[2] && i < 60 && (!ring.points[best]?.[2] || Math.hypot(q[0] - x, q[1] - y) < Math.hypot(ring.points[best][0] - x, ring.points[best][1] - y))) best = i; });
      const a = ring.points[best], b = ring.points[best + 1] || a, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      taken.way = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      taken.degree = ring.wide * cam.focal / middle[2] * Math.PI / 180;
      taken.last = x * taken.way[0] + y * taken.way[1];
    }
    return taken;
  }
  function turnRing(ring, cam, x, y, steps) {
    const now = ring.flat ? ringAngle(ring, cam, x, y) : x * ring.way[0] + y * ring.way[1];
    let by = ring.flat ? now - ring.last : (now - ring.last) / ring.degree;
    if (ring.flat) by -= 360 * Math.round(by / 360);
    ring.last = now;
    ring.free = (ring.free || 0) + by;
    ring.by = steps ? Math.round(ring.free / 15) * 15 : ring.free;
  }
  const START = 4; // how far a press moves, in screen pixels, before it is a drag
  root.onpointerdown = e => {
    const port = portOf(e.target);
    if (!port || gesture || !e.isPrimary || !pages || (e.button !== 0 && e.button !== 2)) return;
    const look = e.button === 2; // the right button turns the view, whatever is under it
    if (look && port !== 'main') return;
    const hit = look || (port === 'main' && sliding) ? null : under(e, port);
    const slide = port === 'main' && !look && (sliding || (e.shiftKey && !hit?.ring));
    const { x, y, cam } = pointer(e, port);
    const base = { id: e.pointerId, port, x, y, now: [x, y] };
    canvas.focus({ preventScroll: true }); // the keyboard (Undo, the arrows) works after a drag in either view
    if (hit?.ring && !slide) gesture = { ...base, part: picked, ring: takeRing(hit.ring, cam, x, y), from: page() };
    else if (hit?.own && !slide) {
      const hold = grip(page(), picked, cam);
      if (!hold) return;
      gesture = { ...base, part: picked, hold, off: [hold.spot[0] - x, hold.spot[1] - y], from: page(), side: port === 'side' ? sideOf(page()) : null };
    } else if (hit && !slide) {
      // Something that was not picked: this press only picks it. Moving it takes a press of its own, so nothing
      // moves that you did not mean to.
      if (hit.part) picked = hit.part;
      else { who = hit.person; picked = null; }
      gesture = { ...base, still: true };
      refresh();
    } else if (port === 'main') gesture = { ...base, view: page().view, slide, far: slide && depthAt(page(), camera(page()), x, y), clear: !look && !slide };
    else return;
    e.target.setPointerCapture(e.pointerId);
    if (!gesture.still) draw();
  };
  canvas.oncontextmenu = e => e.preventDefault();
  function track(e) {
    const { cam, x, y, px } = pointer(e, gesture.port, gesture.from || page());
    const dx = x - gesture.x, dy = y - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < START * px) return;
    gesture.moved = true;
    gesture.now = [x, y];
    if (gesture.still) { $('#poTip').textContent = `${picked ? boneName(picked) : `Person ${who + 1}`} is picked. Let go, then drag it to move it.`; return; }
    if (gesture.ring) {
      const { ring, from, part } = gesture, one = person(from);
      turnRing(ring, cam, x, y, e.shiftKey);
      shown = part === 'base' ? change(from, moved(one, { turn: one.place.turn + ring.by })) : withBody(from, held(one.body, turnedBy(one.body, part, ring.axis, ring.by)));
    } else if (gesture.part) shown = dragged(gesture.from, gesture.part, cam, x + gesture.off[0], y + gesture.off[1], gesture.hold);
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
    const hit = port && !(sliding && port === 'main') ? under(e, port) : null;
    if (port) e.target.style.cursor = sliding && port === 'main' ? 'grab' : hit?.ring || hit?.own ? 'grab' : hit ? 'pointer' : port === 'main' ? 'move' : 'default';
    const now = hit ? { port, part: hit.ring ? null : hit.part, ring: hit.ring?.axis, person: hit.person, says: hit.says, at: hit.at } : null;
    if (now || hover) { hover = now; draw(); }
  };
  root.onpointerup = e => {
    if (gesture?.id !== e.pointerId) return;
    const done = gesture, next = shown;
    gesture = null;
    if (done.moved && next && next !== done.from) {
      if (done.part && JSON.stringify(next) !== JSON.stringify(done.from)) commit(next);
      else if (done.part) { shown = null; refresh(); }
      else keepView(next);
      return;
    }
    shown = null;
    if (done.clear && !done.moved) picked = null; // a click on the background lets go of what was picked; turning the view keeps it
    refresh();
  };
  function giveUp() { gesture = shown = null; refresh(); }
  root.onlostpointercapture = root.onpointercancel = e => { if (gesture?.id === e.pointerId) giveUp(); };
  root.onpointerleave = () => { if (hover) { hover = null; if (pages && !gesture) draw(); } };
  canvas.addEventListener('wheel', e => { // pinch, or Ctrl + wheel: the plain wheel still scrolls the page
    if ((!e.ctrlKey && !e.metaKey) || gesture) return;
    e.preventDefault();
    const { x, y } = pointer(e, 'main');
    keepView({ ...page(), view: zoomedAt(page(), page().view[2] * Math.exp(-e.deltaY / 300), x, y) }); // towards the pointer
  }, { passive: false });
  new ResizeObserver(() => { if (pages && !root.closest('.view:not(.active)')) draw(); }).observe($('.po-mat'));

  root.onkeydown = e => {
    if (dialog.open || !pages || !poseAllowed(page())) return;
    const key = e.key.toLowerCase();
    if (gesture) { if (key === 'escape') { e.preventDefault(); giveUp(); } return; } // a drag is taken back
    if (e.target.matches('textarea, input:not([type=range], [type=checkbox])')) return; // typing: Ctrl+Z is the box's own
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
      const hold = grip(page(), picked, cam);
      if (!hold) return;
      const { spot } = hold, step = e.shiftKey ? 40 : 10;
      const next = dragged(page(), picked, cam, spot[0] + arrows[key][0] * step, spot[1] + arrows[key][1] * step, hold);
      if (JSON.stringify(next) !== JSON.stringify(page())) commit(next);
    } else if (arrows[key]) {
      const cam = camera(page()), [dx, dy] = arrows[key], step = cam.H * .05 * cam.reach / cam.focal;
      const [around, raised, zoom, across, upward, toward = 0] = page().view, pan = n => Math.round(clamp(n, -PAN, PAN) * 1000) / 1000;
      keepView({ ...page(), view: [around, raised, zoom, pan(across + dx * step), pan(upward - dy * step), toward] });
    } else return;
    e.preventDefault();
  };
  // A copy of the pose behind a picture, to change it.
  async function openPage(made, { change = null, still = () => true } = {}) {
    await open();
    for (let i = 0; loading && i < 200; i++) await new Promise(r => setTimeout(r, 50));
    if (!pages) throw new Error('Couldn’t open your poses. Open Pose and try again.');
    if (!still()) return;
    if (!poseAllowed(made)) throw new Error('This pose is hidden in this browser.');
    const index = openedIn(pages, upgraded(made), 100, 'poses');
    if (index !== current) switchPage(index);
    changing.start(change);
  }
  return { open, openPage, leave: changing.end };
}
