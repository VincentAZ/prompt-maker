import { sceneModels, readModel } from './studio3d-import.js';
import { earlierVersions, pageKeeper } from './page-keeper.js';
import { changeLine, openedIn, whenSaved } from './change-page.js';
import { leftBehind, prepared, readPhoto, takesPhotos } from './from-photo.js';
import { sceneFromPhoto } from './studio3d-photo.js';
import { inspector, answer } from './inspector.js';
import { parts } from './studio3d-people.js';
import { FRAME_NAMES, PRESETS, HANDS, PARTS, setSlider, sliderValue, PINS, held, pinned } from './pose-figure.js';
import { MAX_ITEMS, MAX_PAGES, MAX_MERGED_PAGES, SCENE_BYTES, MIN_ZOOM, MAX_ZOOM, freshItem, newScene, startingBody, sceneBody, placePose, hierarchy, groupRows, ungroupRow, moveRow } from './studio3d-data.js';
import { zoomBar } from './zoom-bar.js';
import { PROPS, KINDS, SET_PIECES } from './studio3d-props.js';
import { starterPicker } from './starter-picker.js';
import { addPosePicker, onPoseAccessChange, poseAllowed, visiblePage } from './pose-collections.js';
import { QUICK_STARTS, GALLERY } from './studio3d-starters.js';
import { createView, facingAfter, scenePreviews } from './studio3d-view.js';

const transforms = {
  position: { label: 'Position', unit: 'm', min: -1000, max: 1000, step: .01, digits: 4, reset: 0 },
  rotation: { label: 'Turn', unit: '°', min: -3600, max: 3600, step: 1, digits: 2, reset: 0 },
  scale: { label: 'Size', unit: '%', min: 1, max: 2000, step: 1, digits: 2, reset: 100 },
};
const lightFields = {
  azimuth: { label: 'Direction', unit: '°', min: -360, max: 360, step: 1, reset: 35 },
  elevation: { label: 'Sun height', unit: '°', min: 0, max: 90, step: 1, reset: 50 },
  intensity: { label: 'Brightness', min: 0, max: 10, step: .05, reset: 2 },
};
const axes = ['x', 'y', 'z'];
const factor = row => row === 'scale' ? 100 : 1;

export function transformRows(items) {
  return Object.entries(transforms).map(([id, spec]) => ({
    id, label: spec.label, fields: axes.map((axis, i) => {
      const n = items[0][id][i];
      const value = items.every(item => item[id][i] === n) ? n * factor(id) : null;
      return { ...spec, axis, value };
    }),
  }));
}

// Read the original values every time. A scrub reports total travel from the press.
export function changeTransform(item, start, edits) {
  for (const change of edits) {
    const { row, index } = change;
    const unit = factor(row);
    const value = answer(change, start[row][index] * unit, transforms[row]) / unit;
    if (row === 'scale' && item.body) {
      // People stay in proportion. Use height when pasting a stretched object's size.
      if (edits.length === 1 || index === 1) item.scale.fill(value);
    } else item[row][index] = value;
  }
}

export function createStudio3d(root, { api, toast, use, savePicture }) {
  root.innerHTML = `
    <header class="page-head sk-row">
      <div><h1>3D scene</h1><p>Arrange people and objects in 3D, then use the picture on Create.</p></div>
      <div class="sk-row">
        <button class="btn" id="scPhoto" title="Choose, drop or paste a photo to start a scene">From a photo</button>
        <select id="scKindOut" aria-label="What to send" aria-describedby="scExplain"><option value="picture">Picture</option><option value="pose">Only the poses</option></select>
        <button class="btn" id="scDownload" disabled>↓ Download PNG</button>
        <button class="btn primary" id="scUse" disabled>Use on Create →</button>
      </div>
    </header>
    <div class="sk-row sk-save"><span id="scExplain">Send the scene as a reference picture.</span><span id="scStatus" role="status">Opening scenes…</span><button class="btn small" id="scRetry" hidden>Try again</button></div>
    <div id="scLost" class="sk-row" hidden role="alert"><span>3D stopped working. Reopen the picture to keep editing.</span><button class="btn small" id="scReopen">Reopen picture</button></div>
    <div id="scEditor" hidden>
      <div class="sk-row sc-scenes">
        <label>Scene <select id="scPages"></select></label>
        <input id="scTitle" aria-label="Scene name" maxlength="80">
        <button class="btn small" id="scNew">＋ New</button>
        <button class="btn small" id="scEarlier">🕘 Earlier versions</button>
        <button class="btn small danger" id="scRemove">Delete scene</button>
        <div class="sk-row sc-start">
          <div class="sk-row" id="scStarters">Start from</div>
          <button type="button" class="btn small" id="scBrowse">Browse scenes…</button>
        </div>
      </div>
      <div class="sc-work">
        <aside class="sc-side" aria-label="Scene">
          <h2>Add to your scene</h2>
          <button class="btn small" id="scImport" title="Choose or drop a GLB file up to 60 MB">Import a 3D model</button>
          <input id="scFile" aria-label="Import a 3D model" type="file" accept=".glb" hidden>
          <input id="scSearch" type="search" aria-label="Search people and objects" placeholder="Search people and objects">
          <select id="scKind" aria-label="Kind"><option value="">All kinds</option><option>People</option></select>
          <div id="scLibrary" aria-label="People and objects" role="group"></div><p id="scEmpty" hidden>No matches. Try another word or kind.</p>
          <h2>Things in your scene</h2>
          <div class="sk-row sc-organise">
            <button class="btn small" id="scGroup">Group</button>
            <button class="btn small" id="scUngroup">Ungroup</button>
            <button class="btn small" id="scRename">Rename</button>
          </div>
          <div id="scList" role="list" aria-label="Things in your scene"></div>
        </aside>
        <div class="sk-board">
          <div class="sk-row sk-bar"><h2>Picture</h2>
            <select id="scFrame" aria-label="Picture shape"></select><span id="scSize"></span>
            <div class="sk-row">
              <button class="btn small" id="scUndo">Undo</button><button class="btn small" id="scRedo">Redo</button>
            </div>
          </div>
          <div class="sk-row sc-tools">
            <button class="btn small" data-sc-tool="translate" title="Move (W)">Move</button>
            <button class="btn small" data-sc-tool="rotate" title="Turn a person or object (E)">Turn</button>
            <button class="btn small" data-sc-tool="scale" title="Size (R)">Size</button>
            <button class="btn small" data-sc-tool="view" title="Drag anywhere to turn your view (V)">Turn view</button>
            <button class="btn small" data-sc-tool="select" title="Tap several things or drag a box">Select</button>
            <button class="btn small" id="scFocus" title="Frame the picked thing (F)">Frame it</button>
            <button class="btn small" id="scSnap" aria-pressed="false" title="Move by 25 cm or turn by 15°. Hold Ctrl to switch temporarily.">🧲 Snap</button>
            <select id="scSpace" aria-label="Move and turn axes"><option value="world">World axes</option><option value="local">Own axes</option></select>
            <div id="scZoom"></div>
          </div>
          <div class="sk-row" id="scViews" role="group" aria-label="Show in the picture" hidden>
            <button class="btn small" id="scShowScene">Scene</button>
            <button class="btn small" id="scShowPoses">Stick figures</button>
          </div>
          <div class="sk-mat"><div id="scPaper">
            <canvas id="scCanvas" tabindex="0" aria-label="3D scene picture" aria-describedby="scTip scKeys"></canvas>
            <img hidden id="scTrace" alt="">
            <canvas id="scGuides" hidden aria-hidden="true"></canvas>
            <span id="scHover" role="status" hidden></span>
            <canvas id="scPreview" role="img" aria-label="Stick figures to send to Create" hidden></canvas>
          </div></div>
          <div class="sk-row sk-bottom"><label id="scTraceBox" hidden><input type="checkbox" id="scOverlay" checked> Show photo</label><span id="scTip">Drag a person or object to move it. Drag the background or right-drag to look around. Shift or Ctrl click to pick several.</span></div>
        </div>
        <aside class="sc-side" aria-label="Properties">
          <h2>Properties</h2>
          <p id="scPick">Pick a person or object.</p>
          <div id="scProperties">
            <div class="sc-pair">
              <strong id="scCount" hidden></strong><label>Name<input id="scName" maxlength="80"></label>
              <label>Colour<input id="scColour" type="color"></label>
            </div>
            <div class="sk-row" id="scFacing" role="group" aria-label="Facing">
              <strong>Facing</strong>
              <button class="btn small" id="scLeft" aria-label="Turn left 90 degrees">↶ Left 90°</button>
              <button class="btn small" id="scRight" aria-label="Turn right 90 degrees">↷ Right 90°</button>
            </div>
            <div id="scAxes"></div>
            <div id="scPerson">
              <label>Pose<select id="scPose"><option value="">Choose a pose</option></select></label>
              <div class="sk-two">
                <label>Left hand<select data-sc-hand="0"></select></label>
                <label>Right hand<select data-sc-hand="1"></select></label>
              </div>
              <fieldset id="scPins"><legend>Keep in place</legend>
                ${PINS.map(end => `<label><input type="checkbox" data-sc-pin="${end}"> ${PARTS[end].name.replace('wrist', 'hand')}</label>`).join('')}
              </fieldset>
              <button class="btn small" id="scPosing">Pose this person</button>
              <div id="scParts" hidden>
                <p>Pick a limb, then drag it or its rings. Drag a picked hand or foot to reach.</p>
                <select id="scPart" aria-label="Body part"></select><div id="scSliders"></div>
              </div>
            </div>
            <div class="sk-row">
              <button class="btn small" id="scFloor">Place on floor</button>
              <button class="btn small" id="scUnder">Place on what is under it</button>
              <button class="btn small" id="scCopy">Make a copy</button>
              <button class="btn small danger" id="scDelete">Delete</button>
            </div>
          </div>
          <h2>Camera</h2>
          <label>Lens <select id="scLens"><option value="55">Wide</option><option value="30">Normal</option><option value="15">Close-up</option></select></label>
          <h2>Light</h2>
          <div class="sk-two" id="scLights"></div>
          <details id="scLight"><summary>Adjust the light</summary>
            <div id="scSun"></div>
          </details>
          <details><summary>Keyboard controls</summary><p id="scKeys">Focus the picture. V lets you drag anywhere to turn your view. Arrows turn the view, Shift and arrows slide it, and + or − move the camera closer or farther away. Ctrl or ⌘ A picks everything. W, E and R choose Move, Turn and Size. Snap moves by 25 cm or turns by 15°. Hold Ctrl to switch snapping while you drag. Own axes follows the first picked thing. Size always follows the thing’s own axes. F frames your choice. Escape leaves the tool. When posing, use [ or ] to pick a dot and the arrows to move it. Use Ctrl or ⌘ Z to undo, with Shift to redo.</p></details>
        </aside>
      </div>
    </div>
    <dialog class="modal" id="scDialog" aria-labelledby="scQuestion" data-not-assistant>
      <form method="dialog"><h2 id="scQuestion">Delete this scene?</h2><p id="scComesBack">You can bring it back from Earlier versions for up to 30 days.</p>
        <div class="sk-row"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Delete</button></div>
      </form>
    </dialog>`;
  const $ = selector => root.querySelector(selector);
  const status = $('#scStatus');
  let canvas = $('#scCanvas');
  let book, view, selected, before, dirty = false, saving = false, loading = false, sending = false;
  const undo = [], redo = [], models = sceneModels();
  const page = () => book.pages[book.current];
  let tree;
  const branches = () => selected.map(id => tree.rows.get(id));
  const leaves = () => branches().flatMap(r => r.available);
  const chosen = () => leaves().map(id => tree.rows.get(id).item);
  const picked = () => chosen()[0];
  const visibleTree = p => hierarchy(visiblePage(p).items);
  const first = () => visibleTree(page()).roots.filter(r => r.available.length).slice(0, 1).map(r => r.item.id);
  const changing = changeLine(root, $('#scUse'));
  const usable = row => row && !row.hidden && !row.locked;
  function toggle(id) {
    if (selected.includes(id)) return selected.filter(k => k !== id);
    const row = tree.rows.get(id);
    return [...branches().filter(r => !r.branch.includes(row) && !row.branch.includes(r)).map(r => r.item.id), id];
  }
  // A picture pick takes a whole group. Pick a child in the list to work on it alone.
  function picturePick(ids, toggled) {
    const removed = toggled && branches().find(r => r.available.includes(toggled));
    if (removed) return pick(selected.filter(id => id !== removed.item.id));
    const result = new Set();
    for (const id of ids) {
      let row = tree.rows.get(id);
      while (row.parent && !selected.includes(row.item.id)) row = row.parent;
      result.add(row.item.id);
    }
    pick([...result]);
  }
  function ready() {
    $('#scKindOut').disabled = !view || !book;
    const empty = !tree || !tree.order.some(r => r.item.body && !r.hidden);
    $('#scKindOut').options[1].disabled = empty;
    if (empty && $('#scKindOut').value === 'pose') {
      $('#scKindOut').value = 'picture';
      $('#scKindOut').onchange();
    }
    $('#scUse').disabled = $('#scDownload').disabled = !view || !book || sending;
  }

  const keeper = pageKeeper({
    kind: 'scene', what: '3D scene', inPlace: true, most: MAX_MERGED_PAGES, toast: (...say) => toast(...say),
    get: () => book, read: () => api('/api/scenes'), settled: () => settled().pages, busy: () => Boolean(before), api, bytes: SCENE_BYTES,
    unsaved: pages => models.unsaved(pages), take: files => models.take(files), arrived: next => models.also(next),
    set(next) { // (another window saved first: its work and ours)
      const open = page();
      book.pages = next.pages;
      book.current = next.current;
      book.revision = next.revision;
      const show = () => { if (view) refresh(); }; // (it may be closed by now: it is painted when it opens)
      if (page() === open) return show();
      selected = first();
      resume();
      models.load(page()).then(show, err => toast(err.message, true));
    },
  });
  // Undo goes on where it was on this page.
  function resume() {
    const take = had => { undo.splice(0, undo.length, ...had.undo); redo.splice(0, redo.length, ...had.redo); };
    const open = page();
    take(keeper.stepsOf(open));
    if (undo.length) return;
    keeper.storedSteps(open, withModels).then(had => {
      if (!had || page() !== open || undo.length || redo.length) return;
      take(had);
      refresh();
    });
  }
  // The steps back to the first one whose model is gone.
  let loadingSteps = 0;
  async function withModels({ undo: back, redo: on }) {
    const good = async list => {
      const kept = [];
      for (const step of list.toReversed()) { try { await models.load(step.page); } catch { break; } kept.unshift(step); }
      return kept;
    };
    loadingSteps++; // (a save that ends meanwhile lets go of no model)
    try { return { undo: await good(back), redo: await good(on) }; } finally { loadingSteps--; }
  }
  // A delayed camera save or a queued write can land mid-scrub. Only settled edits are sent, so Escape never leaves
  // half a drag on disk.
  function settled() {
    if (!before) return book;
    const pages = book.pages.slice();
    pages[book.current] = before.page ?? { ...page(), camera: before.camera };
    return { ...book, pages };
  }

  let cameraTimer;
  function endBurst() {
    clearTimeout(cameraTimer);
    cameraTimer = null;
  }
  async function save() {
    endBurst();
    dirty = true;
    keeper.changed();
    if (saving) return;
    saving = true;
    $('#scRetry').hidden = true;
    status.textContent = 'Saving…';
    try {
      while (dirty) {
        dirty = false;
        const saved = await keeper.save(() => models.save(settled(), api));
        book.revision = saved.revision;
      }
      if (!cameraTimer) status.textContent = 'Saved';
    } catch (err) {
      dirty = true;
      const rejected = err.status === 400 && err.message.startsWith('Check the scene.');
      const server = rejected && await api('/api/scenes').catch(() => null);
      const oldServer = server && !server.collections;
      status.textContent = oldServer ? 'Not saved yet. Restart Prompt Maker in Settings → Updates to finish the update, then try again.' : `Not saved. ${err.message}`;
      $('#scRetry').hidden = false;
    } finally {
      saving = false;
      if (!dirty && !loadingPage && !loadingSteps) trimModels();
    }
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving || before || cameraTimer) e.preventDefault(); });

  function trimModels() {
    const kept = [page(), ...keeper.pagesInSteps()];
    for (const entry of [...undo, ...redo]) kept.push(...[entry.page, entry.photoRedo, ...(entry.later || []).map(one => one.page)].filter(Boolean));
    models.keep(kept);
  }
  function close() {
    browse?.close();
    if (!view) return;
    if (before?.camera) finishCamera();
    else if (before) finish();
    if (cameraTimer) save();
    view?.dispose();
    view = null;
    $('#scEditor').hidden = true;
    ready();
  }
  const resize = new ResizeObserver(() => view?.redraw());
  resize.observe(canvas);
  $('#scPaper').addEventListener('webglcontextlost', e => {
    if (e.target !== canvas) return;
    e.preventDefault();
    close();
    // A browser may never restore this context. Reopen on a new canvas.
    resize.unobserve(canvas);
    const fresh = canvas.cloneNode(false);
    canvas.replaceWith(fresh);
    canvas = fresh;
    resize.observe(canvas);
    $('#scLost').hidden = false;
  }, true);
  $('#scReopen').onclick = () => open();
  async function open() {
    if (loading || before) return;
    loading = true;
    loadPoses();
    let openingPicture = false, recovered = false;
    try {
      if (!dirty && !saving && !cameraTimer) {
        // A second visit can start a read while the editor is already usable.
        // Ignore the reply if we finished saving a newer edit in the meantime.
        const revision = book?.revision;
        const next = await api('/api/scenes');
        if (!dirty && !saving && !cameraTimer && !before && book?.revision === revision && next.revision !== revision) {
          forgetPhoto();
          const editor = $('#scEditor');
          editor.inert = true;
          try { book = await keeper.opened(next); } finally { editor.inert = false; }
          $('#scEarlier').hidden = $('#scComesBack').hidden = !keeper.able;
          models.opened(next);
          selected = first();
          resume();
          status.textContent = 'Saves automatically';
          recovered = book.recovered;
        }
      }
      if (!root.classList.contains('active')) return;
      await models.load(page());
      if (!root.classList.contains('active')) return;
      openingPicture = true;
      view ||= createView(canvas, { imports: models, trace, snapping: () => snap, pick: picturePick, begin, finish, cancel, beginCamera, finishCamera, update, choosePart, guides: $('#scGuides'), hover: $('#scHover'), preview: $('#scPreview') });
      $('#scEditor').hidden = false;
      $('#scLost').hidden = true;
      if (!dirty && !saving && !cameraTimer) status.textContent = book.revision ? 'Saved' : 'Saves automatically';
      $('#scRetry').hidden = !dirty;
      refresh();
      if (recovered) save();
    } catch (err) {
      status.textContent = openingPicture ? `Couldn’t show the picture. ${err.message}` : `Couldn’t open your scenes. ${err.message}`;
      $('#scRetry').hidden = false;
    } finally { loading = false; ready(); }
  }
  $('#scRetry').onclick = () => dirty && view ? save() : open();

  // Commit the focused field before a pick or an orbit starts its own edit.
  $('#scPaper').addEventListener('pointerdown', () => {
    const field = document.activeElement;
    if (root.contains(field) && field.matches('input')) field.blur();
  }, true);

  function begin() {
    before ||= { page: structuredClone(page()), selected };
  }
  // Each wheel tick has its own start/end. Record the first view immediately
  // for Undo, but save only once the wheel or held navigation key settles.
  function beginCamera() {
    before ||= { camera: structuredClone(page().camera), selected };
  }
  function finishCamera() {
    if (!before?.camera) return;
    const old = before;
    before = null;
    if (JSON.stringify(old.camera) === JSON.stringify(page().camera)) return;
    if (!cameraTimer) remember({ page: structuredClone({ ...page(), camera: old.camera }), selected: old.selected });
    endBurst();
    status.textContent = 'Saving…';
    cameraTimer = setTimeout(save, 500);
  }
  function remember(old) {
    undo.push(old);
    if (undo.length > 60) undo.shift();
    redo.length = 0;
    $('#scUndo').disabled = false;
    $('#scRedo').disabled = true;
    keeper.noteSteps(page(), undo, redo);
  }
  function finish() {
    if (!before?.page) return;
    const old = before;
    before = null;
    if (JSON.stringify(old.page) === JSON.stringify(page())) return;
    remember(old);
    refresh();
    save();
  }
  function busy() {
    if (loadingPage) return true;
    if (!before) return false;
    // A second input can change a control while a drag still owns the undo step.
    refresh();
    toast('Finish dragging, then try that change again.', true);
    return true;
  }
  function edit(change) {
    if (busy()) return;
    begin();
    change();
    finish();
  }
  function restore(from, to) {
    if (!from.length || busy()) return;
    const old = from.pop();
    // Making a scene from a photo is a step too. It is taken back on the scene you came from, which has steps of its own.
    if (old.photoUndo && book.pages.length < 2) return refresh(); // (the scene you came from was deleted in another window: this one stays)
    if (old.photoUndo) {
      const step = { photoRedo: page(), previous: old.previous, selected, later: redo.slice() };
      book.pages.splice(book.current, 1);
      const back = book.pages.findIndex(p => (p.id ? p.id === old.previous.id : p === old.previous));
      return backTo(Math.max(0, back), old.selected, { undo: keeper.stepsOf(book.pages[Math.max(0, back)]).undo, redo: [step] });
    }
    if (old.photoRedo) {
      const step = { photoUndo: true, previous: page(), selected };
      return backTo(book.pages.push(old.photoRedo) - 1, old.selected, { undo: [step], redo: old.later });
    }
    to.push({ page: page(), selected });
    old.page.id = page().id;
    book.pages[book.current] = old.page;
    keeper.noteSteps(page(), undo, redo);
    selected = old.selected;
    refresh();
    save();
  }
  function backTo(index, chosen, steps) {
    book.current = index;
    undo.splice(0, undo.length, ...steps.undo);
    redo.splice(0, redo.length, ...steps.redo);
    selected = chosen;
    models.load(page()).then(refresh, err => toast(err.message, true));
    save();
  }
  $('#scUndo').onclick = () => restore(undo, redo);
  $('#scRedo').onclick = () => restore(redo, undo);
  for (const [key, name] of Object.entries(FRAME_NAMES)) $('#scFrame').add(new Option(name, key));
  $('#scFrame').onchange = e => edit(() => page().frame = e.target.value);

  let part = 'rWrist';
  const poses = $('#scPose');
  const starts = document.createElement('optgroup');
  starts.label = 'Starting poses';
  for (const [id, [name]] of Object.entries(PRESETS)) starts.append(new Option(name, id));
  const savedPoses = document.createElement('optgroup');
  savedPoses.label = 'Your poses';
  poses.append(starts, savedPoses);
  let bodies = [];
  async function loadPoses() {
    try {
      const { pages } = await api('/api/poses');
      bodies = [];
      savedPoses.replaceChildren();
      pages.forEach((pose, i) => {
        if (!poseAllowed(pose)) return;
        const { people } = pose;
        people.forEach(({ body }, j) => {
          const name = 'Pose ' + (i + 1) + (people.length > 1 ? ' · Person ' + (j + 1) : '');
          savedPoses.append(new Option(name, 'saved-' + bodies.length));
          bodies.push({ body: sceneBody(body), adult: pose.adult });
        });
      });
    } catch {
      savedPoses.replaceChildren(new Option('Couldn’t open your poses', ''));
      savedPoses.firstChild.disabled = true;
    }
  }
  poses.onchange = () => {
    const id = poses.value;
    if (id) edit(() => {
      const item = picked(), saved = id.startsWith('saved-') && bodies[Number(id.slice(6))];
      if (saved && !poseAllowed(saved)) return;
      item.body = saved ? structuredClone(saved.body) : startingBody(id);
      if (saved?.adult) item.adult = true;
      else delete item.adult;
    });
    poses.value = '';
  };
  const poseAnchor = () => selected.length === 1 && branches()[0].item.body ? picked() : null;
  addPosePicker({
    after: $('#scImport'), id: 'scAdult', toast,
    hint: () => poseAnchor() ? 'Starts at the picked person, replacing their pose and adding a partner for pairs. You can undo this.'
      : 'Adds the people together in your scene. You can move each one separately.',
    use(pose) {
      if (!view || busy()) return;
      if (!book.collections) return toast('Restart Prompt Maker in Settings → Services to use these poses.', true);
      const anchor = poseAnchor();
      if (page().items.length + pose.people.length - (anchor ? 1 : 0) > MAX_ITEMS) return toast('Make room for the people first. A scene holds 100 things.', true);
      showPoses(false);
      edit(() => {
        mode = '';
        selected = placePose(page(), pose, anchor, anchor ? null : view.vacantPlace(), makeId);
      });
    },
  });
  const pins = [...root.querySelectorAll('[data-sc-pin]')];
  for (const pin of pins) pin.onchange = () => edit(() => {
    const item = picked();
    item.body = pinned(item.body, pin.dataset.scPin, pin.checked);
  });
  const hands = [...root.querySelectorAll('[data-sc-hand]')];
  hands.forEach((select, i) => {
    for (const [id, name] of Object.entries(HANDS)) select.add(new Option(name, id));
    select.onchange = () => edit(() => picked().body.hands[i] = select.value);
  });
  for (const k of parts) $('#scPart').add(new Option(PARTS[k].name, k));
  const properties = inspector($('#scAxes')), joint = inspector($('#scSliders')), light = inspector($('#scSun'));
  function choosePart(key) {
    part = key;
    $('#scPart').value = part;
    const { name, sliders } = PARTS[part];
    joint.show(sliders ? [{ id: 'joint', title: name, rows: sliders.map(([label, lo, hi, axis, , min, max], i) => ({
      id: axes[axis], label, title: lo + ' → ' + hi,
      fields: [{ axis: axes[axis], name: name + ' ' + label, value: sliderValue(picked().body, part, i),
        min, max, bar: true, reset: 0, step: 1, unit: '°' }],
    })) }] : [], inspect, toast);
  }
  function cancel() {
    if (!before) return;
    if (before.camera) page().camera = before.camera;
    else book.pages[book.current] = before.page;
    selected = before.selected;
    before = null;
    refresh();
  }
  function inspect(request) {
    if (before && before.inspector !== request.section) return;
    if (request.phase === 'cancel') return cancel();
    begin();
    before.inspector = request.section;
    const changes = request.set ?? [request];
    if (request.section === 'light') {
      for (const change of changes) {
        const key = change.row;
        page().light[key] = answer(change, before.page.light[key], lightFields[key]);
      }
      view.showLight();
      showLight();
    } else for (const item of chosen()) {
      const start = before.page.items.find(i => i.id === item.id);
      if (request.section === 'joint') {
        item.body = start.body;
        for (const change of changes) {
          const i = PARTS[part].sliders.findIndex(s => axes[s[3]] === change.row);
          item.body = setSlider(item.body, part, i, answer(change, sliderValue(start.body, part, i)));
        }
        item.body = held(start.body, item.body);
      } else changeTransform(item, start, changes);
      view.sync(item);
    }
    update();
    if (request.phase === 'done') finish();
    else if (request.section === 'transform') view.recentre();
  }
  $('#scPart').onchange = e => { if (!busy()) { part = e.target.value; pick(selected); } };
  $('#scPosing').onclick = () => {
    if (busy()) return;
    if (!$('#scPreview').hidden) mode = '';
    showPoses(false);
    mode = mode === 'pose' ? '' : 'pose';
    pick(selected);
    canvas.focus({ preventScroll: true });
  };
  // What is visible while editing is independent of the kind sent or downloaded.
  const sceneTip = $('#scTip').textContent;
  function showPoses(sticks) {
    $('#scPreview').hidden = !sticks;
    $('#scShowScene').setAttribute('aria-pressed', !sticks);
    $('#scShowPoses').setAttribute('aria-pressed', sticks);
    tip();
    view?.redraw();
  }
  function tip() {
    canvas.inert = !$('#scPreview').hidden && mode !== 'slide';
    const help = canvas.inert ? 'This is the pose picture. Choose Scene to arrange people and objects.'
      : mode === 'slide' ? 'Drag anywhere to slide the view. Press Escape or choose Slide again to stop.'
      : mode === 'view' ? 'Drag anywhere to turn your view. Shift-drag to slide. Choose Turn view again to move things.'
      : mode === 'select' ? 'Tap to add or remove things. Drag a box from empty space to pick several.'
      : mode === 'scale' ? 'Drag left or right to resize. The handles follow the object’s own axes.'
      : mode === 'rotate' ? 'Drag a person or object left or right to turn it in place. The green ring turns it too. Drag red or blue to tilt. Hold Shift for 15° steps.'
      : mode === 'pose' ? 'Pick a dot first. Drag its rings to turn, or drag a hand or foot to reach. Drag the background to look around.' : sceneTip;
    const steps = snap && mode !== 'pose' ? ' Snap is on · 25 cm / 15°. Hold Ctrl for free movement.' : '';
    $('#scTip').textContent = canvas.inert ? help : help + steps;
  }
  $('#scShowScene').onclick = () => showPoses(false);
  $('#scShowPoses').onclick = () => showPoses(true);
  $('#scKindOut').onchange = () => {
    const pose = $('#scKindOut').value === 'pose';
    $('#scViews').hidden = !pose;
    showPoses(pose);
    $('#scExplain').textContent = pose ? 'Send the people as stick figures for MOSS Image Pose. Leaves out the room.' : 'Send the scene as a reference picture.';
    ready();
  };

  let mode = '';
  const tools = [...root.querySelectorAll('[data-sc-tool]')];
  function update() {
    const items = chosen(), item = items[0], many = items.length > 1;
    $('#scProperties').hidden = !item;
    $('#scPick').hidden = !!item;
    for (const b of [...tools, $('#scFocus')]) b.disabled = !item && !['view', 'select'].includes(b.dataset.scTool);
    if (!item) return;
    $('#scName').parentElement.hidden = selected.length > 1;
    $('#scCount').hidden = selected.length === 1;
    $('#scCount').textContent = items.length + ' picked';
    $('#scName').value = branches()[0].item.name;
    $('#scColour').parentElement.hidden = items.some(i => i.kind === 'model');
    $('#scColour').value = item.colour;
    properties.show([{ id: 'transform', title: many ? 'Picked things' : item.body ? 'Size stays in proportion' : 'Transform', rows: transformRows(items) }], inspect, toast);
    if (mode === 'pose') choosePart(part);
  }
  function pick(ids) {
    if (ids !== selected && mode === 'pose') mode = '';
    selected = ids.filter(id => {
      const row = tree.rows.get(id);
      if (!usable(row)) return false;
      for (let p = row.parent; p; p = p.parent) if (ids.includes(p.item.id)) return false;
      return true;
    });
    const single = selected.length === 1 && branches()[0].item;
    $('#scGroup').disabled = !selected.length || page().items.length >= MAX_ITEMS;
    $('#scUngroup').disabled = single?.kind !== 'group';
    $('#scRename').disabled = !single || branches()[0].foldedAway;
    const person = single?.body;
    if (!person && mode === 'pose') mode = '';
    $('#scPerson').hidden = !person;
    $('#scPosing').setAttribute('aria-pressed', mode === 'pose');
    $('#scParts').hidden = mode !== 'pose';
    if (person) {
      for (const pin of pins) pin.checked = !!person.pins?.includes(pin.dataset.scPin);
      hands.forEach((select, i) => select.value = picked().body.hands[i]);
    }
    for (const button of list.querySelectorAll('[data-item]')) {
      const current = selected.includes(button.dataset.item);
      button.setAttribute('aria-pressed', current);
      if (current && button.dataset.item === selected.at(-1) && button.offsetWidth) {
        const box = button.getBoundingClientRect(), region = list.getBoundingClientRect();
        if (box.bottom > region.bottom) list.scrollTop += box.bottom - region.bottom;
        if (box.top < region.top) list.scrollTop -= region.top - box.top;
      }
    }
    for (const b of tools) b.setAttribute('aria-pressed', b.dataset.scTool === mode);
    zoom.slide(mode === 'slide');
    tip();
    view.select(leaves(), mode, part, $('#scSpace').value);
    update();
  }
  for (const b of tools) b.onclick = () => {
    if (busy()) return;
    if (!$('#scPreview').hidden) mode = '';
    showPoses(false);
    mode = mode === b.dataset.scTool ? '' : b.dataset.scTool;
    pick(selected);
    canvas.focus({ preventScroll: true });
  };
  $('#scName').onchange = e => {
    const name = e.target.value.trim() || branches()[0].item.name;
    e.target.value = name;
    edit(() => branches()[0].item.name = name);
  };
  $('#scColour').onchange = e => edit(() => chosen().forEach(i => i.colour = e.target.value));
  for (const [button, degrees] of [['#scLeft', -90], ['#scRight', 90]]) {
    $(button).onclick = () => edit(() => {
      for (const item of chosen()) item.rotation[1] = facingAfter(item.rotation[1], degrees);
    });
  }
  $('#scFocus').onclick = () => edit(() => view.frameItem(leaves()));
  let snap = false;
  $('#scSnap').onclick = () => {
    snap = !snap;
    $('#scSnap').setAttribute('aria-pressed', snap);
    tip();
  };
  $('#scSpace').onchange = () => { if (!busy()) pick(selected); };
  $('#scUnder').onclick = () => edit(() => {
    for (const item of chosen()) {
      const y = item.position[1] + view.support(item.id) - view.bottom(item.id);
      item.position[1] = Math.max(-1000, Math.min(1000, y));
    }
  });
  $('#scFloor').onclick = () => edit(() => {
    for (const item of chosen()) {
      item.position[1] = Math.max(-1000, Math.min(1000, item.position[1] - view.bottom(item.id)));
    }
  });
  const makeId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
  $('#scCopy').onclick = () => {
    const items = branches().flatMap(r => r.branch.map(child => child.item));
    if (page().items.length + items.length > MAX_ITEMS) return toast('A scene can hold 100 things.', true);
    edit(() => {
      const copies = structuredClone(items), ids = new Map(items.map(i => [i.id, makeId()]));
      for (const item of copies) {
        if (selected.includes(item.id)) item.name = item.name.slice(0, 73) + ' copy';
        item.id = ids.get(item.id);
        if (ids.has(item.parent)) item.parent = ids.get(item.parent);
        if (item.position) item.position[0] = Math.min(1000, item.position[0] + .35);
      }
      page().items.push(...copies);
      selected = selected.map(id => ids.get(id));
    });
  };
  $('#scDelete').onclick = () => {
    edit(() => {
      const remove = new Set(branches().flatMap(r => r.branch.map(child => child.item)));
      page().items = page().items.filter(i => !remove.has(i));
      // A group may also have people hidden by a browser preference. Keep them when it goes.
      const removed = new Set([...remove].map(i => i.id));
      for (const item of page().items) if (removed.has(item.parent)) delete item.parent;
      selected = [];
    });
    // Properties just disappeared. Keep keyboard shortcuts inside the editor.
    (canvas.inert ? $('#scShowScene') : canvas).focus({ preventScroll: true });
  };
  $('#scLens').onchange = e => edit(() => page().camera.fov = Number(e.target.value));
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && moving) {
      stopRow();
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && view?.abort()) {
      e.preventDefault();
      return;
    }
    if (before || $('#scDialog').open) return;
    if (e.key === 'Escape' && (mode === 'slide' || e.target === canvas)) {
      mode = '';
      pick(selected);
      e.preventDefault();
      return;
    }
    if (e.target.matches('#scList [data-item][aria-pressed=true]') && e.key === 'Delete' && picked()) {
      $('#scDelete').click();
      e.preventDefault();
      return;
    }
    if (e.target.matches('textarea') || (e.target.matches('input') && ['text', 'number', 'search'].includes(e.target.type))) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'a') {
      pick(tree.roots.filter(r => r.available.length).map(r => r.item.id));
    } else if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) {
      (k === 'y' || e.shiftKey ? $('#scRedo') : $('#scUndo')).click();
    } else if (e.target !== canvas || e.ctrlKey || e.metaKey || e.altKey) return;
    else if (k === 'f') $('#scFocus').click();
    else if (['w', 'e', 'r', 'v'].includes(k)) tools['werv'.indexOf(k)].click();
    else if (picked() && (k === 'delete' || k === 'backspace')) $('#scDelete').click();
    else if (mode === 'pose' && (k === '[' || k === ']')) {
      part = parts[(parts.indexOf(part) + (k === '[' ? -1 : 1) + parts.length) % parts.length];
      pick(selected);
    } else if (k.startsWith('arrow') && mode === 'pose' && !e.shiftKey) {
      edit(() => view.nudge(k === 'arrowleft' ? -6 : k === 'arrowright' ? 6 : 0,
        k === 'arrowup' ? -6 : k === 'arrowdown' ? 6 : 0));
    } else if (k.startsWith('arrow') || ['-', '+', '='].includes(k)) {
      beginCamera();
      view.navigate(e.key, e.shiftKey);
      view.showCamera();
      finishCamera();
    } else return;
    e.preventDefault();
  });
  const zoom = zoomBar($('#scZoom'), {
    min: MIN_ZOOM, max: MAX_ZOOM,
    onZoom(value) {
      if (busy()) return;
      beginCamera();
      if (value === 1) delete page().camera.zoom;
      else page().camera.zoom = value;
      view.showZoom();
      zoom.show(value);
      finishCamera();
    },
    onFit: () => edit(() => view.frameItem()),
    onSlide(on) {
      if (busy()) return;
      mode = on ? 'slide' : '';
      pick(selected);
      if (!canvas.inert) canvas.focus({ preventScroll: true });
    },
  });
  const lights = {
    Morning: [-55, 23, 2.2], Noon: [35, 50, 2], Evening: [65, 14, 1.7], Night: [-40, 35, .55],
  };
  const lightKeys = ['azimuth', 'elevation', 'intensity'];
  for (const [name, values] of Object.entries(lights)) {
    $('#scLights').append(button(name, () => edit(() => {
      lightKeys.forEach((key, i) => page().light[key] = values[i]);
    })));
  }
  function showLight() {
    light.show([{ id: 'light', title: 'Sun', rows: Object.entries(lightFields).map(([id, spec]) => ({
      id, label: spec.label, fields: [{ ...spec, bar: true, value: page().light[id] }],
    })) }], inspect, toast);
  }
  function button(name, action) {
    const b = document.createElement('button');
    b.className = 'btn small';
    b.textContent = name;
    b.onclick = action;
    return b;
  }
  const list = $('#scList');
  $('#scGroup').onclick = () => edit(() => {
    const id = makeId();
    let n = 1;
    while (page().items.some(i => i.name === 'Group ' + n)) n++;
    groupRows(page().items, selected, id, 'Group ' + n);
    selected = [id];
  });
  $('#scUngroup').onclick = () => edit(() => {
    selected = ungroupRow(page().items, selected[0]);
  });
  $('#scRename').onclick = () => rename(selected[0]);
  function rename(id) {
    if (before) return;
    const target = list.querySelector('[data-item="' + id + '"]');
    if (!target?.offsetWidth || target.hidden) return;
    const { item } = tree.rows.get(id);
    const input = document.createElement('input');
    input.value = item.name;
    input.maxLength = 80;
    input.setAttribute('aria-label', 'Rename ' + item.name);
    target.hidden = true;
    target.after(input);
    input.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Escape') input.value = item.name;
      if (e.key === 'Enter' || e.key === 'Escape') input.blur();
    };
    input.onblur = () => {
      const name = input.value.trim();
      target.hidden = false;
      input.remove();
      if (name && name !== item.name) edit(() => item.name = name);
    };
    input.select();
  }
  function flag(id, key) {
    edit(() => {
      const { item } = tree.rows.get(id);
      if (item[key]) delete item[key];
      else item[key] = true;
    });
  }
  function icon(mark, label, action) {
    const b = button(mark, action);
    b.title = label;
    b.setAttribute('aria-label', label);
    return b;
  }

  // Keep a pressed button alive when leaving a Properties field commits a change.
  let listKey;
  function showList() {
    const key = JSON.stringify(tree.order.map(({ item: i }) => [i.id, i.name, i.kind, i.parent, i.hidden, i.locked, i.folded]));
    if (listKey === key) return;
    listKey = key;
    list.replaceChildren(...tree.order.map(({ item, depth, foldedAway, hidden, locked }) => {
      const { id, name } = item;
      const row = document.createElement('div');
      row.setAttribute('role', 'listitem');
      row.dataset.row = id;
      row.className = 'sc-entry';
      row.hidden = foldedAway;
      row.style.paddingLeft = Math.min(depth, 3) * 9 + 'px';
      const grip = icon('⠿', 'Move ' + name + ' in the list', null);
      grip.className = 'sc-grip';
      grip.onpointerdown = e => startRow(e, id);
      grip.onkeydown = e => stepRow(e, id);
      row.append(grip);
      if (item.kind === 'group') {
        const fold = icon(item.folded ? '▸' : '▾', (item.folded ? 'Open ' : 'Fold ') + name, () => flag(id, 'folded'));
        fold.setAttribute('aria-expanded', !item.folded);
        row.append(fold);
      }
      const b = button(name, e => {
        if (!busy()) pick(e.shiftKey || e.ctrlKey || e.metaKey || mode === 'select' ? toggle(id) : [id]);
      });
      b.disabled = hidden || locked;
      b.dataset.item = id;
      b.title = name;
      b.ondblclick = () => rename(id);
      b.onkeydown = e => { if (e.key === 'F2') rename(id); };
      const eye = icon(item.hidden ? '—' : '👁', (item.hidden ? 'Show ' : 'Hide ') + name, () => flag(id, 'hidden'));
      const lock = icon(item.locked ? '🔒' : '🔓', (item.locked ? 'Unlock ' : 'Lock ') + name, () => flag(id, 'locked'));
      eye.setAttribute('aria-pressed', !!item.hidden);
      lock.setAttribute('aria-pressed', !!item.locked);
      row.append(b, eye, lock);
      return row;
    }));
  }
  function stepRow(e, id) {
    const row = tree.rows.get(id), siblings = row.parent?.children ?? tree.roots;
    const index = siblings.indexOf(row);
    const previous = siblings[index - 1];
    const [target, where] = ({
      ArrowUp: [previous, 'before'], ArrowDown: [siblings[index + 1], 'after'],
      ArrowRight: [previous?.item.kind === 'group' && previous, 'inside'], ArrowLeft: [row.parent, 'after'],
    })[e.key] ?? [];
    if (!target) return;
    e.preventDefault();
    edit(() => moveRow(page().items, id, target.item.id, where));
    list.querySelector('[data-row="' + id + '"] .sc-grip')?.focus();
  }
  let moving;
  function startRow(e, id) {
    if (moving || before || e.button !== 0 || !e.isPrimary) return;
    e.target.focus({ preventScroll: true });
    moving = { pointer: e.pointerId, id, y: e.clientY };
    e.target.setPointerCapture(e.pointerId);
  }
  list.onpointermove = e => {
    if (!moving || moving.pointer !== e.pointerId) return;
    moving.target?.removeAttribute('data-drop');
    moving.target = null;
    if (Math.abs(moving.y - e.clientY) < 4) return;
    const bounds = list.getBoundingClientRect();
    if (e.clientY < bounds.top + 16) list.scrollTop -= 12;
    if (e.clientY > bounds.bottom - 16) list.scrollTop += 12;
    const row = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-row]');
    if (!row || !list.contains(row)) return;
    const target = tree.rows.get(row.dataset.row);
    if (tree.rows.get(moving.id).branch.includes(target)) return;
    const r = row.getBoundingClientRect(), y = (e.clientY - r.top) / r.height;
    moving.target = row;
    row.dataset.drop = target.item.kind === 'group' && y > .22 && y < .78 ? 'inside' : y < .5 ? 'before' : 'after';
  };
  function stopRow(e) {
    if (!moving || (e && e.pointerId !== moving.pointer)) return;
    const { target, id } = moving;
    moving = null;
    if (target && e?.type === 'pointerup') edit(() => moveRow(page().items, id, target.dataset.row, target.dataset.drop));
    target?.removeAttribute('data-drop');
  }
  list.onpointerup = list.onpointercancel = list.onlostpointercapture = stopRow;
  function refresh() {
    $('#scPages').replaceChildren(...book.pages.map((p, i) => new Option(`${i + 1}. ${p.name}`, i)));
    $('#scPages').value = book.current;
    $('#scTitle').value = page().name;
    $('#scRemove').disabled = book.pages.length < 2;
    showLight();
    for (const b of $('#scLights').children) {
      b.setAttribute('aria-pressed', lightKeys.every((k, i) => page().light[k] === lights[b.textContent][i]));
    }
    const lens = $('#scLens');
    if (lens.options.length > 3) lens.remove(3);
    lens.value = page().camera.fov;
    if (!lens.value) lens.add(new Option(page().camera.fov + '°', page().camera.fov, false, true));
    $('#scFrame option[value=photo]')?.remove();
    if (page().photoSize) $('#scFrame').add(new Option('Photo', 'photo'));
    $('#scFrame').value = page().frame;
    $('#scUndo').disabled = !undo.length;
    $('#scRedo').disabled = !redo.length;
    tree = visibleTree(page());
    view.show(page(), tree);
    zoom.show(page().camera.zoom ?? 1);
    $('#scSize').textContent = `${canvas.width} × ${canvas.height}`;
    showList();
    pick(selected);
    ready();
  }
  function add(prop, spot) {
    if (!book.collections && SET_PIECES.includes(prop)) return toast('Restart Prompt Maker in Settings → Services to use this object.', true);
    showPoses(false);
    const items = page().items;
    if (items.length >= MAX_ITEMS) return toast('This scene has 100 things. Delete one to make room.', true);
    edit(() => {
      const name = prop?.name || 'Person';
      let n = 1;
      while (items.some(i => i.name === name + ' ' + n)) n++;
      const item = freshItem(makeId(), name + ' ' + n, prop);
      if (spot) {
        item.position = spot.position;
        item.rotation[1] = spot.turn;
      } else {
        const [x, y, z] = view.vacantPlace();
        item.position = [x, Math.min(1000, y + item.position[1]), z];
      }
      items.push(item);
      selected = [item.id];
    });
  }
  let importing = false;
  async function importModel(file, pointer) {
    if (importing || !view || busy() || !file) return;
    if (!book.models) return toast('Restart Prompt Maker to import 3D models.', true);
    if (page().items.length >= MAX_ITEMS) return toast('Delete something to make room first.', true);
    const target = page();
    importing = $('#scImport').disabled = true;
    $('#scImport').textContent = 'Opening model…';
    try {
      const { blob, root: template } = await readModel(file);
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
      models.add(id, blob, template);
      if (!view || target !== page() || busy() || target.items.length >= MAX_ITEMS) {
        trimModels();
        return toast('The scene changed. Import the model again.', true);
      }
      showPoses(false);
      const spot = pointer && view.drop(pointer);
      edit(() => {
        const item = { id: makeId(), kind: 'model', model: id, colour: '#ffffff', name: (file.name.replace(/\.glb$/i, '').trim() || 'Model').slice(0, 80),
          position: spot?.position || view.vacantPlace(), rotation: [0, spot?.turn || 0, 0], scale: [1, 1, 1] };
        target.items.push(item);
        selected = [item.id];
        mode = '';
      });
    } catch (err) { toast(err.message, true); }
    finally { importing = $('#scImport').disabled = false; $('#scImport').textContent = 'Import a 3D model'; }
  }
  $('#scImport').onclick = () => $('#scFile').click();
  $('#scFile').onchange = e => {
    const [file] = e.target.files;
    e.target.value = '';
    importModel(file);
  };
  root.addEventListener('drop', e => {
    const file = [...e.dataTransfer.files].find(f => /\.glb$/i.test(f.name));
    if (!file) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    $('.photo-drop').hidden = true;
    importModel(file, e.target === canvas ? { clientX: e.clientX, clientY: e.clientY } : null);
  }, true);

  let reading = false, tracing;
  function trace() {
    const show = tracing && tracing.index === book.current && page().frame === 'photo'
      && JSON.stringify(page().camera) === tracing.camera && $('#scPreview').hidden;
    $('#scTraceBox').hidden = !show;
    $('#scTrace').hidden = !show || !$('#scOverlay').checked;
  }
  $('#scOverlay').onchange = trace;
  async function fromPhoto(file) {
    if (reading || !view || busy()) return;
    if (book.pages.length >= MAX_PAGES) return toast('Delete a scene first to make room for another.', true);
    reading = $('#scPhoto').disabled = true;
    $('#scPhoto').textContent = 'Reading the photo…';
    try {
      const photo = await prepared(file), seen = await readPhoto(api, photo);
      if (!seen) return;
      while (view && busy()) await new Promise(r => setTimeout(r, 60)); // a drag under way is finished first
      if (!view) return;
      if (book.pages.length >= MAX_PAGES) return toast('Delete a scene first to make room for another.', true);
      const { page: made, left } = sceneFromPhoto(seen, photo.size);
      const missed = (seen.crowd || 0) - seen.people.length;
      const omitted = (missed > 0 ? ` ${missed} more ${missed === 1 ? 'person was' : 'people were'} too small to read.` : '') + (left.length ? ' Left out ' + left.join(', ') + '.' : '');
      if (!made.items.length) return toast('No people or matching objects found.' + omitted + leftBehind(seen), true);
      const previous = page(), prior = selected;
      showPoses(false);
      create(made);
      remember({ photoUndo: true, previous, selected: prior });
      tracing = { index: book.current, camera: JSON.stringify(made.camera) };
      $('#scTrace').src = photo.url;
      $('#scOverlay').checked = true;
      trace();
      toast('Your photo is now an editable scene.' + omitted);
      if (seen.kept) toast(leftBehind(seen).trim(), true);
    } catch (err) { toast(err.message, true); }
    finally { reading = $('#scPhoto').disabled = false; $('#scPhoto').textContent = 'From a photo'; }
  }
  takesPhotos(root, { button: $('#scPhoto'), words: 'Drop a photo or GLB model here', onPhoto: fromPhoto, toast });
  function forgetPhoto() {
    tracing = null;
    $('#scTrace').removeAttribute('src');
    $('#scTrace').hidden = $('#scTraceBox').hidden = true;
  }
  function switchPage(index) {
    forgetPhoto();
    book.current = index;
    keeper.name(book.pages);
    selected = first();
    resume();
    mode = '';
    refresh();
    save();
  }
  function create(page) {
    if (busy()) return;
    if (book.pages.length >= MAX_PAGES) return toast(`You can keep ${MAX_PAGES} scenes. Delete one to make room.`, true);
    book.pages.push(page);
    switchPage(book.pages.length - 1);
  }
  let loadingPage = false;
  async function visit(index, remove = false) {
    if (busy()) return;
    const editor = $('#scEditor');
    editor.inert = loadingPage = true;
    try {
      await models.load(book.pages[index]);
      if (!view) return;
      if (remove) {
        keeper.leaving(page());
        book.pages.splice(book.current, 1);
        if (index > book.current) index--;
      }
      switchPage(index);
    } catch (err) {
      $('#scPages').value = book.current;
      toast(err.message, true);
    } finally { editor.inert = loadingPage = false; }
  }
  $('#scPages').onchange = e => visit(Number(e.target.value));
  $('#scTitle').onchange = e => {
    e.target.value = e.target.value.trim() || page().name;
    edit(() => page().name = e.target.value);
  };
  const clearVersions = earlierVersions({
    button: $('#scEarlier'), kind: 'scene', one: 'scene', api, toast, pages: () => book.pages, page, say: p => p.name,
    async paint(el, p) {
      await models.load(p);
      if (before || !view) return;
      try { view.look(p, visibleTree(p), el); } finally { refresh(); }
    },
    async back(p, deleted) {
      if (busy()) return;
      if (deleted && book.pages.length >= MAX_PAGES) throw new Error('Delete a scene first to make room for this one.');
      await models.load(p);
      if (deleted) return create(p);
      edit(() => { book.pages[book.current] = p; selected = first(); });
    },
  });
  onPoseAccessChange(() => {
    clearVersions();
    savedPoses.replaceChildren();
    bodies = [];
    if (!view) return;
    loadPoses();
    if (before?.camera) finishCamera();
    else if (before) finish();
    refresh();
  });
  $('#scNew').onclick = () => create(newScene());
  $('#scRemove').onclick = () => { if (busy()) return; $('#scDialog').returnValue = ''; $('#scDialog').showModal(); };
  $('#scDialog').onclose = () => {
    if ($('#scDialog').returnValue !== 'ok' || book.pages.length <= 1) return;
    visit(book.current + 1 < book.pages.length ? book.current + 1 : book.current - 1, true);
  };
  function startScene(next) {
    showPoses(false);
    create(next);
  }
  for (const { name, page } of QUICK_STARTS) $('#scStarters').append(button(name, () => startScene(structuredClone(page))));
  let browse;
  $('#scBrowse').onclick = () => {
    if (busy()) return;
    if (!book.collections) return toast('Restart Prompt Maker in Settings → Services to use the new scenes.', true);
    // A platform can be a stretch of water or a floor. Only match the name it has in this scene.
    const aliases = new Map(PROPS.filter(p => p.id !== 'platform').map(p => [p.id, p.find]));
    browse = starterPicker({
      id: 'scGallery', title: 'Ready scenes', hint: 'Pick a scene to open a new copy. You can change everything in it.',
      kinds: { Interior: 'Interiors', Exterior: 'Exteriors' }, previews: scenePreviews, use: startScene,
      entries: GALLERY.map(entry => ({
        ...entry,
        find: [...new Set(entry.page.items.map(i => i.name))].join(' '),
        aliases: [...new Set(entry.page.items.map(i => aliases.get(i.prop)))].join(' '),
      })),
    });
    browse.addEventListener('close', () => { browse = null; });
  };
  const tiles = new Map();
  const visible = new IntersectionObserver(entries => {
    const queue = [];
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !view || !tiles.has(target)) continue;
      visible.unobserve(target);
      const prop = tiles.get(target);
      queue.push([freshItem('sample', 'Sample', prop), target]);
      tiles.delete(target);
    }
    if (queue.length) view.thumbnails(queue);
  }, { root: $('#scLibrary') });
  for (const kind of KINDS) $('#scKind').add(new Option(kind, kind));
  for (const prop of [null, ...PROPS]) {
    const b = button(prop?.name || 'Person', () => add(prop));
    b.draggable = true;
    b.dataset.add = prop?.id || 'person';
    b.dataset.kind = prop?.kind || 'People';
    b.dataset.find = [b.textContent, b.dataset.kind, prop?.find].join(' ').toLowerCase();
    b.ondragstart = e => {
      e.dataTransfer.setData('application/x-scene', b.dataset.add);
      showPoses(false);
    };
    const tile = document.createElement('canvas');
    tile.width = 132;
    tile.height = 108;
    tile.setAttribute('aria-hidden', 'true');
    b.prepend(tile);
    $('#scLibrary').append(b);
    tiles.set(tile, prop);
    visible.observe(tile);
  }
  function filter() {
    const query = $('#scSearch').value.trim().toLowerCase(), kind = $('#scKind').value;
    let found = 0;
    for (const b of $('#scLibrary').children) {
      b.hidden = Boolean((kind && b.dataset.kind !== kind) || !b.dataset.find.includes(query));
      if (!b.hidden) found++;
    }
    $('#scEmpty').hidden = found !== 0;
    $('#scLibrary').scrollTo(0, 0);
  }
  $('#scSearch').oninput = filter;
  $('#scKind').onchange = filter;
  $('#scPaper').ondragover = e => { if (e.dataTransfer.types.includes('application/x-scene')) e.preventDefault(); };
  $('#scPaper').ondrop = e => {
    e.preventDefault();
    const id = e.dataTransfer.getData('application/x-scene');
    const prop = PROPS.find(p => p.id === id);
    if (!prop && id !== 'person') return;
    const spot = view.drop(e, prop);
    if (spot) add(prop, spot);
    else toast('Drop it lower in the picture, on the floor or a table.');
  };
  $('#scDownload').onclick = () => {
    try { savePicture(`scene-${book.current + 1}.png`, view.picture($('#scKindOut').value)); }
    catch (err) { toast(err.message, true); }
  };
  $('#scUse').onclick = async () => {
    sending = true;
    ready();
    const kind = $('#scKindOut').value;
    const which = book.current, make = changing.make; // (what was on screen when the button was pressed)
    await whenSaved(() => saving || cameraTimer);
    if (book.current !== which) { sending = false; ready(); return toast('The scene changed before the picture was ready. Try again.', true); }
    const source = { kind: 'scene', page: structuredClone(visiblePage(page())), as: kind === 'pose' ? 'pose' : 'picture' };
    try {
      if (make) await make(view.picture(kind), source, canvas.width / canvas.height);
      else await use(view.picture(kind), canvas.width / canvas.height, kind, source);
    }
    catch (err) { toast(err.message, true); }
    finally { sending = false; ready(); }
  };
  ready();
  // A copy of the scene behind a picture, to change it.
  async function openPage(made, { change = null, as = 'picture', still = () => true } = {}) {
    await open();
    for (let i = 0; loading && i < 200; i++) await new Promise(r => setTimeout(r, 50));
    if (!view || !book || busy()) throw new Error('Couldn’t open your scenes. Open 3D scene and try again.');
    await models.load(made);
    if (!still()) return;
    const index = openedIn(book.pages, made, MAX_PAGES, 'scenes');
    if (index !== book.current) switchPage(index);
    $('#scKindOut').value = as;
    $('#scKindOut').onchange();
    changing.start(change);
  }
  return { open, close, openPage, leave: changing.end };
}
