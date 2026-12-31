// The canvas is always the finished PNG at its real size. Selection marks live
// outside it, and thumbnails use the same painter at a smaller scale.
import { PRESETS, figuresOf, markOf, startingBody, upgraded } from './pose-figure.js';
import { zoomBar } from './zoom-bar.js';

// portrait2 and landscape2 are the Pose tab's sizes: a sketch made from a pose keeps the pose picture's shape.
const frames = { square: [1024, 1024], portrait: [768, 1024], landscape: [1024, 768], tall: [768, 1344], wide: [1344, 768], portrait2: [832, 1248], landscape2: [1248, 832] };
const frameNames = { square: 'Square', portrait: 'Portrait', landscape: 'Landscape', tall: 'Tall', wide: 'Wide', portrait2: 'Portrait 2:3', landscape2: 'Landscape 3:2' };
const fromPose = ['portrait2', 'landscape2']; // offered only on a sketch that has one, or has people in it
const inks = { Charcoal: '#202731', Blue: '#245aca', Green: '#14734e', Red: '#bf3241', Purple: '#8544ac', Gold: '#f3b63e' };
const tools = {
  select: ['Select', 'M5 3l15 10-7 1-3 7z'],
  pen: ['Pen', 'M3 21l1-5L17 3l4 4L8 20zM14 6l4 4'],
  text: ['Text', 'M5 7V4h14v3M12 4v16M8 20h8'],
  rectangle: ['Rectangle', 'M3 5h18v14H3z'],
  ellipse: ['Oval', 'M2 12a10 8 0 1 0 20 0a10 8 0 1 0-20 0'],
  triangle: ['Triangle', 'M12 3L2 20h20z'],
  line: ['Line', 'M4 20L20 4'],
  arrow: ['Arrow', 'M3 18L20 5M10 4l10 1-1 10'],
  person: ['Person', ''],
};
const shapes = ['rectangle', 'ellipse', 'triangle', 'line', 'arrow'];
const segment = kind => kind === 'line' || kind === 'arrow';
const closed = kind => shapes.includes(kind) && !segment(kind);
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

const WHOLE = [1, 0, 0]; // a sketch's view: [zoom, x, y], the paper's spot in the picture's top left corner. What is in view is the picture.
const ZOOM = [.5, 12];
const BIGGEST = 2048; // how wide or tall a person can be made (the server keeps marks within 4096)

function pathOf({ kind, x, y, w, h, points, weight }) {
  const p = new Path2D();
  if (kind === 'pen') {
    for (let i = 0; i < points.length; i += 2) p.lineTo(x + points[i] * w, y + points[i + 1] * h);
    if (points.length === 2) p.lineTo(x + .01, y);
  } else if (segment(kind)) {
    p.moveTo(x, y);
    p.lineTo(x + w, y + h);
    if (kind === 'arrow') {
      const size = Math.min(24 + weight * 2, Math.hypot(w, h) / 2);
      for (const angle of [-.53, .53]) {
        const a = Math.atan2(h, w) + angle;
        p.moveTo(x + w, y + h);
        p.lineTo(x + w - size * Math.cos(a), y + h - size * Math.sin(a));
      }
    }
  } else if (kind === 'ellipse') p.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (kind === 'triangle') {
    p.moveTo(x + w / 2, y);
    p.lineTo(x + w, y + h);
    p.lineTo(x, y + h);
    p.closePath();
  } else p.rect(x, y, w, h); // (a person too: its box is what is picked)
  return p;
}

// A person is a flat mannequin: limbs kept as fractions of the mark's box, the farthest first, so a nearer limb
// covers the one behind it. Outline: the paper shows through. Filled: solid, with a thin gap where limbs cross.
function paintPerson(ctx, { x, y, w, h, ink, weight, fill, limbs }) {
  const edge = Math.max(2, weight * .55);
  ctx.lineCap = 'round';
  for (const [x1, y1, x2, y2, wide] of limbs) {
    const ax = x + x1 * w, ay = y + y1 * h, bx = x + x2 * w, by = y + y2 * h, width = Math.max(wide * h, 2);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax === bx && ay === by ? bx + .01 : bx, by);
    for (const [colour, line] of fill ? [['#fff', width + edge], [ink, width]] : [[ink, width], ['#fff', width - 2 * edge]]) {
      if (line <= 0) continue;
      ctx.strokeStyle = colour;
      ctx.lineWidth = line;
      ctx.stroke();
    }
  }
}

function paint(canvas, page, scale = 1) {
  const [width, height] = frames[page.frame];
  if (canvas.width !== width * scale) canvas.width = width * scale;
  if (canvas.height !== height * scale) canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  const [zoom, left, top] = page.view || WHOLE, by = scale * zoom;
  ctx.setTransform(by, 0, 0, by, -left * by, -top * by);
  ctx.fillStyle = '#fff';
  ctx.fillRect(left, top, width / zoom, height / zoom);
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const item of page.items) {
    const { kind, x, y, w, h, ink, weight, label } = item;
    const filled = closed(kind) && item.fill;
    if (kind === 'person') {
      paintPerson(ctx, item);
      if (label) { // a name under their feet
        const size = clamp(h * .07, 20, 48);
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `bold ${size}px sans-serif`;
        ctx.fillText(label, x + w / 2, y + h + size * .75, Math.max(w, 320));
      }
      continue;
    }
    if (kind !== 'text') {
      const path = pathOf(item);
      ctx.strokeStyle = ctx.fillStyle = ink;
      ctx.lineWidth = weight;
      if (filled) ctx.fill(path);
      ctx.stroke(path);
    }
    if (!label) continue;
    const triangle = kind === 'triangle';
    const free = kind === 'text';
    const space = w * (free ? 1 : triangle ? .51 : .8);
    ctx.fillStyle = filled ? (ink === inks.Gold ? inks.Charcoal : '#fff') : ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 100px sans-serif';
    const size = Math.min(h * (free ? .84 : triangle ? .29 : .46), 100 * space / ctx.measureText(label).width);
    ctx.font = `bold ${size}px sans-serif`;
    ctx.fillText(label, x + w / 2, y + h * (triangle ? .73 : .52), space);
  }
}

const toolButton = kind => `<button class="btn small" data-tool="${kind}">
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${tools[kind][1]}"/></svg>${tools[kind][0]}</button>`;

export function createSketch(root, { api, toast, slots, use, savePicture }) {
  root.innerHTML = `
    <header class="page-head sk-row">
      <div><h1>Sketch</h1><p>Make a rough picture that shows what goes where.</p></div>
      <div class="sk-row">
        <button class="btn" id="skDownload">↓ Download PNG</button>
        <select id="skSlot" aria-label="Picture to use on Create" hidden></select>
        <button class="btn primary" id="skUse">Use on Create →</button>
      </div>
    </header>
    <div class="sk-row sk-save"><span id="skStatus" role="status">Opening sketches…</span><button class="btn small" id="skRetry" hidden>Try again</button></div>
    <div id="skEditor" hidden>
      <div class="sk-work">
        <div class="sk-board">
          <div class="sk-row sk-bar">
            <select id="skFrame" aria-label="Frame"></select>
            <span id="skSize"></span>
            <div class="sk-row">
              <button class="btn small" id="skUndo" title="Undo (Ctrl or ⌘ Z)">↶ Undo</button>
              <button class="btn small" id="skRedo" title="Redo (Ctrl or ⌘ Shift Z)">↷ Redo</button>
              <button class="btn small" id="skClear">Clear</button>
            </div>
          </div>
          <div class="sk-row sk-zoom"><div id="skZoom"></div><span id="skView"></span></div>
          <div class="sk-mat">
            <div id="skPaper">
              <canvas id="skCanvas" tabindex="0" aria-label="Drawing" aria-describedby="skTip skKeys"></canvas>
              <div id="skSelection" hidden><i></i><i></i></div>
            </div>
          </div>
          <div class="sk-row sk-bottom">
            <span id="skTip" aria-live="polite"></span>
            <button class="btn small" id="skPose" hidden>Change pose</button>
            <button class="btn small" id="skBack" title="Draw this behind the other marks">Send to back</button>
            <button class="btn small" id="skFront" title="Draw this over the other marks">Bring to front</button>
            <button class="btn small" id="skEdit">Add label</button>
            <button class="btn small danger" id="skDelete">Delete</button>
          </div>
        </div>
        <aside class="sk-tools" aria-label="Drawing tools">
          <div class="sk-three">${['select', 'pen', 'text'].map(toolButton).join('')}</div>
          <div><h2>Shapes</h2><p>Drag onto the paper or click to add.</p>
            <div class="sk-shapes">${shapes.map(toolButton).join('')}</div>
          </div>
          <div><h2>People</h2><p>Drag a person onto the paper or click to add. To change a person’s pose, select them and choose Change pose.</p>
            <div class="sk-people" id="skPeople"></div>
          </div>
          <div><h2>Colour</h2><div class="sk-inks">${Object.entries(inks).map(([name, ink]) => `<button data-ink="${ink}" title="${name}" aria-label="${name}" style="--swatch: ${ink}"></button>`).join('')}</div></div>
          <div><h2>Line width</h2><div class="sk-three">${[4, 9, 18].map((weight, i) => `<button class="btn small" data-weight="${weight}" aria-label="${['Thin','Medium','Thick'][i]}"><i style="height:${weight / 2}px"></i></button>`).join('')}</div></div>
          <div class="sk-two"><button class="btn small" data-fill="false">Outline</button><button class="btn small" data-fill="true">Filled</button></div>
          <details><summary>Keyboard controls</summary><p id="skKeys">Focus the paper. Use + and − to zoom, and 0 to see all of it. Use [ and ] to select a mark, arrows to move and Shift + arrows to resize. With nothing selected, the arrows slide the paper. Enter adds or edits a label. Delete removes a mark. Escape deselects.</p></details>
        </aside>
      </div>
      <div class="sk-row sk-shelf"><h2>Your sketches</h2>
        <button class="btn small" id="skNew">＋ New</button><button class="btn small" id="skCopy">Make a copy</button>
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
    </dialog>`;
  const $ = selector => root.querySelector(selector);
  const canvas = $('#skCanvas');
  const dialog = $('#skDialog');
  const words = $('#skWords');
  const frame = $('#skFrame');
  const useButton = $('#skUse');
  const status = $('#skStatus');
  let pages, current, revision, loading = false, dirty = false, saving = false, sending = false;
  let tool = 'pen', selected = -1, gesture = null, reposing = false, oldServer = false;
  let style = { ink: inks.Charcoal, weight: 9, fill: false };
  const undo = [], redo = [];
  const page = () => pages[current];
  const pick = () => page().items[selected];
  // The paper's own size, and the part of it in the picture. Marks are placed on the paper, in its pixels.
  const paper = () => frames[page().frame];
  function seen(p = page()) {
    const [zoom, x, y] = p.view || WHOLE, [w, h] = frames[p.frame];
    return { zoom, x, y, w: w / zoom, h: h / zoom };
  }

  // Keep just the latest pending edit while a write is on its way.
  async function save() {
    dirty = true;
    if (saving) return;
    saving = true;
    $('#skRetry').hidden = true;
    status.textContent = 'Saving…';
    try {
      while (dirty) {
        dirty = false;
        const saved = await api('/api/sketches', { method: 'PUT', body: { pages, current, revision } });
        revision = saved.revision;
      }
      status.textContent = 'Saved';
    } catch (err) {
      dirty = true;
      // The page can be newer than the running app, which then refuses a zoomed sketch.
      const refused = err.status === 400 && pages.some(p => p.view) && !(await api('/api/sketches').catch(() => ({ views: true }))).views;
      status.textContent = oldServer || refused ? 'Not saved yet. Restart Prompt Maker in Settings → Updates to finish the update, then try again.' : `Not saved. ${err.message}`;
      $('#skRetry').hidden = false;
    } finally { saving = false; }
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault(); });

  // The People palette: the starting poses, then everyone in your saved poses as they are seen there.
  let people = [];
  function showPeople(saved = []) {
    people = [...Object.entries(PRESETS).map(([id, [name]]) => ({ name, mark: markOf(startingBody(id)) })),
      ...saved.flatMap((pose, index) => figuresOf(pose).map((mark, i, all) => ({ name: `Your pose ${index + 1}${all.length > 1 ? `, person ${i + 1}` : ''}`, mark })))].filter(p => p.mark);
    $('#skPeople').replaceChildren(...people.map((p, index) => {
      const button = document.createElement('button');
      button.className = 'btn small';
      button.dataset.person = index;
      button.title = p.name;
      button.setAttribute('aria-label', p.name);
      const thumb = document.createElement('canvas');
      thumb.width = Math.max(1, Math.round(60 * p.mark.w / p.mark.h));
      thumb.height = 60;
      paintPerson(thumb.getContext('2d'), { x: 0, y: 0, w: thumb.width, h: 60, ink: inks.Charcoal, weight: 2, fill: true, limbs: p.mark.limbs });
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
    if (pages) return Promise.resolve();
    return opening ||= load().finally(() => { opening = null; });
  }
  async function load() {
    loading = true;
    $('#skRetry').hidden = true;
    $('#skDownload').disabled = useButton.disabled = true;
    try {
      const book = await api('/api/sketches');
      ({ pages, current, revision } = book);
      $('#skEditor').hidden = false;
      status.textContent = 'Saves automatically';
      thumbnails();
      refresh();
    } catch (err) {
      status.textContent = `Couldn’t open your sketches. ${err.message}`;
      $('#skRetry').hidden = false;
    } finally { loading = false; }
  }
  $('#skRetry').onclick = () => pages ? save() : open();

  function thumbnails() {
    $('#skPages').replaceChildren(...pages.map((p, index) => {
      const button = document.createElement('button');
      button.setAttribute('aria-label', `Sketch ${index + 1}`);
      button.setAttribute('aria-pressed', index === current);
      const thumb = document.createElement('canvas');
      paint(thumb, p, 1 / 8);
      button.append(thumb);
      button.onclick = () => { if (index !== current) switchPage(index); };
      return button;
    }));
  }

  function switchPage(index) {
    current = index;
    selected = -1;
    undo.length = redo.length = 0;
    tool = 'pen';
    thumbnails();
    refresh();
    save();
    canvas.focus();
  }

  function commit(next, index = selected) {
    undo.push(page());
    if (undo.length > 60) undo.shift();
    redo.length = 0;
    apply(next, index);
  }
  function apply(next, index, passing = false) {
    pages[current] = next;
    selected = index;
    if (passing) return refresh(); // on the way (sliding): saved when it ends
    paint($('#skPages').children[current].firstChild, next, 1 / 8);
    refresh();
    save();
  }
  function history(from, to) {
    if (!from.length || gesture) return;
    to.push(page());
    const back = from.pop();
    // The marks come back and what you look at stays (a new shape changes both).
    apply(back.frame === page().frame ? viewed(back, page().view) : back, -1);
  }
  function replace(item) {
    commit({ ...page(), items: page().items.with(selected, item) });
  }
  function remove() {
    if (pick()) commit({ ...page(), items: page().items.filter((_, i) => i !== selected) }, -1);
  }
  function add(item) {
    tool = 'select';
    commit({ ...page(), items: [...page().items, item] }, page().items.length);
    canvas.focus();
  }

  // The same sketch, looked at another way: `view` is left out when all of the paper is in the picture.
  function viewed({ view: _, ...rest }, view) {
    return !view || view.every((n, i) => n === WHOLE[i]) ? rest : { ...rest, view };
  }
  const tidy = n => Math.round(n * 1000) / 1000;
  // Never slid so far that no paper is in the picture.
  function look(zoom, x, y, passing) {
    const [w, h] = paper();
    zoom = clamp(zoom, ...ZOOM);
    const keep = (at, size) => tidy(clamp(at, -size / zoom * .9, size - size / zoom * .1));
    apply(viewed(page(), [Math.round(zoom * 10000) / 10000, keep(x, w), keep(y, h)]), selected, passing);
  }
  // Bigger or smaller around one spot of the paper, which stays where it is in the picture. No spot: the middle.
  function zoomTo(zoom, x, y) {
    const v = seen();
    x ??= v.x + v.w / 2;
    y ??= v.y + v.h / 2;
    zoom = clamp(zoom, ...ZOOM);
    look(zoom, x - (x - v.x) * v.zoom / zoom, y - (y - v.y) * v.zoom / zoom);
  }
  const bar = zoomBar($('#skZoom'), {
    min: ZOOM[0], max: ZOOM[1], onZoom: zoom => { if (!gesture) zoomTo(zoom); }, onFit: () => { if (!gesture) look(...WHOLE); },
    onSlide: on => { tool = on ? 'slide' : 'select'; refresh(); canvas.focus({ preventScroll: true }); },
  });

  function draw(drawing = page(), index = selected) {
    paint(canvas, drawing);
    const box = $('#skSelection');
    const item = drawing.items[index];
    box.hidden = !item;
    if (!item) return;
    const { x, y, w, h } = item, v = seen(drawing);
    Object.assign(box.style, {
      left: `${100 * (Math.min(x, x + w) - v.x) / v.w}%`,
      top: `${100 * (Math.min(y, y + h) - v.y) / v.h}%`,
      width: `${100 * Math.abs(w) / v.w}%`,
      height: `${100 * Math.abs(h) / v.h}%`,
    });
    box.classList.toggle('sk-reverse', (w < 0) !== (h < 0));
  }
  function refresh() {
    const item = pick();
    draw();
    const empty = !page().items.length;
    $('#skPaper').style.setProperty('--ratio', canvas.width / canvas.height);
    if (item?.kind !== 'person') reposing = false;
    const offered = Object.keys(frames).filter(id => !fromPose.includes(id) || id === page().frame || page().items.some(o => o.kind === 'person'));
    if (offered.join() !== [...frame.options].map(o => o.value).join()) frame.replaceChildren(...offered.map(id => new Option(frameNames[id], id)));
    frame.value = page().frame;
    $('#skSize').textContent = `${canvas.width} × ${canvas.height}`;
    const { zoom } = seen();
    bar.show(zoom);
    bar.slide(tool === 'slide');
    $('#skView').textContent = !page().view ? 'All of the paper is in the picture.' : 'Only what you see here goes into the picture. The rest of your sketch is kept.';
    $('#skUndo').disabled = !undo.length;
    $('#skRedo').disabled = !redo.length;
    $('#skDelete').disabled = !item;
    $('#skPose').hidden = item?.kind !== 'person';
    $('#skPose').setAttribute('aria-pressed', String(reposing));
    $('#skBack').hidden = $('#skFront').hidden = !item || page().items.length < 2;
    $('#skBack').disabled = selected === 0;
    $('#skFront').disabled = selected === page().items.length - 1;
    $('#skEdit').disabled = !(closed(item?.kind) || item?.kind === 'text' || item?.kind === 'person');
    $('#skEdit').textContent = item?.kind === 'text' ? 'Edit text' : item?.label ? 'Edit label' : 'Add label';
    $('#skClear').disabled = $('#skDownload').disabled = $('#skCopy').disabled = empty;
    $('#skRemove').disabled = empty && pages.length === 1;
    useButton.disabled = empty || sending;
    canvas.style.cursor = tool === 'pen' ? 'crosshair' : tool === 'text' ? 'text' : tool === 'slide' ? 'grab' : 'default';
    $('#skTip').textContent = tool === 'pen' ? 'Draw on the paper. Pick Select to move a mark.'
      : tool === 'slide' ? 'Drag to slide the paper. Pick a tool to go back to drawing.'
      : tool === 'text' ? 'Click the paper or press Enter to type.'
      : reposing ? 'Click a pose under People.'
      : item?.kind === 'person' ? 'Person · Drag to move, pull a dot to resize.'
      : item ? `${tools[item.kind][0]} · Drag to move, pull a dot to resize.` : 'Click a mark to move or change it.';
    for (const b of root.querySelectorAll('[data-tool], [data-ink], [data-weight], [data-fill]')) {
      const [key, value] = Object.entries(b.dataset)[0];
      b.setAttribute('aria-pressed', value === String(key === 'tool' ? tool : (item || style)[key]));
      if (key === 'weight') b.disabled = item?.kind === 'text' || tool === 'text';
      if (key === 'fill') b.disabled = Boolean(item && !closed(item.kind) && item.kind !== 'person') || tool === 'text';
    }
  }

  function ask(title, action, initial = null) {
    $('#skQuestion').textContent = title;
    words.hidden = initial === null;
    words.value = initial || '';
    $('#skOK').textContent = words.hidden ? title.split(' ')[0] : 'Done';
    dialog.returnValue = '';
    dialog.onclose = () => { if (dialog.returnValue === 'ok') action(words.value.trim()); };
    $('#skOK').value = 'ok';
    dialog.showModal();
    if (words.hidden) $('#skCancel').focus();
    else { words.focus(); words.select(); }
  }
  $('#skCancel').onclick = () => dialog.close();
  function editLabel() {
    if ($('#skEdit').disabled) return;
    const item = pick();
    ask($('#skEdit').textContent, label => {
      if (label === item.label) return;
      if (label || item.kind !== 'text') replace({ ...item, label });
      else remove();
    }, item.label);
  }
  function makeItem(kind, x, y) {
    // As big in the picture whatever the zoom, so a close-up gets a mark that fits in it.
    const by = 1 / Math.max(1, seen().zoom);
    const w = Math.max(16, (kind === 'text' ? 300 : 240) * by);
    const h = segment(kind) ? 0 : Math.max(16, (kind === 'text' ? 80 : 164) * by);
    return { kind, ...style, x: x - w / 2, y: y - h / 2, w, h, label: '' };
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
    return { kind: 'person', ...style, x: Math.round(x - w / 2), y: Math.round(y - h / 2), w, h, label: '', limbs: mark.limbs };
  }
  // The pose of the selected person is swapped for another: they keep their feet, their size and their look.
  function repose(mark) {
    // (never bigger than can be saved: a close-up from Pose changed to someone standing would be many papers tall)
    const tall = item => item.h * widest(item) / widest(mark), wide = item => tall(item) * mark.w / mark.h;
    const item = pick(), fit = Math.min(1, BIGGEST / tall(item), BIGGEST / wide(item)), h = Math.round(tall(item) * fit), w = Math.round(wide(item) * fit);
    reposing = false;
    replace(transform({ ...item, x: Math.round(item.x + (item.w - w) / 2), y: item.y + item.h - h, w, h, limbs: mark.limbs }, 'move', 0, 0, item));
  }
  // A mark drawn behind the others, or over them: a wall behind the people, a table in front of them.
  function layer(to) {
    const items = page().items.filter((_, index) => index !== selected);
    items.splice(to < 0 ? items.length : 0, 0, pick());
    commit({ ...page(), items }, to < 0 ? items.length - 1 : 0);
  }
  function writeAt(x, y) {
    ask('Add text', label => { if (label) add({ ...makeItem('text', x, y), label }); }, '');
  }
  frame.onchange = () => {
    const [width, height] = frames[frame.value], [oldWidth, oldHeight] = paper();
    const sx = width / oldWidth, sy = height / oldHeight, view = page().view;
    // A person keeps their proportions: the middle moves, and the size comes back when the shape does (never past
    // what can be saved).
    const grown = Math.sqrt(sx * sy), sized = o => Math.min(grown, Math.max(1, BIGGEST / Math.max(o.w, o.h)));
    const items = page().items.map(o => (o.kind === 'person'
      ? (even => ({ ...o, x: (o.x + o.w / 2) * sx - o.w * even / 2, y: (o.y + o.h / 2) * sy - o.h * even / 2, w: o.w * even, h: o.h * even }))(sized(o))
      : { ...o, x: o.x * sx, w: o.w * sx, y: o.y * sy, h: o.h * sy }));
    commit(viewed({ frame: frame.value, items }, view && [view[0], tidy(view[1] * sx), tidy(view[2] * sy)]));
  };
  $('#skUndo').onclick = () => history(undo, redo);
  $('#skRedo').onclick = () => history(redo, undo);
  $('#skDelete').onclick = remove;
  $('#skEdit').onclick = editLabel;
  $('#skPose').onclick = () => { reposing = !reposing; refresh(); };
  $('#skBack').onclick = () => layer(0);
  $('#skFront').onclick = () => layer(-1);
  $('#skClear').onclick = () => ask('Clear this sketch?', () => commit({ ...page(), items: [] }, -1));
  $('#skRemove').onclick = () => ask('Delete this sketch?', () => {
    pages.splice(current, 1);
    if (!pages.length) pages.push({ frame: 'square', items: [] });
    switchPage(Math.min(current, pages.length - 1));
  });
  function newPage(copy) {
    if (pages.length >= 100) return toast('Delete a sketch first to make room for another.', true);
    // Edits always replace a page, so copies can share the original until then.
    pages.push(copy ? page() : { frame: page().frame, items: [] });
    switchPage(pages.length - 1);
  }
  // People sent from the Pose tab: a sketch of the pose picture's shape with them in it, ready to draw around.
  // An empty sketch is used as it is; otherwise a new one is added.
  async function addPage(frameId, marks) {
    await open();
    if (!pages) throw new Error('Couldn’t open your sketches. Open Sketch and try again.');
    const items = marks.map(mark => ({ kind: 'person', ink: inks.Charcoal, weight: 9, fill: false, x: mark.x, y: mark.y, w: mark.w, h: mark.h, label: '', limbs: mark.limbs }));
    const made = { frame: frameId, items };
    if (page().items.length) {
      if (pages.length >= 100) throw new Error('Delete a sketch first to make room for another.');
      pages.push(made);
      current = pages.length - 1;
    } else pages[current] = made;
    switchPage(current);
  }
  $('#skNew').onclick = () => newPage(false);
  $('#skCopy').onclick = () => newPage(true);
  $('#skDownload').onclick = () => savePicture(`sketch-${current + 1}.png`, canvas.toDataURL());
  useButton.onclick = async () => {
    sending = useButton.disabled = true;
    try { await use(canvas.toDataURL(), canvas.width / canvas.height, Number($('#skSlot').value)); }
    catch (err) { toast(err.message, true); }
    finally { sending = false; refresh(); }
  };

  $('.sk-tools').onclick = e => {
    const button = e.target.closest('button');
    if (!button || gesture) return;
    const { tool: kind, ink, weight, fill, person } = button.dataset;
    const { x, y, w, h } = seen(), middle = [x + w / 2, y + h / 2]; // of what you see
    if (person) return reposing && pick()?.kind === 'person' ? repose(people[person].mark) : add(makePerson(people[person].mark, ...middle));
    if (shapes.includes(kind)) return add(makeItem(kind, ...middle));
    if (kind) {
      tool = kind;
      selected = -1;
      canvas.focus();
    } else {
      const changes = ink ? { ink } : weight ? { weight: Number(weight) } : { fill: fill === 'true' };
      style = { ...style, ...changes };
      if (pick()) return replace({ ...pick(), ...changes });
    }
    refresh();
  };

  // Positions are in paper pixels. Only a mark's own path moves or stretches,
  // including for a pen stroke, whose points are fractions of its original box.
  // scale: how much paper one pixel of the screen covers.
  const scale = () => seen().w / canvas.getBoundingClientRect().width;
  function position(e) {
    const rect = canvas.getBoundingClientRect();
    const v = seen(), fine = v.zoom > 1 ? 100 : 1; // whole pixels, and finer close up
    return [[(e.clientX - rect.left) / rect.width, v.x, v.w], [(e.clientY - rect.top) / rect.height, v.y, v.h]].map(([at, from, size]) => Math.round((from + at * size) * fine) / fine);
  }
  function handle(x, y) {
    if (!pick()) return null;
    const o = pick();
    const start = Math.hypot(x - o.x, y - o.y);
    const end = Math.hypot(x - o.x - o.w, y - o.y - o.h);
    if (Math.min(start, end) > 13 * scale()) return null;
    return start < end ? 'start' : 'end';
  }
  function hit(x, y) {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); // on the paper, whatever part of it is in view (the next draw sets its own)
    return page().items.findLastIndex(o => {
      const path = pathOf(o);
      ctx.lineWidth = o.weight + 12 * scale();
      if ((closed(o.kind) || o.kind === 'text' || o.kind === 'person') && ctx.isPointInPath(path, x, y)) return true;
      if (ctx.isPointInStroke(path, x, y)) return true;
      // A person is also picked by a limb that reaches out of their box (a close-up from Pose, moved).
      return o.kind === 'person' && o.limbs.some(([x1, y1, x2, y2, wide]) => {
        const limb = new Path2D();
        limb.moveTo(o.x + x1 * o.w, o.y + y1 * o.h);
        limb.lineTo(o.x + x2 * o.w + .01, o.y + y2 * o.h);
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(wide * o.h, 2) + 8 * scale();
        return ctx.isPointInStroke(limb, x, y);
      });
    });
  }
  function transform(o, action, dx, dy, was = o) {
    const { x, y, w, h } = o;
    if (action === 'move') {
      // Keep the centre on the paper (or in view, zoomed out) while allowing the edges to be cropped.
      // One already past the edge stays where it was until it is moved back.
      const v = seen(), [width, height] = paper(), middleX = was.x + was.w / 2, middleY = was.y + was.h / 2;
      return { ...o, x: clamp(x + dx, Math.min(0, v.x, middleX) - w / 2, Math.max(width, v.x + v.w, middleX) - w / 2),
        y: clamp(y + dy, Math.min(0, v.y, middleY) - h / 2, Math.max(height, v.y + v.h, middleY) - h / 2) };
    }
    const start = action === 'start';
    if (o.kind === 'person') { // a person keeps their proportions: the side pulled furthest sets the size
      const fx = (w + (start ? -dx : dx)) / w, fy = (h + (start ? -dy : dy)) / h;
      const by = clamp(Math.abs(fx - 1) > Math.abs(fy - 1) ? fx : fy, Math.min(1, 48 / h), Math.max(1, BIGGEST / Math.max(w, h)));
      return transform({ ...o, x: start ? x + w - w * by : x, y: start ? y + h - h * by : y, w: w * by, h: h * by }, 'move', 0, 0, o);
    }
    const min = segment(o.kind) ? -1536 : 16;
    const width = dx ? clamp(w + (start ? -dx : dx), min, 1536) : w;
    const height = dy ? clamp(h + (start ? -dy : dy), min, 1536) : h;
    if (segment(o.kind) && Math.hypot(width, height) < 16) return o;
    const resized = { ...o, x: start ? x + w - width : x, y: start ? y + h - height : y, w: width, h: height };
    return transform(resized, 'move', 0, 0, o);
  }
  function stroke(points) {
    let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
    for (const [px, py] of points) {
      x = Math.min(x, px); y = Math.min(y, py);
      right = Math.max(right, px); bottom = Math.max(bottom, py);
    }
    const w = Math.max(1, right - x), h = Math.max(1, bottom - y);
    const fraction = n => Math.round(n * 10000) / 10000;
    return { ...style, kind: 'pen', label: '', x, y, w, h, points: points.flatMap(([px, py]) => [fraction((px - x) / w), fraction((py - y) / h)]) };
  }

  // Pointer capture lets a shape start in the palette and end on the paper
  // with a mouse, stylus or finger. A plain button activation places it centrally.
  let dragged = false;
  root.addEventListener('click', e => {
    if (dragged && e.detail && e.target.closest('[data-tool], [data-person]')) e.stopPropagation();
    dragged = false;
  }, true);
  root.onpointerdown = e => {
    if (gesture || e.button !== 0 || !e.isPrimary) return;
    dragged = false;
    const button = e.target.closest('[data-tool], [data-person]');
    const mark = people[button?.dataset.person]?.mark;
    const kind = mark ? 'person' : button?.dataset.tool;
    if (e.target !== canvas && !shapes.includes(kind) && !mark) return;
    const [x, y] = position(e);
    let action = kind ? 'place' : e.shiftKey ? 'slide' : tool; // (Shift slides with any tool, as in Pose and 3D scene)
    if (action === 'select') {
      action = handle(x, y);
      if (!action) {
        selected = hit(x, y);
        refresh();
        if (selected < 0) return;
        action = 'move';
      }
    }
    (button || canvas).setPointerCapture(e.pointerId);
    gesture = { id: e.pointerId, action, kind, mark, x, y, points: [[x, y]], from: seen(), start: [e.clientX, e.clientY] };
    if (action === 'slide') canvas.style.cursor = 'grabbing';
  };
  function track(e, done) {
    if (gesture.action === 'slide') {
      const { from, start } = gesture, by = scale();
      return look(from.zoom, from.x - (e.clientX - start[0]) * by, from.y - (e.clientY - start[1]) * by, !done);
    }
    const [x, y] = position(e);
    const { action, kind, points } = gesture;
    const dx = x - gesture.x, dy = y - gesture.y;
    const v = seen(), inside = x >= v.x && y >= v.y && x < v.x + v.w && y < v.y + v.h;
    if (action === 'text') {
      if (done && inside) writeAt(x, y);
    } else if (action === 'place') {
      if (Math.hypot(dx, dy) > 8 * scale()) dragged = true;
      if (!inside) return draw();
      const item = gesture.mark ? makePerson(gesture.mark, x, y) : makeItem(kind, x, y);
      if (done) add(item);
      else draw({ ...page(), items: [...page().items, item] }, page().items.length);
    } else if (action === 'pen') {
      const [px, py] = points.at(-1);
      if (px !== x || py !== y) points.push([clamp(x, Math.min(0, v.x) - 256, Math.max(paper()[0], v.x + v.w) + 256), clamp(y, Math.min(0, v.y) - 256, Math.max(paper()[1], v.y + v.h) + 256)]);
      const item = stroke(points);
      if (done) commit({ ...page(), items: [...page().items, item] });
      else draw({ ...page(), items: [...page().items, item] });
    } else {
      const item = transform(pick(), action, dx, dy);
      if (!done) draw({ ...page(), items: page().items.with(selected, item) });
      else if (dx || dy) replace(item);
      else draw();
    }
  }
  root.onpointermove = e => {
    if (gesture?.id === e.pointerId) track(e, false);
    else if (pages && !gesture && e.target === canvas && tool === 'select') {
      const [x, y] = position(e);
      canvas.style.cursor = handle(x, y) ? (pick().w * pick().h < 0 ? 'nesw-resize' : 'nwse-resize')
        : hit(x, y) >= 0 ? 'move' : 'default';
    }
  };
  root.onpointerup = e => {
    if (gesture?.id !== e.pointerId) return;
    track(e, true);
    const { action } = gesture;
    gesture = null;
    if (action === 'slide') refresh(); // the hand opens again
  };
  root.onlostpointercapture = root.onpointercancel = e => {
    if (gesture?.id !== e.pointerId) return;
    const slid = gesture.action === 'slide';
    gesture = null;
    if (slid) look(...Object.values(seen()).slice(0, 3)); // stays where it got to
    else draw();
  };
  canvas.addEventListener('wheel', e => { // pinch, or Ctrl + wheel: the plain wheel still scrolls the page
    if ((!e.ctrlKey && !e.metaKey) || gesture || !pages) return;
    e.preventDefault();
    zoomTo(seen().zoom * Math.exp(-e.deltaY / 300), ...position(e)); // towards the pointer
  }, { passive: false });
  canvas.ondblclick = () => { if (tool === 'select') editLabel(); };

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
    if (key === 'escape') {
      tool = 'select';
      selected = -1;
      refresh();
    } else if ((key === '[' || key === ']') && page().items.length) {
      const count = page().items.length;
      tool = 'select';
      selected = key === ']' ? (selected + 1) % count : (Math.max(selected, 0) + count - 1) % count;
      refresh();
    } else if (key === 'enter') {
      if (tool === 'text') { const v = seen(); writeAt(v.x + v.w / 2, v.y + v.h / 2); }
      else editLabel();
    } else if (key === 'delete' || key === 'backspace') remove();
    else if (arrows[key] && pick()) {
      const [dx, dy] = arrows[key], step = 8 / Math.max(1, seen().zoom);
      replace(transform(pick(), e.shiftKey ? 'end' : 'move', dx * step, dy * step));
    } else if (arrows[key] && page().view) {
      const [dx, dy] = arrows[key], v = seen();
      look(v.zoom, v.x + dx * v.w * .05, v.y + dy * v.h * .05);
    } else if (['+', '=', '-', '_'].includes(key) && !e.ctrlKey && !e.metaKey) zoomTo(seen().zoom * (key === '-' || key === '_' ? 1 / 1.1 : 1.1));
    else if (key === '0' && !e.ctrlKey && !e.metaKey) look(...WHOLE);
    else return;
    e.preventDefault();
  };
  return { open, updateSlots, addPage };
}
