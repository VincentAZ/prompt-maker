import { parts } from './studio3d-people.js';
import { FRAME_NAMES, PRESETS, HANDS, PARTS, setSlider, sliderValue } from './pose-figure.js';
import { MAX_ITEMS, MAX_PAGES, MIN_ZOOM, MAX_ZOOM, freshItem, newScene, startingBody } from './studio3d-data.js';
import { zoomBar } from './zoom-bar.js';
import { PROPS, KINDS } from './studio3d-props.js';
import { STARTERS } from './studio3d-starters.js';
import { createView, facingAfter } from './studio3d-view.js';

export function createStudio3d(root, { api, toast, use, savePicture }) {
  root.innerHTML = `
    <header class="page-head sk-row">
      <div><h1>3D scene</h1><p>Arrange people and objects in 3D, then use the picture on Create.</p></div>
      <div class="sk-row">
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
        <button class="btn small danger" id="scRemove">Delete scene</button>
        <div class="sk-row" id="scStarters">Start from</div>
      </div>
      <div class="sc-work">
        <aside class="sc-side" aria-label="Scene">
          <h2>Add to your scene</h2>
          <input id="scSearch" type="search" aria-label="Search people and objects" placeholder="Search people and objects">
          <select id="scKind" aria-label="Kind"><option value="">All kinds</option><option>People</option></select>
          <div id="scLibrary" aria-label="People and objects" role="group"></div><p id="scEmpty" hidden>No matches. Try another word or kind.</p>
          <h2>Things in your scene</h2><div id="scList"></div>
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
            <button class="btn small" id="scFocus" title="Frame the picked thing (F)">Frame it</button>
            <div id="scZoom"></div>
          </div>
          <div class="sk-row" id="scViews" role="group" aria-label="Show in the picture" hidden>
            <button class="btn small" id="scShowScene">Scene</button>
            <button class="btn small" id="scShowPoses">Stick figures</button>
          </div>
          <div class="sk-mat"><div id="scPaper">
            <canvas id="scCanvas" tabindex="0" aria-label="3D scene picture" aria-describedby="scTip scKeys"></canvas>
            <canvas id="scGuides" hidden aria-hidden="true"></canvas>
            <canvas id="scPreview" role="img" aria-label="Stick figures to send to Create" hidden></canvas>
          </div></div>
          <div class="sk-row sk-bottom"><span id="scTip">Drag a person or object to move it. Drag the background or right-drag to look around. Shift-drag to slide.</span></div>
        </div>
        <aside class="sc-side" aria-label="Properties">
          <h2>Properties</h2>
          <p id="scPick">Pick a person or object.</p>
          <div id="scProperties">
            <div class="sc-pair">
              <label>Name<input id="scName" maxlength="80"></label>
              <label>Colour<input id="scColour" type="color"></label>
            </div>
            <div class="sk-row" id="scFacing" role="group" aria-label="Facing">
              <strong>Facing</strong>
              <button class="btn small" id="scLeft" aria-label="Turn left 90 degrees">↶ Left 90°</button>
              <button class="btn small" id="scRight" aria-label="Turn right 90 degrees">↷ Right 90°</button>
            </div>
            <div id="scAxes">
              <label id="scHeight">Height <input type="number" aria-label="Height in percent" min="1" max="2000" step="1"> %</label>
            </div>
            <div id="scPerson">
              <label>Pose<select id="scPose"><option value="">Choose a pose</option></select></label>
              <div class="sk-two">
                <label>Left hand<select data-sc-hand="0"></select></label>
                <label>Right hand<select data-sc-hand="1"></select></label>
              </div>
              <button class="btn small" id="scPosing">Pose this person</button>
              <div id="scParts" hidden>
                <p>Drag a dot to pose the person. Pick a shoulder or hip to adjust it below.</p>
                <select id="scPart" aria-label="Body part"></select><div id="scSliders"></div>
              </div>
            </div>
            <div class="sk-row">
              <button class="btn small" id="scFloor">Place on floor</button>
              <button class="btn small" id="scCopy">Make a copy</button>
              <button class="btn small danger" id="scDelete">Delete</button>
            </div>
          </div>
          <h2>Camera</h2>
          <label>Lens <select id="scLens"><option value="55">Wide</option><option value="30">Normal</option><option value="15">Close-up</option></select></label>
          <h2>Light</h2>
          <div class="sk-two" id="scLights"></div>
          <details id="scLight"><summary>Adjust the light</summary>
            <label>Direction<input type="range" min="-360" max="360"></label>
            <label>Height of the sun<input type="range" min="0" max="90"></label>
            <label>Brightness<input type="range" min="0" max="10" step=".05"></label>
          </details>
          <details><summary>Keyboard controls</summary><p id="scKeys">Focus the picture. V lets you drag anywhere to turn your view. Arrows turn the view, Shift and arrows slide it, and + or − move the camera closer or farther away. W, E and R choose Move, Turn and Size. In Turn, hold Shift to turn in 15° steps. F frames your choice. Escape leaves the tool. When posing, use [ or ] to pick a dot and the arrows to move it. Use Ctrl or ⌘ Z to undo, with Shift to redo.</p></details>
        </aside>
      </div>
    </div>
    <dialog class="modal" id="scDialog" aria-labelledby="scQuestion" data-not-assistant>
      <form method="dialog"><h2 id="scQuestion">Delete this scene?</h2>
        <div class="sk-row"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Delete</button></div>
      </form>
    </dialog>`;
  const $ = selector => root.querySelector(selector);
  const status = $('#scStatus');
  let canvas = $('#scCanvas');
  let book, view, selected, before, dirty = false, saving = false, loading = false, sending = false;
  const undo = [], redo = [];
  const page = () => book.pages[book.current];
  const picked = () => page().items.find(i => i.id === selected);
  function ready() {
    $('#scKindOut').disabled = !view || !book;
    const empty = !book || !page().items.some(item => item.body);
    $('#scKindOut').options[1].disabled = empty;
    if (empty && $('#scKindOut').value === 'pose') {
      $('#scKindOut').value = 'picture';
      $('#scKindOut').onchange();
    }
    $('#scUse').disabled = $('#scDownload').disabled = !view || !book || sending;
  }

  let cameraTimer;
  function endBurst() {
    clearTimeout(cameraTimer);
    cameraTimer = null;
  }
  async function save() {
    endBurst();
    dirty = true;
    if (saving) return;
    saving = true;
    $('#scRetry').hidden = true;
    status.textContent = 'Saving…';
    try {
      while (dirty) {
        dirty = false;
        const saved = await api('/api/scenes', { method: 'PUT', body: book });
        book.revision = saved.revision;
      }
      if (!cameraTimer) status.textContent = 'Saved';
    } catch (err) {
      dirty = true;
      const oldServer = err.status === 400 && err.message.startsWith('Check the scene.') && book.pages.some(p => p.camera.zoom)
        && !(await api('/api/scenes').catch(() => ({ views: true }))).views;
      status.textContent = oldServer ? 'Not saved yet. Restart Prompt Maker in Settings → Updates to finish the update, then try again.' : `Not saved. ${err.message}`;
      $('#scRetry').hidden = false;
    } finally { saving = false; }
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving || before || cameraTimer) e.preventDefault(); });

  function close() {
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
    let openingPicture = false;
    try {
      if (!dirty && !saving && !cameraTimer) {
        // A second visit can start a read while the editor is already usable.
        // Ignore the reply if we finished saving a newer edit in the meantime.
        const revision = book?.revision;
        const next = await api('/api/scenes');
        if (!dirty && !saving && !cameraTimer && !before && book?.revision === revision && next.revision !== revision) {
          book = next;
          selected = page().items[0]?.id;
          undo.length = redo.length = 0;
          status.textContent = 'Saves automatically';
        }
      }
      if (!root.classList.contains('active')) return;
      openingPicture = true;
      view ||= createView(canvas, { pick, begin, finish, beginCamera, finishCamera, update, choosePart, guides: $('#scGuides'), preview: $('#scPreview') });
      $('#scEditor').hidden = false;
      $('#scLost').hidden = true;
      if (!dirty && !saving && !cameraTimer) status.textContent = book.revision ? 'Saved' : 'Saves automatically';
      $('#scRetry').hidden = !dirty;
      refresh();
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
    to.push({ page: page(), selected });
    const old = from.pop();
    book.pages[book.current] = old.page;
    selected = old.selected;
    refresh();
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
      pages.forEach(({ people }, i) => {
        people.forEach(({ body }, j) => {
          const name = 'Pose ' + (i + 1) + (people.length > 1 ? ' · Person ' + (j + 1) : '');
          savedPoses.append(new Option(name, 'saved-' + bodies.length));
          const { at, turn, hands } = body;
          bodies.push({ at, turn, hands });
        });
      });
    } catch {
      savedPoses.replaceChildren(new Option('Couldn’t open your poses', ''));
      savedPoses.firstChild.disabled = true;
    }
  }
  poses.onchange = () => {
    const id = poses.value;
    if (id) edit(() => picked().body = id.startsWith('saved-') ? structuredClone(bodies[Number(id.slice(6))]) : startingBody(id));
    poses.value = '';
  };
  const hands = [...root.querySelectorAll('[data-sc-hand]')];
  hands.forEach((select, i) => {
    for (const [id, name] of Object.entries(HANDS)) select.add(new Option(name, id));
    select.onchange = () => edit(() => picked().body.hands[i] = select.value);
  });
  for (const k of parts) $('#scPart').add(new Option(PARTS[k].name, k));
  function slider(input, change) {
    let active = false;
    input.oninput = () => {
      begin();
      active = true;
      change();
    };
    input.onchange = input.onpointerup = input.onpointercancel = input.onblur = () => {
      if (!active) return;
      active = false;
      finish();
    };
  }
  function choosePart(key) {
    part = key;
    $('#scPart').value = part;
    const focused = [...root.querySelectorAll('#scSliders input')].indexOf(document.activeElement);
    $('#scSliders').replaceChildren(...(PARTS[part].sliders || []).map(([name, , , , , min, max], i) => {
      const label = document.createElement('label'), range = document.createElement('input');
      label.textContent = name;
      Object.assign(range, { type: 'range', min, max, value: sliderValue(picked().body, part, i) });
      slider(range, () => {
        picked().body = setSlider(picked().body, part, i, range.value);
        view.sync(picked());
      });
      label.append(range);
      return label;
    }));
    if (focused >= 0) root.querySelectorAll('#scSliders input')[focused]?.focus({ preventScroll: true });
  }
  $('#scPart').onchange = e => { part = e.target.value; pick(selected); };
  $('#scPosing').onclick = () => {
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
      : mode === 'rotate' ? 'Drag a person or object left or right to turn it in place. The green ring turns it too. Drag red or blue to tilt. Hold Shift for 15° steps.'
      : mode === 'pose' ? 'Drag a dot to pose. Drag anywhere else to turn your view. Shift-drag to slide.' : sceneTip;
    $('#scTip').textContent = canvas.inert ? help : help + ' Use % to zoom the lens. Scroll to move closer or farther away.';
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
  const fields = [];
  for (const [key, title, step, min, max] of [
    ['position', 'Position', .05, -1000, 1000], ['rotation', 'Turn', 5, -3600, 3600], ['scale', 'Size', .05, .01, 20],
  ]) {
    const block = document.createElement('div');
    block.className = 'sc-axes';
    block.innerHTML = `<strong>${title}</strong>`;
    $('#scHeight').before(block);
    if (key === 'scale') block.id = 'scScale';
    for (const [index, axis] of ['X', 'Y', 'Z'].entries()) {
      const label = document.createElement('label'), input = document.createElement('input');
      label.textContent = axis;
      Object.assign(input, { type: 'number', min, max, step });
      input.setAttribute('aria-label', title + ' ' + axis);
      input.onchange = () => {
        const item = picked(), n = input.valueAsNumber;
        if (!Number.isFinite(n) || n < min || n > max) {
          toast(`Enter a number from ${min} to ${max}.`, true);
          update();
          return;
        }
        edit(() => {
          item[key][index] = n;
        });
      };
      label.append(input);
      block.append(label);
      fields.push({ key, index, input });
    }
  }
  const height = $('#scHeight input');
  height.onchange = () => {
    const n = height.valueAsNumber;
    if (!Number.isFinite(n) || n < 1 || n > 2000) {
      toast('Enter a height from 1% to 2000%.', true);
      return update();
    }
    edit(() => picked().scale.fill(n / 100));
  };
  function update() {
    const item = picked();
    $('#scProperties').hidden = !item;
    $('#scPick').hidden = !!item;
    for (const b of [...tools, $('#scFocus')]) b.disabled = !item && b.dataset.scTool !== 'view';
    if (!item) return;
    $('#scName').value = item.name;
    $('#scColour').value = item.colour;
    $('#scScale').hidden = !!item.body;
    $('#scHeight').hidden = !item.body;
    if (item.body) height.value = Number((item.scale[0] * 100).toFixed(2));
    for (const { key, index, input } of fields) {
      input.value = Number(item[key][index].toFixed(4));
    }
  }
  function pick(id) {
    if (id !== selected && mode === 'pose') mode = '';
    selected = id;
    if (!picked()?.body && mode === 'pose') mode = '';
    $('#scPerson').hidden = !picked()?.body;
    $('#scPosing').setAttribute('aria-pressed', mode === 'pose');
    $('#scParts').hidden = mode !== 'pose';
    if (picked()?.body) {
      hands.forEach((select, i) => select.value = picked().body.hands[i]);
      if (mode === 'pose') choosePart(part);
    }
    const list = $('#scList');
    for (const button of list.children) {
      const current = button.dataset.item === id;
      button.setAttribute('aria-pressed', current);
      if (current) {
        const box = button.getBoundingClientRect(), region = list.getBoundingClientRect();
        if (box.bottom > region.bottom) list.scrollTop += box.bottom - region.bottom;
        if (box.top < region.top) list.scrollTop -= region.top - box.top;
      }
    }
    for (const b of tools) b.setAttribute('aria-pressed', b.dataset.scTool === mode);
    zoom.slide(mode === 'slide');
    tip();
    view.select(id, mode, part);
    update();
  }
  for (const b of tools) b.onclick = () => {
    if (!$('#scPreview').hidden) mode = '';
    showPoses(false);
    mode = mode === b.dataset.scTool ? '' : b.dataset.scTool;
    pick(selected);
    canvas.focus({ preventScroll: true });
  };
  $('#scName').onchange = e => {
    const name = e.target.value.trim() || picked().name;
    e.target.value = name;
    edit(() => picked().name = name);
  };
  $('#scColour').onchange = e => edit(() => picked().colour = e.target.value);
  for (const [button, degrees] of [['#scLeft', -90], ['#scRight', 90]]) {
    $(button).onclick = () => edit(() => {
      const item = picked();
      item.rotation[1] = facingAfter(item.rotation[1], degrees);
    });
  }
  $('#scFocus').onclick = () => edit(() => view.frameItem(selected));
  $('#scFloor').onclick = () => edit(() => {
    const y = picked().position[1];
    picked().position[1] = Math.max(-1000, Math.min(1000, y - view.bottom(selected)));
  });
  $('#scCopy').onclick = () => add(null, null, picked());
  $('#scDelete').onclick = () => {
    edit(() => {
      page().items.splice(page().items.indexOf(picked()), 1);
      selected = null;
    });
    // Properties just disappeared. Keep keyboard shortcuts inside the editor.
    (canvas.inert ? $('#scShowScene') : canvas).focus({ preventScroll: true });
  };
  $('#scLens').onchange = e => edit(() => page().camera.fov = Number(e.target.value));
  root.addEventListener('keydown', e => {
    if (before || $('#scDialog').open) return;
    if (e.key === 'Escape' && (mode === 'slide' || e.target === canvas)) {
      mode = '';
      pick(selected);
      e.preventDefault();
      return;
    }
    if (e.target.matches('textarea') || (e.target.matches('input') && ['text', 'number', 'search'].includes(e.target.type))) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) {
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
  const lightInputs = [...root.querySelectorAll('#scLight input')];
  lightInputs.forEach((input, i) => {
    slider(input, () => {
      page().light[lightKeys[i]] = input.valueAsNumber;
      view.show(page());
    });
  });
  function button(name, action) {
    const b = document.createElement('button');
    b.className = 'btn small';
    b.textContent = name;
    b.onclick = action;
    return b;
  }
  function refresh() {
    $('#scPages').replaceChildren(...book.pages.map((p, i) => new Option(`${i + 1}. ${p.name}`, i)));
    $('#scPages').value = book.current;
    $('#scTitle').value = page().name;
    $('#scRemove').disabled = book.pages.length < 2;
    lightInputs.forEach((input, i) => input.value = page().light[lightKeys[i]]);
    for (const b of $('#scLights').children) {
      b.setAttribute('aria-pressed', lightKeys.every((k, i) => page().light[k] === lights[b.textContent][i]));
    }
    const lens = $('#scLens');
    if (lens.options.length > 3) lens.remove(3);
    lens.value = page().camera.fov;
    if (!lens.value) lens.add(new Option(page().camera.fov + '°', page().camera.fov, false, true));
    $('#scFrame').value = page().frame;
    $('#scUndo').disabled = !undo.length;
    $('#scRedo').disabled = !redo.length;
    view.show(page());
    zoom.show(page().camera.zoom ?? 1);
    $('#scSize').textContent = `${canvas.width} × ${canvas.height}`;
    // A field can commit between pointerdown and click. Keep the target button alive.
    const list = $('#scList');
    page().items.forEach((item, i) => {
      let b = list.children[i];
      if (!b) {
        b = button(item.name, () => pick(b.dataset.item));
        list.append(b);
      }
      b.dataset.item = item.id;
      if (b.textContent !== item.name) b.textContent = item.name;
    });
    while (list.children.length > page().items.length) list.lastChild.remove();
    pick(selected);
    ready();
  }
  function add(prop, spot, source) {
    showPoses(false);
    const items = page().items;
    if (items.length >= MAX_ITEMS) return toast('This scene has 100 things. Delete one to make room.', true);
    edit(() => {
      const name = prop?.name || 'Person';
      let n = 1;
      while (items.some(i => i.name === name + ' ' + n)) n++;
      const id = crypto.getRandomValues(new Uint32Array(4)).join('-');
      const item = source ? structuredClone(source) : freshItem(id, name + ' ' + n, prop);
      if (source) {
        item.id = id;
        item.name = source.name.slice(0, 73) + ' copy';
        item.position[0] = Math.min(1000, item.position[0] + .35);
      } else if (spot) {
        item.position = spot.position;
        item.rotation[1] = spot.turn;
      } else {
        const [x, y, z] = view.vacantPlace();
        item.position = [x, Math.min(1000, y + item.position[1]), z];
      }
      items.push(item);
      selected = item.id;
    });
  }
  function switchPage(index) {
    book.current = index;
    selected = page().items[0]?.id;
    undo.length = redo.length = 0;
    mode = '';
    refresh();
    save();
  }
  function create(page) {
    if (book.pages.length >= MAX_PAGES) return toast('You can keep 100 scenes. Delete one to make room.', true);
    book.pages.push(page);
    switchPage(book.pages.length - 1);
  }
  $('#scPages').onchange = e => switchPage(Number(e.target.value));
  $('#scTitle').onchange = e => {
    e.target.value = e.target.value.trim() || page().name;
    edit(() => page().name = e.target.value);
  };
  $('#scNew').onclick = () => create(newScene());
  $('#scRemove').onclick = () => { $('#scDialog').returnValue = ''; $('#scDialog').showModal(); };
  $('#scDialog').onclose = () => {
    if ($('#scDialog').returnValue !== 'ok' || book.pages.length <= 1) return;
    book.pages.splice(book.current, 1);
    switchPage(Math.min(book.current, book.pages.length - 1));
  };
  for (const { name, page } of STARTERS) $('#scStarters').append(button(name, () => create(structuredClone(page))));
  $('#scStarters').hidden = !STARTERS.length;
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
    try { await use(view.picture(kind), canvas.width / canvas.height, kind); }
    catch (err) { toast(err.message, true); }
    finally { sending = false; ready(); }
  };
  ready();
  return { open, close };
}
