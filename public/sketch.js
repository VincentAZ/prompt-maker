// The Sketch page. The canvas is always the finished PNG at its real size: what is on it is what is sent. The grid,
// the frame round what you picked and the brush's circle live outside it.
//   sketch-marks.js    what a sketch is made of, and the sums on it
//   sketch-paint.js    draws it
//   sketch-fill.js     finds the area the bucket fills
//   sketch-pictures.js the pictures brought in
//   sketch-panels.js   Colour and Layers
//   sketch-photo.js    a photo turned into pen lines
import { PRESETS, figuresOf, markOf, startingBody, upgraded } from './pose-figure.js';
import { poseAllowed, onPoseAccessChange, visiblePage } from './pose-collections.js';
import { zoomBar } from './zoom-bar.js';
import * as M from './sketch-marks.js';
import { easel, paint, paintLayer, paintPerson, pointsOf, rubBounds, touches, vanished } from './sketch-paint.js';
import { area, placeFor, resized, traced } from './sketch-fill.js';
import { pictureShelf } from './sketch-pictures.js';
import { earlierVersions, pageKeeper } from './page-keeper.js';
import { changeLine, openedIn, whenSaved } from './change-page.js';
import { colourPanel, layersPanel } from './sketch-panels.js';
import { asMarks, findLines } from './sketch-photo.js';
import { prepared, takesPhotos } from './from-photo.js';

const { FRAMES, INKS, BRUSHES, SHAPES, MOST, WHOLE, clamp, tidy, isSegment, isClosed, layersOf, layerOf } = M;
const frameNames = { square: 'Square', portrait: 'Portrait', landscape: 'Landscape', tall: 'Tall', wide: 'Wide', portrait2: 'Portrait 2:3', landscape2: 'Landscape 3:2' };
const fromPose = ['portrait2', 'landscape2']; // offered only on a sketch that has one, or has people in it
const ZOOM = [.5, 12];
const STEPS = 200; // of Undo

// name, key, icon
const tools = {
  select: ['Select', 'V', 'M5 3l15 10-7 1-3 7z'],
  pen: ['Pen', 'P', 'M3 16c2-9 6-10 7-4s3 6 5 1 3-6 6-4M3 21h18'],
  pencil: ['Pencil', 'N', 'M4 20l1.5-5.5L16 4l4 4L9.500 18.500zM5.500 14.500l4 4M4 20l2.500-.7'],
  marker: ['Marker', 'M', 'M9 15l-3-3L15 3l6 6-9 9zM6 12l-2 5 3 3 5-2M3 21h5'],
  soft: ['Soft brush', 'B', 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6M12 1.500v.01M12 22.500v.01M1.500 12h.01M22.500 12h.01M4.600 4.600h.01M19.400 4.600h.01M4.600 19.400h.01M19.400 19.400h.01'],
  eraser: ['Eraser', 'E', 'M8 20l-5-5L14 4l6 6-10 10zM9 9l6 6M8 20h13'],
  pour: ['Fill an area', 'F', 'M5 11l7-7 8 8-7 7a2 2 0 0 1-3 0l-5-5a2 2 0 0 1 0-3zM5 12h14M9 1l4 4M21 15s2 2.500 2 4a2 2 0 0 1-4 0c0-1.500 2-4 2-4'],
  dropper: ['Pick a colour from the paper', 'I', 'M4 20l1-4 9-9 3 3-9 9zM12 5l7 7M15 6l3-3a2 2 0 0 1 3 3l-3 3'],
  text: ['Text', 'T', 'M5 7V4h14v3M12 4v16M8 20h8'],
  rectangle: ['Rectangle', 'R', 'M3 5h18v14H3z'],
  ellipse: ['Oval', 'O', 'M2 12a10 8 0 1 0 20 0a10 8 0 1 0-20 0'],
  triangle: ['Triangle', '', 'M12 3L2 20h20z'],
  line: ['Line', 'L', 'M4 20L20 4'],
  arrow: ['Arrow', 'A', 'M3 18L20 5M10 4l10 1-1 10'],
};
const strip = [['select'], ['pen', 'pencil', 'marker', 'soft', 'eraser', 'pour', 'dropper'], ['text', ...SHAPES]];
const MORE = { people: 'M12 3a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5M12 8v7M5 10l7 1 7-1M12 15l-4 6M12 15l4 6', picture: 'M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 8.500h.01' };
const words = {
  person: 'Person', pen: 'Line', fill: 'Filled area', picture: 'Picture', text: 'Text', rectangle: 'Rectangle', ellipse: 'Oval', triangle: 'Triangle', line: 'Line', arrow: 'Arrow',
};
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const icons = {
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  double: 'M9 9h11v11H9zM15 5V4H4v11h1', bin: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  flipAcross: 'M12 3v18M9 7L3 17h6zM15 7l6 10h-6z', flipOver: 'M3 12h18M7 9L17 3v6zM7 15l10 6v-6z',
  left: 'M4 3v18M8 6h12v4H8zM8 14h7v4H8z', centre: 'M12 3v18M5 6h14v4H5zM8 14h8v4H8z', right: 'M20 3v18M4 6h12v4H4zM9 14h7v4H9z',
  top: 'M3 4h18M6 8h4v12H6zM14 8h4v7h-4z', middle: 'M3 12h18M6 5h4v14H6zM14 8h4v8h-4z', bottom: 'M3 20h18M6 4h4v12H6zM14 9h4v7h-4z',
  across: 'M3 3v18M21 3v18M10 7h4v10h-4z', down: 'M3 3h18M3 21h18M7 10h10v4H7z',
};
const papers = { White: '#ffffff', Cream: '#fbf3e2', Grey: '#d9dcdf', 'Dark grey': '#3a3f45', Black: '#111111' };

// What you last drew with. Kept in this browser; it says nothing about what you drew.
const KEPT = 'pm.sketch';
const usual = () => ({
  ink: INKS.Charcoal, brush: 'pen', steady: 20, used: [], grid: false, snap: false, cell: 64,
  pen: { size: 9, opacity: 1 }, pencil: { size: 8, opacity: 1 }, marker: { size: 40, opacity: .5 }, soft: { size: 90, opacity: .7 },
  eraser: { size: 40, soft: 0, whole: false }, pour: { unlike: 15, opacity: 1 }, shape: { size: 9, opacity: 1, fill: false },
});
function remembered() {
  const now = usual();
  try {
    const had = JSON.parse(localStorage.getItem(KEPT)) || {};
    for (const [key, value] of Object.entries(now)) {
      const was = had[key];
      if (Array.isArray(value)) now[key] = Array.isArray(was) ? was.filter(M.isHex).slice(0, 12) : value;
      else if (typeof value === 'object') { for (const k of Object.keys(value)) if (typeof was?.[k] === typeof value[k]) value[k] = was[k]; } else if (typeof was === typeof value) now[key] = was;
    }
    if (!M.isHex(now.ink)) now.ink = INKS.Charcoal;
    if (!BRUSHES.includes(now.brush)) now.brush = 'pen';
    for (const id of [...BRUSHES, 'eraser', 'shape']) now[id].size = clamp(now[id].size || 9, 1, MOST.size);
    for (const id of [...BRUSHES, 'pour', 'shape']) now[id].opacity = clamp(now[id].opacity || 1, .05, 1);
    now.cell = [16, 32, 64, 128].includes(now.cell) ? now.cell : 64;
  } catch { /* as they come */ }
  return now;
}

const toolButton = kind => { const [name, key, d] = tools[kind]; return `<button type="button" data-tool="${kind}" aria-label="${name}" title="${name}${key ? ` (${key})` : ''}">${svg(d)}</button>`; };
const slider = (id, name, max, unit, min = 0) => `<label class="sk-slide" id="${id}"><span>${name}</span><input type="range" min="${min}" max="${max}" aria-label="${name}"><input type="number" aria-label="${name}${unit === '%' ? ' in percent' : ''}">${unit ? `<span>${unit}</span>` : ''}</label>`;
const small = (id, d, name) => `<button type="button" class="btn small sk-icon" id="${id}" aria-label="${name}" title="${name}">${svg(d)}</button>`;

export function createSketch(root, { api, toast, slots, use, savePicture, pickFromLibrary }) {
  root.innerHTML = `
    <header class="page-head sk-row">
      <div><h1>Sketch</h1><p>Draw a picture that shows what goes where, or trace one.</p></div>
      <div class="sk-row">
        <button class="btn" id="skDownload">↓ Download PNG</button>
        <select id="skSlot" aria-label="Picture to use on Create" hidden></select>
        <button class="btn primary" id="skUse">Use on Create →</button>
      </div>
    </header>
    <div class="sk-row sk-save"><span id="skStatus" role="status">Opening sketches…</span><button class="btn small" id="skRetry" hidden>Try again</button></div>
    <div id="skEditor" hidden>
      <div class="sk-desk">
        <div class="sk-strip" role="group" aria-label="Drawing tools">
          ${strip.map(group => `<div>${group.map(toolButton).join('')}</div>`).join('')}
          <div><button type="button" data-open="people" aria-label="People" title="Add a person">${svg(MORE.people)}</button><button type="button" data-tool="picture" aria-label="Picture" title="Bring in a picture">${svg(MORE.picture)}</button></div>
        </div>
        <div class="sk-board">
          <div class="sk-options">
            <div class="sk-row" id="skOptions" role="group" aria-label="Settings of this tool">
              ${slider('skWidth', 'Size', 1000, '')}
              ${slider('skOpacity', 'Opacity', 100, '%', 5)}
              ${slider('skSoft', 'Softness', 100, '%')}
              ${slider('skSteady', 'Steady', 100, '%')}
              ${slider('skUnlike', 'Spread', 100, '%')}
              <label class="sk-slide" id="skDetail" hidden><span>Less</span><input type="range" min="0" max="100" aria-label="Detail of the lines from your photo, less to more"><span>More detail</span></label>
              <div class="sk-pair" id="skErase" role="group" aria-label="What the eraser takes"><button type="button" class="btn small" data-whole="false">Rub out</button><button type="button" class="btn small" data-whole="true">Whole marks</button></div>
              <div class="sk-pair" id="skFill" role="group" aria-label="Outline or filled"><button type="button" class="btn small" data-fill="false">Outline</button><button type="button" class="btn small" data-fill="true">Filled</button></div>
              <button type="button" class="btn small" id="skFromFile">From this computer</button>
              <button type="button" class="btn small" id="skFromLibrary">From your Library</button>
              <button type="button" class="btn small" id="skPose" hidden>Change pose</button>
              <button type="button" class="btn small" id="skEdit">Add label</button>
              <details class="sk-pop" id="skArrange"><summary class="btn small">Arrange</summary>
                <div class="sk-menu">
                  <div class="sk-row"><button type="button" class="btn small" id="skBack" title="Behind the other marks of its layer">Send to back</button><button type="button" class="btn small" id="skFront" title="Over the other marks of its layer">Bring to front</button></div>
                  <div class="sk-row"><button type="button" class="btn small" data-order="backward" title="Behind the next mark">Back one</button><button type="button" class="btn small" data-order="forward" title="Over the next mark">Forward one</button></div>
                  <div class="sk-row">${small('skFlipAcross', icons.flipAcross, 'Flip left to right')}${small('skFlipOver', icons.flipOver, 'Flip upside down')}<button type="button" class="btn small" id="skGroup">Group</button></div>
                  <p id="skLineUp">Line up</p>
                  <div class="sk-row">${[['left', 'Left sides'], ['centre', 'Middles, left to right'], ['right', 'Right sides'], ['top', 'Tops'], ['middle', 'Middles, top to bottom'], ['bottom', 'Bottoms']].map(([id, name]) => `<button type="button" class="btn small sk-icon" data-align="${id}" aria-label="Line up: ${name}" title="${name}">${svg(icons[id])}</button>`).join('')}</div>
                  <p>Same room between</p>
                  <div class="sk-row"><button type="button" class="btn small sk-icon" data-spread="across" aria-label="Spread evenly, left to right" title="Spread evenly, left to right">${svg(icons.across)}</button><button type="button" class="btn small sk-icon" data-spread="down" aria-label="Spread evenly, top to bottom" title="Spread evenly, top to bottom">${svg(icons.down)}</button></div>
                </div>
              </details>
              ${small('skDouble', icons.double, 'Make a copy (Ctrl or ⌘ D)')}
              ${small('skDelete', icons.bin, 'Delete (Del)')}
            </div>
            <div class="sk-row sk-steps">${small('skUndo', icons.undo, 'Undo (Ctrl or ⌘ Z)')}${small('skRedo', icons.redo, 'Redo (Ctrl or ⌘ Shift Z)')}</div>
          </div>
          <div class="sk-mat">
            <div id="skPaper">
              <canvas id="skCanvas" tabindex="0" aria-label="Drawing" aria-describedby="skTip skKeys"></canvas>
              <svg id="skGrid" aria-hidden="true" preserveAspectRatio="none" hidden><defs><pattern id="skCell" patternUnits="userSpaceOnUse"><path/></pattern></defs><rect fill="url(#skCell)"/></svg>
              <div id="skSelection" hidden><b></b></div>
              <div id="skWorking" role="status" hidden></div>
              <div id="skBox" hidden></div>
              <div id="skCursor" hidden></div>
            </div>
          </div>
          <div class="sk-row sk-bottom"><span id="skTip" aria-live="polite"></span></div>
          <div class="sk-row sk-zoom"><div id="skZoom"></div><span id="skView"></span></div>
        </div>
        <aside class="sk-panels" aria-label="Colour, layers and paper">
          <details class="sk-panel" id="skColourPanel" open><summary>Colour</summary><div id="skColour"></div></details>
          <details class="sk-panel" id="skLayersPanel" open><summary>Layers</summary><div id="skLayers">
            ${slider('skLayerOpacity', 'Opacity', 100, '%')}
            <div class="sk-row"><button type="button" class="btn small" id="skAddLayer">＋ Add</button><button type="button" class="btn small" id="skCopyLayer">Copy</button><button type="button" class="btn small" id="skMerge" title="Make this layer one with the layer below it">Merge down</button><button type="button" class="btn small" id="skNameLayer">Rename</button><button type="button" class="btn small danger" id="skDropLayer">Delete</button></div>
          </div></details>
          <details class="sk-panel" id="skPeoplePanel"><summary>People</summary><div><p>Drag a person onto the paper or click to add. To change a person’s pose, select them and choose Change pose.</p>
            <div class="sk-people" id="skPeople"></div></div></details>
          <details class="sk-panel" id="skPaperPanel" open><summary>Paper</summary><div>
            <div class="sk-row"><select id="skFrame" aria-label="Frame"></select><span id="skSize"></span></div>
            <div class="sk-inks" id="skPapers" role="group" aria-label="Paper colour">${Object.entries(papers).map(([name, ink]) => `<button type="button" data-paper="${ink}" title="${name} paper" aria-label="${name} paper" style="--swatch: ${ink}"></button>`).join('')}<input type="color" id="skPaperColour" aria-label="Another paper colour" title="Another paper colour"></div>
            <div class="sk-row"><label><input type="checkbox" id="skShowGrid"> Grid</label><label title="Moving, sizing and shapes catch on the grid"><input type="checkbox" id="skSnap"> Snap to it</label><select id="skCellSize" aria-label="Grid size"><option value="16">Tiny</option><option value="32">Small</option><option value="64">Medium</option><option value="128">Large</option></select></div>
            <button type="button" class="btn small" id="skClear">Clear this sketch</button>
          </div></details>
          <details class="sk-panel"><summary>Keyboard controls</summary><p id="skKeys">Focus the paper. The letter beside a tool’s name picks it. [ and ] make the brush smaller and bigger. Hold Shift while drawing for a straight line, Space to slide the paper, and Alt to pick a colour from it. With Select, Tab goes from mark to mark, arrows move and Shift + arrows resize. Enter adds or edits a label, Delete removes, Ctrl or ⌘ with C, X, V and D copies, cuts, pastes and doubles, with A picks everything and with G groups. + and − zoom, and 0 shows all of the paper. With nothing picked, the arrows slide the paper. Escape puts back what you are dragging, or lets go.</p></details>
        </aside>
      </div>
      <div class="sk-row sk-shelf"><h2>Your sketches</h2>
        <button class="btn small" id="skNew">＋ New</button><button class="btn small" id="skCopy">Make a copy</button><button class="btn small" id="skEarlier">🕘 Earlier versions</button>
        <button class="btn small danger" id="skRemove">Delete sketch</button>
      </div>
      <div id="skPages"></div>
    </div>
    <dialog id="skDialog" class="modal" aria-labelledby="skQuestion" data-not-assistant>
      <form method="dialog">
        <h2 id="skQuestion"></h2>
        <input id="skWords" aria-label="Words" maxlength="100" autocomplete="off" placeholder="Type here">
        <div class="sk-row"><button class="btn" type="button" id="skCancel">Cancel</button><button class="btn primary" id="skOK">Done</button></div>
      </form>
    </dialog>
    <dialog id="skPhoto" class="modal" aria-labelledby="skPhotoTitle" data-not-assistant>
      <h2 id="skPhotoTitle">What do you want to do with it?</h2>
      <img id="skPhotoSeen" alt="The picture you brought in">
      <div class="sk-ways">
        <button type="button" class="btn" id="skAsLines"><b>Turn into lines</b><small>Pen lines you can change, move and rub out</small></button>
        <button type="button" class="btn" id="skAsPicture"><b>Keep as a picture</b><small>On a layer of its own, to use or trace</small></button>
      </div>
      <label><input type="checkbox" id="skTrace"> With lines, keep the picture faintly underneath</label>
      <div class="sk-row"><button type="button" class="btn small" id="skPhotoNo">Cancel</button></div>
    </dialog>`;
  const $ = selector => root.querySelector(selector);
  const canvas = $('#skCanvas');
  const dialog = $('#skDialog');
  const typed = $('#skWords');
  const frame = $('#skFrame');
  const useButton = $('#skUse');
  const changing = changeLine(root, useButton);
  const status = $('#skStatus');
  const cursor = $('#skCursor');
  let pages, current, revision, loading = false, dirty = false, saving = false, sending = false;
  let tool = 'pen', before = 'pen', picks = [], layer = M.FIRST, gesture = null, reposing = false, oldServer = false, clip = null, space = false;
  let photo = null; // the photo whose lines were just drawn: they can still be drawn again with more or less detail
  let pending = null; // the page as it is while something is dragged: not yet in Undo, not saved
  const set = remembered();
  tool = before = set.brush;
  const undo = [], redo = [], fingers = new Map();
  const page = () => pages[current];
  const pick = () => (picks.length === 1 ? page().items[picks[0]] : null);
  const shelf = pictureShelf({ onArrive: () => { if (!pages) return; board.forget(); if (!gesture) draw(); smallOnes(); if (!saving && !dirty && shelf.lost(page())) { status.textContent = GONE; $('#skRetry').hidden = false; } } });
  const board = easel(canvas, shelf.get);
  // The paper's own size, and the part of it in the picture. Marks are placed on the paper, in its pixels.
  const paper = () => FRAMES[page().frame];
  function seen(p = page()) {
    const [zoom, x, y] = p.view || WHOLE, [w, h] = FRAMES[p.frame];
    return { zoom, x, y, w: w / zoom, h: h / zoom };
  }
  const keeper = pageKeeper({
    kind: 'sketch', what: 'Sketch', toast: (...say) => toast(...say),
    get: () => (pages ? { pages, current } : null), read: () => api('/api/sketches'), busy: () => Boolean(gesture || pending), api, bytes: 16 * 1024 * 1024,
    set(book) { // (another window saved first: its work and ours)
      const open = page();
      ({ pages, current, revision } = book);
      if (page() !== open) showPage(); else thumbnails();
    },
  });
  let keeping = 0;
  function keep() { clearTimeout(keeping); keeping = setTimeout(() => { try { localStorage.setItem(KEPT, JSON.stringify(set)); } catch { /* not kept */ } }, 200); }

  // ---------- opening and saving ----------
  const GONE = 'A picture in your sketches is gone, so it isn’t saved. Bring it in again, or delete its empty place. The rest is saved.';
  let lost = false; // the server has no file for a picture, and neither does this page
  // Keep just the latest pending edit while a write is on its way.
  async function save() {
    dirty = true;
    keeper.changed();
    if (saving) return;
    saving = true;
    $('#skRetry').hidden = true;
    status.textContent = 'Saving…';
    try {
      while (dirty) {
        dirty = false;
        await shelf.hold([...undo, ...redo, ...(clip ? [clip.page] : [])], pages);
        lost = false;
        const saved = await keeper.save(() => api('/api/sketches', { method: 'PUT', body: { pages, current, revision } }));
        revision = saved.revision;
        // A picture that Undo brought back: its file went when the picture did.
        if (saved.missing?.length) lost = !(await shelf.restore(saved.missing));
      }
      status.textContent = lost ? GONE : 'Saved';
      $('#skRetry').hidden = !lost;
    } catch (err) {
      dirty = true;
      // The page can be newer than the running app, which then refuses what it doesn't know.
      const refused = err.status === 400 && !(await api('/api/sketches').catch(() => ({ drawing: true }))).drawing;
      status.textContent = oldServer || refused ? 'Not saved yet. Restart Prompt Maker in Settings → Updates to finish the update, then try again.' : `Not saved. ${err.message}`;
      $('#skRetry').hidden = false;
    } finally { saving = false; }
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault(); });

  // The People palette: the starting poses, then everyone in your saved poses as they are seen there.
  let people = [];
  function showPeople(saved = []) {
    people = [...Object.entries(PRESETS).map(([id, [name]]) => ({ name, mark: markOf(startingBody(id)) })),
      ...saved.flatMap((pose, index) => poseAllowed(pose) ? figuresOf(pose).map((mark, i, all) => ({ name: `Your pose ${index + 1}${all.length > 1 ? `, person ${i + 1}` : ''}`, mark })) : [])].filter(p => p.mark);
    $('#skPeople').replaceChildren(...people.map((p, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn small';
      button.dataset.person = index;
      button.title = p.name;
      button.setAttribute('aria-label', p.name);
      const thumb = document.createElement('canvas');
      thumb.width = Math.max(1, Math.round(60 * p.mark.w / p.mark.h));
      thumb.height = 60;
      paintPerson(thumb.getContext('2d'), { x: 0, y: 0, w: thumb.width, h: 60, ink: INKS.Charcoal, weight: 2, fill: true, limbs: p.mark.limbs });
      button.append(thumb);
      return button;
    }));
  }
  async function loadPeople() {
    if (!people.length) showPeople();
    try {
      const { pages: poses } = await api('/api/poses');
      oldServer = poses.some(pose => !Array.isArray(pose.people)); // the page is newer than the running app: people can't be saved until it restarts
      showPeople(poses.map(upgraded).filter(pose => Array.isArray(pose.people)));
    } catch { /* the starting poses are still there */ }
  }
  onPoseAccessChange(() => {
    if (people.length) {
      showPeople();
      loadPeople();
    }
    if (!pages) return;
    clearVersions();
    if (gesture) abandon();
    if (clip?.items.some(o => !poseAllowed(o))) clip = null;
    picks = picks.filter(i => poseAllowed(page().items[i]));
    board.forget();
    thumbnails();
    refresh();
    layerList.thumbs();
  });
  function updateSlots() {
    const choices = slots();
    const slot = $('#skSlot');
    if (choices.length === slot.length && choices.every((name, i) => slot.options[i].text === name)) return;
    slot.hidden = choices.length < 2;
    slot.replaceChildren(...choices.map((name, i) => new Option(name, i)));
  }
  let opening = null;
  function open() {
    updateSlots();
    $('#skSlot').value = '0';
    loadPeople();
    if (pages && (dirty || saving || gesture || pending)) return Promise.resolve();
    return opening ||= load().finally(() => { opening = null; });
  }
  // Again, when it was open before: another window may have changed something.
  async function lookAgain() {
    const editor = $('#skEditor');
    editor.inert = true;
    try {
      const book = await api('/api/sketches');
      if (book.revision === revision || dirty || saving) return;
      const now = await keeper.opened(book);
      ({ pages, current, revision } = now);
      showPage();
      if (now.recovered) save();
    } catch { /* the next save says so */ } finally { editor.inert = false; }
  }
  async function load() {
    if (pages) return lookAgain();
    loading = true;
    $('#skRetry').hidden = true;
    $('#skDownload').disabled = useButton.disabled = true;
    try {
      const book = await keeper.opened(await api('/api/sketches'));
      ({ pages, current, revision } = book);
      $('#skEditor').hidden = false;
      status.textContent = 'Saves automatically';
      layer = layersOf(page()).at(-1).id;
      if (matchMedia('(max-width: 760px)').matches) for (const p of root.querySelectorAll('.sk-panel')) p.open = false;
      $('#skEarlier').hidden = !keeper.able;
      thumbnails();
      resume();
      refresh();
      if (book.recovered) save();
    } catch (err) {
      status.textContent = `Couldn’t open your sketches. ${err.message}`;
      $('#skRetry').hidden = false;
    } finally { loading = false; }
  }
  $('#skRetry').onclick = () => (pages ? save() : open());

  // ---------- the small pictures: your sketches, and the layers ----------
  const smallPage = (canvasEl, p) => paint(canvasEl, p, 1 / 8, shelf.get);
  function thumbnails() {
    $('#skPages').replaceChildren(...pages.map((p, index) => {
      const button = document.createElement('button');
      button.setAttribute('aria-label', `Sketch ${index + 1}`);
      button.setAttribute('aria-pressed', index === current);
      const thumb = document.createElement('canvas');
      smallPage(thumb, p);
      button.append(thumb);
      button.onclick = () => { if (index !== current) switchPage(index); };
      return button;
    }));
  }
  const thumbScale = () => 64 / Math.max(...paper());
  const layerThumb = (id, el) => paintLayer(el, { ...page(), view: undefined }, id, thumbScale(), shelf.get);
  // They follow a moment after the drawing, so they never hold up the next stroke.
  let later = 0, shownItems = null;
  function smallOnes() {
    clearTimeout(later);
    later = setTimeout(() => {
      if (gesture || pending) return smallOnes();
      const thumb = $('#skPages').children[current]?.firstChild;
      if (thumb) smallPage(thumb, page());
      layerList.thumbs();
    }, 160);
  }

  // Undo goes on where it was on this page.
  function resume() {
    const take = had => { undo.splice(0, undo.length, ...had.undo); redo.splice(0, redo.length, ...had.redo); };
    const open = page();
    take(keeper.stepsOf(open));
    if (!undo.length) keeper.storedSteps(open).then(had => { if (had && page() === open && !undo.length && !redo.length) { take(had); refresh(); } });
  }
  function showPage() {
    picks = [];
    pending = photo = null;
    layer = layersOf(page()).at(-1).id;
    tool = before = set.brush;
    resume();
    thumbnails();
    refresh();
  }
  function switchPage(index) {
    current = index;
    keeper.name(pages);
    save();
    showPage();
    canvas.focus();
  }

  // ---------- changing the drawing ----------
  function commit(next, chosen = picks) {
    pending = photo = null;
    next = M.cleaned(next);
    undo.push(page());
    if (undo.length > STEPS) undo.shift();
    redo.length = 0;
    apply(next, chosen);
    keeper.noteSteps(page(), undo, redo);
  }
  function apply(next, chosen, passing = false) {
    pages[current] = next;
    picks = chosen;
    if (passing) return refresh(); // on the way (sliding): saved when it ends
    save(); // (first: whatever goes wrong while it is painted, it is on its way and doesn't say Saved)
    refresh();
    smallOnes();
  }
  function history(from, to) {
    if (!from.length || gesture || pending) return;
    photo = null;
    to.push(page());
    const back = { ...from.pop(), id: page().id };
    // The marks come back and what you look at stays (a new shape changes both).
    apply(back.frame === page().frame ? viewed(back, page().view) : back, []);
    keeper.noteSteps(page(), undo, redo);
  }
  // What it looks like while something is still being dragged. commit() keeps it, putBack() lets it go.
  function passing(next) {
    pending = next;
    board.show(next, { passing: true });
    overlay(next);
  }
  function putBack() {
    pending = null;
    refresh();
  }
  const settle = () => { if (pending) commit(pending); };
  const withItems = items => ({ ...page(), items });
  const changedPicks = change => withItems(page().items.map((o, i) => (picks.includes(i) ? change(o) : o)));
  function room(count) {
    if (page().items.length + count <= MOST.marks) return true;
    toast(`A sketch can hold up to ${MOST.marks.toLocaleString('en')} marks. Start another one, or delete some.`, true);
    return false;
  }
  // Can the picked layer be drawn on? Says why not.
  function free(quiet = false) {
    const l = layersOf(page()).find(o => o.id === layer);
    const why = l.hidden ? `${l.name} is hidden. Show it to draw on it, or pick another layer.` : l.locked ? `${l.name} is locked. Unlock it to draw on it, or pick another layer.` : '';
    if (why && !quiet) toast(why, true);
    return !why;
  }
  function remove() {
    if (picks.length) commit(withItems(page().items.filter((_, i) => !picks.includes(i))), []);
  }
  // New marks go on the picked layer, over what is there.
  function add(made, { pickIt = true, from = page() } = {}) {
    const list = [made].flat();
    if (!free() || !room(list.length)) return false;
    const start = page().items.length;
    commit({ ...from, items: [...page().items, ...list.map(o => M.onLayer(o, layer))] }, pickIt ? list.map((_, i) => start + i) : []);
    canvas.focus({ preventScroll: true });
    return true;
  }

  // ---------- what you look at ----------
  // The same sketch, looked at another way: `view` is left out when all of the paper is in the picture.
  function viewed({ view: _, ...rest }, view) {
    return !view || view.every((n, i) => n === WHOLE[i]) ? rest : { ...rest, view };
  }
  // Never slid so far that no paper is in the picture.
  function look(zoom, x, y, onTheWay) {
    const [w, h] = paper();
    zoom = clamp(zoom, ...ZOOM);
    const inside = (at, size) => tidy(clamp(at, -size / zoom * .9, size - size / zoom * .1));
    apply(viewed(page(), [Math.round(zoom * 10000) / 10000, inside(x, w), inside(y, h)]), picks, onTheWay);
  }
  // Bigger or smaller around one spot of the paper, which stays where it is in the picture. No spot: the middle.
  function zoomTo(zoom, x, y) {
    const v = seen();
    x ??= v.x + v.w / 2;
    y ??= v.y + v.h / 2;
    zoom = clamp(zoom, ...ZOOM);
    look(zoom, x - (x - v.x) * v.zoom / zoom, y - (y - v.y) * v.zoom / zoom);
  }
  const idle = () => !gesture && !pending;
  const bar = zoomBar($('#skZoom'), {
    min: ZOOM[0], max: ZOOM[1], onZoom: zoom => { if (idle()) zoomTo(zoom); }, onFit: () => { if (idle()) look(...WHOLE); },
    onSlide: on => { tool = on ? 'slide' : before; refresh(); canvas.focus({ preventScroll: true }); },
  });

  // ---------- what lies over the paper: the frame round the picks, the grid, the brush's circle ----------
  const share = (n, whole) => `${100 * n / whole}%`;
  // Where the dots are, on the paper: { corners: [[x, y, sx, sy]], ends: [[x, y, 'start' or 'end']], turn: [x, y] }
  function dots(p = page()) {
    if (!picks.length || picks.some(i => !p.items[i])) return null;
    const items = picks.map(i => p.items[i]), one = items.length === 1 ? items[0] : null, v = seen(p), far = 30 * scale();
    if (one && isSegment(one.kind)) return { ends: [[one.x, one.y, 'start'], [one.x + one.w, one.y + one.h, 'end']] };
    const box = one || M.boundsOf(items), spots = M.corners(box), signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], [cx, cy] = M.centre(box);
    // The turning dot stands off the top, or off the bottom when the top is out of the picture.
    const off = (a, b) => { const [mx, my] = middle(a, b), long = Math.hypot(mx - cx, my - cy) || 1; return [mx + (mx - cx) / long * far, my + (my - cy) / long * far]; };
    const fits = ([x, y]) => x >= v.x && y >= v.y && x <= v.x + v.w && y <= v.y + v.h, top = off(spots[0], spots[1]), bottom = off(spots[2], spots[3]);
    return { box, corners: spots.map(([x, y], i) => [x, y, ...signs[i]]), turn: fits(top) || !fits(bottom) ? top : bottom };
  }
  function overlay(p = pending || page()) {
    const host = $('#skSelection'), v = seen(p), at = dots(p);
    host.hidden = !at;
    if (at) {
      const line = host.querySelector('b'), marks = [...(at.corners || []).map(([x, y]) => [x, y, '']), ...(at.ends || []).map(([x, y]) => [x, y, '']), ...(at.turn ? [[...at.turn, 'turn']] : [])];
      line.hidden = !at.box;
      if (at.box) Object.assign(line.style, { left: share(at.box.x - v.x, v.w), top: share(at.box.y - v.y, v.h), width: share(at.box.w, v.w), height: share(at.box.h, v.h), transform: at.box.turn ? `rotate(${at.box.turn}deg)` : '' });
      while (host.children.length - 1 > marks.length) host.lastChild.remove();
      while (host.children.length - 1 < marks.length) host.append(document.createElement('i'));
      marks.forEach(([x, y, name], i) => { const dot = host.children[i + 1]; dot.className = name; dot.style.left = share(x - v.x, v.w); dot.style.top = share(y - v.y, v.h); });
    }
  }
  function grid() {
    const host = $('#skGrid'), v = seen(), cell = set.cell;
    host.toggleAttribute('hidden', !set.grid);
    if (!set.grid) return;
    host.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
    const one = host.querySelector('pattern'), line = host.querySelector('path'), all = host.querySelector('rect');
    one.setAttribute('width', cell);
    one.setAttribute('height', cell);
    line.setAttribute('d', `M${cell} 0H0V${cell}`);
    line.setAttribute('stroke-width', 2 * (scale() || 1));
    for (const [name, value] of Object.entries({ x: v.x, y: v.y, width: v.w, height: v.h })) all.setAttribute(name, value);
  }
  let shownFor = 0;
  function circle(x, y, colour) {
    const v = seen(), size = colour ? 0 : BRUSHES.includes(tool) ? set[tool].size : tool === 'eraser' ? set.eraser.size : 0;
    const wide = size / scale(); // on the screen
    cursor.hidden = !colour && wide < 7;
    if (cursor.hidden) return;
    cursor.className = colour ? 'drop' : tool === 'marker' ? 'marker' : '';
    Object.assign(cursor.style, { left: share(x - v.x, v.w), top: share(y - v.y, v.h), width: colour ? '' : share(size, v.w), background: colour || '' });
  }
  // Shows how big the brush has become, in the middle of the paper.
  function flash() {
    const v = seen();
    circle(v.x + v.w / 2, v.y + v.h / 2);
    clearTimeout(shownFor);
    shownFor = setTimeout(() => { cursor.hidden = true; }, 900);
  }

  // ---------- the page round it ----------
  function draw() {
    board.show(page());
    overlay();
  }
  const pressed = (selector, on) => { for (const b of root.querySelectorAll(selector)) b.setAttribute('aria-pressed', String(on(b))); };
  const drawn = o => !['text', 'picture', 'fill'].includes(o.kind); // has a line with a width
  // What the row above the paper is about: the settings of the picks, or of the tool.
  function dial() {
    if (picks.length) {
      const items = picks.map(i => page().items[i]), lined = items.find(drawn);
      return { items, size: lined?.weight, opacity: items[0].opacity ?? 1, fill: items.find(o => isClosed(o.kind) || o.kind === 'person')?.fill };
    }
    if (BRUSHES.includes(tool)) return { ...set[tool], own: set[tool] };
    if (tool === 'eraser') return { ...(set.eraser.whole ? {} : { soft: set.eraser.soft }), size: set.eraser.size, whole: set.eraser.whole, own: set.eraser };
    if (tool === 'pour') return { unlike: set.pour.unlike, opacity: set.pour.opacity, own: set.pour };
    if (SHAPES.includes(tool)) return { size: set.shape.size, opacity: set.shape.opacity, ...(isSegment(tool) ? {} : { fill: set.shape.fill }), own: set.shape };
    return {};
  }
  const sizeAt = place => MOST.size ** (place / 1000), placeOf = size => 1000 * Math.log(Math.max(1, size)) / Math.log(MOST.size);
  function reading(id, shown, value, place = value) {
    const host = $(id), [range, number] = host.querySelectorAll('input');
    host.hidden = !shown;
    if (!shown) return;
    if (document.activeElement !== range) range.value = place;
    range.setAttribute('aria-valuetext', `${Math.round(value)}`);
    if (document.activeElement !== number) number.value = Math.round(value);
  }
  // (While a mark is held the row stays as it is: it could grow a line and slide the paper from under the pointer.)
  const held = () => ['move', 'pull', 'turn', 'end', 'box', 'shape', 'place'].includes(gesture?.action);
  function options() {
    if (held()) return;
    const now = dial(), one = pick(), some = picks.length > 0;
    $('#skWidth').firstElementChild.textContent = some || SHAPES.includes(tool) ? 'Line' : 'Size';
    reading('#skWidth', now.size !== undefined, now.size, placeOf(now.size || 1));
    reading('#skOpacity', now.opacity !== undefined, (now.opacity ?? 1) * 100);
    reading('#skSoft', now.soft !== undefined, (now.soft || 0) * 100);
    reading('#skSteady', !some && BRUSHES.includes(tool), set.steady);
    reading('#skUnlike', now.unlike !== undefined, now.unlike);
    $('#skDetail').hidden = !photo;
    if (photo && document.activeElement !== $('#skDetail input')) $('#skDetail input').value = photo.detail;
    $('#skErase').hidden = some || tool !== 'eraser';
    pressed('[data-whole]', b => (b.dataset.whole === 'true') === set.eraser.whole);
    $('#skFill').hidden = now.fill === undefined;
    pressed('[data-fill]', b => (b.dataset.fill === 'true') === now.fill);
    $('#skFromFile').hidden = tool !== 'picture' || some;
    $('#skFromLibrary').hidden = tool !== 'picture' || some || !pickFromLibrary;
    $('#skPose').hidden = one?.kind !== 'person';
    $('#skPose').setAttribute('aria-pressed', String(reposing));
    $('#skEdit').hidden = !(isClosed(one?.kind) || one?.kind === 'text' || one?.kind === 'person');
    $('#skEdit').textContent = one?.kind === 'text' ? 'Edit text' : one?.label ? 'Edit label' : 'Add label';
    for (const id of ['#skBack', '#skFront', '#skArrange', '#skDouble', '#skDelete']) $(id).hidden = !some;
    if (some) {
      const { items } = page(), mine = items.map((o, i) => i).filter(i => layerOf(items[i]) === layerOf(items[picks[0]])), things = M.units(items, picks).length;
      const lowest = picks.every((n, i) => mine[i] === n), highest = picks.every((n, i) => mine.at(i - picks.length) === n);
      $('#skBack').hidden = $('#skFront').hidden = mine.length < 2;
      $('#skBack').disabled = lowest;
      $('#skFront').disabled = highest;
      for (const b of root.querySelectorAll('[data-order]')) b.disabled = b.dataset.order === 'forward' ? highest : lowest;
      $('#skGroup').disabled = picks.length < 2;
      $('#skGroup').textContent = things === 1 && picks.length > 1 ? 'Ungroup' : 'Group';
      $('#skLineUp').textContent = things > 1 ? 'Line up' : 'Line up with the paper';
      for (const b of root.querySelectorAll('[data-spread]')) b.disabled = things < 3;
    } else $('#skArrange').open = false;
  }
  function refresh() {
    const kept = layersOf(page()), one = pick();
    if (!kept.some(l => l.id === layer)) layer = kept.at(-1).id;
    draw();
    const empty = !page().items.some(poseAllowed);
    $('#skPaper').style.setProperty('--ratio', canvas.width / canvas.height);
    $('#skCanvas').ariaBusy = null;
    if (one?.kind !== 'person') reposing = false;
    const offered = Object.keys(FRAMES).filter(id => !fromPose.includes(id) || id === page().frame || page().items.some(o => o.kind === 'person'));
    if (offered.join() !== [...frame.options].map(o => o.value).join()) frame.replaceChildren(...offered.map(id => new Option(frameNames[id], id)));
    frame.value = page().frame;
    $('#skSize').textContent = `${canvas.width} × ${canvas.height}`;
    const { zoom } = seen();
    bar.show(zoom);
    bar.slide(tool === 'slide');
    $('#skView').textContent = !page().view ? 'All of the paper is in the picture.' : 'Only what you see here goes into the picture. The rest of your sketch is kept.';
    options();
    grid();
    $('#skUndo').disabled = !undo.length;
    $('#skRedo').disabled = !redo.length;
    $('#skDownload').disabled = $('#skCopy').disabled = empty;
    $('#skClear').disabled = !page().items.some(M.reachable(page()));
    $('#skRemove').disabled = empty && (pages.length === 1 || !!page().items.length);
    useButton.disabled = empty || sending;
    canvas.style.cursor = SHAPES.includes(tool) || BRUSHES.includes(tool) || ['eraser', 'pour', 'dropper'].includes(tool) ? 'crosshair' : tool === 'text' ? 'text' : tool === 'slide' ? 'grab' : 'default';
    const locked = !free(true) && !['select', 'slide', 'dropper'].includes(tool);
    $('#skTip').textContent = reposing ? 'Click a pose under People.'
      : photo && !picks.length ? 'Lines from your photo, on a layer of their own. Slide for less or more detail until you start changing them.'
      : picks.length > 1 ? `${picks.length} marks · Drag to move, pull a corner to resize, the round arrow turns.`
      : one ? `${words[one.kind]} · Drag to move, pull a dot to resize${isSegment(one.kind) ? '' : ', the round arrow turns it'}.`
      : locked ? `This layer is ${kept.find(l => l.id === layer).hidden ? 'hidden' : 'locked'}. Pick another layer to draw.`
      : BRUSHES.includes(tool) ? (matchMedia('(pointer: coarse)').matches ? 'Draw on the paper. Two fingers zoom and slide it.' : 'Draw on the paper. Hold Shift for a straight line.')
      : tool === 'eraser' ? (set.eraser.whole ? 'Drag over the marks to take away.' : 'Rub out on the picked layer. Other layers stay.')
      : tool === 'pour' ? 'Click inside a closed area to fill it. Spread says how different a colour may be and still count.'
      : tool === 'dropper' ? 'Click the paper to take that colour.'
      : tool === 'slide' ? 'Drag to slide the paper. Pick a tool to go back to drawing.'
      : tool === 'text' ? 'Click the paper or press Enter to type.'
      : tool === 'picture' ? 'Choose a picture, drop one here, or paste one. Keep it on its own layer to trace, or turn it into lines.'
      : SHAPES.includes(tool) ? 'Drag on the paper to draw it.' : 'Click a mark to move or change it. Shift and click picks more; so does dragging a box.';
    pressed('[data-tool]', b => b.dataset.tool === tool);
    pressed('[data-paper]', b => b.dataset.paper === (page().paper || '#ffffff'));
    if (document.activeElement !== $('#skPaperColour')) $('#skPaperColour').value = page().paper || '#ffffff';
    $('#skShowGrid').checked = set.grid;
    $('#skSnap').checked = set.snap;
    $('#skCellSize').value = set.cell;
    const inked = picks.map(i => page().items[i]).find(o => o.kind !== 'picture');
    colours.show(inked?.ink || set.ink);
    colours.lately(set.used);
    const l = kept.find(o => o.id === layer), at = kept.indexOf(l);
    layerList.show(kept, layer);
    if (shownItems !== page().items) { shownItems = page().items; smallOnes(); }
    reading('#skLayerOpacity', true, (l.opacity ?? 1) * 100);
    $('#skAddLayer').disabled = $('#skCopyLayer').disabled = kept.length >= MOST.layers;
    $('#skMerge').disabled = !at || l.hidden || l.locked || kept[at - 1].hidden || Boolean(kept[at - 1].locked);
    $('#skDropLayer').disabled = kept.length < 2 || Boolean(l.locked);
  }

  function ask(title, action, initial = null, most = 100) {
    $('#skQuestion').textContent = title;
    typed.hidden = initial === null;
    typed.maxLength = most;
    typed.value = initial || '';
    $('#skOK').textContent = typed.hidden ? title.split(' ')[0] : 'Done';
    dialog.returnValue = '';
    dialog.onclose = () => { if (dialog.returnValue === 'ok') action(typed.value.trim()); };
    $('#skOK').value = 'ok';
    dialog.showModal();
    if (typed.hidden) $('#skCancel').focus();
    else { typed.focus(); typed.select(); }
  }
  $('#skCancel').onclick = () => dialog.close();

  // ---------- the settings row ----------
  // A setting changes what is picked, and is remembered for the next mark when nothing is. While you drag it, the
  // marks show it; it becomes one step of Undo when you let go.
  function restyle(fields, done) {
    const fits = (o, key) => (key === 'ink' ? o.kind !== 'picture' : key === 'weight' ? drawn(o) : key === 'fill' ? isClosed(o.kind) || o.kind === 'person' : true);
    const next = changedPicks(o => {
      const mine = Object.fromEntries(Object.entries(fields).filter(([key]) => fits(o, key)));
      if (!Object.keys(mine).length) return o;
      const made = { ...o, ...mine };
      if (made.opacity === 1) delete made.opacity;
      return made;
    });
    if (done) commit(next); else passing(next);
  }
  function dialled(id, read, apply) {
    const [range, number] = $(id).querySelectorAll('input');
    range.oninput = () => { apply(read(Number(range.value)), false); number.value = Math.round(read(Number(range.value))); };
    range.onchange = () => apply(read(Number(range.value)), true);
    number.onchange = () => { if (number.value && Number.isFinite(number.valueAsNumber)) apply(number.valueAsNumber, true); refresh(); number.value = Math.round(number.value); };
    range.addEventListener('keydown', e => { if (e.key === 'Escape' && pending) { e.stopPropagation(); range.blur(); putBack(); } });
  }
  const own = (fields, done) => { Object.assign(dial().own, fields); keep(); if (done) refresh(); };
  function resize(size, done) {
    size = clamp(size < 10 ? Math.round(size * 2) / 2 : Math.round(size), 1, MOST.size);
    if (picks.length) return restyle({ weight: size }, done);
    own({ size }, done);
    flash();
  }
  dialled('#skWidth', sizeAt, resize);
  dialled('#skOpacity', n => n, (n, done) => { const opacity = clamp(Math.round(n) / 100, .05, 1); if (picks.length) restyle({ opacity }, done); else own({ opacity }, done); });
  dialled('#skSoft', n => n, (n, done) => own({ soft: clamp(Math.round(n) / 100, 0, 1) }, done));
  dialled('#skSteady', n => n, (n, done) => { set.steady = clamp(Math.round(n), 0, 100); keep(); if (done) refresh(); });
  dialled('#skUnlike', n => n, (n, done) => own({ unlike: clamp(Math.round(n), 0, 100) }, done));

  const colours = colourPanel($('#skColour'), {
    onPick(ink, phase) {
      const some = picks.some(i => page().items[i].kind !== 'picture');
      if (phase === 'cancel') { if (pending) return putBack(); set.ink = ink; keep(); return; }
      if (some) { restyle({ ink }, phase === 'done'); if (phase === 'done') useUp(ink); }
      if (phase === 'done' || !some) { set.ink = ink; keep(); }
      if (phase === 'done' && !some) refresh();
    },
  });
  // The colours used lately, the newest first. The six that are always there need no second place.
  function useUp(ink) {
    ink = ink.toLowerCase();
    if (Object.values(INKS).includes(ink) || set.used[0] === ink) return;
    set.used = [ink, ...set.used.filter(c => c !== ink)].slice(0, 12);
    keep();
    colours.lately(set.used);
  }

  // ---------- layers ----------
  const layered = (layers, from = page()) => M.withLayers(from, layers);
  const layerList = layersPanel($('#skLayers'), {
    pick(id) { layer = id; picks = picks.filter(i => layerOf(page().items[i]) === id); refresh(); },
    change(id, fields) {
      const layers = layersOf(page()).map(l => { if (l.id !== id) return l; const next = { ...l, ...fields }; for (const key of ['hidden', 'locked']) if (!next[key]) delete next[key]; return next; });
      const next = layered(layers), can = M.reachable(next);
      commit(next, picks.filter(i => can(next.items[i])));
    },
    move(id, place) {
      const layers = layersOf(page()), l = layers.find(o => o.id === id);
      commit(layered(layers.filter(o => o !== l).toSpliced(place, 0, l)));
    },
    rename,
    thumb: layerThumb,
  });
  function rename(id = layer) {
    const l = layersOf(page()).find(o => o.id === id);
    ask('Name of this layer', name => { if (name && name !== l.name) commit(layered(layersOf(page()).map(o => (o.id === id ? { ...o, name } : o)))); }, l.name, 60);
  }
  // Over the picked layer, and picked.
  function addLayer(name, from = page()) {
    const layers = layersOf(from), made = M.newLayer(from, name), at = layers.findIndex(l => l.id === layer);
    return [layered(layers.toSpliced(at + 1, 0, made), from), made.id];
  }
  $('#skAddLayer').onclick = () => { const [next, id] = addLayer(); layer = id; commit(next, []); };
  $('#skCopyLayer').onclick = () => {
    if (!room(page().items.filter(o => layerOf(o) === layer).length)) return;
    const [next, id] = M.copyLayer(page(), layer);
    layer = id;
    commit(next, []);
  };
  $('#skMerge').onclick = () => { const layers = layersOf(page()), below = layers[layers.findIndex(l => l.id === layer) - 1], next = M.mergeDown(page(), layer); layer = below.id; commit(next, []); };
  $('#skNameLayer').onclick = () => rename();
  $('#skDropLayer').onclick = () => { const layers = layersOf(page()), at = layers.findIndex(l => l.id === layer); layer = (layers[at - 1] || layers[at + 1]).id; commit(layered(layers.toSpliced(at, 1)), []); };
  let fading = null;
  dialled('#skLayerOpacity', n => n, (n, done) => {
    const opacity = clamp(Math.round(n) / 100, 0, 1), layers = layersOf(page()).map(l => { if (l.id !== layer) return l; const { opacity: _, ...rest } = l; return opacity === 1 ? rest : { ...rest, opacity }; });
    fading = layered(layers);
    if (done) commit(fading); else passing(fading);
  });

  // ---------- marks ----------
  function editLabel() {
    const item = pick(), at = picks[0];
    if (!item || $('#skEdit').hidden) return;
    ask($('#skEdit').textContent, label => {
      if (label === item.label) return;
      if (label || item.kind !== 'text') commit(withItems(page().items.with(at, { ...item, label })));
      else remove();
    }, item.label);
  }
  const styled = () => ({ ink: set.ink, weight: set.shape.size, fill: set.shape.fill, ...(set.shape.opacity < 1 ? { opacity: set.shape.opacity } : {}) });
  function makeItem(kind, x, y) {
    // As big in the picture whatever the zoom, so a close-up gets a mark that fits in it.
    const by = 1 / Math.max(1, seen().zoom);
    const w = Math.max(16, (kind === 'text' ? 300 : 240) * by);
    const h = isSegment(kind) ? 0 : Math.max(16, (kind === 'text' ? 80 : 164) * by);
    return { kind, ...styled(), x: caught(x - w / 2), y: caught(y - h / 2), w, h, label: '' };
  }
  // People are one size whatever their pose: a standing person from the palette is a little over half the paper's
  // height, and someone lying down is as long as that. Limbs are round sticks, as wide on paper from any side, so
  // the widest (the body) says how big a person is drawn.
  const widest = mark => Math.max(...mark.limbs.map(l => l[4]));
  function makePerson(mark, x, y) {
    // (as big in a close-up as on the whole paper)
    const by = 1 / Math.max(1, seen().zoom), [paperW, paperH] = paper().map(n => n * by);
    let h = paperH * .56 * widest(people[0].mark) / widest(mark), w = h * mark.w / mark.h;
    const fit = Math.min(1, paperW * .94 / w, paperH * .94 / h);
    [w, h] = [Math.round(w * fit), Math.round(h * fit)];
    return { kind: 'person', ...styled(), ...mark, x: Math.round(x - w / 2), y: Math.round(y - h / 2), w, h, label: '' };
  }
  // The pose of the selected person is swapped for another: they keep their feet, their size and their look.
  function repose(mark) {
    // (never bigger than can be saved: a close-up from Pose changed to someone standing would be many papers tall)
    const tall = item => item.h * widest(item) / widest(mark), wide = item => tall(item) * mark.w / mark.h;
    const item = pick(), fit = Math.min(1, MOST.person / tall(item), MOST.person / wide(item)), h = Math.round(tall(item) * fit), w = Math.round(wide(item) * fit);
    reposing = false;
    const next = { ...item, x: Math.round(item.x + (item.w - w) / 2), y: item.y + item.h - h, w, h, limbs: mark.limbs };
    if (mark.adult) next.adult = true;
    else delete next.adult;
    delete next.rubs; // (what was rubbed out of the old pose means nothing on another)
    commit(withItems(page().items.with(picks[0], M.moved(next, ...within([next], 0, 0, [item])))));
  }
  function writeAt(x, y) {
    ask('Add text', label => { if (!label) return; before = tool = 'select'; add({ ...makeItem('text', x, y), label }); }, '');
  }

  // ---------- several marks ----------
  const chosen = () => picks.map(i => page().items[i]);
  function order(to) {
    const [items, at] = M.reordered(page().items, picks, to);
    commit(withItems(items), at);
  }
  function flip(across) {
    const box = M.boundsOf(chosen()), at = across ? box.x + box.w / 2 : box.y + box.h / 2;
    commit(changedPicks(o => M.flipped(o, across, at)));
  }
  function group() {
    const { items } = page(), grouped = M.units(items, picks).length === 1;
    if (picks.length < 2) return;
    const id = M.freshId(new Set(items.map(o => o.group).filter(Boolean)));
    commit(changedPicks(o => { const { group: _, ...rest } = o; return grouped ? rest : { ...rest, group: id }; }));
  }
  const lineUp = moves => { if ([...moves.values()].some(([x, y]) => x || y)) commit(withItems(M.shifted(page().items, moves))); };
  function copy() {
    if (!picks.length) return false;
    const items = chosen(), rubs = Object.fromEntries(items.flatMap(o => o.rubs || []).map(([id]) => [id, page().rubs[id]]));
    clip = { items, rubs, page: page(), times: 0 };
    return true;
  }
  // The copies go on the picked layer, a little aside from what they were copied from.
  function paste() {
    if (!clip) return;
    const step = 24 / Math.max(1, seen().zoom) * (clip.page.frame === page().frame ? ++clip.times : 1), renamed = new Map(), groups = new Map(), taken = new Set(page().items.map(o => o.group).filter(Boolean));
    let next = page();
    for (const [id, rub] of Object.entries(clip.rubs)) {
      if (page().rubs?.[id] === rub) { renamed.set(id, id); continue; }
      const [made, fresh] = M.withRub(next, rub);
      next = made;
      renamed.set(id, fresh);
    }
    const made = clip.items.map(o => M.moved(M.regroup(o.rubs ? { ...o, rubs: o.rubs.map(([id, ...m]) => [renamed.get(id), ...m]) } : o, groups, taken), step, step));
    before = tool = 'select';
    add(made, { from: next });
  }
  function selectAll() {
    const can = M.reachable(page());
    before = tool = 'select';
    picks = page().items.map((_, i) => i).filter(i => can(page().items[i]));
    refresh();
  }

  // ---------- pictures ----------
  // It arrives by a button, a drop, Ctrl+V or from the Library, and there are two things to do with it.
  function working(text) { $('#skWorking').textContent = text; $('#skWorking').hidden = !text; }
  const choice = $('#skPhoto');
  let asking = null;
  function offer(file) {
    if (!pages || dialog.open || choice.open) return;
    if (gesture) abandon();
    settle();
    asking = file;
    const url = URL.createObjectURL(file), img = $('#skPhotoSeen');
    img.onload = img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
    choice.showModal();
    $('#skAsLines').focus();
  }
  const answered = does => () => { const file = asking; choice.close(); does(file); };
  choice.onclose = () => { asking = null; $('#skPhotoSeen').removeAttribute('src'); };
  $('#skPhotoNo').onclick = () => choice.close();
  $('#skAsPicture').onclick = answered(bring);
  $('#skAsLines').onclick = answered(file => intoLines(file, $('#skTrace').checked));
  takesPhotos(root, { button: $('#skFromFile'), words: 'Drop it to bring it into your sketch', onPhoto: offer, toast });
  $('#skFromLibrary').onclick = () => pickFromLibrary(offer);

  // How a picture this size lies on what you see: whole, in the middle, never bigger than it is.
  function fitting(w, h, most) {
    const v = seen(), k = Math.min(most, v.w * .92 / w, v.h * .92 / h);
    return { k, x: tidy(v.x + (v.w - w * k) / 2), y: tidy(v.y + (v.h - h * k) / 2) };
  }
  const pictureMark = ({ file, w, h }, { k, x, y }, id) => M.onLayer({ kind: 'picture', ink: INKS.Charcoal, weight: 1, fill: false, label: '', file, x, y, w: Math.max(1, tidy(w * k)), h: Math.max(1, tidy(h * k)) }, id);
  // A picture comes in whole, on a layer of its own over the picked one.
  async function bring(blob) {
    const from = current;
    let unused = false;
    working('Getting that picture…');
    try {
      if (!room(1) || (layersOf(page()).length >= MOST.layers && !free())) return;
      const got = await shelf.add(blob);
      unused = true;
      if (from !== current || !room(1)) return;
      if (gesture) abandon();
      settle();
      let next = page();
      if (layersOf(next).length < MOST.layers) [next, layer] = addLayer('Picture', next);
      else if (!free()) return;
      unused = false;
      const item = pictureMark(got, fitting(got.w, got.h, 1), layer);
      before = tool = 'select';
      commit({ ...next, items: [...next.items, item] }, [next.items.length]);
      canvas.focus({ preventScroll: true });
    } catch (err) { toast(err.message, true); }
    finally { working(''); if (unused) save(); } // (a save takes away a picture that no sketch got)
  }
  // How much more this book can hold, for marks added to this page.
  const spareBytes = p => MOST.book - 65536 - new Blob([JSON.stringify(pages.with(current, p))]).size;
  // The lines go on a layer of their own, in one step of Undo, with the photo under them when you asked for it.
  async function intoLines(blob, trace) {
    const from = current, [red, green, blue] = M.rgbOf(page().paper || '#ffffff');
    const ink = red * .3 + green * .59 + blue * .11 < 110 ? '#ffffff' : INKS.Charcoal; // (always to be seen on this paper)
    if (layersOf(page()).length + (trace ? 2 : 1) > MOST.layers) return toast('This sketch has all the layers it can hold. Delete one first.', true);
    let unused = false;
    working('Finding the lines…');
    try {
      const { canvas: small, size: [w, h] } = await prepared(blob, 1024), seenPhoto = small.getContext('2d').getImageData(0, 0, w, h);
      const lines = await findLines(seenPhoto, .5), full = 'There is no room for more in this sketch. Delete some marks or start another one.';
      if (!lines || from !== current) return;
      if (!lines.length) return toast('There are no clear lines in that picture. Keep it as a picture instead.', true);
      if (page().items.length + 2 > MOST.marks) return toast(full, true);
      // The photo itself is only kept once there are lines to go over it.
      const got = trace ? await shelf.add(blob) : null;
      unused = Boolean(got);
      if (from !== current || layersOf(page()).length + (trace ? 2 : 1) > MOST.layers) return;
      if (gesture) abandon();
      settle();
      const place = fitting(w, h, Infinity), picked = layer;
      let next = page(), id;
      if (got) {
        [next, id] = addLayer('Photo', next);
        next = layered(layersOf(next).map(l => (l.id === id ? { ...l, opacity: .25 } : l)), next);
        next = { ...next, items: [...next.items, pictureMark(got, { ...place, k: place.k * w / got.w }, id)] };
        layer = id;
      }
      [next, id] = addLayer('Lines from photo', next);
      const marks = asMarks(lines, place, { ink, layer: id, marks: MOST.marks - next.items.length, bytes: spareBytes(next) });
      if (!marks.length) { layer = picked; return toast(full, true); }
      layer = id;
      unused = false;
      before = tool = 'select';
      commit({ ...next, items: [...next.items, ...marks] }, []);
      photo = { seen: seenPhoto, place, id, ink, detail: 50 };
      refresh();
      canvas.focus({ preventScroll: true });
    } catch (err) { toast(err.message, true); }
    finally { working(''); if (unused) save(); }
  }
  // The same photo with fewer or more lines. Still the one step of Undo that brought it in.
  async function redetail(detail) {
    const mine = photo;
    if (!mine || mine.detail === detail) return;
    mine.detail = detail;
    working('Finding the lines…');
    try {
      const lines = await findLines(mine.seen, detail / 100);
      if (!lines || photo !== mine) return;
      const kept = page().items.filter(o => layerOf(o) !== mine.id), bare = { ...page(), items: kept };
      if (gesture) abandon();
      apply({ ...bare, items: [...kept, ...asMarks(lines, mine.place, { ink: mine.ink, layer: mine.id, marks: MOST.marks - kept.length, bytes: spareBytes(bare) })] }, []);
    } catch (err) { toast(err.message, true); }
    finally { if (photo !== mine || mine.detail === detail) working(''); }
  }
  $('#skDetail input').onchange = e => redetail(Number(e.target.value));

  const here = e => root.classList.contains('active') && pages && !dialog.open && !document.querySelector('dialog[open]') && !e.target.closest?.('input, textarea, select, [contenteditable], #assistant');
  const NOTE = 'Marks from Sketch in Prompt Maker';
  for (const type of ['copy', 'cut']) document.addEventListener(type, e => {
    if (!here(e) || !idle() || !copy()) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', NOTE); // (so an older picture on the clipboard isn't pasted instead)
    if (type === 'cut') remove();
  });
  document.addEventListener('paste', e => {
    if (!here(e) || !idle()) return;
    if (!clip || e.clipboardData?.getData('text/plain') !== NOTE) return; // (a picture is taken by from-photo.js)
    e.preventDefault();
    paste();
  });

  // ---------- the bucket ----------
  const readable = p => { const made = paint(document.createElement('canvas'), p, 2, shelf.get); return [made.getContext('2d').getImageData(0, 0, made.width, made.height).data, made.width, made.height]; };
  function pour(x, y) {
    if (!free() || !room(1)) return;
    const v = seen(), [paperW, paperH] = paper(), unlike = set.pour.unlike / 100 * 255, on = x >= 0 && y >= 0 && x < paperW && y < paperH;
    // Close up, the part in view is looked at, twice as fine as you see it. An area that runs on past the edge of
    // the view is looked for on the whole paper instead.
    let found = null;
    for (const view of page().view && on && v.zoom >= 1 ? [page().view, undefined] : [page().view]) {
      const p = { ...page(), view }, s = seen(p), fine = 2 * s.zoom, [data, w, h] = readable(p);
      const at = [Math.floor((x - s.x) * fine), Math.floor((y - s.y) * fine)];
      if (at[0] < 0 || at[1] < 0 || at[0] >= w || at[1] >= h) return;
      found = { ...area(data, w, h, ...at, unlike), p, s, fine, w, h, colour: M.hexOf([0, 1, 2].map(i => data[(at[1] * w + at[0]) * 4 + i])) };
      const [left, top, right, bottom] = found.box;
      const runsOn = (left === 0 && s.x > 0) || (top === 0 && s.y > 0) || (right === w - 1 && s.x + s.w < paperW - .01) || (bottom === h - 1 && s.y + s.h < paperH - .01);
      if (!runsOn) break;
    }
    const { mask, w, h, s, fine, p, count } = found, ink = set.ink, opacity = set.pour.opacity;
    const { items } = page(), mine = items.map((_, i) => i).filter(i => layerOf(items[i]) === layer);
    // An area that was filled before takes the new colour: no second one on top.
    const old = mine.findLast(i => touches(items[i], x, y, 0, true));
    if (old !== undefined && items[old].kind === 'fill' && !items[old].rubs) {
      const o = items[old], rings = o.rings.map(r => M.placed(r, o));
      const size = Math.abs(rings.reduce((sum, r) => { let a = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1]; return sum + a / 2; }, 0)), edge = rings.reduce((n, r) => { for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) n += Math.hypot(r[i] - r[j], r[i + 1] - r[j + 1]); return n; }, 0);
      if (Math.abs(size - count / fine ** 2) < edge * 1.6 + size * .02) {
        const { opacity: _, ...rest } = o, next = { ...rest, ink, ...(opacity < 1 ? { opacity } : {}) };
        if (next.ink !== o.ink || next.opacity !== o.opacity) { useUp(ink); commit(withItems(items.with(old, next)), []); }
        return;
      }
    }
    // Over what is drawn inside the area and under the lines round it.
    const inner = resized(mask, w, h, -3), solid = inner.includes(1), look2 = document.createElement('canvas');
    const covers = n => {
      paintLayer(look2, p, layer, .5, shelf.get, { clear: true, from: n });
      const { width, height } = look2, { data } = look2.getContext('2d').getImageData(0, 0, width, height);
      let hits = 0;
      for (let yy = 0; yy < height; yy++) for (let xx = 0; xx < width; xx++) if (data[(yy * width + xx) * 4 + 3] > 40 && inner[(yy * 4 + 2) * w + xx * 4 + 2] && ++hits > 2) return true;
      return false;
    };
    const place = solid ? placeFor(mine.length, covers) : mine.length, over = place === mine.length;
    const rings = traced(resized(mask, w, h, over ? 1 : 2), w, h).map(r => r.map((n, i) => (i % 2 ? s.y : s.x) + n / fine));
    if (!rings.length) return toast('That spot is too small to fill. Zoom in and try again.', true);
    const { packed, ...box } = M.boxed(rings);
    const made = M.onLayer({ kind: 'fill', ink, weight: 1, fill: true, label: '', ...box, rings: packed, ...(opacity < 1 ? { opacity } : {}) }, layer);
    useUp(ink);
    commit(withItems(items.toSpliced(over ? items.length : mine[place], 0, made)), []);
  }

  // ---------- frame, paper, sketches ----------
  frame.onchange = () => {
    const [width, height] = FRAMES[frame.value], [oldWidth, oldHeight] = paper();
    const sx = width / oldWidth, sy = height / oldHeight, view = page().view;
    // People and pictures keep their proportions, and so does anything turned: the middle moves, and the size comes
    // back when the shape does (never past what can be saved).
    const grown = Math.sqrt(sx * sy), sized = o => Math.min(grown, Math.max(1, (o.kind === 'person' ? MOST.person : MOST.box) / Math.max(o.w, o.h)));
    const even = o => (k => M.changed(o, { x: (o.x + o.w / 2) * sx - o.w * k / 2, y: (o.y + o.h / 2) * sy - o.h * k / 2, w: o.w * k, h: o.h * k }))(sized(o));
    const items = page().items.map(o => (o.kind === 'person' || o.kind === 'picture' || o.turn ? even(o)
      : M.changed(o, { x: o.x * sx, w: o.w * sx, y: o.y * sy, h: o.h * sy }, [sx, 0, 0, sy, 0, 0])));
    commit(viewed({ ...page(), frame: frame.value, items }, view && [view[0], tidy(view[1] * sx), tidy(view[2] * sy)]), []);
  };
  function paperColour(colour, done) {
    const { paper: _, ...rest } = page(), next = colour === '#ffffff' ? rest : { ...rest, paper: colour };
    if (!done) { pending = next; board.show(next); return; }
    if ((page().paper || '#ffffff') === colour) return putBack();
    commit(next);
  }
  $('#skPapers').onclick = e => { const b = e.target.closest('[data-paper]'); if (b) paperColour(b.dataset.paper, true); };
  $('#skPaperColour').oninput = e => paperColour(e.target.value, false);
  $('#skPaperColour').onchange = e => paperColour(e.target.value, true);
  $('#skShowGrid').onchange = e => { set.grid = e.target.checked; keep(); refresh(); };
  $('#skSnap').onchange = e => { set.snap = e.target.checked; if (set.snap) set.grid = true; keep(); refresh(); };
  $('#skCellSize').onchange = e => { set.cell = Number(e.target.value); keep(); refresh(); };

  $('#skUndo').onclick = () => history(undo, redo);
  $('#skRedo').onclick = () => history(redo, undo);
  $('#skDelete').onclick = remove;
  $('#skEdit').onclick = editLabel;
  $('#skDouble').onclick = () => { copy(); paste(); };
  $('#skPose').onclick = () => { reposing = !reposing; if (reposing) openPanel('#skPeoplePanel'); refresh(); };
  $('#skBack').onclick = () => order('back');
  $('#skFront').onclick = () => order('front');
  $('#skFlipAcross').onclick = () => flip(true);
  $('#skFlipOver').onclick = () => flip(false);
  $('#skGroup').onclick = group;
  $('#skArrange').onclick = e => {
    const { order: to, align, spread } = e.target.closest('button')?.dataset || {}, [w, h] = paper();
    if (to) order(to);
    if (align) lineUp(M.aligned(page().items, picks, align, { x: 0, y: 0, w, h }));
    if (spread) lineUp(M.spread(page().items, picks, spread === 'across'));
  };
  document.addEventListener('pointerdown', e => { if (!e.target.closest?.('#skArrange')) $('#skArrange').open = false; }, true);
  const stays = () => { const can = M.reachable(page()); return page().items.some(o => !can(o)); }; // (on a locked or hidden layer)
  $('#skClear').onclick = () => ask(stays() ? 'Clear this sketch? Locked and hidden layers stay.' : 'Clear this sketch?', () => commit(M.cleared(page()), []));
  $('#skRemove').onclick = () => ask(keeper.able ? 'Delete this sketch? You can bring it back from Earlier versions for up to 30 days.' : 'Delete this sketch?', () => {
    keeper.leaving(page());
    pages.splice(current, 1);
    if (!pages.length) pages.push({ frame: 'square', items: [] });
    switchPage(Math.min(current, pages.length - 1));
  });
  function newPage(copied) {
    if (pages.length >= 100) return toast('Delete a sketch first to make room for another.', true);
    // Edits always replace a page, so copies can share the original until then.
    pages.push(copied ? page() : { frame: page().frame, items: [] });
    switchPage(pages.length - 1);
  }
  // People sent from the Pose tab: a sketch of the pose picture's shape with them in it, ready to draw around.
  // An empty sketch is used as it is; otherwise a new one is added.
  async function addPage(frameId, marks) {
    changing.end();
    await open();
    if (!pages) throw new Error('Couldn’t open your sketches. Open Sketch and try again.');
    if (!marks.every(poseAllowed)) throw new Error('This pose is hidden in this browser.');
    const items = marks.map(mark => ({ kind: 'person', ink: INKS.Charcoal, weight: 9, fill: false, label: '', ...mark }));
    const made = { frame: frameId, items };
    if (page().items.length) {
      if (pages.length >= 100) throw new Error('Delete a sketch first to make room for another.');
      pages.push(made);
      current = pages.length - 1;
    } else pages[current] = made;
    switchPage(current);
  }
  const clearVersions = earlierVersions({
    button: $('#skEarlier'), kind: 'sketch', one: 'sketch', api, toast, pages: () => pages, page,
    async paint(el, p) { await shelf.ready(p); paint(el, p, 1 / 6, shelf.get); },
    back(p, deleted) {
      if (!deleted) return commit(p, []);
      if (pages.length >= 100) throw new Error('Delete a sketch first to make room for this one.');
      pages.push(p);
      switchPage(pages.length - 1);
    },
  });
  $('#skNew').onclick = () => newPage(false);
  $('#skCopy').onclick = () => newPage(true);
  // The finished picture: everything in it is here, and nothing is half dragged.
  async function finished() {
    settle();
    if (!(await shelf.ready(page()))) throw new Error('A picture in this sketch couldn’t be opened. Delete it or bring it in again.');
    board.forget(); // (painted afresh: parts of it were painted at different moments, and edges can differ by a hair)
    board.show(page());
    return canvas.toDataURL();
  }
  $('#skDownload').onclick = async () => { const name = `sketch-${current + 1}.png`; try { savePicture(name, await finished()); } catch (err) { toast(err.message, true); } };
  useButton.onclick = async () => {
    sending = useButton.disabled = true;
    try {
      const drawn = page(), make = changing.make; // (what was on screen when the button was pressed)
      await whenSaved(() => saving);
      const image = await finished(), source = { kind: 'sketch', page: visiblePage(page()) };
      if (page() !== drawn) throw new Error('The sketch changed before the picture was ready. Try again.');
      if (make) await make(image, source, canvas.width / canvas.height);
      else await use(image, canvas.width / canvas.height, Number($('#skSlot').value), source);
    }
    catch (err) { toast(err.message, true); }
    finally { sending = false; refresh(); }
  };
  function openPanel(id) {
    const panel = $(id);
    panel.open = true;
    panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------- picking a tool ----------
  function choose(kind) {
    if (kind !== 'dropper' && kind !== 'slide') before = kind;
    tool = kind;
    if (BRUSHES.includes(kind)) { set.brush = kind; keep(); }
    picks = [];
    refresh();
    canvas.focus({ preventScroll: true });
  }
  $('.sk-desk').addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button || gesture) return;
    const { tool: kind, fill, whole, person, open: opens } = button.dataset;
    const { x, y, w, h } = seen(), middle = [x + w / 2, y + h / 2]; // of what you see
    if (person) {
      if (reposing && pick()?.kind === 'person') return repose(people[person].mark);
      before = tool = 'select';
      return add(makePerson(people[person].mark, ...middle));
    }
    if (opens) return openPanel('#skPeoplePanel');
    if (SHAPES.includes(kind)) { before = tool = kind; if (!add(makeItem(kind, ...middle))) refresh(); return; } // (and dragging on the paper draws more of them)
    if (kind) return choose(kind);
    if (fill) { set.shape.fill = fill === 'true'; keep(); if (picks.length) restyle({ fill: fill === 'true' }, true); else refresh(); }
    if (whole) { set.eraser.whole = whole === 'true'; keep(); refresh(); }
  });

  // ---------- the pointer ----------
  // Positions are in paper pixels. scale: how much paper one pixel of the screen covers.
  const scale = () => seen().w / (canvas.getBoundingClientRect().width || 1);
  function spot(e) {
    const rect = canvas.getBoundingClientRect(), v = seen();
    return [v.x + (e.clientX - rect.left) / rect.width * v.w, v.y + (e.clientY - rect.top) / rect.height * v.h];
  }
  function position(e) {
    const fine = seen().zoom > 1 ? 100 : 1; // whole pixels, and finer close up
    return spot(e).map(n => Math.round(n * fine) / fine);
  }
  const caught = n => (set.snap ? Math.round(n / set.cell) * set.cell : n); // on the grid, when it catches
  // How far these marks really move: their middle stays on the paper (or in view, zoomed out), and their nearest
  // edge catches on the grid. One already past the edge stays where it was until it is moved back.
  function within(items, dx, dy, was = items) {
    const box = M.boundsOf(items), v = seen(), size = paper(), [oldX, oldY] = M.centre(M.boundsOf(was));
    if (set.snap && (dx || dy)) {
      const near = (at, long, by) => { const sides = [at, at + long, at + long / 2].map(n => caught(n + by) - n); return sides.reduce((a, b) => (Math.abs(b - by) < Math.abs(a - by) ? b : a)); };
      dx = near(box.x, box.w, dx); dy = near(box.y, box.h, dy);
    }
    const [mx, my] = M.centre(box);
    return [clamp(mx + dx, Math.min(0, v.x, oldX), Math.max(size[0], v.x + v.w, oldX)) - mx, clamp(my + dy, Math.min(0, v.y, oldY), Math.max(size[1], v.y + v.h, oldY)) - my];
  }
  // What a press at this spot takes hold of.
  function grip(x, y, touch) {
    const at = dots();
    if (!at) return null;
    const reach = (touch ? 22 : 13) * scale(), near = ([px, py]) => Math.hypot(x - px, y - py);
    let best = null, least = reach;
    for (const c of at.corners || []) if (near(c) < least) { least = near(c); best = { action: 'pull', corner: [c[2], c[3]] }; }
    for (const c of at.ends || []) if (near(c) < least) { least = near(c); best = { action: 'end', end: c[2] }; }
    if (at.turn && near(at.turn) < least) best = { action: 'turn' };
    return best;
  }
  function hit(x, y, slack = 6 * scale()) {
    const { items } = page(), can = M.reachable(page());
    return M.drawingOrder(page()).findLast(i => can(items[i]) && touches(items[i], x, y, slack)) ?? -1;
  }
  const onPicks = (x, y) => picks.some(i => touches(page().items[i], x, y, 6 * scale()));

  function takeColour(e, done) {
    const rect = canvas.getBoundingClientRect(), x = Math.floor((e.clientX - rect.left) / rect.width * canvas.width), y = Math.floor((e.clientY - rect.top) / rect.height * canvas.height);
    const inside = x >= 0 && y >= 0 && x < canvas.width && y < canvas.height, ink = inside ? M.hexOf([...canvas.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3)) : null;
    if (ink) { circle(...spot(e), ink); colours.show(ink); }
    if (!done) return;
    cursor.hidden = true;
    if (ink) { set.ink = ink; useUp(ink); keep(); }
    if (tool === 'dropper') tool = before;
    refresh();
  }

  // -- lines --
  function lineAt(e) {
    const [x, y] = spot(e), g = gesture;
    let force = 1;
    if (g.pressed) { force = clamp(e.pressure, 0, 1); g.force = g.force === undefined ? force : g.force + (force - g.force) * .4; force = g.force; } // (a pen's own trembling smoothed)
    return [x, y, force];
  }
  function startLine(e) {
    const g = gesture, own = set[tool];
    g.pressed = e.pointerType === 'pen' && e.pressure > 0 && tool !== 'marker';
    g.steady = set.steady / 100;
    g.points = [lineAt(e)];
    g.tip = g.points[0];
    board.begin(page(), layer, { brush: tool, weight: own.size, ink: set.ink, opacity: own.opacity, pressed: g.pressed });
    board.extend(g.points);
  }
  // Every spot the hand was at, also those between two frames.
  function lead(e, done) {
    const g = gesture, between = e.getCoalescedEvents?.() || [], all = done || !between.length ? [e] : between, was = g.points.length;
    if (e.shiftKey && g.action !== 'whole') {
      g.straight ??= g.points.length;
      const from = g.points[g.straight - 1], end = M.straightTo(from, spot(e).map(caught));
      g.pulled = [...g.points.slice(0, g.straight), [...end, from[2]]];
      return board.extend(g.pulled, true);
    }
    if (g.straight) { g.points = g.pulled; g.tip = g.points.at(-1); g.straight = g.pulled = undefined; }
    for (const one of all) {
      const at = lineAt(one);
      if (done && one.pointerType === 'pen') at[2] = g.points.at(-1)[2]; // (a pen lifting off presses nothing)
      const tip = done ? at : g.steady ? M.pulled(g.tip, at, g.steady ** 2 * 90 * scale()) : at;
      if (!tip) continue;
      const next = [tip[0], tip[1], at[2]];
      if (Math.hypot(next[0] - g.tip[0], next[1] - g.tip[1]) < .35 * scale()) continue;
      g.points.push(next);
      g.tip = next;
    }
    if (g.points.length > was) board.extend(g.points);
  }
  // The line as it is kept: as few points as draw the same curve.
  function thinned(points, wide) {
    const fine = Math.max(1, seen().zoom), smooth = points.length > 2 ? M.trail(points, 0, clamp(1.5 / fine, .1, 1.5)) : points;
    if (points.length > 2) smooth.push(points.at(-1));
    return M.fewer(smooth, .3 / fine, wide / 2).slice(0, 9000);
  }
  const bounds = points => { const f = seen(), [w, h] = paper(), min = [Math.min(0, f.x) - 256, Math.min(0, f.y) - 256], max = [Math.max(w, f.x + f.w) + 256, Math.max(h, f.y + f.h) + 256]; return points.map(([x, y, p]) => [clamp(x, min[0], max[0]), clamp(y, min[1], max[1]), p]); };
  function endLine() {
    const g = gesture, own = set[tool], points = thinned(bounds(g.pulled || g.points), g.pressed ? own.size : 0);
    const { packed: [path], ...box } = M.boxed([points.flatMap(([x, y]) => [x, y])]);
    board.finish();
    useUp(set.ink);
    add({ kind: 'pen', brush: tool, ink: set.ink, weight: own.size, fill: false, label: '', ...box, path, ...(g.pressed ? { force: M.packForce(points.map(p => p[2])) } : {}), ...(own.opacity < 1 ? { opacity: own.opacity } : {}) }, { pickIt: false });
  }

  // -- the eraser --
  function startRub(e) {
    gesture.points = [lineAt(e)];
    gesture.tip = gesture.points[0];
    gesture.steady = 0;
    board.begin(page(), layer, { size: set.eraser.size, soft: set.eraser.soft });
    board.extend(gesture.points);
  }
  function endRub() {
    const { size, soft } = set.eraser, points = thinned(bounds(gesture.pulled || gesture.points), 0);
    const { packed: [path], ...box } = M.boxed([points.flatMap(([x, y]) => [x, y])]);
    board.finish();
    const [next, id] = M.withRub(page(), { size, soft, ...box, path }), reach = { x: box.x - size / 2 - 1, y: box.y - size / 2 - 1, w: box.w + size + 2, h: box.h + size + 2 };
    let hits = 0;
    const items = next.items.map(o => {
      if (layerOf(o) !== layer || !poseAllowed(o)) return o;
      const ink = M.inkBounds(o);
      if (!M.meet(ink, reach) || !M.crosses(points, size, ink)) return o;
      hits++;
      const rubbed = { ...o, rubs: [...(o.rubs || []), [id]] };
      // All of it rubbed out? Then it is gone, not an invisible thing to trip over later.
      const over = rubbed.rubs.map(([n, ...m]) => rubBounds(next.rubs[n], m.length ? m : M.SAME)), left = Math.min(...over.map(b => b.x)), top = Math.min(...over.map(b => b.y));
      const covered = left <= ink.x + 3 && top <= ink.y + 3 && Math.max(...over.map(b => b.x + b.w)) >= ink.x + ink.w - 3 && Math.max(...over.map(b => b.y + b.h)) >= ink.y + ink.h - 3;
      return covered && (o.kind !== 'picture' || shelf.get(o.file)) && vanished(next, rubbed, shelf.get) ? null : rubbed;
    }).filter(Boolean);
    if (hits) commit({ ...next, items }, []); else refresh();
  }
  function takeWhole(e) {
    const g = gesture, to = spot(e), from = g.last || to, slack = Math.max(set.eraser.size / 2, 3 * scale()), long = Math.hypot(to[0] - from[0], to[1] - from[1]), steps = Math.max(1, Math.ceil(long / Math.max(2, slack / 2)));
    const was = g.gone.size;
    for (let i = 1; i <= steps; i++) {
      const x = from[0] + (to[0] - from[0]) * i / steps, y = from[1] + (to[1] - from[1]) * i / steps;
      for (const o of g.items) if (!g.gone.has(o) && touches(o, x, y, slack, true)) for (const mate of o.group ? g.items : [o]) if (mate === o || mate.group === o.group) g.gone.add(mate);
    }
    g.last = to;
    if (g.gone.size > was) board.show(page(), { hide: g.gone });
  }

  // Pointer capture lets a shape start in the palette and end on the paper
  // with a mouse, stylus or finger. A plain button activation places it centrally.
  let dragged = false;
  root.addEventListener('click', e => {
    if (dragged && e.detail && e.target.closest('[data-tool], [data-person]')) e.stopPropagation();
    dragged = false;
  }, true);
  const middleOf = () => { const [a, b] = [...fingers.values()]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, far: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])) }; };
  root.onpointerdown = e => {
    if (e.pointerType === 'touch' && e.target === canvas) {
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      // A second finger: the two hold the paper. A line only just begun was the first of them landing.
      if (fingers.size === 2 && pages && (!gesture || (gesture.touch && Date.now() - gesture.at < 350))) {
        if (gesture) abandon();
        const { x, y, far } = middleOf(), rect = canvas.getBoundingClientRect(), v = seen();
        canvas.setPointerCapture(e.pointerId);
        gesture = { id: e.pointerId, action: 'pinch', far, zoom: v.zoom, on: [v.x + (x - rect.left) / rect.width * v.w, v.y + (y - rect.top) / rect.height * v.h] };
        return;
      }
    }
    if (gesture || !pages || (e.button !== 0 && e.button !== 1) || !e.isPrimary || pending) return;
    dragged = false;
    const button = e.target.closest('[data-tool], [data-person]');
    const mark = people[button?.dataset.person]?.mark;
    const kind = mark ? 'person' : button?.dataset.tool;
    if (e.target !== canvas && !SHAPES.includes(kind) && !mark) return;
    if (e.button === 1) { if (e.target !== canvas) return; e.preventDefault(); }
    const [x, y] = position(e), touch = e.pointerType === 'touch';
    let action = kind ? 'place' : space || e.button === 1 ? 'slide' : e.altKey && (BRUSHES.includes(tool) || tool === 'pour') ? 'dropper' : tool, more = {};
    if (action === 'picture') return $('#skFromFile').click();
    if (action === 'select' || SHAPES.includes(action)) {
      const held = grip(x, y, touch);
      if (held) { more = held; action = held.action; }
      else if (action !== 'select') { action = onPicks(x, y) ? 'move' : 'shape'; if (action === 'shape' && !free()) return; }
      else {
        const at = hit(x, y, (touch ? 12 : 6) * scale());
        if (at < 0) { action = 'box'; more = { had: e.shiftKey ? picks : [] }; if (!e.shiftKey) picks = []; }
        else {
          const all = M.withGroups(page(), [at]);
          if (e.shiftKey) { // one more, or one less
            const now = new Set(picks);
            for (const i of all) if (picks.includes(at)) now.delete(i); else now.add(i);
            picks = [...now].sort((a, b) => a - b);
            layer = layerOf(page().items[at]);
            return refresh();
          }
          if (picks.includes(at)) more = { alone: picks.length > all.length ? all : null };
          else picks = all;
          layer = layerOf(page().items[at]);
          action = 'move';
        }
      }
    } else if (BRUSHES.includes(action)) { if (!free() || !room(1)) return; action = 'line'; }
    else if (action === 'eraser') { if (!free()) return; action = set.eraser.whole ? 'whole' : 'rub'; }
    (button || canvas).setPointerCapture(e.pointerId);
    gesture = { id: e.pointerId, action, kind, mark, x, y, touch, at: Date.now(), from: seen(), start: [e.clientX, e.clientY], ...more };
    if (action === 'line') startLine(e);
    if (action === 'rub') startRub(e);
    if (action === 'whole') { gesture.gone = new Set(); gesture.items = page().items.filter(o => layerOf(o) === layer && poseAllowed(o)); takeWhole(e); }
    if (action === 'dropper') takeColour(e);
    if (action === 'slide') canvas.style.cursor = 'grabbing';
    if (action === 'move' || action === 'box') refresh();
  };
  function drawnShape(e) {
    const g = gesture, from = [g.x, g.y].map(caught);
    let [x, y] = position(e).map(caught);
    if (isSegment(tool)) {
      if (e.shiftKey) [x, y] = M.straightTo(from, [x, y], 22.5);
      return Math.hypot(x - from[0], y - from[1]) < 16 / Math.max(1, seen().zoom) ? null : { kind: tool, ...styled(), label: '', x: tidy(from[0]), y: tidy(from[1]), w: tidy(x - from[0]), h: tidy(y - from[1]) };
    }
    let w = x - from[0], h = y - from[1];
    if (Math.max(Math.abs(w), Math.abs(h)) < 8 * scale()) return null;
    if (e.shiftKey) { const side = Math.max(Math.abs(w), Math.abs(h)); w = side * (Math.sign(w) || 1); h = side * (Math.sign(h) || 1); }
    return { kind: tool, ...styled(), label: '', x: tidy(Math.min(from[0], from[0] + w)), y: tidy(Math.min(from[1], from[1] + h)), w: Math.max(4, tidy(Math.abs(w))), h: Math.max(4, tidy(Math.abs(h))) };
  }
  const withMade = item => ({ ...page(), items: [...page().items, M.onLayer(item, layer)] });
  // The picks as they are now that the pointer is here.
  function pulledPicks(e, x, y) {
    const g = gesture, items = chosen(), dx = x - g.x, dy = y - g.y;
    if (g.action === 'move') { const by = within(items, dx, dy); return changedPicks(o => M.moved(o, ...by)); }
    const box = items.length === 1 ? items[0] : M.boundsOf(items), [cx, cy] = M.centre(box);
    if (g.action === 'turn') {
      const angle = (px, py) => Math.atan2(py - cy, px - cx) * 180 / Math.PI, was = items.length === 1 ? items[0].turn || 0 : 0;
      let turn = was + angle(x, y) - angle(g.x, g.y);
      const step = e.shiftKey ? 15 : 45, near = Math.round(turn / step) * step;
      if (e.shiftKey || Math.abs(turn - near) < 2) turn = near;
      $('#skTip').textContent = `Turned ${Math.round(M.wrapped(turn))}°`;
      return changedPicks(o => M.turnedBy(o, turn - was, cx, cy));
    }
    if (g.action === 'end') {
      const o = items[0], start = g.end === 'start', fixed = start ? [o.x + o.w, o.y + o.h] : [o.x, o.y];
      let to = (start ? [o.x + dx, o.y + dy] : [o.x + o.w + dx, o.y + o.h + dy]).map(caught);
      if (e.shiftKey) to = M.straightTo(fixed, to, 22.5);
      if (Math.hypot(to[0] - fixed[0], to[1] - fixed[1]) < 4) return page();
      const [a, b] = start ? [to, fixed] : [fixed, to];
      return changedPicks(() => M.changed(o, { x: tidy(a[0]), y: tidy(a[1]), w: tidy(clamp(b[0] - a[0], -MOST.box, MOST.box)), h: tidy(clamp(b[1] - a[1], -MOST.box, MOST.box)) }));
    }
    const [sx, sy] = g.corner, corner = M.corners(box)[sy < 0 ? (sx < 0 ? 0 : 1) : sx < 0 ? 3 : 2];
    const by = set.snap && !box.turn ? [caught(corner[0] + dx) - corner[0], caught(corner[1] + dy) - corner[1]] : [dx, dy];
    if (items.length === 1) return changedPicks(o => M.stretched(o, g.corner, ...by, { even: e.shiftKey || ['person', 'picture'].includes(o.kind), least: Math.min(16, 16 / seen().zoom * 2) }));
    const grown = M.stretched({ ...box, x: box.x, y: box.y, w: Math.max(1, box.w), h: Math.max(1, box.h) }, g.corner, ...by, { even: true, least: 8 });
    let k = grown.w / Math.max(1, box.w);
    for (const o of items) k = Math.min(k, Math.max(1, (o.kind === 'person' ? MOST.person : MOST.box) / Math.max(Math.abs(o.w), Math.abs(o.h))));
    const [ax, ay] = [cx - sx * box.w / 2, cy - sy * box.h / 2];
    return changedPicks(o => M.sizedBy(o, k, ax, ay));
  }
  function track(e, done) {
    const g = gesture;
    if (g.action === 'pinch') {
      if (fingers.size < 2) return;
      const { x, y, far } = middleOf(), rect = canvas.getBoundingClientRect(), zoom = clamp(g.zoom * far / g.far, ...ZOOM), [w, h] = paper();
      return look(zoom, g.on[0] - (x - rect.left) / rect.width * w / zoom, g.on[1] - (y - rect.top) / rect.height * h / zoom, !done);
    }
    if (g.action === 'slide') {
      const { from, start } = g, by = scale();
      return look(from.zoom, from.x - (e.clientX - start[0]) * by, from.y - (e.clientY - start[1]) * by, !done);
    }
    if (g.action === 'dropper') return takeColour(e, done);
    if (g.action === 'line' || g.action === 'rub') {
      lead(e, done);
      if (done) { if (g.action === 'line') endLine(); else endRub(); }
      return;
    }
    if (g.action === 'whole') {
      if (!done) return takeWhole(e);
      const { gone } = g;
      if (gone.size) commit(withItems(page().items.filter(o => !gone.has(o))), []); else putBack();
      return;
    }
    const [x, y] = position(e), v = seen(), inside = x >= v.x && y >= v.y && x < v.x + v.w && y < v.y + v.h, went = Math.hypot(e.clientX - g.start[0], e.clientY - g.start[1]) > 3;
    if (g.action === 'text') { if (done && inside && free()) writeAt(x, y); }
    else if (g.action === 'pour') { if (done && inside) pour(...spot(e)); }
    else if (g.action === 'place') {
      if (Math.hypot(e.clientX - g.start[0], e.clientY - g.start[1]) > 8) dragged = true;
      if (!inside) return putBack();
      const item = g.mark ? makePerson(g.mark, x, y) : makeItem(g.kind, x, y);
      if (done) { pending = null; before = tool = g.mark ? 'select' : g.kind; if (!add(item)) refresh(); }
      else { picks = []; passing(withMade(item)); }
    } else if (g.action === 'shape') {
      const item = drawnShape(e);
      if (!done) { if (item) { picks = []; passing(withMade(item)); } else if (pending) putBack(); return; }
      pending = null;
      if (item) return void add(item);
      // A plain click with a shape in hand picks what is there, as Select does.
      const at = hit(x, y);
      before = tool = 'select';
      picks = at < 0 ? [] : M.withGroups(page(), [at]);
      if (at >= 0) layer = layerOf(page().items[at]);
      refresh();
    } else if (g.action === 'box') {
      const box = { x: Math.min(x, g.x), y: Math.min(y, g.y), w: Math.abs(x - g.x), h: Math.abs(y - g.y) }, host = $('#skBox');
      host.hidden = done || !went;
      Object.assign(host.style, { left: share(box.x - v.x, v.w), top: share(box.y - v.y, v.h), width: share(box.w, v.w), height: share(box.h, v.h) });
      if (!went) return;
      const { items } = page(), can = M.reachable(page());
      const found = items.map((_, i) => i).filter(i => can(items[i]) && M.meet(M.boundsOf([items[i]]), box) && (items[i].kind !== 'pen' || !items[i].brush || M.crosses(turnedPoints(items[i]), 1, box)));
      picks = M.withGroups(page(), [...g.had, ...found]);
      if (done) { if (picks.length) layer = layerOf(items[picks.at(-1)]); refresh(); } else { overlay(); options(); }
    } else {
      if (!went && !g.moving) { if (done) { if (g.alone) picks = g.alone; putBack(); } return; }
      g.moving = true;
      const next = pulledPicks(e, x, y);
      if (!done) return passing(next);
      if (next.items.some((o, i) => o !== page().items[i] && JSON.stringify(o) !== JSON.stringify(page().items[i]))) commit(next); else putBack();
    }
  }
  const turnedPoints = o => { const [cx, cy] = M.centre(o), a = (o.turn || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return pointsOf(o).map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]); };
  // Puts back what was being dragged.
  function abandon() {
    const { action, id, from } = gesture;
    gesture = null;
    for (const el of [canvas, ...root.querySelectorAll('[data-tool], [data-person]')]) if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
    board.finish();
    $('#skBox').hidden = cursor.hidden = true;
    if (action === 'slide') { pending = null; return look(from.zoom, from.x, from.y); }
    if (action === 'pinch') return look(...Object.values(seen()).slice(0, 3));
    if (action === 'box') picks = [];
    putBack();
  }
  root.onpointermove = e => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (gesture?.id === e.pointerId || gesture?.action === 'pinch') track(e, false);
    if (!pages || e.target !== canvas) return;
    if ((BRUSHES.includes(tool) || tool === 'eraser') && (!gesture || ['line', 'rub', 'whole'].includes(gesture.action)) && (e.pointerType !== 'touch' || gesture)) { clearTimeout(shownFor); circle(...spot(e)); }
    else if (!gesture && tool === 'dropper') { cursor.hidden = true; }
    else if (!gesture && (tool === 'select' || SHAPES.includes(tool))) {
      const [x, y] = position(e), held = grip(x, y), turned = picks.length === 1 ? page().items[picks[0]]?.turn || 0 : 0;
      const slant = held?.corner && (Math.round((Math.atan2(held.corner[1], held.corner[0]) * 180 / Math.PI + turned) / 45) % 4 + 4) % 4;
      canvas.style.cursor = held ? (held.action === 'turn' ? 'grab' : held.action === 'end' ? 'move' : ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][slant])
        : tool === 'select' ? (hit(x, y) >= 0 ? 'move' : 'default') : onPicks(x, y) ? 'move' : 'crosshair';
    }
  };
  canvas.addEventListener('pointerleave', () => { if (!gesture) cursor.hidden = true; });
  root.onpointerup = e => {
    if (gesture?.action === 'pinch' && fingers.has(e.pointerId)) { track(e, true); gesture = null; fingers.clear(); return refresh(); }
    fingers.delete(e.pointerId);
    if (gesture?.id !== e.pointerId) return;
    const { action } = gesture;
    try { track(e, true); } finally { gesture = null; } // (nothing stays in the hand, whatever happens)
    if (e.pointerType === 'touch') cursor.hidden = true;
    if (action === 'slide') refresh(); // the hand opens again
    else options();
  };
  root.onlostpointercapture = root.onpointercancel = e => {
    fingers.delete(e.pointerId);
    if (gesture?.id !== e.pointerId) return;
    if (gesture.action === 'slide') { gesture = null; look(...Object.values(seen()).slice(0, 3)); } // stays where it got to
    else abandon();
  };
  canvas.addEventListener('wheel', e => { // pinch, or Ctrl + wheel: the plain wheel still scrolls the page
    if ((!e.ctrlKey && !e.metaKey) || !idle() || !pages) return;
    e.preventDefault();
    zoomTo(seen().zoom * Math.exp(-e.deltaY / 300), ...position(e)); // towards the pointer
  }, { passive: false });
  canvas.ondblclick = e => {
    if (tool !== 'select') return;
    if (picks.length < 2) return editLabel();
    const at = hit(...position(e)); // one mark out of a group
    if (at >= 0) { picks = [at]; refresh(); }
  };

  // ---------- the keyboard ----------
  root.onkeyup = e => { if (e.key === ' ' && space) { space = false; if (!gesture) refresh(); } };
  root.onkeydown = e => {
    if (dialog.open || !pages || e.target.matches('.change-line textarea')) return;
    const key = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
    if (key === 'escape' && gesture) { e.preventDefault(); e.stopPropagation(); return abandon(); }
    if (gesture || e.target.matches('input:not([type=range]):not([type=checkbox]), select')) return;
    if (ctrl) {
      const does = { z: () => history(...(e.shiftKey ? [redo, undo] : [undo, redo])), y: () => history(redo, undo), d: () => { if (copy()) paste(); }, a: selectAll, g: group }[key];
      if (does && !e.altKey) { e.preventDefault(); does(); }
      return;
    }
    if (e.altKey) return;
    if (key === 'escape' && $('#skArrange').open) { $('#skArrange').open = false; $('#skArrange summary').focus(); return e.preventDefault(); }
    const on = e.target === canvas, ranging = e.target.matches('input[type=range]');
    if (key === '[' || key === ']') { // smaller, bigger
      const size = dial().size;
      if (size) { const by = Math.max(1, Math.round(size * .1)); resize(key === '[' ? size - by : size + by, true); }
      return e.preventDefault();
    }
    const letter = Object.keys(tools).find(kind => tools[kind][1].toLowerCase() === key);
    if (letter && !e.shiftKey) { e.preventDefault(); return choose(letter); } // (a shape by its letter is drawn by dragging)
    if ((key === 'delete' || key === 'backspace') && !ranging && picks.length) { e.preventDefault(); return remove(); }
    if (!on) return;
    const arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (key === ' ') { space = true; canvas.style.cursor = 'grab'; } else if (key === 'escape') {
      before = tool = 'select';
      picks = [];
      refresh();
    } else if (key === 'tab' && (tool === 'select' || SHAPES.includes(tool))) {
      // From mark to mark in the order they are drawn, and on out of the paper after the last.
      const can = M.reachable(page()), all = M.drawingOrder(page()).filter(i => can(page().items[i])), at = picks.length ? all.indexOf(e.shiftKey ? picks[0] : picks.at(-1)) : e.shiftKey ? all.length : -1;
      const next = all[at + (e.shiftKey ? -1 : 1)];
      if (next === undefined) return;
      picks = [next];
      layer = layerOf(page().items[next]);
      refresh();
    } else if (key === 'enter') {
      if (tool === 'text') { const v = seen(); if (free()) writeAt(v.x + v.w / 2, v.y + v.h / 2); }
      else editLabel();
    } else if (arrows[key] && picks.length) {
      const [dx, dy] = arrows[key], step = set.snap ? set.cell : 8 / Math.max(1, seen().zoom);
      if (!e.shiftKey) { const by = within(chosen(), dx * step, dy * step); commit(changedPicks(o => M.moved(o, ...by))); }
      else {
        gesture = { action: isSegment(pick()?.kind) ? 'end' : 'pull', end: 'end', corner: [1, 1], x: 0, y: 0 };
        const next = pulledPicks({ shiftKey: false }, dx * step, dy * step);
        gesture = null;
        commit(next);
      }
    } else if (arrows[key] && page().view) {
      const [dx, dy] = arrows[key], v = seen();
      look(v.zoom, v.x + dx * v.w * .05, v.y + dy * v.h * .05);
    } else if (['+', '=', '-', '_'].includes(key)) zoomTo(seen().zoom * (key === '-' || key === '_' ? 1 / 1.1 : 1.1));
    else if (key === '0') look(...WHOLE);
    else return;
    e.preventDefault();
  };
  canvas.addEventListener('blur', () => { space = false; });
  new ResizeObserver(() => { if (pages && !gesture && root.classList.contains('active')) { overlay(); grid(); } }).observe($('#skPaper'));
  // A copy of the sketch behind a picture, to change it.
  async function openPage(made, { change = null, slot = 0, still = () => true } = {}) {
    await open();
    if (!pages) throw new Error('Couldn’t open your sketches. Open Sketch and try again.');
    if (!still()) return;
    const index = openedIn(pages, made, 100, 'sketches');
    if (index !== current) switchPage(index);
    if (!change && $('#skSlot').options[slot]) $('#skSlot').value = $('#skSlot').options[slot].value;
    changing.start(change);
  }
  return { open, updateSlots, addPage, openPage, leave: changing.end };
}
