// Prompt Maker front end. Plain ES module, no dependencies, talks only to the local server.
import { workflowGuide } from './workflow-help.js';
import { usesPlaceAndPerson } from './picture-roles.js';
import { readRecipe } from './recipe.js';
import { createVideoEditor } from './video-editor.js';
import { normalizeSweep, sweepRows, sweepSetup } from './batches.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
// Smooth scrolling, unless the user asked their system for reduced motion.
const scrollMode = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

let recipeOffer = null; // a dropped picture's recipe: { recipe, dataUrl } (see "a dropped file's recipe")
const state = {
  models: [],
  settings: null,
  llms: [],
  llmOk: null,
  llmError: '',
  modelId: null,
  image: null, // { file } once stored on the server; { dataUrl } while it uploads
  sizeShape: null, // a typed size's own shape ("10:7"), offered in Shape while it's the size in use
  video: null, // the motion video (character-animation models): { file, sheet, seconds, frames, width, height, ratio }
  imageRole: 'reference', // the user's choice; "animate" falls back to reference on image models
  length: 'medium',
  looks: [], // your own looks (Your idea), from /api/looks
  look: '', // the camera-and-light look under the theme; '' lets the Brain pick
  variations: 1,
  sheet: '', // 🧾 the character sheet of the image's person (models that keep a person): their traits, one per line
  manual: false, // ✍️ step 2's text is the prompt, word for word: Generate asks no Brain and renders it as it is
  manualRenders: 1, // how many renders that prompt gets (size and variations, while manual is on)
  entry: null, // history entry behind the visible takes
  cards: [],
  timings: {},
  busy: false,
  controller: null,
  runId: null,
  stopping: false,
  history: [],
  historyFilter: '',
  historyFav: false,
  historyLimit: 48,
  editId: null,
  dirty: false,
  settingsDirty: false,
  chain: { steps: [], renders: 1, recipeId: null }, // the follow-up steps being built on the Chains page
  recipes: [], // saved chains
  ownSizes: {}, // the sizes you typed in size and variations, per model (from the data folder)
  dials: {}, // size and variations as you left it, per model (from the data folder)
  run: null, // the chain run shown above the results
  chainActive: false, // a chain is running steps right now
  batchPick: '', // what Generate runs (Fine-tune → Rendering Batch): '' no batch, a saved batch's id, or '*' every batch in order
  batchRun: null, // while batches run: { list, index, name, total, done, allDone, stopped }
  workflows: [],
  extras: [], // the other picture slots of your inputs (index 0 = the workflow's second slot): { file, dataUrl? } or null
  loraList: null, // every LoRA ComfyUI has, e.g. "krea2/film_grain.safetensors" (loaded when needed)
  loraPicker: { open: false, q: '' },
  line: { voice: '', text: '' }, // 🎙 what the person says, in which voice (your inputs, video models)
  wfStale: new Set(), // workflows edited in ComfyUI since Prompt Maker copied them
  wfMissing: new Map(), // workflow id → model files it needs that ComfyUI doesn't have
  wfNodes: new Map(), // workflow id → nodes it uses that ComfyUI doesn't have (with the pack that didn't load)
  trim: null, // { a, b }: the frames kept (a first, b after the last) while picking part of the motion video (✂️ Trim)
  downloads: [], // model downloads into ComfyUI (running in the server)
  lmsInstalled: null, // LM Studio's lms tool is on this computer (null: not asked yet)
  comfy: null,
  renderRuns: new Set(),
};

// ---------- utilities ----------

// The writing's temperature in a word (the number is beside the slider for those who know it).
const imaginationWord = v => (v < 0.35 ? 'locked-in' : v < 0.75 ? 'balanced' : v < 1.15 ? 'creative' : v < 1.5 ? 'bold' : 'experimental');

const saved = {
  get(k, fallback) { try { const v = localStorage.getItem(`pm.${k}`); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(`pm.${k}`, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

// Workspace switching is only needed when the form and work cannot sit side by side.
let createWorkspace = 'create';
function setCreateWorkspace(which, { focus = false } = {}) {
  createWorkspace = which === 'results' ? 'results' : 'create';
  $('#view-create').classList.toggle('show-results', createWorkspace === 'results');
  $('#showCreate').setAttribute('aria-pressed', String(createWorkspace === 'create'));
  $('#showResults').setAttribute('aria-pressed', String(createWorkspace === 'results'));
  if (createWorkspace === 'results' && state.booted) renderReel(); // (sized now that it shows, not at the next poll)
  if (focus) {
    const el = createWorkspace === 'results' ? $('#stage') : $('#theme');
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', behavior: scrollMode() });
  }
}
$('#showCreate').addEventListener('click', () => setCreateWorkspace('create', { focus: true }));
$('#showResults').addEventListener('click', () => setCreateWorkspace('results', { focus: true }));

// ---------- results tabs ----------
// The takes and 🎞 Your renders share the stage, one at a time, so neither ever pushes the other down the page.
// Writing a prompt (or opening a saved one) shows the takes; the first render of a run landing shows Your renders,
// unless you're typing in a take (then the tab gets a dot instead).
let stageTab = 'takes';
const inStage = () => $('#reel').parentElement?.id === 'rendersPane';
const typingInTakes = () => !$('#takesPane').hidden && Boolean(document.activeElement?.closest?.('#takesPane textarea, #takesPane input'));
function showStageTab(which, { focus = false } = {}) {
  const tab = ['renders', 'takes', 'pipeline'].includes(which) ? which : 'takes';
  const changed = tab !== stageTab;
  stageTab = tab;
  for (const [key, id] of [['renders', 'Renders'], ['takes', 'Takes'], ['pipeline', 'Pipeline']]) {
    $(`#${key}Pane`).hidden = key !== tab;
    $(`#tab${id}`).setAttribute('aria-selected', String(key === tab));
    $(`#tab${id}`).tabIndex = key === tab ? 0 : -1;
  }
  if (tab === 'renders') {
    $('#tabRenders').classList.remove('fresh');
    if (changed && state.booted) { renderReel(); pollRenders(); }
  }
  if (tab === 'takes' && changed) resizeTextareas(); // a take written or opened behind another tab was never measured
  if (focus) $(`#tab${tab[0].toUpperCase() + tab.slice(1)}`).focus();
}
for (const key of ['renders', 'takes', 'pipeline']) $(`#tab${key[0].toUpperCase() + key.slice(1)}`).addEventListener('click', () => showStageTab(key));
$('.stage-tabs').addEventListener('keydown', e => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const tabs = ['renders', 'takes', 'pipeline'];
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (tabs.indexOf(stageTab) + (e.key === 'ArrowRight' ? 1 : 2)) % 3;
  showStageTab(tabs[next], { focus: true });
});

const bookmarkIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg>';
const utilityIcon = name => `<svg class="utility-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${({
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  copy: 'M9 9h11v12H9zM15 9V3H3v12h6',
  delete: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  compare: 'M3 5h7v14H3zM14 5h7v14h-7z',
})[name]}"/></svg>`;

// The assistant panel is as wide as you dragged it (420px to start with), up to the whole window.
const AS_W = 420;
const AS_MIN_W = 320;
const AS_PAGE_MIN = 480; // with less room than this left for the page, the panel lies over it
const AS_FULL = 100000; // "fill the window", whatever the window's size
const assistantWidth = () => Math.min(innerWidth, Math.max(AS_MIN_W, Number(saved.get('assistantWidth', AS_W)) || AS_W));

// The room the page has is that of a narrow window: the assistant panel is open beside it. The page then
// lays itself out as on a narrow window, instead of the panel lying over its right side.
function syncNarrow() {
  const open = document.body.classList.contains('as-open');
  const room = innerWidth - (innerWidth > 1100 ? 206 : innerWidth > 760 ? 76 : 0) - (open ? assistantWidth() : 0);
  document.documentElement.style.setProperty('--as-w', `${assistantWidth()}px`);
  document.body.classList.toggle('as-over', open && room < AS_PAGE_MIN);
  document.body.classList.toggle('narrow', innerWidth > 900 && room <= 800);
}
addEventListener('resize', syncNarrow);

// Tells the server which pictures and videos this page still holds: the form's (the start-up tidy leaves them
// alone) and those of prompts waiting in line (deleting a Saved prompts card that shares one leaves them alone too).
let holdsTimer;
function syncHolds() {
  clearTimeout(holdsTimer);
  holdsTimer = setTimeout(() => {
    let client = saved.get('client', null);
    if (!client) saved.set('client', client = crypto.randomUUID());
    const bodies = [...line.orders, line.running].filter(Boolean).map(o => o.body);
    const form = [state.image?.file, ...state.extras.map(x => x?.file), state.video?.file, state.video?.sheet].filter(Boolean);
    const inLine = bodies.flatMap(b => [b.imageFile, ...(b.images || []), b.video?.file, b.video?.sheet]).filter(Boolean);
    api('/api/holds', { method: 'PUT', body: { client, form, line: [...new Set(inLine)] } }).catch(() => {});
  }, 300);
}

// Turns browser-level network failures into something a human can act on.
function friendly(err) {
  const msg = err?.message || String(err);
  if (/^(terminated|Failed to fetch|NetworkError|network error|Load failed)/i.test(msg)) {
    return 'Lost the connection to the Prompt Maker server. It may have stopped: open Prompt Maker again from your app menu (or click ▶ Start Prompt Maker in the banner at the top), and this page reconnects on its own.';
  }
  return msg;
}

async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw Object.assign(new Error(friendly(err)), { appDown: true }); // the Prompt Maker server itself didn't answer
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `${res.status} ${res.statusText}`), { status: res.status }, data.missing ? { missing: data.missing } : {});
  return data;
}

// POSTs and reads the server's newline-delimited JSON event stream.
// Without a body it's a GET (following something already running).
async function streamApi(path, body, onEvent, signal) {
  const res = await fetch(path, body === undefined ? { signal } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw Object.assign(new Error(data.error || `${res.status} ${res.statusText}`), data.missing ? { missing: data.missing } : {});
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer;
// action: optional { label, run } shown as a button in the toast (e.g. Undo), which then stays up longer.
function toast(msg, bad = false, action = null) {
  let t = $('#toast');
  if (!t) { // gone with a surface that was redrawn around it: a fresh one
    t = Object.assign(document.createElement('div'), { id: 'toast', className: 'toast', hidden: true });
    t.setAttribute('role', 'status');
    document.body.append(t);
  }
  // A modal makes the page inert: keep feedback and Undo inside the active options surface.
  const options = $('#createOptions');
  if (options?.open && t.parentElement !== options) options.insertBefore(t, $('.modal-foot', options));
  t.hidden = true;
  void t.offsetWidth; // restart the pop-in animation
  t.textContent = msg;
  if (action) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'toast-act', textContent: action.label });
    b.addEventListener('click', () => { clearTimeout(toastTimer); t.hidden = true; action.run(); });
    t.append(b);
  }
  t.classList.toggle('bad', bad);
  t.classList.toggle('has-act', Boolean(action));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 8000 : bad ? 5000 : 2400);
}

// Screen-reader announcements (the stage itself is not a live region; streaming tokens would flood it).
function announce(msg) {
  const el = $('#srStatus');
  el.textContent = '';
  requestAnimationFrame(() => { el.textContent = msg; });
}

const BASE_TITLE = 'Prompt Maker';
function setTitle(prefix) {
  const page = $('#studioPage')?.textContent;
  document.title = prefix ? `${prefix} · ${BASE_TITLE}` : page ? `${BASE_TITLE} · ${page}` : BASE_TITLE;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && !state.busy) setTitle(''); });

async function copyText(text, btn) {
  let ok = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    ok = document.execCommand('copy');
    ta.remove();
  }
  if (!ok) return toast('Copy failed. Select the text and press Ctrl+C.', true);
  if (btn) {
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    btn.textContent = '✓ Copied';
    btn.classList.add('copied');
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = btn.dataset.label; btn.classList.remove('copied'); }, 1400);
  } else toast('📋 Copied to clipboard');
  announce('Copied to clipboard');
}

const countWords = s => (s.trim().match(/\S+/g) || []).length;

function timeAgo(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString();
}

function dayGroup(iso) {
  const d = new Date(iso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = (today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000;
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return 'This week';
  if (diff < 31) return 'This month';
  return 'Earlier';
}

// min: never lower than this (a take's reserved height, see reserveWell), so a box never shrinks under what's below it.
function autosize(ta, min = 0) {
  if (!ta.offsetParent) return; // hidden: measured again when it becomes visible
  ta.style.height = 'auto';
  ta.style.height = `${Math.max(ta.scrollHeight + 2, min)}px`;
}

function fillSelect(sel, options, value) {
  sel.innerHTML = options.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join('');
  sel.value = options.includes(value) ? value : (options[0] ?? '');
}

function setActive(root, value) {
  $$('button[data-value]', root).forEach(b => {
    const on = b.dataset.value === String(value);
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on);
  });
}

// The click being handled is the 2nd (or 3rd…) of a double click.
let doubleClick = false;
document.addEventListener('click', e => { doubleClick = e.detail > 1; }, true);

// "Click again to confirm" instead of blocking dialogs. A double click only asks: its second click isn't the answer.
function confirmClick(btn, label, action) {
  if (btn.dataset.armed) {
    if (doubleClick) return;
    clearTimeout(btn._armT);
    delete btn.dataset.armed;
    btn.classList.remove('armed');
    btn.textContent = btn.dataset.armLabel;
    return action();
  }
  btn.dataset.armed = '1';
  btn.dataset.armLabel = btn.textContent;
  btn.textContent = label;
  btn.classList.add('armed');
  btn._armT = setTimeout(() => {
    delete btn.dataset.armed;
    btn.classList.remove('armed');
    btn.textContent = btn.dataset.armLabel;
  }, 3000);
}

function download(filename, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const takesText = texts => (texts.length === 1 ? texts[0] : texts.map((t, i) => `--- Take ${i + 1} ---\n${t}`).join('\n\n'));

// ---------- model identity ----------

const PALETTE = ['#ff4d8d', '#22d3ee', '#a47bff', '#c6ff4d', '#ffb347', '#3ee08f'];
function modelColor(m) {
  if (m?.color) return m.color;
  let h = 0;
  for (const c of m?.id || m?.name || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
const kindIcon = kind => (kind === 'video' ? '🎬' : '📷');
const modelById = id => state.models.find(m => m.id === id) || null;
const currentModel = () => modelById(state.modelId);

function lengthTarget(model, length) {
  const r = /(\d+)\s*[–—-]\s*(\d+)/.exec(model?.lengthGuide?.[length] || '');
  return r ? [Number(r[1]), Number(r[2])] : null;
}

// How wide a character of a font is on average (a canvas, measured once per font): for a take's expected height.
const charWidths = new Map();
const CHAR_SAMPLE = 'A candid 35mm film photograph of a woman at a window, soft light falling from the left, fine grain and muted colors. ';
function charWidth(cs) {
  const font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  if (!charWidths.has(font)) {
    let w = parseFloat(cs.fontSize) * 0.5;
    try {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = font;
      w = ctx.measureText(CHAR_SAMPLE).width / CHAR_SAMPLE.length || w;
    } catch { /* no canvas: the estimate */ }
    charWidths.set(font, w);
  }
  return charWidths.get(font);
}
const CHARS_PER_WORD = 6.4; // letters plus the space, in prose prompts

// Holds a take's prompt box at the height its text is expected to need before a word arrives (from the model's length
// target, or the user's own prompt), so nothing under the take moves while the Brain writes, when it's done, or while
// a refine replaces the text (floor: never lower than this, the box's current height during a refine). The box only
// grows past it when the text turns out longer; it never shrinks back (autosize keeps the reserve).
function reserveWell(card, { floor = 0 } = {}) {
  const well = $('.prompt-well', card.el);
  const view = $('.prompt-view', card.el);
  let px = 0;
  const width = well.clientWidth - 36; // the text's own width (18px of padding each side)
  if (width > 0) {
    const entry = state.entry || {};
    const target = !entry.manual && lengthTarget(card.model, entry.length || state.length);
    const words = entry.manual ? countWords(entry.theme || '') : target ? (target[0] + target[1]) / 2 : 0;
    if (words) {
      const cs = getComputedStyle(view);
      const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.7;
      const perLine = Math.max(8, Math.floor(width / charWidth(cs)));
      const lines = Math.ceil((words * CHARS_PER_WORD) / perLine * 1.08); // a ragged right edge wastes about 8%
      px = Math.round(lines * lineHeight + 32);
      const skeleton = $('.skeleton', card.el);
      if (!skeleton.hidden) skeleton.innerHTML = '<i></i>'.repeat(Math.min(12, Math.max(3, lines)));
    }
  }
  card.reserve = Math.max(px, floor, card.reserve || 0);
  well.style.setProperty('--reserve', card.reserve ? `${card.reserve}px` : '');
}

// "16:9", "2.35:1" or "1920×1080" → width / height.
function ratioOf(s) {
  const m = /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/.exec(String(s || '').trim());
  return m && Number(m[2]) ? Number(m[1]) / Number(m[2]) : null;
}
const ratioDist = (a, b) => Math.abs(Math.log(a / b));

// The model's aspect option closest to a shape (width / height).
function closestAspect(m, ratio) {
  let best = null;
  for (const a of m?.aspectRatios || []) {
    const ar = ratioOf(a);
    if (ar && ratio && (!best || ratioDist(ar, ratio) < ratioDist(ratioOf(best), ratio))) best = a;
  }
  return best;
}

// A W×H resolution in the aspect's shape (e.g. 9:16 → 1080×1920, not 1920×1080), nearest in size to current.
function resolutionFor(m, aspect, current) {
  const ar = ratioOf(aspect);
  if (!m || !ar) return null;
  const cur = ratioOf(current);
  if (cur && ratioDist(cur, ar) < 0.05 && m.resolutions.includes(current)) return current;
  const pixels = s => s.split(/[×x]/).reduce((a, b) => a * Number(b), 1);
  const matches = m.resolutions.filter(r => ratioOf(r) && ratioDist(ratioOf(r), ar) < 0.05);
  if (!matches.length) return null;
  const target = cur ? pixels(current) : pixels(matches[0]);
  return matches.sort((a, b) => Math.abs(pixels(a) - target) - Math.abs(pixels(b) - target))[0];
}

// A shape as a short ratio: 0.684 → "13:19"; "1.46:1" when no small one fits.
function ratioLabel(r) {
  for (let q = 1; q <= 32; q++) {
    const p = Math.round(r * q);
    if (p >= 1 && p <= 64 && ratioDist(p / q, r) < 0.005) return `${p}:${q}`;
  }
  return `${r.toFixed(2)}:1`;
}

// A video's first frame sets its shape, so a video model gets the image's own ratio when none of its presets fits.
function ownAspect(m, ratio) {
  if (m?.kind !== 'video' || !ratio || !m.aspectRatios.length) return null;
  return m.aspectRatios.some(a => ratioOf(a) && ratioDist(ratioOf(a), ratio) < 0.01) ? null : ratioLabel(ratio);
}

// The Size choices for a Shape, smallest first, all in that shape: the model's own sizes that fit it, its other sizes
// redrawn in it (same pixel counts), and a ladder from about half a megapixel to four (multiples of 32). Sizes within
// ~15% of each other count once, the model's own first. Models with "768p"/"2K" sizes keep theirs; the size follows the shape.
const SIZE_LADDER = [0.5, 1, 1.5, 2, 3, 4].map(mp => mp * 1024 * 1024);
function sizeChoices(m, aspect) {
  const ar = ratioOf(aspect);
  const exact = (m?.resolutions || []).map(r => /^(\d+)\s*[×x]\s*(\d+)$/.exec(r)).filter(Boolean).map(x => [Number(x[1]), Number(x[2])]);
  if (!ar || !exact.length) return m?.resolutions || [];
  const snap = v => Math.max(32, Math.round(v / 32) * 32);
  const near = m.aspectRatios?.includes(aspect) ? 0.05 : 0.005; // an image's own shape keeps its exact sizes
  const fits = exact.filter(([w, h]) => ratioDist(w / h, ar) < near).sort((a, b) => ratioDist(a[0] / a[1], ar) - ratioDist(b[0] / b[1], ar));
  const drawn = [...exact.map(([w, h]) => w * h), ...SIZE_LADDER].map(px => [snap(Math.sqrt(px * ar)), snap(Math.sqrt(px / ar))]);
  const picked = [];
  for (const [w, h] of [...fits, ...drawn]) {
    if (w > 8192 || h > 8192 || picked.some(([pw, ph]) => ratioDist(pw * ph, w * h) < 0.15)) continue;
    picked.push([w, h]);
  }
  return picked.sort((a, b) => a[0] * a[1] - b[0] * b[1]).map(([w, h]) => `${w}×${h}`);
}

// A size in plain words: "Full HD · 1920×1080", "Large · 1248×1248" (Small, Medium, Large, Extra large, Huge, Giant; "Recommended" is the only word that means "use this one"). "768p" and the like stay as they are.
const VIDEO_SIZES = { '1280×720': 'HD', '1920×1080': 'Full HD', '2560×1440': '2K', '3840×2160': '4K' };
function sizeName(size, model) {
  const [w, h] = (/^(\d+)×(\d+)$/.exec(size) || []).slice(1).map(Number);
  if (!w) return size;
  const named = VIDEO_SIZES[`${w}×${h}`] || VIDEO_SIZES[`${h}×${w}`];
  const mp = (w * h) / (1024 * 1024);
  const word = named || (mp < 0.75 ? 'Small' : mp < 1.25 ? 'Medium' : mp < 1.75 ? 'Large' : mp < 2.5 ? 'Extra large' : mp < 3.5 ? 'Huge' : 'Giant');
  return `${word} · ${size}`;
}

// ---------- the sizes a model's makers recommend ----------
// Maker guidance comes from the model's playbook. Use its usual pixel count to pick one starting size for the shape.
const sizePixels = s => { const x = /^(\d+)\s*[×x]\s*(\d+)$/.exec(String(s || '')); return x ? x[1] * x[2] : null; };
function sizeRange(m) {
  if (Array.isArray(m?.megapixels) && m.megapixels.length === 2) return m.megapixels.map(mp => mp * 1024 * 1024);
  const own = (m?.resolutions || []).map(sizePixels).filter(Boolean);
  return own.length ? [Math.min(...own), Math.max(...own)] : null;
}
// 'ok', 'small', 'big', 'shrunk' (a smaller size that the model's own workflow draws at a recommended size and shrinks),
// or null when there is nothing to go by.
function sizeVerdict(m, size) {
  if (!m?.maker || !size) return null;
  if ((m.resolutions || []).includes(size)) return 'ok';
  const px = sizePixels(size), range = sizeRange(m);
  if (!px || !range) return null;
  if (Math.log(px / range[1]) > 0.15) return 'big';
  if (!range[0] || Math.log(px / range[0]) >= -0.15) return 'ok';
  const flow = state.workflows?.find(f => f.id === activeWorkflowId(m.id));
  return m.anySize && (!flow || flow.source?.startsWith('starter:')) ? 'shrunk' : 'small';
}
function recommendedSize(m, choices) {
  if (!m?.maker) return null;
  const eligible = choices.filter(v => sizeVerdict(m, v) === 'ok');
  const presets = eligible.filter(v => m.resolutions.includes(v));
  const candidates = presets.length ? presets : eligible;
  if (candidates.includes(m.defaults.resolution)) return m.defaults.resolution;
  const target = sizePixels(m.defaults.resolution);
  if (!target) return candidates[0] || null;
  const distance = v => Math.abs(Math.log(sizePixels(v) / target));
  return candidates.sort((a, b) => distance(a) - distance(b))[0] || null;
}

function sizeOptionsHtml(m, choices, own, current, best) {
  const opt = (v, label) => `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${esc(label)}</option>`;
  const named = list => list.map(v => opt(v, sizeName(v, m))).join('');
  const group = (label, options) => options ? `<optgroup label="${esc(label)}">${options}</optgroup>` : '';
  const yours = own.map(v => opt(v, `Your size: ${v}`)).join('');
  if (!best) return named(choices) + yours;
  const others = choices.filter(v => v !== best);
  const outside = others.filter(v => ['small', 'big'].includes(sizeVerdict(m, v)));
  // The recommendation gets a heading of its own, as heavy as the ones below it, and a star that shows in the closed menu too.
  return group(`${m.maker} recommends`, opt(best, `★ Recommended · ${best}`))
    + group(outside.length ? 'Also in range' : 'Other sizes', named(others.filter(v => !outside.includes(v))))
    + group(`Outside ${m.maker}’s range`, named(outside))
    + group('Your sizes', yours);
}

function renderSizeAdvice() {
  const m = currentModel();
  const sel = $('#resolution'), field = $('#resolutionField'), el = $('#sizeAdvice');
  const verdict = field.hidden ? null : sizeVerdict(m, sel.value);
  const best = sel.dataset.recommended;
  const off = verdict === 'small' || verdict === 'big';
  field.classList.toggle('off-rec', off);
  el.classList.toggle('off', off);
  const warning = off ? `<b>${verdict === 'big' ? 'Bigger' : 'Smaller'} than ${esc(m.maker)} recommends.</b> ${verdict === 'big' ? 'It can repeat or stretch things.' : 'It can lose fine detail.'}` : '';
  const resized = verdict === 'shrunk' ? `Drawn at the size ${esc(m.maker)} recommends, then shrunk to this size.` : '';
  const use = !field.hidden && best && best !== sel.value ? `<button type="button" class="btn small" data-size="${esc(best)}">★ Use recommended · ${esc(best)}</button>` : '';
  el.innerHTML = [warning || resized, use].filter(Boolean).join(' ');
  el.hidden = !el.innerHTML;
}
// "about 1 to 2 megapixels" (a megapixel is a million dots: 1024×1024 is about one).
function sizeRangeWords(m) {
  const range = sizeRange(m);
  if (!range) return '';
  const [lo, hi] = range.map(px => { const mp = px / (1024 * 1024); return mp >= 3 ? Math.round(mp) : Math.round(mp * 2) / 2; });
  return `sizes of ${!lo ? `up to about ${hi}` : lo === hi ? `about ${lo}` : `about ${lo} to ${hi}`} megapixel${hi === 1 ? '' : 's'} (1024×1024 is one)`;
}

// Fills Aspect with the model's presets, plus the attached image's own ratio when it needs one.
// The shape the clip takes: the attached image's. On a character-animation model that's the character's, as in
// Wan-AI's own code (the motion video is cropped to it, at the center); the motion video's until there's a character.
const shapeRatio = (m = currentModel()) => state.image?.ratio || (m?.motionVideo && state.video?.ratio) || null;
const shapeIcon = (m = currentModel()) => (!state.image?.ratio && m?.motionVideo && state.video?.ratio ? '🕺' : '🖼️');

function fillAspect(m, value) {
  const own = ownAspect(m, shapeRatio(m));
  const typed = state.sizeShape && state.sizeShape !== own && !m.aspectRatios.includes(state.sizeShape) ? state.sizeShape : null;
  fillSelect($('#aspect'), [...m.aspectRatios, ...(own ? [own] : []), ...(typed ? [typed] : [])], value);
  if (own) $(`#aspect option[value="${own}"]`).textContent = `${own} ${shapeIcon(m)}`; // the image icon, like the "from image" note
  if (typed) $(`#aspect option[value="${typed}"]`).textContent = `${typed} ✎`; // the shape of a size you typed
  for (const option of $('#aspect').options) {
    const ratio = ratioOf(option.value);
    const label = ratio === 1 ? 'Square' : ratio > 2 ? 'Wide' : ratio > 1 ? 'Landscape' : 'Portrait';
    option.textContent = `${label} · ${option.textContent}`;
  }
}

// A typed size's own shape: the model's preset when one is the same ratio (1280×720 → 16:9), else its exact ratio
// (1000×700 → 10:7), offered in Shape as "10:7 ✎" so the Shape always says the shape the render comes out in.
function sizeShapeOf(m, size) {
  const [w, h] = (/^(\d+)\s*[×x]\s*(\d+)$/.exec(String(size || '')) || []).slice(1).map(Number);
  if (!m || !w || !h) return null;
  return m.aspectRatios.find(a => ratioOf(a) && ratioDist(ratioOf(a), w / h) < 0.01) || ratioLabel(w / h);
}
// Turns Shape to a typed size's shape (left as it is when it already is that shape) and keeps the size picked.
function useSizeShape(size) {
  const m = currentModel();
  const shape = sizeShapeOf(m, size);
  const [w, h] = (size.match(/\d+/g) || []).map(Number);
  if (shape && m.aspectRatios.length && ratioDist(ratioOf($('#aspect').value) || 1, w / h) >= 0.01) {
    state.sizeShape = m.aspectRatios.includes(shape) ? null : shape;
    fillAspect(m, shape);
    $('#aspectNote').hidden = true;
  }
  if (m) fillResolution(sizeChoices(m, $('#aspect').value), size);
}

// Sets Aspect to the attached image's shape: its own ratio on a video model, else the model's closest option.
function matchImageAspect() {
  const m = currentModel();
  const r = shapeRatio(m);
  if (!m || !r) return null;
  const own = ownAspect(m, r);
  if (own) fillAspect(m, own);
  const best = own || closestAspect(m, r);
  if (!best) return null;
  $('#aspect').value = best;
  syncResolution();
  $('#aspectNote').hidden = false;
  const fromVideo = shapeIcon(m) === '🕺';
  $('#aspectNote').textContent = fromVideo ? '🕺 from video' : m.motionVideo ? '🧍 from character' : '🖼️ from image';
  $('#aspectNote').title = fromVideo ? 'Picked to match your motion video\'s shape' : m.motionVideo ? 'Picked to match your character image\'s shape: Wan Animate 2 makes the clip in that shape' : 'Picked to match your image\'s shape';
  savePrefs();
  return best;
}

// Resolution choices plus the sizes the user typed for this model ("Your size: 1000×700", kept across sessions),
// then "✎ Type your own size…".
const CUSTOM_RES = '__custom';
const isSize = v => /^\d+\s*[×x]\s*\d+$/.test(String(v || ''));
// The sizes you typed (✎ Type your own size…), per model: kept in the data folder with your looks, so they stay in the
// Size menu across restarts, reboots and browsers.
const ownSizes = (m = currentModel()) => (m ? state.ownSizes?.[m.id] || [] : []);
const isOwnSize = (v, choices) => !choices.includes(v) && ownSizes().includes(v);
let sizesSave = Promise.resolve();
function saveOwnSizes() {
  const map = state.ownSizes;
  const done = sizesSave.then(() => api('/api/sizes', { method: 'PUT', body: map }));
  sizesSave = done.catch(err => toast(`Couldn't keep your size: ${friendly(err)}`, true));
  return done;
}
function keepOwnSize(size, keep = true) {
  const m = currentModel();
  if (!m) return;
  const rest = ownSizes(m).filter(s => s !== size);
  state.ownSizes = { ...state.ownSizes, [m.id]: keep ? [...rest, size].slice(-12) : rest };
  if (!state.ownSizes[m.id].length) delete state.ownSizes[m.id];
  saveOwnSizes();
}
// Sizes typed before 1.51 were kept in this browser only: they move to the data folder once, then leave the browser.
// (The browser's copies go only once the data folder has them.)
function adoptBrowserSizes() {
  let keys = [];
  try { keys = Object.keys(localStorage).filter(k => k.startsWith('pm.sizes.')); } catch { return; }
  if (!keys.length) return;
  for (const key of keys) {
    const id = key.slice('pm.sizes.'.length);
    const mine = saved.get(`sizes.${id}`, []);
    if (!Array.isArray(mine) || !mine.length) continue;
    const have = state.ownSizes[id] || [];
    state.ownSizes = { ...state.ownSizes, [id]: [...new Set([...mine.filter(s => !have.includes(s)), ...have])].slice(-12) };
  }
  saveOwnSizes().then(() => { try { keys.forEach(k => localStorage.removeItem(k)); } catch { /* storage unavailable */ } }, () => {});
}
// A size that isn't on the list (one from another shape, or none yet) becomes the one nearest it in pixels, else
// nearest the model's default: never just the smallest.
function fillResolution(choices, value) {
  const sel = $('#resolution');
  const own = ownSizes().filter(s => !choices.includes(s));
  const m = currentModel();
  if (m && !choices.includes(value) && !own.includes(value)) {
    value = resolutionFor({ ...m, resolutions: choices }, $('#aspect').value, isSize(value) ? value : m.defaults.resolution) ?? value;
  }
  const all = [...choices, ...own];
  const best = recommendedSize(m, choices);
  const picked = all.includes(value) ? value : best || all[0] || '';
  sel.dataset.recommended = best || '';
  const range = best && sizeRangeWords(m);
  sel.title = range ? `${m.maker} recommends ${range}.` : '';
  sel.innerHTML = `${sizeOptionsHtml(m, choices, own, picked, best)}<option value="${CUSTOM_RES}">✎ Type your own size…</option>`;
  sel.value = picked;
  sel.dataset.last = sel.value;
  showCustomRes(own.includes(sel.value));
  renderSizeAdvice();
}
// The width × height boxes: open on ✎ and on one of your sizes (to change or forget it).
function showCustomRes(on) {
  $('#resCustom').hidden = !on;
  if (!on) return;
  const [w, h] = ($('#resolution').value.match(/\d+/g) || []).map(Number);
  $('#resW').value = w || ''; $('#resH').value = h || '';
  $('#resForget').hidden = !ownSizes().includes($('#resolution').value);
}
function applyCustomRes() {
  const w = Math.round(Number($('#resW').value)), h = Math.round(Number($('#resH').value));
  if (!(w >= 64 && h >= 64 && w <= 8192 && h <= 8192)) return toast('Width and height: 64 to 8192 each', true);
  keepOwnSize(`${w}×${h}`);
  useSizeShape(`${w}×${h}`); // the size's shape: 1280×720 turns a 2:3 Shape to 16:9, 1000×700 to 10:7
  savePrefs();
}

// Keeps the resolution in step with the aspect ratio (and its choices, for an image's own ratio).
function syncResolution() {
  const m = currentModel();
  if (!m) return;
  const sel = $('#resolution');
  const aspect = $('#aspect').value;
  const choices = sizeChoices(m, aspect);
  const cur = sel.value; // its size picks the nearest new one
  const fits = s => ratioDist(ratioOf(aspect) || 1, s.split('×').reduce((w, h) => w / h)) < 0.01;
  if (isOwnSize(cur, choices) && fits(cur)) { fillResolution(choices, cur); return; } // a typed size stays as typed in its own shape
  const follow = cur && cur === sel.dataset.recommended ? recommendedSize(m, choices) : null;
  const nearest = resolutionFor({ ...m, resolutions: choices }, aspect, cur);
  // A saved custom size in another shape may need to fall back to a named size like 768p.
  const fallback = isOwnSize(cur, choices) ? m.defaults.resolution : cur;
  fillResolution(choices, follow || nearest || fallback);
}

// The image roles a model offers: its own list (e.g. only "character" for Wan Animate 2), else reference and recreate,
// plus animate on video models. A picture model that keeps a person can also recreate the picture (same person, same
// shot). The role actually used is the one picked if offered, else the first.
const rolesFor = m => (m?.imageRoles?.length ? withRecreate(m, m.imageRoles) : ['reference', 'recreate', ...(m?.kind === 'video' ? ['animate'] : [])]);
const withRecreate = (m, roles) => (m.characterSheet && m.kind === 'image' && !roles.includes('recreate') ? [...roles, 'recreate'] : roles);
const effectiveRole = () => {
  const offered = rolesFor(currentModel());
  return offered.includes(state.imageRole) ? state.imageRole : offered[0];
};

// ---------- navigation ----------

const VIEWS = ['create', 'history', 'gallery', 'video-editor', 'models', 'brains', 'voices', 'chains', 'batches', 'jobs', 'settings'];
const VIEW_LABELS = { create: 'Create', history: 'Saved prompts', gallery: 'Library', 'video-editor': 'Video editor', models: 'Models & workflows', brains: 'Brains', voices: 'Voices', chains: 'Chains', batches: 'Batches', jobs: 'Jobs', settings: 'Settings' };
const isView = name => $(`#view-${name}`).classList.contains('active');

// Textareas measured while hidden (or at another width) need re-measuring.
function resizeTextareas() {
  $$('.view.active .prompt-text:not([hidden]), .view.active .example textarea').forEach(ta => autosize(ta, state.cards.find(c => c.el.contains(ta))?.reserve || 0));
}
window.addEventListener('resize', resizeTextareas);

// While a job step runs, its tools don't pull you back to Create from another page. Your own click on the Create
// tab (or the browser's back button) always goes through: the job keeps running on it.
let quietNav = false;

function showView(name, { push = true, byUser = false } = {}) {
  const [view, sub] = String(name).split('/');
  name = view === 'library' ? 'gallery' : view === 'models' && sub === 'brains' ? 'brains' : VIEWS.includes(view) ? view : 'create';
  if (quietNav && !byUser && name === 'create' && !isView('create')) return;
  if (name !== 'create' && $('#createOptions').open) $('#createOptions').close();
  if (name === 'models' || name === 'brains') showModelsPane(name === 'brains' ? 'brains' : 'models', { push: false });
  $$('.tabs button').forEach(b => {
    const on = b.dataset.view === name;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  reelFullScreen(false);
  placeReel(name);
  const hash = `#${name}`;
  $('#studioPage').textContent = VIEW_LABELS[name];
  $('#studioGroup').textContent = ['create', 'gallery', 'video-editor', 'history'].includes(name) ? 'Workspace' : ['chains', 'batches', 'jobs'].includes(name) ? 'Automation' : 'Your studio';
  document.title = `Prompt Maker · ${VIEW_LABELS[name]}`;
  setNavigation(false);
  if (push && location.hash !== hash) history.pushState(null, '', hash);
  if (name !== 'video-editor') videoEditor.pause();
  if (name === 'video-editor') videoEditor.load();
  if (name === 'history') loadHistory();
  if (name === 'models') renderModelCatalog();
  if (name === 'gallery') loadGallery();
  if (name === 'voices') loadVoices();
  if (name === 'brains') renderBrains();
  if (name === 'chains') renderChainEditor();
  if (name === 'batches') renderBatch();
  if (name === 'jobs') {
    if (jobs.list[0] && !jobs.open.size) jobs.open.add(jobs.list[0].id);
    for (const job of jobs.list) if (job.status === 'done' && !job.seen) { job.seen = true; saveJob(job); }
    renderJobsList();
    drawJobs();
  }
  if (name === 'settings' && !state.settingsDirty) renderSettings();
  if (name === 'settings') { showSettingsSection(); showOutputDir(); }
  if (name === 'settings') { loadServices(); loadAutostart(); $('#deleteWarnOff').hidden = !saved.get('deleteWarned', false); }
  if (name === 'settings') loadProviders();
  if (name === 'models' && !state.dirty && (!state.editId || !modelById(state.editId))) {
    if (state.models.length) editModel(state.modelId || state.models[0].id, { customize: false }); else newModel();
  } else if (name === 'models') renderWorkflowList(); // workflows may have changed elsewhere (e.g. in ComfyUI)
  requestAnimationFrame(resizeTextareas);
}
window.addEventListener('popstate', () => showView(location.hash.slice(1), { push: false, byUser: true }));
function setNavigation(open) {
  open = open && innerWidth <= 760;
  const wasOpen = document.body.classList.contains('nav-open');
  document.body.classList.toggle('nav-open', open);
  $('#studioSidebar').inert = innerWidth <= 760 && !open;
  $('#navToggle').setAttribute('aria-expanded', String(open));
  $('#navToggle').setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  $('#navBackdrop').hidden = !open;
  if (open && !wasOpen) $('.tabs button.active')?.focus();
  if (!open && wasOpen && innerWidth <= 760 && $('#studioSidebar').contains(document.activeElement)) $('#navToggle').focus();
}
addEventListener('resize', () => setNavigation(document.body.classList.contains('nav-open')));
$('#navToggle').addEventListener('click', () => setNavigation(!document.body.classList.contains('nav-open')));
$('#navBackdrop').addEventListener('click', () => setNavigation(false));
$('#navClose').addEventListener('click', () => setNavigation(false));
addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('nav-open')) { setNavigation(false); $('#navToggle').focus(); } });
addEventListener('keydown', e => {
  if (e.key !== 'Tab' || !document.body.classList.contains('nav-open')) return;
  const controls = $$('#studioSidebar a, #studioSidebar button').filter(el => !el.disabled && el.getClientRects().length);
  const index = controls.indexOf(document.activeElement);
  e.preventDefault();
  controls[(index + (e.shiftKey ? controls.length - 1 : 1)) % controls.length].focus();
});
document.addEventListener('click', e => {
  const link = e.target.closest('[data-studio-go], .brand');
  if (!link) return;
  e.preventDefault();
  showView(link.dataset.studioGo || 'create', { byUser: true });
});
$('#studioStatus').addEventListener('click', () => { showView('settings', { byUser: true }); showSettingsSection('services'); });
function renderStudioStatus() {
  const ready = state.llmOk && state.comfy?.ok;
  const title = state.appDown ? 'Studio disconnected' : state.llmOk === false ? 'Brain offline' : state.comfy?.ok === false ? 'Rendering offline' : ready ? 'All systems ready' : 'Checking your studio';
  $('#studioStatusTitle').textContent = title;
  $('#studioStatus').setAttribute('aria-label', `${title}. Open services`);
  $('#studioStatus .dot').className = `dot ${ready ? 'ok' : 'warn'}`;
  $('#studioStatusDetail').textContent = selectedLlm()?.cloud ? 'Cloud Brain selected' : 'Running on this computer';
}


// 🎬 Join videos: whole renders, in order, as one new video that lands in 🎞 Your renders like any render.
async function joinVideos(items, title) {
  const r = await api('/api/renders/join', { method: 'POST', body: { ids: items.map(it => it.render.id), title: title || '' } });
  state.history = await api('/api/history').catch(() => state.history);
  noteSession(r.entry);
  if (isView('gallery')) loadGallery(); else renderReel();
  return r;
}
const videoEditor = createVideoEditor({
  api, esc,
  items: history => history.flatMap(entry => entry.variations.flatMap((v, index) => (v.renders || []).flatMap(render => render.files.map(file => ({ entry, index, render, file }))))),
  save: async (clips, title) => {
    const r = await api('/api/renders/join', { method: 'POST', body: { clips, title } });
    state.history = await api('/api/history').catch(() => state.history);
    noteSession(r.entry); renderReel();
    toast(`🎬 Joined ${clips.length} clip${clips.length === 1 ? '' : 's'} into “${r.entry.theme}”`);
    return r;
  },
  watch: r => openLightbox([{ entry: r.entry, index: 0, render: r.render, file: r.render.files[0] }], 0),
  library: () => showView('gallery', { byUser: true }),
});
function updateReelJoin(items = reelItems) {
  const picked = items.filter(it => reelPicked.has(reelKey(it)));
  const count = (picked.length ? picked : items).filter(it => it.file.kind === 'video').length;
  $('#reelJoin').hidden = !reelOpen() || !count || reelFilter.hidden;
  $('#reelJoin').textContent = `Edit / join ${count}${picked.length ? ' selected' : ''} video${count === 1 ? '' : 's'}`;
}
$('#reelJoin').addEventListener('click', () => {
  const selected = reelItems.filter(it => reelPicked.has(reelKey(it)));
  const items = (selected.length ? selected : reelItems).filter(it => it.file.kind === 'video');
  if (!items.length) return toast('Select a video to edit.', true);
  showView('video-editor', { byUser: true });
  videoEditor.open(items);
});

// ---------- 🎙 Voices: describe a voice once, keep it by name, hear any line in it ----------
// Speech is made on this computer (Qwen3-TTS) by a worker the server runs with ComfyUI's Python plus a few packages of
// its own in the data folder: ComfyUI is never changed. One-time setup fetches the models (about 9 GB), then offline.

const voices = { status: null, list: [], heard: null, busy: false, poll: null };
const voiceById = id => voices.list.find(v => v.id === id);
const voicesReady = () => Boolean(voices.status?.installed);
let voicePlaybackRequest = 0;
function stopVoicePlayback() {
  voicePlaybackRequest++;
  for (const el of $$('#view-voices audio')) el.pause();
  return voicePlaybackRequest;
}
$('#view-voices').addEventListener('play', e => {
  if (!e.target.matches('audio')) return;
  voicePlaybackRequest++;
  for (const el of $$('#view-voices audio')) if (el !== e.target) el.pause();
}, true);
function playVoice(v, playing) {
  stopVoicePlayback();
  v.playing = playing;
  renderVoices();
  $(`#voiceList li[data-id="${CSS.escape(v.id)}"] audio`)?.play().catch(() => {});
}

async function loadVoices() {
  try {
    const r = await api('/api/voice');
    voices.status = r;
    voices.list = r.voices || [];
    voices.status.installing = r.installing;
  } catch (err) {
    voices.status = { installed: false, error: friendly(err) };
  }
  renderVoices();
  if (voices.status.installing) pollVoiceInstall();
}

const gb = b => `${(b / 1e9).toFixed(1)} GB`;
function renderVoices() {
  const s = voices.status || {};
  const ready = Boolean(s.installed);
  $('#voiceSetup').hidden = ready;
  $('#voiceNew').hidden = !ready;
  $('#voiceListCard').hidden = !ready;
  if (s.gigabytes) $('#voiceGb').textContent = s.gigabytes;
  $('#voicePython').textContent = s.python ? `Runs with ${s.python.includes('/') || s.python.includes('\\') ? 'ComfyUI\'s Python' : s.python} on this computer. A graphics card makes it quick (a few seconds a line); without one it still works, slower.` : '';
  const job = s.installing;
  $('#voiceInstall').hidden = Boolean(job);
  $('#voiceProgress').hidden = !job;
  if (job) {
    const pct = job.phase === 'models' && job.total ? Math.round((job.received / job.total) * 100) : 0;
    $('#voiceProgress .mm-bar').style.width = `${pct}%`;
    $('#voiceProgress .mm-pct').textContent = job.phase === 'packages' ? 'Setting up the speech packages…' : `Fetching the voice models: ${gb(job.received)} of ${gb(job.total)}`;
  }
  $('#voiceInstallErr').hidden = !s.error;
  $('#voiceInstallErr').textContent = s.error || '';
  if (!$('#vLang').options.length) $('#vLang').innerHTML = (s.languages || ['Auto']).map(l => `<option value="${esc(l)}">${esc(l)}</option>`).join('');
  $('#voiceCount').textContent = voices.list.length || '';
  $('#voiceStorage').textContent = `Saved voices stay on this computer. Names and descriptions: ${s.storage?.voices || `${state.settings?.dataDir}/voice/voices.json`}. Samples: ${s.storage?.samples || `${state.settings?.dataDir}/voice/clips`}.`;
  $('#voiceEmpty').hidden = voices.list.length > 0;
  const focus = document.activeElement?.closest?.('#voiceList li')?.dataset.id;
  const players = new Map($$('#voiceList li').map(li => [li.dataset.id, $('audio', li)]));
  $('#voiceList').innerHTML = voices.list.map(v => `
    <li data-id="${esc(v.id)}">
      <span class="vl-name">${v.renaming ? `<input value="${esc(v.name)}" maxlength="60" aria-label="New name"><button type="button" class="btn small primary" data-act="rename-ok">Save</button><button type="button" class="btn small" data-act="rename-no">Cancel</button>` : `🎙 ${esc(v.name)}`}</span>
      <span class="vl-acts">
        <button type="button" class="btn small" data-act="sample" title="Hear its sample">▶ Sample</button>
        <button type="button" class="btn small primary" data-act="say" title="Say the line in the box above">🗣 Say it</button>
        <button type="button" class="btn small" data-act="rename" title="Rename">✏</button>
        <button type="button" class="btn small ${v.sure ? 'danger' : ''}" data-act="delete" title="Delete this voice">${v.sure ? 'Sure? 🗑' : '🗑'}</button>
      </span>
      <span class="vl-desc">${esc(v.description || '')}</span>
      <div class="vl-audio">${v.playing ? `<audio controls src="${esc(v.playing.url)}"></audio><p class="vl-said">${esc(v.playing.label)}</p>` : ''}</div>
    </li>`).join('');
  for (const li of $$('#voiceList li')) {
    const old = players.get(li.dataset.id), next = $('audio', li);
    if (old && next && old.getAttribute('src') === next.getAttribute('src')) next.replaceWith(old);
  }
  if (focus) $(`#voiceList li[data-id="${CSS.escape(focus)}"] button`)?.focus({ preventScroll: true });
}

async function voiceInstall() {
  $('#voiceInstallErr').hidden = true;
  try {
    voices.status.installing = await api('/api/voice/install', { method: 'POST' });
    voices.status.error = '';
  } catch (err) {
    voices.status.error = friendly(err);
  }
  renderVoices();
  pollVoiceInstall();
}
function pollVoiceInstall() {
  clearTimeout(voices.poll);
  voices.poll = setTimeout(async () => {
    const job = await api('/api/voice/install').catch(() => null);
    if (!job || job.state === 'none') return;
    if (job.state === 'running') { voices.status.installing = job; renderVoices(); return pollVoiceInstall(); }
    voices.status.installing = null;
    if (job.state === 'error') { voices.status.error = job.error; renderVoices(); toast(`Voices didn't install: ${job.error}`, true); return; }
    await loadVoices();
    toast('🎙 Voices are ready');
    announce('Voices are installed.');
  }, 1000);
}

async function hearVoice() {
  if (voices.busy) return;
  const description = $('#vDesc').value.trim();
  const text = $('#vText').value.trim();
  if (!description) { $('#vDesc').focus(); return toast('Describe the voice first', true); }
  if (!text) { $('#vText').focus(); return toast('Give it a sentence to say', true); }
  voices.busy = true;
  const playback = stopVoicePlayback();
  $('#vHear').disabled = true;
  $('#vHearProgress').hidden = false;
  $('#vHear').setAttribute('aria-busy', 'true');
  $('#vStatus').textContent = 'Making the voice… (the first time loads the model: about a minute)';
  try {
    const r = await api('/api/voice/design', { method: 'POST', body: { description, text, language: $('#vLang').value } });
    voices.heard = { ...r, description, text, language: $('#vLang').value };
    $('#vPlay').src = `/voice/${encodeURIComponent(r.file)}`;
    $('#vHeard').hidden = false;
    $('#vStatus').textContent = `Took ${r.took}s`;
    if (playback === voicePlaybackRequest) $('#vPlay').play().catch(() => {});
    if (!$('#vName').value) $('#vName').focus();
  } catch (err) {
    $('#vStatus').textContent = '';
    toast(friendly(err), true);
  } finally {
    voices.busy = false;
    $('#vHear').disabled = false;
    $('#vHearProgress').hidden = true;
    $('#vHear').removeAttribute('aria-busy');
  }
}

async function keepVoice() {
  if (!voices.heard) return toast('Hear the voice first', true);
  const name = $('#vName').value.trim();
  if (!name) { $('#vName').focus(); return toast('Give the voice a name', true); }
  try {
    const v = await api('/api/voice/voices', { method: 'POST', body: { name, description: voices.heard.description, text: voices.heard.text, file: voices.heard.file, language: voices.heard.language } });
    stopVoicePlayback();
    voices.list.push(v);
    voices.heard = null;
    $('#vHeard').hidden = true;
    $('#vName').value = '';
    $('#vStatus').textContent = '';
    renderVoices();
    toast(`🎙 Kept the voice “${v.name}”`);
    announce(`Kept the voice ${v.name}.`);
  } catch (err) {
    toast(friendly(err), true);
  }
}

$('#voiceInstall').addEventListener('click', voiceInstall);
$('#vHear').addEventListener('click', hearVoice);
$('#vKeep').addEventListener('click', keepVoice);
$('#vName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); keepVoice(); } });
$('#voiceList').addEventListener('click', async e => {
  const b = e.target.closest('button[data-act]');
  const li = e.target.closest('li[data-id]');
  if (!b || !li) return;
  const v = voiceById(li.dataset.id);
  if (!v) return;
  const act = b.dataset.act;
  if (act === 'sample') {
    playVoice(v, { url: `/voice/${encodeURIComponent(v.file)}`, label: `“${v.text}”` });
  } else if (act === 'say') {
    const text = $('#vTry').value.trim();
    if (!text) { $('#vTry').focus(); return toast('Type a line to say first', true); }
    b.disabled = true;
    b.textContent = '🗣 Saying it…';
    const playback = stopVoicePlayback();
    try {
      const r = await api('/api/voice/say', { method: 'POST', body: { voice: v.id, text } });
      if (playback === voicePlaybackRequest && voices.list.includes(v)) playVoice(v, { url: `/voice/${encodeURIComponent(r.file)}`, label: `“${text}” · ${r.seconds}s` });
    } catch (err) {
      toast(friendly(err), true);
    }
    renderVoices();
  } else if (act === 'rename') {
    v.renaming = true;
    renderVoices();
    $(`#voiceList li[data-id="${CSS.escape(v.id)}"] input`)?.select();
  } else if (act === 'rename-no') {
    delete v.renaming;
    renderVoices();
  } else if (act === 'rename-ok') {
    const name = $('input', li).value.trim();
    try {
      Object.assign(v, await api(`/api/voice/voices/${v.id}`, { method: 'PATCH', body: { name } }));
      delete v.renaming;
    } catch (err) {
      toast(friendly(err), true);
    }
    renderVoices();
  } else if (act === 'delete') {
    stopVoicePlayback();
    if (!v.sure) {
      v.sure = true;
      renderVoices();
      setTimeout(() => { if (v.sure) { delete v.sure; renderVoices(); } }, 4000);
      return;
    }
    try {
      await api(`/api/voice/voices/${v.id}`, { method: 'DELETE' });
      voices.list = voices.list.filter(x => x !== v);
      renderVoices();
      toast(`Deleted the voice “${v.name}”`);
    } catch (err) {
      toast(friendly(err), true);
    }
  }
});
$('#voiceList').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); $('[data-act="rename-ok"]', e.target.closest('li'))?.click(); }
  if (e.key === 'Escape' && e.target.matches('input')) { e.preventDefault(); $('[data-act="rename-no"]', e.target.closest('li'))?.click(); }
});

// 🎙 Says a line (your inputs): on a video model whose picked workflow takes a sound file, pick a voice and write the line.
// At Generate the server says it in that voice; at Render the clip is the soundtrack the video follows.
const lineOn = () => currentModel()?.kind === 'video' && Boolean(activeFlow()?.maps?.audio);
// A workflow of this model that takes a spoken line: one you have, else one that comes with the app (added for you).
// Returns it, picked, or null. lineOptions remembers per model whether there is one to offer.
const lineOptions = new Map();
async function ensureLineWorkflow(m) {
  if (!m || m.kind !== 'video') return null;
  const have = workflowsFor(m.id).find(f => f.maps?.audio);
  if (have) { pickWorkflow(m.id, have.id); renderWorkflowPicker(); return have; }
  const starters = await api(`/api/workflows/starters?model=${encodeURIComponent(m.id)}`).catch(() => []);
  for (const t of starters) {
    const p = await api('/api/workflows/prepare', { method: 'POST', body: { starter: t.key } }).catch(() => null);
    if (!p?.mapping?.audio) continue;
    await api('/api/workflows', { method: 'POST', body: { modelId: m.id, name: p.name, source: p.source, prompt: p.prompt, mapping: p.mapping, options: p.options, models: p.models } });
    await loadWorkflows();
    const flow = workflowsFor(m.id).find(f => f.maps?.audio);
    if (flow) { pickWorkflow(m.id, flow.id); renderWorkflowPicker(); toast(`🎙 Added “${flow.name}”: it takes the spoken line`); return flow; }
  }
  return null;
}
async function lineAvailable(m) {
  if (!m || m.kind !== 'video') return false;
  if (workflowsFor(m.id).some(f => f.maps?.audio)) return true;
  if (!lineOptions.has(m.id)) {
    lineOptions.set(m.id, null); // asked
    const starters = await api(`/api/workflows/starters?model=${encodeURIComponent(m.id)}`).catch(() => []);
    let found = false;
    for (const t of starters) { const p = await api('/api/workflows/prepare', { method: 'POST', body: { starter: t.key } }).catch(() => null); if (p?.mapping?.audio) { found = true; break; } }
    lineOptions.set(m.id, found);
    renderLine();
  }
  return Boolean(lineOptions.get(m.id));
}
function setLine(line, { persist = true } = {}) {
  state.line = { voice: String(line?.voice || ''), text: String(line?.text || '') };
  if (persist) saved.set('line', state.line);
  renderLine();
}
// The line's clip, once Generate made it for the prompt on screen: its length, and how long the video is made at
// least (the line plus a second, see server.js minSeconds).
const lineSeconds = () => (state.entry?.line?.seconds > 0 && state.entry.line.text.trim() === (state.line?.text || '').trim() ? state.entry.line.seconds : 0);
const leastSeconds = s => Math.ceil((s + 1) * 10) / 10;
// Under the Duration dial: the length the line sets when it's longer than the dial, so the render's length is no surprise.
function syncDurationNote() {
  const el = $('#durationNote');
  if (!el) return;
  const s = lineSeconds();
  const dial = Number.parseFloat($('#duration').value) || 0;
  const show = s > 0 && lineOn() && !$('#durationField').hidden && leastSeconds(s) > dial;
  el.hidden = !show;
  el.textContent = show ? `→ ${leastSeconds(s)} s, as long as the line` : '';
  el.title = show ? `The line takes ${s.toFixed(1)} s, so the video is made ${leastSeconds(s)} s long (the line plus a second), whatever the dial says` : '';
}
// What a workflow, or a model's workflows, lack to render (Fine-tune → Rendering' ⚠), in a few words for the assistant.
const flowSetupWords = id => [...(state.wfMissing.get(id) || []).map(x => `${x.file} missing`), ...(state.wfNodes.get(id) || []).map(n => `node ${n.type} not installed`)].slice(0, 5).join(', ');
function modelSetupWords(m) {
  const flows = workflowsFor(m.id);
  if (!flows.length) return 'no workflow to render with';
  const ok = flows.filter(f => !flowTrouble(f.id));
  if (ok.length) return '';
  return `its workflows can't render: ${flowSetupWords(flows[0].id) || 'missing files'}`;
}
let voicesAsked = false;
function renderLine() {
  state.line ||= { voice: '', text: '' };
  const m = currentModel();
  const on = lineOn();
  // No line on the picked workflow, but one of this model's (or one that comes with the app) takes one: offer the switch.
  const canSwitch = !on && m?.kind === 'video' && !state.manual && (workflowsFor(m.id).some(f => f.maps?.audio) || lineOptions.get(m.id) === true);
  if (!on && m?.kind === 'video' && !lineOptions.has(m.id) && !workflowsFor(m.id).some(f => f.maps?.audio)) lineAvailable(m);
  $('#lineBlock').hidden = !on && !canSwitch;
  $('#lineSwitch').hidden = !canSwitch;
  if (!on) { $('#lineSetup').hidden = true; $('#lineForm').hidden = true; $('#lineHint').hidden = true; return; }
  if (!voices.status && !voicesAsked) { voicesAsked = true; loadVoices().then(() => { voicesAsked = false; renderLine(); }); }
  const ready = voicesReady();
  $('#lineSetup').hidden = ready || !voices.status;
  $('#lineForm').hidden = !ready;
  $('#lineHint').hidden = !ready;
  if (!ready) return;
  const sel = $('#lineVoice');
  const options = `<option value="">No line</option>${voices.list.map(v => `<option value="${esc(v.id)}">🎙 ${esc(v.name)}</option>`).join('')}`;
  if (sel.innerHTML !== options) sel.innerHTML = options;
  if (state.line.voice && !voices.list.some(v => v.id === state.line.voice)) state.line.voice = voices.list[0]?.id || '';
  sel.value = state.line.voice;
  if (document.activeElement !== $('#lineText')) $('#lineText').value = state.line.text;
  $('#lineText').disabled = !voices.list.length;
  $('#lineText').placeholder = voices.list.length ? 'What they say, word for word' : 'Make a voice on the 🎙 Voices page first';
  $('#lineClear').hidden = !state.line.text && !state.line.voice;
  syncDurationNote();
}
$('#lineVoice').addEventListener('change', () => { setLine({ ...state.line, voice: $('#lineVoice').value }); if ($('#lineVoice').value && !state.line.text) $('#lineText').focus(); });
$('#lineText').addEventListener('input', () => { state.line.text = $('#lineText').value; saved.set('line', state.line); $('#lineClear').hidden = !state.line.text && !state.line.voice; });
$('#lineText').addEventListener('change', () => setLine({ voice: state.line.voice || voices.list[0]?.id || '', text: $('#lineText').value }));
$('#lineClear').addEventListener('click', () => { setLine({ voice: '', text: '' }); $('#lineText').focus(); });
$('#lineSwitchBtn').addEventListener('click', async () => {
  const b = $('#lineSwitchBtn');
  b.disabled = true;
  try { if (!(await ensureLineWorkflow(currentModel()))) toast('No workflow of this model takes a spoken line yet.', true); } finally { b.disabled = false; }
  renderLine();
  $('#lineText')?.focus();
});
$$('.tabs button').forEach(b => b.addEventListener('click', () => showView(b.dataset.view, { byUser: true })));

// ---------- LM Studio ("Brain") ----------

let llmLoading = null;
function loadLlms() {
  llmLoading ??= (async () => {
    let res = await api('/api/llms').catch(err => ({ ok: false, error: err.message, appDown: Boolean(err.appDown), models: [] }));
    // Just stopped: the server can still answer for a moment, so don't flip back to "running".
    if (!res.appDown && Date.now() - (state.stoppedAt || 0) < 8000) res = { ok: false, appDown: true, models: [] };
    const cameBack = state.llmOk === false && res.ok;
    const appBack = state.appDown && !res.appDown;
    state.appDown = Boolean(res.appDown);
    state.llmOk = res.ok;
    state.llmError = res.error || '';
    if (res.ok) state.gpuMemory = res.gpuMemory || 0;
    if (res.ok) state.llms = res.models; // offline: keep last-known names for the picker
    else if (res.models?.length) state.llms = [...state.llms.filter(m => !m.cloud), ...res.models]; // cloud Brains still work
    renderLlmSelect();
    renderBrains();
    renderBanner();
    renderVisionWarning();
    if (state.appDown) renderServicesDown();
    if (appBack && !state.booted) location.reload(); // the page came from its offline copy: load it for real
    else if (appBack) {
      state.stoppedAt = 0;
      loadServices();
      toast(res.ok ? '🔌 Prompt Maker is back' : '🔌 Prompt Maker is back, but LM Studio is still off');
      if (/Prompt Maker server/.test($('#stageError').textContent)) showError('');
    } else if (cameBack) {
      toast('🔌 LM Studio is back');
      if (/LM Studio/.test($('#stageError').textContent)) showError('');
    }
    llmLoading = null;
  })();
  return llmLoading;
}

// While LM Studio or the app's own server is down (or LM Studio is still indexing its models), keep checking
// so the page catches up on its own.
setInterval(() => {
  if ((state.llmOk === false || (state.llmOk && !state.llms.length)) && !document.hidden && !state.busy) loadLlms();
}, 5000);

// Turns on LM Studio's local server (works with the app open or closed).
async function startLmStudio(btn) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Starting…';
  try {
    await api('/api/lmstudio/start', { method: 'POST' });
    await loadLlms();
  } catch (err) {
    toast(err.message, true);
  } finally {
    if (btn.isConnected) { btn.disabled = false; btn.textContent = label; }
  }
}

let lastFocusRefresh = 0;
window.addEventListener('focus', () => {
  if (Date.now() - lastFocusRefresh < 5000 || state.busy) return;
  lastFocusRefresh = Date.now();
  loadLlms();
});

function renderBanner() {
  renderStudioStatus();
  const down = state.llmOk === false;
  $('#banner').hidden = !down;
  // With the app's server gone, the page can't start anything itself, but the promptmaker:// link can, where
  // the app has set it up (remembered from when the server was up).
  const canLaunch = Boolean(state.appDown && saved.get('launcher', false));
  // LM Studio not on this computer at all (its lms tool isn't there): offer to set it up rather than to start it.
  // Asked once each time LM Studio goes off (its set-up may have run, or been undone, in between). The brief
  // answer only: the full one looks for a Brain through lms, which would wake LM Studio's background service.
  if (!down) bannerAsked = false;
  if (down && !state.appDown && !bannerAsked) {
    bannerAsked = true;
    api('/api/lms/setup?brief=1').then(st => { state.lmsInstalled = st.supported ? st.installed : null; renderBanner(); }, () => {});
  }
  const notHere = down && !state.appDown && state.lmsInstalled === false && (!state.settings || isLocalLmsUrl(state.settings.lmStudioUrl));
  $('#bannerStart').hidden = Boolean(state.appDown) || notHere;
  $('#bannerSetup').hidden = !notHere;
  $('#bannerLaunch').hidden = !canLaunch;
  if (!down) return;
  $('#bannerTitle').textContent = state.appDown ? "Prompt Maker's server isn't running." : notHere ? "LM Studio isn't on this computer yet." : "LM Studio's server is off.";
  $('#bannerLong').textContent = notHere
    ? 'It runs the Brain that writes your prompts. Set it up here, with a Brain that can see; nothing to type.'
    : !state.appDown
    ? `Nothing is answering at ${state.settings?.lmStudioUrl || 'localhost:1234'}. Start it here, or in LM Studio → Developer. It reconnects on its own.`
    : canLaunch
      ? 'It stopped, or your computer restarted. Click Start (the first time, your browser asks to open Prompt Maker: allow it). This page reconnects on its own.'
      : 'It stopped, or your computer restarted. Open Prompt Maker again from your app menu. This page reconnects on its own.';
}

function renderLlmSelect() {
  const sel = $('#llmSelect');
  const current = state.settings?.llmModel || '';
  if (!state.llmOk) {
    const known = state.llms.find(m => m.id === current);
    sel.innerHTML = `<option value="${esc(current)}">${current ? esc(known?.name || current) : 'LM Studio offline'}</option>`;
    updateLlmDot();
    renderLlmPick();
    return;
  }
  const label = m => {
    const speed = brainSpeed(m);
    return [`${brainIcon(m)}${m.name}`, m.publisher && `by ${m.publisher}`, speed && `~${fmtSecs(speed.seconds)}`, !m.cloud && m.loaded && 'loaded', isNewBrain(m) && 'new'].filter(Boolean).join('  · ');
  };
  const group = (title, list, why = () => '') => (list.length
    ? `<optgroup label="${esc(title)}">${list.map(m => `<option value="${esc(m.id)}">${esc(label(m) + why(m))}</option>`).join('')}</optgroup>`
    : '');
  const known = state.llms.some(m => m.id === current);
  const model = currentModel();
  const suggested = suggestedBrains(model, Boolean(state.image));
  const reasons = new Map(suggested.map(x => [x.m.id, x.why]));
  const picks = keptBrains(model);
  for (const m of picks) reasons.delete(m.id);
  const rest = state.llms.filter(m => !reasons.has(m.id) && !picks.includes(m));
  sel.innerHTML =
    '<option value="">Use LM Studio\'s loaded model</option>' +
    (current && !known ? `<option value="${esc(current)}">${esc(current)} (missing)</option>` : '') +
    group(`📌 Your picks for ${model?.name}`, picks) +
    group(`Suggested for ${model?.name}`, suggested.filter(x => reasons.has(x.m.id)).map(x => x.m), m => ` — ${reasons.get(m.id)}`) +
    group('Loaded now', rest.filter(m => !m.cloud && m.loaded)) +
    group('Vision models 👁 (can see images)', rest.filter(m => !m.cloud && !m.loaded && m.vision)) +
    group('Text-only models', rest.filter(m => !m.cloud && !m.loaded && !m.vision)) +
    group('☁️ Cloud (sends your prompts to the provider)', rest.filter(m => m.cloud));
  sel.value = current;
  updateLlmDot();
  renderLlmPick();
}

// ---------- Brain picker (top bar) ----------
// A searchable menu over the hidden #llmSelect: type to narrow it down, sort it smart, by use, name or rating.

const brainIcon = m => (m.cloud ? '☁️ ' : m.vision ? '👁 ' : '');
// Cloud catalogs often append the provider to every model name. The provider gets its own badge in the picker,
// so repeating it in the title makes hundreds of otherwise useful names harder to scan.
function brainDisplayName(m) {
  let name = m.name;
  if (m.cloud) {
    for (const provider of [m.cloud, m.providerId].filter(Boolean)) {
      name = name.replace(new RegExp(`\\s*(?:[\u00b7—–|-]|:)\\s*${escRe(provider)}\\s*$`, 'i'), '');
    }
  }
  return name.trim() || m.name;
}
const lastUsedAt = m => [m.stats?.lastUsed, m.record?.last].filter(Boolean).sort().at(-1) || '';
const escRe = str => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const searchWords = q => q.toLowerCase().split(/\s+/).filter(Boolean);
let llmSort = saved.get('llmSort', 'smart');
const naturalBrainSortDirection = sort => ['name', 'creator'].includes(sort) ? 'asc' : 'desc';
const savedBrainSortDirection = (key, sort) => {
  const direction = saved.get(key, naturalBrainSortDirection(sort));
  return direction === 'asc' || direction === 'desc' ? direction : naturalBrainSortDirection(sort);
};
let llmSortDirection = savedBrainSortDirection('llmSortDirection', llmSort);
let llmActive = 0; // the highlighted option, picked by Enter

// 0 if the Brain doesn't match the search; else higher for better matches. Every word typed must appear in its
// name, id or creator, in any order ("qwen 27" finds "Qwen3.8 27B …"); names that start with the search come first.
function brainMatch(m, q) {
  const words = searchWords(q);
  if (!words.length) return 1;
  const name = m.name.toLowerCase();
  if (!words.every(w => `${name} ${m.id.toLowerCase()} ${(m.publisher || '').toLowerCase()}`.includes(w))) return 0;
  return name.startsWith(words[0]) ? 3 : new RegExp(`(^|[^a-z0-9])${escRe(words[0])}`).test(name) ? 2 : 1;
}

function highlight(text, q) {
  const words = searchWords(q);
  if (!words.length) return esc(text);
  return text.split(new RegExp(`(${words.map(escRe).join('|')})`, 'gi')).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
}

const byName = (a, b) => a.name.localeCompare(b.name);
const byRecent = (a, b) => lastUsedAt(b).localeCompare(lastUsedAt(a)) || byName(a, b);
const byBrainSort = (sort, direction) => {
  if (sort === 'name') return direction === 'asc' ? byName : (a, b) => byName(b, a);
  if (sort === 'creator') return (a, b) => {
    const ac = a.publisher || '', bc = b.publisher || '';
    if (Boolean(ac) !== Boolean(bc)) return ac ? -1 : 1; // Unknown creators stay last in either direction.
    const order = ac.localeCompare(bc, undefined, { sensitivity: 'base' });
    return (direction === 'asc' ? order : -order) || byName(a, b);
  };
  if (sort === 'recent') return direction === 'desc' ? byRecent : (a, b) => lastUsedAt(a).localeCompare(lastUsedAt(b)) || byName(a, b);
  if (sort === 'size') return (a, b) => {
    const as = a.cloud ? 0 : a.sizeBytes || 0, bs = b.cloud ? 0 : b.sizeBytes || 0;
    if (Boolean(as) !== Boolean(bs)) return as ? -1 : 1; // Cloud Brains and unknown sizes stay last in either direction.
    return (direction === 'asc' ? as - bs : bs - as) || byName(a, b);
  };
  if (sort === 'rating') return (a, b) => {
    const ar = Number(a.rating || 0), br = Number(b.rating || 0);
    if (Boolean(ar) !== Boolean(br)) return ar ? -1 : 1; // Not rated stays after the rated ones in either direction.
    return (direction === 'asc' ? ar - br : br - ar) || byName(a, b);
  };
  return byName;
};
const brainSortLabel = (sort, direction, active) => {
  if (!active) return { recent: 'Last used', name: 'Name', creator: 'Creator', size: 'Size', rating: 'Your rating' }[sort] || (sort === 'fit' ? 'Best fit' : 'Smart');
  if (sort === 'recent') return direction === 'asc' ? 'First used ↑' : 'Last used ↓';
  if (sort === 'name') return direction === 'asc' ? 'Name A–Z ↑' : 'Name Z–A ↓';
  if (sort === 'creator') return direction === 'asc' ? 'Creator A–Z ↑' : 'Creator Z–A ↓';
  if (sort === 'size') return direction === 'asc' ? 'Smallest first ↑' : 'Biggest first ↓';
  if (sort === 'rating') return direction === 'asc' ? 'Rating 😞–🤩 ↑' : 'Rating 🤩–😞 ↓';
  return sort === 'fit' ? 'Best fit' : 'Smart';
};
function renderBrainSortButtons(selector, sort, direction) {
  $$(selector).forEach(b => {
    const active = b.dataset.sort === sort;
    b.classList.toggle('active', active);
    b.setAttribute('aria-checked', String(active));
    b.textContent = brainSortLabel(b.dataset.sort, direction, active);
    if (active && !['smart', 'fit'].includes(sort)) b.title = 'Click again to reverse the order';
    else if (b.dataset.sort === 'smart') b.title = "Suggestions first, then what's loaded, then by kind";
    else b.removeAttribute('title');
  });
}
function renderLlmSortControl() {
  $('#llmSort').value = llmSort;
  const direction = $('#llmSortDirection');
  direction.hidden = llmSort === 'smart';
  if (direction.hidden) return;
  direction.textContent = {
    recent: llmSortDirection === 'asc' ? '↑ Oldest first' : '↓ Newest first',
    name: llmSortDirection === 'asc' ? '↑ A–Z' : '↓ Z–A',
    creator: llmSortDirection === 'asc' ? '↑ A–Z' : '↓ Z–A',
    size: llmSortDirection === 'asc' ? '↑ Smallest first' : '↓ Biggest first',
    rating: llmSortDirection === 'asc' ? '↑ Lowest first' : '↓ Highest first',
  }[llmSort];
  direction.setAttribute('aria-label', `Reverse order: ${direction.textContent.replace(/^[↑↓] /, '')}`);
  direction.title = 'Reverse the order';
}
function nextBrainSort(currentSort, currentDirection, chosenSort) {
  return {
    sort: chosenSort,
    direction: chosenSort === currentSort && !['smart', 'fit'].includes(chosenSort)
      ? (currentDirection === 'asc' ? 'desc' : 'asc')
      : naturalBrainSortDirection(chosenSort),
  };
}

function renderLlmPick() {
  const current = state.settings?.llmModel || '';
  const m = llmById(current);
  const brain = selectedLlm();
  $('#brainSystemPrompt').hidden = !brain;
  if (brain) $('#brainSystemPrompt').textContent = `System prompt for ${brainDisplayName(brain)}`;
  $('#llmPickName').textContent = !state.llmOk ? (current ? m?.name || current : state.appDown ? 'Not connected' : 'LM Studio offline')
    : !current ? (selectedLlm() ? `Automatic · ${brainDisplayName(selectedLlm())}` : 'Choose a Brain')
    : m ? `${m.cloud ? '☁️ ' : ''}${brainDisplayName(m)}` : `${current} (missing)`;
  // 📌 Your pick: shown when you keep Brains for the model on Create and the one in use isn't among them.
  const model = currentModel();
  const picks = state.llmOk && model && !wordForWord(model) ? keptBrains(model) : [];
  const hint = $('#llmKept');
  hint.hidden = !picks.length || picks.some(x => x.id === brain?.id);
  if (!hint.hidden) hint.title = picks.length === 1 ? `Your pick for ${model.name}: ${brainDisplayName(picks[0])}. Click to use it.` : `You keep ${picks.length} Brains for ${model.name}. Click to choose one.`;
  if (!hint.hidden) hint.setAttribute('aria-label', hint.title); // (its words are hidden on a narrow window)
  $('#llmPick').classList.toggle('kept', Boolean(brain && picks.includes(brain)));
  if (!$('#llmMenu').hidden) renderLlmMenu();
}

// The menu's groups for the search and sort: [{ title?, items: [brain] }]. "Auto" is { id: '' }.
// Filters for the Brain menu and Models → Brains. Pick any number of traits (a Brain needs all of them) and any
// number of providers (a Brain from any of them); nothing picked shows every Brain.
// Brains whose authors tuned them to write dark, violent or disturbing scenes (horror, war, crime) without balking,
// including any labeled NSFW.
const writesDarkScenes = m => /uncensor|abliterat|heretic|unfilter|unalign|dolphin|\bderestrict|nsfw/i.test(`${m.name} ${m.id}`);
const BRAIN_TRAITS = {
  // 📌 My picks: in the Brain menu, the Brains you keep for the model on Create; on the Brains page (no model given),
  // the ones you keep for any model. The chip shows once you have a pick.
  picks: { label: '📌 My picks', test: (m, model) => (model ? isKept(m, model) : Boolean(m.keptFor?.some(id => modelById(id)))) },
  thinking: { label: '🧠 Thinking', test: m => m.reasoning || m.thinkSwitch || ['trick', 'stubborn'].includes(m.thinkOff) || /think|reason|deepseek.*r1|qwq/i.test(`${m.name} ${m.id}`) },
  vision: { label: '👁 Vision', test: m => m.vision },
  dark: { label: '🎬 Dark scenes', test: writesDarkScenes },
  loaded: { label: '⚡ Loaded', test: m => !m.cloud && m.loaded },
};
const providerOf = m => (m.cloud ? m.providerId || m.cloud : 'local');
// [{ key, label, n }]: LM Studio first, then each cloud provider by name.
function brainProviders() {
  const by = new Map();
  for (const m of state.llms) {
    const key = providerOf(m);
    if (!by.has(key)) by.set(key, { key, label: m.cloud ? `☁️ ${m.cloud}` : '💻 LM Studio', n: 0 });
    by.get(key).n++;
  }
  return [...by.values()].sort((a, b) => (b.key === 'local') - (a.key === 'local') || a.label.localeCompare(b.label));
}
function loadBrainFilter(key) {
  const f = saved.get(key, {});
  return {
    traits: Array.isArray(f?.traits) ? f.traits.filter(t => BRAIN_TRAITS[t]) : [],
    providers: Array.isArray(f?.providers) ? f.providers.filter(p => typeof p === 'string') : [],
  };
}
const isFiltered = f => f.traits.length > 0 || f.providers.length > 0;
const brainFilterTest = (f, model) => m => f.traits.every(t => BRAIN_TRAITS[t].test(m, model)) && (!f.providers.length || f.providers.includes(providerOf(m)));
function brainFilterLabel(f) {
  const names = new Map(brainProviders().map(p => [p.key, p.label]));
  return [...f.traits.map(t => BRAIN_TRAITS[t].label), f.providers.map(p => names.get(p) || p).join(' or ')].filter(Boolean).join(' + ');
}
// Traits and providers use the same chip language. Provider chips can still be combined ("A or B"), while
// trait chips combine more narrowly ("A and B").
function brainFilterControls(f, model) {
  const chip = (attrs, on, label, n) => `<button type="button" ${attrs} aria-pressed="${on}" class="${on ? 'active' : ''}">${label} <span class="n">${n}</span></button>`;
  const traits = chip('data-all', !isFiltered(f), 'All', state.llms.length) + Object.entries(BRAIN_TRAITS)
    .map(([key, t]) => [key, t, state.llms.filter(m => t.test(m, model)).length])
    .filter(([key, , n]) => n || f.traits.includes(key))
    .map(([key, t, n]) => chip(`data-trait="${key}"`, f.traits.includes(key), t.label, n)).join('');
  const providers = brainProviders();
  for (const key of f.providers) if (!providers.some(p => p.key === key)) providers.push({ key, label: key, n: 0 }); // removed, but still ticked
  const providerChips = providers.length < 2 ? '' : `<div class="brain-providers" role="group" aria-label="Provider">${providers.map(p =>
    chip(`data-provider="${esc(p.key)}"`, f.providers.includes(p.key), p.label, p.n)).join('')}</div>`;
  return `<div class="brain-traits" role="group" aria-label="Show only">${traits}</div>${providerChips}`;
}
// Wires a filter box: changes `f` in place, saves it under `key`, then calls `done`.
function wireBrainFilter(box, f, key, done) {
  box.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('[data-all]')) {
      f.traits = [];
      f.providers = [];
    } else if (b.dataset.trait) {
      const t = b.dataset.trait;
      f.traits = f.traits.includes(t) ? f.traits.filter(x => x !== t) : [...f.traits, t];
    } else if (b.dataset.provider !== undefined) {
      const p = b.dataset.provider;
      f.providers = f.providers.includes(p) ? f.providers.filter(x => x !== p) : [...f.providers, p];
    } else return;
    saved.set(key, f);
    done();
  });
}
const llmFilter = loadBrainFilter('llmFilters');

function llmMenuGroups(q, suggested) {
  const auto = { id: '', name: "Use LM Studio's loaded model" };
  const pool = state.llms.filter(brainFilterTest(llmFilter, currentModel()));
  const current = state.settings?.llmModel || '';
  const inUse = !isFiltered(llmFilter) && !q ? pool.filter(m => m.id === current) : [];
  const head = !isFiltered(llmFilter) ? [{ items: [auto] }, { title: 'In use', items: inUse }] : [];
  const others = pool.filter(m => !inUse.includes(m));
  if (q) {
    const hits = pool.map(m => ({ m, score: brainMatch(m, q) })).filter(x => x.score);
    const order = byBrainSort(llmSort, llmSortDirection);
    hits.sort((a, b) => b.score - a.score || order(a.m, b.m));
    return [{ items: hits.map(x => x.m) }];
  }
  if (['name', 'creator'].includes(llmSort)) return [...head, { title: inUse.length ? 'All Brains' : '', items: [...others].sort(byBrainSort(llmSort, llmSortDirection)) }];
  if (llmSort === 'size') {
    return [
      ...head,
      { title: 'On this computer', items: others.filter(m => !m.cloud && m.sizeBytes).sort(byBrainSort('size', llmSortDirection)) },
      { title: 'Size not known', items: others.filter(m => !m.cloud && !m.sizeBytes).sort(byName) },
      { title: '☁️ Cloud (sends your prompts to the provider)', items: others.filter(m => m.cloud).sort(byName) },
    ];
  }
  if (llmSort === 'rating') {
    const values = llmSortDirection === 'asc' ? [-1, 1, 2, 3] : [3, 2, 1, -1];
    return [
      ...(!isFiltered(llmFilter) ? [{ items: [auto] }] : []),
      ...values.map(rating => ({ title: brainRatingLabel(rating), items: pool.filter(m => Number(m.rating || 0) === rating).sort(byName) })),
      { title: 'No rating yet', items: pool.filter(m => !Number(m.rating || 0)).sort(byName) },
    ];
  }
  if (llmSort === 'recent') {
    return [
      ...head,
      { title: llmSortDirection === 'asc' ? 'First used' : 'Last used', items: others.filter(lastUsedAt).sort(byBrainSort('recent', llmSortDirection)) },
      { title: 'Not used yet', items: others.filter(m => !lastUsedAt(m)).sort(byName) },
    ];
  }
  const picks = keptBrains(currentModel()).filter(m => others.includes(m));
  const fitting = suggested.filter(x => others.includes(x.m) && !picks.includes(x.m));
  const ids = new Set([...picks, ...fitting.map(x => x.m)].map(m => m.id));
  const rest = others.filter(m => !ids.has(m.id));
  return [
    ...head,
    { title: `📌 Your picks for ${currentModel()?.name}`, items: picks },
    { title: `Suggested for ${currentModel()?.name}`, items: fitting.map(x => x.m) },
    { title: 'Loaded now', items: rest.filter(m => !m.cloud && m.loaded) },
    { title: 'Vision 👁 (can see images)', items: rest.filter(m => !m.cloud && !m.loaded && m.vision) },
    { title: 'Text-only', items: rest.filter(m => !m.cloud && !m.loaded && !m.vision) },
    { title: '☁️ Cloud (sends your prompts to the provider)', items: rest.filter(m => m.cloud) },
  ];
}

// The faces on a Brain's row in the menu (😞 Poor, 😐 OK, 🙂 Good, 🤩 Wow): click one to rate the Brain there, without
// picking it; click the same face again to take the rating off. The row stays where it is until the menu opens again.
function llmFaces(m) {
  const rating = Number(m.rating || 0);
  return `<span class="llm-faces" role="group" aria-label="Your rating for ${esc(m.name)}">${BRAIN_RATINGS.filter(([v]) => v).map(([v, label]) => `<button type="button" tabindex="-1" data-rate="${v}" class="${rating === v ? 'on' : ''}" aria-pressed="${rating === v}" title="${esc(label)}${rating === v ? ' (click again to remove)' : ''}">${label.slice(0, 2)}</button>`).join('')}</span>`;
}

// 📌 on a Brain's row: keep it for the model on Create, or let it go. Kept Brains lead the menu for that model.
function llmKeepButton(m) {
  const model = currentModel();
  if (!model) return '';
  const on = isKept(m, model);
  return `<button type="button" tabindex="-1" class="llm-keep${on ? ' on' : ''}" data-keep aria-pressed="${on}" aria-label="Keep ${esc(m.name)} for ${esc(model.name)}" title="${on ? `Your pick for ${esc(model.name)}. Click to let it go` : `Keep for ${esc(model.name)}: it stays at the top of this menu whenever you make something with ${esc(model.name)}`}">📌</button>`;
}

// 🗑 on a Brain's row: its file off this computer's disk (only for an LM Studio on this computer; not a cloud Brain).
const canDeleteBrain = m => Boolean(m?.id && !m.cloud && state.llmOk && isLocalLmsUrl(state.settings?.lmStudioUrl || ''));
const llmDeleteButton = m => (canDeleteBrain(m) ? `<button type="button" tabindex="-1" class="llm-del" data-del aria-label="Delete ${esc(m.name)} from this computer" title="Delete from this computer${m.sizeBytes ? `: ${sizeLabel(m.sizeBytes)} of your disk free again` : ''}">🗑</button>` : '');
async function deleteBrainInMenu(btn) {
  const m = llmById(btn.closest('[role="option"]')?.dataset.id);
  if (!m) return;
  if ((state.busy || state.chainActive || state.batchRun) && (m.loaded || selectedLlm()?.id === m.id)) return toast(`Hold on, ${brainDisplayName(m)} is still writing. Stop it or wait.`, true);
  closeLlmMenu({ focus: false });
  try {
    const { items } = await api(`/api/brains/files?id=${encodeURIComponent(m.id)}`);
    openModelDelete({ brain: { id: m.id, name: brainDisplayName(m), loaded: Boolean(m.loaded), inUse: (state.settings?.llmModel || '') === m.id }, items });
  } catch (err) {
    toast(friendly(err), true);
  }
}

async function keepLlmInMenu(btn) {
  const m = llmById(btn.closest('[role="option"]')?.dataset.id);
  const model = currentModel();
  if (!m || !model) return;
  try {
    await keepBrain(m, model, !isKept(m, model));
    setLlmActive(Math.max(0, $$('#llmList [role="option"]').findIndex(o => o.dataset.id === m.id))); // it moved: stay on it
  } catch (err) {
    toast(err.message, true);
  }
  $('#llmSearch').focus();
}

async function rateLlmInMenu(btn) {
  const row = btn.closest('[role="option"]');
  const m = llmById(row?.dataset.id);
  if (!m) return;
  const n = Number(btn.dataset.rate);
  const rating = Number(m.rating || 0) === n ? 0 : n;
  try {
    await saveBrainRating(m, rating);
    const t = document.createElement('template');
    t.innerHTML = llmFaces(m);
    row.querySelector('.llm-faces')?.replaceWith(t.content.firstElementChild);
  } catch (err) {
    toast(err.message, true);
  }
  $('#llmSearch').focus();
}

// Whether a Brain fits the graphics card: its file, a tenth more for what it's working on, and 1.5 GB for the rest.
// ok: all of it on the card (fast). tight: part of it runs beside the card (slower). no: far too big (very slow, or
// it won't load). null: not a local Brain, or the size or the card isn't known.
function brainCardFit(m) {
  if (!m?.sizeBytes || m.cloud || !state.gpuMemory) return null;
  const need = m.sizeBytes * 1.1 + 1.5 * 2 ** 30;
  const card = `${Math.round(state.gpuMemory / 2 ** 30)} GB`;
  return need <= state.gpuMemory ? { level: 'ok', text: `Fits your graphics card (${card})` }
    : need <= state.gpuMemory * 1.35 ? { level: 'tight', text: `A tight fit for your graphics card (${card}): part of it runs beside the card, so it writes slower` }
      : { level: 'no', text: `Too big for your graphics card (${card}): very slow, or it won't load` };
}
// A Brain's size on disk, with a green, yellow or red dot for brainCardFit.
function brainSizeHtml(m) {
  if (!m?.sizeBytes || m.cloud) return '';
  const fit = brainCardFit(m);
  return `<span class="brain-size"${fit ? ` title="${esc(fit.text)}"` : ''}>${fit ? `<i class="fit-dot ${fit.level}" aria-hidden="true"></i>` : ''}${(m.sizeBytes / 1e9).toFixed(1)} GB${fit ? `<span class="sr-only">: ${esc(fit.text)}</span>` : ''}</span>`;
}

function renderLlmMenu() {
  const q = $('#llmSearch').value.trim();
  const current = state.settings?.llmModel || '';
  const suggested = suggestedBrains(currentModel(), Boolean(state.image));
  const why = new Map(suggested.map(x => [x.m.id, x.why]));
  let i = 0;
  const option = m => {
    const speed = m.id && brainSpeed(m);
    const last = m.id && lastUsedAt(m);
    const details = !m.id ? ['Automatic', 'Uses whichever local model is already loaded']
      : [why.get(m.id), m.vision ? 'Vision' : m.vision === false ? 'Text only' : '', speed && `~${fmtSecs(speed.seconds)}`, last && `Used ${timeAgo(last)}`, !m.cloud && m.loaded && 'Loaded', isNewBrain(m) && 'New'].filter(Boolean);
    const provider = m.id ? (m.cloud || 'LM Studio') : '';
    const badges = [provider, m.id && writesDarkScenes(m) && 'Dark scenes'].filter(Boolean)
      .map((text, k) => `<span class="llm-meta${k === 0 ? ' provider' : ''}">${esc(text)}</span>`).join('');
    return `<li role="option" id="llmOpt${i}" data-i="${i++}" data-id="${esc(m.id)}" aria-selected="${m.id === current}"><span class="llm-option-check" aria-hidden="true">✓</span><span class="llm-option-copy"><span class="n">${highlight(m.id ? brainDisplayName(m) : m.name, q)}</span><span class="d">${m.publisher ? `<span class="brain-creator">by ${highlight(m.publisher, q)}</span>` : ''}${badges}${m.id ? brainSizeHtml(m) : ''}${details.map(x => `<span>${esc(x)}</span>`).join('')}</span></span>${m.id ? llmKeepButton(m) + llmFaces(m) + llmDeleteButton(m) : ''}</li>`;
  };
  const html = llmMenuGroups(q, suggested).filter(g => g.items.length)
    .map(g => (g.title ? `<li class="grp" role="presentation">${esc(g.title)}</li>` : '') + g.items.map(option).join('')).join('');
  const none = `No Brain matches${q ? ` "${q}"` : ''}${isFiltered(llmFilter) ? ` ${brainFilterLabel(llmFilter)}` : ''}.`;
  $('#llmList').innerHTML = html || `<li class="none" role="presentation">${esc(none)}</li>`;
  setLlmActive(Math.min(llmActive, i - 1));
  renderLlmSortControl();
  $('#llmFilters').innerHTML = brainFilterControls(llmFilter, currentModel());
}

function setLlmActive(i, scroll = true) {
  const opts = $$('#llmList [role="option"]');
  llmActive = Math.max(0, Math.min(i, opts.length - 1));
  opts.forEach((o, k) => o.classList.toggle('active', k === llmActive));
  const el = opts[llmActive];
  $('#llmSearch').setAttribute('aria-activedescendant', el?.id || '');
  if (scroll) el?.scrollIntoView({ block: 'nearest' });
}

function openLlmMenu() {
  $('#llmSearch').value = '';
  $('#llmMenu').hidden = false;
  $('#llmPick').setAttribute('aria-expanded', 'true');
  llmActive = 0;
  renderLlmMenu();
  setLlmActive(Math.max(0, $$('#llmList [role="option"]').findIndex(o => o.getAttribute('aria-selected') === 'true')));
  $('#llmSearch').focus();
}

function closeLlmMenu({ focus = true } = {}) {
  if ($('#llmMenu').hidden) return;
  $('#llmMenu').hidden = true;
  $('#llmPick').setAttribute('aria-expanded', 'false');
  if (focus) $('#llmPick').focus();
}

function pickLlm(id) {
  closeLlmMenu();
  if (id !== (state.settings?.llmModel || '')) setBrain(id);
}

$('#llmPick').addEventListener('click', () => ($('#llmMenu').hidden ? openLlmMenu() : closeLlmMenu()));
// 📌 Your pick: one pick is used at once; with several, the menu opens on them.
$('#llmKept').addEventListener('click', () => {
  const picks = keptBrains(currentModel());
  if (picks.length === 1) setBrain(picks[0].id);
  else openLlmMenu();
});
$('#llmSearch').addEventListener('input', () => {
  llmActive = 0;
  renderLlmMenu();
});
$('#llmSearch').addEventListener('keydown', e => {
  const move = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
  if (move) {
    e.preventDefault();
    setLlmActive(llmActive + move);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const el = $$('#llmList [role="option"]')[llmActive];
    if (el) pickLlm(el.dataset.id);
  }
});
$('#llmMenu').addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation(); // don't also stop a run
    closeLlmMenu();
  }
});
$('#llmBox').addEventListener('focusout', e => {
  if (e.relatedTarget && !$('#llmBox').contains(e.relatedTarget)) closeLlmMenu({ focus: false });
});
$('#llmList').addEventListener('click', e => {
  const keep = e.target.closest('button[data-keep]');
  if (keep) return keepLlmInMenu(keep);
  const star = e.target.closest('button[data-rate]');
  if (star) return rateLlmInMenu(star);
  const del = e.target.closest('button[data-del]');
  if (del) return deleteBrainInMenu(del);
  const el = e.target.closest('[role="option"]');
  if (el) pickLlm(el.dataset.id);
});
$('#llmList').addEventListener('mousemove', e => {
  const el = e.target.closest('[role="option"]');
  if (el && Number(el.dataset.i) !== llmActive) setLlmActive(Number(el.dataset.i), false);
});
wireBrainFilter($('#llmFilters'), llmFilter, 'llmFilters', () => {
  llmActive = 0;
  renderLlmMenu();
  $('#llmSearch').focus();
});
$('#llmSort').addEventListener('change', e => {
  ({ sort: llmSort, direction: llmSortDirection } = nextBrainSort(llmSort, llmSortDirection, e.target.value));
  saved.set('llmSort', llmSort);
  saved.set('llmSortDirection', llmSortDirection);
  llmActive = 0;
  renderLlmMenu();
  $('#llmSearch').focus();
});
$('#llmSortDirection').addEventListener('click', () => {
  llmSortDirection = llmSortDirection === 'asc' ? 'desc' : 'asc';
  saved.set('llmSortDirection', llmSortDirection);
  llmActive = 0;
  renderLlmMenu();
  $('#llmSearch').focus();
});
document.addEventListener('pointerdown', e => {
  if (!$('#llmMenu').hidden && !e.target.closest('#llmBox')) closeLlmMenu({ focus: false });
});

function selectedLlm() {
  const id = state.settings?.llmModel;
  if (!id) return state.llms.find(m => m.loaded) || state.llms.filter(m => m.memoryReleasedAt).sort((a, b) => b.memoryReleasedAt.localeCompare(a.memoryReleasedAt))[0] || null;
  return state.llms.find(m => m.id === id) || null;
}

function updateLlmDot() {
  const dot = $('#llmDot');
  const box = $('#llmBox');
  if (!state.llmOk) {
    dot.className = 'dot bad';
    box.title = state.llmError || 'LM Studio is not reachable';
    return;
  }
  const m = selectedLlm();
  if (!m) {
    dot.className = 'dot warn';
    box.title = 'Nothing loaded yet. Pick a model; LM Studio loads it on first use.';
  } else if (m.loaded) {
    dot.className = 'dot ok';
    box.title = `${m.name} is loaded and ready${m.vision ? ' (can see images)' : ' (text-only)'}`;
  } else {
    dot.className = 'dot warn';
    box.title = `${m.name} loads on first use, so the first run takes a few extra seconds`;
  }
  if (!m) return;
  const level = brainThinking(m);
  const note = level === 'off' ? thinkNote(m) : '';
  box.title += `\nThinking: ${THINKING_LABELS[level]}${m.thinking ? " (this Brain's own setting)" : ''}${note ? `. It ${note}` : ''}`;
  const speed = brainSpeed(m);
  if (speed) box.title += `\nAbout ${fmtSecs(speed.seconds)} per prompt (${speed.from})`;
}

// How "Thinking: Off" works for a Brain: LM Studio's own switch, or what the app learned by using it.
function thinkNote(m) {
  if (m.thinkSwitch) return 'can have its thinking switched off by LM Studio';
  return {
    quiet: "doesn't think when Thinking is Off",
    trick: 'ignores Thinking: Off, so Prompt Maker switches it off another way',
    stubborn: 'keeps thinking even with Thinking: Off, so it is slow and needs a high Max tokens',
  }[m.thinkOff] || '';
}

const THINKING_LABELS = { off: 'Off', low: 'Low', medium: 'Medium', high: 'High', default: "Model's default" };
// A Brain's rating is a face: 😞 Poor (-1), 😐 OK (1), 🙂 Good (2), 🤩 Wow (3); 0 is no rating yet. Renders keep stars.
const BRAIN_RATINGS = [[0, 'Not rated'], [-1, '😞 Poor'], [1, '😐 OK'], [2, '🙂 Good'], [3, '🤩 Wow']];
const brainRatingLabel = v => BRAIN_RATINGS.find(([n]) => n === v)?.[1] || 'Not rated';
const brainRatingOptions = m => BRAIN_RATINGS.map(([v, label]) => `<option value="${v}"${Number(m.rating || 0) === v ? ' selected' : ''}>${label}</option>`).join('');
const brainThinking = m => m.thinking || state.settings?.thinking || 'off';
const llmById = id => state.llms.find(m => m.id === id);
const fmtSecs = s => `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
const isNewBrain = m => !m.stats?.runs && !m.check && !m.record;

// Seconds per prompt: from your runs (those that didn't include loading), else from the Quick check.
function brainSpeed(m) {
  const s = m.stats;
  if (s?.timed) return { seconds: s.seconds / s.timed, from: `${s.timed} run${s.timed > 1 ? 's' : ''}` };
  const checked = [m.check?.image, m.check?.video].filter(x => x?.ok);
  if (checked.length) return { seconds: checked.reduce((a, x) => a + x.seconds, 0) / checked.length, from: 'Quick check' };
  return null;
}

// How well a Brain suits a target model: what you rendered, starred and refined with it (for this model, then for
// others of the same kind), its Quick check, and how often it failed. { score, why, proven }: why is a short reason
// ('' with nothing to go on); proven means it comes from your own renders or ⭐, not only a check.
function brainFit(m, model) {
  if (!model) return { score: 0, why: '' };
  const r = m.record?.byModel?.[model.id] || {};
  const k = m.record?.[model.kind] || {};
  const kind = model.kind === 'video' ? 'video' : 'image';
  const check = m.check?.[kind];
  const s = m.stats || {};
  let score = 3 * (r.fav || 0) + 2 * (r.rendered || 0) + 0.5 * (r.refined || 0) + 0.25 * (r.takes || 0)
    + 0.5 * ((k.rendered || 0) - (r.rendered || 0)) + 1.5 * ((k.fav || 0) - (r.fav || 0));
  if (check) score += check.ok ? 1 : -2;
  if (s.runs >= 3) score -= (4 * ((s.room || 0) + (s.empty || 0) + (s.refused || 0))) / s.runs;
  if (m.thinkOff === 'stubborn' && brainThinking(m) === 'off') score -= 2;
  const why = r.fav || r.rendered ? [r.fav && `⭐ ${r.fav}`, r.rendered && `${r.rendered} rendered`].filter(Boolean).join(' · ')
    : k.fav || k.rendered ? [k.fav && `⭐ ${k.fav}`, k.rendered && `${k.rendered} rendered`].filter(Boolean).join(' · ') + ` with other ${kind} models`
    : check?.ok ? `passed the ${kind} check`
    : r.takes ? `wrote ${r.takes} take${r.takes > 1 ? 's' : ''}` : '';
  // solid: enough of your own renders to call it good, not one lucky try.
  return { score, why, proven: Boolean(r.fav || r.rendered || k.fav || k.rendered), solid: Boolean(r.fav || k.fav || (r.rendered || 0) + (k.rendered || 0) >= 3) };
}

// ---------- 📌 Your picks ----------
// A Brain you keep for a model: your own word that it writes well for it, apart from what the app works out from
// your runs. Your picks lead the Brain menu whenever that model is on Create, and one click brings one back.
const isKept = (m, model) => Boolean(model && m?.keptFor?.includes(model.id));
// Your picks for a model: the best rated first, then by name.
const keptBrains = model => (model ? state.llms.filter(m => isKept(m, model)).sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0) || byName(a, b)) : []);
async function keepBrain(m, model, on) {
  Object.assign(m, await api('/api/brains', { method: 'PUT', body: { id: m.id, keep: { model: model.id, on } } }));
  renderLlmSelect();
  renderBrains();
  toast(on ? `📌 ${brainDisplayName(m)} is your pick for ${model.name}: it leads the Brain menu for that model` : `${brainDisplayName(m)} is no longer your pick for ${model.name}`);
  return m;
}

// Up to 3 Brains worth suggesting for a model, best first (only ones that see images when there's an image).
function suggestedBrains(model, needsVision) {
  return state.llms
    .filter(m => !needsVision || m.vision !== false)
    .map(m => ({ m, ...brainFit(m, model) }))
    .filter(x => x.why && x.score >= 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

function renderVisionWarning() {
  const llm = selectedLlm();
  const blind = Boolean(state.image && llm && llm.vision === false && !wordForWord());
  const warn = $('#visionWarn');
  warn.hidden = !blind;
  if (blind) warn.textContent = `🙈 ${llm.name} can't see images. Switch the Brain (top right) to a 👁 vision model.`;
}

// Makes a model the Brain (or '' for "whatever is loaded").
async function setBrain(id) {
  const m = llmById(id);
  if (m?.cloud && !(await cloudConsent(m))) {
    $('#llmSelect').value = state.settings?.llmModel || '';
    return renderLlmPick();
  }
  try {
    state.settings = await api('/api/settings', { method: 'PUT', body: { llmModel: id } });
    $('#llmSelect').value = id;
    updateLlmDot();
    renderLlmPick();
    renderVisionWarning();
    renderBrains();
    renderStudioStatus();
    const m = selectedLlm();
    const speed = m && brainSpeed(m);
    toast(id ? `🧠 Brain: ${m?.cloud ? '☁️ ' : ''}${m?.name || id}${speed ? ` · about ${fmtSecs(speed.seconds)} per prompt` : ''}` : '🧠 Brain: auto (uses whatever is loaded)');
  } catch (err) {
    toast(err.message, true);
  }
}
$('#llmSelect').addEventListener('change', e => setBrain(e.target.value));
$('#llmRefresh').addEventListener('click', async () => {
  await loadLlms();
  toast(state.llmOk ? `🔄 ${state.llms.length} models found in LM Studio` : '🔌 LM Studio is not reachable', !state.llmOk);
});
$('#bannerRetry').addEventListener('click', async () => {
  await loadLlms();
  if (!state.llmOk) toast(state.appDown ? "🔌 Prompt Maker's server still isn't answering" : '🔌 Still no answer from LM Studio', true);
});
$('#bannerStart').addEventListener('click', e => startLmStudio(e.currentTarget));
$('#bannerSetup').addEventListener('click', () => openLmsSetup());
let bannerAsked = false;
const isLocalLmsUrl = url => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/i.test(String(url || '').trim());

// ---------- create: form ----------

const SURPRISES = [
  'a woman at the beach with a soda in her hand, golden hour',
  'a neon-soaked cyberpunk ramen stall in the rain',
  'a claymation fox reading the morning newspaper',
  'an astronaut skateboarding down a desert highway at dusk',
  'a grandma DJ-ing a rooftop party in Tokyo',
  'a tiny dragon napping in a teacup',
  'a 1970s roller disco, mirror ball spinning',
  'a lighthouse in a storm, waves exploding on the rocks',
  'a street vendor flipping crêpes in Paris at dawn',
  'a samurai walking through a field of red spider lilies',
  'a corgi surfing a massive turquoise wave',
  'a jazz trio in a smoky 1950s basement club',
  'a camel caravan crossing dunes under the Milky Way',
  'a chef torching crème brûlée, extreme close-up',
  'a vintage rally car drifting through a mountain hairpin',
  'a ballerina dancing in an abandoned greenhouse',
  'koi fish swirling in a rainy pond, seen from above',
  'a robot barista pouring latte art',
];
const TRY = [
  ['🏖️ Beach + soda', 0], ['🍜 Cyberpunk ramen', 1], ['🦊 Claymation fox', 2], ['🛹 Desert astronaut', 3], ['🐉 Teacup dragon', 5], ['🏄 Surfing corgi', 10],
];
$('#tryChips').innerHTML = TRY.map(([label, i]) => `<button type="button" class="chip-btn" data-i="${i}">${esc(label)}</button>`).join('');
$('#tryChips').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b) replaceTheme(SURPRISES[b.dataset.i]);
});

function sizeTheme() {
  const t = $('#theme');
  t.style.height = 'auto';
  t.style.height = `${Math.min(t.scrollHeight + 2, 320)}px`;
}

// Replaces the theme in a way Ctrl+Z can undo, and offers a one-click Undo chip.
let themeUndo = null;
function replaceTheme(text, { focus = true } = {}) {
  const t = $('#theme');
  const prev = t.value;
  if (prev === text) return;
  // Typed in, so the browser's own undo keeps the old words. While Create is hidden (a job's step from the Jobs page)
  // the box can't take focus, and Chrome then reports the insert as done without changing anything: the value is
  // checked, not trusted (a whole job once wrote every scene with the theme from before).
  t.focus({ preventScroll: true });
  t.select();
  if (document.activeElement !== t || !document.execCommand(text ? 'insertText' : 'delete', false, text) || t.value !== text) {
    t.value = text;
    t.dispatchEvent(new Event('input'));
  }
  if (!focus) t.blur();
  themeUndo = prev.trim() ? prev : null;
  $('#themeUndo').hidden = !themeUndo;
  clearTimeout(replaceTheme.timer);
  replaceTheme.timer = setTimeout(() => { themeUndo = null; $('#themeUndo').hidden = true; }, 30000);
}
$('#themeUndo').addEventListener('click', () => {
  const prev = themeUndo;
  if (prev === null) return;
  replaceTheme(prev);
  themeUndo = null;
  $('#themeUndo').hidden = true;
  toast('↶ Your theme is back');
});

$('#themeClear').addEventListener('click', () => replaceTheme(''));

// 🎲 With a picture in, the Brain looks at it (and the look picked) and suggests an idea that fits it, keeping the words
// typed; a second click stops it. Without a picture, or with no Brain that can see it, an idea from the list (what
// happens, when animating; where and from what angle, for a motion video).
let surpriseIdx = Math.floor(Math.random() * SURPRISES.length);
let lastSurprise = '';
const surprised = []; // the Brain's latest ideas, so the next one differs
let surpriseRun = null;
function surpriseFromList() {
  const list = currentModel()?.motionVideo ? SETTINGS : animating() ? MOTIONS : SURPRISES;
  surpriseIdx = (surpriseIdx + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
  lastSurprise = list[surpriseIdx];
  replaceTheme(lastSurprise);
}
$('#surpriseBtn').addEventListener('click', async () => {
  if (surpriseRun) return surpriseRun.abort();
  const m = currentModel();
  const llm = selectedLlm();
  const slots = pictureSlots();
  const paired = usesPlaceAndPerson(m, slots);
  if (paired && (!state.image || !state.extras[0])) return toast('Add both a Place photo and a Person photo for an idea from your pictures.', true);
  if (paired && !state.extras[0].file) return toast('The Person photo is still loading. Try again in a moment.');
  if (!state.image || !m || m.noImage) return surpriseFromList();
  if (state.llmOk === false || llm?.vision === false) {
    if (paired) return toast(state.llmOk === false ? 'Connect LM Studio to get an idea from your two photos.' : 'Choose a Brain that can see pictures to get an idea from your two photos.', true);
    surpriseFromList();
    return toast(state.llmOk === false ? '🎲 LM Studio isn\'t answering, so this idea is from the list, not from your picture' : `🎲 ${llm.name} can't see pictures, so this idea is from the list. Pick a Brain marked 👁 for ideas from your picture.`);
  }
  const typed = $('#theme').value.trim();
  const btn = $('#surpriseBtn');
  surpriseRun = new AbortController();
  // Say so where the eye is: the button turns into Stop (keeping its width, so Clear and Undo stay put) and the
  // step's title line says what the Brain is doing. The chip's blink alone was missed, and it's off with reduced motion.
  const working = $('#themeWorking');
  const sayWorking = text => { working.textContent = `🎲 ${text}`; $('#themeOpt').hidden = true; working.hidden = false; };
  btn.style.minWidth = `${btn.offsetWidth}px`;
  btn.setAttribute('aria-busy', 'true');
  btn.textContent = '■ Stop';
  const looking = paired ? 'Looking at your Place and Person photos…' : 'Looking at your picture…';
  btn.title = `${looking} Click to stop`;
  sayWorking(looking);
  announce(looking);
  let text = '';
  let failed = null;
  try {
    await streamApi('/api/surprise', {
      modelId: m.id,
      imageRole: effectiveRole(),
      ...(state.look ? { look: state.look } : {}),
      ...(state.image.file ? { imageFile: state.image.file } : { image: state.image.dataUrl }),
      ...(paired ? { imageSlots: slots, images: [state.extras[0].file] } : {}),
      theme: typed && typed !== lastSurprise ? typed : '', // a surprise isn't built on the one before
      previous: surprised,
    }, ev => {
      if (ev.type === 'status') sayWorking(ev.text);
      else if (ev.type === 'done') text = ev.text;
      else if (ev.type === 'error') failed = ev.message;
    }, surpriseRun.signal);
  } catch (err) {
    if (err.name !== 'AbortError') failed = friendly(err);
  }
  const stopped = surpriseRun.signal.aborted;
  surpriseRun = null;
  btn.removeAttribute('aria-busy');
  btn.textContent = 'Surprise me';
  btn.style.minWidth = '';
  btn.title = 'Fill in a random theme';
  working.hidden = true;
  $('#themeOpt').hidden = false;
  if (stopped) return;
  if (!text) {
    if (paired) return toast(`Couldn't get an idea from your two photos. ${failed || 'The Brain returned an empty answer.'}`, true);
    surpriseFromList();
    return toast(`🎲 No idea from your picture this time (${failed || 'the Brain wrote nothing'}), so this one is from the list`, true);
  }
  surprised.push(text);
  if (surprised.length > 5) surprised.shift();
  lastSurprise = text;
  replaceTheme(text);
});

// Rotating example placeholder while the theme box is empty.
// Rotating example placeholder while the theme box is empty. When animating, the theme says what happens.
const MOTIONS = [
  'she takes a sip and laughs as the camera slowly pushes in',
  'wind picks up, hair and fabric ripple, slow orbit around the subject',
  'he turns toward the camera and smiles, gentle handheld drift',
  'waves roll in while the camera cranes up to reveal the bay',
];
// Character animation: the motion video sets the moves, so the theme says where and from what angle.
const SETTINGS = [
  'on a rooftop at sunset, low angle, three-quarter view',
  'in a rainy neon alley at night, full body, eye level',
  'on a white studio backdrop with soft even light',
  'on a beach at golden hour, slightly from above',
];
let phIdx = 0;
const animating = () => Boolean(state.image) && effectiveRole() === 'animate';
function themePlaceholder() {
  const fixed = currentModel()?.fixedPrompt;
  if (fixed) {
    $('#theme').placeholder = `Nothing to write: ${currentModel().name} always uses the one prompt it was trained on. Add your picture and press Generate.`;
    return;
  }
  if (state.manual) {
    $('#theme').placeholder = 'Type or paste your prompt. It goes to the model exactly as you write it.';
    return;
  }
  if (currentModel()?.characterSheet && usesPlaceAndPerson(currentModel(), pictureSlots())) {
    $('#theme').placeholder = 'What should the person do here? For example, sit beside the window.';
    return;
  }
  if (state.image && effectiveRole() === 'recreate') { // nothing to write: what's typed are changes to the picture
    $('#theme').placeholder = 'Nothing needed: press Generate to make this picture again. Or type changes, e.g. in a red dress, at night… (optional)';
    return;
  }
  const staging = Boolean(currentModel()?.motionVideo);
  const list = staging ? SETTINGS : animating() ? MOTIONS : SURPRISES;
  const ex = list[phIdx % list.length];
  $('#theme').placeholder = staging ? `Where are they, and from what angle? e.g. ${ex}… (optional)` : animating() ? `What happens? e.g. ${ex}… (optional)` : `e.g. ${ex}…`;
}
themePlaceholder();
setInterval(() => {
  if ($('#theme').value) return;
  phIdx++;
  themePlaceholder();
}, 3500);

const CREATIVE_TASKS = [
  { id: 'picture', label: 'Make a picture', short: 'Picture', prefer: 'krea2-raw' },
  { id: 'edit', label: 'Edit a picture', short: 'Edit', prefer: 'krea-2-raw-i2i' },
  { id: 'person', label: 'Keep the same person', short: 'Person', prefer: 'krea-2-character' },
  { id: 'animate', label: 'Animate a picture', short: 'Animate', prefer: 'ltx-2-3' },
  { id: 'motion', label: 'Copy movement', short: 'Movement', prefer: 'wan-animate-2' },
  { id: 'video', label: 'Make a video', short: 'Video', prefer: 'ltx-2-3-t2v' },
];
const TASK_ICONS = {
  picture: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m4 17 5-5 4 4 3-3 4 4"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="14" height="14" rx="2"/><path d="m4 16 4-4 3 3"/><path d="m14 17 5.8-5.8a1.4 1.4 0 0 1 2 2L16 19l-3 1z"/></svg>',
  person: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3"/><path d="M5 20c.7-4 3-6 7-6s6.3 2 7 6"/><path d="M18 4v4M16 6h4"/></svg>',
  animate: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m10 9 5 3-5 3z"/></svg>',
  motion: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h11M3 12h15M3 16h8"/><path d="m16 5 5 3-5 3M14 13l4 3-4 3"/></svg>',
  video: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/></svg>',
};
// The task a model is for: its playbook says (task), else its inputs place it.
function modelTask(m) {
  if (CREATIVE_TASKS.some(t => t.id === m.task)) return m.task;
  if (m.motionVideo) return 'motion';
  if (m.noImage) return m.kind === 'video' ? 'video' : 'picture';
  if (m.characterSheet || m.imageRoles?.includes('character')) return 'person';
  if (m.kind === 'video') return workflowsFor(m.id).some(f => f.maps?.image) ? 'animate' : 'video';
  return workflowsFor(m.id).some(f => f.maps?.image) ? 'edit' : 'picture';
}
const modelPurpose = m => m.description || `Make ${m.kind === 'video' ? 'videos' : 'pictures'} from your ideas.`;
function syncStudioSelect(select, items, value) {
  const html = items.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
  if (select.innerHTML !== html) select.innerHTML = html;
  select.value = value || '';
}
function renderCreativeTask() {
  const m = currentModel();
  const task = m && modelTask(m);
  const box = $('#taskChoices');
  const html = CREATIVE_TASKS.filter(t => state.models.some(x => modelTask(x) === t.id)).map(t =>
    `<button type="button" class="task-choice" data-task="${t.id}" aria-label="${esc(t.label)}" title="${esc(t.label)}" aria-pressed="${task === t.id}">${TASK_ICONS[t.id]}<span>${esc(t.short)}</span></button>`).join('');
  if (box.dataset.key !== html) { box.dataset.key = html; box.innerHTML = html; } // (redrawn only when it changes: a redraw drops keyboard focus)
  $('#chosenModel').textContent = m ? m.name : 'Choose a model';
  $('#quickModelName').textContent = m ? m.name : 'Choose one';
  $('#modelSystemPrompt').disabled = !m || Boolean(m.fixedPrompt);
  if (!m) $('#modelChoice').open = true;
  // The menu under the task buttons holds the models for the task picked (all of them before one is).
  syncStudioSelect($('#targetSelect'), task ? state.models.filter(x => modelTask(x) === task) : state.models, m?.id);

}
function chooseTask(id) {
  const task = CREATIVE_TASKS.find(t => t.id === id);
  if (!task) return;
  const models = state.models.filter(m => modelTask(m) === task.id);
  const remembered = saved.get(`taskModel.${task.id}`, '');
  const m = models.find(m => m.id === remembered) || models.find(m => m.id === task.prefer) || models[0];
  if (!m) return;
  selectModel(m.id);
  $('#modelChoice').open = false;
  setCreateWorkspace('create');
  $('#theme').focus({ preventScroll: true });
}
$('#taskChoices').addEventListener('click', e => chooseTask(e.target.closest('[data-task]')?.dataset.task));
$('#targetSelect').addEventListener('change', e => selectModel(e.target.value));
// The Model fold under the task buttons stays open or folded as you left it.
$('#quickModelChoice').open = saved.get('quickModelOpen', false);
$('#quickModelChoice').addEventListener('toggle', e => saved.set('quickModelOpen', e.target.open));

function renderModelChips() {
  const grid = $('#modelChips');
  $('#createForm').classList.toggle('no-models', !state.models.length);
  if (!state.models.length) {
    grid.innerHTML = '<div class="model-empty"><p>No target models yet. Add one (or import a <code>.json</code>) to get going.</p><button type="button" class="btn primary small" data-go="models">＋ Add a model</button></div>';
    $('[data-go]', grid).addEventListener('click', () => { showView('models/models'); newModel(); });
    return;
  }
  const key = JSON.stringify(state.models.map(m => [m.id, m.name, m.kind, m.color, m.description]));
  if (grid.dataset.key !== key) {
    grid.dataset.key = key;
    grid.innerHTML = state.models.map(m => `<button type="button" class="model-card" role="radio" data-id="${esc(m.id)}" style="--m:${modelColor(m)}" aria-label="${esc(`${m.name}, ${m.kind} model`)}" title="${esc(m.description)}">
      <span class="mc-ico" aria-hidden="true">${kindIcon(m.kind)}</span><span class="mc-name">${esc(m.name)}</span><span class="mc-kind" aria-hidden="true">${esc(m.kind)}</span>
    </button>`).join('');
  }
  // Update selection in place so keyboard focus stays on the card.
  $$('.model-card', grid).forEach(c => {
    const on = c.dataset.id === state.modelId;
    c.classList.toggle('active', on);
    c.setAttribute('aria-checked', on);
    c.tabIndex = on || !state.modelId ? 0 : -1; // one Tab stop for the group; the arrow keys move between the cards
  });
}

// The keyboard's shortcut past the steps: to what you made (on Create).
$('.skip-link').addEventListener('click', e => {
  e.preventDefault();
  showView('create');
  setCreateWorkspace('results');
  $('#stage').focus();
});

// ← → ↑ ↓ move between the model cards (Enter or Space picks the one in focus).
$('#modelChips').addEventListener('keydown', e => {
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  const cards = [...$$('#modelChips .model-card')];
  const at = cards.indexOf(document.activeElement);
  if (!d || at < 0) return;
  e.preventDefault();
  cards[(at + d + cards.length) % cards.length].focus();
});

// Per-model memory of the dials (aspect, resolution, duration, length, temperature).
const prefsKey = id => `prefs.${id}`; // (before 1.53: size and variations was kept in the browser under this name)
// Step ④ as you left it, per model, kept in the data folder (see adoptBrowserDials for the browser's old copies).
let dialsTimer = null;
function setDials(id, value) {
  state.dials = { ...state.dials, [id]: value };
  clearTimeout(dialsTimer);
  dialsTimer = setTimeout(() => api('/api/dials', { method: 'PUT', body: state.dials }).catch(() => {}), 250);
}
function adoptBrowserDials() {
  let keys = [];
  try { keys = Object.keys(localStorage).filter(k => k.startsWith('pm.prefs.')); } catch { return; }
  if (!keys.length) return;
  for (const key of keys) {
    const id = key.slice('pm.prefs.'.length);
    const v = saved.get(`prefs.${id}`, null);
    if (v && typeof v === 'object' && !state.dials[id]) state.dials = { ...state.dials, [id]: v };
  }
  api('/api/dials', { method: 'PUT', body: state.dials }).then(() => { try { keys.forEach(k => localStorage.removeItem(k)); } catch { /* storage unavailable */ } }, () => {});
}
function savePrefs() {
  const m = currentModel();
  if (!m) return;
  state.cards?.forEach(c => { if (c.rb?.panelOpen && !c.rb.size) renderTakePanel(c); }); // their ⚙ shows size and variations's size
  const typed = state.sizeShape && $('#aspect').value === state.sizeShape; // a typed size's shape is kept with it
  const own = !m.aspectRatios.includes($('#aspect').value) && !typed; // the image's own ratio: belongs to the image, not the model
  const before = own ? state.dials[m.id] || {} : null;
  setDials(m.id, {
    aspectRatio: own ? before.aspectRatio : $('#aspect').value,
    resolution: own ? before.resolution : $('#resolution').value,
    duration: durationValue(),
    length: state.length,
    temperature: Number($('#temperature').value),
  });
}

// 📖 The plain-words how-to for the picked model: what it's for, what you need, the steps, and themes to try.
// Open until you close it once (then it stays the way you leave it).
function renderModelGuide(m) {
  const g = m?.guide || { steps: [], tryThese: [] };
  const box = $('#modelGuide');
  box.hidden = !m;
  if (!m) return;
  box.open = saved.get('modelGuideOpen', false);
  $('#modelGuideBody').innerHTML = `
    ${g.bestFor ? `<p><b>Good for:</b> ${esc(g.bestFor)}</p>` : ''}
    ${g.youNeed ? `<p><b>You need:</b> ${esc(g.youNeed)}</p>` : ''}
    ${g.steps.length ? `<ol class="mg-steps">${g.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
    ${g.tryThese.length ? `<p class="mg-try-head"><b>Try one</b> (click to put it in Your idea):</p>
      <div class="mg-try">${g.tryThese.map(x => `<button type="button" class="mg-ex" title="Put this in Your idea">“${esc(x)}”</button>`).join('')}</div>` : ''}`;
  $$('.mg-ex', box).forEach((b, i) => b.addEventListener('click', () => replaceTheme(g.tryThese[i])));
}
$('#modelGuide').addEventListener('toggle', e => saved.set('modelGuideOpen', e.target.open));

function selectModel(id, { values } = {}) {
  const m = modelById(id) || modelById('krea2-raw') || state.models[0] || null;
  if (m?.id !== state.modelId && state.sheet) {
    const next = state.workflows.find(f => f.id === activeWorkflowId(m?.id));
    if (usesPlaceAndPerson(currentModel(), pictureSlots()) !== usesPlaceAndPerson(m, next?.imageSlots)) setSheet('');
  }
  state.modelId = m?.id || null;
  saved.set('modelId', state.modelId);
  renderModelChips();
  renderCreativeTask();
  if (m) saved.set(`taskModel.${modelTask(m)}`, m.id);
  document.documentElement.style.setProperty('--m', 'var(--hot)');
  $('#modelDesc').textContent = m ? modelPurpose(m) : '';
  $('#modelDesc').hidden = !m;
  renderModelGuide(m);
  renderWorkflowPicker();
  renderChainEditor();
  if (!m) return;
  const v = { ...m.defaults, ...(values || state.dials[m.id] || {}) };
  if (isSize(v.resolution) && !m.resolutions.includes(v.resolution) && !values) keepOwnSize(v.resolution); // typed before sizes were a list
  const typedShape = ownSizes(m).includes(v.resolution) ? sizeShapeOf(m, v.resolution) : null; // a typed size comes back in its shape
  if (typedShape) v.aspectRatio = typedShape;
  state.sizeShape = typedShape && !m.aspectRatios.includes(typedShape) ? typedShape : null;
  fillAspect(m, v.aspectRatio);
  fillResolution(sizeChoices(m, $('#aspect').value), v.resolution);
  $('#duration').value = Number.parseFloat(chainSeconds(v.duration, m)); // any whole number of seconds; the model's list only gives the start
  $('#aspectField').hidden = !m.aspectRatios.length;
  $('#resolutionField').hidden = !m.resolutions.length;
  renderSizeAdvice();
  $('#durationField').hidden = m.kind !== 'video' || !m.durations.length;
  state.length = ['short', 'medium', 'long'].includes(v.length) ? v.length : m.defaults.length;
  setActive($('#lengthSeg'), state.length);
  setTemperature(Number.isFinite(Number(v.temperature)) ? v.temperature : m.defaults.temperature);
  $$('#lengthSeg button').forEach(b => { b.title = m.lengthGuide?.[b.dataset.value] || ''; });
  $('#aspectNote').hidden = true;
  if (!values) matchImageAspect();
  renderRole();
  updateGenerateLabel();
}

function setTemperature(t) {
  const v = Number(t);
  $('#temperature').value = v;
  $('#tempOut').textContent = v.toFixed(2);
  $('#tempWord').textContent = imaginationWord(v);
}

const ROLE_HINTS = {
  reference: ['Blends the image\'s look (subject, setting, light, mood) with your theme.', 'No theme? The AI suggests a prompt inspired by the image.'],
  recreate: ['Rebuilds the image as a prompt, with your theme applied as changes.', 'Rebuilds this image as a prompt, as faithfully as possible.'],
  animate: ['Image-to-video: your image is frame one, and your theme says what happens.', 'Image-to-video: your image is frame one, and the AI picks fitting motion.'],
  character: ['Your character performs the motion video\'s moves; your theme sets the place and the camera.', 'Your character performs the motion video\'s moves, somewhere the AI picks to suit them.'],
};

const SHEET_HINT = {
  character: ['Keeps this person: their face, eyes, hair and build go into every take; your theme sets the scene.', 'Keeps this person: their face, eyes, hair and build go into every take, somewhere the AI picks.'],
  recreate: ['Keeps this person and makes this picture again: same pose, clothes, place and light, with your theme as changes.', 'Keeps this person and makes this picture again: same pose, clothes, place and light.'],
};
// On a model that keeps a person, the two ways read as what you get, not as character animation.
const ROLE_WORDS = { character: ['Character', 'It does the moves'], recreate: ['Recreate', 'Rebuild this image'] };
const PERSON_ROLE_WORDS = { character: ['New scene', 'Same person, somewhere new'], recreate: ['Recreate', 'Same person, this picture'] };

function renderRole() {
  const m = currentModel();
  const editing = m?.task === 'edit';
  const hasImage = Boolean(state.image);
  const role = effectiveRole();
  const offered = rolesFor(m);
  // How the Brain uses the image: with your own prompt it goes into the workflow as it is, so there's nothing to pick.
  const paired = usesPlaceAndPerson(m, pictureSlots());
  $('#roleBlock').hidden = paired || !hasImage || editing || offered.length < 2 || state.manual || Boolean(m?.noImage); // one way to use it: nothing to pick
  $('#roleHint').hidden = !hasImage || state.manual || Boolean(m?.noImage);
  // In the model's own order (New scene before Recreate), moved only when it differs: a move drops keyboard focus.
  const shown = $$('#roleBlock .role').filter(b => offered.includes(b.dataset.value)).map(b => b.dataset.value);
  if (shown.join() !== offered.filter(r => shown.includes(r)).join()) for (const r of offered) { const b = $(`#roleBlock .role[data-value="${r}"]`); if (b) $('#roleBlock').append(b); }
  for (const b of $$('#roleBlock .role')) {
    b.hidden = !offered.includes(b.dataset.value);
    const words = (m?.characterSheet ? PERSON_ROLE_WORDS : ROLE_WORDS)[b.dataset.value];
    if (words) { b.querySelector('b').textContent = words[0]; b.querySelector('small').textContent = words[1]; }
  }
  setActive($('#roleBlock'), role);
  // Character animation: your inputs takes the character and the motion video (also for a chain step that animates one).
  const motion = Boolean(m?.motionVideo);
  $('#motionBlock').hidden = !motion && !chainNeedsVideo();
  $('#charLabel').hidden = !motion;
  const noImage = Boolean(m?.noImage);
  $('#dropzone').classList.toggle('is-off', noImage);
  $('#dropzone').setAttribute('aria-disabled', String(noImage));
  $('#dropzone').tabIndex = noImage ? -1 : 0;
  $('#dzGallery').disabled = noImage;
  $('#dzSub').textContent = noImage ? `${m.name} works from your words alone: it takes no picture. To start from a picture, pick another target model.` : motion ? 'JPG · PNG · WebP. This picture is the character who performs the moves.' : m?.characterSheet && !state.manual ? 'JPG · PNG · WebP. The person in it stays the same in every render: put them somewhere new, or recreate this picture.' : state.manual ? 'JPG · PNG · WebP. It goes into your workflow as it is.' : editing ? 'JPG · PNG · WebP. Add the picture to edit, then say what should change.' : 'JPG · PNG · WebP. Use it as a reference, recreate it, or animate it. A picture or video you made brings its recipe.';
  // What to drop, said where you drop it: a person model wants a clear photo of the person.
  $('#dropzone .dz-title').innerHTML = m?.characterSheet && !state.manual && !noImage ? 'Drop a clear photo of the person, paste it, or <u>browse</u>' : 'Drop an image or a video you made, paste it, or <u>browse</u>';
  $('#imageStepTitle').textContent = motion ? 'Character & motion' : noImage ? 'No image' : 'Add an image';
  $('#imageStepOpt').textContent = noImage ? (hasImage ? 'this model works from words: your picture is set aside' : 'this model works from words') : motion ? 'both needed to render' : activeFlow()?.maps?.image ? 'needed to render with this workflow' : 'optional';
  const hasTheme = Boolean($('#theme').value.trim());
  $('#roleHint').textContent = editing ? 'Say what should change in Your idea. The Brain follows this model’s editing guide and keeps the rest of your picture.' : (m?.characterSheet ? SHEET_HINT[role] || SHEET_HINT.character : ROLE_HINTS[role])[hasTheme ? 0 : 1];
  if (paired) {
    $('#imageStepTitle').textContent = 'Place';
    $('#imageStepOpt').textContent = 'the setting to keep';
    $('#dropzone .dz-title').innerHTML = 'Drop a photo of the place, paste it, or <u>browse</u>';
    $('#dzSub').textContent = 'Use the background you want in the finished picture.';
    $('#roleHint').textContent = 'Your first photo sets the scene and lighting. The second shows who goes there.';
  }
  $('#sheetBlock').hidden = !m?.characterSheet || !hasImage || state.manual || Boolean(m?.noImage);
  try { renderLine(); } catch (err) { console.error('line block:', err); } // never in the way of the rest of your inputs
  $('#turnaroundBtn').hidden = paired || m?.kind !== 'image';
  renderExtraSlots();
  $('#themeOpt').textContent = m?.fixedPrompt ? 'not needed' : state.manual ? 'sent word for word' : hasImage || (motion && state.video) ? 'optional' : '';
  $('#surpriseBtn').hidden = wordForWord(m); // (no Brain writes, so no idea to surprise it with)
  themePlaceholder();
  renderVisionWarning();
  renderWorkflowWarning();
  if (state.llmOk !== null) renderLlmSelect(); // suggestions follow the model and the image
}

// 🧾 The character sheet (your inputs, models that keep the image's person): written by the Brain at Generate, editable.
function setSheet(text, { persist = true } = {}) {
  state.sheet = String(text || '');
  if ($('#sheetText').value !== state.sheet) $('#sheetText').value = state.sheet;
  if (persist) saved.set('sheet', state.sheet);
}
$('#sheetText').addEventListener('input', () => setSheet($('#sheetText').value));
$('#sheetRedo').addEventListener('click', () => {
  setSheet('');
  toast('🧾 A fresh character sheet is written from your picture next time you create');
});

// 🪪 Turnaround: renders a reference sheet of the person (word for word, no Brain) with the picked workflow, then
// makes it your inputs's picture, so every render after it reproduces the person from all sides. The sheet stays.
const TURNAROUND = 'Create a character reference sheet of this person on a plain light-grey studio background: four full-body views standing side by side in a row (front view, three-quarter view, side profile and back view) and a large close-up of the face on the right. The same clothing, hairstyle and body proportions in every view, arms relaxed at the sides, neutral expression, even soft studio light from the front, sharp focus, true-to-life colors.';
$('#turnaroundBtn').addEventListener('click', async () => {
  const m = currentModel();
  if (!m || !state.image) return toast('🪪 Add a picture of the person in your inputs first.', true);
  const flow = state.workflows.find(f => f.id === activeWorkflowId(m.id));
  if (!flow) return toast('🪪 A turnaround is rendered: pick or add a workflow in Fine-tune → Rendering first (＋ Add workflow → 🎁 Comes with Prompt Maker).', true);
  const traits = state.sheet.trim().split('\n').filter(Boolean).map(l => l.replace(/:\s*/, ': ')).join('; ');
  const prompt = `${TURNAROUND}${traits ? ` The person: ${traits}.` : ''} Preserve the exact facial identity and body.`;
  const wide = m.kind === 'image' ? m.resolutions.find(r => /^1344\s*[×x]\s*768$/.test(r)) : null;
  const body = { ...formBody(m, prompt, null), manual: true, variations: 1, aspectRatio: '16:9', ...(wide ? { resolution: wide } : {}) };
  let finish;
  const done = new Promise(r => { finish = r; });
  enqueue({ id: ++line.seq, at: Date.now(), body, model: m, batches: [], render: { workflowId: flow.id, flowName: flow.name, loras: { tweaks: Object.fromEntries(flowLoras(flow).own.map(l => [l.key, { on: l.on, strength: l.strength, name: l.name }])), added: flow.loras?.added || [] }, overrides: flow.overrides || {}, count: 1 }, turnaround: { sheet: state.sheet }, done, finish });
  toast('🪪 Rendering a turnaround of this person. It becomes your picture in your inputs when it\'s done');
});

// The finished turnaround becomes your inputs's picture (the character sheet goes with it: same person).
async function useTurnaround(entryId, sheet) {
  const e = (await api('/api/history').catch(() => [])).find(x => x.id === entryId);
  const render = e?.variations?.[0]?.renders?.at(-1);
  const file = render?.files?.find(f => f.kind === 'image');
  if (!file) return;
  await useRenderAsImage({ entry: e, index: 0, render, file });
  if (sheet.trim()) setSheet(sheet);
  toast('🪪 Your turnaround is now the picture in your inputs: every render reproduces this person from it');
}

// The look under the theme (step 2). Not per model: it belongs to the shot you describe. A built-in from the HTML
// ('' = the Brain picks, 'none' = 🚫 No look), or one of your own (state.looks, kept on the server).
const BUILTIN_LOOKS = Object.fromEntries($$('#lookRow button[data-value]').map(b => [b.dataset.value, b.textContent.trim()]));
const customLook = id => state.looks.find(l => l.id === id) || null;
const lookKnown = v => Object.hasOwn(BUILTIN_LOOKS, v) || Boolean(customLook(v));
function lookName(v) {
  if (Object.hasOwn(BUILTIN_LOOKS, v)) return BUILTIN_LOOKS[v];
  const l = customLook(v);
  return l ? `${l.emoji ? `${l.emoji} ` : ''}${l.name}` : '';
}
const lookWord = v => (v === 'none' ? 'no look' : `${lookName(v)} look`); // for summaries and the assistant
function setLook(v, { persist = true } = {}) {
  state.look = lookKnown(v) ? v : '';
  $('#chosenLook').textContent = lookName(state.look) || 'Automatic';
  setActive($('#lookRow'), state.look);
  renderLookTools();
  if (persist) saved.set('look', state.look);
}
// The chips of your own looks, after the built-ins. Not redrawn under the keyboard's focus.
function renderLooks() {
  const box = $('#lookMine');
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset.value : null;
  box.innerHTML = state.looks.map(l => `<button type="button" class="chip-btn" role="radio" data-value="${esc(l.id)}" title="${esc(l.still)}">${esc(lookName(l.id))}</button>`).join('');
  if (focused) $(`button[data-value="${CSS.escape(focused)}"]`, box)?.focus();
  setActive($('#lookRow'), state.look);
  renderLookTools();
}
// ✎ Edit / 🗑 Delete under the chips: there once you have a look of your own, visible when the picked one is yours.
function renderLookTools() {
  const t = $('#lookTools');
  t.hidden = !state.looks.length;
  t.classList.toggle('ghost', !customLook(state.look));
}
let lookSaving = Promise.resolve();
function saveLooks(list) {
  state.looks = list;
  renderLooks();
  lookSaving = lookSaving
    .then(() => api('/api/looks', { method: 'PUT', body: list }))
    .then(r => { if (state.looks === list) { state.looks = r; renderLooks(); } })
    .catch(err => toast(`Couldn't keep your look: ${err.message}`, true));
  return lookSaving;
}
function openLookEditor(look = null) {
  const ed = $('#lookEditor');
  ed.dataset.id = look?.id || '';
  $('#lkEmoji').value = look?.emoji || '';
  $('#lkName').value = look?.name || '';
  $('#lkStill').value = look?.still || '';
  $('#lkMove').value = look?.move || '';
  ed.hidden = false;
  $('#lkName').focus();
}
function keepLook() {
  const ed = $('#lookEditor');
  const name = $('#lkName').value.replace(/\s+/g, ' ').trim();
  const still = $('#lkStill').value.replace(/\s+/g, ' ').trim();
  if (!name || !still) { toast('Give the look a name and say what the camera and light do.', true); (name ? $('#lkStill') : $('#lkName')).focus(); return; }
  const editing = customLook(ed.dataset.id);
  const look = { id: editing?.id || `u-${Date.now().toString(36)}`, name, emoji: $('#lkEmoji').value.trim(), still, move: $('#lkMove').value.replace(/\s+/g, ' ').trim() };
  saveLooks(editing ? state.looks.map(l => (l.id === look.id ? look : l)) : [...state.looks, look]);
  setLook(look.id);
  ed.hidden = true;
  toast(editing ? '✓ Your look is updated' : `🎥 Kept “${name}”: it's your look now`);
}
$('#lookAdd').addEventListener('click', () => openLookEditor());
$('#lookEdit').addEventListener('click', () => { const l = customLook(state.look); if (l) openLookEditor(l); });
$('#lkSave').addEventListener('click', keepLook);
$('#lkCancel').addEventListener('click', () => { $('#lookEditor').hidden = true; });
$('#lookEditor').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); $('#lookEditor').hidden = true; }
  else if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); keepLook(); } // not the form's Generate
});
$('#lookDel').addEventListener('click', () => {
  const l = customLook(state.look);
  if (!l) return;
  const before = state.looks;
  const at = before.indexOf(l);
  saveLooks(before.filter(x => x !== l));
  setLook('');
  $('#lookEditor').hidden = true;
  toast(`🗑 Deleted the look “${l.name}”`, false, { label: '↶ Undo', run: () => {
    const now = [...state.looks];
    if (!now.some(x => x.id === l.id)) now.splice(Math.min(at, now.length), 0, l);
    saveLooks(now);
    setLook(l.id);
    toast('↶ The look is back');
  } });
});

function setVariations(n, { persist = true } = {}) {
  state.variations = n;
  if (!state.manual) setActive($('#varSeg'), n);
  updateGenerateLabel();
  if (persist) saved.set('variations', n);
}

// ✍️ Your own prompt (step 2's switch, off by default): what you type is the prompt, word for word. No Brain writes
// or rewrites it, and Generate renders it with the workflow in Fine-tune → Rendering, with your image as it is. The Brain's dials
// (prompt length, how imaginative, the image's role) step aside, and Takes becomes how many renders it gets.
function setManual(on, { persist = true } = {}) {
  state.manual = Boolean(on);
  if (persist) saved.set('manual', state.manual);
  $('#manualMode').checked = state.manual;
  $('#createForm').classList.toggle('manual', state.manual);
  $('#manualHint').hidden = !state.manual;
  $('[data-panel="create-theme"] h2').textContent = state.manual ? 'Your prompt' : 'Your idea';
  $('#theme').setAttribute('aria-label', state.manual ? 'Your prompt' : 'Describe your idea');
  $('#surpriseBtn').hidden = wordForWord();
  $('#lengthField').hidden = state.manual;
  $('#lookRow').hidden = state.manual; // the look tells the Brain how to shoot it: no Brain, no look
  $('.look-options').hidden = state.manual;
  $('#tempField').hidden = state.manual;
  $('#chainStep').hidden = state.manual;
  for (const name of ['look', 'writing']) $(`[data-tune-tab="${name}"]`).hidden = state.manual;
  if (state.manual) showCreateOptionsTab('render');
  $('#chainManualNotice').hidden = !state.manual;
  $('#chainEditorContent').inert = state.manual;
  $('#manualHint').textContent = `No Brain: your prompt is sent word for word. Writing temperature does not apply; vary the render with its seed, sampler or LoRAs.${state.manual && state.chain.steps.length ? ' Your chain (Chains) waits until this is off.' : ''}`;
  renderRole();
  renderChainEditor(); // its renders-per-take dial, and the batch it turns off
  refreshPanelSummaries();
}

// Your own prompt, or a model with a fixed one (MiniMax H3 360 Orbit): the prompt goes as it is, nothing for a Brain to write.
function wordForWord(m = currentModel()) { return state.manual || Boolean(m?.fixedPrompt); }

function renderManualDials() {
  const on = wordForWord();
  const flows = workflowsFor(state.modelId).length > 0;
  $('#takesLabel').textContent = on ? (currentModel()?.kind === 'video' ? 'Videos' : 'Pictures') : 'Takes';
  $('#varSeg').setAttribute('aria-label', on ? 'How many renders of your prompt' : 'Number of takes');
  $('#takesField').hidden = on && !flows; // nothing renders without a workflow: your prompt is just kept
  $$('#varSeg button').forEach(b => {
    b.title = on ? `${b.dataset.value} ${outputWord(Number(b.dataset.value))} of your prompt, each with its own seed` : '';
  });
  setActive($('#varSeg'), on ? state.manualRenders : state.variations);
  updateGenerateLabel();
}

$('#manualMode').addEventListener('change', e => {
  setManual(e.target.checked);
  toast(state.manual ? '✍️ Your own prompt: sent word for word, no Brain' : '✦ Your Brain writes the prompts again');
});

// The same set checkboxes under Your idea → Prompt options and in Fine-tune → Writing: one list, two places.
function renderPromptSetChoices() {
  const sets = state.settings?.promptSets || [];
  const html = sets.length ? sets.map(set =>
    `<label class="check-row"><input type="checkbox" data-prompt-set="${esc(set.id)}" ${set.enabled ? 'checked' : ''}><span>${esc(set.name)}</span></label>`).join('') : '<p class="hint">No prompt sets yet. Add your own names and examples.</p>';
  $$('.prompt-set-choices').forEach(box => { box.innerHTML = html; });
}
$$('.prompt-set-choices').forEach(box => box.addEventListener('change', async e => {
  const id = e.target.dataset.promptSet;
  if (!id) return;
  const promptSets = (state.settings.promptSets || []).map(set => set.id === id ? { ...set, enabled: e.target.checked } : set);
  $$('.prompt-set-choices input').forEach(input => { input.disabled = true; });
  try {
    state.settings = await api('/api/settings', { method: 'PUT', body: { promptSets } });
    toast('Prompt set selection saved');
  } catch (err) { toast(err.message, true); }
  finally { renderPromptSetChoices(); }
}));
$$('[data-manage-prompt-sets]').forEach(b => b.addEventListener('click', () => {
  if ($('#createOptions').open) $('#createOptions').close(); // from Fine-tune → Writing
  showView('settings');
  $('[data-settings-tab="instructions"]').click();
  $('#addPromptSet').scrollIntoView({ block: 'center' });
}));
function addPromptSetEditor(set = {}) {
  const box = document.createElement('div');
  box.className = 'prompt-set-editor';
  box.dataset.id = set.id || crypto.randomUUID();
  box.innerHTML = `<label class="field"><span>Set name</span><input data-set-name value="${esc(set.name || '')}" placeholder="ABC Branding Language"></label>
    <label class="field"><span>Example prompts</span><textarea data-set-examples rows="5" placeholder="Separate examples with a blank line">${esc((set.examples || []).join('\n\n'))}</textarea><small class="hint">Separate each example with a blank line. The model's own guide still controls the format.</small></label>
    <button type="button" class="btn small" data-remove-set>Remove set</button>`;
  box.querySelector('[data-remove-set]').addEventListener('click', () => { box.remove(); setSettingsDirty(true); });
  $('#promptSetEditors').append(box);
}
function readPromptSets() {
  return $$('#promptSetEditors .prompt-set-editor').map(box => ({
    id: box.dataset.id, name: box.querySelector('[data-set-name]').value.trim(),
    examples: box.querySelector('[data-set-examples]').value.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean),
    enabled: (state.settings.promptSets || []).find(set => set.id === box.dataset.id)?.enabled || false,
  }));
}
$('#addPromptSet').addEventListener('click', () => { addPromptSetEditor(); setSettingsDirty(true); $$('#promptSetEditors [data-set-name]').at(-1).focus(); });

$('#modelChips').addEventListener('click', e => {
  const card = e.target.closest('.model-card');
  if (card) {
    selectModel(card.dataset.id);
    if (e.detail) { $('#modelChoice').open = false; $('#modelChoice summary').focus({ preventScroll: true }); }
  }
});
$('#lengthSeg').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  state.length = b.dataset.value;
  setActive($('#lengthSeg'), state.length);
  savePrefs();
});
$('#lookRow').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b?.dataset.value !== undefined) setLook(b.dataset.value); // (＋ Your own look… has none)
});
$('#varSeg').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (!wordForWord()) return setVariations(Number(b.dataset.value));
  state.manualRenders = Number(b.dataset.value);
  saved.set('manualRenders', state.manualRenders);
  renderManualDials();
});
$('#roleBlock').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  state.imageRole = b.dataset.value;
  saved.set('imageRole', state.imageRole);
  renderRole();
});
$('#temperature').addEventListener('input', e => setTemperature(e.target.value));
$('#temperature').addEventListener('change', savePrefs);
$('#aspect').addEventListener('change', () => {
  $('#aspectNote').hidden = true;
  if (state.sizeShape && $('#aspect').value !== state.sizeShape) { state.sizeShape = null; fillAspect(currentModel(), $('#aspect').value); }
  syncResolution();
  savePrefs();
});
$('#resolution').addEventListener('focus', e => { if (e.target.value !== CUSTOM_RES) e.target.dataset.last = e.target.value; });
$('#resolution').addEventListener('change', e => {
  if (e.target.value !== CUSTOM_RES) {
    if (ownSizes().includes(e.target.value)) useSizeShape(e.target.value); // Shape follows one of your sizes
    e.target.dataset.last = e.target.value;
    return showCustomRes(ownSizes().includes(e.target.value));
  }
  e.target.value = e.target.dataset.last || e.target.options[0].value; // stays on the size in use until one is typed
  showCustomRes(true);
  $('#resW').focus();
});
$('#resUse').addEventListener('click', applyCustomRes);
for (const id of ['#resW', '#resH']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyCustomRes(); } });
$('#resForget').addEventListener('click', () => {
  const size = $('#resolution').value;
  keepOwnSize(size, false);
  if (state.sizeShape && $('#aspect').value === state.sizeShape) { // its shape goes with it: the closest preset
    state.sizeShape = null;
    fillAspect(currentModel(), closestAspect(currentModel(), ratioOf($('#aspect').value)));
  }
  const choices = sizeChoices(currentModel(), $('#aspect').value);
  fillResolution(choices, resolutionFor({ ...currentModel(), resolutions: choices }, $('#aspect').value, size) || choices[0]);
  savePrefs();
  toast(`Forgot ${size}`);
});
for (const id of ['#resolution', '#duration']) $(id).addEventListener('change', savePrefs);
$('#resolution').addEventListener('change', renderSizeAdvice);
// Use the same recommendation shown first in the menu.
$('#sizeAdvice').addEventListener('click', e => {
  const size = e.target.closest('button[data-size]')?.dataset.size;
  if (!size) return;
  $('#resolution').focus();
  $('#resolution').value = size;
  $('#resolution').dispatchEvent(new Event('change', { bubbles: true }));
});
$('#duration').addEventListener('input', syncDurationNote);
// Step ③'s Duration box: whole seconds, 1 to 20, sent as "12s" like the model's own durations. Empty while hidden
// (a model without durations, like Wan Animate 2, is as long as its motion video).
const durationValue = () => {
  if ($('#durationField').hidden) return '';
  const n = clampInt(Number.parseFloat($('#duration').value) || 0, 1, 20);
  return n ? `${n}s` : '';
};
$('#theme').addEventListener('input', e => {
  renderRole();
  sizeTheme();
  syncNewBtn();
  saved.set('theme', $('#theme').value);
  $('#themeClear').disabled = !$('#theme').value;
  if (themeUndo !== null) {
    // Typing after a replacement retires the undo chip (replaceTheme re-arms it right after its own edit).
    themeUndo = null;
    $('#themeUndo').hidden = true;
  }
});

// ---------- create: image ----------

// source: the render this image came from, when it's the next step of a chain (kept as a link, and its
// original file is what ComfyUI gets).
// An image as the LLM gets it: a JPEG data URL of at most 1536px, plus its shape (width / height).
async function readImage(blob) {
  const bitmap = await createImageBitmap(blob);
  const max = 1536;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.9), ratio: bitmap.width / bitmap.height };
}

// A render as the next step's input image, stored like an upload (ComfyUI still gets the original).
async function imageFromRender(file) {
  const blob = await (await fetch(`/renders/${encodeURIComponent(file.file)}`)).blob();
  const { dataUrl, ratio } = await readImage(blob);
  const { file: name } = await api('/api/images', { method: 'POST', body: { image: dataUrl } });
  return { file: name, ratio };
}

async function loadImageFile(file, { source = null, quiet = false } = {}) {
  if (!file || !file.type.startsWith('image/')) return toast('🤔 That file isn\'t an image.', true);
  if (currentModel()?.noImage) {
    const recipe = !source && !quiet && await recipeOf(file); // a picture that keeps its recipe still comes in that way
    if (recipe) return askRecipe(recipe);
    return toast(`${currentModel().name} works from your words alone and takes no picture. Pick another target model to use one.`, true);
  }
  let dataUrl;
  let ratio;
  try {
    ({ dataUrl, ratio } = await readImage(file));
  } catch {
    return toast('Could not read that image.', true);
  }
  setImage({ dataUrl, ratio, source });
  if (!quiet && !source) offerRecipe(file, dataUrl);
  const aspect = matchImageAspect();
  // Store it right away: survives reloads and never has to be re-sent.
  try {
    const { file: name } = await api('/api/images', { method: 'POST', body: { image: dataUrl } });
    if (state.image?.dataUrl === dataUrl) {
      state.image = { file: name, dataUrl, ratio, source };
      saved.set('image', name);
    }
    if (quiet) return;
    toast(aspect ? `🖼️ Image added · aspect set to ${aspect} to match` : '🖼️ Image added');
    announce(aspect ? `Image added. Aspect ratio set to ${aspect} to match it.` : 'Image added');
  } catch (err) {
    toast(`Image upload failed: ${err.message}`, true);
  }
}

function setImage(img) {
  if (img && $('[data-panel="create-image"]')._btn) setPanel($('[data-panel="create-image"]'), false, false);
  if (!usesPlaceAndPerson(currentModel(), pictureSlots()) && img !== state.image && !(img && state.image && ((img.file && img.file === state.image.file) || (img.dataUrl && img.dataUrl === state.image.dataUrl)))) setSheet(''); // another person
  state.image = img;
  if (recipeOffer && img?.dataUrl !== recipeOffer.dataUrl) { recipeOffer = null; $('#dzRecipe').hidden = true; }
  const preview = $('#imagePreview');
  if (img) {
    preview.onload = () => {
      if (state.image !== img || img.ratio) return;
      img.ratio = preview.naturalWidth / preview.naturalHeight;
      if (ownAspect(currentModel(), img.ratio)) matchImageAspect(); // restored without its shape: a video needs it
    };
    preview.src = img.dataUrl || `/images/${img.file}`;
  } else {
    preview.removeAttribute('src');
    $('#aspectNote').hidden = true;
    const m = currentModel();
    if (m && !m.aspectRatios.includes($('#aspect').value) && $('#aspect').value !== state.sizeShape) { // the image's own ratio goes with it
      fillAspect(m, closestAspect(m, ratioOf($('#aspect').value)));
      syncResolution();
    }
  }
  $('.dz-empty').hidden = Boolean(img);
  $('.dz-preview').hidden = !img;
  $('#dropzone').setAttribute('aria-label', img ? 'Image added' : 'Add an image: drop, paste or browse');
  if (!img) saved.set('image', null);
  else if (img.file) saved.set('image', img.file);
  saved.set('imageSource', img?.source || null);
  syncHolds();
  renderSourceBadge();
  renderRole();
  renderMotionHint(); // says when the character and the video differ in shape
  syncNewBtn();
}

const takeLabel = src => `${src.modelName} · take ${src.index + 1}${src.seed != null ? ` · seed ${src.seed}` : ''}`;

// "🔗 From your Krea 2 RAW still" on the image, when it came from a render.
function renderSourceBadge() {
  const src = state.image?.source;
  const badge = $('#dzSource');
  badge.hidden = !src;
  if (src) badge.textContent = `🔗 From ${takeLabel(src)}`;
}

const dz = $('#dropzone');
const imageOff = () => Boolean(currentModel()?.noImage); // the model works from words alone: your inputs takes nothing
dz.addEventListener('click', e => { if (!state.image && !imageOff() && !e.target.closest('button')) $('#imageInput').click(); });
dz.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target === dz && !state.image && !imageOff()) { e.preventDefault(); $('#imageInput').click(); }
});
// Browse takes a video too: one you made, for its recipe (or as a motion video); it's never a picture.
$('#imageInput').addEventListener('change', e => { const f = e.target.files[0]; if (isVideoFile(f)) takeVideo(f, { alone: true }); else loadImageFile(f); e.target.value = ''; });
$('#imageReplace').addEventListener('click', () => $('#imageInput').click());
$('#imageClear').addEventListener('click', () => { setImage(null); dz.focus(); });

// ---------- create: your inputs, the other picture slots ----------
// A workflow with more than one Load Image node (a person and a place, more pictures to combine) gives your inputs a
// slot per picture: the first is the big dropzone, the rest show here, each with its name from the workflow.
const pictureSlots = () => { const m = currentModel(); return m && !m.noImage && !m.motionVideo ? activeFlow()?.imageSlots || [] : []; };
function renderExtraSlots() {
  const box = $('#extraSlots');
  const slots = pictureSlots().slice(1);
  box.hidden = !slots.length;
  if (!slots.length) { box.innerHTML = ''; return; }
  // A model can take many pictures (MiniMax H3 Image Edit: 16): the slots filled or needed show, and one empty slot
  // after them to add the next, so a long row of empty boxes never fills step ③.
  const last = slots.reduce((n, sl, i) => (!sl.optional || state.extras[i] ? i : n), -1);
  box.innerHTML = slots.map((sl, i) => {
    if (i > last + 1) return '';
    const img = state.extras[i];
    const name = sl.label || `Picture ${i + 2}`;
    const hint = i === 0 && usesPlaceAndPerson(currentModel(), pictureSlots()) ? 'Add a clear photo of the person you want in this place.' : sl.hint;
    const more = !img && sl.optional && slots.length > 2 ? ` · up to ${slots.length + 1} pictures in all` : '';
    return `<div class="xslot${img ? ' filled' : ''}" data-slot="${i}">
      <span class="xslot-label">🖼️ ${esc(name)}<small>${sl.optional ? 'optional' : 'needed'}${more}</small></span>
      ${hint ? `<span class="xslot-hint">${esc(hint)}</span>` : ''}
      ${img ? `<img src="${img.dataUrl || `/images/${esc(img.file)}`}" alt="${esc(name)}">` : ''}
      <span class="xslot-acts">${img ? `<button type="button" class="btn small" data-act="replace">Replace</button><button type="button" class="btn small" data-act="gallery">Library</button><button type="button" class="btn small danger" data-act="clear">Remove</button>` : `<button type="button" class="btn small primary" data-act="replace">＋ Add</button><button type="button" class="btn small" data-act="gallery">🖼️ Library</button>`}</span>
      <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp"${img ? '' : ' multiple'} hidden>
    </div>`;
  }).join('');
}
async function loadExtraFile(i, file, { source = null } = {}) {
  if (!file || !file.type.startsWith('image/')) return toast('🤔 That file isn\'t an image.', true);
  let dataUrl;
  try { ({ dataUrl } = await readImage(file)); } catch { return toast('Could not read that image.', true); }
  if (i === 0 && usesPlaceAndPerson(currentModel(), pictureSlots())) setSheet('');
  state.extras[i] = { dataUrl, source };
  renderExtraSlots();
  try {
    const { file: name } = await api('/api/images', { method: 'POST', body: { image: dataUrl } });
    if (state.extras[i]?.dataUrl === dataUrl) state.extras[i] = { file: name, dataUrl, source };
    saved.set('extras', state.extras.map(x => x?.file || null));
    syncHolds();
    renderWorkflowWarning();
    toast(`🖼️ ${pictureSlots()[i + 1]?.label || `Picture ${i + 2}`} added`);
  } catch (err) {
    state.extras[i] = null;
    renderExtraSlots();
    toast(`Image upload failed: ${err.message}`, true);
  }
}
function setExtras(files) {
  if (usesPlaceAndPerson(currentModel(), pictureSlots()) && state.extras[0]?.file !== files?.[0]) setSheet('');
  state.extras = (files || []).map(f => (f ? { file: f } : null));
  while (state.extras.length && !state.extras.at(-1)) state.extras.pop();
  saved.set('extras', state.extras.map(x => x?.file || null));
  renderExtraSlots();
  syncHolds();
}
$('#extraSlots').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  const slot = e.target.closest('.xslot');
  if (!b || !slot) return;
  const i = Number(slot.dataset.slot);
  if (b.dataset.act === 'replace') $('input[type="file"]', slot).click();
  else if (b.dataset.act === 'gallery') openImagePicker('image', { slot: i + 1 });
  else if (b.dataset.act === 'clear') { removeExtra(i); renderWorkflowWarning(); }
});
// Removing a picture from a run of optional slots moves the ones after it up, so the pictures stay numbered in
// order (the model reads them as Picture 2, 3… with no gap).
function removeExtra(i) {
  const slots = pictureSlots().slice(1);
  const files = state.extras.map(x => x?.file || null);
  let end = i;
  while (slots[i]?.optional && slots[end + 1]?.optional) end++;
  for (let k = i; k < end; k++) files[k] = files[k + 1];
  files[end] = null;
  setExtras(files);
}
// Several pictures at once (picked or dropped) fill this slot and the empty slots after it.
function loadExtraFiles(i, files) {
  const pics = [...files].filter(f => f.type.startsWith('image/'));
  const slots = pictureSlots().slice(1);
  const free = slots.map((_, k) => k).filter(k => k === i || (k > i && !state.extras[k]));
  pics.slice(0, free.length).forEach((f, n) => loadExtraFile(free[n], f));
  if (pics.length > free.length) toast(`🖼️ ${pics.length - free.length} picture${pics.length - free.length === 1 ? '' : 's'} left out: this workflow takes ${slots.length + 1} in all.`, true);
}
$('#extraSlots').addEventListener('change', e => {
  const slot = e.target.closest('.xslot');
  if (!slot || e.target.type !== 'file') return;
  loadExtraFiles(Number(slot.dataset.slot), e.target.files);
  e.target.value = '';
});
// A picture dropped on a slot lands in that slot (anywhere else on the page: the first).
$('#extraSlots').addEventListener('dragover', e => { const slot = e.target.closest('.xslot'); if (slot && hasFiles(e)) { e.preventDefault(); slot.classList.add('drag'); } });
$('#extraSlots').addEventListener('dragleave', e => e.target.closest('.xslot')?.classList.remove('drag'));
$('#extraSlots').addEventListener('drop', e => {
  const slot = e.target.closest('.xslot');
  if (!slot || !hasFiles(e)) return;
  e.preventDefault();
  e.stopPropagation();
  slot.classList.remove('drag');
  dragDepth = 0;
  $('#dropOverlay').hidden = true;
  loadExtraFiles(Number(slot.dataset.slot), e.dataTransfer.files);
});

// Drop an image anywhere on the Create page; never let the browser navigate to a dropped file.
let dragDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragenter', e => {
  if (!hasFiles(e) || !isView('create')) return;
  dragDepth++;
  $('#dropOverlay').hidden = false;
});
document.addEventListener('dragleave', e => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $('#dropOverlay').hidden = true;
});
document.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
document.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $('#dropOverlay').hidden = true;
  if (!isView('create')) return toast('Go to Create to use an image.', true);
  const files = [...e.dataTransfer.files];
  const file = files.find(f => f.type.startsWith('image/'));
  const video = files.find(isVideoFile);
  if (video) takeVideo(video, { alone: !file });
  if (file) loadImageFile(file); else if (!video) toast('🤔 That file isn\'t an image.', true);
});
// A dropped video: a motion video (character animation), unless it keeps its recipe and comes alone: then you choose.
async function takeVideo(video, { alone }) {
  const recipe = alone && await recipeOf(video);
  if (!recipe) return loadVideoFile(video);
  if (await askRecipe(recipe, { video: true }) === 'motion') loadVideoFile(video);
}
document.addEventListener('paste', e => {
  if (!isView('create') || e.target.closest?.('#assistant')) return; // (the assistant takes its own)
  const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
  if (file) { e.preventDefault(); loadImageFile(file); }
});

// ---------- create: a dropped file's recipe ----------
// A picture or video made with ComfyUI (or A1111, Forge, Civitai) keeps how it was made inside the file: its prompt,
// model, LoRAs, seed, size and sampler settings. Dropped in, its picture shows "📜 Recipe inside"; one click puts it
// all back: the model and workflow that load the same model file, the prompt word for word, the LoRAs at their
// strengths, the seed fixed, the size and length. A video with a recipe asks first (it may be a motion video instead).


// The recipe in a file, matched to your workflows (null: it has none).
async function recipeOf(file) {
  const raw = await readRecipe(file).catch(() => null);
  if (!raw) return null;
  try {
    return await api('/api/recipe', { method: 'POST', body: { ...raw, current: activeFlow()?.id || null } });
  } catch (err) {
    if (err.status !== 422) toast(`Couldn't read how it was made: ${err.message}`, true);
    return null;
  }
}

// The picture just added: its chip when it has a recipe.
async function offerRecipe(file, dataUrl) {
  const recipe = await recipeOf(file);
  if (!recipe || state.image?.dataUrl !== dataUrl) return; // (another picture since)
  recipeOffer = { recipe, dataUrl };
  $('#dzRecipe').hidden = false;
}
$('#dzRecipe').addEventListener('click', e => {
  e.stopPropagation();
  if (recipeOffer) askRecipe(recipeOffer.recipe, { picture: recipeOffer.dataUrl });
});

const loraLabel = l => `${l.name.split('/').pop().replace(/\.(safetensors|ckpt|pt|pth|bin)$/i, '')} ×${l.strength}`;

// "How this was made": what the file says, what of it comes in. Resolves to "ok", "motion" or "no".
async function askRecipe(r, { picture = null, video = false } = {}) {
  const dlg = $('#recipeDlg');
  if (dlg.open) return 'no'; // (one at a time: a second drop while it's open waits for you)
  const rows = [];
  const row = (label, html) => rows.push(`<li><b>${label}</b><span>${html}</span></li>`);
  const made = r.from === 'a1111' ? 'A1111, Forge or Civitai' : 'ComfyUI';
  $('#recipeIntro').textContent = `This ${video ? 'video' : 'picture'} was made with ${made} and keeps how: use it to make it again, or to start from there.`;
  if (r.match) row('Model', `${esc(r.match.modelName)} <span class="muted">· workflow ${esc(r.match.workflowName)}${r.match.same ? ', the one it was made with' : ''}</span>`);
  else row('Model', `<span class="warn">⚠️ ${esc(r.model || 'Its model')} isn't loaded by any of your workflows. Its prompt and size still come in; its LoRAs and settings need that model, so they stay out.</span>`);
  if (r.prompt) {
    const words = r.prompt.trim().split(/\s+/).length;
    row('Prompt', `<details><summary>${words} words, used word for word</summary><p>${esc(r.prompt)}</p></details>`);
  }
  if (r.loras.length) {
    const html = r.loras.map(l => (l.have === false ? `<span class="warn">${esc(loraLabel(l))} (not in your ComfyUI: left out)</span>` : esc(loraLabel(l)))).join(', ');
    row('LoRAs', r.match ? html : `<span class="muted">${html}</span>`);
  } else if (r.match) row('LoRAs', '<span class="muted">None</span>');
  if (r.seed != null && r.match) row('Seed', `${r.seed} <span class="muted">· kept, so it comes out the same</span>`);
  if (r.size) row('Size', `${r.size.width}×${r.size.height}`);
  else if (r.aspect) row('Shape', esc(r.aspect));
  if (r.seconds && r.video) row('Duration', `${Math.round(r.seconds)} s`);
  if (r.match) {
    const o = Object.values(r.match.overrides);
    const s = r.settings;
    const said = [s.steps != null && `${s.steps} steps`, s.cfg != null && `CFG ${s.cfg}`, s.sampler, s.scheduler].filter(Boolean).join(' · ');
    if (said) row('Settings', `${esc(said)}${o.length ? '' : ' <span class="muted">· as your workflow has them</span>'}`);
  }
  if (r.picture) row('Picture', `<img class="recipe-pic" src="/images/${encodeURIComponent(r.picture)}" alt="The picture it began from"> <span class="muted">the one it began from</span>`);
  else if (r.takesPicture) row('Picture', '<span class="muted">It began from a picture the file doesn\'t hold: add that one in step ① if you have it.</span>');
  $('#recipeList').innerHTML = rows.join('');
  $('#recipeMotion').hidden = !(video && state.models.some(m => m.motionVideo));
  dlg.returnValue = '';
  dlg.showModal();
  $('#recipeUse').focus();
  await new Promise(resolve => dlg.addEventListener('close', resolve, { once: true }));
  if (dlg.returnValue === 'ok') await useRecipe(r, { picture });
  return dlg.returnValue || 'no';
}

// Puts a recipe on Create: model and workflow, LoRAs, seed, sampler settings, the prompt, size and length.
async function useRecipe(r, { picture = null } = {}) {
  if (state.busy || state.chainActive || state.batchRun) return toast('Hold on, something is still cooking. Stop it or wait.', true);
  showView('create');
  const m = r.match;
  if (m) {
    if (state.modelId !== m.modelId) selectModel(m.modelId);
    pickWorkflow(m.modelId, m.workflowId);
    const flow = state.workflows.find(f => f.id === m.workflowId);
    if (flow?.loras) await useLoras(flow, r.loras.filter(l => l.have !== false)); // (saved before the settings, which save the same workflow)
    const patch = { ...(m.same ? Object.fromEntries(Object.keys(flow?.overrides || {}).map(k => [k, null])) : {}), ...m.overrides };
    if (flow && Object.keys(patch).length) {
      await api(`/api/workflows/${flow.id}`, { method: 'PUT', body: { overridePatch: patch } }).catch(err => toast(`Couldn't set its sampler settings: ${err.message}`, true));
      await loadWorkflows();
    }
    const fresh = state.workflows.find(f => f.id === m.workflowId);
    if (fresh && r.seed != null && fresh.seed?.inputs) await setSeed(fresh, { mode: 'fixed', value: r.seed });
    renderWorkflowPicker();
  }
  const model = currentModel();
  if (model && r.size) {
    const size = `${r.size.width}×${r.size.height}`;
    if (!sizeChoices(model, sizeShapeOf(model, size) || $('#aspect').value).includes(size)) keepOwnSize(size);
    useSizeShape(size);
  } else if (model && r.aspect && model.aspectRatios.includes(r.aspect) && $('#aspect').value !== r.aspect) {
    $('#aspect').value = r.aspect;
    $('#aspect').dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (r.seconds && r.video && !$('#durationField').hidden) {
    $('#duration').value = clampInt(Math.round(r.seconds), 1, 20);
    $('#duration').dispatchEvent(new Event('change', { bubbles: true }));
  }
  savePrefs();
  // The dropped picture only carried the recipe: it isn't the picture to start from.
  if (picture && state.image?.dataUrl === picture) setImage(null);
  if (r.picture && !currentModel()?.noImage) setImage({ file: r.picture }); // the one it began from, from your data folder
  recipeOffer = null;
  $('#dzRecipe').hidden = true;
  if (r.prompt) {
    if (!state.manual) setManual(true);
    replaceTheme(r.prompt, { focus: false });
  }
  const loras = m ? r.loras.filter(l => l.have !== false).length : 0;
  const left = m ? r.loras.filter(l => l.have === false).length : 0;
  const said = [m ? m.modelName : null, loras ? `${loras} LoRA${loras > 1 ? 's' : ''}` : null, m && r.seed != null ? `seed ${r.seed}` : null, r.prompt ? 'its prompt' : null].filter(Boolean).join(', ');
  const msg = `📜 Recipe in: ${said}.${left ? ` ${left} LoRA${left > 1 ? 's' : ''} not in your ComfyUI left out.` : ''}${m ? '' : ' Its model isn\'t one of yours, so it uses the one picked.'}`;
  toast(msg, Boolean(left || !m));
  announce(msg);
}

// ---------- create: your inputs, the motion video (character animation) ----------
// For models like Wan Animate 2: the character in the image performs the moves of this video. ComfyUI gets the file
// as it is; the Brain sees a contact sheet of its frames, so it can name the motion.

const SHEET_FRAMES = 6;
const VIDEO_EXT_MIME = { mp4: 'video/mp4', m4v: 'video/x-m4v', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska' };
const isVideoFile = f => Boolean(f) && (f.type.startsWith('video/') || /\.(mp4|m4v|webm|mov|mkv)$/i.test(f.name || ''));
const secsLabel = s => (s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s * 10) / 10}s`);

// A video element with the file loaded, ready to seek. Rejects when the browser can't decode it.
function openVideo(src) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.onloadeddata = () => resolve(v);
    v.onerror = () => reject(new Error('This browser can\'t play that video, so it can\'t be used. Convert it to MP4 (H.264) or WebM first.'));
    v.src = src;
  });
}

// Seeks and waits for the frame (or gives up after a few seconds, keeping whatever frame is there).
const seekTo = (v, t) => new Promise(resolve => {
  const done = () => { clearTimeout(timer); v.removeEventListener('seeked', done); resolve(); };
  const timer = setTimeout(done, 4000);
  v.addEventListener('seeked', done);
  v.currentTime = t;
});

// A video recorded in a browser can lack its duration until it's been read to the end.
async function videoDuration(v) {
  if (Number.isFinite(v.duration) && v.duration > 0) return v.duration;
  await seekTo(v, 1e7);
  const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : v.currentTime;
  await seekTo(v, 0);
  return d || 0;
}

// Frames taken evenly through the video, in reading order, each numbered with its time: one JPEG for the Brain.
async function contactSheet(v, seconds) {
  const ar = v.videoWidth / v.videoHeight || 1;
  const cols = ar >= 1 ? 2 : 3;
  const rows = Math.ceil(SHEET_FRAMES / cols);
  const max = 1536;
  let tw = Math.floor(max / cols);
  let th = Math.round(tw / ar);
  if (th * rows > max) { th = Math.floor(max / rows); tw = Math.round(th * ar); }
  const canvas = document.createElement('canvas');
  canvas.width = tw * cols;
  canvas.height = th * rows;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const size = Math.max(14, Math.round(Math.min(tw, th) * 0.07));
  ctx.font = `700 ${size}px sans-serif`;
  ctx.textBaseline = 'top';
  for (let i = 0; i < SHEET_FRAMES; i++) {
    const t = seconds ? Math.min(Math.max(0, seconds - 0.05), ((i + 0.5) * seconds) / SHEET_FRAMES) : 0;
    await seekTo(v, t);
    const x = (i % cols) * tw;
    const y = Math.floor(i / cols) * th;
    ctx.drawImage(v, x, y, tw, th);
    const label = `${i + 1} · ${t.toFixed(1)}s`;
    ctx.fillStyle = 'rgb(0 0 0 / 70%)';
    ctx.fillRect(x + 6, y + 6, ctx.measureText(label).width + size * 0.8, size * 1.5);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, x + 6 + size * 0.4, y + 6 + size * 0.25);
    ctx.strokeStyle = '#000';
    ctx.strokeRect(x, y, tw, th);
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}

async function uploadVideo(file, type) {
  let res;
  try {
    res = await fetch('/api/videos', { method: 'POST', headers: { 'Content-Type': type }, body: file });
  } catch (err) {
    throw new Error(friendly(err));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data.file;
}

// Reads a video, stores it and its contact sheet, and makes it the motion video. A video the browser can't decode
// (H.265 from a phone, mostly) is stored as it is for ComfyUI; the page then reads a preview the server makes with
// ffmpeg, if this computer has it.
// A Then step animates a character, so your inputs's motion video is for it.
const chainNeedsVideo = () => state.chain.steps.some(st => modelById(st.modelId)?.motionVideo);

let videoToken = null;
async function loadVideoFile(file, { quiet = false } = {}) {
  if (!currentModel()?.motionVideo && !chainNeedsVideo()) {
    const m = state.models.find(x => x.motionVideo);
    if (!m) return toast('🤔 None of your models takes a motion video.', true);
    selectModel(m.id);
    toast(`Switched to ${m.name}, which takes a motion video.`);
  }
  if (!isVideoFile(file)) return toast('🤔 That file isn\'t a video. Use MP4, WebM or MOV.', true);
  const type = (file.type && file.type !== 'application/octet-stream' ? file.type : VIDEO_EXT_MIME[(file.name.split('.').pop() || '').toLowerCase()]) || 'video/mp4';
  const token = {};
  videoToken = token;
  const url = URL.createObjectURL(file);
  const own = await openVideo(url).catch(() => null);
  const playable = Boolean(own?.videoWidth);
  if (!playable) URL.revokeObjectURL(url);
  setVideo({ url: playable ? url : null });
  try {
    const name = await uploadVideo(file, type);
    if (videoToken !== token) return;
    const prep = await api(`/api/videos/${encodeURIComponent(name)}/prepare`, { method: 'POST', body: { preview: !playable } });
    const view = playable ? own : prep.preview ? await openVideo(`/videos/${encodeURIComponent(prep.preview)}`).catch(() => null) : null;
    const seconds = view ? await videoDuration(view) : prep.info?.seconds || 0;
    const width = view?.videoWidth || prep.info?.width || null;
    const height = view?.videoHeight || prep.info?.height || null;
    const sheetUrl = view ? await contactSheet(view, seconds) : null;
    const sheet = sheetUrl ? (await api('/api/images', { method: 'POST', body: { image: sheetUrl } })).file : null;
    if (videoToken !== token) return; // replaced meanwhile
    setVideo({
      file: name, preview: prep.preview || null, sheet, seconds: Math.round(seconds * 100) / 100, frames: sheet ? SHEET_FRAMES : 0,
      width, height, ratio: width && height ? width / height : null, fps: prep.info?.fps || null, ffmpeg: prep.ffmpeg, url: playable ? url : null,
      bars: prep.info?.bars || null, ...videoPace(prep.info),
    });
    const aspect = shapeIcon() === '🕺' ? matchImageAspect() : null; // with a character, the clip takes its shape
    if (quiet) return;
    toast(`🕺 Motion video added${seconds ? ` · ${secsLabel(seconds)}` : ''}${aspect ? ` · aspect set to ${aspect} to match` : ''}${sheet ? '' : ' · no preview in this browser'}`, !sheet);
    announce(`Motion video added${seconds ? `, ${secsLabel(seconds)} long` : ''}.${aspect ? ` Aspect ratio set to ${aspect} to match it.` : ''}`);
  } catch (err) {
    if (videoToken === token) setVideo(null);
    toast(`Motion video failed: ${err.message}`, true);
  }
}

// Swaps the motion video for a copy made by ffmpeg: at 24 fps (so a fast phone video doesn't take 5× as long),
// without its black bars (crop), a part of it (trim: { start, seconds }), or smooth (its gaps filled, black flashes out).
async function videoCopy(btn, kind, part = null, { quiet = false } = {}) {
  const v = state.video;
  if (!v?.file) return;
  const label = btn?.textContent;
  if (btn) {
    btn.disabled = true;
    btn.textContent = { crop: '⏳ Cropping…', trim: '⏳ Cutting…', retime: '⏳ Making a 24 fps copy…', smooth: '⏳ Smoothing… (takes a while)' }[kind];
  }
  try {
    const r = await api(`/api/videos/${encodeURIComponent(v.file)}/${kind}`, { method: 'POST', body: kind === 'retime' ? { fps: 24 } : part || {} });
    const blob = await (await fetch(`/videos/${encodeURIComponent(r.file)}`)).blob();
    closeTrim();
    await loadVideoFile(new File([blob], `${r.file}`, { type: 'video/mp4' }), { quiet: true });
    if (quiet) return r;
    toast(kind === 'crop' ? `✂️ Now using your motion video without its black bars · aspect ${$('#aspect').value}`
      : kind === 'trim' ? `✂️ Now using ${secsLabel(r.info?.seconds || part.seconds)} of your motion video, from ${secsLabel(part.start)}`
        : kind === 'smooth' ? '✨ Now using a smooth copy of your motion video'
          : '🕺 Now using a 24 fps copy of your motion video');
    return r;
  } catch (err) {
    if (quiet) throw err;
    if ($('#trimDlg').open) $('#trimNote').textContent = `⚠️ Couldn't cut it: ${err.message}`; // a toast would be under the window
    else toast(`Couldn't make the copy: ${err.message}`, true);
  } finally {
    // (Also after it worked: the Trim window keeps its button for the next cut.)
    if (btn) {
      btn.disabled = false;
      btn.textContent = label;
    }
  }
}

// ✂️ Trim: pick the stretch of a long motion video to animate, to the frame, in its own big window: the frame at the
// playhead, a wide timeline of the video's frames with the part you pick lit between two handles you drag, and big
// buttons (one frame back / on, start here, end here, play the part). Keys: ← → one frame (Shift: a second), I start,
// O end, Space play. It starts out as long as the picked workflow animates (81 frames for some), else all of it.
// Frames count at the video's frame rate: a = first frame kept, b = the frame after the last one.
const trimFps = () => state.video?.fps || 24;
// The video's own frames that a workflow's `frames` cover (renders may take it at another rate: renderFps).
const trimFramesFor = frames => Math.round((frames * trimFps()) / (renderFps(state.video) || trimFps()));
const trimTotal = () => Math.max(1, Math.round((state.video?.seconds || 0) * trimFps()));
const clockLabel = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
const tv = () => $('#trimVideo');
let trimRaf = 0;
let trimFrame = 0; // the frame at the playhead
let trimSeekTo = null; // a seek waiting for the one before to land (dragging asks for many)

function openTrim() {
  const v = state.video;
  const src = $('#motionPreview').currentSrc || $('#motionPreview').getAttribute('src');
  if (!v?.file || !src) return;
  const total = trimTotal();
  const flow = activeFlow();
  state.trim = { a: 0, b: Math.min(total, typeof flow?.motionFrames === 'number' ? trimFramesFor(flow.motionFrames) : total) };
  $('#motionPreview').pause();
  const video = tv();
  if (video.getAttribute('src') !== src) video.src = src;
  $('#trimLine').setAttribute('aria-valuemax', String(total));
  $('#trimDlg').showModal();
  showTrimFrame(0);
  syncTrim();
  trimThumbs(src);
  $('#trimLine').focus();
}

function closeTrim() {
  cancelAnimationFrame(trimRaf);
  tv().pause();
  if ($('#trimDlg').open) $('#trimDlg').close();
  state.trim = null;
  const pv = $('#motionPreview');
  if (pv.getAttribute('src')) pv.play().catch(() => {});
}
$('#trimDlg').addEventListener('close', () => { if (state.trim) closeTrim(); });

// Puts the playhead on a frame and shows it (seeking to the middle of the frame, so the browser lands on that one).
function showTrimFrame(frame, { seek = true } = {}) {
  trimFrame = Math.min(trimTotal() - 1, Math.max(0, Math.round(frame)));
  const total = trimTotal();
  $('.trim-head').style.setProperty('--p', `${((trimFrame + 0.5) / total) * 100}%`);
  $('#trimLine').setAttribute('aria-valuenow', String(trimFrame + 1));
  $('#trimLine').setAttribute('aria-valuetext', `frame ${trimFrame + 1}, ${clockLabel(trimFrame / trimFps())}`);
  $('#trimNow').textContent = `${clockLabel(trimFrame / trimFps())} · frame ${trimFrame + 1} of ${total}`;
  if (!seek) return;
  const video = tv();
  video.pause();
  const t = (trimFrame + 0.5) / trimFps();
  if (video.seeking) trimSeekTo = t; else video.currentTime = t;
}
tv().addEventListener('seeked', () => {
  if (trimSeekTo == null) return;
  const t = trimSeekTo;
  trimSeekTo = null;
  tv().currentTime = t;
});

// The part picked: lit between its handles, the Start and End boxes, and what it adds up to.
function syncTrim({ fields = true } = {}) {
  const t = state.trim;
  if (!t) return;
  const total = trimTotal();
  const fps = trimFps();
  t.a = Math.min(total - 1, Math.max(0, Math.round(t.a)));
  t.b = Math.min(total, Math.max(t.a + 1, Math.round(t.b)));
  $('.trim-sel').style.setProperty('--a', `${(t.a / total) * 100}%`);
  $('.trim-sel').style.setProperty('--w', `${((t.b - t.a) / total) * 100}%`);
  if (fields) {
    $('#trimStart').value = (t.a / fps).toFixed(2);
    $('#trimEnd').value = (t.b / fps).toFixed(2);
  }
  const flow = activeFlow();
  const n = t.b - t.a;
  $('#trimNote').textContent = `Frames ${t.a + 1}–${t.b} · ${n} frames · ${secsLabel(n / fps)} (${clockLabel(t.a / fps)} → ${clockLabel(t.b / fps)})${typeof flow?.motionFrames === 'number' && n > trimFramesFor(flow.motionFrames) + 1 ? ` · “${flow.name}” animates the first ${trimFramesFor(flow.motionFrames)} of them` : ''}`;
  $('#trimGo').disabled = n >= total; // the whole video: nothing to cut
}

// Frames along the timeline, taken in this page from a second copy of the video (never saved).
async function trimThumbs(src) {
  const box = $('.trim-thumbs');
  if (box.dataset.src === src && box.children.length) return;
  box.dataset.src = src;
  box.replaceChildren();
  const v = await openVideo(src).catch(() => null);
  if (!v || box.dataset.src !== src) return;
  const h = 84;
  const w = Math.max(1, Math.round((h * (v.videoWidth || 16)) / (v.videoHeight || 9)));
  const n = Math.min(40, Math.max(8, Math.round(($('#trimLine').clientWidth || 800) / w)));
  for (let i = 0; i < n && box.dataset.src === src; i++) {
    await seekTo(v, ((i + 0.5) * (state.video?.seconds || v.duration || 1)) / n);
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d').drawImage(v, 0, 0, w, h);
    box.append(c);
  }
  v.removeAttribute('src');
  v.load();
}

function playTrim() {
  const t = state.trim;
  const video = tv();
  if (!t) return;
  if (!video.paused) { video.pause(); return; }
  if (trimFrame < t.a || trimFrame >= t.b - 1) video.currentTime = (t.a + 0.5) / trimFps();
  video.play().catch(() => {});
  const follow = () => {
    if (!state.trim || video.paused) { $('#trimPlay').textContent = '▶ Play part'; return; }
    const now = Math.floor(video.currentTime * trimFps() + 1e-4);
    if (now >= state.trim.b || now < state.trim.a) video.currentTime = (state.trim.a + 0.5) / trimFps(); // loop the part
    showTrimFrame(now, { seek: false });
    trimRaf = requestAnimationFrame(follow);
  };
  $('#trimPlay').textContent = '⏸ Pause';
  cancelAnimationFrame(trimRaf);
  trimRaf = requestAnimationFrame(follow);
}

const trimStep = n => showTrimFrame(trimFrame + n);
const trimMark = end => {
  const t = state.trim;
  if (end) { t.b = trimFrame + 1; if (t.a > trimFrame) t.a = trimFrame; }
  else { t.a = trimFrame; if (t.b <= trimFrame) t.b = Math.min(trimTotal(), trimFrame + 1); }
  syncTrim();
};

// The timeline: press and drag anywhere to move the playhead, or drag a handle to move the start or the end (the
// frame you're on shows above as you go).
let trimDrag = null;
const frameAtX = x => { const r = $('#trimLine').getBoundingClientRect(); return Math.floor(((x - r.left) / r.width) * trimTotal()); };
function trimDragTo(x) {
  const t = state.trim;
  const f = Math.min(trimTotal() - 1, Math.max(0, frameAtX(x)));
  if (trimDrag === 'a') { t.a = Math.min(f, t.b - 1); syncTrim(); showTrimFrame(t.a); }
  else if (trimDrag === 'b') { t.b = Math.max(f + 1, t.a + 1); syncTrim(); showTrimFrame(t.b - 1); }
  else showTrimFrame(f);
}
$('#trimLine').addEventListener('pointerdown', e => {
  if (!state.trim || e.button > 0) return;
  e.preventDefault();
  tv().pause();
  trimDrag = e.target.closest('.trim-handle')?.dataset.h || 'head';
  $('#trimLine').setPointerCapture(e.pointerId);
  $('#trimLine').focus();
  trimDragTo(e.clientX);
});
$('#trimLine').addEventListener('pointermove', e => { if (trimDrag) trimDragTo(e.clientX); });
for (const type of ['pointerup', 'pointercancel']) $('#trimLine').addEventListener(type, () => { trimDrag = null; });

$('#videoTrim').addEventListener('click', openTrim);
$('#trimBack').addEventListener('click', () => trimStep(-1));
$('#trimFwd').addEventListener('click', () => trimStep(1));
$('#trimPlay').addEventListener('click', playTrim);
$('#trimSetStart').addEventListener('click', () => trimMark(false));
$('#trimSetEnd').addEventListener('click', () => trimMark(true));
for (const [sel, key] of [['#trimStart', 'a'], ['#trimEnd', 'b']]) {
  $(sel).addEventListener('input', e => {
    if (!state.trim || e.target.value === '') return;
    state.trim[key] = Math.round(Math.max(0, Number(e.target.value) || 0) * trimFps());
    syncTrim({ fields: false });
    showTrimFrame(key === 'a' ? state.trim.a : state.trim.b - 1);
  });
  $(sel).addEventListener('change', () => syncTrim());
}
$('#trimGo').addEventListener('click', e => {
  const t = state.trim;
  videoCopy(e.currentTarget, 'trim', { start: t.a / trimFps(), seconds: (t.b - t.a) / trimFps() });
});
$('#trimCancel').addEventListener('click', closeTrim);
$('#trimClose').addEventListener('click', closeTrim);
$('#trimDlg').addEventListener('keydown', e => {
  const typing = e.target.matches('input[type="number"]');
  if (e.key === 'Enter' && typing) { e.preventDefault(); syncTrim(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); trimStep((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? Math.round(trimFps()) : 1)); }
  else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); showTrimFrame(e.key === 'Home' ? state.trim.a : state.trim.b - 1); }
  else if (e.key === ' ' && !e.target.matches('button')) { e.preventDefault(); playTrim(); }
  else if (e.key === 'i' || e.key === 'I') { e.preventDefault(); trimMark(false); }
  else if (e.key === 'o' || e.key === 'O') { e.preventDefault(); trimMark(true); }
});

function setVideo(v) {
  if (!v) videoToken = null; // taken out: one still being read in doesn't come back when it's ready
  const old = state.video;
  if (old?.url?.startsWith('blob:') && old.url !== v?.url) URL.revokeObjectURL(old.url);
  state.video = v;
  const pv = $('#motionPreview');
  const src = !v ? null : v.url || (v.preview ? `/videos/${encodeURIComponent(v.preview)}` : v.file && v.sheet ? `/videos/${encodeURIComponent(v.file)}` : null);
  if (src) {
    if (pv.getAttribute('src') !== src) pv.src = src;
    pv.play().catch(() => {});
  } else {
    pv.removeAttribute('src');
    pv.load();
  }
  $('.mz-empty').hidden = Boolean(v);
  $('.mz-preview').hidden = !v;
  $('#motionZone').setAttribute('aria-label', v ? 'Motion video added' : 'Add a motion video: drop or browse');
  $('#mzInfo').textContent = !v ? '' : v.file
    ? `🕺 ${[v.seconds ? secsLabel(v.seconds) : '', v.width && v.height ? `${v.width}×${v.height}` : '', v.fps ? `${Math.round(v.fps)} fps` : ''].filter(Boolean).join(' · ') || 'Motion video'}`
    : '⏳ Reading the video…';
  renderMotionHint();
  syncHolds();
  saved.set('video', v?.file ? { file: v.file, preview: v.preview, sheet: v.sheet, seconds: v.seconds, frames: v.frames, width: v.width, height: v.height, ratio: v.ratio, fps: v.fps, ffmpeg: v.ffmpeg, bars: v.bars || null, ...videoPace(v) } : null);
  if (!v && old) {
    const m = currentModel();
    if (m?.motionVideo && !m.aspectRatios.includes($('#aspect').value) && $('#aspect').value !== state.sizeShape) { // the video's own ratio goes with it
      fillAspect(m, closestAspect(m, ratioOf($('#aspect').value)));
      syncResolution();
    }
  }
  renderRole();
  syncNewBtn();
  if (state.chain.steps.length) renderChainEditor(); // a character step needs it
}

// How evenly a motion video's frames come and where it flashes black, as ffmpeg found (lib/videotools.js pace, flashes).
const videoPace = i => ({ uneven: Boolean(i?.uneven), steadyFps: i?.steadyFps || null, missing: i?.missing || 0, flashes: Array.isArray(i?.flashes) ? i.flashes : [] });

// The frame rate renders take the motion video at: a steady copy of a fast or uneven one (server.js, at render).
function renderFps(v) {
  if (!v?.fps || !v.ffmpeg || !(v.fps > 30 || v.uneven)) return v?.fps || null;
  return Math.max(8, Math.min(24, Math.round(v.uneven && v.steadyFps ? v.steadyFps : 24)));
}

// A motion video that visibly skips: frames missing here and there (more than a few), or a black flash.
const videoSkips = v => Boolean(v?.file) && ((v.missing || 0) >= Math.max(3, Math.round((v.seconds || 0) * (v.fps || 0) * 0.03)) || (v.flashes || []).length > 0);

// Under the motion video: how it's used, or what to know about this one (no preview here, a high or uneven frame rate,
// skips).
function renderMotionHint() {
  const v = state.video;
  const hint = $('#motionHint');
  const parts = [];
  if (v?.file && !v.sheet) {
    parts.push(`🙈 This browser can't show this video (H.265 from a phone, probably), so the Brain can't see the moves: describe them in the theme. ComfyUI still uses it as it is.${v.ffmpeg === false ? ' With ffmpeg installed, Prompt Maker makes a preview.' : ''}`);
  }
  const img = state.image?.ratio;
  if (v?.ratio && img && ratioDist(v.ratio, img) > 0.2 && currentModel()?.motionVideo) {
    parts.push(`📐 Your character is ${img < v.ratio ? 'taller' : 'wider'} than the video. Wan Animate 2 makes the clip in your character's shape, so the video's ${img < v.ratio ? 'sides are' : 'top and bottom are'} cropped at the center: keep the moves near the middle, or use a character image in the video's shape.`);
  }
  if (v?.bars) {
    parts.push(`⬛ Black bars: the picture is ${v.bars.width}×${v.bars.height} inside a ${v.width}×${v.height} frame. Wan Animate 2 would take the bars as part of the video, and its shape too.`);
  }
  if (v?.fps > 30) {
    parts.push(v.ffmpeg
      ? `🎞 ${Math.round(v.fps)} fps: renders use a 24 fps copy, so the moves keep their speed and it takes less time.`
      : `⚠️ ${Math.round(v.fps)} fps: Wan Animate 2 uses every frame, so the moves play ${Math.round((v.fps / 24) * 10) / 10}× too fast. With ffmpeg installed, Prompt Maker renders from a 24 fps copy.`);
  } else if (v?.uneven) { // only ffmpeg can tell, so a copy can be made
    parts.push(`🎞 Its frame rate changes as it plays (phones and screen recorders do that), which would make the moves speed up and slow down: renders use a steady ${renderFps(v)} fps copy, the rate it keeps up all through.`);
  }
  if (videoSkips(v)) {
    const flash = (v.flashes || []).length;
    parts.push(`⚠️ It skips: ${[v.missing ? `${v.missing} frames are missing` : '', flash ? `it flashes black at ${secsLabel(v.flashes[0].at)}${flash > 1 ? ` (and ${flash - 1} more times)` : ''}` : ''].filter(Boolean).join(' and ')}. The clip would skip with it. ✨ Smooth it fills in the gaps${flash ? ' and takes out the black' : ''} (a few seconds for each second of video).`);
  }
  hint.innerHTML = parts.length ? parts.map(esc).join(' ') : 'The clip is as long as this video. Its frames are used one for one, so a 16–24 fps video moves naturally.';
  if (v?.file && v.ffmpeg === false && state.services?.ffmpeg?.supported !== false) { // one click sets it up, and the video is looked at again
    hint.insertAdjacentHTML('beforeend', ' <button type="button" class="chip-btn" id="videoFfmpeg">⬇ Set up ffmpeg</button>');
    $('#videoFfmpeg').addEventListener('click', () => openFfmpegSetup());
  }
  if (v?.bars && v.ffmpeg) {
    hint.insertAdjacentHTML('beforeend', ' <button type="button" class="chip-btn" id="videoCrop">✂️ Crop the bars</button>');
    $('#videoCrop').addEventListener('click', e => videoCopy(e.currentTarget, 'crop'));
  }
  if (videoSkips(v) && v.ffmpeg) {
    hint.insertAdjacentHTML('beforeend', ' <button type="button" class="chip-btn" id="videoSmooth">✨ Smooth it</button>');
    $('#videoSmooth').addEventListener('click', e => videoCopy(e.currentTarget, 'smooth'));
  }
  $('#videoTrim').hidden = !(v?.file && v.ffmpeg && v.seconds > 1); // cutting needs ffmpeg
}

// The motion video as the server stores it with a take (null while it's still uploading).
const videoForRequest = () => {
  const v = state.video;
  return v?.file ? { file: v.file, preview: v.preview || undefined, sheet: v.sheet, seconds: v.seconds, frames: v.frames, width: v.width, height: v.height, fps: v.fps || undefined } : null;
};

// A take's motion video put back on Create (from Saved prompts, or after a reload). What ffmpeg says about it (black bars,
// frame rate) isn't kept with the take, so it's asked again.
function restoreVideo(v) {
  setVideo(v?.file ? { ...v, ratio: v.width && v.height ? v.width / v.height : null } : null);
  if (v?.file && v.bars === undefined) {
    api(`/api/videos/${encodeURIComponent(v.file)}/prepare`, { method: 'POST', body: { preview: false } }).then(prep => {
      if (state.video?.file !== v.file) return;
      setVideo({ ...state.video, bars: prep.info?.bars || null, ...videoPace(prep.info), fps: state.video.fps || prep.info?.fps || null, ffmpeg: prep.ffmpeg });
    }).catch(() => {});
  }
}

const mz = $('#motionZone');
mz.addEventListener('click', e => { if (!state.video && !e.target.closest('button')) $('#videoInput').click(); });
mz.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target === mz && !state.video) { e.preventDefault(); $('#videoInput').click(); }
});
$('#videoInput').addEventListener('change', e => { loadVideoFile(e.target.files[0]); e.target.value = ''; });
$('#videoReplace').addEventListener('click', () => $('#videoInput').click());
$('#videoClear').addEventListener('click', () => { setVideo(null); mz.focus(); });
$('#motionPreview').addEventListener('error', () => {
  if (state.video?.file && !state.video.url) { setVideo(null); toast('The motion video is gone from the data folder. Add it again.', true); }
});

// ---------- create: your inputs, an image from the Library ----------
// Any image you've rendered can be the input image: it's linked back to its render, and ComfyUI gets the original.

// kind 'video' picks a motion video instead (any video you rendered).
const picker = { model: '', items: [], kind: 'image', slot: 0 };

async function openImagePicker(kind = 'image', { slot = 0 } = {}) {
  const all = await api('/api/history').catch(() => null);
  if (all) state.history = all;
  picker.kind = kind === 'video' ? 'video' : 'image';
  picker.slot = slot;
  picker.items = galleryItems().filter(it => it.file.kind === picker.kind);
  $('#imgPickTitle').textContent = picker.kind === 'video' ? 'Pick a motion video from your Library' : 'Pick an image from your Library';
  renderImagePicker();
  $('#imgPick').showModal();
  ($('#imgPickGrid .ip-tile') || $('#imgPickClose')).focus();
}

function renderImagePicker() {
  const items = picker.items;
  const models = [...new Map(items.map(renderModelOf).map(m => [m.id, m.name])).entries()];
  if (picker.model && !models.some(([id]) => id === picker.model)) picker.model = '';
  $('#imgPickModels').innerHTML = models.length > 1
    ? [['', 'All models'], ...models].map(([id, name]) => `<button type="button" class="chip-btn" data-id="${esc(id)}" aria-pressed="${picker.model === id}">${esc(name)}</button>`).join('')
    : '';
  const shown = items.filter(it => !picker.model || renderModelOf(it).id === picker.model);
  $('#imgPickGrid').innerHTML = shown.length
    ? shown.map(it => `<div class="ip-cell"><button type="button" class="ip-tile" data-n="${items.indexOf(it)}" style="--m:${modelColor(renderModelOf(it))}" aria-label="Use ${esc(it.entry.theme || `this ${picker.kind}`)} (${esc(renderModelOf(it).name)}${it.render.seed != null ? `, seed ${it.render.seed}` : ''})">${picker.kind === 'video' ? `<video src="/renders/${encodeURIComponent(it.file.file)}#t=0.1" muted preload="metadata" playsinline></video>` : `<img src="/renders/${encodeURIComponent(it.file.file)}" alt="" loading="lazy">`}<span class="ip-cap">${esc(it.entry.theme || 'From an image')}</span>${ratingOf(it.render) ? `<span class="ip-stars" aria-label="${esc(RATINGS[ratingOf(it.render)])}">${starsOf(ratingOf(it.render))}</span>` : ''}</button>${picker.kind === 'video' ? '' : `<button type="button" class="ip-zoom" data-n="${items.indexOf(it)}" title="Look closer" aria-label="Look closer at ${esc(it.entry.theme || 'this image')}">🔍</button>`}</div>`).join('')
    : `<p class="muted">${items.length ? `No ${picker.kind}s from this model yet.` : `No ${picker.kind} renders yet. Render a take with ComfyUI and it shows up here.`}</p>`;
}

async function useRenderAsImage(it, slot = picker.slot) {
  try {
    const blob = await (await fetch(`/renders/${encodeURIComponent(it.file.file)}`)).blob();
    const source = { entryId: it.entry.id, index: it.index, renderId: it.render.id, file: it.file.file, modelName: renderModelOf(it).name, seed: it.render.seed ?? null };
    if (slot > 0) return loadExtraFile(slot - 1, new File([blob], it.file.name || it.file.file, { type: blob.type || 'image/png' }), { source });
    await loadImageFile(new File([blob], it.file.name || it.file.file, { type: blob.type || 'image/png' }), { source });
  } catch (err) {
    toast(`Couldn't use that image: ${err.message}`, true);
  }
}

for (const id of ['#dzGallery', '#imageGallery']) $(id).addEventListener('click', () => openImagePicker('image', { slot: 0 }));
for (const id of ['#mzGallery', '#videoGallery']) $(id).addEventListener('click', () => openImagePicker('video'));

// A rendered video as the motion video (stored as its own copy, so deleting the render doesn't take it away).
async function useRenderAsVideo(it) {
  try {
    toast('⏳ Getting that video…');
    const blob = await (await fetch(`/renders/${encodeURIComponent(it.file.file)}`)).blob();
    await loadVideoFile(new File([blob], it.file.name || it.file.file, { type: blob.type || 'video/mp4' }));
  } catch (err) {
    toast(`Couldn't use that video: ${err.message}`, true);
  }
}
$('#imgPickClose').addEventListener('click', () => $('#imgPick').close());
$('#imgPickModels').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  picker.model = b.dataset.id;
  renderImagePicker();
});
$('#imgPickGrid').addEventListener('click', e => {
  const z = e.target.closest('.ip-zoom');
  if (z) {
    const it = picker.items[Number(z.dataset.n)];
    return openImageView(`/renders/${encodeURIComponent(it.file.file)}`, () => { $('#imgPick').close(); useRenderAsImage(it); });
  }
  const b = e.target.closest('.ip-tile');
  if (!b) return;
  $('#imgPick').close();
  const it = picker.items[Number(b.dataset.n)];
  if (picker.kind === 'video') useRenderAsVideo(it); else useRenderAsImage(it);
});

// Thumbnail size in the picker: drag the 🔍 slider; it's remembered.
const setPickSize = px => $('#imgPick').style.setProperty('--ip-size', `${px}px`);
try { const v = Number(localStorage.getItem('imgPickSize')); if (v) { $('#imgPickSize').value = v; setPickSize(v); } } catch {}
$('#imgPickSize').addEventListener('input', e => {
  setPickSize(e.target.value);
  try { localStorage.setItem('imgPickSize', e.target.value); } catch {}
});

// A plain full-screen viewer for one image (your inputs's image, a picker tile). Click the image for actual size.
let ivUse = null;
function openImageView(src, onUse = null) {
  ivUse = onUse;
  $('#ivImg').src = src;
  $('#ivStage').classList.remove('actual');
  $('#ivUse').hidden = !onUse;
  $('#imgView').showModal();
  $('#ivClose').focus();
}
$('#ivStage').addEventListener('click', e => {
  if (e.target.id !== 'ivImg') return $('#imgView').close();
  const st = $('#ivStage'), img = e.target;
  const r = img.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  st.classList.toggle('actual');
  if (st.classList.contains('actual')) { // keep the spot you clicked under the pointer
    st.scrollLeft = fx * img.offsetWidth - st.clientWidth / 2;
    st.scrollTop = fy * img.offsetHeight - st.clientHeight / 2;
  }
});
$('#ivClose').addEventListener('click', () => $('#imgView').close());
$('#ivUse').addEventListener('click', () => { $('#imgView').close(); ivUse?.(); });
$('#imageZoom').addEventListener('click', () => { if ($('#imagePreview').src) openImageView($('#imagePreview').src); });

// ---------- create: takes (results) ----------

const REFINE_CHIPS = {
  common: [['✂️', 'Shorter'], ['🔍', 'More detailed'], ['🎞️', 'More cinematic'], ['📸', 'More natural & candid'], ['💡', 'Different lighting'], ['📐', 'Different camera angle']],
  video: [['⚡', 'More dynamic motion'], ['🐢', 'Calmer, slower motion'], ['🚁', 'Add camera movement']],
  // Character animation: the motion video sets the moves, so the changes are about the place and the look.
  character: [['🏙️', 'A different setting'], ['👗', 'A different outfit'], ['🎨', 'A different style']],
};

function errorTitle(msg) {
  if (/reach ComfyUI/i.test(msg)) return ['🔌', 'Can\'t reach ComfyUI'];
  if (/ComfyUI failed|ComfyUI reported|ComfyUI finished/i.test(msg)) return ['🎨', 'ComfyUI hit a problem'];
  if (/needs an input image/i.test(msg)) return ['🖼️', 'This workflow needs an image'];
  if (/reach LM Studio|not reachable/i.test(msg)) return ['🔌', 'Can\'t reach LM Studio'];
  if (/stopped responding/i.test(msg)) return ['🔌', 'LM Studio dropped out mid-answer'];
  if (/Prompt Maker server/i.test(msg)) return ['🔌', 'Lost the app server'];
  if (/can't see images|text-only/i.test(msg)) return ['🙈', 'This Brain can\'t see images'];
  if (/ran out of room|token limit|thinking/i.test(msg)) return ['🧠', 'The Brain ran out of room'];
  if (/needs about [\d,]+ tokens and /.test(msg)) return ['🧠', 'Too much for this Brain'];
  if (/No Brain selected/i.test(msg)) return ['🧠', 'No Brain selected'];
  if (/in ComfyUI yet/i.test(msg)) return ['⬇', /needs a file /.test(msg) ? 'A file to get first' : 'A few files to get first'];
  if (/needs a newer ComfyUI/i.test(msg)) return ['⬆', 'ComfyUI needs an update'];
  if (/node packs?, which/i.test(msg)) return ['⬇', 'A node pack to add first'];
  return ['⚠️', 'That didn\'t work'];
}

function showError(msg) {
  const card = $('#stageError');
  if (!msg) { card.hidden = true; card.innerHTML = ''; card.dataset.comfyDown = ''; return; }
  if (isView('create')) { setCreateWorkspace('results'); showStageTab('takes'); }
  const [ico, title] = errorTitle(msg);
  const canStart = /reach LM Studio|stopped responding/i.test(msg);
  const comfyDown = /reach ComfyUI/i.test(msg);
  const canStartComfy = comfyDown && state.comfy?.local !== false; // one on another computer can't be started from here
  const filesToGet = /in ComfyUI yet/i.test(msg) && /Model files/.test(msg); // the model's files: ⬇ Model files gets them
  const comfyOld = /needs a newer ComfyUI/i.test(msg) && state.comfy?.local !== false; // the nodes come with a newer ComfyUI
  const packToAdd = state.comfy?.local !== false && /node packs?, which/i.test(msg) ? /Click ⬇ Install ([\w.-]+)/.exec(msg)?.[1] : ''; // a pack the workflow names
  // Too much for the Brain: one click gives it more room, or moves to a Brain that has it, and writes again.
  const need = Number(/needs about ([\d,]+) tokens and /.exec(msg)?.[1].replace(/,/g, '')) || 0;
  const brain = need ? llmById(state.settings?.llmModel) : null;
  const roomFor = l => ROOM_SIZES.find(r => r >= (need + 1000) * 1.15) || l.context;
  const growTo = brain && /Give it more room/.test(msg) && brain.context ? Math.min(roomFor(brain), brain.context) : 0;
  const bigger = need ? state.llms.find(l => l.id !== brain?.id && !l.cloud && (l.context || 0) >= (need + 1000) * 1.15 && (!state.image || l.vision !== false)) : null;
  // ComfyUI's own words (which step, the raw error) go under Details; what to do about it comes first.
  const step = /^ComfyUI failed at #\S+ ([^:]+): /.exec(msg)?.[1];
  const body = step
    ? `<p>ComfyUI stopped while working on the step “${esc(step.trim())}”. Often it ran out of memory, or a model file or setting in the workflow is wrong. Render again, or open the workflow in ComfyUI to check it.</p><details class="e-details"><summary>Details</summary><p>${esc(msg)}</p></details>`
    : `<p>${esc(msg)}</p>`;
  card.innerHTML = `<span class="e-ico" aria-hidden="true">${ico}</span><div><b>${esc(title)}</b>${body}${filesToGet ? '<button type="button" class="btn small primary e-files">⬇ Get the files</button>' : ''}${comfyOld ? '<button type="button" class="btn small primary e-update">⬆ Update ComfyUI</button>' : ''}${packToAdd ? `<button type="button" class="btn small primary e-pack" data-pack="${esc(packToAdd)}">⬇ Install ${esc(packToAdd)}</button>` : ''}${growTo ? `<button type="button" class="btn small primary e-room">🧠 Give it room for ${roomLabel(growTo)} and write again</button>` : ''}${bigger ? `<button type="button" class="btn small${growTo ? '' : ' primary'} e-brain" data-id="${esc(bigger.id)}">🔁 Write it with ${esc(bigger.name)}</button>` : ''}${canStart ? '<button type="button" class="btn small primary e-start">▶ Start LM Studio server</button>' : ''}${canStartComfy ? '<button type="button" class="btn small primary e-comfy">▶ Start ComfyUI</button>' : ''}</div><button type="button" class="icon-btn x" aria-label="Dismiss error">✕</button>`;
  card.hidden = false;
  card.dataset.comfyDown = comfyDown ? '1' : '';
  card.style.setProperty('--eh', `${card.offsetHeight + (parseFloat(getComputedStyle(card.parentElement).rowGap) || 0)}px`);
  $('.x', card).addEventListener('click', () => showError(''));
  $('.e-start', card)?.addEventListener('click', e => startLmStudio(e.currentTarget));
  $('.e-room', card)?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = `⏳ Loading ${brain.name} again with more room…`;
    try {
      const { llm } = await api('/api/lmstudio/room', { method: 'POST', body: { model: brain.id, contextLength: growTo } });
      Object.assign(brain, llm);
    } catch (err) {
      if (btn.isConnected) { btn.disabled = false; btn.textContent = `🧠 Give it room for ${roomLabel(growTo)} and write again`; }
      return toast(err.message, true);
    }
    showError('');
    $('#generateBtn').click();
  });
  $('.e-brain', card)?.addEventListener('click', async e => {
    await setBrain(e.currentTarget.dataset.id);
    showError('');
    $('#generateBtn').click();
  });
  $('.e-files', card)?.addEventListener('click', () => openModelFiles({ modelId: state.modelId }));
  $('.e-update', card)?.addEventListener('click', e => updateComfyUi(e.currentTarget));
  $('.e-pack', card)?.addEventListener('click', e => installNodePack(e.currentTarget, e.currentTarget.dataset.pack));
  $('.e-comfy', card)?.addEventListener('click', e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '⏳ Starting ComfyUI… (up to a minute)';
    startComfyUi().finally(() => { if (btn.isConnected) { btn.disabled = false; btn.textContent = '▶ Start ComfyUI'; } }); // still here: it didn't come up
  });
  announce(`${title}. ${msg}`);
  if (!isView('create')) { toast(`${ico} ${title}`, true); return; }
  const r = card.getBoundingClientRect();
  if (r.top < 160 || r.bottom > innerHeight) card.scrollIntoView({ block: 'start', behavior: scrollMode() });
}

function renderStageHead(entry, { running = false, totalSecs } = {}) {
  const head = $('#stageHead');
  if (!entry) { head.hidden = true; return; }
  const m = modelById(entry.modelId);
  const brainTags = entry.manual ? [] : [`${entry.length} length`, `🎲 ${imaginationWord(Number(entry.temperature))}`]; // no Brain wrote your own prompt
  const tags = [entry.aspectRatio, entry.resolution, entry.duration, ...brainTags]
    .filter(Boolean).map(t => `<span class="tag">${esc(t)}</span>`).join('');
  const via = entry.manual ? '' : entry.llmName || state.llms.find(l => l.id === entry.llmModel)?.name || entry.llmModel;
  // While writing, the buttons show greyed out, so the takes under them don't move down when they're done.
  const takes = running ? state.cards.length : entry.variations?.length || 0;
  const off = running ? ' disabled' : '';
  head.style.setProperty('--m', m ? modelColor(m) : 'var(--hot)');
  head.innerHTML = `<span class="tag model">${kindIcon(entry.modelKind)} ${esc(entry.modelName)}</span>${entry.batch ? `<span class="tag batch" title="From the batch “${esc(entry.batch)}”">🎞 ${esc(entry.batch)}</span>` : ''}${entry.source ? `<button type="button" class="tag src-link" id="srcLink" title="Open the take this came from">⬑ from ${esc(takeLabel(entry.source))}</button>` : ''}${tags}
    ${entry.fixed ? `<span class="via">🔒 ${esc(entry.modelName)}'s own prompt, word for word</span>` : entry.manual ? '<span class="via">✍️ your own prompt, word for word</span>' : via ? `<span class="via">${running ? 'rolling on' : 'written by'} ${esc(via)}${totalSecs ? ` in ${totalSecs.toFixed(1)}s` : ''}</span>` : ''}
    ${takes > 1 && (running || entry.id) && state.workflows.length ? `<button type="button" class="btn small" id="renderAllBtn"${off}>🎨 Render all ${takes}</button>` : ''}
    ${takes > 1 ? `<button type="button" class="btn small" id="copyAllBtn"${off}>📋 Copy all ${takes} takes</button>` : ''}
    ${takes > 1 && (running || entry.id) ? `<button type="button" class="btn small danger" id="deleteAllTakesBtn" title="Deletes this whole set for good: all ${takes} takes, their renders, picture and videos, here and in ComfyUI. You get 8 seconds to undo"${off}>🗑 Delete all ${takes} takes</button>` : ''}
    ${entry.id && !entry.manual && m && !entry.chain ? `<button type="button" class="btn small" id="addTakeBtn" title="One more take for this set, written from the same idea, picture and settings, different from the ones here"${off}>＋ Add a take</button>` : ''}
    ${takes > 1 && entry.id && state.workflows.length ? '<div id="sharedRender" class="shared-render"></div>' : ''}
    ${takes > 1 && (running || entry.id) && m && !m.fixedPrompt ? `<form class="refine refine-all" id="refineAllForm"><span class="ra-label" aria-hidden="true">🔁 All ${takes} takes</span><input spellcheck="true" placeholder="Tweak them all at once… e.g. make it golden hour" aria-label="What should change in all ${takes} takes?"><button type="submit" title="Refine every take (Enter)" aria-label="Refine all ${takes} takes">➜</button></form>` : ''}`;
  head.hidden = false;
  renderSharedBar(entry, running);
  $('#refineAllForm')?.addEventListener('submit', e => {
    e.preventDefault();
    const input = $('input', e.currentTarget);
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    tweakWhenFree(e.currentTarget, () => refineAll(text).then(ok => { if (ok) input.value = ''; }));
  });
  $('#addTakeBtn')?.addEventListener('click', addTake);
  $('#deleteAllTakesBtn')?.addEventListener('click', e => deleteAllTakes(entry, e.currentTarget));
  $('#srcLink')?.addEventListener('click', () => openSource(entry.source));
  $('#renderAllBtn')?.addEventListener('click', () => state.cards.forEach(c => { if (c.rb && !c.interrupted) startRender(c); }));
  $('#copyAllBtn')?.addEventListener('click', e => copyText(takesText(state.cards.filter(c => !c.interrupted).map(c => $('.prompt-text', c.el).value.trim())), e.currentTarget));
}

// Shared controls reuse the take editor, with explicit field changes sent only to selected takes.
let sharedRenderState = null;
function renderSharedBar(entry, running) {
  const host = $('#sharedRender');
  if (!host) return;
  if (sharedRenderState?.entry !== entry) sharedRenderState = { entry, selected: new Set(entry.variations.map((_, i) => i)), open: false };
  const group = sharedRenderState;
  host.innerHTML = `<div class="shared-render-head"><button type="button" class="btn small shared-toggle" aria-expanded="${group.open}">${group.open ? '▾' : '▸'} Render selected takes</button><span class="small muted">Takes</span>${entry.variations.map((_, i) => `<button type="button" class="chip-btn shared-take" data-index="${i}" aria-label="Select take ${i + 1}" aria-pressed="${group.selected.has(i)}">${i + 1}</button>`).join('')}</div><div class="shared-render-body"${group.open ? '' : ' hidden'}></div>`;
  host.inert = running;
  $('.shared-toggle', host).onclick = () => { group.open = !group.open; renderSharedBar(entry, running); };
  $$('.shared-take', host).forEach(b => b.onclick = () => {
    const i = Number(b.dataset.index);
    if (group.selected.has(i)) group.selected.delete(i); else group.selected.add(i);
    renderSharedBar(entry, running);
  });
  if (!group.open) return;
  const body = $('.shared-render-body', host);
  const targets = () => state.cards.filter(c => group.selected.has(c.index) && c.rb && !c.interrupted);
  const first = targets()[0];
  if (!first) { body.innerHTML = '<p class="muted small">Select a take above to change its render settings.</p>'; return; }
  const card = { model: first.model, el: body, rb: structuredClone(first.rb), shared: true };
  card.rb.panelOpen = true;
  body.innerHTML = `<p class="muted small">Showing Take ${first.index + 1}’s settings. Each change applies to all selected takes; their other settings stay as they are.</p><div class="render-bar"><span class="rb-title">🎨 Render</span><select class="rb-wf" aria-label="Workflow for selected takes">${renderFlowOptions(first.model, card.rb.workflowId, entry)}</select><button type="button" class="chip-btn" data-workflow-help aria-haspopup="dialog">Help</button><div class="seg rb-count" role="radiogroup" aria-label="Renders per selected take">${[1, 2, 3, 4].map(n => `<button type="button" role="radio" data-value="${n}">×${n}</button>`).join('')}</div><button type="button" class="btn small primary rb-go">▶ Render selected (${targets().length})</button><div class="rb-panel" aria-label="Selected takes’ settings"></div></div>`;
  card.changed = change => {
    for (const target of targets()) {
      if (change.reset) target.rb.size = target.rb.seed = target.rb.overrides = target.rb.loras = null;
      else if (change.param) {
        target.rb.overrides = { ...(target.rb.overrides ?? change.defaults ?? {}), [change.param]: change.value };
      } else if (change.sizeKeys) {
        const size = takeRenderSize(target);
        target.rb.size = { ...size, ...Object.fromEntries(change.sizeKeys.map(key => [key, card.rb.size[key]])) };
      } else if (change.lora) {
        const { section, key, value } = change.lora;
        target.rb.loras ??= { tweaks: {}, added: {} };
        target.rb.loras[section][key] = { ...target.rb.loras[section][key], ...structuredClone(value) };
      } else target.rb[change.field] = structuredClone(card.rb[change.field]);
      updateSettingsLine(target);
      updateSeedChip(target);
      setActive($('.rb-count', target.el), target.rb.count);
      if (target.rb.panelOpen) renderTakePanel(target);
    }
  };
  setActive($('.rb-count', body), card.rb.count);
  $('.rb-count', body).onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    card.rb.count = Number(b.dataset.value);
    setActive($('.rb-count', body), card.rb.count);
    card.changed({ field: 'count' });
  };
  $('.rb-wf', body).onchange = e => {
    for (const target of targets()) setTakeWorkflow(target, e.target.value);
    renderSharedBar(entry, running);
  };
  $('.rb-go', body).onclick = () => targets().forEach(c => startRender(c));
  const mixedWorkflows = targets().some(c => c.rb.workflowId !== card.rb.workflowId);
  if (mixedWorkflows) {
    $('[data-workflow-help]', body).disabled = true;
    const select = $('.rb-wf', body);
    select.insertAdjacentHTML('afterbegin', '<option value="" disabled selected>Choose a shared workflow…</option>');
    $('.rb-panel', body).innerHTML = '<p class="muted small">These takes use different workflows. Choose a workflow above to edit their settings together, or render them with their current settings.</p>';
  } else renderTakePanel(card);
}

// ---------- rendering now (top bar) ----------
// Every render still going, from any take (also ones that left the stage, another tab, or before a reload): its
// progress, Open to bring its take back with live tiles, and ✕ Cancel. The pill shows only while something renders.

let rendersNow = [];

async function pollRenders() {
  clearTimeout(pollRenders.timer);
  const open = !$('#rendersPanel').hidden || reelLive(); // live pictures only where they show
  const before = rendersNow;
  rendersNow = await api(`/api/renders${open ? '?previews' : ''}`).catch(() => rendersNow);
  drawRenders();
  // A render finished (or a job ended): its entry, fresh, for Your renders, its takes and the Library.
  // (Runs this page follows bring their renders in themselves.)
  const followed = new Set([...state.renderRuns].map(r => r.runId));
  const moved = new Set(before.filter(j => !followed.has(j.runId) && !rendersNow.some(n => n.runId === j.runId && n.finished === j.finished)).map(j => j.historyId));
  for (const j of rendersNow) if (!sessionCache.has(j.historyId) && state.entry?.id !== j.historyId) moved.add(j.historyId);
  renderReel();
  await Promise.all([...moved].map(refreshSessionEntry));
  pollRenders.timer = setTimeout(pollRenders, rendersNow.length ? (open ? 1000 : 2000) : 5000);
}

function rendersLeft() {
  return rendersNow.reduce((n, j) => n + Math.max(0, j.count - j.finished), 0);
}

function drawRenders() {
  renderCreationProgress();
  const btn = $('#rendersBtn');
  btn.hidden = !rendersNow.length;
  if (!rendersNow.length) showRendersPanel(false);
  $('#rendersCount').textContent = rendersLeft();
  btn.setAttribute('aria-label', `${rendersLeft()} rendering: show them`);
  const list = $('#rendersList');
  // Rows are kept (and only their numbers updated), so a click never lands on a row being redrawn.
  const keep = new Set(rendersNow.map(j => j.runId));
  $$('.rp-row', list).forEach(li => { if (!keep.has(li.dataset.run)) li.remove(); });
  for (const j of rendersNow) {
    let li = $(`.rp-row[data-run="${CSS.escape(j.runId)}"]`, list);
    if (!li) {
      li = document.createElement('li');
      li.className = 'rp-row';
      li.dataset.run = j.runId;
      li.style.setProperty('--m', modelColor(modelById(j.modelId) || { id: j.modelId }));
      li.innerHTML = `<div class="rp-thumb" style="--ar:${ASPECT_CSS(j.aspectRatio)}"><span aria-hidden="true">🎨</span></div>
        <div class="rp-main"><b class="rp-theme"></b><span class="rp-what"></span><span class="rp-stage"></span><div class="rp-bar"><i></i></div></div>
        <div class="rp-acts"><button type="button" class="btn small" data-rp="open">Open</button><button type="button" class="btn small danger" data-rp="cancel">✕ Cancel</button></div>`;
      list.append(li);
    }
    $('.rp-theme', li).textContent = j.theme || 'From an image';
    $('.rp-what', li).textContent = `${j.modelName} · ${j.workflowName}`;
    $('.rp-stage', li).textContent = [j.count > 1 ? `Render ${Math.min(j.count, j.finished + 1)} of ${j.count}` : '', j.pct != null ? `${j.pct}%` : '', j.stage].filter(Boolean).join(' · ');
    $('.rp-bar i', li).style.width = `${j.pct ?? 0}%`;
    if (j.preview) {
      const thumb = $('.rp-thumb', li);
      let img = $('img', thumb);
      if (!img) { thumb.textContent = ''; img = Object.assign(document.createElement('img'), { alt: '' }); thumb.append(img); }
      if (img.getAttribute('src') !== j.preview) img.src = j.preview;
    }
    if (li.classList.contains('cancelling')) $('.rp-stage', li).textContent = 'Cancelling…';
  }
}

function showRendersPanel(show) {
  const panel = $('#rendersPanel');
  if (panel.hidden === !show) return;
  panel.hidden = !show;
  $('#rendersBtn').setAttribute('aria-expanded', String(show));
  if (show) pollRenders(); // with previews
}

$('#rendersBtn').addEventListener('click', () => showRendersPanel($('#rendersPanel').hidden));
document.addEventListener('click', e => { if (!e.target.closest('.rp-wrap')) showRendersPanel(false); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#rendersPanel').hidden) { e.stopPropagation(); showRendersPanel(false); $('#rendersBtn').focus(); }
}, true);
$('#rendersList').addEventListener('click', async e => {
  const b = e.target.closest('[data-rp]');
  if (!b) return;
  const li = b.closest('.rp-row');
  const job = rendersNow.find(j => j.runId === li.dataset.run);
  if (!job) return;
  if (b.dataset.rp === 'cancel') {
    li.classList.add('cancelling');
    b.disabled = true;
    $('.rp-stage', li).textContent = 'Cancelling…';
    await api(`/api/runs/${job.runId}/cancel`, { method: 'POST' }).catch(err => toast(err.message, true));
    return pollRenders();
  }
  showRendersPanel(false);
  if (state.entry?.id === job.historyId) { showView('create'); setCreateWorkspace('results', { focus: true }); return; }
  if (state.busy || state.chainActive) return toast('Hold on, something is still cooking. Stop it or wait.', true);
  const entry = await api(`/api/history/${job.historyId}`).catch(() => null);
  if (!entry) return toast('That take is no longer in Saved prompts.', true);
  await openEntry(entry);
});
$('#rendersCancelAll').addEventListener('click', e => confirmClick(e.currentTarget, 'Sure?', async () => {
  await Promise.all(rendersNow.map(j => api(`/api/runs/${j.runId}/cancel`, { method: 'POST' }).catch(() => {})));
  toast('■ Cancelling every render');
  pollRenders();
}));

// ---------- create: your renders ----------
// Every render ever made, in one box above the takes: the ones still going (live, with their progress and ✕ Cancel)
// first, then the finished ones, newest first, to compare, rate and open. Filters narrow it down: images or videos,
// this session, a rating, a model, words of the prompt. The box keeps the height you drag it to and scrolls inside,
// so the takes below stay put as renders arrive; ⛶ Full screen gives it the whole window, and 🔍 sizes the pictures,
// up to one filling the box.

// How good a render is. Renders saved before ratings had a ♥ favorite instead: it counts as excellent.
const RATINGS = ['Not rated', 'Pretty good', 'Very good', 'Excellent'];
const ratingOf = r => r?.rating || (r?.favorite ? 3 : 0);
const starsOf = n => '★'.repeat(n);

async function rateRender(entry, render, rating) {
  const updated = await api(`/api/history/${entry.id}/renders/${render.id}`, { method: 'PATCH', body: { rating } });
  forgetRender(updated); // every copy of the entry gets the new rating
  return updated.variations.flatMap(v => v.renders || []).find(r => r.id === render.id) || render;
}

// Three stars to rate a render with: click one to rate, click the lit one again to take the rating off.
function rateBarHtml(rating, label = 'this render') {
  return `<div class="rate-bar" role="group" aria-label="Rate ${esc(label)}">${[1, 2, 3].map(n => `<button type="button" class="${n <= rating ? 'on' : ''}" data-rate="${n}" aria-pressed="${n === rating}" title="${RATINGS[n]}${n === rating ? ' (click to take the rating off)' : ''}" aria-label="${RATINGS[n]}">★</button>`).join('')}</div>`;
}

// Hides a render from 🎞 Your renders, or shows it there again. It stays in Saved prompts, the Library and its take.
async function hideRender(entry, render, hidden) {
  const updated = await api(`/api/history/${entry.id}/renders/${render.id}`, { method: 'PATCH', body: { hidden } });
  forgetRender(updated);
}

const sessionCache = new Map(); // entry id → the entry, for runs that aren't on the stage
const sinceStart = () => state.settings?.startedAt || '';
const sessionEntry = id => (state.entry?.id === id ? state.entry : sessionCache.get(id) || null);
// An entry's renders made since start-up, newest first, one item per file (as the lightbox takes them).
const sessionItems = entry => entry.variations
  .flatMap((v, index) => (v.renders || []).filter(r => (r.createdAt || '') >= sinceStart()).map(render => ({ index, render })))
  .sort((a, b) => (a.render.createdAt < b.render.createdAt ? 1 : -1))
  .flatMap(({ index, render }) => render.files.map(file => ({ entry, index, render, file })));

// A run that rendered (or is rendering) this session. Its copy of the entry joins the others the page keeps in step.
function noteSession(entry) {
  if (!entry?.id) return;
  sessionCache.set(entry.id, entry);
  renderReel();
}

function sessionFromHistory(history) {
  for (const e of history) if (!sessionCache.has(e.id) && sessionItems(e).length) sessionCache.set(e.id, e);
  renderReel();
}

// A render that finished somewhere the page wasn't following (another tab, or a run that left the stage): fetch its
// entry, so it shows here, on its takes and in the Library.
async function refreshSessionEntry(id) {
  const fresh = await api(`/api/history/${id}`).catch(() => null);
  if (!fresh) return;
  if (!sessionCache.has(id)) sessionCache.set(id, fresh);
  forgetRender(fresh);
}

const reelOpen = () => inGallery() || inStage() || !saved.get('reelClosed', false);
const reelLive = () => (isView('create') || isView('gallery')) && !$('#reel').hidden && reelOpen();

// The Library is Your renders, all of it: the same box (same cards, filters, order and drag) moves there while the
// Library shows, open and as tall as the window, and back to Create after. Hiding is Create's alone: the Library
// shows every render.
const reelHome = { parent: $('#reel').parentElement, next: $('#reel').nextSibling };
const inGallery = () => $('#reel').parentElement?.id === 'galleryHome';
function placeReel(view) {
  const box = $('#reel');
  if (view === 'gallery' && !inGallery()) $('#galleryHome').append(box);
  else if (view === 'create' && inGallery()) reelHome.parent.insertBefore(box, reelHome.next);
  else return;
  box.classList.toggle('in-gallery', inGallery());
  renderReel();
}

// This session's renders (since start-up), grouped by run, newest run first: what the assistant calls this_session.
function reelGroups() {
  const ids = new Set([...sessionCache.keys(), ...rendersNow.map(j => j.historyId)]);
  if (state.entry?.id && sessionItems(state.entry).length) ids.add(state.entry.id);
  const groups = [];
  for (const id of ids) {
    const entry = sessionEntry(id);
    const items = entry ? sessionItems(entry) : [];
    const jobs = rendersNow.filter(j => j.historyId === id);
    if (!items.length && !jobs.length) continue;
    const last = Math.max(...jobs.map(j => j.startedAt || 0), ...items.map(it => Date.parse(it.render.createdAt) || 0));
    groups.push({ id, entry, items, jobs, last, running: jobs.length > 0 });
  }
  return groups.sort((a, b) => b.running - a.running || b.last - a.last);
}

// Every render the page knows of, newest first, one item per file, each from the liveliest copy of its entry: the
// one on the stage, then one a render brought in, then Saved prompts's.
function allRenders() {
  const entries = new Map();
  for (const e of [state.entry, ...sessionCache.values(), ...state.history]) if (e?.id && !entries.has(e.id)) entries.set(e.id, e);
  return [...entries.values()]
    .flatMap(entry => (entry.variations || []).flatMap((v, index) => (v.renders || []).map(render => ({ entry, index, render }))))
    .sort((a, b) => (a.render.createdAt < b.render.createdAt ? 1 : -1))
    .flatMap(({ entry, index, render }) => (render.files || []).map(file => ({ entry, index, render, file })));
}

// The filters, remembered (all but the words to find).
const REEL_FILTER_NONE = { kind: '', session: false, min: 0, model: '', when: '', shape: '', unrated: false, line: false, workflow: '', lora: '', look: '' };
const reelFilter = { ...REEL_FILTER_NONE, ...saved.get('reelFilter', {}), q: '', hidden: false };
const REEL_PAGE = 60; // pictures drawn at a time; more as you scroll down
let reelShown = REEL_PAGE;
let reelItems = []; // what the box shows, in order (for the lightbox)
const reelCells = new Map(); // render/file → its card, kept between draws
const reelJobs = new Map(); // run id → its live card
const reelRatio = new Map(); // file → width / height, once its picture has loaded

// Your order: the cards as you dragged them (saved in your data folder). Renders you haven't placed (made since) come
// first, newest first, then the ones you placed. Nothing placed: newest first.
let reelOrder = [];
let reelPlace = new Map(); // key → its place in reelOrder
function setReelOrder(order) {
  reelOrder = order;
  reelPlace = new Map(order.map((k, i) => [k, i]));
}
function inReelOrder(items) {
  const sort = saved.get('reelSort', 'custom');
  if (sort !== 'custom') return [...items].sort((a, b) => (sort === 'oldest' ? 1 : -1) * (String(a.render.createdAt || '').localeCompare(String(b.render.createdAt || '')) || galleryKey(a).localeCompare(galleryKey(b))));
  if (!reelPlace.size) return items;
  const fresh = [];
  const placed = [];
  for (const it of items) (reelPlace.has(reelKey(it)) ? placed : fresh).push(it);
  return [...fresh, ...placed.sort((a, b) => reelPlace.get(reelKey(a)) - reelPlace.get(reelKey(b)))];
}
api('/api/render-order').then(r => { setReelOrder(Array.isArray(r.order) ? r.order : []); renderReel(); }).catch(() => {});

let reelOrderTimer = 0;
function saveReelOrder() {
  clearTimeout(reelOrderTimer);
  reelOrderTimer = setTimeout(() => api('/api/render-order', { method: 'PUT', body: { order: reelOrder } }).catch(err => toast(`Your order wasn't saved: ${friendly(err)}`, true)), 300);
}

// Puts a card just before (or after) another, among every render (also the ones the filters hide).
function moveReelCard(key, to, after) {
  const keys = inReelOrder(allRenders()).map(reelKey).filter(k => k !== key);
  const at = keys.indexOf(to);
  if (at < 0) return;
  keys.splice(at + (after ? 1 : 0), 0, key);
  saved.set('reelSort', 'custom'); $('#reelSort').value = 'custom';
  setReelOrder(keys);
  renderReel();
}

const reelWords = q => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
const madeOn = iso => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};

// When a render was made, for the 📅 filter: today, this week (7 days), this month (30 days), or older.
function madeWhen(iso) {
  const t = Date.parse(iso || '');
  if (!t) return '';
  const days = (Date.now() - t) / 864e5;
  return new Date(t).toDateString() === new Date().toDateString() ? 'today' : days < 7 ? 'week' : days < 30 ? 'month' : 'older';
}
const whenIn = (made, want) => want === 'older' ? made === 'older' : want === 'month' ? made !== 'older' && made !== '' : want === 'week' ? made === 'today' || made === 'week' : made === want;
const shapeOf = ratio => (ratio > 1.05 ? 'landscape' : ratio < 0.95 ? 'portrait' : 'square');
const reelLookOf = e => lookTagOf(e) || '';

function renderModelOf({ render, entry }) {
  const id = render.modelId || state.workflows.find(f => f.id === render.workflowId)?.modelId || entry.modelId;
  const model = modelById(id);
  return { id, name: render.modelName || model?.name || entry.modelName, color: model?.color };
}

function reelMatch(it) {
  const f = reelFilter;
  if (!inGallery() && Boolean(it.render.hidden) !== f.hidden) return false;
  if (f.kind && it.file.kind !== f.kind) return false;
  if (f.session && (it.render.createdAt || '') < sinceStart()) return false;
  if (ratingOf(it.render) < f.min || (f.model && renderModelOf(it).id !== f.model)) return false;
  if (f.unrated && ratingOf(it.render)) return false;
  if (f.when && !whenIn(madeWhen(it.render.createdAt), f.when)) return false;
  if (f.shape && shapeOf(reelRatioOf(it)) !== f.shape) return false;
  if (f.line && !it.entry.line) return false;
  if (f.workflow && (it.render.workflowName || '') !== f.workflow) return false;
  if (f.lora && !(it.render.loras || []).some(l => l.name === f.lora)) return false;
  if (f.look && reelLookOf(it.entry) !== f.look) return false;
  const text = `${it.entry.theme || ''} ${it.render.text || ''} ${renderModelOf(it).name || ''} ${it.render.workflowName || ''} ${it.render.seed ?? ''} ${it.render.size || ''} ${it.render.duration || ''} ${reelLookOf(it.entry)} ${(it.render.loras || []).map(l => loraShort(l.name)).join(' ')}`.toLowerCase();
  return reelWords(f.q).every(w => text.includes(w));
}

// A render still going shows while the filters would let it in once it's done (it has no rating yet).
function reelJobMatch(j) {
  const f = reelFilter;
  if (f.hidden && !inGallery()) return false;
  const kind = modelById(j.modelId)?.kind === 'video' ? 'video' : 'image';
  if (f.min || (f.kind && kind !== f.kind) || (f.model && j.modelId !== f.model)) return false;
  if ((f.when && f.when !== 'today') || f.line || f.lora || f.look || (f.workflow && j.workflowName !== f.workflow)) return false;
  if (f.shape) { const m = /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/.exec(j.aspectRatio || ''); if (!m || shapeOf(m[1] / m[2]) !== f.shape) return false; }
  const text = `${j.theme || ''} ${j.modelName || ''} ${j.workflowName || ''}`.toLowerCase();
  return reelWords(f.q).every(w => text.includes(w));
}

const reelActive = () => Object.keys(REEL_FILTER_NONE).filter(k => reelFilter[k] !== REEL_FILTER_NONE[k]);
const reelFiltered = () => Boolean(reelActive().length || reelWords(reelFilter.q).length);

// Width / height: the picture's own once it has loaded, else the size it was rendered at, else its model's aspect.
function reelRatioOf(it) {
  const seen = reelRatio.get(it.file.file);
  if (seen) return seen;
  const m = /(\d+)\s*[×x]\s*(\d+)/.exec(it.render.size || '') || /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/.exec(it.entry.aspectRatio || '');
  return m && m[1] > 0 && m[2] > 0 ? m[1] / m[2] : 1;
}

// Drawn in place: cards are kept by key and only their details change, so a click never lands on a card being
// redrawn and a video playing under the mouse keeps playing.
function renderReel() {
  $('#rendersTabCount').textContent = allRenders().length || '';
  const box = $('#reel');
  if (!box) return;
  const all = allRenders();
  box.hidden = !all.length && !rendersNow.length && !inGallery() && !inStage();
  if (box.hidden) return reelFullScreen(false);
  const open = reelOpen();
  const full = box.classList.contains('full');
  const none = !all.length && !rendersNow.length;
  box.classList.toggle('closed', !open);
  box.classList.toggle('empty', none);
  const hiddenCount = inGallery() ? 0 : all.filter(it => it.render.hidden).length;
  if (!hiddenCount) reelFilter.hidden = false;
  $('#galleryCount').textContent = all.length || '';
  const items = inReelOrder(all).filter(reelMatch);
  const jobs = rendersNow.filter(reelJobMatch);
  const rendering = rendersLeft();
  const shown = all.length - hiddenCount;
  $('#reelCount').textContent = [
    // (In the Library the page's heading already says how many there are.)
    reelFilter.hidden ? `${items.length} hidden` : shown && (reelFiltered() ? `${items.length} of ${shown}` : inGallery() ? '' : `${shown} render${shown > 1 ? 's' : ''}`),
    rendering && `${rendering} rendering`,
  ].filter(Boolean).join(' · ');
  $('#tabRenders').classList.toggle('busy', Boolean(rendering));
  $('#reelZoom').hidden = !open || none;
  $('#reelSelectAll').hidden = !open || !items.length;
  updateReelJoin(items);
  $('#reelFull').hidden = !open || (none && !full);
  $('#reelToggle').setAttribute('aria-expanded', open);
  $('#reelToggle').setAttribute('aria-label', open ? 'Hide your renders' : 'Show your renders');
  $('#reelToggle').textContent = open ? '▾' : '▸';
  $('#reelBody').hidden = !open;
  $('#reelGrip').hidden = !open || none || full || inGallery();
  if (!open) return reelFullScreen(false);
  renderReelFilters(all);
  $('#reelHidden').hidden = !hiddenCount;
  $('#reelHidden').textContent = `Hidden (${hiddenCount})`;
  $('#reelHidden').setAttribute('aria-pressed', reelFilter.hidden);
  box.classList.toggle('showing-hidden', reelFilter.hidden);
  $('#reelFilters').hidden = none;
  const empty = $('#reelEmpty');
  empty.hidden = Boolean(items.length || jobs.length);
  if (empty.dataset.none !== `${none}${inGallery()}`) {
    empty.dataset.none = `${none}${inGallery()}`;
    empty.innerHTML = none && inGallery() ? 'No pictures or videos yet. On Create, describe your idea and press <b>Make image</b> (or <b>Write prompt</b>, then <b>▶ Render</b> on the take): everything you make lands here.'
      : none ? 'Every render you make lands here, newest first, and stays. Rate the good ones with the stars: ★ pretty good, ★★ very good, ★★★ excellent.'
      : 'Nothing matches these filters. <button type="button" class="btn small" data-reel="all">Show everything</button>';
  }
  reelItems = items;
  const showing = new Set(items.map(reelKey));
  for (const k of reelPicked) if (!showing.has(k) || going.has(k.split('/')[0])) reelPicked.delete(k);
  drawReelPicked();
  // Only cards that changed place move (a card put back in the page plays its arrival again).
  const cards = [...jobs.flatMap(reelJobTiles), ...items.slice(0, reelShown).map(reelTile)];
  const grid = $('#reelGrid');
  cards.forEach((c, i) => { if (grid.children[i] !== c) grid.insertBefore(c, grid.children[i] || null); });
  while (grid.children.length > cards.length) grid.lastElementChild.remove();
  markSeen();
  $('#reelNewest').hidden = !reelOrder.length;
  $('#reelMore').hidden = items.length <= reelShown;
  if (items.length > reelShown) reelMoreCheck();
  // Cards of renders that are gone (deleted, moved away) are let go.
  const keys = new Set(all.map(reelKey));
  for (const k of reelCells.keys()) if (!keys.has(k)) reelCells.delete(k);
  for (const id of reelJobs.keys()) if (!rendersNow.some(j => j.runId === id.split(':')[0])) reelJobs.delete(id);
  sizeReel();
}

// The filter chips, and a model menu with the models that have renders.
function renderReelFilters(all) {
  const f = reelFilter;
  const models = [...new Map(all.map(renderModelOf).map(m => [m.id, m.name])).entries()];
  if (f.model && !models.some(([id]) => id === f.model)) f.model = '';
  const menu = $('#reelModel');
  const options = [['', 'All models'], ...models];
  const key = JSON.stringify(options);
  if (menu.dataset.key !== key) {
    menu.dataset.key = key;
    menu.innerHTML = options.map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join('');
  }
  menu.value = f.model;
  menu.hidden = models.length < 2 && !f.model;
  // Menus of what the renders were made with: a workflow, a LoRA, a look. Each shows once there's a choice.
  const menuOf = (id, field, label, pairs) => {
    const items = [...new Map(pairs.filter(([v]) => v).map(([v, name]) => [v, name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    if (f[field] && !items.some(([v]) => v === f[field])) f[field] = '';
    const el = $(id);
    const opts = [['', label], ...items];
    const k = JSON.stringify(opts);
    if (el.dataset.key !== k) { el.dataset.key = k; el.innerHTML = opts.map(([v, name]) => `<option value="${esc(v)}">${esc(name)}</option>`).join(''); }
    el.value = f[field];
    el.hidden = items.length < 2 && !f[field];
  };
  menuOf('#reelWorkflow', 'workflow', 'Any workflow', all.map(it => [it.render.workflowName || '', it.render.workflowName || '']));
  menuOf('#reelLora', 'lora', 'Any LoRA', all.flatMap(it => (it.render.loras || []).map(l => [l.name, loraShort(l.name)])));
  menuOf('#reelLook', 'look', 'Any look', all.map(it => [reelLookOf(it.entry), reelLookOf(it.entry)]));
  $('#reelLine').hidden = !f.line && !all.some(it => it.entry.line);
  $$('#reelKinds button').forEach(b => b.setAttribute('aria-pressed', b.dataset.kind === f.kind));
  $$('#reelRated button').forEach(b => b.setAttribute('aria-pressed', Number(b.dataset.min) === f.min));
  $$('#reelWhen button').forEach(b => b.setAttribute('aria-pressed', b.dataset.when === f.when));
  $$('#reelShape button').forEach(b => b.setAttribute('aria-pressed', b.dataset.shape === f.shape));
  $('#reelSession').setAttribute('aria-pressed', f.session);
  $('#reelUnrated').setAttribute('aria-pressed', f.unrated);
  $('#reelLine').setAttribute('aria-pressed', f.line);
  if ($('#reelFind') !== document.activeElement) $('#reelFind').value = f.q;
  const count = reelActive().length + Number(Boolean(f.hidden)) + Number(Boolean(f.q.trim()));
  const fine = ['when', 'shape', 'unrated', 'line', 'workflow', 'lora', 'look'];
  if (reelActive().some(k => fine.includes(k)) && $('#reelFilterToggle').getAttribute('aria-expanded') !== 'true') { // a finer filter is on: show it
    $('#reelFilterToggle').setAttribute('aria-expanded', 'true');
    $('#reelFilters').classList.add('filters-open');
  }
  $('#reelFilterToggle').textContent = count ? `Filters (${count})` : 'Filters';
  $('#reelFilterClear').hidden = !count && !f.q;
}

$('#reelFilterToggle').addEventListener('click', () => {
  const open = $('#reelFilterToggle').getAttribute('aria-expanded') !== 'true';
  $('#reelFilterToggle').setAttribute('aria-expanded', String(open));
  $('#reelFilters').classList.toggle('filters-open', open);
});
$('#reelFilterClear').addEventListener('click', () => setReelFilter({ ...REEL_FILTER_NONE, hidden: false, q: '' }));
$('#reelWhen').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setReelFilter({ when: b.dataset.when === reelFilter.when ? '' : b.dataset.when }); });
$('#reelShape').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setReelFilter({ shape: b.dataset.shape === reelFilter.shape ? '' : b.dataset.shape }); });
$('#reelUnrated').addEventListener('click', () => setReelFilter({ unrated: !reelFilter.unrated, ...(reelFilter.unrated ? {} : { min: 0 }) }));
$('#reelLine').addEventListener('click', () => setReelFilter({ line: !reelFilter.line }));
for (const [id, field] of [['#reelWorkflow', 'workflow'], ['#reelLora', 'lora'], ['#reelLook', 'look']]) $(id).addEventListener('change', e => setReelFilter({ [field]: e.target.value }));

function setReelFilter(change) {
  Object.assign(reelFilter, change);
  const { q, hidden, ...kept } = reelFilter;
  saved.set('reelFilter', kept);
  reelShown = REEL_PAGE;
  renderReel();
  $('#reelBody').scrollTop = 0;
}

const reelKey = it => `${it.render.id}/${it.file.file}`;

// A render still going: its live picture (when the box is open), how far, and ✕ Cancel.
function reelJobTile(j) {
  let t = reelJobs.get(j.runId);
  if (!t) {
    t = document.createElement('div');
    t.className = 'reel-job rtile running';
    t.dataset.run = j.runId;
    t.innerHTML = '<div class="rt-shimmer"></div><div class="rt-live"><span class="rt-pct">…</span><span class="rt-stage"></span></div><div class="rt-bar"></div><button type="button" class="rt-cancel" data-act="cancel" aria-label="Cancel render" title="Cancel this render">✕ Cancel</button>';
    reelJobs.set(j.runId, t);
  }
  t.style.setProperty('--m', modelColor(modelById(j.modelId) || { id: j.modelId }));
  const m = /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/.exec(j.aspectRatio || '');
  t.style.setProperty('--ar', m ? m[1] / m[2] : 1);
  const pct = j.pct ?? null;
  $('.rt-pct', t).textContent = pct != null ? `${pct}%` : '⏳';
  $('.rt-bar', t).style.width = `${pct ?? 0}%`;
  $('.rt-stage', t).textContent = t.classList.contains('cancelling') ? 'Cancelling…'
    : [j.count > 1 ? `${Math.min(j.count, j.finished + 1)} of ${j.count}` : '', j.stage].filter(Boolean).join(' · ');
  if (j.preview) {
    let img = $('img.rt-preview', t);
    if (!img) { img = Object.assign(document.createElement('img'), { className: 'rt-preview', alt: '' }); t.prepend(img); }
    if (img.getAttribute('src') !== j.preview) img.src = j.preview;
  }
  return t;
}

// A run's place in the grid: its live tile, then one waiting tile per render still to come, so a render that lands
// fills the last of them and nothing else moves (the same as on the take).
function reelJobTiles(j) {
  const out = [reelJobTile(j)];
  for (let k = 1; k < Math.max(1, j.count - j.finished); k++) {
    const id = `${j.runId}:${k}`;
    let t = reelJobs.get(id);
    if (!t) {
      t = document.createElement('div');
      t.className = 'reel-job rtile running waiting';
      t.innerHTML = '<div class="rt-shimmer"></div><div class="rt-live"><span class="rt-pct">⏳</span><span class="rt-stage">Waiting its turn</span></div>';
      reelJobs.set(id, t);
    }
    t.style.setProperty('--m', modelColor(modelById(j.modelId) || { id: j.modelId }));
    const m = /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/.exec(j.aspectRatio || '');
    t.style.setProperty('--ar', m ? m[1] / m[2] : 1);
    out.push(t);
  }
  return out;
}

function reelTile(it) {
  const key = reelKey(it);
  let cell = reelCells.get(key);
  if (!cell) {
    cell = document.createElement('div');
    cell.className = 'reel-cell';
    cell.dataset.key = key;
    cell.dataset.file = it.file.file;
    cell.innerHTML = `<button type="button" class="rtile${it.file.kind === 'audio' ? ' audio' : ''}" data-act="open" title="Click to see it big, drag to move it">${mediaTag(it.file, { hover: true })}${it.file.kind === 'video' ? '<span class="rt-kind">▶ video</span>' : ''}<span class="rt-cap"><b></b><span></span></span></button><button type="button" class="rt-hide" data-act="hide"></button><div class="rate-slot"></div><div class="rt-under"><b></b><span></span></div>`;
    reelCells.set(key, cell);
  }
  const model = renderModelOf(it);
  cell.style.setProperty('--m', modelColor(model));
  cell.style.setProperty('--ar', reelRatioOf(it));
  const gid = goingIdOf(it);
  cell.classList.toggle('going', Boolean(gid));
  if ((cell.querySelector(':scope > .going-over [data-undo]')?.dataset.undo || null) !== gid) {
    cell.querySelector(':scope > .going-over')?.remove();
    if (gid) cell.append(goingOverlay(gid));
  }
  cell.classList.toggle('is-hidden', Boolean(it.render.hidden)); // the Library still shows it, marked, with 👁 Show
  cell.classList.toggle('picked', reelPicked.has(key));
  const theme = it.entry.theme || 'From an image';
  const rating = ratingOf(it.render);
  $('.rt-cap b', cell).textContent = theme;
  $('.rt-under b', cell).textContent = theme;
  $('.rt-under span', cell).textContent = model.name || '';
  $('.rt-cap span', cell).textContent = [model.name, `take ${it.index + 1}`, it.render.seed != null && `seed ${it.render.seed}`, it.render.createdAt && madeOn(it.render.createdAt)].filter(Boolean).join(' · ');
  $('.rtile', cell).setAttribute('aria-label', `Open render: ${theme.slice(0, 80)}${rating ? `, rated ${RATINGS[rating].toLowerCase()}` : ''}. Shift and an arrow key move it.`);
  const hide = $('.rt-hide', cell);
  hide.innerHTML = it.render.hidden ? 'Show<span class="rt-hide-long"> in Create</span>' : 'Hide<span class="rt-hide-long"> from Create</span>'; // (the long form only where the tile has room)
  hide.title = it.render.hidden ? 'Show it in Create again' : 'Hide from Create only. It stays in Library and Saved prompts.';
  hide.setAttribute('aria-label', it.render.hidden ? 'Show in Create again' : 'Hide from Create');
  if (cell.dataset.rating !== String(rating)) {
    cell.dataset.rating = rating;
    $('.rate-slot', cell).innerHTML = rateBarHtml(rating, `the render of “${theme.slice(0, 40)}”`);
  }
  return cell;
}

$('#reelGrid').addEventListener('click', async e => {
  const b = e.target.closest('[data-act], [data-rate]');
  if (!b) return;
  if (b.dataset.act === 'cancel') {
    const t = b.closest('.reel-job');
    t.classList.add('cancelling');
    b.disabled = true;
    $('.rt-stage', t).textContent = 'Cancelling…';
    await api(`/api/runs/${t.dataset.run}/cancel`, { method: 'POST' }).catch(err => toast(err.message, true));
    return pollRenders();
  }
  const cell = b.closest('.reel-cell');
  const n = reelItems.findIndex(x => reelKey(x) === cell?.dataset.key);
  const it = reelItems[n];
  if (!it) return;
  if (b.dataset.act === 'open') return openLightbox(reelItems, n, { fromGallery: inGallery(), fromReel: true, filtered: true });
  if (b.dataset.act === 'hide') {
    const want = !it.render.hidden;
    try {
      await hideRender(it.entry, it.render, want);
      if (want) toast('Hidden from Create. Still in Library and Saved prompts.', false, { label: '↶ Undo', run: () => hideRender(it.entry, it.render, false).catch(err => toast(err.message, true)) });
      else toast('👁 Back in Your renders');
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  const want = Number(b.dataset.rate) === ratingOf(it.render) ? 0 : Number(b.dataset.rate);
  try {
    await rateRender(it.entry, it.render, want);
    toast(want ? `${starsOf(want)} ${RATINGS[want]}` : 'Rating taken off');
    $(`[data-rate="${want || b.dataset.rate}"]`, reelCells.get(cell.dataset.key))?.focus();
  } catch (err) {
    toast(err.message, true);
  }
});

// Once a picture has loaded, its card takes its real shape.
for (const type of ['load', 'loadedmetadata']) {
  $('#reelGrid').addEventListener(type, e => {
    const cell = e.target.closest?.('.reel-cell');
    const w = e.target.naturalWidth || e.target.videoWidth;
    const h = e.target.naturalHeight || e.target.videoHeight;
    if (!cell || !w || !h) return;
    reelRatio.set(cell.dataset.file, w / h);
    cell.style.setProperty('--ar', w / h);
  }, true);
}

// A render whose file was moved or deleted outside the app quietly leaves the grid.
$('#reelGrid').addEventListener('error', e => {
  const cell = e.target.closest?.('.reel-cell');
  if (cell) cell.hidden = true;
}, true);

// More pictures as you scroll near the end. The observer only speaks when the end comes into reach, so after each
// draw it's asked again: with small cards (or right after a filter changed) the end can still be in reach, and
// the rest would never come.
const reelMoreWatch = new IntersectionObserver(([e]) => {
  if (!e.isIntersecting || reelItems.length <= reelShown) return;
  reelShown += REEL_PAGE;
  renderReel();
}, { root: $('#reelBody'), rootMargin: '0px 0px 800px 0px' });
reelMoreWatch.observe($('#reelMore'));
function reelMoreCheck() {
  reelMoreWatch.unobserve($('#reelMore'));
  reelMoreWatch.observe($('#reelMore'));
}

// ---------- your renders: drag to arrange ----------
// Drag a card and the others make room; let go and it stays there (on a touch screen, hold it a moment first).
// Shift + an arrow key moves the focused card one place. ↺ Newest first undoes your order.

let reelDrag = null;
let reelDropped = false; // the click that ends a drag doesn't open the card

$('#reelGrid').addEventListener('keydown', () => { reelDropped = false; }, true);
$('#reelGrid').addEventListener('pointerdown', e => {
  reelDropped = false; // a new press: the last drag's click isn't coming anymore
  const cell = e.target.closest('.reel-cell');
  if (!cell || e.button !== 0 || reelDrag || reelSelecting || reelPick.keys.size || e.ctrlKey || e.metaKey || e.target.closest('.rate-bar, .rt-hide')) return;
  const d = { cell, key: cell.dataset.key, pointer: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, touch: e.pointerType !== 'mouse' };
  reelDrag = d;
  if (d.touch) d.hold = setTimeout(() => startReelDrag(d), 400);
  const move = ev => {
    if (ev.pointerId !== d.pointer) return;
    if (d.ghost && ev.pointerType === 'mouse' && ev.buttons === 0) return end(); // the release was missed: no button is down anymore
    d.x = ev.clientX;
    d.y = ev.clientY;
    if (d.ghost) return dragReel(d);
    const far = Math.hypot(d.x - d.x0, d.y - d.y0) > 6;
    if (far && d.touch) end(); // a swipe: it scrolls
    else if (far) startReelDrag(d);
  };
  const end = () => {
    clearTimeout(d.hold);
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    removeEventListener('mouseup', end);
    removeEventListener('blur', end);
    if (d.ghost) dropReel(d);
    reelDrag = null;
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  // However the release arrives (or doesn't: the window lost the mouse), the card is never left carried.
  addEventListener('mouseup', end);
  addEventListener('blur', end);
});
// (Pictures would start the browser's own drag, and a held one its menu.)
$('#reelGrid').addEventListener('dragstart', e => e.preventDefault());
$('#reelGrid').addEventListener('contextmenu', e => { if (reelDrag) e.preventDefault(); });
$('#reelGrid').addEventListener('touchmove', e => { if (reelDrag?.ghost) e.preventDefault(); }, { passive: false });
$('#reelGrid').addEventListener('click', e => {
  if (!reelDropped) return;
  reelDropped = false;
  e.stopPropagation();
  e.preventDefault();
}, true);

function startReelDrag(d) {
  if (d.ghost || !d.cell.isConnected) return;
  // The grid keeps the pointer for the drag, so letting go outside the window still ends it (the card isn't left carried).
  try { $('#reelGrid').setPointerCapture(d.pointer); } catch { /* no such pointer anymore */ }
  const r = d.cell.getBoundingClientRect();
  const k = Math.min(1, 160 / Math.max(r.width, r.height)); // a big card is carried small
  d.dx = (d.x - r.left) * k;
  d.dy = (d.y - r.top) * k;
  d.ghost = d.cell.cloneNode(true);
  d.ghost.classList.add('reel-ghost');
  d.ghost.removeAttribute('data-key');
  Object.assign(d.ghost.style, { width: `${r.width * k}px`, height: `${r.height * k}px` });
  document.body.append(d.ghost);
  d.cell.classList.add('moving');
  $('#reel').classList.add('sorting');
  dragReel(d);
  scrollReelWhileDragging(d);
}

function dragReel(d) {
  d.ghost.style.transform = `translate(${d.x - d.dx}px, ${d.y - d.dy}px)`;
  if (d.sliding) return; // (cards still sliding into place would be measured where they pass)
  const over = document.elementFromPoint(d.x, d.y)?.closest('#reelGrid > .reel-cell');
  if (!over || over === d.cell) return;
  // Over a card's right half it goes after it, over its left half before it; already there, nothing moves (so
  // cards don't flip back and forth under the pointer).
  const r = over.getBoundingClientRect();
  const after = d.x > r.left + r.width / 2;
  if ((after ? over.nextElementSibling : over.previousElementSibling) === d.cell) return;
  slideReel(d, () => moveReelCard(d.key, over.dataset.key, after));
}

// The cards that make room slide there instead of jumping.
function slideReel(d, change) {
  const cells = [...$$('#reelGrid > .reel-cell')];
  const was = new Map(cells.map(c => [c, c.getBoundingClientRect()]));
  change();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const c of cells) {
    const a = was.get(c);
    const b = c.isConnected && c.getBoundingClientRect();
    if (!b || (a.left === b.left && a.top === b.top)) continue;
    c.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
  }
  d.sliding = true;
  setTimeout(() => { d.sliding = false; if (d.ghost) dragReel(d); }, 160);
}

// Near the top or bottom of the box, it scrolls.
function scrollReelWhileDragging(d) {
  const body = $('#reelBody');
  const top = Math.max(body.getBoundingClientRect().top, $('#reelFilters').getBoundingClientRect().bottom);
  const bottom = body.getBoundingClientRect().bottom;
  const by = d.y < top + 50 ? d.y - (top + 50) : d.y > bottom - 50 ? d.y - (bottom - 50) : 0;
  if (by) {
    body.scrollTop += Math.max(-24, Math.min(24, by / 2));
    dragReel(d);
  }
  d.frame = requestAnimationFrame(() => scrollReelWhileDragging(d));
}

function dropReel(d) {
  cancelAnimationFrame(d.frame);
  d.ghost.remove();
  d.cell.classList.remove('moving');
  $('#reel').classList.remove('sorting');
  reelDropped = true; // until the click that ends this drag, or the next press (see below): however late that click comes
  saveReelOrder();
  announce('Moved');
}

$('#reelGrid').addEventListener('keydown', e => {
  const back = { ArrowLeft: true, ArrowUp: true, ArrowRight: false, ArrowDown: false }[e.key];
  if (!e.shiftKey || back === undefined || !e.target.matches('.reel-cell > .rtile')) return;
  e.preventDefault();
  const cell = e.target.parentElement;
  const cards = [...$$('#reelGrid > .reel-cell')];
  const other = cards[cards.indexOf(cell) + (back ? -1 : 1)];
  if (!other) return;
  moveReelCard(cell.dataset.key, other.dataset.key, !back);
  e.target.focus();
  saveReelOrder();
  announce(back ? 'Moved back one place' : 'Moved on one place');
});

$('#reelNewest').addEventListener('click', e => confirmClick(e.currentTarget, 'Sure? Your order goes', () => {
  setReelOrder([]);
  renderReel();
  saveReelOrder();
  toast('Newest first again');
}));

// ---------- pick several, delete them (Your renders, the Library, Saved prompts) ----------
// Ctrl-click (⌘ on a Mac) picks a card, Shift-click every card up to it; drag across empty space (or Ctrl-drag from a
// card, or any drag with Select on) draws a box that picks what it touches (adding to what's picked with Select on). A bar deletes them, with 8 s to undo. Esc lets go, Ctrl+A picks all.
//   grid: what holds the cards; card: a card's selector (it has data-key); host: where the box is drawn (it holds the
//   grid, is position: relative, and is what scrolls, or scrolls with the page); edge(): the top and bottom where
//   dragging scrolls on; free(target): a press there may start a box; show(): the bar's count changed.
function cardPicker({ grid, card, host, edge, free, show, selecting = () => false }) {
  const P = { keys: new Set(), anchor: null, banded: false };
  const cards = () => [...$$(card, grid())].filter(c => !c.hidden && !c.classList.contains('going'));
  P.draw = () => {
    for (const c of $$(card, grid())) {
      c.classList.toggle('picked', P.keys.has(c.dataset.key));
      const button = $('.rtile', c);
      if (button) {
        if (selecting()) button.setAttribute('aria-pressed', String(P.keys.has(c.dataset.key)));
        else button.removeAttribute('aria-pressed');
      }
    }
    show();
  };
  P.clear = () => { P.keys.clear(); P.anchor = null; P.draw(); };
  P.all = () => { cards().forEach(c => P.keys.add(c.dataset.key)); P.draw(); };
  // Ctrl/⌘-click and Shift-click pick instead of opening.
  P.click = e => {
    if (P.banded) { P.banded = false; e.stopPropagation(); e.preventDefault(); return; }
    const c = e.target.closest(card);
    if (!c || !(selecting() || e.ctrlKey || e.metaKey || e.shiftKey) || c.classList.contains('going')) return;
    e.stopPropagation();
    e.preventDefault();
    const key = c.dataset.key;
    const keys = cards().map(x => x.dataset.key);
    if (e.shiftKey && keys.includes(P.anchor)) {
      const [i, j] = [keys.indexOf(P.anchor), keys.indexOf(key)].sort((x, y) => x - y);
      keys.slice(i, j + 1).forEach(k => P.keys.add(k));
    } else {
      if (P.keys.has(key)) P.keys.delete(key); else P.keys.add(key);
      P.anchor = key;
    }
    P.draw();
  };
  P.press = e => {
    P.banded = false;
    if (e.button !== 0 || e.pointerType !== 'mouse') return;
    const onCard = e.target.closest(card);
    const picking = selecting() || P.keys.size > 0; // with Select on, or once a card is picked: from a card too
    if (onCard ? !(e.ctrlKey || e.metaKey || picking) : !free(e.target)) return;
    const el = host();
    const at = () => { const r = el.getBoundingClientRect(); return { x: d.x - r.left + el.scrollLeft, y: d.y - r.top + el.scrollTop }; };
    const d = { x: e.clientX, y: e.clientY, base: e.ctrlKey || e.metaKey || picking ? new Set(P.keys) : new Set(), band: null };
    d.start = at();
    const draw = () => {
      const r = el.getBoundingClientRect();
      const now = at();
      const left = Math.min(d.start.x, now.x), top = Math.min(d.start.y, now.y);
      const w = Math.abs(now.x - d.start.x), h = Math.abs(now.y - d.start.y);
      Object.assign(d.band.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` });
      const box = { left: left + r.left - el.scrollLeft, top: top + r.top - el.scrollTop }; // (in the screen's terms)
      P.keys.clear();
      d.base.forEach(k => P.keys.add(k));
      for (const c of cards()) {
        const b = c.getBoundingClientRect();
        if (b.right > box.left && b.left < box.left + w && b.bottom > box.top && b.top < box.top + h) P.keys.add(c.dataset.key);
      }
      P.draw();
    };
    // Near the top or bottom, it scrolls on.
    const scroll = () => {
      const { top, bottom, by: scrollBy } = edge();
      const by = d.y < top + 40 ? d.y - (top + 40) : d.y > bottom - 40 ? d.y - (bottom - 40) : 0;
      if (by) { scrollBy(Math.max(-24, Math.min(24, by / 2))); draw(); }
      d.frame = requestAnimationFrame(scroll);
    };
    const move = ev => {
      d.x = ev.clientX;
      d.y = ev.clientY;
      if (!d.band) {
        if (Math.hypot(d.x - e.clientX, d.y - e.clientY) < 6) return;
        d.band = Object.assign(document.createElement('div'), { className: 'pick-band' });
        el.append(d.band);
        getSelection()?.removeAllRanges();
        scroll();
      }
      ev.preventDefault();
      draw();
    };
    const end = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      removeEventListener('blur', end);
      cancelAnimationFrame(d.frame);
      if (d.band) {
        d.band.remove();
        P.banded = Boolean(onCard); // a Ctrl-drag from a card ends in a click on it
        announce(`${P.keys.size} selected`);
      } else if (!onCard) P.clear(); // a click on empty space lets go
    };
    e.preventDefault(); // (no text selection while drawing the box)
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    addEventListener('blur', end);
  };
  return P;
}

// Picking in Your renders (and the Library, the same grid): a render with two files counts once.
let reelSelecting = false;
const reelPick = cardPicker({
  selecting: () => reelSelecting,
  grid: () => $('#reelGrid'),
  card: '#reelGrid > .reel-cell',
  host: () => $('#reelBody'),
  edge: () => { const body = $('#reelBody'); return { top: Math.max(body.getBoundingClientRect().top, $('#reelFilters').getBoundingClientRect().bottom), bottom: body.getBoundingClientRect().bottom, by: n => { body.scrollTop += n; } }; },
  free: t => !t.closest('button, input, select, a, label, .reel-filters, .reel-job'),
  show: () => {
    $('#reelSel').hidden = !reelSelecting && !reelPick.keys.size;
    $('#reelSelCount').textContent = `${reelPickedRenders().length} selected`;
    $('#reelSelectNone').hidden = !reelPick.keys.size;
    $('#reelCompare').disabled = reelItems.filter(it => reelPick.keys.has(reelKey(it))).length !== 2;
    $('#reelSelDelete').disabled = !reelPick.keys.size;
    $('#reelSelDownload').disabled = !reelPick.keys.size;
    updateReelJoin();
  },
});
const reelPicked = reelPick.keys;
const drawReelPicked = reelPick.draw;
const clearReelPicked = reelPick.clear;

$('#reelSelect').addEventListener('click', () => {
  reelSelecting = !reelSelecting;
  $('#reelSelect').setAttribute('aria-pressed', String(reelSelecting));
  $('#reelSelect').textContent = reelSelecting ? 'Done selecting' : 'Select';
  $('#reelGrid').classList.toggle('selecting', reelSelecting);
  if (!reelSelecting) clearReelPicked(); else drawReelPicked();
});
$('#reelSelectAll').addEventListener('click', () => { reelPick.all(); announce(`${reelPickedRenders().length} selected`); });
$('#reelSelectNone').addEventListener('click', clearReelPicked);
$('#reelSort').value = saved.get('reelSort', 'custom');
$('#reelSort').addEventListener('change', e => { saved.set('reelSort', e.target.value); reelShown = REEL_PAGE; renderReel(); });
$('#reelCompare').addEventListener('click', () => {
  const items = reelItems.filter(it => reelPicked.has(reelKey(it)));
  if (items.length !== 2) return;
  openLightbox(items, 1, { fromGallery: inGallery(), fromReel: true, compare: true });
});

// The renders picked, in grid order.
function reelPickedRenders() {
  const seen = new Map();
  for (const it of reelItems) if (reelPicked.has(reelKey(it)) && !seen.has(it.render.id)) seen.set(it.render.id, it);
  return [...seen.values()];
}

$('#reelGrid').addEventListener('click', reelPick.click, true);
$('#reelBody').addEventListener('pointerdown', e => { if (!reelDrag) reelPick.press(e); });

$('#reelSelClear').addEventListener('click', clearReelPicked);
// ⬇ Download: one picked render as it is, several as one .zip (the server streams it; a hidden frame takes the
// answer, so the page stays put and the browser shows its own progress).
$('#reelSelDownload').addEventListener('click', () => {
  const files = reelItems.filter(it => reelPicked.has(reelKey(it))).map(it => it.file.file);
  if (!files.length) return;
  if (files.length === 1) {
    const a = Object.assign(document.createElement('a'), { href: `/renders/${encodeURIComponent(files[0])}`, download: files[0].split('/').pop() });
    document.body.append(a);
    a.click();
    a.remove();
    return toast('⬇ Downloading it');
  }
  let frame = $('#downloadFrame');
  if (!frame) document.body.append(frame = Object.assign(document.createElement('iframe'), { id: 'downloadFrame', name: 'downloadFrame', hidden: true }));
  const form = Object.assign(document.createElement('form'), { method: 'POST', action: '/api/renders/download', target: 'downloadFrame', hidden: true });
  form.append(Object.assign(document.createElement('input'), { type: 'hidden', name: 'files', value: JSON.stringify(files) }));
  document.body.append(form);
  form.submit();
  form.remove();
  toast(`⬇ Downloading ${files.length} renders as one .zip`);
});
$('#reelSelDelete').addEventListener('click', e => {
  const list = reelPickedRenders();
  if (!list.length) return clearReelPicked();
  const rated = list.filter(it => ratingOf(it.render)).length;
  confirmClick(e.currentTarget, rated ? `Sure? ${rated} ${rated > 1 ? 'are' : 'is'} rated` : `Sure? ${list.length} go`, () => {
    clearReelPicked();
    const n = list.length;
    deleteManySoon(list.map(it => ({ id: it.render.id, url: `/api/history/${it.entry.id}/renders/${it.render.id}`, run: () => deleteRenderNow(it.entry, it.render, { quiet: true }) })),
      `${n} render${n > 1 ? 's' : ''}`, () => { if (!$('#lightbox').hidden) lbRender(); renderReel(); });
  });
});

// Esc lets go of the selection (before it leaves full screen); Delete deletes it (press twice: Sure?); Ctrl+A picks
// every card shown.
document.addEventListener('keydown', e => {
  if (!$('#lightbox').hidden || document.querySelector('dialog[open]') || e.target.closest?.('input, textarea, select, [contenteditable], #assistant')) return;
  const [pick, del] = isView('history') ? [historyPick, '#historySelDelete'] : [reelPick, '#reelSelDelete'];
  if (e.key === 'Escape' && (pick.keys.size || (pick === reelPick && reelSelecting))) {
    e.stopPropagation();
    e.preventDefault();
    pick.clear();
    if (pick === reelPick && reelSelecting) $('#reelSelect').click();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && pick.keys.size) {
    e.preventDefault();
    $(del).click();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && (isView('history') || $('#reelGrid').checkVisibility?.())) {
    e.preventDefault();
    pick.all();
  }
}, true);

// ---------- your renders: size ----------
// The box is as tall as you drag it (or the whole window, in full screen); pictures are as big as 🔍 says, up to the
// height the box shows.

const REEL_MIN_H = 160;
const reelMaxH = () => Math.max(REEL_MIN_H, innerHeight - 90);

const CAPTION_H = 36; // the line under a tile: the idea's first words and the model
const CAPTION_MIN_H = 120;
function sizeReel() {
  const box = $('#reel');
  if (box.hidden) return;
  const h = inGallery() ? innerHeight - box.getBoundingClientRect().top - window.scrollY - 24 : saved.get('reelHeight', 400);
  const set = px => box.style.setProperty('--reel-h', `${Math.round(Math.min(reelMaxH(), Math.max(REEL_MIN_H, px)))}px`);
  set(h);
  // The Library fills the window exactly: whatever still sticks out under it (its own edges, the page's padding)
  // comes off, so the page itself has nothing to scroll and only the grid does.
  const over = inGallery() && !box.classList.contains('full') ? document.documentElement.scrollHeight - innerHeight - window.scrollY : 0;
  if (over > 0) set(h - over);
  const body = $('#reelBody');
  if (body.hidden || box.classList.contains('empty')) return;
  const room = Math.max(80, body.clientHeight - $('#reelFilters').offsetHeight - 28);
  const slider = $('#reelSize');
  // (One range everywhere, so the knob stands in the same place for the same size; pictures stop growing at what fits.)
  slider.value = saved.get('reelSize', 240);
  const captions = Math.min(Number(slider.value), room) >= CAPTION_MIN_H; // (small tiles: the caption is on hover only)
  box.classList.toggle('captions', captions);
  box.style.setProperty('--tile-h', `${Math.min(Number(slider.value), room - (captions ? CAPTION_H : 0))}px`);
  const grip = $('#reelGrip');
  grip.setAttribute('aria-valuemin', REEL_MIN_H);
  grip.setAttribute('aria-valuemax', reelMaxH());
  grip.setAttribute('aria-valuenow', Math.round(body.offsetHeight));
}

$('#reelSize').addEventListener('input', e => { saved.set('reelSize', Number(e.target.value)); sizeReel(); });
window.addEventListener('resize', () => { if (!$('#reel').hidden) sizeReel(); });

function setReelHeight(h) {
  saved.set('reelHeight', Math.round(Math.min(reelMaxH(), Math.max(REEL_MIN_H, h))));
  sizeReel();
}

// Drag the bottom edge (or focus it and press ↑ ↓) to make the box taller or shorter.
$('#reelGrip').addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  e.preventDefault();
  const grip = e.currentTarget;
  const from = e.clientY;
  const was = $('#reelBody').offsetHeight;
  grip.setPointerCapture(e.pointerId);
  grip.classList.add('dragging');
  const move = ev => setReelHeight(was + ev.clientY - from);
  const done = () => {
    grip.classList.remove('dragging');
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', done);
    grip.removeEventListener('pointercancel', done);
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', done);
  grip.addEventListener('pointercancel', done);
});
$('#reelGrip').addEventListener('keydown', e => {
  const step = { ArrowUp: -40, ArrowDown: 40, PageUp: -200, PageDown: 200 }[e.key];
  if (e.key === 'Home') setReelHeight(REEL_MIN_H);
  else if (e.key === 'End') setReelHeight(reelMaxH());
  else if (step) setReelHeight($('#reelBody').offsetHeight + step);
  else return;
  e.preventDefault();
});

// Full screen: the box fills the window, over everything but the lightbox. Esc (or the button) goes back.
function reelFullScreen(on) {
  const box = $('#reel');
  if (box.classList.contains('full') === on) return;
  box.classList.toggle('full', on);
  document.body.classList.toggle('reel-full', on);
  $('#reelFull .ico').textContent = on ? '⤡' : '⛶';
  $('#reelFull .lbl').textContent = on ? 'Exit full screen' : 'Full screen';
  $('#reelFull').setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
  $('#reelGrip').hidden = on || box.classList.contains('empty') || !reelOpen() || inGallery();
  sizeReel();
  if (on) $('#reelFull').focus();
}

$('#reelFull').addEventListener('click', () => reelFullScreen(!$('#reel').classList.contains('full')));
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !$('#reel').classList.contains('full') || !$('#lightbox').hidden || document.querySelector('dialog[open]')) return;
  if (e.target.closest?.('#assistant')) return;
  e.stopPropagation();
  reelFullScreen(false);
}, true);

$('#reelToggle').addEventListener('click', () => { saved.set('reelClosed', reelOpen()); renderReel(); pollRenders(); });
$('#reelKinds').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setReelFilter({ kind: b.dataset.kind }); });
$('#reelRated').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setReelFilter({ min: Number(b.dataset.min) === reelFilter.min ? 0 : Number(b.dataset.min), unrated: false }); });
$('#reelSession').addEventListener('click', () => setReelFilter({ session: !reelFilter.session }));
$('#reelHidden').addEventListener('click', () => setReelFilter({ hidden: !reelFilter.hidden }));
$('#reelModel').addEventListener('change', e => setReelFilter({ model: e.target.value }));
$('#reelFind').addEventListener('input', e => setReelFilter({ q: e.target.value }));
$('#reelEmpty').addEventListener('click', e => {
  if (!e.target.closest('[data-reel="all"]')) return;
  $('#reelFind').value = '';
  setReelFilter({ ...REEL_FILTER_NONE, q: '' });
});

// Opens the take a chained entry came from.
async function openSource(src) {
  const parent = await api('/api/history').then(h => { state.history = h; return h.find(e => e.id === src.entryId); }).catch(() => null);
  if (!parent) return toast('That take is no longer in Saved prompts.', true);
  openEntry(parent);
}

function createTake(index, count, model) {
  const chips = [...REFINE_CHIPS.common, ...(model?.motionVideo ? REFINE_CHIPS.character : model?.kind === 'video' ? REFINE_CHIPS.video : [])];
  const name = count > 1 ? `Take ${index + 1}` : 'Your prompt';
  const el = document.createElement('article');
  el.className = 'take';
  el.setAttribute('aria-label', name);
  el.style.setProperty('--m', model ? modelColor(model) : 'var(--hot)');
  el.innerHTML = `
    <div class="take-head">
      <span class="take-title">${count > 1 ? `Take <em>${index + 1}</em>` : 'Your <em>prompt</em>'}</span>
      <span class="status live">Waiting…</span>
      <span class="versions" hidden><button type="button" class="prev" aria-label="Previous version of ${esc(name)}">‹</button><span class="vlabel"></span><button type="button" class="next" aria-label="Next version of ${esc(name)}">›</button></span>
      <div class="take-actions">
        <button type="button" class="btn small save-edit" hidden>💾 Save edit</button>
        <button type="button" class="btn small primary copy" aria-label="Copy ${esc(name)}" disabled>Copy</button>
        <button type="button" class="icon-btn take-del" title="Delete this take and its renders" aria-label="Delete ${esc(name)}" disabled>🗑</button>
      </div>
    </div>
    <details class="take-thinking" hidden><summary>Brain thinking</summary><pre class="thinking-text"></pre></details>
    <div class="prompt-well">
      <div class="skeleton" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="prompt-view" hidden></div>
      <textarea class="prompt-text" spellcheck="true" aria-label="${esc(name)} text (editable)" hidden></textarea>
    </div>
    <div class="take-meta"><span class="meter"></span><span class="time"></span><span class="change"></span></div>
    <div class="render-zone" hidden></div>
    <form class="refine${model ? ' writing' : ''}"${model ? '' : ' hidden'}>
      <input spellcheck="true" placeholder="Tweak it… e.g. make it golden hour, add a dog" aria-label="What should change in ${esc(name)}?">
      <button type="submit" title="Refine (Enter)" aria-label="Refine ${esc(name)}">➜</button>
    </form>
    <div class="chips"${model ? ' inert' : ' hidden'}>${chips.map(([e, c]) => `<button type="button" class="chip-btn" data-instr="${esc(c)}">${e} ${esc(c)}</button>`).join('')}</div>`;
  el.dataset.panel = 'take';
  decoratePanel(el);
  const card = { el, index, view: 0, model, running: new Map(), rb: null, reserve: 0 };
  const ta = $('.prompt-text', el);
  updateMeter(card, ''); // the word count's row has its height from the start

  ta.addEventListener('input', () => {
    autosize(ta, card.reserve);
    updateMeter(card, ta.value);
    $('.save-edit', el).hidden = !cardDirty(card);
  });
  $('.copy', el).addEventListener('click', e => copyText(ta.value.trim(), e.currentTarget));
  $('.take-del', el).addEventListener('click', () => deleteTakeCard(card).catch(err => toast(err.message, true)));
  $('.save-edit', el).addEventListener('click', () => saveEdit(card));
  $('.prev', el).addEventListener('click', () => pageVersion(card, -1));
  $('.next', el).addEventListener('click', () => pageVersion(card, 1));
  $('.refine', el).addEventListener('submit', e => {
    e.preventDefault();
    const input = $('input', e.currentTarget);
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    tweakWhenFree(e.currentTarget, () => refineCard(card, text).then(ok => { if (ok) input.value = ''; }));
  });
  $('.chips', el).addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (!running()) return refineCard(card, b.dataset.instr);
    $('.refine input', el).value = b.dataset.instr; // while something cooks, the chip lines up like a typed tweak
    $('.refine', el).requestSubmit();
  });
  return card;
}

const versionsOf = card => state.entry?.variations?.[card.index]?.versions || [];

// 🗑 One take out of the set, with its renders (for good, like a deleted card: see deleteWarning). The last take
// takes the card with it. The other takes keep their numbers in order.
async function deleteTakeCard(card) {
  const entry = state.entry;
  if (!entry?.id || !entry.variations?.[card.index]) return;
  if (state.busy) return toast('Hold on, a prompt is still being written.', true);
  if (card.running.size || rendersNow.some(j => j.historyId === entry.id && j.index === card.index)) return toast('This take is still rendering: cancel the render first (✕ on its tile, or in the top bar).', true);
  if (card.deleting) return;
  const renders = entry.variations[card.index].renders?.length || 0;
  if (!saved.get('deleteWarned', false) && !(await deleteWarning())) return;
  else if (saved.get('deleteWarned', false) && !(await confirmInline(card, renders))) return;
  card.deleting = true;
  if (entry.variations.length === 1) {
    await deleteEntryNow(entry).finally(() => { card.deleting = false; });
    renderResults(null);
    return;
  }
  const { entry: fresh, left } = await api(`/api/history/${entry.id}/takes/${card.index}`, { method: 'DELETE' }).finally(() => { card.deleting = false; });
  const i = state.history.findIndex(x => x.id === entry.id);
  if (i >= 0 && fresh) state.history[i] = fresh;
  if (fresh) sessionCache.set(entry.id, fresh);
  forgetSeenImages();
  const timings = {};
  Object.entries(state.timings).forEach(([k, v]) => { const n = Number(k); if (n < card.index) timings[n] = v; else if (n > card.index) timings[n - 1] = v; });
  state.timings = timings;
  renderResults(fresh);
  if (isView('history')) renderHistory();
  toast(left ? `🗑️ Take deleted. ${left}` : `🗑️ Take deleted${renders ? ` with its ${renders} render${renders > 1 ? 's' : ''}` : ''}`, Boolean(left));
}
// 🗑 Delete all takes: the whole set goes, as a deleted Saved prompts card does (8 seconds to undo).
async function deleteAllTakes(entry, btn) {
  if (!entry.id) return;
  if (state.busy) return toast('Hold on, a prompt is still being written.', true);
  if (rendersNow.some(j => j.historyId === entry.id)) return toast('A take is still rendering: cancel its render first (✕ on its tile, or in the top bar).', true);
  const n = entry.variations.length;
  const go = () => {
    renderResults(null);
    deleteManySoon([{ id: entry.id, url: `/api/history/${entry.id}`, run: () => deleteEntryNow(entry, { quiet: true }) }], `${n} takes`, () => {
      if (isView('history')) renderHistory();
      if (!going.has(entry.id) && !state.entry && state.history.some(x => x.id === entry.id)) renderResults(entry); // ↶ Undo brings the takes back
    });
  };
  if (!saved.get('deleteWarned', false)) { if (await deleteWarning()) go(); return; }
  const rated = ratedIn(entry);
  confirmClick(btn, rated ? `Sure? ${rated} rated render${rated > 1 ? 's' : ''} go too` : `Sure? ${n} takes go`, go);
}
// Delete → Sure? on the take itself, once the warning was ticked away.
function confirmInline(card, renders) {
  const b = $('.take-del', card.el);
  if (b.dataset.sure) { delete b.dataset.sure; b.textContent = '🗑'; b.classList.remove('danger'); return Promise.resolve(true); }
  b.dataset.sure = '1';
  b.textContent = renders ? `Sure? ${renders} render${renders > 1 ? 's' : ''} go too` : 'Sure?';
  b.classList.add('danger');
  setTimeout(() => { if (b.dataset.sure) { delete b.dataset.sure; b.textContent = '🗑'; b.classList.remove('danger'); } }, 4000);
  return Promise.resolve(false);
}

// True when the textarea holds a non-empty edit that isn't saved as a version yet.
function cardDirty(card) {
  if (card.interrupted) return false;
  const v = versionsOf(card)[card.view];
  const text = $('.prompt-text', card.el).value.trim();
  return Boolean(v && text && text !== v.text);
}

async function flushEdits() {
  for (const c of state.cards) if (cardDirty(c)) await saveEdit(c, { quiet: true });
}

async function pageVersion(card, delta) {
  if (cardDirty(card)) {
    await saveEdit(card, { quiet: true });
    toast('💾 Your edit was saved as a new version');
  }
  showVersion(card, card.view + delta);
}

function updateMeter(card, text) {
  const meter = $('.meter', card.el);
  const n = countWords(text);
  const target = !state.entry?.manual && lengthTarget(card.model, state.entry?.length || state.length); // your own prompt has no target
  if (!text) { meter.textContent = target ? `target ${target[0]}–${target[1]} words` : '… words'; meter.className = 'meter dim'; return; } // greyed, holding its place
  if (!target) { meter.textContent = `${n} words`; meter.className = 'meter'; return; }
  const [lo, hi] = target;
  const ok = n >= lo * 0.85 && n <= hi * 1.15;
  meter.textContent = `${n} words · target ${lo}–${hi}${ok ? ' ✓' : ''}`;
  meter.className = `meter ${ok ? 'ok' : 'off'}`;
}

function setStatus(card, text, live = true) {
  const s = $('.status', card.el);
  s.hidden = !text;
  s.textContent = text || '';
  s.className = `status${live ? ' live' : ''}`;
}

function showStreaming(card, text, thinking, reasoningChars, reasoning) {
  if (reasoning !== undefined) showThinking(card, reasoning, thinking);
  const view = $('.prompt-view', card.el);
  card.partial = text || card.partial;
  if (!text) {
    if (thinking) setStatus(card, `🧠 Thinking…${reasoningChars ? ` ${reasoningChars >= 1000 ? `${(reasoningChars / 1000).toFixed(1)}k` : reasoningChars} chars` : ''}`);
    return;
  }
  setStatus(card, '✍️ Writing…');
  if (!card.reserve && view.hidden) reserveWell(card); // not laid out when the run started: now it is
  $('.skeleton', card.el).hidden = true;
  $('.prompt-text', card.el).hidden = true;
  view.hidden = false;
  view.textContent = text;
  view.insertAdjacentHTML('beforeend', '<span class="caret"></span>');
  updateMeter(card, text);
}

// A take that was cut off by an error: keep what arrived so nothing is lost.
function markInterrupted(card, text) {
  card.interrupted = true;
  card.el.classList.add('interrupted');
  const ta = $('.prompt-text', card.el);
  $('.skeleton', card.el).hidden = true;
  $('.prompt-view', card.el).hidden = true;
  ta.hidden = false;
  ta.value = text;
  ta.readOnly = true;
  requestAnimationFrame(() => autosize(ta, card.reserve));
  setStatus(card, '⚠️ Cut off, not saved', false);
  $('.copy', card.el).disabled = false;
  $('.refine', card.el).hidden = true;
  $('.chips', card.el).hidden = true;
  $('.versions', card.el).hidden = true;
  $('.render-zone', card.el).hidden = true;
}

// What the check against the theme found (kept on each version as `kept`), in plain words.
const keptLine = k => (!k ? '' : k.fixed?.length ? `✎ Put back: ${k.fixed.join(', ')}` : k.drift?.length ? `⚠ Not as in your idea: ${k.drift.join(', ')}` : k.checked ? '✓ Checked against your idea' : '');

function showThinking(card, text = '', thinking = false) {
  const fold = $('.take-thinking', card.el);
  fold.hidden = !text;
  const live = Boolean(thinking && text);
  // Only change the disclosure at a phase boundary. A reader can close or reopen it between updates.
  if (live !== Boolean(card.liveThinking) || !text) fold.open = live;
  card.liveThinking = live;
  const body = $('.thinking-text', fold);
  if (body.textContent === text) return;
  const follow = live && fold.open && body.scrollHeight - body.clientHeight - body.scrollTop <= 2;
  body.textContent = text;
  if (follow) body.scrollTop = body.scrollHeight;
}

function showVersion(card, i) {
  const versions = versionsOf(card);
  if (!versions.length) return;
  card.view = Math.max(0, Math.min(versions.length - 1, i));
  const v = versions[card.view];
  showThinking(card, v.reasoning);
  const ta = $('.prompt-text', card.el);
  $('.skeleton', card.el).hidden = true;
  $('.prompt-view', card.el).hidden = true;
  ta.hidden = false;
  ta.readOnly = false;
  ta.value = v.text;
  autosize(ta, card.reserve); // now, so the box never has its default height in between (the take would shrink, then grow)
  requestAnimationFrame(() => autosize(ta, card.reserve));
  updateMeter(card, v.text);
  setStatus(card, '');
  const canRefine = Boolean(card.model) && !card.model.fixedPrompt; // (a fixed prompt has nothing for a Brain to change)
  $('.copy', card.el).disabled = false;
  $('.take-del', card.el).disabled = !state.entry?.id;
  $('.save-edit', card.el).hidden = true;
  $('.refine', card.el).hidden = !canRefine;
  $('.chips', card.el).hidden = !canRefine;
  $('.chips', card.el).inert = false;
  $('.refine', card.el).classList.remove('writing');
  $('.versions', card.el).hidden = versions.length < 2;
  $('.vlabel', card.el).textContent = `v${card.view + 1}/${versions.length}`;
  $('.prev', card.el).disabled = card.view === 0;
  $('.next', card.el).disabled = card.view === versions.length - 1;
  $('.change', card.el).textContent = card.model?.fixedPrompt ? `🔒 The one prompt ${card.model.name} was trained on` : !canRefine ? 'Model deleted, so refining is off' : [v.instruction ? `↳ “${v.instruction}”` : '', keptLine(v.kept)].filter(Boolean).join(' · ');
  $('.change', card.el).title = $('.change', card.el).textContent; // (one line on screen; the whole of it here)
  const secs = card.view === versions.length - 1 ? state.timings[card.index] : null;
  $('.time', card.el).textContent = secs ? `⏱ ${secs.toFixed(1)}s` : '';
  renderZone(card);
}

// Wide screens: the takes scroll on their own, next to the steps. Narrow ones: the page scrolls, takes under the steps.
const stageScrolls = () => getComputedStyle($('.stage')).overflowY !== 'visible';

function renderResults(entry, { totalSecs } = {}) {
  $('#takesTabCount').textContent = entry?.variations?.length || '';
  state.entry = entry;
  renderCreationProgress();
  renderReel();
  const list = $('#resultsList');
  list.innerHTML = '';
  $('.stage').scrollTop = 0; // other takes: from the top (on wide screens the takes scroll on their own)
  state.cards = [];
  state.takeSeen = null;
  $('#resultsEmpty').hidden = Boolean(entry);
  if (state.booted) showStageTab('takes');
  renderStageHead(entry, { totalSecs });
  syncNewBtn();
  if (!entry) return;
  const model = modelById(entry.modelId);
  entry.variations.forEach((v, i) => {
    const card = createTake(i, entry.variations.length, model);
    state.cards.push(card);
    list.append(card.el);
    showVersion(card, v.versions.length - 1);
  });
  renderSharedBar(entry, false);
  setBusy(state.busy);
  if (entry.id) resumeRenders(entry);
}

// Swap the streaming placeholders for the saved takes, keeping the same card elements.
function adoptEntry(entry, totalSecs) {
  state.entry = entry;
  syncDurationNote(); // the line's clip is made now: its length may stretch the video
  state.cards = state.cards.filter(c => {
    if (entry.variations[c.index]) return true;
    if (c.partial && !state.stopping) { markInterrupted(c, c.partial); return true; }
    c.el.remove(); // stopped before it finished
    return false;
  });
  state.cards.forEach(c => { if (!c.interrupted) showVersion(c, entry.variations[c.index].versions.length - 1); });
  renderStageHead(entry, { totalSecs });
  setBusy(state.busy);
}

function setBusy(busy) {
  state.busy = busy;
  // Cooking? The button lines the next one up instead of waiting (a chain can't wait in line: it may stop and ask).
  $('#generateBtn').disabled = running() && chainOn();
  $('#generateBtn').classList.toggle('cooking', running());
  updateGenerateLabel();
  $('#stopBtn').hidden = !busy && !state.chainActive && !state.batchRun;
  syncNewBtn();
  drawLine();
  if (!running() && tweaks.length) setTimeout(pumpTweaks, 0); // tweaks first, then the next prompt in line
  else if (!running() && line.orders.length && !line.held && !line.pumping) setTimeout(pumpLine, 0); // queued during a refine or a chain
  $$('.take .save-edit, .take .versions button').forEach(el => { el.disabled = busy; }); // tweaks stay open: sent while busy, they line up
  if (!busy) state.cards.forEach(c => { if (!c.interrupted && versionsOf(c).length) { $('.prev', c.el).disabled = c.view === 0; $('.next', c.el).disabled = c.view === versionsOf(c).length - 1; } });
  $('#draftBtn').disabled = busy;
}

// Stop asks the server to cancel, so takes that already finished still arrive and are kept. Orders still in line
// carry on (✕ takes one out).
function stop() {
  if (line.running) line.running.stopped = true;
  const run = state.chainActive ? state.run : null;
  if (run && !run.stopped) {
    // Stopping a chain: no further steps, and its renders still in ComfyUI are cancelled.
    run.stopped = true;
    for (const r of state.renderRuns) {
      if (r.runId) api(`/api/runs/${r.runId}/cancel`, { method: 'POST' }).catch(() => r.controller.abort());
      else r.controller.abort();
    }
    $('#genLabel').textContent = 'Stopping…';
    toast('■ Chain stopped. Finished steps are kept');
  }
  const batch = state.batchRun;
  if (batch && !batch.stopped) {
    // Stopping a batch: nothing new starts, and its renders still in ComfyUI are cancelled. Finished ones stay.
    batch.stopped = true;
    for (const r of state.renderRuns) {
      if (r.runId) api(`/api/runs/${r.runId}/cancel`, { method: 'POST' }).catch(() => r.controller.abort());
      else r.controller.abort();
    }
    $('#genLabel').textContent = 'Stopping…';
  }
  if (!state.busy || state.stopping) return;
  state.stopping = true;
  $('#genLabel').textContent = 'Stopping…';
  if (state.runId) {
    api(`/api/runs/${state.runId}/cancel`, { method: 'POST' }).catch(() => state.controller?.abort());
    setTimeout(() => { if (state.stopping) state.controller?.abort(); }, 4000);
  } else {
    state.controller?.abort();
  }
}

// ---------- create: new session ----------

// New swaps places with Stop while a prompt is cooking, and has nothing to do on a blank slate.
function syncNewBtn() {
  const b = $('#newBtn');
  b.hidden = running() || line.pumping;
  b.disabled = !($('#theme').value.trim() || state.image || state.video || state.entry);
}

function setThemeQuietly(text) {
  const t = $('#theme');
  t.value = text;
  saved.set('theme', text);
  themeUndo = null;
  $('#themeUndo').hidden = true;
  sizeTheme();
}

// A clean slate: theme, image and takes go; the model, dials and workflow stay. The takes are already in Saved prompts.
async function newSession() {
  if (state.busy) return;
  await flushEdits();
  const before = { theme: $('#theme').value, image: state.image, video: state.video?.file ? state.video : null, entry: state.entry?.id ? state.entry : null, timings: state.timings };
  showError('');
  setThemeQuietly('');
  setImage(null);
  setExtras([]);
  setVideo(null);
  state.timings = {};
  closeRun();
  renderResults(null);
  setTitle('');
  setCreateWorkspace('create');
  window.scrollTo({ top: 0, behavior: scrollMode() });
  $('.director-steps').scrollTo({ top: 0, behavior: scrollMode() });
  $('#theme').focus({ preventScroll: true });
  announce('New session. The theme, image and takes are cleared.');
  const rendering = state.renderRuns.size ? ' Renders still running will land in the Library.' : '';
  toast(`✨ Fresh start.${before.entry ? ' Your takes are in Saved prompts.' : ''}${rendering}`, false, {
    label: '↶ Undo',
    run: () => {
      if (state.busy || state.entry) return toast('Too late to undo here. It\'s all in Saved prompts.', true);
      setThemeQuietly(before.theme);
      setImage(before.image);
      if (before.video) restoreVideo(before.video);
      if (before.entry) {
        state.timings = before.timings;
        renderResults(before.entry);
      }
      toast('↶ Back where you were');
    },
  });
}
$('#newBtn').addEventListener('click', newSession);

// Generate takes the form as it is right now, and runs it, or puts it in line if something is still going.
async function generate() {
  if (chainOn()) {
    if (lineBusy()) return toast('A chain can\'t wait in line: it may stop and ask you to pick. Run it once this is done.', true);
    return runChain();
  }
  const order = await takeOrder();
  if (order) return enqueue(order);
}

// ---------- create: the line ----------
// Every Generate is an order: the form as it was at the click (model, dials, theme, image, batch) and its render
// setup (workflow, LoRAs, sampler settings), so changing the form afterwards only changes the next one. Orders run
// one after another; a take's renders go on in ComfyUI while the next prompt is written. A failure puts the line on
// hold. ■ Stop stops only the one running.

const line = { orders: [], running: null, pumping: false, held: false, seq: 0 };
const running = () => state.busy || state.chainActive || Boolean(state.batchRun);
const lineBusy = () => running() || line.pumping || (line.orders.length > 0 && !line.held);
const lineNote = () => (line.orders.length ? ` · ${line.orders.length} more in line` : '');

async function takeOrder() {
  const batchList = pickedBatches();
  const body = await formRequest();
  if (!body) return null;
  const m = currentModel();
  const flow = state.workflows.find(f => f.id === activeWorkflowId(m.id));
  for (const b of batchList) if (b.sweep && b.sweep.workflowId !== flow?.id) { toast(`“${b.name}” cycles settings for another workflow. Open its Cycle settings on Batches and save it for this workflow.`, true); return null; }
  const renders = flow && (batchList.length > 0 || body.manual || saved.get(autoRenderKey(m.id), false));
  let finish;
  const done = new Promise(r => { finish = r; });
  return {
    id: ++line.seq,
    at: Date.now(),
    body,
    model: m,
    batches: structuredClone(batchList),
    render: renders ? structuredClone({ workflowId: flow.id, flowName: flow.name, loras: { tweaks: Object.fromEntries(flowLoras(flow).own.map(l => [l.key, { on: l.on, strength: l.strength, name: l.name }])), added: flow.loras?.added || [] }, overrides: flow.overrides || {}, ...(body.manual ? { count: state.manualRenders } : {}) }) : null,
    done,
    finish,
  };
}

const orderKey = o => JSON.stringify([o.body, o.batches, o.render]);

// Resolves once this order has run (or left the line).
function enqueue(order) {
  const last = line.orders.at(-1) || line.running;
  // A double click or a second Ctrl+Enter on the same form isn't a second order.
  if (last && order.at - last.at < 1000 && orderKey(last) === orderKey(order)) return last.done;
  line.orders.push(order);
  const waits = running() || line.pumping || line.orders.length > 1;
  line.held = false;
  drawLine();
  if (waits) {
    toast(`⏳ In line (${line.orders.length} waiting). Changing the form now won't change it`, false, { label: '✕ Take it out', run: () => dropOrder(order.id) });
  }
  pumpLine();
  return order.done;
}

async function pumpLine() {
  if (line.pumping) return;
  line.pumping = true;
  try {
    while (line.orders.length && !line.held && !running() && !tweaks.length) {
      const order = line.orders.shift();
      line.running = order;
      drawLine();
      const ok = await runOrder(order);
      line.running = null;
      order.finish();
      if (!ok && !order.stopped && line.orders.length) {
        line.held = true;
        toast(`⏸ The line is on hold: that one failed. ${line.orders.length} still waiting`, true);
      }
      // Whoever waited for this order (the assistant) reads the stage before the next order takes it.
      await new Promise(r => setTimeout(r, 0));
    }
  } finally {
    line.pumping = false;
    line.running = null;
    drawLine();
    syncNewBtn();
  }
}

// Returns false if it failed (the reason is on the stage).
async function runOrder(order) {
  closeRun();
  if (order.batches.length) return runBatches(order);
  const entry = await runGeneration(order.body, order.model, { rendersNext: Boolean(order.render) });
  try {
    if (!entry) return false;
    if (!order.render) return true;
    if (!state.comfy?.ok) await loadComfyStatus();
    if (!state.comfy?.ok) {
      showError(state.comfy?.error || 'ComfyUI is not reachable.');
      return false;
    }
    if (state.entry !== entry) return true; // you opened something else meanwhile; its render bar is still there
    state.cards.forEach(c => {
      if (!c.rb || c.interrupted) return;
      c.rb.workflowId = order.render.workflowId;
      if (order.render.count) {
        c.rb.count = order.render.count;
        const seg = $('.rb-count', c.el);
        if (seg) setActive(seg, c.rb.count);
      }
      const sel = $('.rb-wf', c.el);
      if (sel) sel.value = c.rb.workflowId;
      c.auto = true; // started by Generate itself (auto-render, a batch, your own prompt): the render tool counts these once
      const rendering = startRender(c, { setup: order.render });
      if (order.turnaround) rendering?.then(() => useTurnaround(entry.id, order.turnaround.sheet));
    });
    return true;
  } finally {
    state.cards.forEach(c => { if (c.pending) { c.pending = false; renderTiles(c); } }); // no render took its place
  }
}

// Takes an order out of line, with a toast to put it back where it was.
function dropOrder(id) {
  const i = line.orders.findIndex(o => o.id === id);
  if (i < 0) return toast('Too late: that one already started.', true);
  const [order] = line.orders.splice(i, 1);
  order.finish();
  if (!line.orders.length) line.held = false;
  drawLine();
  toast(`✕ Took “${cut(order.body.theme || 'From an image', 30)}” out of line`, false, {
    label: '↶ Undo',
    run: () => { line.orders.splice(Math.min(i, line.orders.length), 0, order); drawLine(); pumpLine(); },
  });
}

function orderLine(o) {
  const what = o.batches.length ? `🎞 ${o.batches.map(b => b.name).join(', ')}` : o.body.fixed ? `🔒 ${o.model.name}` : o.body.manual ? '✍️ your own prompt' : `${o.body.variations} take${o.body.variations > 1 ? 's' : ''}`;
  return [o.model.name, o.body.aspectRatio, what, o.render ? `🎨 ${o.render.flowName}` : 'no render', o.body.imageFile || o.body.image ? '🖼 image' : ''].filter(Boolean).join(' · ');
}

function drawLine() {
  syncHolds();
  const n = line.orders.length;
  $('#generateBtn').classList.toggle('cooking', running());
  updateGenerateLabel();
  $('#lineBox').hidden = !n;
  $('#lineBox').classList.toggle('held', line.held);
  if (!n) return;
  $('#lineHead').textContent = line.held ? `⏸ On hold · ${n} waiting` : `⏳ Up next · ${n}`;
  $('#lineGo').hidden = !line.held;
  $('#lineList').innerHTML = line.orders.map((o, i) => `<li data-id="${o.id}" style="--m:${modelColor(o.model)}">
    <span class="ln-n">${i + 1}</span>
    <span class="ln-main"><b>${esc(o.body.theme || 'From an image')}</b><small>${esc(orderLine(o))}</small></span>
    <button type="button" class="icon-btn ln-del" title="Take it out of line" aria-label="Take “${esc(cut(o.body.theme || 'From an image', 40))}” out of line">✕</button>
  </li>`).join('');
}

$('#lineList').addEventListener('click', e => {
  const li = e.target.closest('.ln-del') && e.target.closest('li');
  if (li) dropOrder(Number(li.dataset.id));
});
$('#lineGo').addEventListener('click', () => {
  line.held = false;
  showError('');
  drawLine();
  pumpLine();
});
$('#queueClear').addEventListener('click', e => confirmClick(e.currentTarget, 'Sure?', () => {
  const gone = line.orders.splice(0);
  gone.forEach(o => o.finish());
  line.held = false;
  drawLine();
  toast(`✕ Cleared the line (${gone.length})`, false, { label: '↶ Undo', run: () => { line.orders.unshift(...gone); drawLine(); pumpLine(); } });
}));

// Checks the Create form and turns it into a generate request (null, with the reason shown, if it can't run).
async function formRequest() {
  const m = currentModel();
  const theme = $('#theme').value.trim();
  showError('');
  if (!m) return showError('Pick a target model first. No models? Add one in the Models tab.');
  const motion = m.motionVideo ? videoForRequest() : null;
  if (m.motionVideo && state.video && !motion) return showError('Hold on, the motion video is still loading.');
  if (m.fixedPrompt) { // its one prompt goes as it is: no Brain, so LM Studio can be off
    if (!state.image) return showError(`Add a picture in your inputs: ${m.name} makes its video from it.`);
    await flushEdits();
    return { ...formBody(m, theme, null), manual: true, fixed: true, variations: 1 };
  }
  if (state.manual && !theme) {
    $('#theme').focus();
    return showError('Type or paste your prompt in Your prompt. With ✍️ your own prompt on, it\'s sent word for word.');
  }
  if (!theme && !state.image && !motion) {
    $('#theme').focus();
    return showError(m.motionVideo ? 'Give me something to work with: add your character and a motion video in your inputs, type a theme, or both.' : 'Give me something to work with: type a theme, add an image, or both.');
  }
  if (state.manual) { // no Brain: LM Studio can be off
    await flushEdits();
    return { ...formBody(m, theme, motion), manual: true, variations: 1 };
  }
  if (state.llmOk === false) await loadLlms();
  if (state.llmOk === false) return showError(`Can't reach LM Studio at ${state.settings.lmStudioUrl}. Its local server is off (quitting the LM Studio app turns it off too).`);
  const llm = selectedLlm();
  if (state.image && !m.noImage && llm?.vision === false) return showError(`${llm.name} is text-only and can't see images. Pick a vision model (👁) in the top bar.`);
  await flushEdits();
  return formBody(m, theme, motion);
}

function formBody(m, theme, motion) {
  const body = {
    modelId: m.id,
    theme,
    imageRole: effectiveRole(),
    aspectRatio: $('#aspect').value,
    resolution: $('#resolution').value,
    duration: m.kind === 'video' ? durationValue() : '',
    length: state.length,
    ...(state.look ? { look: state.look } : {}),
    ...(m.characterSheet && state.image && !m.noImage && state.sheet.trim() ? { characterSheet: state.sheet } : {}),
    temperature: Number($('#temperature').value),
    variations: state.variations,
    ...(m.noImage ? {} : state.image?.file ? { imageFile: state.image.file } : state.image?.dataUrl ? { image: state.image.dataUrl } : {}), // (a words-only model gets no picture)
    ...(state.image?.source && !m.noImage ? { source: state.image.source } : {}),
    ...(pictureSlots().length > 1 && !m.noImage ? { images: pictureSlots().slice(1).map((sl, i) => state.extras[i]?.file || null), imageSlots: pictureSlots().map(({ label, hint, optional }) => ({ label, hint, optional })) } : {}),
    ...(motion ? { video: motion } : {}),
    ...(m.kind === 'video' && state.line.voice && state.line.text.trim() && activeFlow()?.maps?.audio ? { line: { voice: state.line.voice, text: state.line.text.trim() } } : {}), // 🎙 what they say
  };
  if (state.image?.source && m.kind === 'video' && !m.motionVideo && !m.noImage) saved.set('animateModel', m.id);
  return body;
}

// Writes the takes for a request into the stage, streaming. Returns the saved history entry, or null.
// rendersNext: auto-render renders the takes when they're written, so each shows where its render will be.
async function runGeneration(body, m, { rendersNext = false } = {}) {
  setCreateWorkspace('results');
  // Placeholder entry so the stage header and meters work while streaming.
  state.entry = { ...body, modelName: m.name, modelKind: m.kind, variations: [] };
  state.timings = {};
  state.runId = null;
  state.stopping = false;
  $('#resultsEmpty').hidden = true;
  const list = $('#resultsList');
  list.innerHTML = '';
  const count = body.variations;
  state.cards = Array.from({ length: count }, (_, i) => createTake(i, count, m));
  state.cards.forEach(c => { c.pending = rendersNext; list.append(c.el); reserveWell(c); renderZone(c); });
  state.cards.forEach((c, i) => setStatus(c, i === 0 ? 'Warming up…' : 'Queued', i === 0));
  renderStageHead(state.entry, { running: true });
  state.controller = new AbortController();
  setBusy(true);
  setTitle(count > 1 ? `✍️ Take 1/${count}` : '✍️ Writing');
  announce(`Generating ${count > 1 ? `${count} takes` : 'a prompt'} for ${m.name}`);
  const stage = $('.stage');
  if (stageScrolls()) stage.scrollTo({ top: 0, behavior: scrollMode() });
  else if (stage.getBoundingClientRect().top < 70 || stage.getBoundingClientRect().top > innerHeight * 0.6) stage.scrollIntoView({ behavior: scrollMode(), block: 'start' });

  const t0 = performance.now();
  let takeStart = t0;
  let current = 0;
  let savedEntry = null;
  let failed = null;
  try {
    await streamApi('/api/generate', body, ev => {
      const card = state.cards[ev.index ?? current];
      if (ev.type === 'start') {
        state.runId = ev.runId;
        state.entry.llmName = ev.llmName;
        renderStageHead(state.entry, { running: true });
      } else if (ev.type === 'status' && state.cards[current]) {
        setStatus(state.cards[current], `⏳ ${ev.text}`);
      } else if (ev.type === 'sheet') {
        const samePerson = usesPlaceAndPerson(m, body.imageSlots)
          ? usesPlaceAndPerson(currentModel(), pictureSlots()) && state.extras[0]?.file === body.images?.[0]
          : !usesPlaceAndPerson(currentModel(), pictureSlots()) && (body.imageFile ? state.image?.file === body.imageFile : state.image?.dataUrl === body.image);
        if (state.image && samePerson && !state.sheet.trim()) setSheet(ev.text);
      } else if (ev.type === 'delta' && card) {
        showStreaming(card, ev.text, ev.thinking, ev.reasoningChars, ev.reasoning);
      } else if (ev.type === 'done' && card) {
        if (!body.manual) state.timings[ev.index] = (performance.now() - takeStart) / 1000; // (nothing was written)
        takeStart = performance.now();
        showStreaming(card, ev.text, false);
        $('.caret', card.el)?.remove();
        setStatus(card, '✓ Done', false);
        if (ev.kept) $('.change', card.el).textContent = keptLine(ev.kept); // (showVersion draws it again once saved)
        announce(`${count > 1 ? `Take ${ev.index + 1}` : 'Prompt'} done`);
        current = ev.index + 1;
        if (state.cards[current]) {
          setStatus(state.cards[current], 'Up next…');
          setTitle(`✍️ Take ${current + 1}/${count}`);
        }
      } else if (ev.type === 'error') {
        failed = ev.message;
        if (card && ev.partial) card.partial = ev.partial;
      } else if (ev.type === 'saved') {
        savedEntry = ev.entry;
      }
    }, state.controller.signal);
  } catch (err) {
    if (err.name !== 'AbortError') failed = friendly(err);
  }
  const stopped = state.stopping;
  state.controller = null;
  state.runId = null;
  setBusy(false);
  if (savedEntry) {
    savedEntry.llmName = state.entry.llmName;
    adoptEntry(savedEntry, (performance.now() - t0) / 1000);
    bumpHistoryBadge(1);
  } else {
    const keep = stopped ? [] : state.cards.filter(c => c.partial);
    state.cards.filter(c => !keep.includes(c)).forEach(c => c.el.remove());
    state.cards = keep;
    keep.forEach(c => markInterrupted(c, c.partial));
    if (keep.length) renderStageHead(state.entry); else renderResults(null);
  }
  state.stopping = false;
  if (failed) showError(failed);
  else if (stopped) toast(`${savedEntry ? `■ Stopped. Kept ${savedEntry.variations.length} finished take${savedEntry.variations.length > 1 ? 's' : ''}` : '■ Stopped'}${lineNote()}`);
  setTitle(failed ? '⚠️ Failed' : document.hidden && savedEntry ? '✓ Done' : '');
  loadLlms(); // a run can load a model or reveal that LM Studio went away
  return savedEntry;
}

// ＋ Add a take: one more for the set on the stage, from everything it was made with (the server reads the set),
// streamed into a new card at the end; the set's other takes stay as they are.
async function addTake() {
  const entry = state.entry;
  if (!entry?.id || entry.manual) return;
  if (running() || line.pumping) return toast('Hold on, something is still cooking. The take can be added when it\'s done.', true);
  const m = modelById(entry.modelId);
  if (!m) return toast('That model was deleted, so no more takes can be written for this set.', true);
  if (state.llmOk === false) await loadLlms();
  if (state.llmOk === false) return showError(`Can't reach LM Studio at ${state.settings.lmStudioUrl}. Its local server is off (quitting the LM Studio app turns it off too).`);
  const llm = selectedLlm();
  if (entry.imageFile && llm?.vision === false) return showError(`${llm.name} is text-only and can't see this set's image. Pick a vision model (👁) in the top bar.`);
  await flushEdits();
  showError('');
  const index = entry.variations.length;
  const count = index + 1;
  const card = createTake(index, count, m);
  state.cards.push(card);
  $('#resultsList').append(card.el);
  reserveWell(card);
  renderZone(card);
  setStatus(card, 'Warming up…', true);
  state.cards.forEach(c => { if (c !== card) $('.take-title', c.el).innerHTML = `Take <em>${c.index + 1}</em>`; }); // "Your prompt" becomes Take 1
  state.controller = new AbortController();
  state.runId = null;
  state.stopping = false;
  setBusy(true);
  setTitle(`✍️ Take ${count}`);
  card.el.scrollIntoView({ block: 'nearest', behavior: scrollMode() });
  const t0 = performance.now();
  let savedEntry = null;
  let failed = null;
  try {
    await streamApi('/api/generate', { entryId: entry.id, llmModel: llm?.id }, ev => {
      if (ev.type === 'start') state.runId = ev.runId;
      else if (ev.type === 'status') setStatus(card, `⏳ ${ev.text}`);
      else if (ev.type === 'delta') showStreaming(card, ev.text, ev.thinking, ev.reasoningChars, ev.reasoning);
      else if (ev.type === 'done') {
        state.timings[index] = (performance.now() - t0) / 1000;
        showStreaming(card, ev.text, false);
        $('.caret', card.el)?.remove();
        setStatus(card, '✓ Done', false);
        announce(`Take ${count} done`);
      } else if (ev.type === 'error') { failed = ev.message; if (ev.partial) card.partial = ev.partial; } else if (ev.type === 'saved') savedEntry = ev.entry;
    }, state.controller.signal);
  } catch (err) {
    if (err.name !== 'AbortError') failed = friendly(err);
  }
  state.controller = null;
  state.runId = null;
  setBusy(false);
  if (savedEntry) {
    savedEntry.llmName = entry.llmName;
    state.entry = savedEntry;
    syncDurationNote(); // the line's clip is made now: its length may stretch the video
    const i = state.history.findIndex(x => x.id === entry.id);
    if (i >= 0) state.history[i] = savedEntry;
    sessionCache.set(entry.id, savedEntry);
    showVersion(card, 0);
    renderStageHead(savedEntry);
    if (isView('history')) renderHistory();
  } else {
    card.el.remove();
    state.cards = state.cards.filter(c => c !== card);
    renderStageHead(entry);
    if (state.cards.length === 1) $('.take-title', state.cards[0].el).innerHTML = 'Your <em>prompt</em>';
  }
  state.stopping = false;
  if (failed) showError(failed);
  setTitle(failed ? '⚠️ Failed' : '');
  loadLlms();
}

// A tweak sent while something cooks (a prompt being written, a batch, a chain) waits here, its words kept in its box,
// and runs as soon as that's done, before the next prompt in line.
const tweaks = [];

function tweakWhenFree(form, run) {
  if (!running() && !tweaks.length) return run();
  if (form.classList.contains('lined-up')) return;
  const t = { form, run };
  tweaks.push(t);
  form.classList.add('lined-up');
  $('input', form).readOnly = true;
  $('button', form).title = 'Lined up: it runs when what\'s cooking is done';
  toast('⏳ Tweak lined up: it runs as soon as what\'s cooking is done', false, { label: '✕ Take it out', run: () => dropTweak(t) });
  if (!running()) pumpTweaks();
}

function freeTweakForm(form) {
  form.classList.remove('lined-up');
  $('input', form).readOnly = false;
  $('button', form).title = form.id === 'refineAllForm' ? 'Refine every take (Enter)' : 'Refine (Enter)';
}

function dropTweak(t) {
  const i = tweaks.indexOf(t);
  if (i < 0) return;
  tweaks.splice(i, 1);
  freeTweakForm(t.form);
}

async function pumpTweaks() {
  if (tweaks.pumping) return;
  tweaks.pumping = true;
  try {
    while (tweaks.length && !running()) {
      const t = tweaks.shift();
      freeTweakForm(t.form);
      await t.run(); // checks itself that its take is still there (the bar above the takes is redrawn when a set is done)
    }
  } finally {
    tweaks.pumping = false;
    if (!running() && line.orders.length && !line.held && !line.pumping) pumpLine();
  }
}

async function refineCard(card, instruction) {
  if (state.busy || !state.entry?.id || !card.model) return false;
  if (!state.cards.includes(card) || card.interrupted || !versionsOf(card).length) return false; // a lined-up tweak whose take is gone or never finished
  showError('');
  const llm = selectedLlm();
  if (state.entry.imageFile && llm?.vision === false) {
    showError(`${llm.name} is text-only and can't see this take's image. Pick a vision model (👁) in the top bar.`);
    return false;
  }
  const trigger = document.activeElement;
  const ta = $('.prompt-text', card.el);
  const before = ta.value;
  state.controller = new AbortController();
  state.runId = null;
  state.stopping = false;
  reserveWell(card, { floor: $('.prompt-well', card.el).clientHeight }); // the box keeps at least its height while the new text streams in
  const vs = $('.versions', card.el); // the version pager appears once the refine is saved: show it now so the head doesn't rewrap then
  if (vs.hidden) { vs.hidden = false; $('.vlabel', card.el).textContent = `v${card.view + 1}/${versionsOf(card).length}`; }
  setBusy(true);
  setStatus(card, `🔁 ${instruction}`);
  showThinking(card);
  setTitle('🔁 Refining');
  const t0 = performance.now();
  let savedEntry = null;
  let failed = null;
  try {
    await streamApi('/api/refine', {
      historyId: state.entry.id,
      index: card.index,
      baseIndex: card.view,
      instruction,
      currentText: ta.value,
      temperature: Number(state.entry.temperature),
    }, ev => {
      if (ev.type === 'start') state.runId = ev.runId;
      else if (ev.type === 'status') setStatus(card, `⏳ ${ev.text}`);
      else if (ev.type === 'delta') showStreaming(card, ev.text, ev.thinking, ev.reasoningChars, ev.reasoning);
      else if (ev.type === 'error') failed = ev.message;
      else if (ev.type === 'saved') savedEntry = ev.entry;
    }, state.controller.signal);
  } catch (err) {
    if (err.name !== 'AbortError') failed = friendly(err);
  }
  const stopped = state.stopping;
  state.controller = null;
  state.runId = null;
  state.stopping = false;
  setBusy(false);
  if (savedEntry) {
    savedEntry.llmName = state.entry.llmName;
    state.entry = savedEntry;
    syncDurationNote(); // the line's clip is made now: its length may stretch the video
    syncRunEntry(savedEntry);
    state.timings[card.index] = (performance.now() - t0) / 1000;
    showVersion(card, savedEntry.variations[card.index].versions.length - 1);
    announce(`Refined: ${instruction}`);
    autoRender([card]);
  } else {
    showVersion(card, card.view);
    ta.value = before;
    autosize(ta, card.reserve);
    updateMeter(card, before);
    $('.save-edit', card.el).hidden = !cardDirty(card);
  }
  if (failed) showError(failed);
  else if (stopped) toast('■ Stopped');
  setTitle('');
  if (trigger?.isConnected && !trigger.disabled) trigger.focus();
  loadLlms();
  return Boolean(savedEntry);
}

// Tweak all takes: the same change for every take on the stage, one after the other (each its own refine, so each
// gets a new version and its own auto-render). ■ Stop or a failure ends it; takes already refined keep it.
async function refineAll(instruction) {
  const cards = state.cards.filter(c => c.model && !c.interrupted && versionsOf(c).length);
  if (!cards.length) return false;
  await flushEdits();
  let done = 0;
  for (const card of cards) {
    if (!(await refineCard(card, instruction))) break;
    done++;
  }
  if (done === cards.length) announce(`All ${done} takes refined: ${instruction}`);
  else if (done) toast(`🔁 ${done} of ${cards.length} takes refined`);
  return done === cards.length;
}

async function saveEdit(card, { quiet = false } = {}) {
  const text = $('.prompt-text', card.el).value.trim();
  if (!text) return toast('An empty prompt can\'t be saved.', true);
  try {
    const entry = await api(`/api/history/${state.entry.id}`, { method: 'PATCH', body: { index: card.index, versionIndex: card.view, text } });
    entry.llmName = state.entry.llmName;
    state.entry = entry;
    syncRunEntry(entry);
    showVersion(card, entry.variations[card.index].versions.length - 1);
    if (!quiet) toast('💾 Saved as a new version');
  } catch (err) {
    toast(err.message, true);
  }
}

$('#createForm').addEventListener('submit', e => { e.preventDefault(); if ($('#createOptions').open) return; showStageTab('takes'); generate(); });
$('#stopBtn').addEventListener('click', stop);
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && isView('create') && !e.target.closest?.('.take, #assistant, dialog')) {
    e.preventDefault();
    showStageTab('takes');
    generate();
  }
  if (!$('#lightbox').hidden) {
    if (e.key === 'Escape') closeLightbox();
    else if (['ArrowLeft', 'ArrowRight'].includes(e.key) && !e.defaultPrevented && !e.target.closest?.('input, textarea, select, [role=separator], [contenteditable]')) { e.preventDefault(); stepLightbox(e.key === 'ArrowLeft' ? -1 : 1); }
    else if (/^[0-3]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest?.('input, textarea, select, [contenteditable]')) rateInLightbox(Number(e.key) || ratingOf(lb.items[lb.index]?.render));
    return;
  }
  // Esc that closes something (a dialog, a menu, the assistant) isn't also ■ Stop.
  if (document.querySelector('dialog[open]') || e.defaultPrevented || !$('#llmMenu').hidden || e.target.closest?.('#assistant')) return;
  if (e.key === 'Escape' && (state.busy || state.chainActive || state.batchRun)) stop();
});

// ---------- history ----------

function bumpHistoryBadge(delta) {
  const badge = $('#historyBadge');
  const n = Math.max(0, (Number(badge.textContent) || 0) + delta);
  badge.textContent = n;
  badge.hidden = !n;
}

// A delete you clicked waits a few seconds first, with ↶ Undo in the toast and where the Delete button was; what's
// going stays in place (dimmed) meanwhile, so nothing moves. Closing the page deletes right away.
const UNDO_MS = 8000;
const going = new Map(); // entry or render id → { timer, url, run }

function deleteSoon(id, url, what, run, redraw) {
  if (going.has(id)) return;
  const item = { url, run, what, until: Date.now() + UNDO_MS, timer: setTimeout(() => { stopWaiting(id); run().catch(err => { toast(err.message, true); redraw(); }); }, UNDO_MS) };
  item.tick = setInterval(() => countDown(id), 250);
  going.set(id, item);
  redraw();
  toast(goingText(item), false, { label: '↶ Undo', run: () => undoDelete(id, redraw) });
  $('#toast').dataset.going = id;
}

// On a render waiting to be deleted (its tile in Your renders, the Library and the take, and the full-screen view):
// greyed out, with the seconds left and ↶ Undo on top.
const goingIdOf = it => (going.has(it.render.id) ? it.render.id : going.has(it.entry.id) ? it.entry.id : null);
const goingLeft = id => `🗑 Deleting in ${secondsLeft(going.get(id))} s`;
function goingOverlay(id) {
  const box = document.createElement('div');
  box.className = 'going-over';
  box.innerHTML = `<span class="going-left" role="status" data-going-left="${esc(id)}">${goingLeft(id)}</span><button type="button" class="btn small primary" data-undo="${esc(id)}">↶ Undo</button>`;
  return box;
}
// Everything that shows a render waiting to be deleted, drawn again (after an Undo, or once it's gone).
function redrawGoing() {
  if (!$('#lightbox').hidden) lbRender();
  renderReel();
  state.cards.forEach(renderTiles);
  if (isView('history')) renderHistory();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-undo]');
  if (!b) return;
  e.stopPropagation();
  undoDelete(b.dataset.undo, redrawGoing);
}, true);

// "Deleting in 8 s": the seconds left to undo, on the card and in the toast, counted down as they pass.
const secondsLeft = item => Math.max(1, Math.ceil((item.until - Date.now()) / 1000));
const goingText = item => `🗑 Deleting ${item.what} in ${secondsLeft(item)} s`;
function countDown(id) {
  const item = going.get(id);
  if (!item) return;
  for (const el of document.querySelectorAll(`.hcard[data-id="${CSS.escape(id)}"] .hgoing`)) el.textContent = goingText(item);
  for (const el of document.querySelectorAll(`[data-going-left="${CSS.escape(id)}"]`)) el.textContent = goingLeft(id);
  const t = $('#toast');
  if (!t.hidden && t.dataset.going === id && t.firstChild?.nodeType === Node.TEXT_NODE) t.firstChild.nodeValue = goingText(item);
}

// Several at once (a selection): each waits in `going` (so it dims, and its own Undo works), under one countdown and
// one ↶ Undo for them all. list: [{ id, url, run }]; what: "3 renders".
function deleteManySoon(list, what, redraw) {
  const gid = `many-${Date.now()}`;
  const until = Date.now() + UNDO_MS;
  for (const x of list) going.set(x.id, { url: x.url, run: x.run, what, until, group: gid });
  const group = { what, until, members: list.map(x => x.id) };
  group.timer = setTimeout(async () => {
    stopWaiting(gid);
    let done = 0;
    const warnings = [];
    for (const x of list) {
      const item = going.get(x.id);
      if (item?.group !== gid) continue; // undone, or already deleted another way
      stopWaiting(x.id);
      try {
        const left = await item.run();
        if (left) warnings.push(left);
        done++;
      } catch (err) { warnings.push(err.message); }
    }
    redraw();
    if (warnings.length) toast(`${done} of ${list.length} deleted. ${warnings[0]}`, true);
    else if (done) toast(`🗑️ ${done === list.length ? what : done} deleted`);
  }, UNDO_MS);
  group.tick = setInterval(() => { countDown(gid); group.members.forEach(countDown); }, 250);
  going.set(gid, group);
  redraw();
  toast(goingText(group), false, { label: '↶ Undo', run: () => undoDelete(gid, redraw) });
  $('#toast').dataset.going = gid;
}

// It's being deleted now (its time is up, or the assistant does it): no second delete later.
function stopWaiting(id) {
  const item = going.get(id);
  clearTimeout(item?.timer);
  clearInterval(item?.tick);
  going.delete(id);
}

function undoDelete(id, redraw) {
  let item = going.get(id);
  if (!item) return toast('Too late: it is already deleted.', true);
  if (item.group) { id = item.group; item = going.get(id); } // one of several: Undo keeps them all
  if (!item) return toast('Too late: it is already deleted.', true);
  for (const m of item.members || []) if (going.get(m)?.group === id) going.delete(m);
  clearTimeout(item.timer);
  clearInterval(item.tick);
  going.delete(id);
  redraw();
  toast('↶ Kept. Nothing was deleted');
}

// "Delete this card?": what a delete takes with it, before the first delete, until you tick "Don't show this
// again" (then Delete → Sure? does it, as before). Resolves to whether to go ahead.
async function deleteWarning() {
  const dlg = $('#deleteDlg');
  $('#ddQuiet').checked = false;
  dlg.returnValue = '';
  dlg.showModal();
  await new Promise(resolve => dlg.addEventListener('close', resolve, { once: true }));
  if (dlg.returnValue !== 'ok') return false;
  if ($('#ddQuiet').checked) saved.set('deleteWarned', true);
  return true;
}

// The switch and pass count save immediately, whether changed in Settings or the confirmation dialog.
const DOD_OFF = 'An ordinary delete may leave the contents recoverable until the disk reuses the space.';
const wipeTimes = passes => passes === 7 ? 'seven times' : 'three times';
function showDodWipe(on, passes) {
  state.dodWipe = Boolean(on);
  state.dodPasses = passes === 7 ? 7 : 3;
  for (const box of $$('.dod-box')) {
    box.classList.toggle('on', state.dodWipe);
    $('.switch input', box).checked = state.dodWipe;
    $('.dod-state', box).textContent = state.dodWipe ? 'On' : 'Off';
    $('.dod-passes', box).hidden = !state.dodWipe;
    for (const button of $$('[data-passes]', box)) {
      const active = Number(button.dataset.passes) === state.dodPasses;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }
  $('#wipeDodHint').textContent = state.dodWipe
    ? `Files are written over ${wipeTimes(state.dodPasses)} and checked. If a check fails, the file stays for another try. SSDs and snapshots may keep older copies.`
    : DOD_OFF;
}
async function setDodWipe(on, passes = state.dodPasses) {
  const previous = [state.dodWipe, state.dodPasses];
  showDodWipe(on, passes);
  const controls = $$('.dod-box input, .dod-box button, #wipeBtn, #wipeGo, #wipeSure');
  for (const control of controls) control.disabled = true;
  try {
    const s = await api('/api/settings', { method: 'PUT', body: { dodWipe: on, dodPasses: passes } });
    if (s.dodWipe !== on || (s.dodPasses ?? 3) !== passes) throw new Error('Restart Prompt Maker in Settings → Updates to use this option.');
    if (state.settings) Object.assign(state.settings, { dodWipe: on, dodPasses: passes });
    toast(on ? `🛡 DoD wipe is on. Files are written over ${wipeTimes(passes)} and checked before deletion.` : 'DoD wipe is off. Deletes are ordinary deletes again.');
  } catch (err) {
    showDodWipe(...previous);
    $('#wipeSure').checked = false;
    toast(`Couldn't save DoD wipe. ${err.message}`, true);
  } finally {
    for (const control of controls) control.disabled = false;
    $('#wipeGo').disabled = !$('#wipeSure').checked;
  }
}
for (const input of $$('.dod-box input')) input.addEventListener('change', () => setDodWipe(input.checked));
for (const button of $$('.dod-passes button')) button.addEventListener('click', () => setDodWipe(true, Number(button.dataset.passes)));

// 🗑 Delete everything (Settings → Data & updates): the dialog says what goes, the tick unlocks the button, then the
// server deletes it all (DELETE /api/history) and the page starts afresh, without what the form remembered either.
// The window's own storage keeps old copies of what was typed, which only go while the window is closed: the page
// hands its settings to the server (keep), and a last dialog closes the window.
const WORK_KEYS = ['theme', 'image', 'imageSource', 'extras', 'video', 'line', 'sheet', 'manual', 'chain'];
$('#wipeBtn').addEventListener('click', async () => {
  const dlg = $('#wipeDlg');
  // A page newer than the app that's running (updated, not restarted yet): the old app would leave copies behind.
  const live = await api('/api/settings').catch(() => null);
  if (live && !('dodWipe' in live)) return toast('Restart Prompt Maker first (Settings → Data & updates → ↻ Restart Prompt Maker): this page is newer than the app that\'s running, and the older one would leave copies behind.', true);
  const entries = await api('/api/history').catch(() => state.history || []);
  const renders = entries.reduce((n, e) => n + e.variations.reduce((m, v) => m + (v.renders?.length || 0), 0), 0);
  $('#wipeWhat').textContent = entries.length
    ? `${entries.length} saved prompt${entries.length === 1 ? '' : 's'} and ${renders} picture${renders === 1 ? '' : 's'} and video${renders === 1 ? '' : 's'} made from them will be deleted.`
    : 'Your saved prompts are empty already; what may be left of earlier work will be deleted.';
  $('#wipeSure').checked = false;
  $('#wipeGo').disabled = true;
  showDodWipe(live?.dodWipe ?? state.dodWipe, live?.dodPasses ?? state.dodPasses);
  dlg.returnValue = '';
  dlg.showModal();
  await new Promise(resolve => dlg.addEventListener('close', resolve, { once: true }));
  if (dlg.returnValue !== 'ok') return;
  $('#wipeBtn').disabled = true;
  toast(state.dodWipe ? '🛡 Writing over and deleting everything… This can take a few minutes.' : '🗑 Deleting everything…');
  try {
    const work = new Set(WORK_KEYS.map(k => `pm.${k}`));
    const keep = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!work.has(k)) keep[k] = localStorage.getItem(k);
    }
    const { prompts, renders: gone, left, window: win, dodWipe, dodPasses } = await api('/api/history', { method: 'DELETE', body: { confirm: 'everything', keep } });
    for (const k of work) localStorage.removeItem(k);
    sessionStorage.clear();
    const note = left ? `Cleanup incomplete. ${left}`
      : `🗑️ Deleted everything. ${prompts} saved prompt${prompts === 1 ? '' : 's'}, ${gone} render${gone === 1 ? '' : 's'}.${dodWipe ? ` Files were written over ${wipeTimes(dodPasses)} and checked.` : ''}`;
    if (win === 'open') return wipeLastStep(note);
    // Prompt Maker's own window isn't open, so this page runs in another browser: the one place left that
    // Prompt Maker can't clear.
    sessionStorage.setItem('pm.wiped', `${note}${OWN_BROWSER}`);
    location.reload();
  } catch (err) {
    $('#wipeBtn').disabled = false;
    toast(`Couldn't delete everything: ${err.message}`, true);
  }
});
// The last step: the window closes, so what it remembered can go. "Later" works too: it goes whenever the window
// is next closed.
const OWN_BROWSER = ' Out of reach: what this browser itself remembers of what you typed. To clear it, delete this site\'s data in the browser\'s settings.';
let wipeAfter = ' What this window remembered goes when you close it.';
function wipeLastStep(note) {
  const dlg = $('#wipeDoneDlg');
  $('#wipeDoneWhat').textContent = note;
  dlg.returnValue = '';
  dlg.showModal();
  dlg.addEventListener('close', () => {
    sessionStorage.setItem('pm.wiped', `${note}${wipeAfter}`);
    location.reload();
  }, { once: true });
}
$('#wipeClose').addEventListener('click', async e => {
  e.currentTarget.disabled = true;
  const { closed } = await api('/api/window/close', { method: 'POST' }).catch(() => ({ closed: false }));
  if (closed) window.close(); // (the window is gone with its browser by now; this is for a page that outlives it)
  setTimeout(() => {
    // Still here. The window is closed and cleared, so this page is open in another browser; or the window
    // couldn't be closed from here (Windows), and you close it.
    if (closed) wipeAfter = OWN_BROWSER;
    $('#wipeDoneWhy').textContent = closed
      ? 'Prompt Maker\'s own window is closed and cleared. This page is open in another browser, which keeps what you typed in files of its own: delete this site\'s data in that browser\'s settings to finish.'
      : 'Close Prompt Maker\'s window yourself now (the ✕ at its corner), then open it again to start fresh.';
    $('#wipeClose').hidden = true;
    $('#wipeLater').textContent = 'OK';
  }, closed ? 1500 : 0);
});
$('#wipeSure').addEventListener('change', e => { $('#wipeGo').disabled = !e.target.checked; });
{
  const note = sessionStorage.getItem('pm.wiped');
  if (note) { sessionStorage.removeItem('pm.wiped'); setTimeout(() => toast(note, /Cleanup incomplete|couldn|may still|Out of reach/.test(note)), 600); }
}

// The page is closing: what was waiting to be deleted goes now.
window.addEventListener('pagehide', () => {
  for (const [id, item] of going) {
    clearTimeout(item.timer);
    clearInterval(item.tick);
    going.delete(id);
    if (item.url) fetch(item.url, { method: 'DELETE', keepalive: true }).catch(() => {});
  }
});

const ratedIn = entry => entry.variations.flatMap(v => v.renders || []).filter(r => ratingOf(r)).length;

// Deletes an entry for good (Saved prompts's Delete once its Undo time is over, and the assistant after you confirm).
// Returns a note if ComfyUI's copies may be out of reach.
async function deleteEntryNow(entry, { quiet = false } = {}) {
  for (const id of [entry.id, ...entry.variations.flatMap(v => (v.renders || []).map(r => r.id))]) stopWaiting(id);
  const { left } = await api(`/api/history/${entry.id}`, { method: 'DELETE' });
  historyDeletes++;
  state.history = state.history.filter(x => x.id !== entry.id);
  forgetEntry(entry);
  forgetSeenImages();
  bumpHistoryBadge(-1);
  renderHistoryFilters();
  if (isView('history')) renderHistory();
  if (!quiet) toast(left ? `🗑️ Deleted. ${left}` : '🗑️ Deleted', Boolean(left));
  return left || null;
}

// Counts deletes, so a list fetched before one can't bring the deleted card back.
let historyDeletes = 0;

// Opening Saved prompts shows the card that is open on Create (further down the list, it's revealed and scrolled to).
function revealCurrentCard() {
  const i = state.history.findIndex(e => e.id === state.entry?.id);
  if (i >= state.historyLimit) state.historyLimit = Math.ceil((i + 1) / 48) * 48;
}

async function loadHistory() {
  try {
    const deletes = historyDeletes;
    const list = await api('/api/history');
    if (deletes === historyDeletes) state.history = list;
  } catch (err) {
    toast(err.message, true);
  }
  $('#historyBadge').textContent = state.history.length;
  $('#historyBadge').hidden = !state.history.length;
  renderHistoryFilters();
  revealCurrentCard();
  renderHistory();
  $('#historyList .hcard.current')?.scrollIntoView({ block: 'nearest' });
}

function renderHistoryFilters() {
  const names = [...new Map(state.history.map(e => [e.modelId, e.modelName])).entries()];
  if (state.historyFilter && !names.some(([id]) => id === state.historyFilter)) state.historyFilter = '';
  const box = $('#historyFilters');
  const key = JSON.stringify(names);
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.innerHTML = [['', 'All models'], ...names].map(([id, name]) => {
      const m = modelById(id);
      return `<button type="button" class="chip-btn" data-id="${esc(id)}" style="--m:${id ? modelColor(m || { id }) : 'var(--text-2)'}">${id ? `${kindIcon(m?.kind)} ` : ''}${esc(name)}</button>`;
    }).join('');
  }
  $$('button', box).forEach(b => b.setAttribute('aria-pressed', b.dataset.id === state.historyFilter));
}

// An entry's shape for its card: a usual ratio as it is; an odd one (13:7, from a typed size) as that size, or in a word.
const USUAL_RATIOS = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '9:21', '4:5', '5:4']);
function shapeLabel(e) {
  const a = e.aspectRatio || '';
  if (!a || USUAL_RATIOS.has(a)) return a;
  if (/\d\s*[×x]\s*\d/.test(e.resolution || '')) return e.resolution;
  const [w, h] = a.split(':').map(Number);
  return w > h ? 'landscape' : w < h ? 'portrait' : a;
}

// The look a saved prompt was written with: its own copy of the name (your own look, kept even after it's deleted),
// else the built-in's label.
const lookTagOf = e => (!e.look || e.manual ? '' : e.lookName ? `${customLook(e.look)?.emoji ? `${customLook(e.look).emoji} ` : ''}${e.lookName}` : lookName(e.look));

// Where a card's title starts telling it apart: prompts pasted with the same opening ("integrated_multimodal_description
// [Shot 1] Live-action, cinematic, …") all looked alike on their cards, so a title sharing its first 24+ characters
// with another one starts at the word where they part, after an "…". The same title saved twice stays whole.
function distinctTitles(titles) {
  const sorted = [...new Set(titles.map(t => t.toLowerCase()))].sort();
  const lcp = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  const cut = new Map(sorted.map((t, i) => [t, Math.max(i ? lcp(t, sorted[i - 1]) : 0, i < sorted.length - 1 ? lcp(t, sorted[i + 1]) : 0)]));
  return t => {
    const n = cut.get(t.toLowerCase()) || 0;
    if (n < 24) return t;
    const start = t.lastIndexOf(' ', n) + 1;
    return start && start < t.length - 8 ? `…${t.slice(start)}` : t;
  };
}

function renderHistory() {
  const q = $('#historySearch').value.trim().toLowerCase();
  const items = state.history.filter(e =>
    (!state.historyFilter || e.modelId === state.historyFilter) &&
    (!state.historyFav || e.favorite) &&
    (!q || [e.theme, e.modelName, e.batch, ...e.variations.flatMap(v => v.versions.map(x => x.text))].join('\n').toLowerCase().includes(q))).sort((a, b) => (saved.get('historySort', 'newest') === 'oldest' ? 1 : -1) * String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  $('#historyCount').textContent = state.history.length ? (items.length === state.history.length ? state.history.length : `${items.length} of ${state.history.length}`) : '';
  const list = $('#historyList');
  // Remember keyboard focus across the re-render.
  const focused = document.activeElement?.closest?.('.hcard') && document.activeElement.dataset.act
    ? { id: document.activeElement.closest('.hcard').dataset.id, act: document.activeElement.dataset.act } : null;
  $('#historySelectAll').hidden = !items.length;
  if (!items.length) {
    const none = !state.history.length;
    list.innerHTML = `<div class="empty" style="grid-column:1/-1">
      <div class="empty-art" aria-hidden="true"><span></span><span></span><span></span></div>
      <h3>${none ? 'Nothing here yet' : 'No matches'}</h3>
      <p>${none ? 'Every prompt you write lands here automatically.' : 'Try a different search, model or the Bookmarks filter.'}</p>
      ${none ? '<div class="try"><button type="button" class="btn primary" data-go="create">✦ Make your first prompt</button></div>' : ''}</div>`;
    $('[data-go]', list)?.addEventListener('click', () => showView('create'));
    return;
  }
  let group = '';
  const shown = items.slice(0, state.historyLimit);
  const shortTitle = distinctTitles(state.history.map(e => e.theme || ''));
  list.innerHTML = shown.map(e => {
    const g = dayGroup(e.createdAt);
    const heading = g !== group ? `<h2 class="hgroup">${g}</h2>` : '';
    group = g;
    const m = modelById(e.modelId);
    const color = modelColor(m || { id: e.modelId });
    const first = e.variations[0].versions.at(-1).text;
    const takes = e.variations.length;
    const edits = e.variations.reduce((n, v) => n + v.versions.length - 1, 0);
    const putBack = [...new Set(e.variations.flatMap(v => v.versions.flatMap(x => x.kept?.fixed || [])))];
    const checked = putBack.length ? `✎ put back: ${putBack.slice(0, 3).join(', ')}${putBack.length > 3 ? '…' : ''}` : e.variations.some(v => v.versions.some(x => x.kept?.checked)) ? '✓ checked against your idea' : '';
    const bits = [shapeLabel(e), e.duration, takes > 1 ? `${takes} takes` : '', edits ? `${edits} tweak${edits > 1 ? 's' : ''}` : '', checked].filter(Boolean);
    const title = e.theme || 'No theme: built from the image';
    const allRenders = e.variations.flatMap(v => v.renders || []);
    const renderCount = allRenders.length;
    const cover = allRenders.length ? allRenders.reduce((a, b) => (a.createdAt > b.createdAt ? a : b)).files[0] : null;
    const videoPrompt = cover?.kind === 'video' || (e.modelKind || m?.kind) === 'video';
    return `${heading}
      <article class="hcard${e.id === state.entry?.id ? ' current' : ''}${going.has(e.id) ? ' going' : ''}${historyPick.keys.has(e.id) ? ' picked' : ''}" data-id="${esc(e.id)}" data-key="${esc(e.id)}" style="--m:${color}"${e.id === state.entry?.id ? ' aria-current="true" title="Open on Create"' : ''}>
        <div class="hthumb hopen${cover || e.imageFile ? '' : ' textonly'}" data-act="open" aria-hidden="true">
          ${cover ? mediaTag(cover, { hover: true }) : e.imageFile ? `<img src="/images/${esc(e.imageFile)}" alt="" loading="lazy">` : kindIcon(e.modelKind)}
          ${cover ? `<span class="tag kind">🎨 ${renderCount} render${renderCount > 1 ? 's' : ''}</span>` : e.imageFile ? `<span class="tag kind">${e.manual ? '🖼️ image' : { reference: '🎯 reference', recreate: '🪞 recreate', animate: '🎬 animate', character: e.video ? '🧍 character · 🕺 motion' : '🧍 character' }[e.imageRole] || ''}</span>` : ''}
          ${lookTagOf(e) ? `<span class="tag kind" title="The look picked under the theme">${esc(lookTagOf(e))}</span>` : ''}
        </div>
        ${videoPrompt ? `<span class="hvideo"><span aria-hidden="true">▶</span> ${cover?.kind === 'video' ? 'Video' : 'Video prompt'}</span>` : ''}
        <button type="button" class="hstar${e.favorite ? ' on' : ''}" data-act="fav" aria-pressed="${Boolean(e.favorite)}" aria-label="Bookmark this prompt: ${esc(title)}" title="${e.favorite ? 'Remove prompt bookmark' : 'Bookmark this prompt to reuse. Rate the artwork in Library.'}">${bookmarkIcon}</button>
        <div class="hbody">
          <div class="hmeta"><span class="tag model">${kindIcon(e.modelKind)} ${esc(e.modelName)}</span>${e.chain ? `<span class="tag chain" title="Part of a chain run. Open it to see every step">⛓ step ${e.chain.step + 1}</span>` : ''}${e.batch ? `<span class="tag batch" title="From the batch “${esc(e.batch)}”">🎞 ${esc(e.batch)}</span>` : ''}${e.manual ? '<span class="tag" title="You wrote this prompt yourself: it was sent word for word, no Brain">✍️ your own prompt</span>' : ''}${e.source ? `<span class="hsrc" title="${esc(takeLabel(e.source))}">⬑ from ${esc(e.source.modelName)}</span>` : ''}<span>${esc(bits.join(' · '))}</span><span>· ${esc(timeAgo(e.createdAt))}</span></div>
          <div class="htheme hopen${e.theme ? '' : ' none'}" data-act="open" title="${esc(title.slice(0, 300))}">${esc(e.theme ? shortTitle(e.theme) : title)}</div>
          ${e.manual && first === e.theme ? '' : `<p class="hprompt">${esc(first)}</p>`}
          <div class="hactions">
            <button type="button" class="btn small" data-act="copy" aria-label="Copy ${takes > 1 ? `all ${takes} takes` : 'prompt'}: ${esc(title)}">${takes > 1 ? `Copy all ${takes}` : 'Copy'}</button>
            ${going.has(e.id) ? `<span class="hgoing" role="status">${goingText(going.get(e.id))}</span><button type="button" class="btn small primary open" data-act="undo" aria-label="Undo deleting: ${esc(title)}">↶ Undo</button>` : `<button type="button" class="btn small danger" data-act="delete" aria-label="Delete: ${esc(title)}" title="Deletes it for good: its prompts, input image, motion video, spoken line and renders, here and in ComfyUI. You get a few seconds to undo">Delete</button>
            <button type="button" class="btn small open" data-act="open" aria-label="Open: ${esc(title)}">Open →</button>`}
          </div>
        </div>
      </article>`;
  }).join('') + (items.length > shown.length ? `<button type="button" class="btn more" data-act="more">Show ${Math.min(48, items.length - shown.length)} more (${items.length - shown.length} left)</button>` : '');
  if (focused) $(`.hcard[data-id="${CSS.escape(focused.id)}"] button[data-act="${focused.act}"]`, list)?.focus();
  const shownIds = new Set(shown.map(e => e.id));
  for (const k of historyPick.keys) if (!shownIds.has(k) || going.has(k)) historyPick.keys.delete(k);
  historyPick.draw();
}

// Picking Saved prompts cards (see cardPicker): the bar at the bottom deletes them, with everything they hold.
const historyPick = cardPicker({
  grid: () => $('#historyList'),
  card: '#historyList > .hcard',
  host: () => $('#historyList'),
  edge: () => ({ top: $('.topbar')?.getBoundingClientRect().bottom || 0, bottom: innerHeight, by: n => scrollBy(0, n) }),
  free: t => !t.closest('button, input, select, a, label, .hcard, .toolbar, .empty'),
  show: () => {
    const n = historyPick.keys.size;
    $('#historySel').hidden = !n;
    $('#historySelCount').textContent = `${n} selected`;
    $('#historySelectNone').hidden = !n;
  },
});
$('#historyList').addEventListener('click', historyPick.click, true);
$('#view-history').addEventListener('pointerdown', historyPick.press);
$('#historySelClear').addEventListener('click', historyPick.clear);
$('#historySelectNone').addEventListener('click', historyPick.clear);
$('#historySort').value = saved.get('historySort', 'newest');
$('#historySort').addEventListener('change', e => { saved.set('historySort', e.target.value); state.historyLimit = 48; renderHistory(); });
$('#historySelectAll').addEventListener('click', () => { historyPick.all(); announce(`${historyPick.keys.size} selected`); });
$('#historySelDelete').addEventListener('click', async e => {
  const list = state.history.filter(x => historyPick.keys.has(x.id) && !going.has(x.id));
  if (!list.length) return historyPick.clear();
  const n = list.length;
  const go = () => {
    historyPick.clear();
    deleteManySoon(list.map(entry => ({ id: entry.id, url: `/api/history/${entry.id}`, run: () => deleteEntryNow(entry, { quiet: true }) })), `${n} prompt${n > 1 ? 's' : ''}`, renderHistory);
  };
  if (!saved.get('deleteWarned', false)) {
    if (await deleteWarning()) go();
    return;
  }
  const rated = list.reduce((k, entry) => k + ratedIn(entry), 0);
  confirmClick(e.currentTarget, rated ? `Sure? ${rated} rated render${rated > 1 ? 's' : ''} go too` : `Sure? ${n} go`, go);
});

$('#historySearch').addEventListener('input', () => { state.historyLimit = 48; renderHistory(); });
$('#historyFilters').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  state.historyFilter = b.dataset.id;
  state.historyLimit = 48;
  renderHistoryFilters();
  renderHistory();
});
$('#historyFav').addEventListener('click', e => {
  state.historyFav = !state.historyFav;
  e.currentTarget.setAttribute('aria-pressed', state.historyFav);
  e.currentTarget.innerHTML = `${bookmarkIcon} Bookmarks`;
  renderHistory();
});
$('#historyList').addEventListener('click', async e => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  if (btn.dataset.act === 'more') {
    state.historyLimit += 48;
    renderHistory();
    return;
  }
  const id = btn.closest('.hcard').dataset.id;
  const entry = state.history.find(x => x.id === id);
  if (!entry) return;
  try {
    if (btn.dataset.act === 'copy') {
      copyText(takesText(entry.variations.map(v => v.versions.at(-1).text)), btn);
    } else if (btn.dataset.act === 'fav') {
      Object.assign(entry, await api(`/api/history/${id}`, { method: 'PATCH', body: { favorite: !entry.favorite } }));
      if (state.entry?.id === id) state.entry.favorite = entry.favorite;
      renderHistory();
    } else if (btn.dataset.act === 'delete') {
      const rated = ratedIn(entry);
      const go = () => deleteSoon(entry.id, `/api/history/${entry.id}`, 'it', () => deleteEntryNow(entry), renderHistory);
      if (!saved.get('deleteWarned', false)) {
        if (await deleteWarning()) go();
      } else {
        confirmClick(btn, rated ? `Sure? ${rated} rated render${rated > 1 ? 's' : ''} go too` : 'Sure?', go);
      }
    } else if (btn.dataset.act === 'undo') {
      undoDelete(id, renderHistory);
    } else if (going.has(id)) {
      // On its way out: only ↶ Undo works.
    } else if (btn.dataset.act === 'open') {
      await openEntry(entry);
    }
  } catch (err) {
    toast(err.message, true);
  }
});

// Every copy of an entry the page holds: the stage, Saved prompts, earlier runs and the chain run each may have their own.
const copiesOf = id => new Set([state.entry, ...state.history, ...sessionCache.values(), ...(state.run?.entries || [])].filter(e => e?.id === id));

// A deleted (or re-starred) render changes every view at once, so no stale thumbnail stays on screen.
function forgetRender(updated) {
  for (const e of copiesOf(updated.id)) e.variations.forEach((v, i) => { v.renders = (updated.variations[i]?.renders || []).slice(); });
  if (state.entry?.id === updated.id) state.cards.forEach(renderTiles);
  renderReel();
  if (state.run) renderRunStrip();
  if (isView('gallery')) renderReel();
  if (isView('history')) renderHistory();
}

// A deleted entry leaves nothing of itself on this page either: not on the stage, among earlier runs or in a chain
// run, as a link from the takes made from it, or in the Create form. What Create shows of it goes first (its picture, motion
// video, theme and spoken line, and its takes), each step on its own, so that a redraw that fails further down
// can't keep any of it on the page (1.33.0 to 1.34.1: Your renders threw while a render ran, and the picture and
// theme stayed on Create).
function forgetEntry(entry) {
  const step = (what, fn) => { try { fn(); } catch (err) { console.warn(`Forgetting a deleted entry: ${what}: ${err.message}`); } };
  step('its takes', () => { if (state.entry?.id === entry.id) renderResults(null); });
  for (const e of state.history) if (e.source?.entryId === entry.id) delete e.source;
  step('its picture', () => {
    const img = state.image;
    const onlyItsImage = entry.imageFile && img?.file === entry.imageFile && !state.history.some(e => e.imageFile === img.file);
    if (img && (onlyItsImage || img.source?.entryId === entry.id)) {
      setImage(null);
      // A copy made for the form (of one of its renders) that nothing else uses goes too.
      if (img.file && !state.history.some(e => e.imageFile === img.file) && !line.orders.some(o => o.body.imageFile === img.file)) api(`/api/images/${encodeURIComponent(img.file)}`, { method: 'DELETE' }).catch(() => {});
    }
  });
  step('its other pictures', () => {
    const files = new Set((entry.images || []).filter(Boolean));
    if (files.size && state.extras.some(x => x && files.has(x.file) && !state.history.some(e => (e.images || []).includes(x.file)))) setExtras(state.extras.map(x => (x && files.has(x.file) ? null : x?.file || null)));
  });
  step('its motion video', () => {
    // Its motion video is deleted with it (unless another entry or a prompt in line uses it), so the form can't keep it.
    const vid = state.video?.file;
    if (vid && vid === entry.video?.file && !state.history.some(e => e.video?.file === vid) && !line.orders.some(o => o.body.video?.file === vid)) setVideo(null);
  });
  step('its theme', () => {
    if (entry.theme && $('#theme').value.trim() === entry.theme.trim()) {
      $('#theme').value = ''; // not replaceTheme: its undo would bring the deleted words back
      $('#theme').dispatchEvent(new Event('input'));
    }
  });
  step('its line', () => {
    if (entry.line?.text && state.line?.text?.trim() === entry.line.text.trim()) {
      $('#lineText').value = '';
      setLine({ voice: state.line.voice, text: '' });
    }
  });
  sessionCache.delete(entry.id);
  step('Your renders', renderReel);
  step('the run strip', () => {
    if (!state.run?.entries.some(e => e.id === entry.id)) return;
    state.run.entries = state.run.entries.filter(e => e.id !== entry.id);
    for (const [k, it] of state.run.picks) if (it.entry.id === entry.id) state.run.picks.delete(k);
    if (state.run.entries.length) renderRunStrip(); else closeRun();
  });
}

// Turns a workflow's LoRAs to exactly these ([{ name, strength, key?, added? }]): its own on at their strength or off,
// the ones it doesn't have added. (Reopening a saved prompt, using a dropped file's recipe.) Resolves once saved.
function useLoras(flow, list) {
  const used = list.map(x => ({ ...x }));
  const take = fits => { const i = used.findIndex(fits); return i >= 0 ? used.splice(i, 1)[0] : null; };
  const l = flow.loras;
  for (const n of l.nodes) {
    // The workflow's own LoRA by its node (it may have loaded another file in its place), else by its file.
    const u = take(x => x.key === n.key) || take(x => !x.added && !x.key && x.name === n.name);
    const next = { on: Boolean(u), strength: u ? u.strength : n.strength, ...(u && u.name !== n.name ? { name: u.name } : {}) };
    if (next.on === n.on && next.strength === n.strength && !next.name) delete l.tweaks[n.key]; else l.tweaks[n.key] = next;
  }
  for (const a of l.added) { const u = take(x => x.name === a.name); a.on = Boolean(u); if (u) a.strength = u.strength; }
  for (const u of used) l.added.push({ name: u.name, strength: u.strength, on: true });
  saveLoras(flow, { now: true });
  renderLoraPanel();
  return loraSaving;
}

// The rest of what an entry was made with: its batch, and how its newest render was made (workflow,
// renders per take, seed, LoRAs, sampler settings), so the next Generate or Render works the same way.
async function restoreSetup(entry) {
  const b = entry.batch && batches().find(x => x.name === entry.batch);
  setBatchPick(b ? b.id : '');
  const renders = entry.variations.flatMap(v => v.renders || []);
  const r = renders.slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  const flow = r && state.workflows.find(f => f.id === r.workflowId && f.modelId === entry.modelId);
  if (!flow) return;
  pickWorkflow(entry.modelId, flow.id, { syncTakes: false });
  // Renders per take: as recorded, else how many each take got with that workflow (older entries).
  const count = clampInt(r.count ?? Math.max(...entry.variations.map(v => (v.renders || []).filter(x => x.workflowId === flow.id && x.versionIndex === r.versionIndex).length)), 1, BATCH_MAX);
  state.cards.forEach(c => {
    if (!c.rb) return;
    c.rb.count = count;
    if (!takeRenders(c).length) c.rb.workflowId = flow.id;
    renderZone(c);
  });
  renderSharedBar(entry, false);
  // The seed the run started at (a ×N run gets one seed after another).
  const take = entry.variations.find(v => (v.renders || []).includes(r)).renders;
  const first = take.slice(-count).find(x => x.workflowId === flow.id) || r;
  if (first.seed != null && flow.seed?.inputs) await setSeed(flow, { mode: r.seedMode || flow.seed.mode, value: first.seed });
  if (flow.loras) {
    useLoras(flow, r.loras || []);
    loraFilesChanged(r.loras).then(names => { if (names.length) toast(`⚠️ ${loraChangedNote(names)}`, true); });
  }
  if (r.overrides && JSON.stringify(r.overrides) !== JSON.stringify(flow.overrides || {})) {
    const patch = { ...Object.fromEntries(Object.keys(flow.overrides || {}).map(k => [k, null])), ...r.overrides };
    await api(`/api/workflows/${flow.id}`, { method: 'PUT', body: { overridePatch: patch } }).catch(() => {});
    await loadWorkflows();
  }
  renderWorkflowPicker();
  state.cards.forEach(c => c.rb && renderZone(c));
}

// Puts an entry's setup back into the Create form: model, dials, theme, image and takes.
async function loadForm(entry) {
  await flushEdits();
  if (modelById(entry.modelId)) {
    selectModel(entry.modelId, { values: entry });
  } else {
    toast(`Model "${entry.modelName}" no longer exists, so refining is off.`, true);
  }
  if (($('#theme').value || '') !== (entry.theme || '')) replaceTheme(entry.theme || '', { focus: false });
  if (entry.imageRole) state.imageRole = entry.imageRole;
  setExtras(entry.images || []);
  if (entry.look && !lookKnown(entry.look)) {
    setLook('', { persist: false });
    toast(`Your look “${entry.lookName || 'that one'}” was deleted since, so the Brain picks the look.`);
  } else setLook(entry.look || '', { persist: false });
  const src = entry.source;
  setImage(entry.imageFile ? { file: entry.imageFile, ...(src ? { source: { entryId: src.entryId, index: src.index, renderId: src.renderId, file: src.file, modelName: src.modelName, seed: src.seed } } : {}) } : null);
  if (modelById(entry.modelId)?.motionVideo) restoreVideo(entry.video);
  if (entry.characterSheet) setSheet(entry.characterSheet);
  if (entry.line || state.line.text) setLine(entry.line ? { voice: entry.line.voice?.id || '', text: entry.line.text || '' } : { voice: '', text: '' }, { persist: false });
  setVariations(entry.variations.length, { persist: false });
  if (!entry.fixed && Boolean(entry.manual) !== state.manual) setManual(entry.manual); // (a fixed prompt is the model's, not ✍️ yours)
  showError('');
}

// From the viewer, `take` and `seen` (the render's gallery key) say which render you came from: its take is put on
// the version it was rendered from and the render ringed; with `only` the other takes are kept out of sight.
async function openEntry(entry, { take = null, seen = null, only = false } = {}) {
  // (A batch renders the takes on the stage: opening another entry would hand it the wrong ones.)
  if (state.busy || state.chainActive || state.batchRun) return toast('Hold on, something is still cooking. Stop it or wait.', true);
  if (entry.chain) return openRun(entry);
  if (entry.joined) { // a joined video has no form to put back: it opens full screen
    const items = galleryItems().filter(it => it.entry.id === entry.id);
    if (items.length) openLightbox(items, 0, { fromGallery: true });
    return;
  }
  await loadForm(entry);
  closeRun();
  state.timings = {};
  showView('create');
  renderResults(entry);
  const card = take != null ? state.cards.find(c => c.index === take) : null;
  if (card) {
    const render = takeRenders(card).find(r => seen?.startsWith(`${r.id}/`));
    if (render?.versionIndex != null) showVersion(card, render.versionIndex);
    state.takeSeen = render ? seen : null;
    markTakeSeen();
    if (only && state.cards.length > 1) showOnlyTake(card);
  }
  setCreateWorkspace('results');
  await restoreSetup(entry);
  requestAnimationFrame(() => {
    const stage = $('.stage');
    if (card && !card.el.hidden && state.cards.length > 1) card.el.scrollIntoView({ block: 'start' }); // its take in view, the others around it
    else if (stage.getBoundingClientRect().left < 40) stage.scrollIntoView({ block: 'start' }); // single-column layout
    else window.scrollTo({ top: 0 });
  });
}

// Just the take a render came from on the stage; a line above it says so and brings the others back.
function showOnlyTake(card) {
  state.cards.forEach(c => { c.el.hidden = c !== card; });
  const bar = document.createElement('div');
  bar.className = 'take-only';
  bar.innerHTML = `<span>Showing take ${card.index + 1} of ${state.cards.length}</span><button type="button" class="btn small">Show all takes</button>`;
  $('button', bar).addEventListener('click', () => { state.cards.forEach(c => { c.el.hidden = false; }); bar.remove(); });
  $('#resultsList').prepend(bar);
}

// The take's tile of the render you came from (Open original prompt in the viewer) gets the Library's ring.
function markTakeSeen() {
  $$('.take .rtile').forEach(t => t.classList.toggle('seen', Boolean(state.takeSeen) && t.dataset.key === state.takeSeen));
}

// ---------- models editor ----------

const NEW_MODEL = {
  name: '',
  kind: 'image',
  description: '',
  instructions: `## What this model is
-

## Prompt structure
-

## Vocabulary that works
-

## Avoid
-

## Using an attached image
- Reference:
- Recreate:

## Aspect ratio & length
- `,
  examples: [],
  aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
  resolutions: [],
  durations: [],
  defaults: { aspectRatio: '1:1', resolution: '', duration: '', temperature: 0.8, length: 'medium' },
  lengthGuide: { short: '≈40–70 words', medium: '≈80–130 words', long: '≈150–220 words' },
  sources: [],
};

// ---------- Brains (Models → Brains) ----------

let modelsPane = saved.get('modelsPane', 'models');
let modelEditOpen = false;
function showModelEditor(open) {
  modelEditOpen = open;
  $('#modelsPane').hidden = modelsPane !== 'models' || !open;
  $('#modelCatalog').hidden = modelsPane !== 'models' || open;
}
function modelReadiness(m) {
  const flows = workflowsFor(m.id);
  if (!state.workflowsLoaded) return 'Checking setup…';
  if (!flows.length) return 'Prompt writing only · add a workflow to render';
  if (!state.comfy) return 'Checking connection…';
  if (!state.comfy.ok) return 'Start ComfyUI to make pictures or videos';
  if (!state.health?.checkedAt) return 'Connected · checking model files…';
  if (flows.every(f => flowTrouble(f.id))) return 'Setup needed · missing files or tools';
  return 'Ready on this computer';
}
function renderModelCatalog() {
  const grid = $('#modelCatalogGrid');
  const html = state.models.map(m => {
    const needs = m.guide?.youNeed || (m.motionVideo ? 'A character picture and a motion video.' : m.characterSheet ? 'A clear picture of your person.' : workflowsFor(m.id).some(f => f.maps?.image) ? 'A starting picture.' : 'Your idea in a few words.');
    return `<article class="catalog-model" style="--m:${modelColor(m)}"><div class="catalog-kind">${m.kind === 'video' ? 'Video' : 'Picture'} model</div><h2>${esc(m.name)}</h2><p>${esc(modelPurpose(m))}</p><p class="catalog-needs"><b>You need</b> ${esc(needs)}</p><p class="catalog-ready">${esc(modelReadiness(m))}</p><div class="row"><button type="button" class="btn small primary" data-catalog-use="${esc(m.id)}">Use this model</button><button type="button" class="btn small" data-catalog-edit="${esc(m.id)}">Customize</button></div></article>`;
  }).join('');
  if (grid.dataset.key !== html) { grid.dataset.key = html; grid.innerHTML = html; } // (redrawn only when it changes: ComfyUI's status comes in every few seconds while it's down)
}
$('#modelCatalogGrid').addEventListener('click', e => {
  const use = e.target.closest('[data-catalog-use]');
  const edit = e.target.closest('[data-catalog-edit]');
  if (use) { selectModel(use.dataset.catalogUse); showView('create'); setCreateWorkspace('create', { focus: true }); }
  if (edit) guardDirty(edit.dataset.catalogEdit, () => editModel(edit.dataset.catalogEdit));
});
$('#customizeModels').addEventListener('click', () => showModelEditor(true));
$('#backToModels').addEventListener('click', () => guardDirty('__catalog', () => {
  if (state.dirty) editModel(state.editId || state.models[0]?.id, { customize: false });
  showModelEditor(false);
  renderModelCatalog();
}));
let brainSort = saved.get('brainSort', 'fit');
let brainSortDirection = savedBrainSortDirection('brainSortDirection', brainSort);
const brainFilter = loadBrainFilter('brainFilters');
function showModelsPane(pane, { push = true } = {}) {
  modelsPane = pane === 'brains' ? 'brains' : 'models';
  saved.set('modelsPane', modelsPane);
  showModelEditor(modelEditOpen);
  $('#modelsIntro').hidden = false;
  $('#brainsPane').hidden = modelsPane !== 'brains';
  if (push) showView(modelsPane === 'brains' ? 'brains' : 'models');
}

// One card per Brain, the best for the "Best for" model first. Brains you haven't used or checked go in a fold.
function renderBrains() {
  // The Brains on this computer (cloud ones, hundreds of them, are a filter away).
  $('#brainCount').textContent = state.llms.filter(m => !m.cloud).length || state.llms.length || '';
  if ($('#brainsPane').hidden) return;
  const pick = $('#brainTarget');
  const target = modelById(pick.value) ? pick.value : state.modelId;
  pick.innerHTML = state.models.map(m => `<option value="${esc(m.id)}">${m.kind === 'video' ? '🎬' : '📷'} ${esc(m.name)}</option>`).join('');
  pick.value = target || '';
  const model = modelById(pick.value);
  const inUse = selectedLlm()?.id;
  const q = $('#brainSearch').value.trim();
  renderBrainSortButtons('.brain-sort button', brainSort, brainSortDirection);
  const order = {
    fit: (a, b) => (b.m.id === inUse) - (a.m.id === inUse) || isKept(b.m, model) - isKept(a.m, model) || b.fit.score - a.fit.score || (b.m.stats?.runs || 0) - (a.m.stats?.runs || 0) || byName(a.m, b.m),
    recent: (a, b) => byBrainSort('recent', brainSortDirection)(a.m, b.m),
    name: (a, b) => byBrainSort('name', brainSortDirection)(a.m, b.m),
    creator: (a, b) => byBrainSort('creator', brainSortDirection)(a.m, b.m),
    size: (a, b) => byBrainSort('size', brainSortDirection)(a.m, b.m),
    rating: (a, b) => byBrainSort('rating', brainSortDirection)(a.m, b.m),
  }[brainSort] || (() => 0);
  $('#brainFilters').innerHTML = brainFilterControls(brainFilter);
  const ranked = state.llms
    .filter(brainFilterTest(brainFilter))
    .filter(m => brainMatch(m, q))
    .map(m => ({ m, fit: brainFit(m, model) }))
    .sort(order);
  // Ranked by fit, Brains with no record yet wait in a fold; searching or sorting another way shows them all.
  const fresh = brainSort === 'fit' && !q && !isFiltered(brainFilter) ? ranked.filter(x => isNewBrain(x.m) && x.m.id !== inUse && !isKept(x.m, model)) : [];
  $('#brainList').innerHTML = ranked.filter(x => !fresh.includes(x)).map(x => brainCard(x.m, x.fit, model, inUse, q)).join('');
  $('#brainListNew').innerHTML = fresh.map(x => brainCard(x.m, x.fit, model, inUse)).join('');
  $('#brainsNew').hidden = !fresh.length;
  $('#brainsNew > summary').textContent = `${fresh.length} Brain${fresh.length > 1 ? 's' : ''} you haven't used or checked yet`;
  const empty = $('#brainsEmpty');
  empty.hidden = ranked.length > 0;
  empty.textContent = (q || isFiltered(brainFilter)) && state.llms.length ? `No Brain matches${q ? ` "${q}"` : ''}${isFiltered(brainFilter) ? ` ${brainFilterLabel(brainFilter)}` : ''}.`
    : state.llmOk === false ? (state.lmsInstalled === false ? "LM Studio isn't on this computer yet, so there are no Brains to show." : 'LM Studio is not reachable, so there are no Brains to show. Start its server (see the banner at the top).')
    : 'No models in LM Studio yet. Get one below, or download one in LM Studio, and it shows up here.';
  // No Brain that can see (none at all, or LM Studio not here): one click gets Qwen3-VL through LM Studio's own downloader.
  const local = !state.settings || isLocalLmsUrl(state.settings.lmStudioUrl);
  const noVision = state.llmOk && !state.llms.some(m => m.vision && !m.cloud);
  const notHere = state.llmOk === false && state.lmsInstalled === false;
  $('#brainsGet').hidden = !local || !(noVision || notHere);
  $('#brainsGetBtn').textContent = notHere ? '⬇ Set up LM Studio' : '⬇ Get a Brain that can see';
  $('#brainsGetHint').textContent = notHere ? 'LM Studio, with a Brain that can see (Qwen3-VL): nothing to type.' : state.llms.some(m => !m.cloud) ? 'Your Brains can\'t look at pictures. Qwen3-VL can (3 to 6 GB; LM Studio picks the size for your computer).' : 'Qwen3-VL, which looks at your pictures and writes your prompts (3 to 6 GB; LM Studio picks the size for your computer).';
}
$('#brainsGetBtn').addEventListener('click', () => openLmsSetup());

$('#brainSearch').addEventListener('input', renderBrains);
wireBrainFilter($('#brainFilters'), brainFilter, 'brainFilters', renderBrains);
$$('.brain-sort button').forEach(b => b.addEventListener('click', () => {
  ({ sort: brainSort, direction: brainSortDirection } = nextBrainSort(brainSort, brainSortDirection, b.dataset.sort));
  saved.set('brainSort', brainSort);
  saved.set('brainSortDirection', brainSortDirection);
  renderBrains();
}));

function brainCard(m, fit, model, inUse, q = '') {
  const s = m.stats || {};
  const speed = brainSpeed(m);
  const fails = [s.room && `ran out of room ${s.room}×`, s.empty && `empty ${s.empty}×`, s.refused && `refused ${s.refused}×`].filter(Boolean).join(' · ');
  const k = n => (n >= 1000 ? `${Math.round(n / 1024)}k` : String(n));
  const size = [m.params, m.quant, m.sizeBytes && `${(m.sizeBytes / 1e9).toFixed(1)} GB`, m.contextLoaded ? `room for ${k(m.contextLoaded)} tokens` : m.context ? `up to ${k(m.context)} tokens` : ''].filter(Boolean).join(' · ');
  const record = kind => {
    const r = m.record?.[kind];
    return r?.takes ? `${r.takes} take${r.takes > 1 ? 's' : ''} · ${r.rendered} rendered${r.fav ? ` · ⭐ ${r.fav}` : ''}` : '<span class="muted">none yet</span>';
  };
  const checking = state.brainCheck?.id === m.id;
  const note = thinkNote(m);
  // 📌 Your picks, all in one line: a chip per model you keep this Brain for (✕ lets it go) and a menu to add one.
  // The menu lists the model in Best for first.
  const picks = (m.keptFor || []).map(modelById).filter(Boolean);
  const unkept = state.models.filter(x => !picks.includes(x)).sort((a, b) => (b === model) - (a === model));
  const keepTip = 'It stays at the top of the Brain menu whenever you make something with that model';
  return `<li class="brain${m.id === inUse ? ' current' : ''}" data-id="${esc(m.id)}">
    <div class="brain-head">
      <span class="brain-name">${highlight(m.name, q)}</span>
      ${m.publisher ? `<span class="brain-creator muted small">by ${highlight(m.publisher, q)}</span>` : ''}
      ${m.id === inUse ? '<span class="tag ok">in use</span>' : ''}
      ${m.cloud ? `<span class="tag cloud" title="Your prompts go to ${esc(m.cloud)}">☁️ ${esc(m.cloud)}</span>` : m.loaded ? '<span class="tag">loaded</span>' : ''}
      <span class="tag">${m.vision ? '👁 sees images' : m.vision === false ? 'text-only' : 'vision unknown'}</span>
      ${m.tools ? '<span class="tag" title="Trained for tool calling, which ✦ Ask uses">🛠 tools</span>' : ''}
      ${size ? `<span class="muted small">${esc(size)}</span>` : ''}${(fit => (fit ? `<span class="muted small brain-size"><i class="fit-dot ${fit.level}" aria-hidden="true"></i>${esc(fit.text)}</span>` : ''))(brainCardFit(m))}
      ${lastUsedAt(m) ? `<span class="muted small">· used ${timeAgo(lastUsedAt(m))}</span>` : ''}
      <span class="brain-actions">
        <button type="button" class="btn small" data-act="system-prompt" aria-haspopup="dialog">System prompt</button>
        ${m.id === inUse ? '' : '<button type="button" class="btn small" data-act="use">▶ Use</button>'}
        ${checking ? '<button type="button" class="btn small" data-act="stop">■ Stop</button>'
          : `<button type="button" class="btn small" data-act="check" title="Loads it in LM Studio (unloading the model there now), writes an image and a video prompt${m.vision !== false ? ' and looks at a test image' : ''}"${state.brainCheck ? ' disabled' : ''}>⚡ Quick check</button>`}
      </span>
    </div>
    <div class="brain-picks">
      ${picks.length ? '<span class="brain-picks-label">📌 Your pick for</span>' : ''}
      ${picks.map(x => `<span class="pick-chip">${esc(x.name)}<button type="button" data-act="unkeep" data-model="${esc(x.id)}" aria-label="Stop keeping ${esc(m.name)} for ${esc(x.name)}" title="No longer your pick for ${esc(x.name)}">✕</button></span>`).join('')}
      ${unkept.length ? `<select data-act="keep" aria-label="Keep ${esc(m.name)} for a model" title="${keepTip}">
        <option value="">${picks.length ? '＋ Another model…' : '📌 Keep for a model…'}</option>
        ${unkept.map(x => `<option value="${esc(x.id)}">${x.kind === 'video' ? '🎬' : '📷'} ${esc(x.name)}</option>`).join('')}
      </select>` : ''}
    </div>
    ${fit.why ? `<p class="brain-fit${fit.proven ? '' : ' muted'}">${fit.proven && fit.solid ? `✓ From your renders: good for ${esc(model.name)} (${esc(fit.why)})` : `For ${esc(model.name)}: ${esc(fit.why)}`}</p>` : ''}
    <div class="brain-facts">
      <div><span class="k">Your rating</span><select data-act="rating" aria-label="Rating for ${esc(m.name)}">${brainRatingOptions(m)}</select></div>
      <div><span class="k">Thinking</span>
        <select data-act="thinking" aria-label="Thinking for ${esc(m.name)}">
          <option value="">Settings default (${THINKING_LABELS[state.settings?.thinking || 'off']})</option>
          ${Object.entries(THINKING_LABELS).map(([v, l]) => `<option value="${v}"${v === m.thinking ? ' selected' : ''}>${l}</option>`).join('')}
        </select>
        ${note ? `<span class="muted small">It ${esc(note)}.</span>` : ''}
      </div>
      ${m.cloud ? '' : `<div><span class="k">Room</span>
        <select data-act="room" aria-label="Room for ${esc(m.name)}" title="How many tokens it can take at once (its context length). Changing it loads the Brain again in LM Studio."${state.brainRoom ? ' disabled' : ''}>
          ${m.contextLoaded ? '' : '<option value="" selected>LM Studio\'s default</option>'}
          ${[...new Set([...ROOM_SIZES.filter(n => !m.context || n <= m.context), ...(m.contextLoaded ? [m.contextLoaded] : [])])].sort((a, b) => a - b).map(n => `<option value="${n}"${n === m.contextLoaded ? ' selected' : ''}>${k(n)} tokens</option>`).join('')}
        </select>
        ${state.brainRoom?.id === m.id ? `<span class="brain-room muted small">⏳ ${esc(state.brainRoom.status)}</span>` : m.context ? `<span class="muted small">up to ${k(m.context)}</span>` : ''}
      </div>`}
      <div><span class="k">Speed</span>
        <span>${speed ? `about ${fmtSecs(speed.seconds)} per prompt <span class="muted">(${speed.from})</span>` : '<span class="muted">not measured yet</span>'}</span>
        ${fails ? `<span class="small warn-text">${esc(fails)}</span>` : ''}
      </div>
      <div><span class="k">📷 Image prompts</span><span>${record('image')}</span></div>
      <div><span class="k">🎬 Video prompts</span><span>${record('video')}</span></div>
      <div class="brain-check"><span class="k">Quick check</span>${checking ? `<span class="brain-status">⏳ ${esc(state.brainCheck.status)}</span>` : checkSummary(m.check)}</div>
    </div>
  </li>`;
}

function checkSummary(c) {
  if (!c) return '<span class="muted">not checked yet</span>';
  const part = (x, label) => {
    if (!x) return '';
    if (!x.ok) {
      const why = x.refused ? 'refused' : x.error ? 'failed' : x.answer ? `said "${x.answer.slice(0, 30)}"` : 'failed';
      return `<span class="warn-text" title="${esc(x.error || x.sample || x.answer || '')}">✗ ${label} (${esc(why)})</span>`;
    }
    const words = x.words ? `, ${x.words} words${x.inRange === false ? ` (asked ${x.target})` : ''}` : '';
    return `<span title="${esc(x.sample || x.answer || '')}">✓ ${label} ${fmtSecs(x.seconds)}${esc(words)}${x.tidy === false ? ', needed tidying' : ''}</span>`;
  };
  const parts = [part(c.image, 'image'), part(c.video, 'video'), part(c.vision, 'sees images')].filter(Boolean).join(' · ');
  return `<span>${parts}</span><span class="muted small">${timeAgo(c.at)}${c.loadSeconds ? ` · loaded in ${fmtSecs(c.loadSeconds)}` : ''}</span>`;
}

$('#brainsPane').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  const id = b?.closest('.brain')?.dataset.id;
  if (!id) return;
  if (b.dataset.act === 'use') setBrain(id);
  else if (b.dataset.act === 'unkeep') {
    const model = modelById(b.dataset.model);
    const m = llmById(id);
    if (m && model) keepBrain(m, model, false).catch(err => toast(err.message, true));
  } else if (b.dataset.act === 'system-prompt') openSystemPrompt('brain', llmById(id));
  else if (b.dataset.act === 'check') quickCheck(id);
  else if (b.dataset.act === 'stop') stopQuickCheck();
});
// The sizes the Room menu offers (tokens), up to what the Brain can take.
const ROOM_SIZES = [4096, 8192, 16384, 32768, 65536, 131072];
const roomLabel = n => (n >= 1000 ? `${Math.round(n / 1024)}k` : String(n));

// Loads the Brain again with the room picked. One at a time, never during a run.
async function setBrainRoom(m, room) {
  if (state.brainRoom) return;
  if (state.busy || state.chainActive) { renderBrains(); return toast('Wait for the current run to finish, then change the room.', true); }
  state.brainRoom = { id: m.id, status: `Loading ${m.name} with room for ${roomLabel(room)} tokens…` };
  renderBrains();
  try {
    const { llm } = await api('/api/lmstudio/room', { method: 'POST', body: { model: m.id, contextLength: room } });
    Object.assign(m, llm);
    toast(`🧠 ${m.name} now has room for ${roomLabel(m.contextLoaded || room)} tokens`);
  } catch (err) {
    toast(err.message, true);
  } finally {
    state.brainRoom = null;
    renderBrains();
    updateLlmDot();
  }
}

$('#brainsPane').addEventListener('change', async e => {
  if (e.target.id === 'brainTarget') return renderBrains();
  if (e.target.matches('select[data-act="keep"]')) { // 📌 Keep for a model…
    const m = llmById(e.target.closest('.brain')?.dataset.id);
    const model = modelById(e.target.value);
    if (m && model) keepBrain(m, model, true).catch(err => { toast(err.message, true); renderBrains(); });
    return;
  }
  if (e.target.matches('select[data-act="rating"]')) {
    const m = llmById(e.target.closest('.brain')?.dataset.id);
    if (!m) return;
    try { await saveBrainRating(m, Number(e.target.value)); }
    catch (err) { toast(err.message, true); }
    renderBrains();
    return;
  }
  const roomSel = e.target.closest('select[data-act="room"]');
  if (roomSel) {
    const m = llmById(roomSel.closest('.brain')?.dataset.id);
    if (m && roomSel.value) setBrainRoom(m, Number(roomSel.value));
    return;
  }
  const sel = e.target.closest('select[data-act="thinking"]');
  const m = llmById(sel?.closest('.brain')?.dataset.id);
  if (!m) return;
  try {
    Object.assign(m, await api('/api/brains', { method: 'PUT', body: { id: m.id, thinking: sel.value } }));
    renderBrains();
    updateLlmDot();
    toast(`🧠 ${m.name}: Thinking ${sel.value ? THINKING_LABELS[sel.value] : `follows Settings (${THINKING_LABELS[state.settings?.thinking || 'off']})`}`);
  } catch (err) {
    toast(err.message, true);
  }
});

const systemPromptDialog = $('#systemPromptDialog');
function openSystemPrompt(kind, model) {
  if (!model) return;
  systemPromptDialog.dataset.kind = kind;
  systemPromptDialog.dataset.id = model.id;
  const brain = kind === 'brain';
  $('#systemPromptTitle').textContent = `System prompt for ${model.name}`;
  $('#systemPromptHelp').textContent = brain
    ? 'Give this Brain extra instructions whenever it answers in Prompt Maker.'
    : 'Give the Brain extra instructions for writing and refining prompts for this model.';
  const prompt = brain ? model.systemPrompt : state.settings?.modelSystemPrompts?.[model.id];
  $('#systemPromptText').value = typeof prompt === 'string' ? prompt : '';
  $('#systemPromptError').hidden = true;
  systemPromptDialog.showModal();
}

$('#modelSystemPrompt').addEventListener('click', () => openSystemPrompt('model', currentModel()));
$('#brainSystemPrompt').addEventListener('click', () => {
  closeLlmMenu();
  openSystemPrompt('brain', selectedLlm());
});
$('#systemPromptCancel').addEventListener('click', () => systemPromptDialog.close());
$('#systemPromptForm').addEventListener('submit', async e => {
  e.preventDefault();
  const save = $('#systemPromptSave');
  if (save.disabled) return;
  const { id, kind } = systemPromptDialog.dataset;
  const text = $('#systemPromptText').value.trim();
  save.disabled = true;
  $('#systemPromptCancel').disabled = true;
  $('#systemPromptText').readOnly = true;
  try {
    if (kind === 'brain') {
      const notes = await api('/api/brains', { method: 'PUT', body: { id, systemPrompt: text } });
      const brain = llmById(id);
      if (brain) Object.assign(brain, notes);
    } else {
      state.settings = await api('/api/settings', { method: 'PUT', body: { modelSystemPrompt: { id, text } } });
    }
    systemPromptDialog.close();
    toast(text ? 'System prompt saved' : 'Default instructions restored');
  } catch (err) {
    $('#systemPromptError').textContent = err.message;
    $('#systemPromptError').hidden = false;
  } finally {
    save.disabled = false;
    $('#systemPromptCancel').disabled = false;
    $('#systemPromptText').readOnly = false;
  }
});
systemPromptDialog.addEventListener('cancel', e => { if ($('#systemPromptSave').disabled) e.preventDefault(); });

async function saveBrainRating(m, rating) {
  Object.assign(m, await api('/api/brains', { method: 'PUT', body: { id: m.id, rating } }));
  renderLlmSelect();
  return m;
}

// Quick check: a short test of one Brain (see /api/brains/check). One at a time, never during a run.
async function quickCheck(id) {
  const m = llmById(id);
  if (!m || state.brainCheck) return;
  if (state.busy || state.chainActive) return toast('Wait for the current run to finish, then check.', true);
  state.brainCheck = { id, status: m.loaded ? 'Starting…' : `Loading ${m.name}…`, runId: null, stopped: false };
  renderBrains();
  let done = null;
  let failed = null;
  try {
    await streamApi('/api/brains/check', { id }, ev => {
      if (ev.type === 'start') state.brainCheck.runId = ev.runId;
      else if (ev.type === 'status') {
        state.brainCheck.status = ev.text;
        const el = $(`.brain[data-id="${CSS.escape(id)}"] .brain-status`);
        if (el) el.textContent = `⏳ ${ev.text}`;
      } else if (ev.type === 'done') done = ev.check;
      else if (ev.type === 'error') failed = ev.message;
    });
  } catch (err) {
    failed = err.message;
  }
  const { stopped } = state.brainCheck;
  state.brainCheck = null;
  await loadLlms(); // the saved check, and LM Studio's new loaded model
  if (failed) toast(failed, true);
  else if (done) {
    const parts = [done.image, done.video, done.vision].filter(Boolean);
    toast(parts.every(x => x.ok) ? `⚡ ${m.name} passed the Quick check` : `⚡ ${m.name}: ${parts.filter(x => !x.ok).length} of ${parts.length} checks failed. See its card.`, !parts.every(x => x.ok));
  } else if (stopped) toast('Quick check stopped');
}

function stopQuickCheck() {
  if (!state.brainCheck?.runId) return;
  state.brainCheck.stopped = true;
  api(`/api/runs/${state.brainCheck.runId}/cancel`, { method: 'POST' }).catch(() => {});
}

function renderModelList() {
  renderModelCatalog();
  $('#modelList').innerHTML = state.models.map(m => `
    <li><button type="button" data-id="${esc(m.id)}" class="${m.id === state.editId ? 'active' : ''}" style="--m:${modelColor(m)}" aria-current="${m.id === state.editId}">
      <span class="mdot" aria-hidden="true"></span><span class="mname">${esc(m.name)}</span>${workflowsFor(m.id).length ? `<span class="wf-count" title="ComfyUI workflows">🎨 ${workflowsFor(m.id).length}</span>` : ''}<span title="${esc(m.kind)}" aria-label="${esc(m.kind)}">${kindIcon(m.kind)}</span>
    </button></li>`).join('');
}

const listFromInput = v => v.split(',').map(s => s.trim()).filter(Boolean);

function refreshDefaultSelects(defaults) {
  const d = defaults || { aspectRatio: $('#dAspect').value, resolution: $('#dRes').value, duration: $('#dDur').value };
  fillSelect($('#dAspect'), listFromInput($('#mAspects').value), d.aspectRatio);
  fillSelect($('#dRes'), listFromInput($('#mRes').value), d.resolution);
  fillSelect($('#dDur'), listFromInput($('#mDur').value), d.duration);
}

function addExample(text = '', list = '#examplesList') {
  const row = document.createElement('div');
  row.className = 'example';
  row.innerHTML = '<textarea rows="3" spellcheck="true" aria-label="Example prompt" placeholder="A complete example prompt in this model\'s ideal style"></textarea><button type="button" class="icon-btn" title="Remove example" aria-label="Remove example">✕</button>';
  const ta = $('textarea', row);
  ta.value = text;
  $('button', row).addEventListener('click', () => { row.remove(); markDirty(); });
  ta.addEventListener('input', () => autosize(ta));
  $(list).append(row);
  requestAnimationFrame(() => autosize(ta));
}

function setFormColor(color) {
  $('#modelForm').style.setProperty('--m', color);
}

function fillModelForm(m, isNew) {
  $('#modelFormTitle').textContent = isNew ? (m.name || 'New model') : m.name;
  $('#mName').value = m.name;
  $('#mId').textContent = m.id || slug(m.name) || '(set a name)';
  $('#mKind').value = m.kind;
  const color = modelColor(m.id || m.name ? m : { id: String(Math.random()) });
  $('#mColor').value = color;
  setFormColor(color);
  $('#mDesc').value = m.description;
  $('#mInstr').value = m.instructions;
  $('#examplesList').innerHTML = '';
  m.examples.forEach(x => addExample(x));
  $('#mAspects').value = m.aspectRatios.join(', ');
  $('#mRes').value = m.resolutions.join(', ');
  $('#mDur').value = m.durations.join(', ');
  $('#mMotion').checked = Boolean(m.motionVideo);
  modelExtras = { imageRoles: m.imageRoles, comfyTemplates: m.comfyTemplates, characterSheet: m.characterSheet, sheetSection: m.sheetSection, task: m.task, fixedPrompt: m.fixedPrompt, maker: m.maker, megapixels: m.megapixels, anySize: m.anySize };
  refreshDefaultSelects(m.defaults);
  $('#dLen').value = m.defaults.length;
  $('#dTemp').value = m.defaults.temperature;
  $('#lShort').value = m.lengthGuide.short;
  $('#lMed').value = m.lengthGuide.medium;
  $('#lLong').value = m.lengthGuide.long;
  $('#mSources').value = m.sources.join('\n');
  $('#mUpdated').textContent = m.updatedAt ? `Last updated ${m.updatedAt}` : '';
  $('#modelForm').classList.toggle('is-video', m.kind === 'video');
  for (const id of ['#deleteModelBtn', '#exportModelBtn', '#useModelBtn', '#dupModelBtn']) $(id).hidden = isNew;
  $('#resetModelBtn').hidden = isNew || !m.edited;
  $('#mOrigin').textContent = !isNew && m.builtin
    ? (m.edited ? '· your edited copy of a built-in playbook, saved in your data folder' : '· built-in playbook. Saving makes your own copy in your data folder')
    : '· saved in your data folder, never in the app\'s folder';
  $('#draftResultWrap').hidden = true;
  $('#draftStatus').textContent = '';
  formMessage('');
  setDirty(isNew && Boolean(m.name));
  refreshPanelSummaries();
}

// What the form doesn't show but a playbook keeps: its image roles, its ComfyUI templates and its character sheet.
let modelExtras = {};

function readModelForm() {
  const motionVideo = $('#mKind').value === 'video' && $('#mMotion').checked;
  // A character-animation model uses its image as the character; others keep whatever roles they had.
  const roles = modelExtras.imageRoles?.length ? modelExtras.imageRoles : null;
  return {
    ...(motionVideo ? { motionVideo, imageRoles: roles?.includes('character') ? roles : ['character'] } : roles && (!roles.includes('character') || modelExtras.characterSheet) ? { imageRoles: roles } : {}),
    ...(modelExtras.characterSheet ? { characterSheet: true, ...(modelExtras.sheetSection ? { sheetSection: modelExtras.sheetSection } : {}) } : {}),
    ...(modelExtras.comfyTemplates?.length ? { comfyTemplates: modelExtras.comfyTemplates } : {}),
    ...(modelExtras.task ? { task: modelExtras.task } : {}),
    ...(modelExtras.fixedPrompt ? { fixedPrompt: modelExtras.fixedPrompt } : {}),
    ...(modelExtras.maker ? { maker: modelExtras.maker } : {}),
    ...(modelExtras.megapixels ? { megapixels: modelExtras.megapixels } : {}),
    ...(modelExtras.anySize ? { anySize: true } : {}),
    id: state.editId || undefined,
    name: $('#mName').value.trim(),
    kind: $('#mKind').value,
    color: $('#mColor').value,
    description: $('#mDesc').value.trim(),
    instructions: $('#mInstr').value,
    examples: $$('#examplesList textarea').map(t => t.value.trim()).filter(Boolean),
    aspectRatios: listFromInput($('#mAspects').value),
    resolutions: listFromInput($('#mRes').value),
    durations: listFromInput($('#mDur').value),
    defaults: {
      aspectRatio: $('#dAspect').value,
      resolution: $('#dRes').value,
      duration: $('#dDur').value,
      length: $('#dLen').value,
      temperature: Number($('#dTemp').value),
    },
    lengthGuide: { short: $('#lShort').value, medium: $('#lMed').value, long: $('#lLong').value },
    sources: $('#mSources').value.split('\n').map(s => s.trim()).filter(Boolean),
  };
}

function setDirty(d) {
  state.dirty = d;
  $('#dirtyFlag').hidden = !d;
}
function markDirty() { setDirty(true); }

function formMessage(msg) {
  const el = $('#modelFormMsg');
  el.textContent = msg || '';
  el.hidden = !msg;
}

let pendingSwitch = null;
function guardDirty(target, go) {
  if (state.dirty && pendingSwitch !== target) {
    pendingSwitch = target;
    formMessage('✋ You have unsaved changes. Click Save, or click again to throw them away.');
    return;
  }
  pendingSwitch = null;
  go();
}

function editModel(id, { customize = true } = {}) {
  const m = modelById(id);
  if (!m) return newModel();
  state.editId = m.id;
  if (customize) showModelEditor(true);
  renderModelList();
  fillModelForm(m, false);
  renderWorkflowList();
}

function newModel(template = NEW_MODEL) {
  showModelEditor(true);
  state.editId = null;
  renderModelList();
  fillModelForm({ ...structuredClone(template), id: '' }, true);
  renderWorkflowList();
  $('#mName').focus();
}

$('#modelList').addEventListener('click', e => {
  const b = e.target.closest('button[data-id]');
  if (b && b.dataset.id !== state.editId) guardDirty(b.dataset.id, () => { editModel(b.dataset.id); $(`#modelList button[data-id="${CSS.escape(b.dataset.id)}"]`)?.focus(); });
});
$('#newModelBtn').addEventListener('click', () => guardDirty('__new', () => newModel()));
$('#modelForm').addEventListener('input', e => {
  if (e.target.closest('#draftDocs, #draftResult')) return;
  markDirty();
  pendingSwitch = null;
  if (e.target.id === 'mName') {
    if (!state.editId) $('#mId').textContent = slug(e.target.value) || '(set a name)';
    $('#modelFormTitle').textContent = e.target.value || 'New model';
  }
  if (e.target.id === 'mColor') setFormColor(e.target.value);
  if (['mAspects', 'mRes', 'mDur'].includes(e.target.id)) refreshDefaultSelects();
});
$('#mKind').addEventListener('change', e => $('#modelForm').classList.toggle('is-video', e.target.value === 'video'));
$('#addExampleBtn').addEventListener('click', () => { addExample(); markDirty(); $$('#examplesList textarea').at(-1).focus(); });
$('#modelForm').addEventListener('submit', async e => {
  e.preventDefault();
  const data = readModelForm();
  if (!data.name) { formMessage('Give the model a name first.'); $('#mName').focus(); return; }
  try {
    const savedModel = state.editId
      ? await api(`/api/models/${state.editId}`, { method: 'PUT', body: data })
      : await api('/api/models', { method: 'POST', body: data });
    await loadModels();
    state.editId = savedModel.id;
    renderModelList();
    fillModelForm(savedModel, false);
    renderWorkflowList();
    toast(`💾 Saved “${savedModel.name}”`);
  } catch (err) {
    formMessage(err.status === 409 ? `${err.message} Choose a different name.` : err.message);
  }
});

$('#deleteModelBtn').addEventListener('click', e => confirmClick(e.currentTarget, 'Click to delete', async () => {
  try {
    const name = $('#mName').value;
    await api(`/api/models/${state.editId}`, { method: 'DELETE' });
    setDirty(false);
    state.editId = null;
    await loadWorkflows();
    await loadModels();
    if (state.models.length) editModel(state.models[0].id); else newModel();
    toast(`🗑️ Deleted “${name}”`);
  } catch (err) {
    toast(err.message, true);
  }
}));

$('#resetModelBtn').addEventListener('click', e => confirmClick(e.currentTarget, 'Sure? Your edits go', async () => {
  try {
    const m = await api(`/api/models/${state.editId}/reset`, { method: 'POST' });
    setDirty(false);
    await loadModels();
    editModel(m.id);
    toast(`↺ “${m.name}” is back to the built-in playbook`);
  } catch (err) {
    toast(err.message, true);
  }
}));

// Built-in playbooks you deleted can come back.
async function refreshHiddenBuiltins() {
  const hidden = await api('/api/models/hidden').catch(() => []);
  const b = $('#restoreBuiltinsBtn');
  b.hidden = !hidden.length;
  b.textContent = hidden.length === 1 ? `↺ Bring back ${hidden[0].name}` : `↺ Bring back ${hidden.length} built-in models`;
  b.title = hidden.map(h => h.name).join(', ');
  b.dataset.ids = hidden.map(h => h.id).join(',');
}
$('#restoreBuiltinsBtn').addEventListener('click', async e => {
  const ids = e.currentTarget.dataset.ids.split(',').filter(Boolean);
  try {
    for (const id of ids) await api(`/api/models/${id}/reset`, { method: 'POST' });
    await loadModels();
    if (!state.dirty) editModel(ids[0]);
    toast(`↺ Brought back ${ids.length === 1 ? modelById(ids[0])?.name || 'the model' : `${ids.length} models`}`);
  } catch (err) {
    toast(err.message, true);
  }
});

$('#dupModelBtn').addEventListener('click', () => {
  const copy = readModelForm();
  copy.name = `${copy.name} copy`;
  delete copy.id;
  newModel(copy);
});

// Exports carry the playbook only, not where it came from.
const portable = ({ builtin, edited, ...m }) => m;
$('#exportModelBtn').addEventListener('click', () => {
  const m = modelById(state.editId);
  if (m) { download(`${m.id}.json`, portable(m)); toast(`⤒ Exported ${m.id}.json`); }
});
$('#exportAllBtn').addEventListener('click', () => {
  download(`prompt-maker-models-${new Date().toISOString().slice(0, 10)}.json`, state.models.map(portable));
  toast(`⤒ Exported ${state.models.length} models`);
});
$('#useModelBtn').addEventListener('click', () => {
  if (state.dirty) return formMessage('Save your changes first so Create uses the latest instructions.');
  selectModel(state.editId);
  showView('create');
});

$('#importBtn').addEventListener('click', () => $('#importInput').click());
$('#importInput').addEventListener('change', async e => {
  const files = [...e.target.files];
  e.target.value = '';
  let added = 0;
  let updated = 0;
  try {
    for (const f of files) {
      const parsed = JSON.parse(await f.text());
      for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
        const exists = Boolean(modelById(slug(m.id || m.name)));
        await api('/api/models?overwrite=1', { method: 'POST', body: m });
        if (exists) updated++; else added++;
      }
    }
    toast(`⤓ Imported: ${added} new, ${updated} updated`);
  } catch (err) {
    toast(`Import failed: ${err.message}`, true);
  }
  await loadModels();
  if (!state.dirty) editModel(state.editId || state.models[0]?.id);
});

// AI-assisted instructions from pasted documentation.
let draftController = null;
$('#draftBtn').addEventListener('click', async () => {
  const docs = $('#draftDocs').value.trim();
  if (!docs) { $('#draftDocs').focus(); return toast('Paste some documentation first.', true); }
  if (state.llmOk === false) return toast('🔌 LM Studio is not reachable.', true);
  const status = $('#draftStatus');
  const out = $('#draftResult');
  $('#draftResultWrap').hidden = false;
  out.value = '';
  draftController = new AbortController();
  $('#draftBtn').disabled = true;
  $('#draftUse').disabled = true;
  $('#draftAppend').disabled = true;
  $('#draftStop').hidden = false;
  status.textContent = 'Warming up…';
  let failed = null;
  try {
    await streamApi('/api/models/draft', { name: $('#mName').value || 'this model', kind: $('#mKind').value, docs }, ev => {
      if (ev.type === 'status') status.textContent = `⏳ ${ev.text}`;
      else if (ev.type === 'delta' || ev.type === 'done') {
        if (ev.text) {
          out.value = ev.text;
          out.scrollTop = out.scrollHeight;
        }
        status.textContent = ev.type === 'done' ? '✓ Done. Review it, then use it.' : ev.thinking && !ev.text ? '🧠 Thinking…' : '✍️ Writing…';
      } else if (ev.type === 'error') failed = ev.message;
    }, draftController.signal);
  } catch (err) {
    if (err.name !== 'AbortError') failed = friendly(err);
    else status.textContent = '■ Stopped.';
  }
  if (failed) status.textContent = `⚠️ ${failed}`;
  $('#draftBtn').disabled = false;
  $('#draftUse').disabled = !out.value.trim();
  $('#draftAppend').disabled = !out.value.trim();
  $('#draftStop').hidden = true;
  draftController = null;
});
$('#draftStop').addEventListener('click', () => draftController?.abort());
$('#draftUse').addEventListener('click', () => { $('#mInstr').value = $('#draftResult').value; markDirty(); toast('✨ Draft placed in Instructions. Remember to Save.'); });
$('#draftAppend').addEventListener('click', () => { $('#mInstr').value = `${$('#mInstr').value.trim()}\n\n${$('#draftResult').value}`; markDirty(); toast('✨ Draft appended. Remember to Save.'); });

window.addEventListener('beforeunload', e => {
  // (A render isn't a reason: it keeps going in the server, and the page picks it up again.)
  if (state.dirty || state.settingsDirty || state.busy || line.orders.length || state.cards.some(cardDirty)) e.preventDefault();
});

// ---------- settings ----------

let settingsSection = saved.get('settingsSection', 'services');
function showSettingsSection(section = settingsSection) {
  const button = $(`[data-settings-tab="${CSS.escape(section)}"]`);
  settingsSection = button ? section : 'services';
  saved.set('settingsSection', settingsSection);
  $$('[data-settings-tab]').forEach(b => {
    const active = b.dataset.settingsTab === settingsSection;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
  $$('[data-settings-group]').forEach(el => el.classList.toggle('settings-visible', el.dataset.settingsGroup === settingsSection));
  // Choosing a section should reveal its controls immediately. Services keeps its
  // secondary connection card folded until requested.
  const cards = $$('.settings-visible[data-settings-group]');
  if (cards.length === 1 && cards[0]._btn) setPanel(cards[0], false, false);
  if (settingsSection === 'memory') refreshMemory();
}
$$('[data-settings-tab]').forEach(b => b.addEventListener('click', () => showSettingsSection(b.dataset.settingsTab)));


function setSettingsDirty(d) {
  state.settingsDirty = d;
  $('#settingsDirty').hidden = !d;
}

// ---------- settings: cloud Brains ----------
// Providers you add with your own key. None ship with the app: it runs 100% offline until you add one.

async function loadProviders() {
  const res = await api('/api/providers').catch(() => null);
  if (res) {
    state.catalog = res.catalog;
    state.providers = res.providers;
    renderProviders();
  }
  return res;
}

function renderProviders() {
  const list = state.providers || [];
  $('#providerList').innerHTML = list.map(p => `<li class="svc" data-id="${esc(p.id)}">
      <span class="dot ${p.error ? 'bad' : 'ok'}"></span>
      <span class="svc-text"><b>☁️ ${esc(p.name)}</b><span class="svc-state">${p.error ? esc(p.error) : `${p.models ?? '…'} models`} · key ${esc(p.keyHint)}${p.trusted ? ' · doesn\'t ask before use' : ''}</span></span>
      <span class="svc-acts"><button type="button" class="btn small danger" data-act="remove">Remove</button></span>
    </li>`).join('');
  $('#cpReset').hidden = !list.some(p => p.trusted);
  const sel = $('#cpPreset');
  if (!sel.options.length && state.catalog) {
    sel.innerHTML = state.catalog.map(c => `<option value="${esc(c.preset)}">${esc(c.name)}</option>`).join('');
    showPreset();
  }
}

function showPreset() {
  const c = state.catalog?.find(x => x.preset === $('#cpPreset').value);
  const custom = c?.preset === 'custom';
  $('#cpUrlField').hidden = !custom;
  $('#cpNameField').hidden = !custom;
  $('#cpKeyLink').hidden = !c?.keyUrl;
  if (c?.keyUrl) $('#cpKeyLink').href = c.keyUrl;
}
$('#cpPreset').addEventListener('change', showPreset);

$('#cpAdd').addEventListener('click', async e => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = 'Checking…';
  try {
    const added = await api('/api/providers', { method: 'POST', body: { preset: $('#cpPreset').value, baseUrl: $('#cpUrl').value, name: $('#cpName').value, key: $('#cpKey').value } });
    $('#cpKey').value = '';
    toast(`☁️ Added ${added.name}: ${added.models} models in the Brain menu`);
    await Promise.all([loadProviders(), loadLlms()]);
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '＋ Add';
  }
});

$('#providerList').addEventListener('click', e => {
  const btn = e.target.closest('button[data-act="remove"]');
  const id = btn?.closest('.svc')?.dataset.id;
  if (!id) return;
  confirmClick(btn, 'Click again to remove', async () => {
    const gone = await api(`/api/providers/${id}`, { method: 'DELETE' }).then(() => true, err => (toast(`Couldn't remove it, so its key is still stored: ${err.message}`, true), false));
    if (gone) toast('☁️ Provider removed, and its key deleted');
    await Promise.all([loadProviders(), loadLlms()]);
  });
});

$('#cpReset').addEventListener('click', async () => {
  const res = await api('/api/providers/trust', { method: 'PUT', body: { id: null, trusted: false } }).catch(err => toast(err.message, true));
  if (!res) return;
  state.providers = res.providers;
  renderProviders();
  toast('☁️ Prompt Maker asks again before you switch to a cloud Brain');
});

// "Are you sure? This sends your prompts to …": before switching to a cloud Brain, unless you said don't ask again.
async function cloudConsent(m) {
  if (!state.providers) await loadProviders();
  const provider = state.providers?.find(p => p.id === m.providerId);
  if (provider?.trusted) return true;
  const dlg = $('#cloudDialog');
  for (const id of ['#cdProvider', '#cdProvider2', '#cdProvider3']) $(id).textContent = m.cloud;
  $('#cdModel').textContent = m.name;
  $('#cdTrust').checked = false;
  dlg.returnValue = '';
  dlg.showModal();
  await new Promise(resolve => dlg.addEventListener('close', resolve, { once: true }));
  if (dlg.returnValue !== 'ok') return false;
  if ($('#cdTrust').checked && provider) {
    const res = await api('/api/providers/trust', { method: 'PUT', body: { id: provider.id, trusted: true } }).catch(() => null);
    if (res) state.providers = res.providers;
  }
  return true;
}

// ---------- settings: services ----------
// What's running (Prompt Maker, LM Studio, ComfyUI), with Start and Stop buttons, and starting with the computer.

// Starting with the computer, where the app can set that up (Linux for now). Also remembers whether the
// promptmaker:// link works here, for the offline banner's Start button.
async function loadAutostart() {
  const st = await api('/api/autostart').catch(() => null);
  if (!st) return;
  saved.set('launcher', Boolean(st.supported && st.launcher));
  renderAutostart(st);
}

function renderAutostart(st) {
  $('#startupOpts').hidden = !st.supported;
  $('#sAutostart').checked = st.autostart;
  $('#sDesktopShortcut').checked = st.desktop;
  $('#sAutostartHint').textContent = st.autostart
    ? 'It starts when you log in, turns on LM Studio\'s server, and comes back on its own if it ever stops. It\'s also in your app menu.'
    : 'Off: start it from your app menu when you need it. If the page ever says the server isn\'t running, its Start button brings it back.';
  // Set up for another copy of Prompt Maker (one you installed or unpacked elsewhere), or for one that's been removed.
  const off = st.elsewhere || st.missing;
  $('#sSetupElsewhere').hidden = !off;
  if (off) $('#sSetupElsewhere span').textContent = st.missing
    ? `⚠ Starting with your computer is set up for a copy of Prompt Maker that's been removed (${st.setupDir}), so it does nothing.`
    : `⚠ Starting with your computer and the app menu open another copy of Prompt Maker (${st.setupDir}), not this one.`;
}

$('#sSetupRepair').addEventListener('click', async e => {
  e.target.disabled = true;
  try {
    const st = await api('/api/autostart/repair', { method: 'POST' });
    saved.set('launcher', Boolean(st.launcher));
    renderAutostart(st);
    toast('🚀 Set up for this copy of Prompt Maker');
  } catch (err) {
    toast(err.message, true);
  } finally {
    e.target.disabled = false;
  }
});

$('#sAutostart').addEventListener('change', async e => {
  const on = e.target.checked;
  e.target.disabled = true;
  try {
    const st = await api('/api/autostart', { method: 'PUT', body: { enabled: on } });
    saved.set('launcher', Boolean(st.launcher));
    renderAutostart(st);
    toast(st.autostart ? '🚀 Prompt Maker starts with your computer' : "🚀 Prompt Maker won't start with your computer");
  } catch (err) {
    e.target.checked = !on;
    toast(err.message, true);
  } finally {
    e.target.disabled = false;
  }
});

$('#sDesktopShortcut').addEventListener('change', async e => {
  const on = e.target.checked;
  e.target.disabled = true;
  try {
    const st = await api('/api/autostart/desktop', { method: 'PUT', body: { enabled: on } });
    renderAutostart(st);
    toast(st.desktop ? '🚀 Prompt Maker is on your desktop' : '🚀 Desktop shortcut removed');
  } catch (err) {
    e.target.checked = !on;
    toast(err.message, true);
  } finally {
    e.target.disabled = false;
  }
});

$('#sComfyAutostart').addEventListener('change', async e => {
  try {
    state.settings = await api('/api/settings', { method: 'PUT', body: { comfyAutostart: e.target.checked } });
    toast(e.target.checked ? '🎨 ComfyUI starts along with Prompt Maker' : "🎨 ComfyUI won't start on its own");
  } catch (err) {
    e.target.checked = !e.target.checked;
    toast(err.message, true);
  }
});

// "Don't show this again" on the delete warning, undone (Settings → Data & updates).
$('#deleteWarnBack').addEventListener('click', () => {
  saved.set('deleteWarned', false);
  $('#deleteWarnOff').hidden = true;
  toast('The warning shows again before your next delete');
});

let memoryRequest = 0;
let releasingModel = false;
// ComfyUI holds one render model in parts (main model, text encoder, VAE): they show as one box per workflow, named
// after the workflow that loads them, with one Release for all of it; each part says what it does inside.
const MEMORY_PARTS = { main: 'Main model', text: 'Reads your prompt', vae: 'Finishes the picture or video' };
const memoryDevice = d => d?.replace(/^(cuda|xpu|mps)(?::(\d+))?$/, (_, type, index) => index ? `GPU ${index}` : 'GPU');
const memoryGb = bytes => bytes > 0 && `${(bytes / 2 ** 30).toLocaleString(undefined, { maximumFractionDigits: 2 })} GB`;
function memoryGroupHtml(g) {
  const name = g.workflowId ? g.name : 'Other models';
  const devices = [...new Set(g.models.map(m => memoryDevice(m.device)).filter(Boolean))];
  const detail = [g.workflowId ? '' : 'Loaded outside your workflows', `${g.models.length} part${g.models.length > 1 ? 's' : ''}`, ...devices, memoryGb(g.bytes)].filter(Boolean).join(' · ');
  const parts = g.models.map(m => `<li><span class="mem-file">${esc(m.name)}</span><span class="svc-state">${esc([MEMORY_PARTS[m.role], memoryGb(m.bytes)].filter(Boolean).join(' · '))}</span>
    ${g.models.length > 1 ? `<button type="button" class="btn small" data-release="${esc(m.id)}" data-kind="render" aria-label="Release ${esc(m.name)} only" title="Free this part only">Release</button>` : ''}</li>`).join('');
  return `<li class="svc mem-group"><span class="svc-text"><b>${esc(name)}</b><span class="svc-state">${esc(detail)}</span></span>
    <button type="button" class="btn small" data-release-group="${esc(g.models.map(m => m.id).join(' '))}" data-kind="render" aria-label="Release ${esc(name)}">Release</button>
    <ul class="mem-parts">${parts}</ul></li>`;
}
async function refreshMemory() {
  const request = ++memoryRequest;
  const list = $('#memoryList');
  $('#memoryRefresh').disabled = true;
  try {
    const groups = await api('/api/loaded-models');
    if (request !== memoryRequest) return;
    list.innerHTML = Object.entries({ brain: 'LM Studio', render: 'ComfyUI' }).map(([kind, service]) => {
      const { models, message, restart, groups: flows } = groups[kind];
      const rows = flows ? flows.map(memoryGroupHtml).join('') : models.map(m => {
        const detail = [MEMORY_PARTS[m.role], m.detail, memoryDevice(m.device), memoryGb(m.bytes)].filter(Boolean).join(' · ');
        return `<li class="svc"><span class="svc-text"><b>${esc(m.name)}</b>${detail ? `<span class="svc-state">${esc(detail)}</span>` : ''}</span>
          ${m.id ? `<button type="button" class="btn small" data-release="${esc(m.id)}" data-kind="${kind}" aria-label="Release ${esc(m.name)}">Release</button>` : ''}</li>`;
      }).join('');
      const parts = kind === 'render' && models.length ? '<p class="hint">One box per workflow, with the parts ComfyUI holds for it. Release frees all of them.</p>' : '';
      return `<h3>${kind === 'brain' ? 'Brains' : 'Render models'} · ${service}</h3>
        ${parts}${rows ? `<ul class="svc-list">${rows}</ul>` : ''}${message || !rows ? `<p class="hint">${esc(message || 'No models loaded.')}${restart ? ' <button type="button" class="btn small" data-act="memory-restart">↻ Restart ComfyUI</button>' : ''}</p>` : ''}`;
    }).join('');
  } catch (err) {
    if (request === memoryRequest) list.textContent = err.message;
  } finally {
    if (request === memoryRequest) $('#memoryRefresh').disabled = false;
  }
}
$('#memoryRefresh').addEventListener('click', refreshMemory);
$('#memoryList').addEventListener('click', async e => {
  // A ComfyUI that started before this list existed (or outside Prompt Maker) gains it at its next start.
  const restart = e.target.closest('[data-act="memory-restart"]');
  if (restart) return confirmClick(restart, 'Restart and clear the render queue?', async () => {
    restart.disabled = true;
    restart.textContent = 'Restarting…';
    await restartComfyUi();
    await refreshMemory();
  });
  const button = e.target.closest('[data-release], [data-release-group]');
  if (!button || releasingModel) return;
  releasingModel = true;
  button.disabled = true;
  button.textContent = 'Releasing…';
  try {
    await api('/api/loaded-models/release', { method: 'POST', body: button.dataset.releaseGroup ? { kind: 'render', ids: button.dataset.releaseGroup.split(' ') } : { kind: button.dataset.kind, id: button.dataset.release } });
    toast('Model released');
    if (button.dataset.kind === 'brain') loadLlms();
    loadServices();
  } catch (err) { toast(err.message, true); }
  finally { await refreshMemory(); releasingModel = false; }
});

let servicesPoll = null;
async function loadServices() {
  const st = await api('/api/services').catch(() => null);
  if (st) renderServices(st);
  loadUpdateStatus();
  return st;
}

function renderServices(st) {
  state.services = st;
  const row = (name, { dot, text, start, stop }) => {
    const el = $(`.svc[data-svc="${name}"]`);
    $('.dot', el).className = `dot ${dot}`;
    $('.svc-state', el).textContent = text;
    if (start !== undefined) $(`[data-act="${name}-start"]`, el).hidden = !start;
    if (stop !== undefined) $(`[data-act="${name}-stop"]`, el).hidden = !stop;
  };
  row('app', { dot: 'ok', text: st.app.service ? 'Running in the background' : 'Running', stop: true });
  $('[data-act="app-restart"]').hidden = false;
  $('#stopAllBtn').disabled = false;
  const { lms, comfy } = st;
  if (typeof lms.installed === 'boolean') state.lmsInstalled = lms.installed;
  const lmsMissing = lms.local && lms.installed === false && !lms.running; // not on this computer: one click sets it up
  row('lms', lms.running
    ? { dot: 'ok', text: `Running · ${lms.loaded ? `${lms.loaded} model${lms.loaded > 1 ? 's' : ''} loaded` : 'no model loaded'}${lms.vision === false ? ' · no Brain that can see yet' : ''}`, start: false, stop: lms.local }
    : lms.setup?.state === 'running'
      ? { dot: 'warn', text: `Setting up… ${lms.setup.text}`, start: false, stop: false }
      : lmsMissing
        ? { dot: 'bad', text: 'Not on this computer yet. Set it up here: it brings a Brain that can see', start: false, stop: false }
        : { dot: 'bad', text: lms.local ? 'Off' : 'Off (it runs on another computer)', start: lms.local, stop: false });
  $('[data-act="lms-setup"]').hidden = !lmsMissing || lms.setup?.state === 'running';
  const busy = comfy.updating ? 'update' : $('.svc[data-svc="comfy"]').dataset.busy;
  row('comfy', busy === 'update'
    ? { dot: 'warn', text: 'Updating… it starts again on its own', start: false, stop: false }
    : comfy.running
    ? { dot: 'ok', text: `Running${comfy.version ? ` · version ${comfy.version}` : ''}${comfy.gpu ? ` · ${comfy.gpu}` : ''}`, start: false, stop: comfy.local && !busy }
    : comfy.unhealthy && !busy
      ? { dot: 'bad', text: comfy.error, start: false, stop: false }
    : comfy.starting || busy === 'start'
      ? { dot: 'warn', text: 'Starting…', start: false, stop: false }
      : comfy.setup?.state === 'running'
        ? { dot: 'warn', text: `Setting up… ${comfy.setup.text}`, start: false, stop: false }
        : { dot: 'bad', text: !comfy.local ? 'Off (it runs on another computer)' : comfy.launch ? 'Off' : 'Not on this computer yet. Set it up here, or enter its folder under ComfyUI below', start: comfy.local && Boolean(comfy.launch), stop: false });
  $('[data-act="comfy-setup"]', $('.svc[data-svc="comfy"]')).hidden = comfy.running || comfy.starting || busy === 'start' || !comfy.local || Boolean(comfy.launch) || comfy.setup?.state === 'running';
  $('[data-act="model-files"]').hidden = !comfy.local || !state.workflows.length;
  if (comfy.running && comfy.local && state.workflows.length) peekModelUpdates();
  $('[data-act="comfy-restart"]').hidden = !(comfy.unhealthy && comfy.canRestart) || Boolean(busy);
  const updateButton = $('[data-act="comfy-update"]');
  updateButton.hidden = !comfy.updatable;
  updateButton.disabled = Boolean(busy) || comfy.setup?.state === 'running';
  const ff = st.ffmpeg; // (missing from an older server still running: see svcStale)
  row('ffmpeg', !ff
    ? { dot: '', text: 'Known once Prompt Maker restarts' }
    : ff.ok
      ? { dot: 'ok', text: `Installed · ${ff.via === 'own' ? 'its own copy, in the data folder' : ff.via === 'env' ? 'the one Settings points at' : "the system's"}${ff.version ? ` · ${ff.version}` : ''}` }
      : ff.setup?.state === 'running'
        ? { dot: 'warn', text: `Setting up… ${ff.setup.text}` }
        : { dot: 'bad', text: `Not on this computer: needed for phone videos, cutting and joining clips, and a voice on a video${ff.supported ? '' : '. On macOS: brew install ffmpeg'}` });
  $('[data-act="ffmpeg-setup"]').hidden = !ff || ff.ok || !ff.supported || ff.setup?.state === 'running';
  const how = comfy.local && comfy.launch;
  $('#svcComfyHow').hidden = !how;
  if (how) {
    const from = { learned: 'the way you last ran it', found: 'with live previews on', set: 'with your settings below' }[comfy.launch.from] || '';
    $('#svcComfyHow').innerHTML = `ComfyUI starts from <code>${esc(comfy.launch.dir)}</code>${from ? `, ${from}` : ''}. <span class="muted" title="${esc(comfy.launch.command)}">ⓘ command</span>`;
  }
  $('#sComfyAutostart').checked = comfy.autostart;
  $('#sComfyAutostart').closest('label').hidden = !comfy.local || !comfy.launch;
  $('#sComfyFolder').placeholder = comfy.launch?.from && comfy.launch.from !== 'set' ? `found: ${comfy.launch.dir}` : 'found automatically';
  // Keep watching while ComfyUI is on its way up.
  clearTimeout(servicesPoll);
  if ((comfy.updating || comfy.starting || busy === 'start' || comfy.setup?.state === 'running' || lms.setup?.state === 'running' || st.ffmpeg?.setup?.state === 'running') && isView('settings')) servicesPoll = setTimeout(loadServices, 2000);
}

// With Prompt Maker's server stopped, nothing here can be checked or pressed: say so instead of showing stale states.
function renderServicesDown() {
  for (const el of document.querySelectorAll('#servicesCard .svc')) {
    const app = el.dataset.svc === 'app';
    $('.dot', el).className = `dot ${app ? 'bad' : ''}`;
    $('.svc-state', el).textContent = app ? 'Stopped' : 'Unknown while Prompt Maker is stopped';
    for (const b of el.querySelectorAll('button[data-act]')) b.hidden = true;
  }
  $('#stopAllBtn').disabled = true;
}

// Starts ComfyUI, then watches until it answers (or gives up after three minutes).
async function startComfyUi() {
  const row = $('.svc[data-svc="comfy"]');
  row.dataset.busy = 'start';
  if (state.services) renderServices(state.services);
  try {
    await api('/api/services/comfy/start', { method: 'POST' });
    toast('🎨 Starting ComfyUI… (up to a minute)');
    delete row.dataset.busy;
    await loadServices();
    await startComfyWatch();
  } catch (err) {
    toast(err.message, true);
    delete row.dataset.busy;
    await loadServices();
  }
}

// ⬆ Update ComfyUI (one Prompt Maker set up): the server stops it, brings it up to date, installs its packages and
// starts it again; this waits for it to answer, then checks every workflow again. btn shows the step under way.
const updateComfyUi = btn => comfyJob(btn, '/api/comfy/update', {}, {
  start: '⬆ Updating ComfyUI… it stops, updates and starts again (a few minutes)',
  done: r => (r.version && r.version !== r.before ? `✓ ComfyUI ${r.version} is running` : `✓ ComfyUI is up to date${r.version ? ` (${r.version})` : ''} and running`),
  clears: /needs a newer ComfyUI/,
});
// ⬇ Install a node pack a workflow Prompt Maker ships names: added to ComfyUI, which restarts to load it.
const installNodePack = (btn, name) => comfyJob(btn, '/api/comfy/nodes/install', { name }, {
  start: `⬇ Installing ${name}… ComfyUI restarts to load it`,
  done: r => `✓ ${r.name}${r.version ? ` ${r.version}` : ''} is in ComfyUI`,
  clears: /node packs?, which/,
});
async function comfyJob(btn, url, body, { start, done, clears }) {
  const row = $('.svc[data-svc="comfy"]');
  if (row.dataset.busy === 'update') return;
  ++comfyWatchId;
  const message = $('#comfyJobMessage');
  message.hidden = true;
  const label = btn?.textContent;
  if (btn) btn.disabled = true;
  row.dataset.busy = 'update';
  if (state.services) renderServices(state.services);
  toast(start);
  let result = null, failed = '', detail = '';
  try {
    await streamApi(url, body, ev => {
      if (ev.type === 'status') { if (btn?.isConnected) btn.textContent = `⏳ ${ev.text}`; $('.svc-state', row).textContent = ev.text; }
      else if (ev.type === 'done') result = ev;
      else if (ev.type === 'error') { failed = ev.message; detail = ev.detail || ''; }
    });
  } catch (err) { failed = friendly(err); }
  if (!failed && result) {
    const st = await waitForComfy();
    if (!st?.ok) failed = st?.error || "ComfyUI hasn't answered yet. Check Settings → Services.";
  }
  delete row.dataset.busy;
  if (btn?.isConnected) { btn.disabled = false; btn.textContent = label; }
  await loadServices();
  if (failed || !result) {
    const reason = failed || "That didn't finish. Try again.";
    $('p', message).textContent = reason;
    $('details p', message).textContent = detail;
    $('details', message).hidden = !detail;
    $('details', message).open = false;
    message.hidden = false;
    return toast(reason, true);
  }
  toast(done(result));
  if (clears.test($('#stageError').textContent)) showError('');
  checkedModels.clear();
  await loadHealth({ fresh: true });
}

// ↻ Restart Prompt Maker: the server starts again and this page waits for it, then reloads itself.
async function restartApp({ quiet = false } = {}) { // quiet: the caller's toast already says why
  showView('settings');
  try { await api('/api/services/app/restart', { method: 'POST' }); } catch (err) { return toast(`Couldn't restart: ${friendly(err)}`, true); }
  if (!quiet) toast('↻ Restarting Prompt Maker… this page comes back on its own');
  return awaitRestart();
}
// Waits for the server to come back (after ↻ Restart, or an update whose installer restarts it) and reloads.
// goesDownFirst: the server stops a moment after answering (the Windows installer), so wait for it to go before
// waiting for it to come back, or the page would reload into the old copy.
async function awaitRestart({ goesDownFirst = false, timeout = 90000 } = {}) {
  state.stoppedAt = Date.now();
  Object.assign(state, { appDown: true, restarting: true });
  renderServicesDown();
  $('.svc[data-svc="app"] .svc-state').textContent = 'Restarting…';
  const up = () => fetch('/api/settings', { cache: 'no-store' }).then(r => r.ok, () => false);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const t0 = Date.now();
  await wait(1500);
  while (goesDownFirst && Date.now() - t0 < 60000 && await up()) await wait(500);
  while (Date.now() - t0 < timeout) {
    if (await up()) return location.reload();
    await wait(1000);
  }
  state.restarting = false;
  toast('Prompt Maker didn\'t come back on its own. Start it from your app menu, then reload this page.', true);
}

// ⬆ Updates (Settings): which version this is, a check on click, the update, then a restart.
const upd = { info: null };
const packaged = how => how === 'deb' || how === 'windows'; // a release file (the .deb, the Windows installer) updates it
function renderUpdate(info = upd.info) {
  upd.info = info;
  const now = $('#updNow');
  if (!info) return;
  const words = { git: 'a copy from GitHub (git)', deb: 'installed from the .deb package', windows: 'installed with the Windows installer', folder: 'a downloaded folder' };
  now.textContent = info.stale
    ? `Prompt Maker ${info.current} is installed${info.how ? ` (${words[info.how] || ''})` : ''}, but ${info.running} is still running. Restart to use the new one.`
    : `You have Prompt Maker ${info.current}${info.how ? `, ${words[info.how] || ''}` : ''}.${info.latest ? info.newer ? ` ${info.latest} is out.` : ' That\'s the newest version.' : ''}`;
  // Services says so too: its rows come from the code that runs, which may not know the newer page's buttons.
  $('#svcStale').hidden = !info.stale;
  $('#svcStale span').textContent = info.stale ? `Prompt Maker ${info.current} is installed, but ${info.running} is still running, so what's below is what ${info.running} knows. Restart to use the new one.` : '';
  const oneClick = info.how === 'git' || (packaged(info.how) && info.asset); // else the downloads page
  $('#updGo').hidden = !(info.newer && oneClick);
  $('#updGo').textContent = info.updated ? '✓ Updated' : `⬆ Update to ${info.latest || 'the newest'}`;
  $('#updGo').disabled = Boolean(info.updated);
  $('#updRestart').hidden = !(info.updated || info.stale) || Boolean(info.restarting);
  $('#updPage').hidden = !(info.newer && !oneClick);
  $('#updPage').href = info.page || info.releases || '#';
  $('#updCheck').hidden = Boolean(info.updated);
  $('#updNote').hidden = !info.note;
  $('#updNote').textContent = info.note || '';
}
async function loadUpdateStatus() {
  if (upd.info?.latest) return renderUpdate();
  const st = await api('/api/update').catch(() => null);
  if (st) renderUpdate(st);
  if (st?.stale && !upd.saidStale) { // once per page: the new files are in, the old code still runs
    upd.saidStale = true;
    toast(`↻ Prompt Maker ${st.current} is installed, but ${st.running} is still running. Restart it in Settings → Updates.`, true);
  }
}
$('#updCheck').addEventListener('click', async () => {
  const b = $('#updCheck');
  b.disabled = true;
  b.textContent = 'Checking…';
  try {
    const info = await api('/api/update/check', { method: 'POST' });
    renderUpdate({ ...upd.info, ...info, note: info.newer ? (info.how === 'folder' ? `Get ${info.latest} from the downloads page and replace this folder; your work lives in the data folder, not here.` : packaged(info.how) && !info.asset ? `The newest release has no ${info.how === 'deb' ? 'package' : 'Windows installer'} yet: the downloads page has it as a folder.` : `One click gets it; then Prompt Maker restarts.${info.commitsBehind ? ` (${info.commitsBehind} change${info.commitsBehind > 1 ? 's' : ''} behind)` : ''}`) : '' });
  } catch (err) {
    renderUpdate({ ...upd.info, note: `⚠️ ${friendly(err)}` });
  }
  b.disabled = false;
  b.textContent = 'Check again';
});
$('#updGo').addEventListener('click', async () => {
  const b = $('#updGo');
  b.disabled = true;
  $('#updNote').hidden = false;
  let failed = null;
  let result = null;
  try {
    await streamApi('/api/update/apply', {}, ev => {
      if (ev.type === 'status') $('#updNote').textContent = `⏳ ${ev.text}`;
      else if (ev.type === 'done') result = ev;
      else if (ev.type === 'error') failed = ev.message;
    });
  } catch (err) { failed = friendly(err); }
  if (failed || !result) { renderUpdate({ ...upd.info, note: `⚠️ ${failed || 'The update didn\'t finish.'}` }); b.disabled = false; return; }
  const version = result.version || upd.info.latest;
  if (result.restart === 'installer') { // Windows: the installer stops this copy, puts the new one in and starts it
    renderUpdate({ ...upd.info, updated: true, restarting: true, current: version, note: `⏳ Installing Prompt Maker ${version}… it restarts on its own, and this page comes back.` });
    toast(`⏳ Installing Prompt Maker ${version}… this page comes back on its own`);
    return awaitRestart({ goesDownFirst: true, timeout: 180000 });
  }
  renderUpdate({ ...upd.info, updated: true, current: version, note: `✓ Prompt Maker ${version} is in. Restart to use it.` });
  toast(`✓ Updated to ${version}. Restart Prompt Maker to use it`, false, { label: '↻ Restart now', run: restartApp });
});
$('#updRestart').addEventListener('click', restartApp);

async function serviceAction(btn) {
  const act = btn.dataset.act;
  if (act === 'comfy-start') return startComfyUi();
  if (act === 'app-restart') return restartApp();
  if (act === 'comfy-setup') return openComfySetup();
  if (act === 'comfy-restart') return confirmClick(btn, 'Restart and clear the render queue?', async () => {
    btn.disabled = true;
    try { await restartComfyUi(); } finally { btn.disabled = false; }
  });
  if (act === 'comfy-stop') ++comfyWatchId;
  if (act === 'comfy-update') return updateComfyUi(btn);
  if (act === 'lms-setup') return openLmsSetup();
  if (act === 'ffmpeg-setup') return openFfmpegSetup();
  if (act === 'model-files') return openModelFiles();
  if (act === 'app-stop' || btn.id === 'stopAllBtn') {
    const all = btn.id === 'stopAllBtn';
    return confirmClick(btn, all ? 'Click again to stop everything' : 'Click again to stop', async () => {
      btn.disabled = true;
      const stopped = await api(`/api/services/${all ? 'all' : 'app'}/stop`, { method: 'POST' }).catch(() => ({}));
      // Show it stopped right away: the banner turns into "isn't running" (with its Start button) and the rows say so.
      state.stoppedAt = Date.now();
      Object.assign(state, { appDown: true, llmOk: false });
      renderBanner();
      renderLlmSelect();
      renderServicesDown();
      if (stopped.left?.length) toast(`■ Prompt Maker stopped, but not everything else did: ${stopped.left.join(' ')}`, true);
      else toast(all ? '■ Stopped everything. Start Prompt Maker again from your app menu.' : '■ Prompt Maker stopped. Start it again with the button above.');
      btn.disabled = false;
    });
  }
  const [what, action] = act.split('-');
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = action === 'start' ? 'Starting…' : 'Stopping…';
  try {
    await api(`/api/services/${what}/${action}`, { method: 'POST' });
    toast({ 'lms-start': '🔌 LM Studio is on', 'lms-stop': '■ LM Studio is off, and its models are unloaded', 'comfy-stop': '■ ComfyUI is off' }[act]);
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
    await Promise.all([loadServices(), loadLlms(), loadComfyStatus()]);
  }
}

$('#servicesCard').addEventListener('click', e => {
  const btn = e.target.closest('button[data-act], #stopAllBtn');
  if (btn && !btn.disabled) serviceAction(btn);
});
// Create's "ComfyUI offline" has a Start link too.
$('#comfyState').addEventListener('click', e => {
  if (e.target.closest('.comfy-setup')) openComfySetup();
  else if (e.target.closest('.comfy-services')) { showSettingsSection('services'); showView('settings'); }
  else if (e.target.closest('.comfy-start')) startComfyUi();
});

// ---------- the first start (Windows): everything set up from one screen ----------
// Over everything else, and nothing behind it can be used until ComfyUI, LM Studio and a Brain that sees are in.
// The server runs the three parts in order (lib/setup.js) and this shows each with a bar; a part that fails offers
// ↻ Try again, which carries on from where it was. When it's done, the page reloads into the app.
const fs1 = { status: null, poll: null };
async function checkFirstSetup() {
  const st = await api('/api/setup').catch(() => null);
  if (!st?.supported || !st.needed) return false;
  fs1.status = st;
  $('#setupGate').hidden = false;
  $('main').inert = true;
  document.body.classList.add('setting-up');
  renderFirstSetup(st.job);
  if (st.job?.state === 'running') pollFirstSetup();
  else runFirstSetup();
  return true;
}
async function runFirstSetup() {
  $('#setupError').hidden = true;
  $('#setupRetry').hidden = true;
  try {
    renderFirstSetup(await api('/api/setup/run', { method: 'POST' }));
    pollFirstSetup();
  } catch (err) {
    renderFirstSetup({ state: 'error', steps: {}, error: friendly(err) });
  }
}
function pollFirstSetup() {
  clearTimeout(fs1.poll);
  fs1.poll = setTimeout(async () => {
    const job = await api('/api/setup/job').catch(() => null);
    if (!job || job.state === 'none') return pollFirstSetup();
    renderFirstSetup(job);
    if (job.state === 'running') pollFirstSetup();
  }, 1000);
}
function renderFirstSetup(job) {
  const st = fs1.status;
  const list = $('#setupSteps');
  if (!list.children.length) {
    list.innerHTML = st.steps.map(s => `<li class="setup-step" data-step="${s.id}"><span class="dot"></span><div class="setup-step-text"><b>${esc(s.name)}</b><small>${esc(s.what)}</small><span class="setup-step-state"></span><span class="setup-detail mono"></span><progress class="setup-bar" max="100" value="0" hidden></progress></div></li>`).join('');
  }
  const gpu = st.gpu || {};
  $('#setupNote').textContent = `${gpu.kind === 'nvidia' ? (gpu.driver ? `Your ${gpu.name} will do the rendering (NVIDIA driver ${gpu.driver}).` : `An NVIDIA card (${gpu.name}) without its driver: rendering will use the processor until you install the driver from nvidia.com.`) : gpu.kind === 'intel' ? `Your ${gpu.name} will do the rendering.` : 'No NVIDIA or Intel Arc card found: rendering will use the processor, slowly.'} ComfyUI goes to ${st.dir}.`;
  for (const s of st.steps) {
    const el = $(`.setup-step[data-step="${s.id}"]`, list);
    const state = job?.steps?.[s.id] || (s.done ? 'done' : 'todo');
    const active = job?.step === s.id && job.state === 'running';
    $('.dot', el).className = `dot ${state === 'done' ? 'ok' : state === 'error' ? 'bad' : active ? 'warn' : ''}`;
    $('.setup-step-state', el).textContent = state === 'done' ? (s.done && !active && job?.steps?.[s.id] !== 'done' ? '✓ Already here' : '✓ Done') : active ? job.text : state === 'error' ? 'Stopped' : 'Waiting…';
    $('.setup-detail', el).textContent = active ? job.detail || '' : '';
    const bar = $('.setup-bar', el);
    bar.hidden = !active;
    if (active) { if (job.percent == null) bar.removeAttribute('value'); else bar.value = job.percent; }
  }
  $('#setupError').hidden = job?.state !== 'error';
  if (job?.state === 'error') $('#setupError').textContent = job.error;
  $('#setupRetry').hidden = job?.state !== 'error';
  $('#setupDone').hidden = job?.state !== 'done';
  if (job?.state === 'done') $('#setupNote').textContent = 'ComfyUI is starting in the background (up to a minute), and LM Studio runs its Brain when asked. Everything is ready.';
}
$('#setupRetry').addEventListener('click', runFirstSetup);
$('#setupDone').addEventListener('click', () => { openFilesNext(); location.reload(); });

// ---------- one-click ComfyUI set-up ----------
// The dialog checks the computer (graphics card and its driver, Python, where ComfyUI goes), then runs the set-up
// on the server (fetch ComfyUI, its Python environment, PyTorch for the card, ComfyUI's packages, start it) and
// shows each step in plain words. A set-up that stopped carries on from where it was next time.
const cs = { status: null, poll: null };

async function openComfySetup() {
  const dlg = $('#comfySetupDlg');
  if (!dlg.open) dlg.showModal();
  $('#csResult').hidden = true;
  cs.status = await api('/api/comfy/setup').catch(err => ({ supported: true, error: friendly(err) }));
  renderComfySetup();
  if (cs.status?.job?.state === 'running') pollComfySetup();
}

function renderComfySetup() {
  const st = cs.status;
  if (!st) return;
  const row = (name, dot, text, fix) => {
    const el = $(`#csChecks .svc[data-check="${name}"]`);
    $('.dot', el).className = `dot ${dot}`;
    $('.svc-state', el).textContent = text;
    const b = $('[data-fix]', el);
    if (b) b.hidden = !fix;
  };
  const job = st.job;
  const running = job?.state === 'running';
  if (!st.supported) {
    row('gpu', 'warn', 'The one-click set-up is for Linux and Windows for now.', false);
    row('python', 'warn', 'On macOS, install ComfyUI Desktop from comfy.org, then enter its folder in Settings → ComfyUI.', false);
    $('#csChecks .svc[data-check="dir"]').hidden = true;
    $('#csGo').hidden = true;
    $('#csAbout').textContent = '';
    return;
  }
  if (st.error) {
    row('gpu', 'bad', st.error, false);
    row('python', '', '', false);
    $('#csGo').disabled = true;
    return;
  }
  const g = st.gpu || {};
  const win = st.platform === 'win32';
  row('gpu', g.kind === 'nvidia' && !g.driver ? 'bad' : g.kind === 'cpu' || (win && g.kind === 'amd') ? 'warn' : 'ok',
    g.kind === 'nvidia' ? (g.driver ? `${g.name} · NVIDIA driver ${g.driver === 'installed' ? 'installed' : g.driver}` : `${g.name} · no NVIDIA driver yet: install it first${win ? ' (from nvidia.com)' : ''}, then restart the computer`)
      : g.kind === 'intel' ? `${g.name} (Intel Arc): PyTorch's XPU build` : g.kind === 'amd' ? (win ? `${g.name} (AMD): PyTorch has no Windows build for it, so ComfyUI will use the processor, slowly` : `${g.name} (AMD). The AMD path is new and hasn't been tried on a real card yet`) : 'No NVIDIA, Intel Arc or AMD card found: ComfyUI will use the processor, slowly',
    g.kind === 'nvidia' && !g.driver && st.pkexec);
  const py = st.python || {};
  row('python', py.ok ? 'ok' : 'bad',
    py.via === 'embedded' ? `Python ${py.version}, its own copy, fetched for ComfyUI alone (nothing else on this computer is touched)` : py.via === 'uv' ? `Python ${py.version}, made for ComfyUI by uv (already on this computer)` : py.via === 'system' ? (py.ok ? `Python ${py.version} (${py.bin})` : `Python ${py.version} is here, but its environment tool (python3-venv) is missing`) : 'No Python on this computer: install python3 and python3-venv first',
    py.via === 'system' && !py.ok && st.pkexec);
  const dirEl = $('#csDir');
  if (!dirEl.value) dirEl.value = st.installed || st.dir || '';
  $('#csDirShown').textContent = st.installed ? `${st.installed} (ComfyUI is already there: this finishes its set-up and starts it)` : dirEl.value;
  $('#csDirChange').hidden = running || Boolean(st.installed);
  $('#csAbout').textContent = `It downloads ComfyUI and PyTorch (${st.torchAbout || 'about 3 GB'}${st.git ? '' : '; ComfyUI as an archive, since git isn\'t on this computer'}). Model files come later: Fine-tune → Rendering offers ⬇ Download for each one a workflow needs.`;
  $('#csProgress').hidden = !job;
  $('#csProgress').classList.toggle('done', job?.state === 'done');
  if (job) {
    $('#csText').textContent = job.state === 'running' ? `${job.text}${job.percent != null ? ` ${job.percent}%` : ''}` : job.state === 'done' ? '✓ ComfyUI is set up and starting. Create renders as soon as it answers.' : 'Stopped.';
    $('#csDetail').textContent = job.state === 'running' ? job.detail || '' : '';
  }
  $('#csResult').hidden = job?.state !== 'error';
  $('#csResult').className = 'test-result bad';
  if (job?.state === 'error') $('#csResult').textContent = job.error;
  $('#csGo').hidden = job?.state === 'done';
  $('#csFiles').hidden = job?.state !== 'done';
  $('#csGo').disabled = running || !py.ok || (g.kind === 'nvidia' && !g.driver);
  $('#csGo').textContent = job?.state === 'error' ? '↻ Try again' : '⬇ Set it up';
  $('#csStop').hidden = !running;
  $('#csLater').textContent = job?.state === 'done' ? 'Done' : running ? 'Close (it goes on)' : 'Later';
}

function pollComfySetup() {
  clearTimeout(cs.poll);
  cs.poll = setTimeout(async () => {
    const job = await api('/api/comfy/setup/job').catch(() => null);
    if (!job || job.state === 'none' || !cs.status) return;
    const was = cs.status.job?.state;
    cs.status.job = job;
    renderComfySetup();
    if (job.state === 'running') return pollComfySetup();
    if (was === 'running' || was === undefined) {
      if (job.state === 'done') { toast('🎨 ComfyUI is set up and starting… (up to a minute)'); cs.status.installed = job.dir; renderComfySetup(); startComfyWatch(); }
      else toast(`ComfyUI's set-up stopped: ${job.error}`, true);
      loadServices();
      loadComfyStatus();
    }
  }, 1500);
}

// After the set-up started ComfyUI: watch until it answers, like ▶ Start does.
let comfyWatchId = 0;
async function waitForComfy(id = comfyWatchId) {
  for (let i = 0; i < 90 && id === comfyWatchId; i++) {
    await new Promise(r => setTimeout(r, 2000));
    if (id !== comfyWatchId) return;
    const st = await loadComfyStatus();
    if (st?.ok || st?.unhealthy) return st;
    if (st?.local && st.starting === false) return { error: 'ComfyUI stopped during startup. Check comfyui.log in your data folder.' };
  }
}

async function startComfyWatch() {
  const id = ++comfyWatchId;
  const st = await waitForComfy(id);
  if (id !== comfyWatchId) return;
  toast(st?.ok ? '🎨 ComfyUI is running' : st?.error || "ComfyUI hasn't answered yet. Check comfyui.log in your data folder.", !st?.ok);
  await loadServices();
}

$('#csGo').addEventListener('click', async () => {
  const b = $('#csGo');
  b.disabled = true;
  $('#csResult').hidden = true;
  try {
    cs.status.job = await api('/api/comfy/setup', { method: 'POST', body: { dir: $('#csDir').value.trim() } });
    renderComfySetup();
    pollComfySetup();
    loadServices();
    loadComfyStatus();
  } catch (err) {
    b.disabled = false;
    $('#csResult').hidden = false;
    $('#csResult').className = 'test-result bad';
    $('#csResult').textContent = friendly(err);
  }
});
$('#csStop').addEventListener('click', async () => {
  $('#csStop').disabled = true;
  await api('/api/comfy/setup/cancel', { method: 'POST' }).catch(() => {});
  $('#csStop').disabled = false;
});
$('#csFiles').addEventListener('click', () => { $('#comfySetupDlg').close(); openModelFiles(); });
$('#csDirChange').addEventListener('click', () => {
  const input = $('#csDir');
  input.hidden = !input.hidden;
  $('#csDirChange').textContent = input.hidden ? 'Change' : 'OK';
  if (input.hidden) $('#csDirShown').textContent = input.value.trim() || cs.status?.dir || '';
  else input.focus();
});
// The root fixes: the NVIDIA driver, Python's venv tool, through the system's password prompt.
$('#csChecks').addEventListener('click', async e => {
  const b = e.target.closest('button[data-fix]');
  if (!b || b.disabled) return;
  const what = b.dataset.fix;
  b.disabled = true;
  const was = b.textContent;
  b.textContent = 'Installing… (enter your password when asked)';
  try {
    const r = await api('/api/comfy/setup/fix', { method: 'POST', body: { what } });
    toast(what === 'driver' ? '✓ The NVIDIA driver is installed. Restart the computer, then come back here.' : '✓ Installed');
    if (r.restart) { $('#csResult').hidden = false; $('#csResult').className = 'test-result ok'; $('#csResult').textContent = 'The driver is installed. Restart the computer, then open this again to set up ComfyUI.'; }
    cs.status = await api('/api/comfy/setup').catch(() => cs.status);
    renderComfySetup();
  } catch (err) {
    toast(friendly(err), true);
  } finally {
    b.disabled = false;
    b.textContent = was;
  }
});
$('#comfySetupDlg').addEventListener('close', () => { clearTimeout(cs.poll); if (cs.status?.job?.state === 'running') toast('🎨 ComfyUI\'s set-up goes on in the background: Settings → Services shows how far it is'); });

// ---------- LM Studio's set-up: LM Studio, its server, a Brain that can see ----------
// The dialog says what's there (LM Studio's lms tool, its server, a Brain that sees), then runs the set-up on the
// server (lib/setup.js): LM Studio's headless service on Linux (its installer on Windows), its server, Qwen3-VL
// through LM Studio's own downloader. Each part is skipped when it's there. Offered by Settings → Services, the
// banner (when LM Studio isn't on this computer) and Brains (when no Brain can see).
const ls = { status: null, poll: null };

async function openLmsSetup() {
  const dlg = $('#lmsSetupDlg');
  if (!dlg.open) dlg.showModal();
  $('#lsResult').hidden = true;
  ls.status = await api('/api/lms/setup').catch(err => ({ supported: true, error: friendly(err) }));
  renderLmsSetup();
  if (ls.status?.job?.state === 'running') pollLmsSetup();
}

function renderLmsSetup() {
  const st = ls.status;
  if (!st) return;
  const row = (name, dot, text, fix) => {
    const el = $(`#lsChecks .svc[data-check="${name}"]`);
    $('.dot', el).className = `dot ${dot}`;
    $('.svc-state', el).textContent = text;
    const b = $('[data-fix]', el);
    if (b) b.hidden = !fix;
  };
  const job = st.job;
  const running = job?.state === 'running';
  if (!st.supported) {
    row('lms', 'warn', 'Setting up LM Studio is for Linux and Windows for now. On macOS, install it from lmstudio.ai and open it once.', false);
    row('server', '', '', false);
    row('brain', '', '', false);
    $('#lsGo').hidden = true;
    $('#lsAbout').textContent = '';
    return;
  }
  if (st.error) {
    row('lms', 'bad', st.error, false);
    $('#lsGo').disabled = true;
    return;
  }
  const linux = st.platform === 'linux';
  const needsLib = linux && !st.installed && st.libatomic === false;
  row('lms', st.installed ? 'ok' : needsLib ? 'bad' : 'warn',
    st.installed ? 'On this computer (its lms tool is in your home folder)'
      : needsLib ? 'Not yet. Its service needs libatomic, a small system library: install it first, then set up'
        : linux ? 'Not on this computer yet. Its service (llmster) comes from lmstudio.ai, about 1 GB: it runs in the background with no window, and the LM Studio app can be added later'
          : 'Not on this computer yet. Its installer comes from lmstudio.ai and runs quietly, for your user',
    needsLib && st.pkexec);
  row('server', st.server ? 'ok' : st.installed ? 'warn' : '', st.server ? 'Running' : st.installed ? 'Off: it gets started' : 'Starts once LM Studio is in', false);
  const b = st.brain || {};
  row('brain', b.ready ? 'ok' : 'warn', b.ready ? `${b.name || 'One is here already'}` : `${b.wanted} (${b.about}), fetched by LM Studio's own downloader, which picks the size for your computer`, false);
  const done = st.installed && st.server && b.ready;
  $('#lsAbout').textContent = done ? 'Everything is here. Nothing to do.' : `It downloads ${st.installed ? '' : `LM Studio (${linux ? 'about 1 GB' : 'about 500 MB'})${b.ready ? '' : ' and '}`}${b.ready ? '' : `the Brain (${b.about})`}. Close the dialog and it goes on; Settings → Services shows how far it is.`;
  $('#lsProgress').hidden = !job;
  $('#lsProgress').classList.toggle('done', job?.state === 'done');
  if (job) {
    $('#lsText').textContent = job.state === 'running' ? `${job.text}${job.percent != null ? ` ${job.percent}%` : ''}` : job.state === 'done' ? '✓ LM Studio is set up, with a Brain that can see. Pick it in the Brain menu at the top.' : 'Stopped.';
    $('#lsDetail').textContent = job.state === 'running' ? job.detail || '' : '';
  }
  $('#lsResult').hidden = job?.state !== 'error';
  $('#lsResult').className = 'test-result bad';
  if (job?.state === 'error') $('#lsResult').textContent = job.error;
  $('#lsGo').hidden = job?.state === 'done' || (done && !job);
  $('#lsGo').disabled = running || needsLib;
  $('#lsGo').textContent = job?.state === 'error' ? '↻ Try again' : st.installed ? (st.server ? '⬇ Get the Brain' : '⬇ Set it up') : '⬇ Set it up';
  $('#lsStop').hidden = !running;
  $('#lsLater').textContent = job?.state === 'done' || (done && !job) ? 'Done' : running ? 'Close (it goes on)' : 'Later';
}

function pollLmsSetup() {
  clearTimeout(ls.poll);
  ls.poll = setTimeout(async () => {
    const job = await api('/api/lms/setup/job').catch(() => null);
    if (!job || job.state === 'none' || !ls.status) return;
    const was = ls.status.job?.state;
    ls.status.job = job;
    if (job.state !== 'running') ls.status = await api('/api/lms/setup').catch(() => ls.status); // what's there now
    renderLmsSetup();
    if (job.state === 'running') return pollLmsSetup();
    if (was === 'running' || was === undefined) {
      if (job.state === 'done') { toast('🧠 LM Studio is set up, with a Brain that can see'); state.lmsInstalled = true; bannerAsked = false; loadLlms(); }
      else toast(`LM Studio's set-up stopped: ${job.error}`, true);
      loadServices();
    }
  }, 1500);
}

$('#lsGo').addEventListener('click', async () => {
  const b = $('#lsGo');
  b.disabled = true;
  $('#lsResult').hidden = true;
  try {
    ls.status.job = await api('/api/lms/setup', { method: 'POST' });
    renderLmsSetup();
    pollLmsSetup();
    loadServices();
  } catch (err) {
    b.disabled = false;
    $('#lsResult').hidden = false;
    $('#lsResult').className = 'test-result bad';
    $('#lsResult').textContent = friendly(err);
  }
});
$('#lsStop').addEventListener('click', async () => {
  $('#lsStop').disabled = true;
  await api('/api/lms/setup/cancel', { method: 'POST' }).catch(() => {});
  $('#lsStop').disabled = false;
});
// The root fix: libatomic, through the system's password prompt.
$('#lsChecks').addEventListener('click', async e => {
  const b = e.target.closest('button[data-fix]');
  if (!b || b.disabled) return;
  b.disabled = true;
  const was = b.textContent;
  b.textContent = 'Installing… (enter your password when asked)';
  try {
    await api('/api/lms/setup/fix', { method: 'POST', body: { what: b.dataset.fix } });
    toast('✓ Installed');
    ls.status = await api('/api/lms/setup').catch(() => ls.status);
    renderLmsSetup();
  } catch (err) {
    toast(friendly(err), true);
  } finally {
    b.disabled = false;
    b.textContent = was;
  }
});
$('#lmsSetupDlg').addEventListener('close', () => { clearTimeout(ls.poll); if (ls.status?.job?.state === 'running') toast("🧠 LM Studio's set-up goes on in the background: Settings → Services shows how far it is"); });

// ---------- ffmpeg's set-up: a static build into the data folder ----------
// Offered by Settings → Services and by the motion video's notes when something needs ffmpeg. The server fetches
// the build and unpacks it (lib/ffmpeg-setup.js); this shows a bar. When it's done, a motion video in step 3 is
// looked at again, so its notes and buttons follow.
const fsu = { status: null, poll: null };

async function openFfmpegSetup() {
  const dlg = $('#ffmpegSetupDlg');
  if (!dlg.open) dlg.showModal();
  $('#fsResult').hidden = true;
  fsu.status = await api('/api/ffmpeg/setup').catch(err => ({ supported: true, error: friendly(err) }));
  renderFfmpegSetup();
  if (fsu.status?.job?.state === 'running') pollFfmpegSetup();
}

function renderFfmpegSetup() {
  const st = fsu.status;
  if (!st) return;
  const el = $('#fsChecks .svc[data-check="ffmpeg"]');
  const job = st.job;
  const running = job?.state === 'running';
  if (!st.supported) {
    $('.dot', el).className = 'dot warn';
    $('.svc-state', el).textContent = 'Setting up ffmpeg is for Linux and Windows for now. On macOS: brew install ffmpeg.';
    $('#fsGo').hidden = true;
    $('#fsAbout').textContent = '';
    return;
  }
  if (st.error) {
    $('.dot', el).className = 'dot bad';
    $('.svc-state', el).textContent = st.error;
    $('#fsGo').disabled = true;
    return;
  }
  $('.dot', el).className = `dot ${st.ok ? 'ok' : st.tar ? 'warn' : 'bad'}`;
  $('.svc-state', el).textContent = st.ok ? `Here already (${st.via === 'own' ? 'its own copy, in the data folder' : "the system's"}${st.version ? `, ${st.version}` : ''})`
    : st.tar ? `Not on this computer yet. A ready-made build (${st.about}) from the FFmpeg-Builds project on GitHub goes to ${st.dir}; nothing else is touched`
      : "Not on this computer yet, and neither is tar, which unpacks it: install tar with the system's package tool first";
  $('#fsAbout').textContent = st.ok ? 'Nothing to do.' : 'Close the dialog and it goes on; Settings → Services shows how far it is.';
  $('#fsProgress').hidden = !job;
  $('#fsProgress').classList.toggle('done', job?.state === 'done');
  if (job) {
    $('#fsText').textContent = job.state === 'running' ? `${job.text}${job.percent != null ? ` ${job.percent}%` : ''}` : job.state === 'done' ? `✓ ${job.text}` : 'Stopped.';
    $('#fsDetail').textContent = job.state === 'running' ? job.detail || '' : '';
  }
  $('#fsResult').hidden = job?.state !== 'error';
  $('#fsResult').className = 'test-result bad';
  if (job?.state === 'error') $('#fsResult').textContent = job.error;
  $('#fsGo').hidden = job?.state === 'done' || (st.ok && !job);
  $('#fsGo').disabled = running || !st.tar;
  $('#fsGo').textContent = job?.state === 'error' ? '↻ Try again' : '⬇ Set it up';
  $('#fsStop').hidden = !running;
  $('#fsLater').textContent = job?.state === 'done' || (st.ok && !job) ? 'Done' : running ? 'Close (it goes on)' : 'Later';
}

function pollFfmpegSetup() {
  clearTimeout(fsu.poll);
  fsu.poll = setTimeout(async () => {
    const job = await api('/api/ffmpeg/setup/job').catch(() => null);
    if (!job || job.state === 'none' || !fsu.status) return;
    const was = fsu.status.job?.state;
    fsu.status.job = job;
    if (job.state !== 'running') fsu.status = await api('/api/ffmpeg/setup').catch(() => fsu.status);
    renderFfmpegSetup();
    if (job.state === 'running') return pollFfmpegSetup();
    if (was === 'running' || was === undefined) {
      if (job.state === 'done') {
        toast('🎞 ffmpeg is set up');
        if (state.video?.file) restoreVideo({ ...state.video, bars: undefined }); // looked at again, now with ffmpeg
      } else toast(`ffmpeg's set-up stopped: ${job.error}`, true);
      loadServices();
    }
  }, 1500);
}

$('#fsGo').addEventListener('click', async () => {
  const b = $('#fsGo');
  b.disabled = true;
  $('#fsResult').hidden = true;
  try {
    fsu.status.job = await api('/api/ffmpeg/setup', { method: 'POST' });
    renderFfmpegSetup();
    pollFfmpegSetup();
    loadServices();
  } catch (err) {
    b.disabled = false;
    $('#fsResult').hidden = false;
    $('#fsResult').className = 'test-result bad';
    $('#fsResult').textContent = friendly(err);
  }
});
$('#fsStop').addEventListener('click', async () => {
  $('#fsStop').disabled = true;
  await api('/api/ffmpeg/setup/cancel', { method: 'POST' }).catch(() => {});
  $('#fsStop').disabled = false;
});
$('#ffmpegSetupDlg').addEventListener('close', () => { clearTimeout(fsu.poll); if (fsu.status?.job?.state === 'running') toast("🎞 ffmpeg's set-up goes on in the background: Settings → Services shows how far it is"); });

// ---------- ⬇ Model files: what each model needs in ComfyUI, and getting it ----------
// One list for every model: each file its workflows load (the model, its text encoder, VAE, LoRA…), ✓ when ComfyUI
// has it, its size and ⬇ Get when it doesn't, a bar while it downloads; ⬇ Get all per model, and for everything.
// The downloads are the same as Fine-tune → Rendering's (they run in the server and go on through a reload).
const mf = { data: null, updates: null, checking: false, seq: 0, loading: null, focus: null, scrolled: false, hfForm: false, hfToken: '', hfTokenVisible: false, hfChecking: false, hfError: '', cvForm: false, cvChecking: false, cvError: '' };

async function openModelFiles({ modelId = null } = {}) {
  const dlg = $('#modelFilesDlg');
  mf.focus = modelId; // opened for one model: its section first, in view (kept through the redraws that follow the downloads)
  mf.scrolled = false;
  if (!dlg.open) dlg.showModal();
  $('#mfResult').hidden = true;
  renderModelFiles();
  await loadModelFiles();
  pollDownloads();
}
// fresh: ↻ Check again, after Agree on a model's page: the server asks Hugging Face again instead of repeating its answer.
async function loadModelFiles({ fresh = false } = {}) {
  mf.loading ??= api(`/api/models/files?sizes=1&disk=1${fresh ? '&fresh=1' : ''}`).then(d => { mf.data = d; }, err => { $('#mfResult').hidden = false; $('#mfResult').className = 'test-result bad'; $('#mfResult').textContent = friendly(err); }).finally(() => { mf.loading = null; });
  await mf.loading;
  renderModelFiles();
  if (mf.data?.comfy && mf.checking !== 'all') loadModelUpdates(); // the files that are here: is a newer one out?
}
// Newer versions of the files that are here, asked of Hugging Face (nothing is downloaded). identify: ↻ Check for
// updates, which also reads the files that can't be told without (a minute for a big one, once).
async function loadModelUpdates({ identify = false } = {}) {
  const seq = ++mf.seq; // (a look started later wins: ↻ Check for updates over the one the list made on its own)
  mf.checking = identify ? 'all' : 'quick';
  if (identify) renderModelFiles();
  try {
    const got = await api('/api/models/updates', { method: 'POST', body: { identify, fresh: identify } });
    if (seq !== mf.seq) return;
    mf.updates = got;
    modelUpdates.at = Date.now();
    modelUpdates.n = Object.values(got.files).filter(u => u.update).length;
  } catch (err) {
    if (seq !== mf.seq) return;
    if (identify) toast(friendly(err), true);
  }
  mf.checking = false;
  renderModelFiles();
  renderModelUpdatesBadge();
}
// 🆕 on the ⬇ Model files buttons: how many files have a newer version out, asked at most every six hours.
const modelUpdates = { at: 0, n: 0 };
function renderModelUpdatesBadge() {
  for (const b of [$('#catalogFiles'), $('[data-act="model-files"]')]) {
    if (!b) continue;
    if (modelUpdates.n) { b.dataset.new = modelUpdates.n; b.title = `${b.title.split(' · ')[0]} · a newer version of ${modelUpdates.n === 1 ? 'one file' : `${modelUpdates.n} files`} is out`; } else { delete b.dataset.new; b.title = b.title.split(' · ')[0]; }
  }
}
function peekModelUpdates() {
  if (Date.now() - modelUpdates.at < 6 * 3600_000) return;
  modelUpdates.at = Date.now();
  api('/api/models/updates', { method: 'POST', body: {} }).then(d => { modelUpdates.n = Object.values(d.files).filter(u => u.update).length; renderModelUpdatesBadge(); }, () => {});
}
const mfDate = d => { const t = new Date(d); return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); };
// A download that finished earlier this session counts only while ComfyUI can't say; once it says the file isn't
// there (deleted since), the record is stale.
const mfDownload = f => { const d = downloadFor(f); return d?.state === 'done' && f.have === false ? null : d; };
const mfMissing = m => m.files.filter(f => f.have !== true && mfDownload(f)?.state !== 'done');
const mfToGet = m => mfMissing(m).filter(f => f.download && !f.gated && mfDownload(f)?.state !== 'running');
const mfSize = list => list.reduce((n, f) => n + (f.size || 0), 0);
const mfSizeLabel = (list, { about = true } = {}) => { const known = list.filter(f => f.size); return !known.length ? '' : `${about && known.length < list.length ? 'at least ' : ''}${sizeLabel(mfSize(known))}`; };
// The files that are on this computer's disk (each once: two models can load the same one), and what they take.
const mfHeld = list => [...new Map(list.filter(f => f.path).map(f => [f.path, f])).values()];
const mfBytes = list => list.reduce((n, f) => n + (f.bytes || 0), 0);
// The models that load a file.
const mfUsers = f => (mf.data?.models || []).filter(m => m.files.some(x => x.path === f.path)).map(m => m.name);
const mfBin = f => `<button type="button" class="icon-btn mf-del" data-act="mf-del" data-path="${esc(f.path)}" aria-label="Delete ${esc(f.file)} from your disk" title="Delete this file from your disk">🗑</button>`;
function renderModelFiles() {
  if (!$('#modelFilesDlg').open) return;
  const d = mf.data;
  const stateEl = $('#mfState');
  const list = $('#mfList');
  if (!d) {
    stateEl.innerHTML = 'Looking at what ComfyUI has, and asking Hugging Face how big the rest is…';
    list.innerHTML = '';
    $('#mfHf').hidden = true;
    $('#mfCivitai').hidden = true;
    $('#mfTotal').textContent = '';
    $('#mfAll').hidden = true;
    $('#mfCheck').hidden = true;
    return;
  }
  const startable = state.comfy && !state.comfy.ok && state.comfy.local !== false && state.comfy.found !== false;
  stateEl.innerHTML = d.comfy ? '✓ = already in ComfyUI. Sizes are as Hugging Face and Civitai list them; nothing is downloaded until you click.'
    : `ComfyUI isn't answering, so it can't be told which files are here yet.${startable ? ' <button type="button" class="btn small primary" data-act="mf-start">▶ Start ComfyUI</button>' : ' Start it, then open this again.'}`;
  renderModelFilesHf(d);
  renderModelFilesCivitai(d);
  const hf = d.huggingface?.connected;
  const row = (f, m) => {
    const dl = mfDownload(f);
    const only = m.workflows > 1 && f.workflows?.length && f.workflows.length < m.workflows; // one variant's file, not every workflow's
    const up = f.have === true ? mf.updates?.files?.[f.file] : null;
    const progress = dl?.state === 'running';
    let act;
    if (f.have === true && !progress && up?.update && dl?.update && dl.state === 'done' && (!up.update.sha256 || dl.sha256 === up.update.sha256)) act = '<span class="mm-ok">✓ Here, the new one</span>'; // (until the next look at Hugging Face says so too)
    else if (f.have === true && !progress && up?.update) act = `${dl?.state === 'error' && dl.update && dl.error !== 'Cancelled' ? `<span class="mm-err">${linkify(dl.error)}</span>` : ''}<span class="mf-new">🆕 A newer one is out${mfDate(up.update.date) ? ` (${esc(mfDate(up.update.date))})` : ''}</span><button type="button" class="btn small primary" data-act="mf-replace" data-file="${esc(f.file)}" title="The new file takes the place of yours, under the same name, once it has all arrived">Replace mine</button><button type="button" class="btn small" data-act="mf-keep" data-file="${esc(f.file)}" title="The new file gets this name, so your workflows use it. Yours stays next to it, renamed “… (before today's date)”">Keep both</button><button type="button" class="btn small" data-act="mf-skip" data-file="${esc(f.file)}" title="Keep yours and don't offer this version again">Not now</button>`;
    else if (f.have === true && !progress) act = `<span class="mm-ok">✓ Here</span>${up?.skipped ? `<button type="button" class="btn small" data-act="mf-unskip" data-file="${esc(f.file)}" title="You said “not now” to a newer version: show it again">🆕 newer one out</button>` : ''}`;
    else if (progress) act = `<span class="mm-prog"><span class="mm-bar" style="width:${dl.total ? Math.round((dl.received / dl.total) * 100) : 0}%"></span></span><span class="mm-pct">${dl.total ? `${Math.round((dl.received / dl.total) * 100)}% of ${sizeLabel(dl.total)}` : 'Starting…'}</span><button type="button" class="icon-btn" data-act="mf-cancel" data-id="${esc(dl.id)}" aria-label="Stop downloading ${esc(f.file)}">✕</button>`;
    else if (dl?.state === 'done') act = '<span class="mm-ok">✓ Downloaded</span>';
    else if (f.gated === 'civitai') act = `<span class="mm-none">${d.civitai?.connected ? `Civitai won't hand this one to your account. <a href="${esc(mfCivitaiPage(f.url))}" target="_blank" rel="noopener noreferrer">Its page</a> says why.` : 'Needs a free Civitai account: see the top of this screen.'}</span>`;
    else if (f.gated === 'terms') act = '<span class="mm-none">Accept its terms first (one step left: see the top of this screen).</span>';
    else if (f.gated) act = `<span class="mm-none">${hf ? 'Hugging Face no longer accepts your token: see the top of this screen.' : 'Needs a free Hugging Face account: see the top of this screen.'}</span>`;
    else if (f.download) act = `${dl?.state === 'error' ? `<span class="mm-err">${linkify(dl.error)}</span>` : ''}<button type="button" class="btn small primary" data-act="mf-get" data-file="${esc(f.file)}" ${d.comfy ? '' : 'disabled title="Start ComfyUI first"'}>${dl?.state === 'error' ? '↻ Try again' : '⬇ Get'}</button>`;
    else if (/^https?:\/\//.test(f.url || '')) act = `<span class="mm-none">Get it from <a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">${esc(new URL(f.url).hostname)}</a> and put it in models/${esc(f.folder || '…')}.</span>`;
    else act = `<span class="mm-none">No download link: get it where the workflow came from, into models/${esc(f.folder || '…')}.</span>`;
    const size = up?.update && !progress ? sizeLabel(up.update.size) : f.have === true ? (f.bytes ? `<span title="What it takes on your disk">${sizeLabel(f.bytes)}</span>` : '') : f.size ? sizeLabel(f.size) : '';
    return `<li class="${f.have === true ? 'have' : ''}"><span class="mf-role">${esc(f.role)}${only ? `<small class="mf-for">only for ${esc(f.workflows.map(mfFlowShort).join(', '))}</small>` : ''}</span><code title="${esc(f.name)}${f.workflows?.length > 1 ? ` · used by ${esc(f.workflows.join(', '))}` : ''}">${esc(f.file)}</code><span class="mf-size">${size}</span><span class="mm-act">${act}${f.path && !progress ? mfBin(f) : ''}</span></li>`;
  };
  list.innerHTML = d.models.map(m => {
    const missing = mfMissing(m);
    const toGet = mfToGet(m);
    const running = m.files.filter(f => mfDownload(f)?.state === 'running').length;
    const newer = m.files.filter(f => f.have === true && mf.updates?.files?.[f.file]?.update).length;
    const sum = !d.comfy && !missing.length ? '' : !missing.length ? `<span class="mm-ok">✓ All ${m.files.length} files here</span>${newer ? ` · 🆕 ${newer} newer` : ''}`
      : running ? `Downloading ${running} of ${m.files.length}…` : `${missing.length} of ${m.files.length} files to get${mfSizeLabel(missing) ? ` · ${mfSizeLabel(missing)}` : ''}`;
    const all = toGet.length > 1 ? `<button type="button" class="btn small primary" data-act="mf-model" data-id="${esc(m.id)}" ${d.comfy ? '' : 'disabled title="Start ComfyUI first"'}>⬇ Get all for this model${mfSizeLabel(toGet) ? ` (${mfSizeLabel(toGet, { about: false })})` : ''}</button>` : '';
    // 🗑 Delete: the room this model alone takes (a file another model loads too stays, unless you tick it).
    const held = mfHeld(m.files);
    const own = held.filter(f => mfUsers(f).length < 2);
    const bin = held.length ? `<button type="button" class="btn small danger" data-act="mf-del-model" data-id="${esc(m.id)}" title="Delete this model's files from your disk to make room. You see the list first and choose what goes">🗑 Delete${own.length ? ` (${sizeLabel(mfBytes(own))})` : '…'}</button>` : '';
    return `<section class="mf-model" data-id="${esc(m.id)}"><header><h3>${m.kind === 'video' ? '🎬' : '📷'} ${esc(m.name)}</h3><span class="mf-sum">${sum}</span>${all}${bin}</header><ul>${m.files.map(f => row(f, m)).join('')}</ul></section>`;
  }).join('') || '<p class="muted">No model has a workflow yet, so there is nothing to get.</p>';
  // Model files in ComfyUI's folders that no workflow here loads: left from a model you stopped using, most often.
  if (d.others?.length) {
    list.insertAdjacentHTML('beforeend', `<section class="mf-model mf-others"><header><h3>📦 Not used by any workflow here</h3><span class="mf-sum">${d.others.length === 1 ? 'One file' : `${d.others.length} files`} · ${sizeLabel(mfBytes(d.others))}</span><button type="button" class="btn small danger" data-act="mf-del-others" title="Delete these files from your disk to make room. You see the list first and choose what goes">🗑 Delete…</button></header>
      <p class="hint">These are in ComfyUI's models folder, and no workflow in Prompt Maker loads them. Most are left from a model or a version you stopped using. Keep the ones a workflow you run in ComfyUI itself needs.</p>
      <ul>${d.others.map(f => `<li class="have"><span class="mf-role">${esc(f.role)}</span><code title="${esc(f.path)}">${esc(f.file)}</code><span class="mf-size">${sizeLabel(f.bytes)}</span><span class="mm-act">${mfBin(f)}</span></li>`).join('')}</ul></section>`);
  }
  if (mf.focus) { // opened for one model (a render that lacks its files): that model first and in view
    const sec = $(`.mf-model[data-id="${CSS.escape(mf.focus)}"]`, list);
    if (sec) { list.prepend(sec); sec.classList.add('focus'); if (!mf.scrolled) { mf.scrolled = true; sec.scrollIntoView({ block: 'start' }); } }
  }
  const everything = d.models.flatMap(mfToGet);
  const u = mf.updates;
  const newer = u ? Object.values(u.files).filter(x => x.update).length : 0;
  const news = mf.checking === 'all' ? 'Looking for newer versions (a big file can take a minute to read)…'
    : !u || !u.local ? '' : newer ? `🆕 ${newer === 1 ? 'A newer version of one file is' : `Newer versions of ${newer} files are`} out.`
      : u.unread ? `${u.unread === 1 ? 'One file' : `${u.unread} files`} may have a newer version: ↻ Check for updates reads ${u.unread === 1 ? 'it' : 'them'} to be sure.`
        : u.offline ? "Hugging Face couldn't be asked about newer versions just now." : 'No newer versions of your files are out.';
  // What it all takes, and the room left on that disk.
  const here = mfHeld([...d.models.flatMap(m => m.files), ...(d.others || [])]);
  const room = here.length ? `The model files listed here take ${sizeLabel(mfBytes(here))}${d.disk ? `, and ${sizeLabel(d.disk.free)} is free on that disk` : ''}.` : '';
  $('#mfTotal').textContent = [everything.length > 1 ? `${everything.length} files to get for all models${mfSizeLabel(everything) ? `: ${mfSizeLabel(everything)}` : ''}` : '', news, room].filter(Boolean).join(' · ');
  if (d.removal?.state === 'running' && !md.busy) followModelDelete(); // a delete that was going when the page opened
  $('#mfCheck').hidden = !d.comfy || u?.local === false;
  $('#mfCheck').disabled = mf.checking === 'all';
  $('#mfAll').hidden = everything.length <= 1;
  $('#mfAll').disabled = !d.comfy;
}
// A message with a link in it (a Hugging Face page, with or without https://): the link becomes one to click.
const linkify = text => esc(text).replace(/(https?:\/\/[^\s"'<>]+|(?:^|(?<=[\s(]))(?:huggingface\.co|hf\.co)\/[^\s"'<>]+)/g, m => {
  const trail = m.match(/[.,;:!?)]+$/)?.[0] || ''; // the sentence's own punctuation stays outside the link
  const link = m.slice(0, m.length - trail.length);
  return `<a href="${/^https?:/.test(link) ? link : `https://${link}`}" target="_blank" rel="noopener noreferrer">${link}</a>${trail}`;
});
// A workflow's name without the model's ("FLUX 3 Klein Base · BF16: text to image" → "BF16: text to image").
const mfFlowShort = name => String(name).split(' · ').slice(1).join(' · ') || name;
// The model's page on Hugging Face (where Agree is), from a file's link.
const mfRepoName = url => { try { return decodeURIComponent(new URL(mfRepoPage(url)).pathname.replace(/^\/+/, '')) || 'the model\'s page'; } catch { return 'the model\'s page'; } };
const mfRepoPage = url => { try { const u = new URL(url); return u.pathname.includes('/resolve/') ? `${u.origin}${u.pathname.split('/resolve/')[0]}` : url; } catch { return url; } };
// Some files (FLUX 3 Klein's) are handed out only to a signed-in Hugging Face account that clicked Agree on the
// model's page: one token, pasted once here, and ⬇ Get works for them like for the rest.
// The pages whose files Hugging Face hands only to an account that clicked Agree: one per repo, with the models that
// need it. terms: the connected account hasn't agreed there yet (Hugging Face said so when asked).
const mfGatedRepos = d => {
  const repos = new Map();
  for (const m of d.models) for (const f of mfMissing(m).filter(f => f.gated && f.gated !== 'civitai')) {
    const page = mfRepoPage(f.url);
    const r = repos.get(page) || { page, name: mfRepoName(f.url), models: [], terms: false };
    if (!r.models.includes(m.name)) r.models.push(m.name);
    if (f.gated === 'terms') r.terms = true;
    repos.set(page, r);
  }
  return [...repos.values()];
};
const mfRepoLinks = repos => repos.map(r => `<a href="${esc(r.page)}" target="_blank" rel="noopener noreferrer"><b>${esc(r.name)}</b></a> (${esc(r.models.join(', '))})`).join(', ');
function renderModelFilesHf(d) {
  const box = $('#mfHf');
  const hf = d.huggingface || {};
  const repos = mfGatedRepos(d);
  const gated = repos.length > 0;
  box.hidden = !hf.connected && !gated;
  if (box.hidden) return;
  box.classList.toggle('on', Boolean(hf.connected));
  if (hf.connected) {
    mf.hfToken = '';
    mf.hfTokenVisible = false;
    mf.hfChecking = false;
    const who = hf.user ? `<b>${esc(hf.user)}</b>` : 'your account';
    const terms = repos.filter(r => r.terms);
    const refused = repos.some(r => !r.terms);
    box.innerHTML = `<p>🤗 Hugging Face: connected${hf.user ? ` as <b>${esc(hf.user)}</b>` : ''}. ${!gated ? 'The files behind an account download like the rest. ' : ''}<button type="button" class="btn small" data-act="mf-hf-off">Disconnect</button></p>
      ${terms.length ? `<p class="mm-none"><b>One step left.</b> Hugging Face says ${who} hasn't agreed to the terms of ${mfRepoLinks(terms)} yet. Open that page <b>signed in as ${who}</b>, click <b>Agree and access repository</b> (it's granted at once), then come back and click <button type="button" class="btn small primary" data-act="mf-recheck">↻ Check again</button></p>` : ''}
      ${refused ? '<p class="mm-err">Hugging Face no longer accepts this token. Disconnect, then connect again with a new Read token.</p>' : ''}`;
    return;
  }
  if (!mf.hfForm) {
    box.innerHTML = `<p>Hugging Face hands out ${esc(repos.map(r => r.models.join(', ')).join(', '))}'s files only to a free account that has agreed to the model's terms. Three short steps, once: <button type="button" class="btn small primary" data-act="mf-hf-on">Connect Hugging Face</button></p>`;
    return;
  }
  box.innerHTML = `<p><b>Connect Hugging Face</b></p>
    <p>${esc(repos.map(r => r.models.join(', ')).join(', ') || 'Some model')}'s files come from Hugging Face, which hands them only to a free account that has agreed to the model's terms. Three steps, once:</p>
    <ol>
      <li><a href="https://huggingface.co/join" target="_blank" rel="noopener noreferrer"><b>Make a free Hugging Face account</b></a>, or <a href="https://huggingface.co/login" target="_blank" rel="noopener noreferrer">sign in</a> if you have one.</li>
      <li><b>Agree to the model's terms:</b> open ${mfRepoLinks(repos) || "the model's page"} and click <b>Agree and access repository</b>. Hugging Face grants it at once. Every model page has its own Agree, so do this on that page exactly.</li>
      <li><a href="https://huggingface.co/settings/tokens/new?tokenType=read" target="_blank" rel="noopener noreferrer"><b>Get a Read token</b></a> (a password made for apps): name it, click <i>Create token</i>, copy it (it starts with <code>hf_</code>) and paste it below.</li>
    </ol>
    <label class="mf-hf-label" for="mfHfToken">Hugging Face token</label>
    <div class="row"><input id="mfHfToken" type="${mf.hfTokenVisible ? 'text' : 'password'}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste token (hf_…)" aria-describedby="mfHfPrivacy"><button type="button" class="btn small" data-act="mf-hf-show" aria-pressed="${mf.hfTokenVisible}">${mf.hfTokenVisible ? 'Hide' : 'Show'}</button><button type="button" class="btn small primary" data-act="mf-hf-save" ${mf.hfChecking ? 'disabled' : ''}>${mf.hfChecking ? 'Checking…' : 'Connect account'}</button><button type="button" class="btn small" data-act="mf-hf-cancel" ${mf.hfChecking ? 'disabled' : ''}>Not now</button></div>
    <p id="mfHfPrivacy" class="hint">Saved only in Prompt Maker's data folder, readable only by you. It is sent only to huggingface.co.</p>
    ${mf.hfError ? `<span class="mm-err">${linkify(mf.hfError)}</span>` : ''}`;
  const input = $('#mfHfToken');
  input.value = mf.hfToken;
  input.addEventListener('input', () => { mf.hfToken = input.value; if (mf.hfError) { mf.hfError = ''; box.querySelector('.mm-err')?.remove(); } }); // keep a paste through redraws; a replacement dismisses the old error
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('[data-act="mf-hf-save"]', box).click(); } }); // (Enter would close the dialog)
  if (mf.hfError) { input.focus(); input.select(); } // the next paste replaces the rejected token
  else if (!mf.hfChecking) input.focus();
}
// A model that lives on Civitai only (Dirty-Moss): Civitai hands its file to a signed-in account, so the key is
// taken here, once (the same one ⬇ Get more LoRAs uses). Shown while a model still waits for it, and once connected
// while Civitai files are on the list.
const mfCivitaiPage = url => { try { const u = new URL(url); const id = /\/models\/(\d+)/.exec(u.pathname)?.[1]; return id ? `https://civitai.com/model-versions/${id}` : 'https://civitai.com'; } catch { return 'https://civitai.com'; } };
const mfFromCivitai = f => f.from === 'civitai';
function renderModelFilesCivitai(d) {
  const box = $('#mfCivitai');
  const c = d.civitai || {};
  const waiting = d.models.filter(m => mfMissing(m).some(f => f.gated === 'civitai')).map(m => m.name);
  const refused = state.downloads.some(x => x.needs === 'civitai' && x.state === 'error' && !x.lora);
  const any = d.models.some(m => m.files.some(mfFromCivitai));
  box.hidden = c.connected ? !any : !waiting.length && !refused;
  if (box.hidden) return;
  box.classList.toggle('on', Boolean(c.connected));
  if (c.connected) {
    mf.cvForm = mf.cvChecking = false;
    box.innerHTML = `<p>Civitai: connected${c.user ? ` as <b>${esc(c.user)}</b>` : ''}. Its files download like the rest. <button type="button" class="btn small" data-act="mf-cv-off">Disconnect</button></p>`;
    return;
  }
  const who = esc(waiting.join(', ') || 'This model');
  if (!mf.cvForm) {
    box.innerHTML = `<p>${who}'s own file comes from Civitai, which hands it only to a free account. Two short steps, once: <button type="button" class="btn small primary" data-act="mf-cv-on">Connect Civitai</button></p>`;
    return;
  }
  const had = $('#mfCvKey', box)?.value || '';
  box.innerHTML = `<p><b>Connect Civitai</b></p>
    <ol>
      <li><a href="https://civitai.com/login" target="_blank" rel="noopener noreferrer"><b>Sign in to Civitai</b></a> (making an account is free).</li>
      <li>Open <a href="https://civitai.com/user/account" target="_blank" rel="noopener noreferrer"><b>your account settings</b></a>, scroll down to <b>API Keys</b>, click <b>Add API key</b>, name it, and copy the key it shows. Paste it below.</li>
    </ol>
    <label class="mf-hf-label" for="mfCvKey">Civitai API key</label>
    <div class="row"><input id="mfCvKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the key" aria-describedby="mfCvPrivacy"><button type="button" class="btn small primary" data-act="mf-cv-save" ${mf.cvChecking ? 'disabled' : ''}>${mf.cvChecking ? 'Checking…' : 'Connect account'}</button><button type="button" class="btn small" data-act="mf-cv-cancel">Not now</button></div>
    <p id="mfCvPrivacy" class="hint">Saved only in Prompt Maker's data folder, readable only by you. It is sent only to civitai.com.</p>
    ${mf.cvError ? `<span class="mm-err">${linkify(mf.cvError)}</span>` : ''}`;
  const input = $('#mfCvKey');
  input.value = had; // (kept through the redraws a running download makes)
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('[data-act="mf-cv-save"]', box).click(); } }); // (Enter would close the dialog)
  if (!mf.cvChecking && document.activeElement !== input && !box.contains(document.activeElement)) input.focus();
}
async function connectCivitai(key) {
  mf.cvChecking = true;
  mf.cvError = '';
  renderModelFilesCivitai(mf.data);
  try {
    const got = await api('/api/loras/civitai', { method: 'POST', body: { key } });
    mf.cvForm = mf.cvChecking = false;
    state.downloads = state.downloads.filter(x => !(x.needs === 'civitai' && x.state === 'error' && !x.lora)); // (asked again now, signed in)
    toast(`🔓 Civitai connected${got.user ? ` as ${got.user}` : ''}`);
    await reloadModelFiles({ fresh: true });
  } catch (err) {
    mf.cvChecking = false;
    mf.cvError = friendly(err);
    renderModelFilesCivitai(mf.data);
  }
}
async function connectHuggingFace(token) {
  mf.hfToken = token;
  mf.hfChecking = true;
  mf.hfError = '';
  renderModelFilesHf(mf.data);
  try {
    const got = await api('/api/huggingface', { method: 'POST', body: { token } });
    mf.hfForm = false;
    mf.hfToken = '';
    mf.hfTokenVisible = false;
    mf.hfChecking = false;
    mf.hfError = '';
    toast(`🤗 Hugging Face connected${got.user ? ` as ${got.user}` : ''}`);
    await reloadModelFiles();
  } catch (err) {
    mf.hfChecking = false;
    mf.hfError = friendly(err);
    renderModelFilesHf(mf.data);
  }
}
async function reloadModelFiles({ fresh = false } = {}) {
  mf.data = null;
  renderModelFiles();
  await loadModelFiles({ fresh });
}
$('#modelFilesDlg').addEventListener('click', async e => {
  const b = e.target.closest('button[data-act]');
  if (!b || !mf.data) return;
  const files = mf.data.models.flatMap(m => m.files);
  if (b.dataset.act === 'mf-hf-on') { mf.hfForm = true; mf.hfToken = ''; mf.hfTokenVisible = false; mf.hfChecking = false; mf.hfError = ''; renderModelFilesHf(mf.data); }
  else if (b.dataset.act === 'mf-hf-cancel') { mf.hfForm = false; mf.hfToken = ''; mf.hfTokenVisible = false; mf.hfChecking = false; mf.hfError = ''; renderModelFilesHf(mf.data); }
  else if (b.dataset.act === 'mf-hf-show') { mf.hfToken = $('#mfHfToken')?.value || ''; mf.hfTokenVisible = !mf.hfTokenVisible; renderModelFilesHf(mf.data); const input = $('#mfHfToken'); input?.focus(); input?.setSelectionRange(input.value.length, input.value.length); }
  else if (b.dataset.act === 'mf-hf-save') connectHuggingFace($('#mfHfToken')?.value || '');
  else if (b.dataset.act === 'mf-hf-off') { b.disabled = true; await api('/api/huggingface', { method: 'DELETE' }).catch(err => toast(friendly(err), true)); await reloadModelFiles(); }
  else if (b.dataset.act === 'mf-recheck') { b.disabled = true; await reloadModelFiles({ fresh: true }); }
  else if (b.dataset.act === 'mf-cv-on') { mf.cvForm = true; mf.cvError = ''; renderModelFilesCivitai(mf.data); }
  else if (b.dataset.act === 'mf-cv-cancel') { mf.cvForm = false; mf.cvError = ''; renderModelFilesCivitai(mf.data); }
  else if (b.dataset.act === 'mf-cv-save') connectCivitai($('#mfCvKey')?.value || '');
  else if (b.dataset.act === 'mf-cv-off') { b.disabled = true; await api('/api/loras/civitai', { method: 'DELETE' }).catch(err => toast(friendly(err), true)); await reloadModelFiles({ fresh: true }); }
  else if (b.dataset.act === 'mf-replace' || b.dataset.act === 'mf-keep') {
    const f = files.find(x => x.file === b.dataset.file);
    if (f) downloadModels([{ ...f, name: f.at || f.name, replace: b.dataset.act === 'mf-keep' ? 'keep' : 'replace' }]);
  } else if (b.dataset.act === 'mf-skip' || b.dataset.act === 'mf-unskip') {
    b.disabled = true;
    await api('/api/models/updates/skip', { method: 'POST', body: { file: b.dataset.file, on: b.dataset.act === 'mf-skip' } }).catch(err => toast(friendly(err), true));
    await loadModelUpdates();
  } else if (b.dataset.act === 'mf-del') openModelDelete({ path: b.dataset.path });
  else if (b.dataset.act === 'mf-del-model') openModelDelete({ modelId: b.dataset.id });
  else if (b.dataset.act === 'mf-del-others') openModelDelete({ others: true });
  else if (b.dataset.act === 'mf-get') downloadModels(files.filter(f => f.file === b.dataset.file).slice(0, 1));
  else if (b.dataset.act === 'mf-model') downloadModels(mfToGet(mf.data.models.find(m => m.id === b.dataset.id) || { files: [] }));
  else if (b.dataset.act === 'mf-cancel') api(`/api/comfy/downloads/${b.dataset.id}/cancel`, { method: 'POST' }).then(pollDownloads, () => {});
  else if (b.dataset.act === 'mf-start') {
    b.disabled = true;
    await startComfyUi();
    await reloadModelFiles();
  }
});
$('#mfAll').addEventListener('click', () => { if (mf.data) downloadModels(mf.data.models.flatMap(mfToGet)); });
$('#mfCheck').addEventListener('click', () => loadModelUpdates({ identify: true }));
$('#modelFilesDlg').addEventListener('close', () => { mf.focus = null; mf.hfForm = false; mf.hfToken = ''; mf.hfTokenVisible = false; mf.hfChecking = false; mf.hfError = ''; });
// A set-up that just finished (ComfyUI, or the first start on Windows) opens this next, so the files come right after.
// ---------- 🗑 in ⬇ Model files: the files you no longer need, off the disk ----------
// A list first, with what each file is, how big, and who else loads it; the ticked ones go. For a model: its own
// files are ticked, and a file another model loads too is listed unticked. Nothing can bring a deleted file back
// but getting it again, so there's no "Sure?" here: the dialog is the question.
const md = { items: [], model: '', brain: null, busy: false, timer: 0 };
const mdNames = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] || '');
// item: one file from somewhere else (one of your LoRAs), with who loads it (users) and what to say about it (notes).
// brain: a Brain in LM Studio ({ id, name, loaded, inUse }), with its files (items: [{ role, file, bytes, paths, on, notes }]).
function openModelDelete({ modelId = null, path = null, others = false, item = null, brain = null, items = null }) {
  const d = mf.data;
  if ((!d && !item && !brain) || md.busy) return;
  const m = modelId ? d.models.find(x => x.id === modelId) : null;
  const pool = item || brain ? [] : mfHeld([...d.models.flatMap(x => x.files), ...(d.others || [])]);
  const files = brain ? (items || []).map(f => ({ ...f, users: [], download: true })) : item ? [item] : m ? mfHeld(m.files) : others ? mfHeld(d.others || []) : pool.filter(f => f.path === path);
  if (!files.length) return;
  md.model = m?.name || '';
  md.brain = brain;
  md.items = files.map(f => {
    const users = f.users || mfUsers(f);
    const elsewhere = m ? users.filter(n => n !== m.name) : []; // (for one file, the line under the list names who loads it)
    // A model's own files are ticked; one another model loads too is yours to tick.
    return { ...f, users, elsewhere, on: brain ? f.on !== false : !(m && elsewhere.length) };
  });
  const one = !m && md.items.length === 1 ? md.items[0] : null; // (a model with one file keeps its tick: another model may load it too)
  $('#mdTitle').textContent = brain ? `🗑 Delete ${brain.name}?` : m ? `🗑 Delete ${m.name}'s files?` : one ? '🗑 Delete this file?' : '🗑 Delete these files?';
  $('#mdAbout').textContent = brain ? `${one ? 'Its file goes' : 'The ticked files go'} from your disk, to make room, and LM Studio forgets it.${brain.loaded ? ' LM Studio lets go of it first.' : ''}${one ? '' : ' A file another Brain uses too is not ticked.'}`
    : m ? `The ticked files go from your disk, to make room. ${m.name} stays in your list of models, and ⬇ Get brings its files back whenever you want it again.${md.items.some(f => f.elsewhere.length) ? ' A file another model loads too is not ticked: tick it only if that model can go as well.' : ''}`
    : others ? "The ticked files go from your disk, to make room. No workflow in Prompt Maker loads them, so nothing here stops working. Untick what a workflow you run in ComfyUI itself needs."
      : 'It goes from your disk, to make room.';
  $('#mdList').innerHTML = md.items.map((f, i) => {
    const notes = [...(f.notes || [])];
    if (f.elsewhere.length) notes.push(`${mdNames(f.elsewhere)} ${f.elsewhere.length > 1 ? 'load' : 'loads'} it too`);
    if (f.added) notes.push('A LoRA you added: it comes off the workflows that use it');
    if (f.link) notes.push('A shortcut: only the shortcut goes, the file it points to stays where it is');
    // (!: said in red. Nothing here can bring this one back.)
    if (!f.download && f.users.length) notes.push("!Prompt Maker has no download link for it, so it can't get it back for you");
    return `<li><label class="check-row"><input type="checkbox" data-i="${i}" ${f.on ? 'checked' : ''} ${one ? 'hidden' : ''}><span class="md-what"><b>${esc(f.role)}</b><code>${esc(f.file)}</code>${notes.map(n => `<small class="md-note${n.startsWith('!') ? ' warn' : ''}">${esc(n.replace(/^!/, ''))}</small>`).join('')}</span><span class="mf-size">${sizeLabel(f.bytes)}</span></label></li>`;
  }).join('');
  // 🛡 DoD wipe: on, a delete writes over each file several times, which for these takes a long while.
  $('#mdKeep').textContent = one || brain ? 'Keep it' : 'Keep them';
  $('#mdWipeRow').hidden = !state.dodWipe;
  $('#mdWipe').checked = Boolean(state.dodWipe);
  $('#mdResult').hidden = true;
  mdBusy(false);
  renderModelDelete();
  $('#modelDeleteDlg').returnValue = '';
  if (!$('#modelDeleteDlg').open) $('#modelDeleteDlg').showModal();
}
// What the ticks add up to: the button says how much goes, the line under the list who then can't render.
function renderModelDelete() {
  const going = md.items.filter(f => f.on);
  const bytes = mfBytes(going.filter(f => !f.link));
  const hit = [...new Set(going.flatMap(f => f.users))];
  const back = going.length && going.every(f => f.download);
  $('#mdAfter').textContent = !going.length ? 'Tick the files to delete.'
    : md.brain ? `There is no undo: to use ${md.brain.name} again, download it again in LM Studio.${md.brain.inUse ? ' The Brain menu then says Automatic, so pick another Brain there.' : ''}`
    : `There is no undo.${hit.length ? ` ${mdNames(hit)} can't render until you get ${going.length > 1 ? 'these files' : 'this file'} again${back ? ' with ⬇ Get' : ''}.` : going.some(f => !f.download) ? " To have a deleted file again, you'd have to find it yourself." : ''}`;
  $('#mdWipeWord').textContent = `🛡 Write over ${going.length === 1 ? 'it' : 'them'} ${wipeTimes(state.dodPasses)} first (your DoD wipe is on)`;
  $('#mdWipeHint').textContent = `${state.dodPasses} passes write about ${sizeLabel(bytes * state.dodPasses)} of data. Untick this for an ordinary delete of files you can download again.`;
  $('#mdGo').textContent = going.length ? `🗑 Delete ${going.length === 1 ? 'it' : `${going.length} files`}${bytes ? ` · ${sizeLabel(bytes)}` : ''}` : '🗑 Delete';
  $('#mdGo').disabled = md.busy || !going.length;
}
function mdBusy(on) {
  md.busy = on;
  $('#mdKeep').disabled = on;
  $('#mdGo').disabled = on || !md.items.some(f => f.on);
  for (const box of $$('#mdList input, #mdWipe')) box.disabled = on;
}
$('#mdList').addEventListener('change', e => {
  const f = md.items[Number(e.target.dataset.i)];
  if (!f) return;
  f.on = e.target.checked;
  renderModelDelete();
});
$('#modelDeleteDlg').addEventListener('cancel', e => { if (md.busy) e.preventDefault(); }); // (Esc waits for a delete that's going)
$('#mdGo').addEventListener('click', async () => {
  const paths = md.items.filter(f => f.on).flatMap(f => f.paths || [f.path]);
  if (!paths.length || md.busy) return;
  mdBusy(true);
  mdProgress({ state: 'running', done: 0, total: paths.length, current: '', wipe: false });
  try {
    const plain = Boolean(state.dodWipe) && !$('#mdWipe').checked;
    const job = md.brain ? await api('/api/brains/delete', { method: 'POST', body: { id: md.brain.id, paths, plain } })
      : await api('/api/models/files/delete', { method: 'POST', body: { paths, plain } });
    if (job.state === 'done') return modelDeleteDone(job);
    mdProgress(job);
    followModelDelete();
  } catch (err) {
    mdBusy(false);
    renderModelDelete();
    $('#mdResult').hidden = false;
    $('#mdResult').className = 'test-result bad';
    $('#mdResult').textContent = friendly(err);
  }
});
function mdProgress(job) {
  const at = Math.min(job.done + 1, job.total);
  const passes = job.passes ?? 3;
  const progress = job.pass >= passes ? 'checking the final pass' : `pass ${job.pass + 1} of ${passes}`;
  const text = `Deleting ${job.total > 1 ? `${at} of ${job.total}` : 'it'}${job.current ? `: ${job.current}` : ''}${job.wipe && job.current ? ` (${progress})` : ''}…`;
  for (const el of [$('#mdResult'), $('#mfResult')]) {
    el.hidden = false;
    el.className = 'test-result';
    el.textContent = text;
  }
}
// A delete that takes a while (the 🛡 DoD wipe) runs in Prompt Maker's server: the page asks how far it is.
function followModelDelete() {
  md.busy = true;
  clearTimeout(md.timer);
  md.timer = setTimeout(async () => {
    const job = await api('/api/models/files/delete').catch(() => null);
    if (job?.state === 'running') { mdProgress(job); return followModelDelete(); }
    modelDeleteDone(job?.state === 'done' ? job : null);
  }, 700);
}
async function modelDeleteDone(job) {
  clearTimeout(md.timer);
  mdBusy(false);
  $('#mdResult').hidden = true;
  $('#mfResult').hidden = true;
  if ($('#modelDeleteDlg').open) $('#modelDeleteDlg').close();
  const brain = md.brain;
  if (brain) return brainDeleteDone(job, brain);
  if (job) {
    const n = job.removed.length;
    const links = job.kept.length;
    if (n) {
      toast(`🗑 Deleted ${n === 1 ? job.removed[0].file : `${n} files`}${job.freed ? `: ${sizeLabel(job.freed)} of your disk is free again` : ''}${links ? `. ${links === n ? (n === 1 ? 'It was a shortcut' : 'They were shortcuts') : `${links} ${links === 1 ? 'was a shortcut' : 'were shortcuts'}`}: the file${links === 1 ? '' : 's'} behind ${links === 1 ? 'it' : 'them'} stay${links === 1 ? 's' : ''} where ${links === 1 ? 'it is' : 'they are'}` : ''}`);
      announce(`Deleted ${n === 1 ? job.removed[0].file : `${n} files`}.`);
    }
    for (const f of job.failed.slice(0, 3)) toast(`Couldn't delete ${f.file}: ${f.error}`, true);
    if (job.failed.length > 3) toast(`…and ${job.failed.length - 3} more files couldn't be deleted.`, true);
    if (job.removed.some(f => f.folder === 'loras')) { // a LoRA you had added is off its workflows
      loadWorkflows();
      loadLoraList();
      if ($('#loraDlg').open && ld.mine) loadLoraMine();
    }
  }
  for (const id of state.wfMissing.keys()) checkedModels.delete(id); // what Fine-tune → Rendering knew is from before
  loadHealth({ quiet: true });
  if ($('#modelFilesDlg').open) await reloadModelFiles();
}

// A Brain is off the disk: say so, then wait for LM Studio to drop it from its list (it looks again within seconds).
async function brainDeleteDone(job, brain) {
  md.brain = null;
  if (job?.removed.length) {
    toast(`🗑 Deleted ${brain.name}${job.freed ? `: ${sizeLabel(job.freed)} of your disk is free again` : ''}`);
    announce(`Deleted ${brain.name}.`);
  }
  for (const f of job?.failed.slice(0, 3) || []) toast(`Couldn't delete ${f.file}: ${f.error}`, true);
  if (brain.inUse) state.settings = await api('/api/settings').catch(() => state.settings);
  for (let i = 0; i < 8; i++) {
    await loadLlms();
    if (!job?.removed.length || !state.llms.some(m => m.id === brain.id)) break;
    await new Promise(r => setTimeout(r, 1500));
  }
  renderLlmPick();
}

const OPEN_FILES_KEY = 'pm-open-model-files';
const openFilesNext = () => { try { sessionStorage.setItem(OPEN_FILES_KEY, '1'); } catch { /* no storage */ } };
function openFilesIfAsked() {
  let asked = false;
  try { asked = sessionStorage.getItem(OPEN_FILES_KEY) === '1'; sessionStorage.removeItem(OPEN_FILES_KEY); } catch { /* no storage */ }
  if (asked) openModelFiles();
}
$('#sComfyFiles').addEventListener('click', () => openModelFiles());
$('#catalogFiles').addEventListener('click', () => openModelFiles());

// ⚙ More under How the Brain thinks: the field, and its setting in brainSampling.
const BRAIN_MORE = [['#sTopK', 'topK'], ['#sMinP', 'minP'], ['#sRepeat', 'repeatPenalty'], ['#sSeed', 'seed']];
function renderSettings() {
  const s = state.settings;
  if (!s) return;
  $('#sUrl').value = s.lmStudioUrl;
  $('#sTopP').value = s.topP;
  $('#sMax').value = s.maxTokens;
  const more = s.brainSampling || {};
  for (const [id, key] of BRAIN_MORE) $(id).value = more[key] ?? '';
  $('#sBrainMore').open ||= Object.values(more).some(v => v !== null && v !== undefined); // (one set: shown)
  $('#sComfyUrl').value = s.comfyUrl || '';
  $('#sComfyResult').hidden = true;
  $('#sComfyCleanup').checked = Boolean(s.comfyCleanup);
  showDodWipe(s.dodWipe, s.dodPasses);
  $('#sComfyDir').value = s.comfyOutputDir || '';
  $('#sComfyFolder').value = s.comfyDir || '';
  $('#sComfyArgs').value = s.comfyArgs || '';
  showOutputDir();
  renderComfyHealth();
  $('#sThinking').value = s.thinking;
  $('#sCheckTheme').checked = s.checkTheme !== false;
  $('#sMaster').value = s.masterPrompt;
  $('#promptSetEditors').innerHTML = '';
  (s.promptSets || []).forEach(addPromptSetEditor);
  renderPromptSetChoices();
  $('#sComputer').checked = Boolean(s.assistantComputer);
  $('#sDataDir').textContent = s.dataDir ? `📁 Your data lives in ${s.dataDir}` : '';
  $('#sVersion').textContent = s.version ? `Prompt Maker ${s.version}` : '';
  $('#studioVersion').textContent = s.version ? `Version ${s.version}` : '';
  $('#sTestResult').hidden = true;
  setSettingsDirty(false);
}

// The Start-up switch saves on its own, so it never makes the form unsaved.
const marksSettingsDirty = e => { if (!['sAutostart', 'sDesktopShortcut', 'sComfyAutostart', 'sDodWipe'].includes(e.target.id) && !e.target.closest('#cloudCard')) setSettingsDirty(true); };
$('#settingsForm').addEventListener('input', marksSettingsDirty);
// Where ComfyUI's output folder is, as a hint in the field (it's usually found on its own).
function showOutputDir() {
  api('/api/comfy/output-dir').then(r => { $('#sComfyDir').placeholder = r.detected ? `found: ${r.detected}` : 'not found: enter it, or start ComfyUI on this computer'; }).catch(() => {});
}
$('#settingsForm').addEventListener('change', marksSettingsDirty);
$('#sTest').addEventListener('click', async () => {
  const out = $('#sTestResult');
  out.hidden = false;
  out.className = 'test-result';
  out.textContent = 'Testing…';
  const res = await api(`/api/llms?url=${encodeURIComponent($('#sUrl').value.trim())}`).catch(err => ({ ok: false, error: err.message }));
  out.className = `test-result ${res.ok ? 'ok' : 'bad'}`;
  out.textContent = res.ok
    ? `✓ Connected. ${res.models.length} models, ${res.models.filter(m => m.vision).length} with vision, ${res.models.filter(m => m.loaded).length} loaded right now.`
    : `✗ ${res.error}`;
});
$('#sResetMaster').addEventListener('click', () => {
  $('#sMaster').value = state.settings.defaultMasterPrompt;
  setSettingsDirty(true);
  toast('↺ Default restored. Click Save to keep it.');
});
$('#settingsForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    state.settings = await api('/api/settings', {
      method: 'PUT',
      body: { lmStudioUrl: $('#sUrl').value, comfyUrl: $('#sComfyUrl').value, comfyCleanup: $('#sComfyCleanup').checked, comfyOutputDir: $('#sComfyDir').value, comfyDir: $('#sComfyFolder').value, comfyArgs: $('#sComfyArgs').value, topP: $('#sTopP').value, maxTokens: $('#sMax').value, brainSampling: Object.fromEntries(BRAIN_MORE.map(([id, key]) => [key, $(id).value.trim()])), thinking: $('#sThinking').value, checkTheme: $('#sCheckTheme').checked, masterPrompt: $('#sMaster').value, promptSets: readPromptSets(), assistantComputer: $('#sComputer').checked },
    });
    renderSettings();
    toast('💾 Settings saved');
    loadLlms();
    loadComfyStatus();
  } catch (err) {
    toast(err.message, true);
  }
});

// ---------- ComfyUI: status & workflows ----------

const workflowsFor = modelId => state.workflows.filter(w => w.modelId === modelId);
// Re-render the same prompt with any model, grouped in the same task order as Make.
function renderFlowGroups(model) {
  if (!model) return [];
  const models = state.models.some(m => m.id === model.id) ? state.models : [...state.models, model];
  return CREATIVE_TASKS.flatMap(task => models.filter(m => modelTask(m) === task.id)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(m => ({ model: m, task, flows: workflowsFor(m.id) })));
}
const renderFlowsFor = model => renderFlowGroups(model).flatMap(g => g.flows);
function renderInputNeed(flow, entry) {
  if (flow.maps?.image && !entry?.imageFile) return 'needs a picture';
  if (flow.maps?.video && !entry?.video?.file) return 'needs a motion video';
  const missing = (flow.imageSlots || []).find((slot, i) => i > 0 && !slot.optional && !entry?.images?.[i - 1]);
  return missing ? `needs ${missing.label || 'another picture'}` : '';
}
// Missing inputs and models without a workflow remain visible, with a reason.
function renderFlowOptions(model, current, entry = state.entry) {
  const groups = renderFlowGroups(model);
  const opt = f => {
    const lacks = renderInputNeed(f, entry);
    const note = lacks || (modelById(f.modelId)?.fixedPrompt ? 'uses its own prompt' : '');
    return `<option value="${esc(f.id)}"${f.id === current ? ' selected' : ''}${lacks ? ' disabled' : ''}>${esc(f.name)}${note ? ` (${esc(note)})` : ''}</option>`;
  };
  return groups.map(g => `<optgroup label="${esc(g.task.short)} · ${esc(g.model.name)}">${g.flows.length ? g.flows.map(opt).join('') : '<option value="" disabled>Add a workflow in Models & workflows</option>'}</optgroup>`).join('');
}

// The workflow ▶ Render uses for a model: the one picked last, else the first. One choice per model,
// used by Create and as the starting choice for new takes.
function activeWorkflowId(modelId) {
  const flows = workflowsFor(modelId);
  const remembered = saved.get(`wf.${modelId}`, null);
  return flows.some(f => f.id === remembered) ? remembered : flows[0]?.id || null;
}

function setTakeWorkflow(card, id) {
  if (card.rb.workflowId === id) return;
  card.rb.workflowId = id;
  card.rb.overrides = card.rb.loras = card.rb.seed = null;
  const select = $('.rb-wf', card.el);
  if (select) select.value = id;
  updateSettingsLine(card);
  updateSeedChip(card);
  if (card.rb.panelOpen) renderTakePanel(card);
}

function pickWorkflow(modelId, id, { syncTakes = true } = {}) {
  const flows = workflowsFor(modelId);
  const picked = flows.find(f => f.id === id);
  const previous = flows.find(f => f.id === activeWorkflowId(modelId));
  if (modelId === state.modelId && picked && usesPlaceAndPerson(currentModel(), previous?.imageSlots) !== usesPlaceAndPerson(currentModel(), picked.imageSlots)) setSheet('');
  if (picked) saved.set(`wf.${modelId}`, id); // another model's workflow applies to these takes only
  if (syncTakes) state.cards.forEach(c => { if (c.model?.id === modelId && c.rb) setTakeWorkflow(c, id); });
  if (modelId === state.modelId) renderWorkflowPicker();
  if (state.entry) renderSharedBar(state.entry, !state.entry.id);
}

async function loadWorkflows() {
  state.workflows = await api('/api/workflows').catch(() => []);
  state.workflowsLoaded = true;
  renderModelList();
  renderWorkflowPicker();
  renderChainEditor();
  refreshPanelSummaries(); // (a folded Fine-tune → Rendering said "No workflow yet" until something was clicked)
  if (isView('models')) renderWorkflowList();
  state.cards.forEach(c => { if (!c.interrupted && state.entry?.id) renderZone(c); });
  checkWorkflowUpdates();
}

// Prompt Maker renders from its own copy of each workflow. This notices when the ComfyUI original has been
// saved since, so you can pull the changes in (↻ Update) instead of rendering an old version.
let staleCheck = null;
function checkWorkflowUpdates() {
  const fromComfy = state.workflows.filter(w => w.source?.startsWith('comfyui:'));
  if (!fromComfy.length || !state.comfy?.ok) return Promise.resolve();
  staleCheck ??= api('/api/comfy/workflows').then(list => {
    const modified = new Map(list.map(f => [f.path, Number(f.modified) || 0]));
    const stale = new Set(fromComfy.filter(w => {
      const now = modified.get(w.source.slice('comfyui:'.length));
      return now && now > (w.sourceModified ?? Date.parse(w.createdAt)) + 1000;
    }).map(w => w.id));
    const changed = stale.size !== state.wfStale.size || [...stale].some(id => !state.wfStale.has(id));
    state.wfStale = stale;
    if (changed) {
      renderWorkflowPicker();
      state.cards.forEach(updateSettingsLine);
      if (isView('models')) renderWorkflowList();
    }
  }).catch(() => {}).finally(() => { staleCheck = null; });
  return staleCheck;
}
let lastStaleCheck = 0;
window.addEventListener('focus', () => {
  if (Date.now() - lastStaleCheck < 3000) return;
  lastStaleCheck = Date.now();
  checkWorkflowUpdates();
});

// Pulls in the new version (from ComfyUI, or from a file for uploaded workflows), keeping your setup.
async function updateWorkflow(id, { json = null, review = false, btn = null } = {}) {
  let data;
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Updating…'; } // it asks ComfyUI, which can take a moment
  try {
    data = await api(`/api/workflows/${id}/refresh`, { method: 'POST', body: json ? { json } : {} });
  } catch (err) {
    if ($('#wfDialog').open) wfToast(err.message); else toast(err.message, true);
    return;
  } finally {
    if (btn?.isConnected) { btn.disabled = false; btn.textContent = label; }
  }
  state.wfStale.delete(id);
  await loadWorkflows();
  const c = data.changes;
  const what = [c.changed && `${c.changed} node${c.changed > 1 ? 's' : ''} changed`, c.added && `${c.added} added`, c.removed && `${c.removed} removed`].filter(Boolean).join(', ');
  const needsCheck = data.lost.length > 0 || c.droppedTweaks > 0;
  if (needsCheck || review) {
    // Something you set up no longer fits (or you're in the dialog anyway): show the setup.
    openWorkflowDialog({ edit: data });
    const notes = [
      data.lost.length && `Couldn't keep where the ${data.lost.join(', ')} went (those inputs are gone), so new spots were picked. Check them below.`,
      c.droppedTweaks && `${c.droppedTweaks} sampler tweak${c.droppedTweaks > 1 ? 's were' : ' was'} dropped because ${c.droppedTweaks > 1 ? 'their inputs are' : 'its input is'} gone.`,
    ].filter(Boolean);
    const note = what ? `↻ Updated: ${what}. ${notes.join(' ') || 'Your setup was kept.'}` : `✓ Already up to date with ${data.source?.startsWith('comfyui:') ? 'ComfyUI' : 'that file'}.`;
    $('#wfWarnings').insertAdjacentHTML('afterbegin', `<p class="wf-warn wf-note${needsCheck ? '' : ' ok'}">${esc(note)}</p>`);
    toast(needsCheck ? `↻ “${data.name}” updated. Check its setup` : what ? `↻ “${data.name}” updated, your setup kept` : `✓ “${data.name}” is already up to date`);
  } else {
    toast(what ? `↻ “${data.name}” updated: ${what}. Your setup was kept` : `✓ “${data.name}” is already up to date`);
  }
}

async function editWorkflow(id, { focusSampler = false } = {}) {
  try {
    openWorkflowDialog({ edit: await api(`/api/workflows/${id}`), focusSampler });
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------- create: Fine-tune → Rendering, seed ----------
// Like ComfyUI's "control after generate": 🎲 random, 🔒 fixed, ＋1 or −1 after each render. Saved on the
// workflow; the server hands seeds out, so renders started together never share one.

const SEED_MODES = [['random', '🎲 Random', 'A new random seed every render'], ['fixed', '🔒 Fixed', 'The same seed every render'], ['increment', '＋1', 'This seed, then one higher each render'], ['decrement', '−1', 'This seed, then one lower each render']];

function renderSeedRow() {
  const box = $('#wfpSeed');
  const flow = activeFlow();
  const s = flow?.seed;
  box.hidden = !s?.inputs;
  if (box.hidden) { box.innerHTML = ''; return; }
  const focus = document.activeElement?.closest?.('#wfpSeed') ? (document.activeElement.dataset.value ? `[data-value="${document.activeElement.dataset.value}"]` : document.activeElement.dataset.act ? `[data-act="${document.activeElement.dataset.act}"]` : '.seed-val') : null;
  const v = s.value;
  const hint = s.mode === 'random' ? (s.last != null ? 'Each render gets a new seed. Like one? Keep it.' : 'Each render gets a new random seed.')
    : s.mode === 'fixed' ? `Every render uses ${v}. (×2 renders use ${v} and ${v + 1}.)`
      : s.mode === 'increment' ? `Next render: ${v}, then ${v + 1}, ${v + 2}…`
        : `Next render: ${v}, then ${Math.max(0, v - 1)}, ${Math.max(0, v - 2)}…`;
  box.innerHTML = `
    <div class="seed-head">
      <span class="dn-label">🎲 Seed</span>
      <div class="seg seed-mode" role="radiogroup" aria-label="Seed for each render">${SEED_MODES.map(([m, label, title]) => `<button type="button" role="radio" data-value="${m}" title="${title}">${label}</button>`).join('')}</div>
    </div>
    ${s.mode === 'random'
      ? (s.last != null ? `<div class="seed-ctl"><span class="seed-last">Last seed: <b>${s.last}</b></span><button type="button" class="btn small" data-act="keep" title="Use ${s.last} for every render from now on">🔒 Keep it</button></div>` : '')
      : `<div class="seed-ctl"><input type="number" class="seed-val" min="0" step="1" value="${v}" aria-label="Seed"><button type="button" class="icon-btn" data-act="last" title="Use the last render's seed${s.last != null ? ` (${s.last})` : ''}" aria-label="Use the last render's seed"${s.last == null ? ' disabled' : ''}>↶</button><button type="button" class="icon-btn" data-act="roll" title="Roll a new random seed" aria-label="Roll a new random seed">🎲</button></div>`}
    <small class="dn-hint">${esc(hint)}</small>`;
  setActive($('.seed-mode', box), s.mode);
  if (focus) $(focus, box)?.focus();
}

// Changes a workflow's seed mode and/or next seed (shown at once, saved right after).
async function setSeed(flow, change) {
  const s = flow.seed;
  if (change.mode && change.mode !== 'random' && change.value == null && s.mode === 'random' && s.last != null) change.value = s.last;
  flow.seed = { ...s, ...change };
  renderSeedRow();
  state.cards.forEach(updateSeedChip);
  try {
    const updated = await api(`/api/workflows/${flow.id}`, { method: 'PUT', body: { seedPatch: change } });
    const i = state.workflows.findIndex(f => f.id === flow.id);
    if (i >= 0) state.workflows[i] = { ...state.workflows[i], ...updated };
    renderSeedRow();
    state.cards.forEach(updateSeedChip);
  } catch (err) {
    toast(`Couldn't save the seed: ${err.message}`, true);
  }
}

// After renders, the workflows' last / next seeds have moved on.
async function refreshSeeds() {
  const list = await api('/api/workflows').catch(() => null);
  if (!list) return;
  const box = document.activeElement?.classList?.contains('seed-val') ? document.activeElement : null;
  const typing = box && Number(box.value) !== activeFlow()?.seed?.value; // don't overwrite a number being typed
  const before = JSON.stringify(activeFlow()?.seed);
  for (const w of list) {
    const i = state.workflows.findIndex(f => f.id === w.id);
    if (i >= 0) state.workflows[i] = { ...state.workflows[i], seed: w.seed };
  }
  if (!typing && JSON.stringify(activeFlow()?.seed) !== before) renderSeedRow(); // only when it changed: no needless layout shifts
  state.cards.forEach(updateSeedChip);
}

$('#wfpSeed').addEventListener('click', e => {
  const b = e.target.closest('button');
  const flow = activeFlow();
  if (!b || !flow) return;
  if (b.dataset.value) setSeed(flow, { mode: b.dataset.value });
  else if (b.dataset.act === 'keep') setSeed(flow, { mode: 'fixed', value: flow.seed.last });
  else if (b.dataset.act === 'last' && flow.seed.last != null) setSeed(flow, { value: flow.seed.last });
  else if (b.dataset.act === 'roll') setSeed(flow, { value: Math.floor(Math.random() * 2 ** 32) });
});
$('#wfpSeed').addEventListener('change', e => {
  const flow = activeFlow();
  if (!flow || !e.target.classList.contains('seed-val')) return;
  const v = Math.max(0, Math.floor(Number(e.target.value)));
  if (Number.isSafeInteger(v)) setSeed(flow, { value: v });
});
$('#wfpSeed').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.classList.contains('seed-val')) { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); } // inside the Create form: not Generate
});

// ---------- create: Fine-tune → Rendering, denoise (image-to-image) ----------
// How much the render may change the input image: 0 keeps it, 1 ignores it. Shown when the picked workflow
// takes an image and has a denoise setting; saved on the workflow like its other sampler settings.

function renderDenoise() {
  const box = $('#wfpDenoise');
  const flow = activeFlow();
  // Image models only: a video model follows your picture as its first frame (or its character) rather than repainting
  // it, so there denoise only ever means "render less" (0: nothing, a grey clip). A person to keep isn't repainted either.
  const params = flow?.maps.image && currentModel()?.kind === 'image' && !currentModel()?.characterSheet ? flow.denoise || [] : [];
  box.hidden = !params.length;
  $('#pictureOptions').hidden = !params.length;
  $('#pictureOptionsSum').textContent = params.length ? `change ${params.map(p => Number(p.value).toFixed(2)).join(' · ')}` : '';
  if (!params.length) { box.innerHTML = ''; return; }
  const focus = document.activeElement?.closest?.('#wfpDenoise [data-key]')?.dataset.key;
  box.innerHTML = params.map(p => `
    <div class="dn-row" data-key="${esc(p.key)}">
      <span class="dn-label" title="Called “denoise” in ComfyUI">🎚️ How much to change your picture${params.length > 1 ? ` <small>${esc(p.title)}</small>` : ''}</span>
      <input type="range" class="dn-range" min="0.05" max="1" step="0.01" value="${Number(p.value)}" aria-label="Denoise${params.length > 1 ? `, ${esc(p.title)}` : ''}: how much the render may change your image">
      <output class="dn-val">${Number(p.value).toFixed(2)}</output>
      ${Number(p.value) !== Number(p.original) ? `<button type="button" class="icon-btn dn-reset" title="Back to the workflow's ${Number(p.original).toFixed(2)}" aria-label="Reset denoise">↺</button>` : '<span></span>'}
      <small class="dn-hint">${Number(p.value) < 0.35 ? 'stays close to your image' : Number(p.value) < 0.7 ? 'keeps the layout, changes the details' : 'changes a lot'}</small>
    </div>`).join('');
  if (focus) $(`[data-key="${CSS.escape(focus)}"] .dn-range`, box)?.focus();
}

const denoiseTimers = new Map();
function saveDenoise(flow, key, value) {
  const p = flow.denoise.find(x => x.key === key);
  p.value = value;
  clearTimeout(denoiseTimers.get(key)); // (per slider: moving a second one doesn't drop the first one's save)
  denoiseTimers.set(key, setTimeout(async () => {
    try {
      const updated = await api(`/api/workflows/${flow.id}`, { method: 'PUT', body: { overridePatch: { [key]: value === p.original ? null : value } } });
      const i = state.workflows.findIndex(f => f.id === flow.id);
      if (i >= 0) state.workflows[i] = { ...state.workflows[i], ...updated };
      $('#wfpSettings').innerHTML = settingsHtml(activeFlow());
      state.cards.forEach(updateSettingsLine);
      takeParamCache.delete(flow.id);
      state.cards.forEach(c => { if (c.rb?.panelOpen && c.rb.workflowId === flow.id) renderTakePanel(c); }); // their ⚙ shows Fine-tune → Rendering's values
    } catch (err) {
      toast(`Couldn't save it: ${err.message}`, true);
    }
  }, 300));
}

$('#wfpDenoise').addEventListener('input', e => {
  if (!e.target.classList.contains('dn-range')) return;
  const row = e.target.closest('[data-key]');
  const flow = activeFlow();
  const v = Math.round(Number(e.target.value) * 100) / 100;
  $('.dn-val', row).textContent = v.toFixed(2);
  if (flow) saveDenoise(flow, row.dataset.key, v);
});
$('#wfpDenoise').addEventListener('change', e => { if (e.target.classList.contains('dn-range')) renderDenoise(); });
$('#wfpDenoise').addEventListener('click', e => {
  const b = e.target.closest('.dn-reset');
  const flow = activeFlow();
  if (!b || !flow) return;
  const key = b.closest('[data-key]').dataset.key;
  saveDenoise(flow, key, flow.denoise.find(x => x.key === key).original);
  renderDenoise();
});

// ---------- create: your inputs, background (character animation) ----------
// A SCAIL 2 workflow can keep the picture's background (it animates the picture) or the motion video's (the character
// replaces the video's performer). Saved on the workflow like its sampler settings.

function renderBackground() {
  const box = $('#wfpBackground');
  const bg = activeFlow()?.background;
  box.hidden = !bg;
  if (!bg) return;
  $$('[role="radio"]', box).forEach(b => {
    const on = b.dataset.value === bg.value;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', String(on));
  });
}

$('#wfpBackground').addEventListener('click', async e => {
  const b = e.target.closest('[role="radio"]');
  const flow = activeFlow();
  if (!b || !flow?.background || b.dataset.value === flow.background.value) return;
  const value = b.dataset.value;
  const on = value === 'video';
  const patch = Object.fromEntries(flow.background.keys.map(k => [k, value === flow.background.original ? null : on]));
  const before = flow.background;
  flow.background = { ...before, value };
  renderBackground();
  soonRefreshSummaries();
  try {
    const updated = await api(`/api/workflows/${flow.id}`, { method: 'PUT', body: { overridePatch: patch } });
    const i = state.workflows.findIndex(f => f.id === flow.id);
    if (i >= 0) state.workflows[i] = { ...state.workflows[i], ...updated };
    renderBackground();
  } catch (err) {
    flow.background = before;
    renderBackground();
    toast(`Couldn't save the background: ${err.message}`, true);
  }
});

// ---------- ⬇ Get more LoRAs: the ones made for the model, from Civitai, and newer versions of yours ----------
// Find more: Civitai's LoRAs for the picked model (it says which model each is made for), each with a preview and
// ⬇ Get, which puts it in the model's folder in ComfyUI's loras folder, where ＋ Add LoRA lists it. Yours: the
// LoRAs in that folder, what each is, and 🆕 when its maker has put out a newer version: Replace mine (the new one
// takes the old file's place and name, so every workflow gets it) or Keep both. The downloads are the model files'.
const ld = { modelId: null, tab: 'find', q: '', sort: 'downloads', data: null, items: [], next: '', loading: false, error: '', seq: 0, mine: null, checking: false, folder: '', detail: null, keyForm: false, key: '', keyChecking: false, keyError: '' };
const ldModel = () => modelById(ld.modelId);
// A LoRA by the version on offer: the one open on its own screen, or one in the list.
const ldItem = versionId => { const d = ld.detail?.data; const v = d?.versions.find(x => x.id === versionId); return v ? { ...d, version: v, have: v.have, older: v.older } : ld.items.find(i => i.version.id === versionId); };
const ldJob = versionId => state.downloads.find(d => d.lora?.versionId === versionId);
const ldCount = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const ldDate = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); };
// Where this model's LoRAs go: its folder in ComfyUI's loras folder, or the one Prompt Maker makes for it.
const ldFolder = () => { const m = ldModel(); return (m && loraFolderFor(m).folder) || ld.data?.folder || ''; };

async function openLoras({ tab = 'find' } = {}) {
  const m = currentModel();
  if (!m) return;
  const dlg = $('#loraDlg');
  if (ld.modelId !== m.id) Object.assign(ld, { modelId: m.id, q: '', data: null, items: [], next: '', error: '', mine: null });
  ld.tab = tab;
  ld.detail = null;
  $('#loraDlgTitle').textContent = `🧬 LoRAs for ${m.name}`;
  if (!dlg.open) dlg.showModal();
  renderLoraDlg();
  pollDownloads();
  ensureLoraList().then(() => { if (dlg.open) loadLoraMine(); });
  if (!ld.data) await loadLoraFind();
}

async function loadLoraFind({ more = false } = {}) {
  const seq = ++ld.seq;
  ld.loading = true;
  ld.error = '';
  if (!more) { ld.items = []; ld.next = ''; }
  renderLoraDlg();
  try {
    const p = new URLSearchParams({ model: ld.modelId, q: ld.q, sort: ld.sort });
    if (more && ld.next) p.set('cursor', ld.next);
    const d = await api(`/api/loras/search?${p}`);
    if (seq !== ld.seq) return;
    ld.data = d;
    ld.items = more ? [...ld.items, ...d.items.filter(i => !ld.items.some(o => o.id === i.id))] : d.items;
    ld.next = d.next;
  } catch (err) {
    if (seq !== ld.seq) return;
    ld.error = friendly(err);
  }
  ld.loading = false;
  renderLoraDlg();
}

// identify: also read the LoRAs you added yourself, once each, to recognise them (↻ Check for updates).
async function loadLoraMine({ identify = false, fresh = false } = {}) {
  if (ld.checking) return;
  ld.checking = identify || fresh;
  if (ld.checking) renderLoraDlg();
  const folder = ldFolder();
  try {
    const d = await api('/api/loras/updates', { method: 'POST', body: { folder, identify, fresh } });
    ld.mine = { ...d, folder };
    loraUpdates.set(folder, { at: Date.now(), n: d.files.filter(f => f.update).length });
  } catch (err) {
    ld.mine = { files: [], unread: 0, error: friendly(err), folder };
  }
  ld.checking = false;
  renderLoraDlg();
  renderLoraPanel();
}

// The 🆕 chip in Fine-tune → Rendering: how many of the model's LoRAs have a newer version out, asked at most every
// six hours per folder (and whenever ⬇ Get more is open).
const loraUpdates = new Map(); // folder → { at, n }
function loraUpdateCount() {
  const m = currentModel();
  return m && state.loraList ? loraUpdates.get(loraFolderFor(m).folder)?.n || 0 : 0;
}
function peekLoraUpdates() {
  const m = currentModel();
  if (!m) return;
  const { folder } = loraFolderFor(m);
  if (Date.now() - (loraUpdates.get(folder)?.at || 0) < 6 * 3600_000) return;
  loraUpdates.set(folder, { at: Date.now(), n: loraUpdates.get(folder)?.n || 0 });
  api('/api/loras/updates', { method: 'POST', body: { folder } }).then(d => {
    const n = d.files.filter(f => f.update).length;
    loraUpdates.set(folder, { at: Date.now(), n });
    if (n) renderLoraPanel();
  }, () => {});
}

const ldProgress = d => `<span class="mm-prog"><span class="mm-bar" style="width:${d.total ? Math.round((d.received / d.total) * 100) : 0}%"></span></span><span class="mm-pct">${d.total ? `${Math.round((d.received / d.total) * 100)}% of ${sizeLabel(d.total)}` : 'Starting…'}</span><button type="button" class="icon-btn" data-act="ld-cancel" data-id="${esc(d.id)}" aria-label="Stop downloading ${esc(d.file)}">✕</button>`;
// What a LoRA on Civitai offers right now: ⬇ Get, how far it is, or ✓ Here with ＋ Use it.
function ldFindAct(it) {
  const v = it.version;
  const d = ldJob(v.id);
  const file = d?.state === 'done' ? d.name : it.have;
  if (d?.state === 'running') return ldProgress(d);
  if (file) {
    const flow = ld.modelId === state.modelId ? activeFlow() : null;
    const use = !flow ? '' : loraInFlow(flow, file) ? '<span class="muted small">In this workflow</span>' : `<button type="button" class="btn small primary" data-act="ld-use" data-file="${esc(file)}" title="Adds it to the workflow at strength 1">＋ Use it</button>`;
    return `<span class="mm-ok">✓ Here</span>${use}`;
  }
  if (!v.file) return '<span class="mm-none">Not a file Prompt Maker takes: see its page.</span>';
  if (v.early) return '<span class="mm-none">Early access: on its page for now.</span>';
  const off = ld.data?.comfy ? '' : 'disabled title="Start ComfyUI first"';
  if (v.paid) return ldPaidAct(it.page, v, d, off);
  if (d?.state === 'error' && d.needs === 'civitai' && !ldCivitaiOn()) return `<span class="mm-none">🔒 Its maker lets only signed-in accounts download it.</span><button type="button" class="btn small primary" data-act="ld-key-on">Connect Civitai</button>`;
  return `${d?.state === 'error' && d.error !== 'Cancelled' ? `<span class="mm-err">${linkify(d.error)}</span>` : ''}${it.older ? '<span class="muted small">You have an older version</span>' : ''}<button type="button" class="btn small primary" data-act="ld-get" data-version="${v.id}" ${off}>${d?.state === 'error' && d.error !== 'Cancelled' ? '↻ Try again' : `⬇ Get${v.size ? ` · ${sizeLabel(v.size)}` : ''}`}</button>`;
}
// A LoRA its maker sells for Buzz (Civitai's points): Civitai lets apps neither see the price nor buy, so it's
// unlocked on its page there (in the browser); ⬇ Get works here once the connected account has it.
function ldPaidAct(page, v, d, off = '') {
  const failed = d?.state === 'error' && d.error !== 'Cancelled';
  const unlock = `<a class="btn small" href="${esc(page)}" target="_blank" rel="noopener noreferrer" title="Opens its page on Civitai in your browser, where it shows the price in Buzz and your Buzz, and unlocks it">💎 Unlock on Civitai ↗</a>`;
  if (!ldCivitaiOn()) return `<span class="mm-none">💎 Its maker asks for Buzz (Civitai's points) to download it. The price is on its page; it needs your Civitai account.</span>${unlock}<button type="button" class="btn small primary" data-act="ld-key-on">Connect Civitai</button>`;
  return `<span class="mm-none">${failed ? linkify(d.error) : "💎 Its maker asks for Buzz (Civitai's points). Unlock it on its page on Civitai (the price and your Buzz are shown there), then ⬇ Get it here."}</span>${unlock}<button type="button" class="btn small primary" data-act="ld-get" data-version="${v.id}" ${off}>${failed ? '↻ Try again' : `⬇ Get${v.size ? ` · ${sizeLabel(v.size)}` : ''}`}</button>`;
}
// One of your LoRAs: up to date, or 🆕 with Replace mine / Keep both.
function ldMineAct(f) {
  const u = f.update;
  const d = u && ldJob(u.versionId);
  if (d?.state === 'running') return ldProgress(d);
  if (u && d?.state === 'error' && d.needs === 'civitai' && !ldCivitaiOn()) return `<span class="ld-new">🆕 ${esc(u.name || 'A newer version')} is out</span><span class="mm-none">🔒 Its maker lets only signed-in accounts download it.</span><button type="button" class="btn small primary" data-act="ld-key-on">Connect Civitai</button>`;
  if (u) return `${d?.state === 'error' && d.error !== 'Cancelled' ? `<span class="mm-err">${linkify(d.error)}</span>` : ''}<span class="ld-new">🆕 ${esc(u.name || 'A newer version')} is out${ldDate(u.published) ? ` (${esc(ldDate(u.published))})` : ''}${u.size ? ` · ${sizeLabel(u.size)}` : ''}</span>
    ${u.paid ? `<span class="mm-none">💎 Its maker asks for Buzz for it: unlock it on Civitai first.</span><a class="btn small" href="${esc(u.page)}" target="_blank" rel="noopener noreferrer">💎 Unlock on Civitai ↗</a>` : ''}
    <button type="button" class="btn small primary" data-act="ld-replace" data-file="${esc(f.file)}" data-version="${u.versionId}" title="The new version takes the old file's place and keeps its name, so every workflow that uses it gets the new one. The old version is gone.">Replace mine</button>
    <button type="button" class="btn small" data-act="ld-both" data-file="${esc(f.file)}" data-version="${u.versionId}" title="Downloads the new version next to the one you have. Pick either in ＋ Add LoRA.">Keep both</button>
    <button type="button" class="icon-btn" data-act="ld-skip" data-file="${esc(f.file)}" data-version="${u.versionId}" aria-label="Keep ${esc(loraShort(f.file))} as it is: don't offer this version again" title="Keep mine, don't offer this version again">✕</button>`;
  if (f.skipped) return `<span class="muted small">Keeping yours</span><button type="button" class="btn small" data-act="ld-skip" data-file="${esc(f.file)}" data-version="" title="Offer the newer version again">Show the newer one</button>`;
  if (f.known) return f.gone ? '<span class="muted small">No longer on Civitai</span>' : '<span class="mm-ok">✓ Newest</span>';
  return `<span class="muted small">${f.unread ? 'Not looked up yet' : 'Not on Civitai'}</span>`;
}

function renderLoraActs() {
  if (!$('#loraDlg').open) return;
  renderLoraCivitai(); // (a download that was just refused for want of an account brings its box)
  for (const el of $$('#ldList [data-ld-act]')) {
    const html = el.dataset.ldAct === 'find' ? (it => (it ? ldFindAct(it) : ''))(ldItem(Number(el.dataset.version)))
      : (f => (f ? ldMineAct(f) : ''))(ld.mine?.files.find(x => x.file === el.dataset.file));
    if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
  }
}

function renderLoraDlg() {
  const dlg = $('#loraDlg');
  if (!dlg.open) return;
  const m = ldModel();
  const d = ld.data;
  for (const b of $$('.ld-tabs button', dlg)) {
    const on = b.dataset.ldTab === ld.tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    if (b.dataset.ldTab === 'mine') b.textContent = ld.mine?.files.length ? `Yours (${ld.mine.files.length})` : 'Yours';
  }
  renderLoraCivitai();
  const bar = $('#ldBar');
  const stateEl = $('#ldState');
  const list = $('#ldList');
  if (ld.detail) return renderLoraDetail(bar, stateEl, list);
  const folder = ldFolder();
  const keep = document.activeElement?.closest?.('#ldBar') ? [...document.activeElement.classList].find(c => c.startsWith('ld-')) : null;
  const moreOpen = Boolean($('.ld-more', bar)?.open);
  if (ld.tab === 'find') {
    const bases = d?.bases || [];
    bar.innerHTML = `
      <input type="search" class="ld-q" placeholder="Search LoRAs for ${esc(m?.name || 'this model')}…" aria-label="Search LoRAs on Civitai" value="${esc(ld.q)}">
      <select class="ld-sort" aria-label="Order">
        ${[['downloads', 'Most downloaded'], ['rated', 'Best rated'], ['newest', 'Newest']].map(([v, t]) => `<option value="${v}"${ld.sort === v ? ' selected' : ''}>${t}</option>`).join('')}
      </select>
      <details class="ld-more"${moreOpen ? ' open' : ''}><summary title="Which model on Civitai, and adult LoRAs" aria-label="More choices">⚙</summary>
        <div class="ld-more-body">
          <label>Made for <select class="ld-base" aria-label="The model on Civitai these LoRAs are made for">
            <option value="">${d?.auto === false ? 'Let Prompt Maker choose' : bases.length ? `${esc(bases.join(', '))} (chosen for you)` : 'Pick the model…'}</option>
            ${(d?.known || []).map(b => `<option value="${esc(b)}"${d?.auto === false && bases[0] === b ? ' selected' : ''}>${esc(b)}</option>`).join('')}
          </select></label>
          <label class="check"><input type="checkbox" class="ld-adult"${d?.adult === false ? '' : ' checked'}> Show adult LoRAs</label>
          <span class="hint">They go in ComfyUI's <code>models/loras${folder ? `/${esc(folder)}` : ''}</code>.</span>
        </div>
      </details>`;
    const why = ld.error ? `🔌 ${esc(ld.error)}`
      : d && !bases.length ? `Prompt Maker couldn't tell what Civitai calls ${esc(m?.name || 'this model')}. Click ⚙ and pick it under <b>Made for</b>.`
        : d && !d.comfy ? "ComfyUI isn't answering, so nothing can be downloaded yet. Start it (Settings → Services), then open this again."
          : ld.loading && !ld.items.length ? 'Asking Civitai…'
            : d && !ld.items.length ? (ld.q ? `Nothing on Civitai for “${esc(ld.q)}” made for ${esc(bases.join(', '))}.` : `Nothing on Civitai made for ${esc(bases.join(', '))} yet.`) : '';
    stateEl.hidden = !why;
    stateEl.innerHTML = why;
    list.className = 'mf-list ld-list ld-grid';
    list.innerHTML = ld.items.map(it => `
      <article class="ld-card">
        <button type="button" class="ld-thumb" data-act="ld-open" data-id="${it.id}" data-version="${it.version.id}" title="${esc(it.name)}: more pictures, and what its maker says about it" aria-label="More about ${esc(it.name)}">${it.image ? `<img loading="lazy" alt="" src="${esc(it.image)}">` : ''}<span class="ld-thumb-none" aria-hidden="true">🧬</span></button>
        <div class="ld-info">
          <button type="button" class="ld-name ld-link" data-act="ld-open" data-id="${it.id}" data-version="${it.version.id}" title="${esc(it.name)}">${esc(it.name)}</button>
          <small>${it.creator ? `by ${esc(it.creator)} · ` : ''}⬇ ${ldCount(it.downloads)}${it.likes ? ` · 👍 ${ldCount(it.likes)}` : ''}</small>
          <small>${esc(it.version.name)}${it.version.base ? ` · for ${esc(it.version.base)}` : ''}</small>
          ${it.version.words.length ? `<small class="ld-words" title="Put ${it.version.words.length > 1 ? 'one of these' : 'this'} in your idea to switch the LoRA on: ${esc(it.version.words.join(', '))}">Its words: ${esc(it.version.words.join(', '))}</small>` : ''}
        </div>
        <div class="mm-act ld-act" data-ld-act="find" data-version="${it.version.id}"></div>
      </article>`).join('') + (ld.next ? `<button type="button" class="btn ld-next" data-act="ld-more" ${ld.loading ? 'disabled' : ''}>${ld.loading ? 'Asking Civitai…' : 'Show more'}</button>` : '');
    $('#ldFoot').textContent = ld.items.length ? 'Previews and files come from Civitai. Nothing is downloaded until you click.' : '';
  } else {
    const mine = ld.mine;
    const n = mine?.files.length || 0;
    const updates = mine?.files.filter(f => f.update).length || 0;
    bar.innerHTML = `<span class="ld-mine-sum">${!mine ? 'Looking at your LoRAs…' : `${n} LoRA${n === 1 ? '' : 's'} in <code>models/loras${mine.folder ? `/${esc(mine.folder)}` : ''}</code>${mine.files.some(f => f.bytes) ? ` · ${sizeLabel(mfBytes(mine.files))}` : ''}${updates ? ` · <b>🆕 ${updates} with a newer version</b>` : ''}`}</span>
      <button type="button" class="btn small ld-check" data-act="ld-check" ${ld.checking || !mine ? 'disabled' : ''}>${ld.checking ? 'Checking…' : '↻ Check for updates'}</button>`;
    const why = mine?.error ? `🔌 ${esc(mine.error)}`
      : mine && mine.comfy === false ? "ComfyUI isn't answering, so it can't be told which LoRAs you have. Start it, then open this again."
        : ld.checking ? 'Asking Civitai about each one. A LoRA you added yourself is read once to recognise it, which can take a minute the first time.'
          : mine?.offline ? "Civitai couldn't be reached for some of them. Try ↻ Check for updates again in a moment."
            : mine?.unread ? `${mine.unread} of them ${mine.unread === 1 ? "hasn't" : "haven't"} been looked up yet (you added ${mine.unread === 1 ? 'it' : 'them'} yourself). ↻ Check for updates reads each one once to recognise it; only a fingerprint of the file is sent to Civitai.`
              : mine && !n ? `No LoRAs for ${esc(m?.name || 'this model')} yet. Find more has the ones made for it.` : '';
    stateEl.hidden = !why;
    stateEl.innerHTML = why;
    list.className = 'mf-list ld-list';
    list.innerHTML = n ? `<section class="mf-model"><ul>${mine.files.map(f => `
      <li class="ld-mine"><span class="ld-mine-name"><b title="${esc(f.file)}">${esc(loraShort(f.file))}</b>${f.known ? `<small><button type="button" class="ld-link" data-act="ld-open" data-id="${f.modelId}" data-version="${f.versionId}" title="More about it: pictures, and what its maker says">${esc(f.name || 'On Civitai')}</button>${f.version ? ` · ${esc(f.version)}` : ''}</small>` : ''}</span>
        <span class="mm-act" data-ld-act="mine" data-file="${esc(f.file)}"></span>${f.path ? `<span class="mf-size" title="What it takes on your disk">${sizeLabel(f.bytes)}</span><button type="button" class="icon-btn mf-del" data-act="ld-del" data-file="${esc(f.file)}" aria-label="Delete ${esc(loraShort(f.file))} from your disk" title="Delete this LoRA from your disk">🗑</button>` : ''}</li>`).join('')}</ul></section>` : '';
    $('#ldFoot').textContent = '';
  }
  renderLoraActs();
  if (keep) { const el = $(`.${keep}`, bar); el?.focus(); if (el?.classList.contains('ld-q')) el.setSelectionRange(el.value.length, el.value.length); }
}

// One LoRA's own screen, inside the dialog: what its page on Civitai shows (pictures, its maker's words, versions).
async function openLoraDetail(id, versionId) {
  ld.detail = { id, versionId, data: null, error: '' };
  renderLoraDlg();
  $('#ldList').scrollTop = 0;
  const dt = ld.detail;
  try {
    dt.data = await api(`/api/loras/model?id=${id}&model=${encodeURIComponent(ld.modelId || '')}`);
    if (!dt.data.versions.some(v => v.id === dt.versionId)) dt.versionId = dt.data.versions[0]?.id;
  } catch (err) {
    dt.error = friendly(err);
  }
  if (ld.detail === dt) renderLoraDlg();
}
function renderLoraDetail(bar, stateEl, list) {
  const dt = ld.detail;
  const d = dt.data;
  const v = d?.versions.find(x => x.id === dt.versionId);
  bar.innerHTML = `<button type="button" class="btn small" data-act="ld-back">← Back to the list</button>${d?.versions.length > 1 ? `<label class="ld-ver">Version <select class="ld-version" aria-label="Version">${d.versions.map(x => `<option value="${x.id}"${x.id === dt.versionId ? ' selected' : ''}>${esc(x.name)}${ldDate(x.published) ? ` · ${esc(ldDate(x.published))}` : ''}${x.have ? ' · yours' : ''}</option>`).join('')}</select></label>` : ''}`;
  stateEl.hidden = Boolean(d) && !dt.error;
  stateEl.innerHTML = dt.error ? `🔌 ${esc(dt.error)}` : 'Asking Civitai…';
  list.className = 'mf-list ld-list ld-detail';
  $('#ldFoot').textContent = '';
  if (!d || !v) { list.innerHTML = ''; return; }
  const text = (title, body) => (body ? `<section class="ld-d-text"><h4>${title}</h4><p>${linkify(body)}</p></section>` : '');
  list.innerHTML = `
    <header class="ld-d-head">
      <div class="ld-d-title"><h3>${esc(d.name)}</h3>
        <small>${d.creator ? `by ${esc(d.creator)} · ` : ''}⬇ ${ldCount(d.downloads)}${d.likes ? ` · 👍 ${ldCount(d.likes)}` : ''} · ${esc(v.name)}${v.base ? ` · for ${esc(v.base)}` : ''}${ldDate(v.published) ? ` · ${esc(ldDate(v.published))}` : ''}</small></div>
      <div class="mm-act ld-act" data-ld-act="find" data-version="${v.id}"></div>
    </header>
    ${v.words.length ? `<p class="ld-d-words">Put ${v.words.length > 1 ? 'one of these' : 'this'} in your idea to switch it on: ${v.words.map(w => `<code>${esc(w)}</code>`).join(' ')}</p>` : ''}
    ${v.images.length ? `<div class="ld-d-pics">${v.images.map(src => `<img loading="lazy" alt="" src="${esc(src)}">`).join('')}</div>` : ''}
    ${text('About this version', v.notes)}
    ${text('From its maker', d.description)}
    <p class="hint">This is what its page on Civitai says. Comments and the rest are <a href="${esc(d.page)}" target="_blank" rel="noopener noreferrer">on Civitai</a> (opens in your browser).</p>`;
  renderLoraActs();
}

const ldCivitaiOn = () => Boolean((ld.data?.civitai || ld.mine?.civitai)?.connected);
// Some makers hand their LoRA only to a signed-in Civitai account: one API key, pasted once here.
function renderLoraCivitai() {
  const box = $('#ldCivitai');
  const c = ld.data?.civitai || ld.mine?.civitai || {};
  const asked = state.downloads.some(d => d.needs === 'civitai' && d.state === 'error');
  const set = html => { if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; } }; // (redrawn while a download runs: only when it changed)
  box.hidden = false; // (not connected: a short note up front, as many makers ask for an account)
  if (box.hidden) return;
  box.classList.toggle('on', Boolean(c.connected));
  if (c.connected) {
    set(`<p>Civitai: connected${c.user ? ` as <b>${esc(c.user)}</b>` : ''}. <button type="button" class="btn small" data-act="ld-key-off">Disconnect</button></p>`);
    return;
  }
  if (!ld.keyForm) {
    box.classList.toggle('quiet', !asked);
    set(asked ? '<p>🔒 Some makers let only signed-in Civitai accounts download their LoRA. Connect your free account once, and Prompt Maker gets those for you: <button type="button" class="btn small primary" data-act="ld-key-on">Connect Civitai</button></p>'
      : '<p>Many makers let only signed-in Civitai accounts download their LoRA. <button type="button" class="btn small" data-act="ld-key-on">Connect Civitai</button> once (free) and ⬇ Get works for all of them.</p>');
    return;
  }
  if ($('#ldKey', box)) { // (kept through the redraws a running download makes: only what changed)
    $('[data-act="ld-key-save"]', box).disabled = ld.keyChecking;
    $('[data-act="ld-key-save"]', box).textContent = ld.keyChecking ? 'Checking…' : 'Connect account';
    $('.ld-key-err', box).innerHTML = ld.keyError ? linkify(ld.keyError) : '';
    return;
  }
  box.dataset.html = '';
  box.innerHTML = `<p><b>Connect Civitai</b></p>
    <ol>
      <li><a href="https://civitai.com/login" target="_blank" rel="noopener noreferrer"><b>Sign in to Civitai</b></a> (making an account is free).</li>
      <li>Open <a href="https://civitai.com/user/account" target="_blank" rel="noopener noreferrer"><b>your account settings</b></a>, scroll down to <b>API Keys</b>, click <b>Add API key</b>, name it, and copy the key it shows. Paste it below.</li>
    </ol>
    <label class="mf-hf-label" for="ldKey">Civitai API key</label>
    <div class="row"><input id="ldKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the key" aria-describedby="ldKeyPrivacy"><button type="button" class="btn small primary" data-act="ld-key-save">Connect account</button><button type="button" class="btn small" data-act="ld-key-cancel">Not now</button></div>
    <p id="ldKeyPrivacy" class="hint">Saved only in Prompt Maker's data folder, readable only by you. It is sent only to civitai.com.</p>
    <span class="mm-err ld-key-err"></span>`;
  const input = $('#ldKey');
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('[data-act="ld-key-save"]', box).click(); } }); // (Enter would close the dialog)
  input.focus();
}

async function getLora(body, label) {
  const m = ldModel();
  ld.folder = body.replace ? '' : body.folder;
  try {
    const d = await api('/api/loras/get', { method: 'POST', body });
    state.downloads = [...state.downloads.filter(x => x.id !== d.id), d];
  } catch (err) {
    toast(`Couldn't get ${label}: ${friendly(err)}`, true);
  }
  renderLoraActs();
  pollDownloads();
  return m;
}

// A LoRA just arrived: ComfyUI's list is asked again, so ＋ Add LoRA has it, and the model keeps the folder it went in.
async function loraArrived(jobs) {
  for (const j of jobs) loraFilesNow.delete(j.name);
  await loadLoraList();
  const m = ldModel();
  if (m && ld.folder && jobs.some(j => !j.lora.replace) && loraFolderFor(m).folder !== ld.folder && (state.loraList || []).some(n => loraFolderOf(n) === ld.folder)) {
    state.settings.loraFolders = { ...state.settings.loraFolders, [m.id]: ld.folder };
    api('/api/settings', { method: 'PUT', body: { loraFolders: { [m.id]: ld.folder } } }).catch(() => {});
  }
  loraUpdates.clear();
  renderLoraPanel();
  if ($('#loraDlg').open) loadLoraMine({ fresh: true });
}

// A preview Civitai won't hand out goes away (the 🧬 behind it shows). (No inline onerror: the page's CSP forbids it.)
$('#loraDlg').addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);
let ldSearchTimer;
$('#loraDlg').addEventListener('input', e => {
  if (!e.target.classList.contains('ld-q')) return;
  ld.q = e.target.value;
  clearTimeout(ldSearchTimer);
  ldSearchTimer = setTimeout(() => loadLoraFind(), 450);
});
$('#loraDlg').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('ld-q')) { e.preventDefault(); clearTimeout(ldSearchTimer); loadLoraFind(); } }); // (Enter would close the dialog)
$('#loraDlg').addEventListener('change', async e => {
  const m = ldModel();
  if (e.target.classList.contains('ld-sort')) { ld.sort = e.target.value; loadLoraFind(); }
  else if (e.target.classList.contains('ld-version') && ld.detail) { ld.detail.versionId = Number(e.target.value); renderLoraDlg(); }
  else if (e.target.classList.contains('ld-adult')) {
    state.settings.loraAdult = e.target.checked;
    await api('/api/settings', { method: 'PUT', body: { loraAdult: e.target.checked } }).catch(err => toast(friendly(err), true));
    loadLoraFind();
  } else if (e.target.classList.contains('ld-base') && m) {
    const bases = e.target.value ? [e.target.value] : [];
    state.settings.loraBases = { ...state.settings.loraBases, [m.id]: bases };
    await api('/api/settings', { method: 'PUT', body: { loraBases: { [m.id]: bases } } }).catch(err => toast(friendly(err), true));
    loadLoraFind();
  }
});
$('#loraDlg').addEventListener('click', async e => {
  const tab = e.target.closest('[data-ld-tab]');
  if (tab) { ld.tab = tab.dataset.ldTab; ld.detail = null; renderLoraDlg(); if (ld.tab === 'mine' && !ld.mine) loadLoraMine(); return; }
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  const version = Number(b.dataset.version);
  if (act === 'ld-more') loadLoraFind({ more: true });
  else if (act === 'ld-open') openLoraDetail(Number(b.dataset.id), version);
  else if (act === 'ld-back') { ld.detail = null; renderLoraDlg(); }
  else if (act === 'ld-get') { b.disabled = true; const it = ldItem(version); getLora({ versionId: version, folder: ldFolder() }, it?.name || 'that LoRA'); }
  else if (act === 'ld-replace') { b.disabled = true; getLora({ versionId: version, replace: b.dataset.file }, loraShort(b.dataset.file)); }
  else if (act === 'ld-both') { b.disabled = true; getLora({ versionId: version, folder: loraFolderOf(b.dataset.file), beside: b.dataset.file }, loraShort(b.dataset.file)); }
  else if (act === 'ld-del') {
    // 🗑 on one of your LoRAs: the same question as for a model file, with the workflows that use it.
    const f = ld.mine?.files.find(x => x.file === b.dataset.file);
    if (!f?.path) return;
    const uses = state.workflows.map(w => ({ name: w.name, key: loraInFlow(w, f.file) })).filter(u => u.key);
    const own = uses.filter(u => !u.key.startsWith('+')).map(u => u.name);
    const added = uses.filter(u => u.key.startsWith('+')).map(u => u.name);
    openModelDelete({ item: { path: f.path, file: loraShort(f.file), role: 'LoRA (a tune-up)', bytes: f.bytes, download: true, users: own, notes: [
      ...(added.length ? [`It comes off ${mdNames(added.map(n => `“${n}”`))}, where you added it`] : []),
      ...(own.length ? [`!${mdNames(own.map(n => `“${n}”`))} ${own.length > 1 ? 'load' : 'loads'} it by ${own.length > 1 ? 'themselves' : 'itself'}`] : []),
      f.known && !f.gone ? 'It is on Civitai: ⬇ Get more has it, should you want it again' : "!To have it again, you'd have to find it yourself",
    ] } });
  } else if (act === 'ld-skip') { b.disabled = true; await api('/api/loras/skip', { method: 'POST', body: { file: b.dataset.file, versionId: version || null } }).catch(err => toast(friendly(err), true)); loraUpdates.clear(); loadLoraMine({ fresh: false }); }
  else if (act === 'ld-check') loadLoraMine({ identify: true, fresh: true });
  else if (act === 'ld-cancel') api(`/api/comfy/downloads/${b.dataset.id}/cancel`, { method: 'POST' }).then(pollDownloads, () => {});
  else if (act === 'ld-use') {
    const flow = activeFlow();
    if (!flow || loraInFlow(flow, b.dataset.file)) return;
    flow.loras.added.push({ name: b.dataset.file, strength: 1, on: true });
    saveLoras(flow, { now: true });
    renderLoraPanel();
    renderLoraActs();
    announce(`Added ${loraShort(b.dataset.file)} at strength 1`);
  } else if (act === 'ld-key-on') { ld.keyForm = true; ld.keyError = ''; renderLoraCivitai(); }
  else if (act === 'ld-key-cancel') { ld.keyForm = false; ld.keyError = ''; $('#ldCivitai').innerHTML = ''; $('#ldCivitai').dataset.html = ''; renderLoraCivitai(); }
  else if (act === 'ld-key-off') { b.disabled = true; const c = await api('/api/loras/civitai', { method: 'DELETE' }).catch(() => null); if (c) { if (ld.data) ld.data.civitai = c; if (ld.mine) ld.mine.civitai = c; } renderLoraCivitai(); }
  else if (act === 'ld-key-save') {
    ld.keyChecking = true;
    ld.keyError = '';
    renderLoraCivitai();
    try {
      const c = await api('/api/loras/civitai', { method: 'POST', body: { key: $('#ldKey')?.value || '' } });
      if (ld.data) ld.data.civitai = c;
      if (ld.mine) ld.mine.civitai = c;
      ld.keyForm = false;
      ld.keyChecking = false;
      // The ones refused for want of an account are fetched again, now signed in.
      const refused = state.downloads.filter(d => d.needs === 'civitai' && d.state === 'error' && d.lora);
      state.downloads = state.downloads.filter(d => !refused.includes(d));
      for (const d of refused) getLora(d.lora.replace ? { versionId: d.lora.versionId, replace: d.name } : { versionId: d.lora.versionId, folder: loraFolderOf(d.name), beside: d.lora.beside }, loraShort(d.name));
      if (refused.length) toast(`🔓 Civitai connected: getting ${refused.length === 1 ? loraShort(refused[0].name) : `the ${refused.length} LoRAs it refused`} now`);
      $('#ldCivitai').innerHTML = '';
      $('#ldCivitai').dataset.html = '';
      renderLoraCivitai();
      renderLoraActs();
    } catch (err) {
      ld.keyChecking = false;
      ld.keyError = friendly(err);
      renderLoraCivitai();
      $('#ldKey')?.select();
    }
  }
});
$('#loraDlg').addEventListener('close', () => { ld.keyForm = false; ld.keyError = ''; ld.keyChecking = false; $('#ldCivitai').innerHTML = ''; $('#ldCivitai').dataset.html = ''; clearTimeout(ldSearchTimer); });

// ---------- create: Fine-tune → Rendering, LoRAs ----------
// A workflow's LoRAs: its own (switch off or re-weight them) plus ones you add from the model's LoRA folder.
// Saved on the workflow in your data folder; renders record what they used.

const loraShort = name => String(name).split('/').pop().replace(/\.(safetensors|pt|pth|ckpt|bin)$/i, '');
const loraFolderOf = name => (name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '');
const squash = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const activeFlow = () => state.workflows.find(f => f.id === $('#wfpSelect').value && f.modelId === state.modelId) || null;

function flowLoras(flow) {
  const l = flow?.loras || { nodes: [], tweaks: {}, added: [] };
  const own = l.nodes.map(n => ({ ...n, ...(l.tweaks[n.key] || {}), own: true, edited: Boolean(l.tweaks[n.key]), original: n }));
  return { own, added: l.added };
}
// A LoRA's version from its file name: a release ("_v2", "V1.1") or a training step ("-000012", "_e10", "_step800").
// Files whose names differ only there are one LoRA's versions: { family, version: [numbers], step }.
function loraVersion(name) {
  const stem = loraShort(name);
  const release = [...stem.matchAll(/(?<=^|[_\-. ])v(\d+(?:\.\d+)*)(?=$|[_\-. ])/gi)].at(-1);
  const step = !release && /(?<=[_\-])(?:(?:e|ep|epoch|step)(\d+)|(0\d{3,7}))$/i.exec(stem);
  const m = release || step;
  if (!m) return null;
  const family = `${loraFolderOf(name)}/${(stem.slice(0, m.index) + '#' + stem.slice(m.index + m[0].length)).toLowerCase()}`;
  return { family, version: (m[1] || m[2]).split('.').map(Number), step: !release };
}
const newerVersion = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); return false; };
// The newest version of a LoRA in ComfyUI's LoRA folder (newer than it, unless any other will do: its file is gone).
// A name with no version ("film_grain") counts as v1 of the release that adds one ("film_grain_v2").
function newestLora(name, { anyOther = false } = {}) {
  if (!state.loraList) return null;
  const v = loraVersion(name);
  const plain = !v && `${loraFolderOf(name)}/${loraShort(name).toLowerCase()}`;
  const same = o => (v ? o.family === v.family : !o.step && o.family.replace(/[_\-. ]?#/, '') === plain);
  const mine = v ? v.version : [1];
  let best = null;
  for (const n of state.loraList) {
    const o = n !== name && loraVersion(n);
    if (o && same(o) && (anyOther || newerVersion(o.version, mine)) && (!best || newerVersion(o.version, best.v.version))) best = { name: n, v: o };
  }
  return best && { name: best.name, step: best.v.step };
}
const versionLabel = n => { const v = loraVersion(n); return v ? (v.step ? `step ${v.version.join('.')}` : `v${v.version.join('.')}`) : loraShort(n); };
const loraSkipKey = (from, to) => `loraNewerSkip.${from}→${to}`;

// LoRA files as they are now (size and date), asked at most once a minute per name. A render records the files it
// used; one replaced under the same name since then renders differently, and the lightbox and Saved prompts say so.
const loraFilesNow = new Map(); // name → { at, file }
async function loraFilesChanged(loras) {
  const recorded = (loras || []).filter(l => l.file);
  const ask = [...new Set(recorded.map(l => l.name))].filter(n => !(Date.now() - (loraFilesNow.get(n)?.at || 0) < 60_000));
  if (ask.length) {
    const now = await api('/api/comfy/loras/files', { method: 'POST', body: { names: ask } }).catch(() => null);
    if (now) for (const n of ask) loraFilesNow.set(n, { at: Date.now(), file: now[n] || null });
  }
  // Dates within a second count as the same: a ComfyUI elsewhere reports them less finely than this computer's files.
  return recorded.filter(l => { const f = loraFilesNow.get(l.name)?.file; return f && (f.size !== l.file.size || Math.abs(f.mtime - l.file.mtime) > 1000); }).map(l => l.name);
}
const loraChangedNote = names => `${names.map(loraShort).join(', ')} ${names.length > 1 ? 'were' : 'was'} replaced by another file with the same name since this render, so a render now may look different.`;

// The key of the workflow's LoRA row that loads this file (its own, or one you added).
function loraInFlow(flow, name) {
  const { own, added } = flowLoras(flow);
  const o = own.find(l => l.name === name);
  if (o) return o.key;
  const i = added.findIndex(a => a.name === name);
  return i >= 0 ? `+${i}` : null;
}

// Puts another file in a LoRA's place (a newer version), keeping its switch and strength.
function swapLora(flow, key, name) {
  const before = key.startsWith('+') ? flow.loras.added[Number(key.slice(1))]?.name : flow.loras.nodes.find(n => n.key === key)?.name;
  if (key.startsWith('+')) flow.loras.added[Number(key.slice(1))].name = name;
  else {
    const node = flow.loras.nodes.find(n => n.key === key);
    const t = { on: node.on, strength: node.strength, ...flow.loras.tweaks[key], name };
    if (name === node.name) delete t.name;
    if (!t.name && t.on === node.on && t.strength === node.strength) delete flow.loras.tweaks[key]; else flow.loras.tweaks[key] = t;
  }
  saveLoras(flow, { now: true });
  renderLoraPanel();
  checkedModels.delete(flow.id);
  loraSaving.then(() => checkWorkflowModels(flow.id));
  return before;
}

const loraCount = flow => { const { own, added } = flowLoras(flow); const used = x => x.on; return own.filter(used).length + added.filter(used).length; };

// The model's LoRA folder: the one you chose, else the folder whose name matches the model ("krea2" for
// Krea 2 RAW, "LTX_2.3" for LTX 2.3), else all of them ("").
function loraFolderFor(m) {
  const folders = [...new Set((state.loraList || []).map(loraFolderOf).filter(Boolean))];
  const chosen = state.settings?.loraFolders?.[m.id];
  if (chosen !== undefined && (chosen === '' || folders.includes(chosen))) return { folder: chosen, folders, auto: false };
  const keys = [squash(m.id), squash(m.name)];
  const hit = folders.find(f => { const n = squash(f.split('/').pop()); return n.length > 1 && keys.some(k => k === n || k.startsWith(n) || n.startsWith(k)); });
  return { folder: hit ?? '', folders, auto: true };
}

async function loadLoraList() {
  const res = await api('/api/comfy/loras').catch(err => ({ loras: [], error: err.message }));
  state.loraList = res.loras;
  state.loraError = res.loras.length ? '' : res.error || '';
  if (state.loraPicker.open) renderLoraPicker();
}

function renderLoraPanel() {
  const box = $('#wfpLoras');
  const flow = activeFlow();
  if (!flow) { box.innerHTML = ''; return; }
  const { own, added } = flowLoras(flow);
  if (!state.loraList && (own.length || added.length) && !loadLoraList.busy) { loadLoraList.busy = true; loadLoraList().finally(() => { loadLoraList.busy = false; if (state.loraList?.length) renderLoraPanel(); }); }
  if (state.loraList?.length) peekLoraUpdates();
  const newer = l => { const n = newestLora(l.name); return n && !saved.get(loraSkipKey(l.name, n.name), false) ? n : null; };
  const focus = document.activeElement?.closest?.('#wfpLoras') ? { key: document.activeElement.closest('[data-key]')?.dataset.key, cls: [...document.activeElement.classList].find(c => c.startsWith('lr-')) || document.activeElement.dataset.act } : null;
  const row = (l, key) => `
    <li class="lora-row${l.on ? '' : ' off'}" data-key="${esc(key)}">
      <label class="switch mini" title="${l.on ? 'On' : 'Off'}"><input type="checkbox" class="lr-on"${l.on ? ' checked' : ''} aria-label="Use ${esc(loraShort(l.name))}"><span class="track" aria-hidden="true"></span></label>
      <span class="lr-name" title="${esc(l.name)}${l.pieces > 1 ? ` · loaded by each of the workflow's ${l.pieces} pieces: this sets them all` : ''}"><span class="lr-text">${esc(loraShort(l.name))}</span>${l.own ? `<small>${l.name !== l.original.name ? `in place of ${esc(versionLabel(l.original.name))}` : 'in workflow'}${l.pieces > 1 ? ` · ×${l.pieces} pieces` : ''}</small>` : ''}${(n => (n ? `<button type="button" class="lr-newer" data-act="lora-newer" data-name="${esc(n.name)}" title="${n.step ? `A later training step of this LoRA is in your folder: ${esc(loraShort(n.name))}. Later isn't always better: try it and compare.` : `A newer version of this LoRA is in your folder: ${esc(loraShort(n.name))}.`} Click to use it, same switch and strength.">🆕 ${esc(versionLabel(n.name))}</button><button type="button" class="lr-newer-skip" data-act="lora-newer-skip" data-name="${esc(n.name)}" aria-label="Keep ${esc(loraShort(l.name))}: don't suggest ${esc(loraShort(n.name))} again" title="Keep this one">✕</button>` : ''))(newer(l))}</span>
      ${l.own ? (l.edited ? `<button type="button" class="icon-btn lr-reset" data-act="lora-reset" title="Back to the workflow's ${l.original.on ? Number(l.original.strength).toFixed(2) : 'off'}" aria-label="Reset ${esc(loraShort(l.name))}">↺</button>` : '<span></span>') : `<button type="button" class="icon-btn" data-act="lora-remove" aria-label="Remove ${esc(loraShort(l.name))}" title="Remove">✕</button>`}
      <input type="range" class="lr-range" min="-5" max="5" step="0.05" value="${Math.max(-5, Math.min(5, l.strength))}" aria-label="Strength of ${esc(loraShort(l.name))}"${l.on ? '' : ' disabled'}>
      <input type="number" class="lr-num" step="0.05" value="${Number(l.strength).toFixed(2)}" aria-label="Strength of ${esc(loraShort(l.name))}, exact"${l.on ? '' : ' disabled'}>
    </li>`;
  box.innerHTML = `
    <div class="lora-head">
      <span class="lora-label">🧬 LoRAs</span>
      <span class="muted small">${own.length || added.length ? `${loraCount(flow)} on` : 'none yet'}</span>
      ${(n => (n ? `<button type="button" class="chip-btn lora-updates" data-act="lora-updates" title="A newer version of ${n === 1 ? 'one of your LoRAs' : `${n} of your LoRAs`} is out on Civitai">🆕 ${n} update${n === 1 ? '' : 's'}</button>` : ''))(loraUpdateCount())}
      <button type="button" class="chip-btn" data-act="lora-get" title="LoRAs made for ${esc(currentModel()?.name || 'this model')}, from Civitai, straight into its folder in ComfyUI">⬇ Get more</button>
      <button type="button" class="chip-btn" data-act="lora-add" aria-expanded="${state.loraPicker.open}">＋ Add LoRA</button>
    </div>
    ${own.length || added.length ? `<ul class="lora-list">${own.map(l => row(l, l.key)).join('')}${added.map((l, i) => row(l, `+${i}`)).join('')}</ul>` : ''}
    <div class="lora-pick"${state.loraPicker.open ? '' : ' hidden'}></div>`;
  if (state.loraPicker.open) renderLoraPicker();
  if (focus?.key) $(`[data-key="${CSS.escape(focus.key)}"] .${focus.cls}, [data-key="${CSS.escape(focus.key)}"] [data-act="${focus.cls}"]`, box)?.focus();
  else if (focus?.cls === 'lora-add') $('[data-act="lora-add"]', box)?.focus();
}

function renderLoraPicker() {
  const pick = $('#wfpLoras .lora-pick');
  const flow = activeFlow();
  const m = currentModel();
  if (!pick || !flow || !m) return;
  if (!state.loraList) {
    pick.innerHTML = '<p class="muted small">Asking ComfyUI for your LoRAs…</p>';
    return;
  }
  const { folder, folders, auto } = loraFolderFor(m);
  const { own, added } = flowLoras(flow);
  const taken = new Set([...own, ...added].map(l => l.name));
  const q = state.loraPicker.q.trim().toLowerCase();
  const items = state.loraList.filter(n => (!folder || loraFolderOf(n) === folder) && !taken.has(n) && (!q || n.toLowerCase().includes(q)));
  const hadFocus = document.activeElement?.classList.contains('lp-search');
  pick.innerHTML = `
    <div class="lp-head">
      <input type="search" class="lp-search" placeholder="Search ${folder ? `${esc(folder)}/` : 'all LoRAs'}…" aria-label="Search LoRAs" value="${esc(state.loraPicker.q)}">
      <select class="lp-folder" aria-label="LoRA folder for ${esc(m.name)}" title="Which folder holds ${esc(m.name)}'s LoRAs">
        <option value="">All folders</option>
        ${folders.map(f => `<option value="${esc(f)}"${f === folder ? ' selected' : ''}>📁 ${esc(f)}</option>`).join('')}
      </select>
    </div>
    ${!folder && auto && folders.length ? `<p class="muted small">No folder matched ${esc(m.name)}, so these are all your LoRAs. Pick its folder above.</p>` : ''}
    <ul class="lp-list">${items.length
      ? items.map(n => `<li><button type="button" data-lora="${esc(n)}" title="${esc(n)}"><span>${esc(loraShort(n))}</span>${folder ? '' : `<small>${esc(loraFolderOf(n))}</small>`}</button></li>`).join('')
      : `<li class="lp-empty">${state.loraError ? `🔌 ${esc(state.loraError)}` : q ? 'No matches.' : `No more LoRAs in ${folder ? `${esc(folder)}/` : 'ComfyUI'}.`}</li>`}</ul>
    <button type="button" class="btn small lp-get" data-act="lora-get">⬇ Get more LoRAs for ${esc(m.name)}</button>`;
  if (hadFocus) { const s = $('.lp-search', pick); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
}

// Saves the active workflow's LoRA choices (debounced for slider drags, one save at a time).
let loraSaveTimer;
let loraSaving = Promise.resolve();
function saveLoras(flow, { now = false } = {}) {
  clearTimeout(loraSaveTimer);
  const save = async () => {
    try {
      const updated = await api(`/api/workflows/${flow.id}`, { method: 'PUT', body: { loras: { tweaks: flow.loras.tweaks, added: flow.loras.added } } });
      const i = state.workflows.findIndex(f => f.id === flow.id);
      if (i >= 0) state.workflows[i] = { ...state.workflows[i], ...updated };
      $('#wfpSettings').innerHTML = settingsHtml(activeFlow());
      state.cards.forEach(updateSettingsLine);
      takeParamCache.delete(flow.id);
      state.cards.forEach(c => { if (c.rb?.panelOpen && c.rb.workflowId === flow.id) renderTakePanel(c); }); // their ⚙ shows Fine-tune → Rendering's values
    } catch (err) {
      toast(`Couldn't save the LoRAs: ${err.message}`, true);
    }
  };
  const run = () => { loraSaving = loraSaving.then(save); };
  if (now) run(); else loraSaveTimer = setTimeout(run, 350);
}

function setLora(key, change) {
  const flow = activeFlow();
  if (!flow) return;
  const l = flow.loras;
  if (key.startsWith('+')) Object.assign(l.added[Number(key.slice(1))], change);
  else {
    const node = l.nodes.find(n => n.key === key);
    const next = { on: node.on, strength: node.strength, ...l.tweaks[key], ...change };
    if (next.on === node.on && next.strength === node.strength && !next.name) delete l.tweaks[key]; else l.tweaks[key] = next;
  }
  return flow;
}

// The slider spans −5 to 5; a typed strength can be anything (some LoRAs are made for 100).
const strengthOf = v => Math.round((Number(v) || 0) * 100) / 100;
$('#wfpLoras').addEventListener('input', e => {
  const key = e.target.closest('[data-key]')?.dataset.key;
  if (e.target.classList.contains('lp-search')) { state.loraPicker.q = e.target.value; return renderLoraPicker(); }
  if (!key || !e.target.classList.contains('lr-range')) return;
  e.target.closest('li').querySelector('.lr-num').value = Number(e.target.value).toFixed(2);
  saveLoras(setLora(key, { strength: strengthOf(e.target.value) }));
});
$('#wfpLoras').addEventListener('change', async e => {
  const key = e.target.closest('[data-key]')?.dataset.key;
  if (e.target.classList.contains('lp-folder')) {
    const m = currentModel();
    state.settings.loraFolders = { ...state.settings.loraFolders, [m.id]: e.target.value };
    api('/api/settings', { method: 'PUT', body: { loraFolders: { [m.id]: e.target.value } } }).catch(err => toast(err.message, true));
    return renderLoraPicker();
  }
  if (!key) return;
  if (e.target.classList.contains('lr-on')) {
    saveLoras(setLora(key, { on: e.target.checked }), { now: true });
    renderLoraPanel();
  } else if (e.target.classList.contains('lr-num')) {
    const v = strengthOf(e.target.value);
    saveLoras(setLora(key, { strength: v }), { now: true });
    renderLoraPanel();
  } else if (e.target.classList.contains('lr-range')) {
    renderLoraPanel(); // shows ↺ once a workflow LoRA differs from the workflow
  }
});
$('#wfpLoras').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const flow = activeFlow();
  if (!flow) return;
  const key = b.closest('[data-key]')?.dataset.key;
  if (b.dataset.act === 'lora-get') return openLoras();
  if (b.dataset.act === 'lora-updates') return openLoras({ tab: 'mine' });
  if (b.dataset.act === 'lora-add') {
    state.loraPicker.open = !state.loraPicker.open;
    renderLoraPanel();
    if (state.loraPicker.open) {
      loadLoraList(); // asks ComfyUI again each time, so a file you just put in the folder is there
      $('#wfpLoras .lp-search')?.focus();
    }
  } else if (b.dataset.lora) {
    flow.loras.added.push({ name: b.dataset.lora, strength: 1, on: true });
    state.loraPicker = { open: false, q: '' };
    saveLoras(flow, { now: true });
    renderLoraPanel();
    $(`#wfpLoras [data-key="+${flow.loras.added.length - 1}"] .lr-range`)?.focus();
    announce(`Added ${loraShort(b.dataset.lora)} at strength 1`);
  } else if (b.dataset.act === 'lora-remove' && key) {
    flow.loras.added.splice(Number(key.slice(1)), 1);
    saveLoras(flow, { now: true });
    renderLoraPanel();
  } else if (b.dataset.act === 'lora-newer' && key) {
    const before = swapLora(flow, key, b.dataset.name);
    $(`#wfpLoras [data-key="${CSS.escape(key)}"] .lr-range`)?.focus();
    toast(`🆕 Now using ${loraShort(b.dataset.name)}, same strength`, false, { label: 'Undo', run: () => { const f = state.workflows.find(x => x.id === flow.id); if (f) swapLora(f, key, before); } });
  } else if (b.dataset.act === 'lora-newer-skip' && key) {
    const l = [...flowLoras(flow).own, ...flowLoras(flow).added.map((a, i) => ({ ...a, key: `+${i}` }))].find(x => x.key === key);
    if (l) saved.set(loraSkipKey(l.name, b.dataset.name), true);
    renderLoraPanel();
    $(`#wfpLoras [data-key="${CSS.escape(key)}"] .lr-range`)?.focus();
  } else if (b.dataset.act === 'lora-reset' && key) {
    delete flow.loras.tweaks[key];
    saveLoras(flow, { now: true });
    renderLoraPanel();
  }
});
$('#wfpLoras').addEventListener('keydown', e => {
  if (e.key === 'Escape' && state.loraPicker.open) { e.preventDefault(); state.loraPicker = { open: false, q: '' }; renderLoraPanel(); $('#wfpLoras [data-act="lora-add"]')?.focus(); }
  if (e.key === 'Enter' && e.target.matches('.lp-search, .lr-num')) {
    e.preventDefault(); // inside the Create form: Enter must not generate
    if (e.target.matches('.lp-search')) $('#wfpLoras .lp-list button')?.click();
    else e.target.dispatchEvent(new Event('change', { bubbles: true }));
  }
});

// ---------- create: Fine-tune → Rendering, the workflow picker ----------

const autoRenderKey = modelId => `autoRender.${modelId}`;

document.addEventListener('click', e => {
  const button = e.target.closest('[data-workflow-help]');
  if (!button) return;
  const bar = button.closest('.render-bar');
  const id = button.dataset.workflowHelp || (bar ? $('.rb-wf', bar).value : $('#wfpSelect').value);
  const flow = state.workflows.find(f => f.id === id);
  if (!flow) return;
  const model = modelById(flow.modelId);
  const guide = workflowGuide(flow, model);
  if (button.closest('#wfList') || (bar && activeFlow()?.id !== flow.id)) {
    const task = CREATIVE_TASKS.find(t => t.id === modelTask(model));
    guide.steps.unshift(`On Create, choose ${task?.short || 'the task'} under Make and select ${model.name}. In Fine-tune → Rendering, select ${flow.name}.`);
  }
  $('#workflowHelpTitle').textContent = flow.name;
  $('#workflowHelpBody').innerHTML = `
    <p class="help-purpose">${esc(guide.purpose)}</p>
    <section><h3>What you need</h3>${guide.inputs.length ? `<ul class="help-inputs">${guide.inputs.map(input => `<li><strong>${esc(input.label)}</strong> <small>${input.optional ? 'Optional' : 'Required'}</small><p>${esc(input.detail)}</p></li>`).join('')}</ul>` : '<p>Your idea in words. This workflow renders from text alone.</p>'}</section>
    <section><h3>How to use it</h3><ol>${guide.steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol></section>
    ${guide.example ? `<section><h3>Example idea</h3><p>${esc(guide.example)}</p></section>` : ''}
    ${guide.tip ? `<p class="help-tip">${esc(guide.tip)}</p>` : ''}
    ${bar ? '<p class="help-tip">Rendering an existing take uses its saved prompt and inputs. To use different pictures or write a new prompt, start from Create.</p>' : ''}`;
  $('#workflowHelp').showModal();
  $('#workflowHelpBody').scrollTop = 0;
});

function renderWorkflowPicker() {
  const m = currentModel();
  // A model whose own workflow draws small sizes big (anySize) recommends other sizes with another workflow.
  if (m?.anySize && $('#resolution').value && $('#resolution').value !== CUSTOM_RES && $('#aspect').value) fillResolution(sizeChoices(m, $('#aspect').value), $('#resolution').value);
  const flows = m ? workflowsFor(m.id) : [];
  $('#createWorkflowHelp').hidden = !flows.length;
  $('#wfpEmpty').hidden = !m || !state.workflowsLoaded || flows.length > 0;
  $('#wfpBox').hidden = !flows.length;
  $('#wfpKind').textContent = m?.kind === 'video' ? 'videos' : 'images';
  if (flows.length) {
    const id = activeWorkflowId(m.id);
    const sel = $('#wfpSelect');
    sel.innerHTML = flows.map(f => `<option value="${esc(f.id)}">${flowTrouble(f.id) ? '⚠ ' : ''}${esc(f.name)}</option>`).join('');
    sel.value = id;
    sel.title = flows.find(f => f.id === id)?.name || '';
    $('#wfpSettings').innerHTML = settingsHtml(flows.find(f => f.id === id));
    renderSeedRow();
    renderDenoise();
    renderLoraPanel();
    renderLine();
    $('#wfpAuto').checked = saved.get(autoRenderKey(m.id), false);
  }
  renderBackground(); // in your inputs, so it follows the picked workflow even when there is none
  renderBatch();
  renderRole(); // Picture labels and role choices follow the picked workflow.
  renderStaleNotice();
  renderModelNotice();
  if (flows.length) checkWorkflowModels(activeWorkflowId(m.id));
  renderComfyState();
}

// The picked workflow and the image have to fit: a first frame needs an image input, and vice versa.
function renderWorkflowWarning() {
  const warn = $('#wfpWarn');
  const flow = state.workflows.find(f => f.id === $('#wfpSelect').value && f.modelId === state.modelId);
  const msg = !flow || $('#wfpBox').hidden ? ''
    : animating() && !flow.maps.image ? `“${flow.name}” has no image input, so it would ignore your first frame. Pick or add an image-to-video workflow.`
      : !state.image && flow.maps.image ? `“${flow.name}” needs ${currentModel()?.motionVideo ? 'your character image' : 'an input image'}. Add one in your inputs, or pick another workflow.`
        : (flow.imageSlots || []).some((sl, i) => i > 0 && !sl.optional && !state.extras[i - 1]) ? `“${flow.name}” also needs a picture in its “${(flow.imageSlots || []).find((sl, i) => i > 0 && !sl.optional && !state.extras[i - 1]).label || 'second'}” slot in your inputs.`
        : !state.video && flow.maps.video ? `“${flow.name}” needs a motion video. Add one in your inputs.`
          : state.video && currentModel()?.motionVideo && !flow.maps.video ? `“${flow.name}” has no Load Video node, so it would ignore your motion video. Pick or add a Wan Animate 2 workflow.`
            : clipNote(flow);
  warn.hidden = !msg;
  warn.textContent = msg ? `⚠️ ${msg}` : '';
}

// A motion video longer than what the picked workflow animates: say how much of it the clip will be.
function clipNote(flow) {
  const v = state.video;
  const f = flow.motionFrames;
  const fps = renderFps(v);
  if (!currentModel()?.motionVideo || !v?.seconds || !fps || typeof f !== 'number' || f >= Math.round(v.seconds * fps) - 1) return '';
  const all = workflowsFor(state.modelId).find(w => w.motionFrames === 'all');
  return `“${flow.name}” animates ${f} frames: the first ${secsLabel(f / fps)} of your ${secsLabel(v.seconds)} motion video. ${all ? `For all of it, pick “${all.name}”. To pick which part, use` : 'To pick which part, use'} ✂️ Trim in your inputs.`;
}

function renderStaleNotice() {
  const box = $('#wfpStale');
  const flow = state.workflows.find(f => f.id === $('#wfpSelect').value && f.modelId === state.modelId);
  box.hidden = !flow || $('#wfpBox').hidden || !state.wfStale.has(flow.id);
  if (!box.hidden) $('span', box).textContent = `“${flow.name}” was changed in ComfyUI. This copy is older.`;
}
$('#wfpStale button').addEventListener('click', e => updateWorkflow($('#wfpSelect').value, { btn: e.currentTarget }));

// ---------- create: Fine-tune → Rendering, model files the workflow needs ----------
// A workflow can load a model file ComfyUI doesn't have (a CLIP vision model, say): ComfyUI then refuses it. Step 5
// says which, and downloads it into ComfyUI's models folder (from the link the workflow carries) with one click.

const checkedModels = new Map(); // workflow id → when ComfyUI was last asked
function checkWorkflowModels(id, { fresh = false } = {}) {
  if (!id || !state.comfy?.ok || (!fresh && Date.now() - (checkedModels.get(id) || 0) < 60_000)) return;
  checkedModels.set(id, Date.now());
  api(`/api/workflows/${encodeURIComponent(id)}/models${fresh ? '?fresh=1' : ''}`)
    .then(r => { if (r.checked) noteMissingModels(id, r.missing, r.nodes); })
    .catch(() => checkedModels.delete(id));
}

function noteMissingModels(id, missing, nodes = []) {
  state.wfMissing.set(id, missing || []);
  state.wfNodes.set(id, nodes || []);
  renderModelNotice();
  renderPickerMarks();
  if (missing?.some(m => m.folder === 'loras') && !state.loraList) loadLoraList().then(renderModelNotice); // another version may be there
}

const sizeLabel = b => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
const downloadFor = m => state.downloads.find(d => d.file === m.file && d.folder === m.folder);

// Every workflow, checked against ComfyUI on the server (at start, whenever ComfyUI comes back, every ten minutes):
// what can't render right now feeds Fine-tune → Rendering and Settings → ComfyUI, before any workflow is picked.
let healthToasted = false;
// quiet: no toast about workflows that can't render (you just deleted their files yourself, and were told).
async function loadHealth({ fresh = false, quiet = false } = {}) {
  const h = await api(`/api/comfy/health${fresh ? '?fresh=1' : ''}`).catch(() => null);
  if (!h) return null;
  state.health = h;
  const bad = new Set(h.problems.map(p => p.id));
  if (fresh) for (const f of state.workflows) if (!bad.has(f.id)) { state.wfMissing.set(f.id, []); state.wfNodes.set(f.id, []); }
  for (const p of h.problems) {
    if ((checkedModels.get(p.id) || 0) > (h.checkedAt || 0)) continue; // Fine-tune → Rendering asked more recently: its answer is newer
    state.wfMissing.set(p.id, p.missing);
    state.wfNodes.set(p.id, p.nodes);
  }
  renderModelNotice();
  renderPickerMarks();
  renderComfyHealth();
  if (h.problems.length && quiet) healthToasted = true;
  if (h.problems.length && !healthToasted) {
    healthToasted = true;
    const names = h.problems.slice(0, 3).map(p => `“${p.name}”`).join(', ');
    toast(`⚠️ ${h.problems.length === 1 ? 'A workflow' : `${h.problems.length} workflows`} can't render right now: ${names}${h.problems.length > 3 ? '…' : ''}. Fine-tune → Rendering says why.`, true);
  }
  return h;
}

// ⚠ in front of a workflow that can't render right now, in the picker.
const flowTrouble = id => (state.wfNodes.get(id)?.length || 0) + (state.wfMissing.get(id)?.length || 0) > 0;
function renderPickerMarks() {
  renderModelCatalog();
  updateGenerateLabel();
  for (const o of $('#wfpSelect').options) {
    const name = state.workflows.find(f => f.id === o.value)?.name || o.textContent.replace(/^⚠ /, '');
    o.textContent = flowTrouble(o.value) ? `⚠ ${name}` : name;
  }
}

// Settings → ComfyUI: the result of the check over every workflow.
function renderComfyHealth() {
  const box = $('#sComfyHealth');
  const h = state.health;
  box.hidden = !h || !state.workflows.length;
  if (box.hidden) return;
  const when = h.checkedAt ? `checked ${new Date(h.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'not checked yet (is ComfyUI running?)';
  $('p', box).textContent = !h.checkedAt ? `Workflow check: ${when}.` : h.problems.length ? `Workflow check (${when}): ${h.problems.length === 1 ? 'one workflow' : `${h.problems.length} workflows`} can't render right now.` : `Workflow check (${when}): all ${state.workflows.length} workflows can render.`;
  $('ul', box).innerHTML = h.problems.map(p => {
    const why = [...p.nodes.map(n => `node “${esc(n.type)}”${n.pack ? ` — the pack ${esc(n.pack)} didn't load${n.reason ? `: ${esc(n.reason)}` : ''}` : ' isn\'t installed'}`),
      ...p.missing.map(m => `model file ${esc(m.file)} (models/${esc(m.folder || '…')})`)];
    return `<li><b>${esc(p.name)}</b>${p.modelName ? ` <span class="mm-where">${esc(p.modelName)}</span>` : ''}: ${why.join('; ')}</li>`;
  }).join('');
}
$('#sComfyRecheck').addEventListener('click', async () => {
  const b = $('#sComfyRecheck');
  b.disabled = true;
  try { await loadHealth({ fresh: true }); } finally { b.disabled = false; }
  toast(state.health?.problems.length ? 'Checked: see the list' : 'Checked: every workflow can render');
});

// Stops ComfyUI and starts it again (a node pack fixed in ComfyUI loads at its next start).
async function restartComfyUi() {
  try {
    ++comfyWatchId;
    toast('🎨 Restarting ComfyUI…');
    await api('/api/services/comfy/stop', { method: 'POST' });
  } catch (err) {
    toast(err.message, true);
    return;
  }
  await startComfyUi();
}

function renderModelNotice() {
  const box = $('#wfpModels');
  const flow = state.workflows.find(f => f.id === $('#wfpSelect').value && f.modelId === state.modelId);
  const missing = flow && !$('#wfpBox').hidden ? state.wfMissing.get(flow.id) || [] : [];
  const nodes = flow && !$('#wfpBox').hidden ? state.wfNodes.get(flow.id) || [] : [];
  box.hidden = !missing.length && !nodes.length;
  if (box.hidden) return box.replaceChildren();
  if (nodes.length) {
    // A node ComfyUI doesn't offer: its pack didn't load (the log says why) or isn't installed. Nothing to download here.
    const c = state.comfy;
    const restartable = c?.ok && c.local !== false;
    const newer = nodes.find(n => n.needs); // the nodes come with a newer ComfyUI, not a node pack
    if (newer) {
      box.innerHTML = `<p>⬆ “${esc(flow.name)}” needs a newer ComfyUI: version ${esc(newer.needs)} or later, and yours is ${esc(newer.have)}. Its ${nodes.length === 1 ? 'node comes' : 'nodes come'} with that update, so it can't render yet.</p>
        <p class="hint">${restartable ? '<button type="button" class="btn small primary" data-act="mm-update">⬆ Update ComfyUI</button> ' : 'Update ComfyUI on the computer it runs on. '}<button type="button" class="btn small" data-act="mm-recheck">↻ Check again</button></p>`;
      return;
    }
    const toAdd = [...new Map(nodes.filter(n => n.install).map(n => [n.install.name, n.install])).values()];
    if (toAdd.length && nodes.every(n => n.install)) { // the node pack the workflow names isn't in ComfyUI: one click adds it
      box.innerHTML = `<p>⬇ “${esc(flow.name)}” needs the ${toAdd.map(p => `<a href="${esc(p.repo)}" target="_blank" rel="noopener noreferrer">${esc(p.name)}</a>`).join(' and ')} node pack${toAdd.length > 1 ? 's' : ''}, which ${toAdd.length > 1 ? "aren't" : "isn't"} in your ComfyUI yet, so it can't render.</p>
        <p class="hint">${restartable ? toAdd.map(p => `<button type="button" class="btn small primary" data-act="mm-pack" data-pack="${esc(p.name)}">⬇ Install ${esc(p.name)}</button> `).join('') : 'Install it in ComfyUI on the computer it runs on. '}<button type="button" class="btn small" data-act="mm-recheck">↻ Check again</button></p>`;
      return;
    }
    const row = n => `<li><code>${esc(n.type)}</code><span class="mm-where">${esc(n.nodes.join(', '))}</span><span class="mm-act"><span class="mm-none">${n.pack
      ? `Its node pack <b>${esc(n.pack)}</b> didn't load when ComfyUI started${n.reason ? `: ${esc(n.reason)}` : ''}.`
      : 'No node pack ComfyUI loaded has it.'}</span></span></li>`;
    const fix = nodes.some(n => n.pack)
      ? 'Fix the pack in ComfyUI (Manager → Try fix, or install what it says is missing), then restart ComfyUI.'
      : `Install the pack that has it (ComfyUI Manager → Install Missing Custom Nodes), then restart ComfyUI. If it's one of ComfyUI's own nodes, updating ComfyUI brings it${state.services?.comfy?.updatable ? ': <button type="button" class="btn small" data-act="mm-update">⬆ Update ComfyUI</button>' : '.'}`;
    box.innerHTML = `<p>⚠️ “${esc(flow.name)}” uses ${nodes.length === 1 ? 'a node' : `${nodes.length} nodes`} your ComfyUI doesn't have right now, so it can't render:</p>
      <ul>${nodes.map(row).join('')}</ul>
      <p class="hint">${fix} ${restartable ? '<button type="button" class="btn small" data-act="mm-restart">↻ Restart ComfyUI</button> ' : ''}<button type="button" class="btn small" data-act="mm-recheck">↻ Check again</button></p>`;
    return;
  }
  const row = m => {
    const d = downloadFor(m);
    const where = `<span class="mm-where">→ ComfyUI/models/${esc(m.folder || '…')}</span>`;
    let act;
    if (d?.state === 'running') act = `<span class="mm-prog"><span class="mm-bar" style="width:${d.total ? Math.round((d.received / d.total) * 100) : 0}%"></span></span><span class="mm-pct">${d.total ? `${Math.round((d.received / d.total) * 100)}% of ${sizeLabel(d.total)}` : 'Starting…'}</span><button type="button" class="icon-btn" data-act="mm-cancel" data-id="${esc(d.id)}" aria-label="Stop downloading ${esc(m.file)}">✕</button>`;
    else if (d?.state === 'done') act = '<span class="mm-ok">✓ Downloaded</span>';
    else if (m.folder === 'loras' && loraInFlow(flow, m.name) && newestLora(m.name, { anyOther: true })) {
      const n = newestLora(m.name, { anyOther: true }).name;
      act = `<span class="mm-none">Another version is in your folder: ${esc(loraShort(n))}.</span><button type="button" class="btn small primary" data-act="mm-swap" data-file="${esc(m.name)}" data-name="${esc(n)}">Use ${esc(versionLabel(n))}</button>`;
    } else if (m.download) act = `${d?.state === 'error' ? `<span class="mm-err">${linkify(d.error)}</span>` : ''}<button type="button" class="btn small primary" data-act="mm-get" data-file="${esc(m.file)}">${d?.state === 'error' ? '↻ Try again' : '⬇ Download'}</button>`;
    else if (/^https?:\/\//.test(m.url || '')) act = `<span class="mm-none">Get it from <a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(new URL(m.url).hostname)}</a> (the workflow's link) and put it in that folder.</span>`;
    else act = '<span class="mm-none">No download link in the workflow: get it where the workflow came from.</span>';
    return `<li><code title="${esc(m.name)}">${esc(m.file)}</code>${where}<span class="mm-act">${act}</span></li>`;
  };
  const many = missing.filter(m => m.download && downloadFor(m)?.state !== 'running' && downloadFor(m)?.state !== 'done').length > 1;
  box.innerHTML = `<p>⚠️ Your ComfyUI doesn't have ${missing.length === 1 ? 'a model file' : `${missing.length} model files`} “${esc(flow.name)}” needs, so ComfyUI would refuse it:</p>
    <ul>${missing.map(row).join('')}</ul>
    ${missing.some(m => m.download) ? `<p class="hint">Downloads come from Hugging Face (the link in the workflow) and go straight into ComfyUI's models folder.${many ? ' <button type="button" class="btn small" data-act="mm-all">⬇ Download all</button>' : ''}</p>` : ''}`;
}

async function downloadModels(list) {
  for (const m of list) {
    try {
      const d = await api('/api/comfy/downloads', { method: 'POST', body: { name: m.name, folder: m.folder, url: m.url, replace: m.replace } });
      state.downloads = [...state.downloads.filter(x => x.id !== d.id), d];
    } catch (err) {
      toast(`Couldn't download ${m.file}: ${err.message}`, true);
    }
  }
  renderModelNotice();
  renderModelFiles();
  pollDownloads();
}

$('#wfpModels').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const missing = state.wfMissing.get($('#wfpSelect').value) || [];
  if (b.dataset.act === 'mm-restart') return restartComfyUi();
  if (b.dataset.act === 'mm-update') return updateComfyUi(b);
  if (b.dataset.act === 'mm-pack') return installNodePack(b, b.dataset.pack);
  if (b.dataset.act === 'mm-recheck') return loadHealth({ fresh: true }).then(() => toast(flowTrouble($('#wfpSelect').value) ? 'Checked: still missing' : 'Checked: it can render now'));
  if (b.dataset.act === 'mm-get') downloadModels(missing.filter(m => m.file === b.dataset.file));
  else if (b.dataset.act === 'mm-all') downloadModels(missing.filter(m => m.download && !['running', 'done'].includes(downloadFor(m)?.state)));
  else if (b.dataset.act === 'mm-swap') {
    const flow = activeFlow();
    const key = flow && loraInFlow(flow, b.dataset.file);
    if (key) { swapLora(flow, key, b.dataset.name); toast(`🆕 Now using ${loraShort(b.dataset.name)} in place of the missing file, same strength`); }
  } else if (b.dataset.act === 'mm-cancel') api(`/api/comfy/downloads/${b.dataset.id}/cancel`, { method: 'POST' }).then(pollDownloads, () => {});
});

// Follows the downloads (they run in Prompt Maker's server, so they go on through a reload) until they're done.
let downloadTimer = 0;
async function pollDownloads() {
  clearTimeout(downloadTimer);
  const list = await api('/api/comfy/downloads').catch(() => null);
  if (!list) return;
  const wasRunning = d => state.downloads.some(o => o.id === d.id && o.state === 'running');
  const finished = list.filter(d => d.state === 'done' && wasRunning(d));
  const failed = list.filter(d => d.state === 'error' && wasRunning(d) && d.error !== 'Cancelled');
  state.downloads = list;
  if (finished.length) {
    toast(`✓ ${finished.map(d => d.file).join(', ')} ${finished.length > 1 ? 'are' : 'is'} in ComfyUI now`);
    announce(`Downloaded ${finished.map(d => d.file).join(', ')}.`);
    for (const id of state.wfMissing.keys()) checkWorkflowModels(id, { fresh: true });
  }
  for (const d of failed) toast(`Download of ${d.file} failed: ${d.error}`, true);
  renderModelNotice();
  if (finished.length && mf.data && $('#modelFilesDlg').open) loadModelFiles(); // ✓ Here, once ComfyUI lists it
  else renderModelFiles();
  if (finished.some(d => d.lora)) loraArrived(finished.filter(d => d.lora));
  renderLoraActs();
  if (list.some(d => d.state === 'running')) downloadTimer = setTimeout(pollDownloads, 1000);
}

function renderComfyState() {
  renderStudioStatus();
  renderModelCatalog();
  renderCreativeTask();
  updateGenerateLabel();
  const el = $('#comfyState');
  const c = state.comfy;
  el.hidden = !c || !workflowsFor(state.modelId).length;
  if (el.hidden) return;
  const settingUp = !c.ok && c.setup?.state === 'running';
  const missing = !c.ok && c.local && c.found === false && !settingUp; // not on this computer: one click sets it up
  const startable = !c.ok && !c.starting && !c.unhealthy && !missing && !settingUp && c.local !== false;
  el.innerHTML = `<span class="dot ${c.ok ? 'ok' : settingUp ? 'warn' : 'bad'}"></span>${c.ok ? 'ComfyUI ready' : settingUp ? 'Setting up ComfyUI…' : missing ? 'ComfyUI isn\'t set up' : c.unhealthy ? 'ComfyUI needs attention' : c.starting ? 'ComfyUI is starting…' : 'ComfyUI offline'}${c.unhealthy ? '<button type="button" class="comfy-start comfy-services">Open Services</button>' : ''}${startable ? '<button type="button" class="comfy-start">▶ Start it</button>' : ''}${missing || settingUp ? `<button type="button" class="comfy-start comfy-setup">${settingUp ? 'Show progress' : '⬇ Set it up'}</button>` : ''}`;
  el.title = c.ok ? `ComfyUI ${c.version || ''}${c.gpu ? ` on ${c.gpu}` : ''}`.trim() : c.error || '';
}

$('#wfpSelect').addEventListener('change', e => pickWorkflow(state.modelId, e.target.value));
$('#wfpEdit').addEventListener('click', () => editWorkflow($('#wfpSelect').value));
$('#wfpSettings').addEventListener('click', () => editWorkflow($('#wfpSelect').value, { focusSampler: true }));
for (const id of ['#wfpAdd', '#wfpAddFirst']) $(id).addEventListener('click', () => openWorkflowDialog({ modelId: state.modelId }));
$('#wfpAuto').addEventListener('change', e => {
  saved.set(autoRenderKey(state.modelId), e.target.checked);
  updateGenerateLabel();
  const flow = state.workflows.find(f => f.id === $('#wfpSelect').value);
  toast(e.target.checked ? `⚡ Auto-render on: new prompts go straight to “${flow?.name}”` : 'Auto-render off: hit ▶ Render when you\'re ready');
});

$('#reviewFirst').addEventListener('change', e => {
  saved.set(autoRenderKey(state.modelId), !e.target.checked);
  $('#wfpAuto').checked = !e.target.checked;
  updateGenerateLabel();
});

// Renders freshly written takes right away when the model's auto-render switch is on.
function autoRender(cards) {
  const m = modelById(state.entry?.modelId);
  if (!m || !saved.get(autoRenderKey(m.id), false) || !workflowsFor(m.id).length) return;
  cards.forEach(c => { if (c.rb && !c.interrupted) { c.auto = true; startRender(c); } }); // auto: the render tool counts these once
}

// ---------- batch (Fine-tune → Rendering) ----------
// Your saved batches. Each stands on its own: a name, how many images or videos, and whether they all come from one
// prompt (a new seed each) or each from its own prompt. Generate runs no batch, one of them, or all of them in order.
// Batches render, so they need a workflow; a chain has its own takes and renders, so they're off while one is set up.

const BATCH_MAX = 50; // the server allows as many
const batches = () => state.settings?.batches || [];
const batchAvailable = () => workflowsFor(state.modelId).length > 0 && !chainOn();
// A chain built on the Chains page runs on Generate, except with ✍️ your own prompt: its Then steps are written by the Brain.
const chainOn = () => state.chain.steps.length > 0 && !state.manual;
const outputWord = (n, kind = currentModel()?.kind) => `${kind === 'video' ? 'video' : 'image'}${n === 1 ? '' : 's'}`;
const batchLine = b => `${b.count} ${outputWord(b.count)}, ${b.mode === 'same' ? 'one prompt' : 'a different prompt each'}${b.sweep ? ' · settings cycle' : ''}`;
const cut = (str, n) => (str.length > n ? `${str.slice(0, n - 1)}…` : str);

// The batches the next Generate runs, in order ([] = none).
function pickedBatches() {
  if (!batchAvailable()) return [];
  if (state.batchPick === '*') return batches();
  const b = batches().find(x => x.id === state.batchPick);
  return b ? [b] : [];
}
function batchOn() {
  return pickedBatches().length > 0;
}

function renderBatch() {
  const list = batches();
  $('#batchesEmpty').hidden = list.length > 0;
  if (state.batchPick === '*' && list.length < 2) state.batchPick = list[0]?.id || '';
  if (state.batchPick && state.batchPick !== '*' && !list.some(b => b.id === state.batchPick)) state.batchPick = '';
  const picked = pickedBatches();
  const on = picked.length > 0;
  $('#batchBox').hidden = !batchAvailable();
  $('#wfpAutoRow').hidden = chainOn() || on || state.manual; // a batch (and your own prompt) always renders
  // How many renders each take gets: on Auto-render and as each take's Render bar starts, or step 1 of a chain.
  // A batch counts its own, and with your own prompt Takes is the count.
  $('#wfpRenders').hidden = !chainOn() && (on || state.manual);
  const pick = $('#batchPick');
  pick.innerHTML = '<option value="">No batch: use the takes above</option>'
    + list.map(b => `<option value="${esc(b.id)}">🎞 ${esc(b.name)} · ${esc(batchLine(b))}</option>`).join('')
    + (list.length > 1 ? `<option value="*">🎞 All ${list.length} batches, one after another</option>` : '');
  pick.value = state.batchPick;
  pick.disabled = !list.length;
  renderBatchRows(new Set(picked.map(b => b.id)));
  const total = picked.reduce((n, b) => n + b.count, 0);
  $('#batchHint').textContent = !list.length ? 'Make a batch: name it, say how many images or videos, and whether they share one prompt or each get their own.'
    : picked.length > 1 ? `Generate runs all ${picked.length} batches, one after another: ${total} ${outputWord(total)} in all.`
      : on ? `Generate runs “${picked[0].name}”: ${picked[0].mode === 'same' || state.manual ? `1 prompt, rendered ${total} times with a new seed each` : `${total} different prompts, each rendered once`}.`
        : 'Pick a batch above and Generate runs it.';
  // Takes (size and variations): a batch decides how many prompts get written.
  $('#varSeg').classList.toggle('locked', on);
  $$('#varSeg button').forEach(b => { b.disabled = on; });
  $('#varSeg').title = on ? 'Set by the selected batch' : '';
  renderManualDials();
}

// One row per batch. Not redrawn while you type in one (that would lose the cursor); a redraw keeps button focus.
function renderBatchRows(picked) {
  const box = $('#batchList');
  const active = document.activeElement;
  if (box.contains(active) && active.matches('input')) {
    $$('li', box).forEach(li => li.classList.toggle('on', picked.has(li.dataset.id)));
    return;
  }
  const keep = box.contains(active) ? { id: active.closest('li')?.dataset.id, sel: active.dataset.mode ? `[data-mode="${active.dataset.mode}"]` : '.b-del' } : null;
  box.innerHTML = batches().map(b => `
    <li data-id="${esc(b.id)}" class="${picked.has(b.id) ? 'on' : ''}">
      <input type="text" class="b-name" value="${esc(b.name)}" maxlength="60" spellcheck="false" aria-label="Batch name">
      <label class="b-count"><input type="number" min="1" max="${BATCH_MAX}" step="1" inputmode="numeric" value="${b.count}" aria-label="How many ${outputWord(2)} in ${esc(b.name)}"> <span>${outputWord(b.count)}</span></label>
      <div class="seg b-mode" role="radiogroup" aria-label="Prompts in ${esc(b.name)}">${[['same', '🔁 One prompt'], ['different', '🔀 A different prompt each']].map(([v, label]) =>
        `<button type="button" role="radio" data-mode="${v}" aria-checked="${b.mode === v}" class="${b.mode === v ? 'active' : ''}">${label}</button>`).join('')}</div>
      <button type="button" class="btn small b-cycle">${b.sweep ? "⚙ Edit cycle" : "⚙ Cycle settings"}</button>
      ${b.sweep ? `<p class="batch-cycle-summary">${esc(b.sweep.axes.map(a => `${a.label}: ${a.values.map(v => typeof v === 'boolean' ? v ? 'on' : 'off' : v).join(', ')}`).join(' · '))}</p>` : ''}
      <button type="button" class="icon-btn b-del" aria-label="Delete the batch ${esc(b.name)}" title="Delete this batch">✕</button>
    </li>`).join('');
  if (keep?.id) $(`li[data-id="${CSS.escape(keep.id)}"] ${keep.sel}`, box)?.focus();
}

// A simple, app-driven experiment: pick what changes and preview every render before saving.
async function editBatchCycle(batch) {
  const flow = activeFlow();
  if (!flow) throw new Error('Pick a model and workflow on Create first.');
  const data = await workflowParams(flow.id);
  const model = currentModel();
  const fields = (data.candidates?.params || []).filter(p => p.kind !== 'seed').map(p => ({ target: 'param', key: `${p.node}|${p.input}`, label: `${paramLabel(p)} · ${p.title}`, type: ['sampler', 'scheduler'].includes(p.kind) ? 'text' : 'number', options: p.options, kind: p.kind, example: String(p.value) }));
  if (flow.seed?.inputs) fields.unshift({ target: 'seed', key: 'seed', label: 'Seed', type: 'number', example: '0, 1, 2' });
  if (flow.maps.size) fields.push({ target: 'size', key: 'resolution', label: 'Size (width × height)', type: 'text', example: '1024×1024, 1280×720' }, { target: 'size', key: 'aspectRatio', label: 'Shape', type: 'text', example: '1:1, 16:9, 9:16' });
  if (flow.maps.duration) fields.push({ target: 'size', key: 'duration', label: 'Duration in seconds', type: 'duration', example: '3, 5, 8' });
  const loras = flowLoras(flow);
  for (const l of [...loras.own, ...loras.added.map(l => ({ ...l, key: `+${l.name}` }))]) {
    fields.push({ target: 'loraOn', key: l.key, label: `${loraShort(l.name)} · use`, type: 'boolean', example: 'on, off' });
    fields.push({ target: 'loraStrength', key: l.key, label: `${loraShort(l.name)} · strength`, type: 'number', example: '0.5, 0.8, 1' });
  }
  if (!fields.length) throw new Error('This workflow has no adjustable render settings.');
  const dlg = document.createElement('dialog');
  dlg.className = 'cycle-dialog';
  dlg.innerHTML = `<h2>Cycle render settings</h2><p>${esc(batch.name)} · ${esc(flow.name)}</p><p class="hint">The app cycles these settings itself. With one prompt, its words stay the same. Separate values with commas.</p><label class="field">How to cycle<select class="cycle-mode"><option value="cycle">Together: next value for each render, repeat shorter lists</option><option value="combinations">Every combination</option></select></label><div class="cycle-axes"></div><button type="button" class="btn small cycle-add">＋ Add a setting</button><p class="cycle-error warn-line" role="alert"></p><details class="cycle-preview"><summary>Preview the renders</summary><ol></ol></details><div class="row"><button type="button" class="btn primary cycle-save">Save cycle</button><button type="button" class="btn cycle-clear">Remove cycle</button><button type="button" class="btn cycle-cancel">Cancel</button></div>`;
  document.body.append(dlg);
  const fieldId = f => `${f.target}:${f.key}`;
  $('.cycle-mode', dlg).value = batch.sweep?.mode || 'cycle';
  const add = axis => {
    const row = document.createElement('div'); row.className = 'cycle-axis';
    row.innerHTML = `<select aria-label="Setting to cycle">${fields.map(f => `<option value="${esc(fieldId(f))}">${esc(f.label)}</option>`).join('')}</select><input aria-label="Values in order"><button type="button" class="icon-btn" aria-label="Remove setting">✕</button>`;
    const select = $('select', row), input = $('input', row);
    if (axis && !fields.some(f => fieldId(f) === fieldId(axis))) select.add(new Option(`Unavailable: ${axis.label}`, fieldId(axis)));
    if (axis) select.value = fieldId(axis);
    if (!select.value) select.selectedIndex = 0;
    const hint = () => { const f = fields.find(f => fieldId(f) === select.value); input.placeholder = f?.example || 'Remove this unavailable setting'; input.title = f?.options ? `Options: ${f.options.join(', ')}` : f?.example || ''; };
    input.value = axis ? axis.values.map(v => typeof v === 'boolean' ? v ? 'on' : 'off' : v).join(', ') : '';
    select.addEventListener('change', () => { input.value = ''; hint(); preview(); });
    input.addEventListener('input', preview);
    $('button', row).addEventListener('click', () => { row.remove(); preview(); });
    $('.cycle-axes', dlg).append(row); hint();
  };
  const read = () => normalizeSweep({ workflowId: flow.id, mode: $('.cycle-mode', dlg).value, axes: $$('.cycle-axis', dlg).map(row => {
    const f = fields.find(f => fieldId(f) === $('select', row).value);
    if (!f) throw new Error('A setting is no longer in this workflow. Remove its row or choose another setting.');
    const values = $('input', row).value.split(',').map(v => v.trim()).map(v => {
      if (!v) throw new Error(`Enter values for ${f.label}.`);
      if (f.type === 'boolean') { if (!/^(on|off|true|false)$/i.test(v)) throw new Error('Use on, off for LoRA switches.'); return /^(on|true)$/i.test(v); }
      if (f.type === 'number') {
        const n = Number(v); if (!Number.isFinite(n)) throw new Error(`${f.label} needs numbers.`);
        if (f.kind === 'steps' && (!Number.isInteger(n) || n < 1 || n > 1000)) throw new Error('Steps must be whole numbers from 1 to 1000.');
        if (['denoise', 'poseStart', 'poseEnd'].includes(f.kind) && (n < 0 || n > 1)) throw new Error(`${f.label} must be between 0 and 1.`);
        if (f.kind === 'cfg' && (n < 0 || n > 100)) throw new Error('Guidance must be between 0 and 100.');
        return n;
      }
      if (f.type === 'duration') { const n = Number.parseFloat(v); if (!Number.isFinite(n) || n < 1 || n > 20) throw new Error('Duration must be 1–20 seconds.'); return `${n}s`; }
      if (f.key === 'resolution') { if (!/^\d{2,4}\s*[x×]\s*\d{2,4}$/.test(v)) throw new Error('Write sizes as width × height, for example 1024×1024.'); return v.replace(/\s/g, '').replace('x', '×'); }
      if (f.key === 'aspectRatio' && !/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(v)) throw new Error('Write shapes as width:height, for example 16:9.');
      if (f.options && !f.options.includes(v)) throw new Error(`Choose an offered ${f.label}: ${f.options.join(', ')}.`);
      return v;
    });
    return { target: f.target, key: f.key, label: f.label, values };
  }) });
  function preview() {
    try {
      const sweep = read(), rows = sweepRows(sweep, batch.count);
      $('.cycle-error', dlg).textContent = '';
      $('.cycle-preview summary', dlg).textContent = `Preview ${rows.length} renders`;
      $('.cycle-preview ol', dlg).innerHTML = rows.map(row => `<li>${esc(row.map(a => `${a.label}: ${typeof a.value === 'boolean' ? a.value ? 'on' : 'off' : a.value}`).join(' · '))}</li>`).join('');
      $('.cycle-save', dlg).disabled = !sweep;
    } catch (err) { $('.cycle-error', dlg).textContent = err.message; $('.cycle-preview ol', dlg).replaceChildren(); $('.cycle-save', dlg).disabled = true; }
  }
  for (const axis of batch.sweep?.workflowId === flow.id ? batch.sweep.axes : [null]) add(axis);
  $('.cycle-add', dlg).addEventListener('click', () => { add(); preview(); });
  $('.cycle-mode', dlg).addEventListener('change', preview);
  $('.cycle-cancel', dlg).addEventListener('click', () => dlg.close());
  $('.cycle-clear', dlg).addEventListener('click', () => { updateBatch(batch.id, { sweep: null }); dlg.close(); });
  $('.cycle-save', dlg).addEventListener('click', () => {
    try { const sweep = read(); const count = sweepRows(sweep, batch.count).length; updateBatch(batch.id, { sweep, count }); dlg.close(); }
    catch (err) { $('.cycle-error', dlg).textContent = err.message; }
  });
  dlg.addEventListener('close', () => dlg.remove());
  preview(); dlg.showModal();
}

let batchSaving = Promise.resolve();
function saveBatches(list) {
  state.settings.batches = list;
  renderBatch();
  batchSaving = batchSaving
    .then(() => api('/api/settings', { method: 'PUT', body: { batches: list } }))
    .then(s => { if (state.settings.batches === list) { state.settings.batches = s.batches; renderBatch(); } })
    .catch(err => toast(`Couldn't save your batches: ${err.message}`, true));
  return batchSaving;
}
const updateBatch = (id, change) => saveBatches(batches().map(b => (b.id === id ? { ...b, ...change } : b)));
const batchOf = el => batches().find(b => b.id === el.closest('li')?.dataset.id);

function setBatchPick(value) {
  state.batchPick = value;
  saved.set('batchPick', value);
  renderBatch();
}
$('#batchPick').addEventListener('change', e => setBatchPick(e.target.value));
$('#batchAdd').addEventListener('click', () => {
  const list = batches();
  let n = list.length + 1;
  while (list.some(b => b.name === `Batch ${n}`)) n++;
  const b = { id: `b${Date.now().toString(36)}`, name: `Batch ${n}`, count: 4, mode: 'same' };
  state.batchPick = b.id; // a new batch is the one you're about to run
  saved.set('batchPick', b.id);
  saveBatches([...list, b]);
  const name = $(`#batchList li[data-id="${b.id}"] .b-name`);
  name?.focus();
  name?.select();
});
$('#batchList').addEventListener('input', e => {
  if (e.target.matches('.b-count input')) $('span', e.target.closest('.b-count')).textContent = outputWord(Number(e.target.value) || 0);
});
$('#batchList').addEventListener('change', e => {
  const b = batchOf(e.target);
  if (!b) return;
  if (e.target.matches('.b-name')) {
    const name = e.target.value.trim() || b.name;
    e.target.value = name;
    if (name !== b.name) updateBatch(b.id, { name });
  } else if (e.target.matches('.b-count input')) {
    const count = b.sweep?.mode === 'combinations' ? sweepRows(b.sweep, b.count).length : clampInt(e.target.value, 1, BATCH_MAX);
    e.target.value = count;
    if (count !== b.count) updateBatch(b.id, { count });
  }
});
// Enter in a batch's name or count keeps it, instead of submitting the form (= Generate).
$('#batchList').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); e.target.blur(); }
});
$('#batchList').addEventListener('click', e => {
  const b = batchOf(e.target);
  if (!b) return;
  const mode = e.target.closest('[data-mode]');
  if (e.target.closest('.b-cycle')) return editBatchCycle(b).catch(err => toast(err.message, true));
  if (mode && mode.dataset.mode !== b.mode) return updateBatch(b.id, { mode: mode.dataset.mode });
  if (!e.target.closest('.b-del')) return;
  const before = batches();
  const pickBefore = state.batchPick;
  saveBatches(before.filter(x => x.id !== b.id));
  // Undo puts back this one, where it was; batches made or changed since stay as they are.
  const undo = () => {
    const now = batches();
    if (!now.some(x => x.id === b.id)) now.splice(Math.min(before.findIndex(x => x.id === b.id), now.length), 0, b);
    saveBatches(now);
    setBatchPick(pickBefore);
    toast('↶ The batch is back');
  };
  toast(`🗑 Deleted the batch “${b.name}”`, false, { label: '↶ Undo', run: undo });
});

// Runs an order's batches one after another. Each is its own Generate: its own takes and Saved prompts entry, named after it.
async function runBatches(order) {
  const { batches: list, model: m } = order;
  const run = { list, index: 0, name: '', total: 0, done: 0, allDone: 0, stopped: false };
  state.batchRun = run;
  let ok = true;
  try {
    for (const [i, b] of list.entries()) {
      if (run.stopped) break;
      Object.assign(run, { index: i, name: b.name, total: b.count, done: 0 });
      const body = { ...order.body, variations: b.mode === 'different' && !order.body.manual ? b.count : 1, batch: b.name };
      closeRun();
      const entry = await runGeneration(body, m);
      if (!entry || run.stopped) { ok = Boolean(entry); break; }
      await renderBatchTakes(order.body.manual ? { ...b, mode: 'same' } : b, run, order.render, entry); // your own prompt: one, rendered that many times
      if (run.failed || !state.comfy?.ok) { ok = false; break; } // ComfyUI went away: the error is on screen, the rest would fail the same way
    }
  } catch (err) { ok = false; showError(friendly(err)); }
  finally { state.batchRun = null; setBusy(false); }
  setTitle(document.hidden && run.allDone ? '✓ Rendered' : '');
  const made = `${run.allDone} ${outputWord(run.allDone, m?.kind)}`;
  if (run.stopped) toast(`■ Batch stopped. ${made} finished, and they're kept${lineNote()}`);
  else if (ok && run.allDone) toast(`🎞 ${list.length > 1 ? `All ${list.length} batches` : `“${list[0].name}”`} done: ${made}`);
  return ok;
}

// One prompt: its take renders that many times. A prompt each: one take at a time (each render keeps a stream
// open, and the browser only allows a few per server, so 20 at once would stall the page).
async function renderBatchTakes(b, run, setup, entry) {
  // The stage shows something else (it was opened meanwhile): these wouldn't be the batch's takes.
  const moved = () => state.entry?.id !== entry.id && (run.stopped = true);
  if (moved()) return;
  const cards = state.cards.filter(c => c.rb && !c.interrupted);
  if (!cards.length) return;
  setBusy(false); // ■ Stop stays, for the batch
  if (b.sweep) {
    const rows = sweepRows(b.sweep, b.count);
    for (const [i, row] of rows.entries()) {
      if (run.stopped || moved()) break;
      const card = b.mode === 'same' ? cards[0] : cards[i];
      if (!card) break;
      card.rb.count = 1;
      const cycle = sweepSetup(setup, row, { aspectRatio: entry.aspectRatio, resolution: entry.resolution, duration: entry.duration });
      if (row.some(a => a.target === 'size' && a.key === 'aspectRatio') && !row.some(a => a.target === 'size' && a.key === 'resolution')) {
        const choices = sizeChoices(card.model, cycle.size.aspectRatio);
        cycle.size.resolution = resolutionFor({ ...card.model, resolutions: choices }, cycle.size.aspectRatio, cycle.size.resolution) ?? choices[0] ?? cycle.size.resolution;
      }
      const before = run.allDone;
      await startRender(card, { quiet: true, setup: cycle });
      if (!run.stopped && run.allDone === before) run.failed = true;
      if (run.failed || !state.comfy?.ok) break;
    }
    return;
  }
  if (b.mode === 'same') {
    cards[0].rb.count = b.count;
    await startRender(cards[0], { quiet: true, setup });
    return;
  }
  for (const c of cards) {
    if (run.stopped || moved()) break;
    c.rb.count = 1;
    await startRender(c, { quiet: true, setup });
    if (!state.comfy?.ok) break;
  }
}

let comfyLoading = null;
function loadComfyStatus() {
  comfyLoading ??= api('/api/comfy/status')
    .catch(err => ({ ok: false, error: err.message }))
    .then(st => {
      const cameBack = state.comfy && !state.comfy.ok && st.ok;
      state.comfy = st;
      comfyLoading = null;
      state.cards.forEach(updateRenderStatus);
      renderComfyState();
      if (cameBack) {
        toast('🎨 ComfyUI is connected');
        if (isView('settings')) loadServices();
      }
      // However it came back (this card's Start, Settings → Services, or by hand), "Can't reach ComfyUI" is no longer true.
      if (st.ok && $('#stageError').dataset.comfyDown) showError('');
      if (st.ok) {
        checkWorkflowUpdates();
        const m = currentModel();
        if (m && workflowsFor(m.id).length) checkWorkflowModels(activeWorkflowId(m.id));
        if (state.workflows.length) loadHealth(); // the server's check over every workflow (cached; fresh when ComfyUI just came back)
      } else renderComfyHealth();
      return st;
    });
  return comfyLoading;
}
// While ComfyUI is down and there's something to render with, keep checking so it reconnects on its own.
setInterval(() => { if (state.workflows.length && state.comfy && !state.comfy.ok && !document.hidden) loadComfyStatus(); }, 6000);

// ---------- renders on a take ----------

const ASPECT_CSS = ratio => {
  const m = /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/.exec(String(ratio || '').trim());
  return m ? `${m[1]} / ${m[2]}` : '1';
};
// The shape a size renders in: an exact size's own (1376×768 wins over a Shape that doesn't match it), else the Shape.
const SIZE_CSS = size => ASPECT_CSS(/^\d+\s*[×x]\s*\d+$/.test(String(size?.resolution || '').trim()) ? size.resolution : size?.aspectRatio);
// The shape a render came out in (its own size), for its tile; null when it has none (sound, or an old render).
const RENDER_CSS = it => (it.file.kind !== 'audio' && /^\d+\s*[×x]\s*\d+$/.test(String(it.render.size || '').trim()) ? ASPECT_CSS(it.render.size) : null);

function mediaTag(file, { hover = false, controls = false } = {}) {
  const src = `/renders/${encodeURIComponent(file.file)}`;
  if (file.kind === 'video' && hover) {
    const still = posterCache.get(file.file);
    return `<video src="${src}" muted loop playsinline preload="none" data-hover${still ? ` poster="${still}"` : ''}></video>`;
  }
  // (The lightbox's video gets its sound and starts playing in lbSound.)
  if (file.kind === 'video') return `<video src="${src}"${controls ? ' controls' : ' muted'} loop playsinline preload="metadata"></video>`;
  if (file.kind === 'audio') return controls ? `<audio src="${src}" controls autoplay></audio>` : '<span aria-hidden="true">🔊</span>';
  return `<img src="${src}" alt="" loading="lazy">`;
}

// Video thumbnails show a still of their first frame and play only while hovered. A page of paused videos goes
// blank at random: the browser suspends idle video players, and a suspended one drops its picture. The stills
// are made once per file, in this page only (never saved), two at a time, as tiles scroll into view.
const posterCache = new Map(); // file → data URL
const posterJobs = new Map(); // file → Promise
let posterRunning = 0;
const posterQueue = [];

function capturePoster(file) {
  if (!posterJobs.has(file)) {
    posterJobs.set(file, new Promise(resolve => { posterQueue.push({ file, resolve }); pumpPosters(); }));
  }
  return posterJobs.get(file);
}

function pumpPosters() {
  while (posterRunning < 2 && posterQueue.length) {
    const { file, resolve } = posterQueue.shift();
    posterRunning++;
    const v = Object.assign(document.createElement('video'), { muted: true, preload: 'auto', playsInline: true });
    let settled = false;
    const finish = url => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      v.removeAttribute('src');
      v.load(); // lets the browser free the player
      if (url) posterCache.set(file, url); else posterJobs.delete(file); // a failure may be retried later
      posterRunning--;
      resolve(url);
      pumpPosters();
    };
    const timer = setTimeout(() => finish(null), 20000);
    v.addEventListener('loadeddata', () => { v.currentTime = Math.min(0.1, (v.duration || 1) / 2); }, { once: true });
    v.addEventListener('seeked', () => {
      try {
        const scale = Math.min(1, 640 / (v.videoWidth || 640));
        const c = Object.assign(document.createElement('canvas'), { width: Math.round(v.videoWidth * scale) || 1, height: Math.round(v.videoHeight * scale) || 1 });
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        finish(c.toDataURL('image/jpeg', 0.82));
      } catch { finish(null); }
    }, { once: true });
    v.addEventListener('error', () => { finish(null); renderMaybeGone(file); }, { once: true });
    v.src = `/renders/${encodeURIComponent(file)}`;
  }
}

// A render whose file was moved or deleted outside the app while the page shows it leaves quietly, wherever it is.
// (The server already leaves such renders out of what it sends; this covers what's on screen when it happens.)
// A video tile only loads its file when hovered, so its still (above) is what notices.
const goneFiles = new Set();
async function renderMaybeGone(file) {
  if (!file || goneFiles.has(file)) return;
  const res = await fetch(`/renders/${encodeURIComponent(file)}`, { headers: { Range: 'bytes=0-0' } }).catch(() => null);
  if (res?.status !== 404 || goneFiles.has(file)) return; // there after all (a browser that can't play it, say)
  goneFiles.add(file);
  const seen = new Set();
  let held = false;
  for (const e of [state.entry, ...state.history, ...sessionCache.values(), ...(state.run?.entries || [])]) {
    if (!e?.variations || seen.has(e)) continue;
    seen.add(e);
    for (const v of e.variations) {
      if (!v.renders?.some(r => (r.files || []).some(f => f.file === file))) continue;
      held = true;
      for (const r of v.renders) r.files = (r.files || []).filter(f => f.file !== file);
      v.renders = v.renders.filter(r => r.files.length);
    }
  }
  if (!held) return;
  state.cards.forEach(c => { if (!c.interrupted) renderTiles(c); });
  renderReel();
  if (isView('gallery')) renderReel();
  if (isView('history')) renderHistory();
}
document.addEventListener('error', e => {
  const src = (e.target?.getAttribute?.('src') || '').split('?')[0];
  if (src.startsWith('/renders/')) renderMaybeGone(decodeURIComponent(src.slice('/renders/'.length)));
}, true);

const fileOf = v => decodeURIComponent(v.getAttribute('src').split('/').pop());
const posterSeen = new IntersectionObserver(entries => {
  for (const { target: v, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    posterSeen.unobserve(v);
    capturePoster(fileOf(v)).then(url => { if (url) v.poster = url; });
  }
}, { rootMargin: '400px' });
const needsPoster = root => root.querySelectorAll?.('video[data-hover]:not([poster])').forEach(v => posterSeen.observe(v));
new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(n => {
  if (n.nodeType !== 1) return;
  if (n.matches('video[data-hover]:not([poster])')) posterSeen.observe(n);
  needsPoster(n);
}))).observe(document.body, { childList: true, subtree: true });

// Hovering a video tile plays it; leaving goes back to its still (load() shows the poster again and frees the player).
// hoverHold: a tile whose preview waits until you leave it. The viewer closes over the tile you opened it from, with
// the pointer still on it, and the preview starting by itself right then looked like the video you'd just closed
// (or paused) playing on. The pointer's place is kept for that (elementFromPoint once the viewer is gone).
let hoverHold = null;
const pointer = { x: -1, y: -1 };
for (const type of ['mousemove', 'mousedown']) document.addEventListener(type, e => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true });
document.addEventListener('mouseover', e => {
  const v = e.target.closest?.('[data-hover]') || e.target.closest?.('.rtile, .gtile, .hthumb')?.querySelector('video[data-hover]');
  if (v && hoverHold?.contains(v)) return;
  hoverHold = null;
  if (v) v.play().catch(() => {});
});
document.addEventListener('mouseout', e => {
  const host = e.target.closest?.('.rtile, .gtile, .hthumb');
  const v = host?.querySelector('video[data-hover]');
  if (v && !host.contains(e.relatedTarget)) { v.pause(); if (v.poster) v.load(); if (host === hoverHold) hoverHold = null; }
});
// The tile under the pointer keeps its still until you move to another one (see hoverHold).
function holdHoverUnderPointer() {
  const host = document.elementFromPoint(pointer.x, pointer.y)?.closest?.('.rtile, .gtile, .hthumb') || null;
  const v = host?.querySelector('video[data-hover]');
  if (v) { v.pause(); if (v.poster) v.load(); }
  hoverHold = host;
}

function renderZone(card) {
  const zone = $('.render-zone', card.el);
  const entry = state.entry;
  if (!zone || !entry || card.interrupted) { if (zone) zone.hidden = true; return; }
  const writing = !entry.id; // greyed out until the take is written, so the take doesn't grow when it's done
  const model = card.model;
  const flows = renderFlowsFor(model);
  zone.hidden = false;
  zone.inert = writing;
  let bar = '';
  if (flows.length) {
    card.rb ??= { count: state.chain.renders }; // starts from Renders per take in Fine-tune → Rendering
    if (!flows.some(f => f.id === card.rb.workflowId)) {
      const last = takeRenders(card).at(-1)?.workflowId;
      card.rb.workflowId = flows.find(f => f.id === last)?.id || activeWorkflowId(model.id) || flows.find(f => !renderInputNeed(f, entry))?.id || flows[0].id;
    }
    const name = card.el.getAttribute('aria-label');
    bar = `<div class="render-bar">
      <span class="rb-title">🎨 Render</span>
      <select class="rb-wf" aria-label="Workflow for ${esc(name)}">${renderFlowOptions(model, card.rb.workflowId, entry)}</select>
      <button type="button" class="chip-btn" data-workflow-help aria-haspopup="dialog">Help</button>
      <button type="button" class="icon-btn rb-tune" title="This take's settings: shape, size, duration, seed, steps, CFG, sampler and LoRA strengths, for its renders only" aria-label="This take's settings" aria-expanded="${card.rb.panelOpen ? 'true' : 'false'}">⚙</button>
      <div class="seg rb-count" role="radiogroup" aria-label="How many renders">${[1, 2, 3, 4].map(n => `<button type="button" role="radio" data-value="${n}">×${n}</button>`).join('')}</div>
      <button type="button" class="chip-btn rb-seed" aria-pressed="${card.rb.lockSeed}"></button>
      <span class="rb-status" aria-live="polite"></span>
      <button type="button" class="btn small primary rb-go">▶ Render</button>
      <div class="rb-settings" aria-label="Current sampler settings"></div>
      <div class="rb-panel" aria-label="This take's settings"${card.rb.panelOpen ? '' : ' hidden'}></div>
    </div>`;
  } else if (model && !saved.get('hideRenderHint', false)) {
    bar = `<div class="render-hint"><span>🎨 Want the ${model.kind === 'video' ? 'video' : 'image'} too? Render it with ComfyUI on your own GPU.</span><span class="spacer"></span><button type="button" class="btn small rh-add">＋ Add a workflow</button><button type="button" class="icon-btn rh-x" aria-label="Hide this tip">✕</button></div>`;
  }
  zone.innerHTML = `${bar}<div class="renders" aria-label="Renders"></div>`;
  const bar$ = $('.render-bar', zone);
  if (bar$) {
    setActive($('.rb-count', bar$), card.rb.count);
    updateSeedChip(card);
    $('.rb-wf', bar$).addEventListener('change', e => {
      setTakeWorkflow(card, e.target.value);
      renderSharedBar(entry, writing);
    });
    $('.rb-tune', bar$).addEventListener('click', () => toggleTakePanel(card));
    if (card.rb.panelOpen) renderTakePanel(card);
    updateSettingsLine(card);
    $('.rb-count', bar$).addEventListener('click', e => { const b = e.target.closest('button'); if (b) { card.rb.count = Number(b.dataset.value); setActive($('.rb-count', bar$), card.rb.count); updateSeedChip(card); } });
    $('.rb-seed', bar$).addEventListener('click', () => toggleTakePanel(card, true));
    $('.rb-go', bar$).addEventListener('click', () => startRender(card));
  }
  $('.rh-add', zone)?.addEventListener('click', () => openWorkflowDialog({ modelId: model.id }));
  $('.rh-x', zone)?.addEventListener('click', () => { saved.set('hideRenderHint', true); state.cards.forEach(renderZone); toast('Tip hidden. Add workflows any time in Models.'); });
  renderTiles(card);
  if (!writing) updateRenderStatus(card);
}

// What a workflow will actually use (sampler, steps, CFG, seed), as small chips.
function settingsHtml(flow) {
  const s = flow?.settings || {};
  const bits = [
    s.sampler && `${s.sampler}${s.scheduler ? ` · ${s.scheduler}` : ''}`,
    s.steps != null && `${s.steps} steps`,
    s.cfg != null && `CFG ${s.cfg}${Number(s.cfg) === 1 ? ' 🔒' : ''}`,
    s.denoise != null && flow?.maps?.image && `denoise ${Number(s.denoise).toFixed(2)}`,
    loraCount(flow) && `🧬 ${loraCount(flow)} LoRA${loraCount(flow) > 1 ? 's' : ''}`,
  ].filter(Boolean);
  return bits.length ? bits.map(b => `<span>${esc(b)}</span>`).join('') : '<span>workflow defaults</span>';
}

// The size a take renders at when its ⚙ has none of its own: what size and variations says now (changed after the prompt was
// written, it still counts), for takes of the model size and variations is set for; else the size it was written for.
function stepSize(card) {
  const entry = state.entry;
  if (!card?.model || card.model.id !== currentModel()?.id || $('#resolutionField').hidden) return null;
  const resolution = $('#resolution').value;
  if (!resolution || resolution === CUSTOM_RES) return null;
  return { aspectRatio: $('#aspect').value || entry?.aspectRatio, resolution, duration: durationValue() || entry?.duration || '' };
}

// A picture prompt can be re-rendered as a video: use the chosen model's usual duration when the take has none.
function takeRenderSize(card) {
  const entry = state.entry || {};
  const size = card.rb?.size || stepSize(card) || { aspectRatio: entry.aspectRatio, resolution: entry.resolution, duration: entry.duration };
  const flow = state.workflows.find(f => f.id === card.rb?.workflowId);
  const model = modelById(flow?.modelId) || card.model;
  return { ...size, duration: size.duration || (model?.kind === 'video' ? model.defaults?.duration || '5s' : '') };
}

// One line under the render bar: what this workflow will actually use.
function updateSettingsLine(card) {
  const line = $('.rb-settings', card.el);
  const flow = state.workflows.find(f => f.id === card.rb?.workflowId);
  if (!line || !flow) return;
  const stale = state.wfStale.has(flow.id);
  const ownBits = card.rb?.size ? [`${card.rb.size.aspectRatio} · ${card.rb.size.resolution}${card.rb.size.duration ? ` · ${card.rb.size.duration}` : ''}`] : [];
  if (card.rb?.overrides) ownBits.push('own sampler settings');
  if (card.rb?.loras) ownBits.push('own LoRA settings');
  line.innerHTML = `${stale ? '<button type="button" class="chip-btn rb-stale" title="This workflow was saved again in ComfyUI after you added it">↻ Changed in ComfyUI · Update</button>' : ''}${settingsHtml(card.rb.loras ? { ...flow, loras: { ...flow.loras, ...takeLoras(card.rb, flow) } } : flow)}${ownBits.map(b => `<span class="rb-own" title="Set with ⚙ on this take">⚙ ${esc(b)}</span>`).join('')}`;
  // The details are in Fine-tune → Rendering already: on the take they live in the ⚙ button's tooltip.
  const tune = $('.rb-tune', card.el);
  if (tune) tune.title = `Sampler settings: ${[...line.querySelectorAll(':scope > span')].map(x => x.textContent).join(', ')}. Click to change.`;
  $('.rb-stale', line)?.addEventListener('click', e => updateWorkflow(flow.id, { btn: e.currentTarget }));
}

const SEED_ICON = { fixed: '🔒', increment: '＋1', decrement: '−1' };
function updateSeedChip(card) {
  const chip = $('.rb-seed', card.el);
  if (!chip) return;
  const s = state.workflows.find(f => f.id === card.rb?.workflowId)?.seed;
  chip.hidden = !s?.inputs;
  if (!s?.inputs) return;
  const own = card.rb.seed;
  // A fixed seed with ×2–×4: the renders after the first take the next seeds (4242, 4243…), and the chip says so.
  const fixed = own ? (own.mode === 'fixed' ? Number(own.value) : null) : s.mode === 'fixed' ? Number(s.value) : null;
  const n = card.rb.count || 1;
  const seeds = fixed != null && n > 1 ? `Seeds ${fixed}–${fixed + n - 1}` : null;
  chip.textContent = own ? (own.mode === 'fixed' ? `🔒 ${seeds || `Seed ${own.value}`}` : '🎲 Random seed') : s.mode === 'random' ? '🎲 Random seed' : `${SEED_ICON[s.mode]} ${s.mode === 'fixed' && seeds ? seeds : `Seed ${s.value}`}`;
  chip.title = `${own ? 'This take\'s own seed (⚙). Click to change it' : 'The workflow\'s seed, as set in Fine-tune → Rendering. Click to give this take its own'}${seeds ? `. With ×${n}, the first render uses seed ${fixed} and each next one the seed after it, so they differ` : ''}`;
  $$('.rb-count button', card.el).forEach(b => { b.title = fixed != null && Number(b.dataset.value) > 1 ? `${b.dataset.value} renders: seed ${fixed}, then ${fixed + 1}…` : ''; });
}

// ---------- ⚙ this take's settings ----------
// Every knob a render of this take uses, on the take itself: shape, size and duration (the set's unless changed
// here), seed, every sampler setting the workflow has, and its LoRAs' switches and strengths. What's set here is
// this take's alone: Fine-tune → Rendering and the other takes keep theirs. ↺ gives it all back to Fine-tune → Rendering.
const takeParamCache = new Map(); // workflow id → { at, data }
async function workflowParams(id) {
  const hit = takeParamCache.get(id);
  if (hit && Date.now() - hit.at < 60_000 && !state.wfStale.has(id)) return hit.data;
  const data = await api(`/api/workflows/${id}`);
  takeParamCache.set(id, { at: Date.now(), data });
  return data;
}
// A take's LoRAs: Fine-tune → Rendering's, with only what you changed in the take's ⚙ on top (rb.loras: { tweaks: by node key,
// added: by file name }), so a LoRA switched in Fine-tune → Rendering reaches every take that didn't change that one itself.
function takeLoras(rb, flow) {
  const l = flow?.loras || { tweaks: {}, added: [] };
  const mine = rb?.loras || { tweaks: {}, added: {} };
  const tweaks = { ...(l.tweaks || {}) };
  for (const [k, v] of Object.entries(mine.tweaks || {})) tweaks[k] = { ...tweaks[k], ...v };
  return { tweaks, added: (l.added || []).map(a => ({ ...a, ...mine.added?.[a.name] })) };
}
const takeHasOwn = card => Boolean(card.rb && (card.rb.size || card.rb.seed || card.rb.overrides || card.rb.loras));
function toggleTakePanel(card, open = !card.rb.panelOpen) {
  card.rb.panelOpen = open;
  const panel = $('.rb-panel', card.el);
  const tune = $('.rb-tune', card.el);
  if (!panel) return;
  panel.hidden = !open;
  tune?.setAttribute('aria-expanded', String(open));
  if (open) renderTakePanel(card);
}
async function renderTakePanel(card) {
  const revision = card.panelRevision = (card.panelRevision || 0) + 1;
  const panel = $('.rb-panel', card.el);
  const flow = state.workflows.find(f => f.id === card.rb?.workflowId);
  const entry = state.entry;
  const m = modelById(flow?.modelId) || card.model;
  if (!panel || !flow || !entry || !m) return;
  if (!panel.children.length) panel.innerHTML = '<p class="muted small">Reading the workflow…</p>';
  let data;
  try { data = await workflowParams(flow.id); } catch (err) { panel.innerHTML = `<p class="warn-line">⚠️ ${esc(friendly(err))}</p>`; return; }
  if ($('.rb-panel', card.el) !== panel || panel.hidden || card.panelRevision !== revision || card.rb.workflowId !== flow.id) return;
  const rb = card.rb;
  const params = (data.candidates?.params || []).filter(p => p.kind !== 'seed');
  const overrides = rb.overrides ?? data.overrides ?? {};
  const size = takeRenderSize(card);
  const aspects = [...new Set([...(m.aspectRatios || []), size.aspectRatio].filter(Boolean))];
  const shapeSizes = sizeChoices(m, size.aspectRatio);
  const best = recommendedSize(m, shapeSizes);
  const yours = ownSizes(m).filter(r => !shapeSizes.includes(r)); // the sizes you typed in your inputs, in any shape
  const sizes = [...new Set([...shapeSizes, size.resolution, ...yours].filter(Boolean))];
  const seedInputs = Boolean(flow.seed?.inputs);
  const seed = rb.seed || (flow.seed?.mode === 'random' || !flow.seed ? { mode: 'random', value: flow.seed?.value ?? 0 } : { mode: 'fixed', value: flow.seed.value });
  const { own, added } = flowLoras(rb.loras ? { ...flow, loras: { ...flow.loras, ...takeLoras(rb, flow) } } : flow);
  const nodes = new Set(params.map(p => p.node));
  const field = p => {
    const key = `${p.node}|${p.input}`;
    const current = overrides[key] ?? p.value;
    const locked = p.kind === 'cfg' && Number(p.value) === 1 && overrides[key] === undefined;
    const control = p.options ? `<select data-key="${esc(key)}">${p.options.map(o => `<option value="${esc(o)}"${o === String(current) ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`
      : `<input type="${p.kind === 'sampler' || p.kind === 'scheduler' ? 'text' : 'number'}" data-key="${esc(key)}" value="${esc(current)}" ${p.kind === 'cfg' ? 'step="0.1" min="0"' : ['denoise', 'poseStart', 'poseEnd'].includes(p.kind) ? 'step="0.01" min="0" max="1"' : ['pose', 'identity'].includes(p.kind) ? 'step="0.05" min="0" max="10"' : p.kind === 'steps' ? 'step="1" min="1"' : 'step="1" min="0"'}${locked ? ' disabled' : ''}>`;
    return `<label class="sp-field${String(current) !== String(p.value) ? ' edited' : ''}" data-kind="${p.kind}" data-key="${esc(key)}" title="${esc(PARAM_TIP[p.kind] || `Workflow value: ${p.value}`)}"><span>${esc(paramLabel(p))}${nodes.size > 1 ? ` <small>${esc(p.title)}</small>` : ''}${locked ? ' <button type="button" class="sp-unlock" title="CFG 1 is what distilled, turbo and lightning models need. Unlock only if you know this model takes more.">🔒</button>' : ''}</span>${control}</label>`;
  };
  const lora = (l, key) => `<li class="rb-lora${l.on ? '' : ' off'}" data-key="${esc(key)}">
      <label class="switch mini" title="${l.on ? 'On' : 'Off'}"><input type="checkbox" class="lr-on"${l.on ? ' checked' : ''} aria-label="Use ${esc(loraShort(l.name))} for this take"><span class="track" aria-hidden="true"></span></label>
      <span class="lr-name" title="${esc(l.name)}">${esc(loraShort(l.name))}</span>
      <input type="number" class="lr-num" step="0.05" value="${Number(l.strength).toFixed(2)}" aria-label="Strength of ${esc(loraShort(l.name))} for this take"${l.on ? '' : ' disabled'}>
    </li>`;
  const opt = (v, label = v, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
  const defaultNote = flow.id === activeWorkflowId(currentModel()?.id) ? 'the same as your Create settings' : `using ${flow.name} settings`;
  panel.innerHTML = `
    <div class="rb-row">
      <span class="rb-ptitle">⚙ ${card.shared ? 'Selected takes’ settings' : "This take's settings"}</span>
      <span class="muted small">${takeHasOwn(card) ? 'custom settings for this take' : esc(defaultNote)}</span>
      <button type="button" class="chip-btn rb-same"${card.shared || takeHasOwn(card) ? '' : ' disabled'}>↺ Same as Fine-tune → Rendering</button>
    </div>
    <div class="rb-row rb-size-row">
      ${flow.maps?.size ? `<label>Shape<select class="rb-aspect" aria-label="Shape for this take">${aspects.map(a => opt(a, a, size.aspectRatio)).join('')}</select></label>
      <label>Size<select class="rb-size" aria-label="Size for this take">${sizeOptionsHtml(m, sizes.filter(r => !yours.includes(r)), yours, size.resolution, best)}</select></label>` : ''}
      ${m.kind === 'video' && flow.maps?.duration ? `<label>Duration<span class="rb-dur"><input type="number" class="rb-duration" min="1" max="20" step="1" value="${Number.parseFloat(size.duration) || 5}" aria-label="Seconds for this take"> s</span></label>` : ''}
      ${seedInputs ? `<label>Seed<span class="rb-seedwrap"><span class="seg rb-seedmode" role="radiogroup" aria-label="Seed for this take"><button type="button" role="radio" data-value="random" aria-checked="${seed.mode === 'random'}" class="${seed.mode === 'random' ? 'active' : ''}">🎲 New each render</button><button type="button" role="radio" data-value="fixed" aria-checked="${seed.mode === 'fixed'}" class="${seed.mode === 'fixed' ? 'active' : ''}">🔒 Fixed</button></span><input type="number" class="rb-seedval" min="0" step="1" value="${seed.value ?? 0}" aria-label="Seed number for this take"${seed.mode === 'fixed' ? '' : ' disabled'}></span></label>` : ''}
    </div>
    ${params.length ? `<div class="sp-grid rb-params">${params.map(field).join('')}</div>` : ''}
    ${own.length || added.length ? `<ul class="rb-loras">${own.map(l => lora(l, l.key)).join('')}${added.map((l, i) => lora(l, `+${i}`)).join('')}</ul>` : ''}
    <p class="muted small">${card.shared ? 'Changes apply to the selected takes.' : "Only this take's renders use these."} ＋ Add LoRA and the workflow itself live in Fine-tune → Rendering.</p>`;
  if (card.shared) {
    panel.querySelectorAll('[aria-label]').forEach(el => el.setAttribute('aria-label', el.getAttribute('aria-label').replaceAll('this take', 'selected takes')));
    $('.rb-row .muted', panel).textContent = 'changes apply to every selected take';
  }
  const refresh = change => { if (change) card.changed?.(change); updateSettingsLine(card); updateSeedChip(card); $('.rb-same', panel).disabled = !card.shared && !takeHasOwn(card); $('.rb-row .muted', panel).textContent = card.shared ? 'changes apply to every selected take' : takeHasOwn(card) ? 'custom settings for this take' : defaultNote; };
  const sizeNow = () => ({ aspectRatio: $('.rb-aspect', panel)?.value ?? size.aspectRatio, resolution: $('.rb-size', panel)?.value ?? size.resolution, duration: $('.rb-duration', panel) ? `${clampInt(Number($('.rb-duration', panel).value) || 1, 1, 20)}s` : size.duration });
  $('.rb-aspect', panel)?.addEventListener('change', () => {
    const next = sizeNow();
    const choices = sizeChoices(m, next.aspectRatio);
    const follow = best && next.resolution === best ? recommendedSize(m, choices) : null;
    next.resolution = follow ?? resolutionFor({ ...m, resolutions: choices }, next.aspectRatio, next.resolution) ?? choices[0] ?? next.resolution;
    rb.size = next;
    renderTakePanel(card);
    refresh({ sizeKeys: ['aspectRatio', 'resolution'] });
  });
  for (const sel of ['.rb-size', '.rb-duration']) $(sel, panel)?.addEventListener('change', () => {
    rb.size = sizeNow();
    const shape = yours.includes(rb.size.resolution) && sizeShapeOf(m, rb.size.resolution); // one of your sizes brings its shape
    if (shape && shape !== rb.size.aspectRatio) { rb.size.aspectRatio = shape; renderTakePanel(card); }
    refresh({ sizeKeys: sel === '.rb-duration' ? ['duration'] : ['aspectRatio', 'resolution'] });
  });
  $('.rb-seedmode', panel)?.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    setActive($('.rb-seedmode', panel), b.dataset.value);
    $('.rb-seedval', panel).disabled = b.dataset.value !== 'fixed';
    rb.seed = { mode: b.dataset.value, value: clampInt(Number($('.rb-seedval', panel).value) || 0, 0, 2 ** 48) };
    refresh({ field: 'seed' });
  });
  $('.rb-seedval', panel)?.addEventListener('change', e => { rb.seed = { mode: 'fixed', value: clampInt(Number(e.target.value) || 0, 0, 2 ** 48) }; setActive($('.rb-seedmode', panel), 'fixed'); refresh({ field: 'seed' }); });
  $('.rb-params', panel)?.addEventListener('change', e => {
    const el = e.target.closest('[data-key]');
    if (!el) return;
    const p = params.find(x => `${x.node}|${x.input}` === el.dataset.key);
    const raw = el.value;
    const value = p.kind === 'sampler' || p.kind === 'scheduler' ? String(raw).trim() : Number(raw);
    if (p.kind !== 'sampler' && p.kind !== 'scheduler' && !Number.isFinite(value)) { el.value = String(overrides[el.dataset.key] ?? p.value); return; }
    const next = { ...(rb.overrides ?? data.overrides ?? {}) };
    if (String(value) === String(p.value)) delete next[el.dataset.key]; else next[el.dataset.key] = value;
    rb.overrides = next;
    el.closest('.sp-field').classList.toggle('edited', String(value) !== String(p.value));
    refresh({ param: el.dataset.key, value, defaults: data.overrides });
  });
  $$('.sp-unlock', panel).forEach(b => b.addEventListener('click', () => { const f = b.closest('.sp-field'); $('input', f).disabled = false; b.remove(); $('input', f).focus(); }));
  $('.rb-loras', panel)?.addEventListener('change', e => {
    const li = e.target.closest('.rb-lora');
    if (!li) return;
    const base = rb.loras ?? { tweaks: {}, added: {} }; // only what changed in this take
    const on = $('.lr-on', li).checked;
    const strength = Number($('.lr-num', li).value);
    const key = li.dataset.key;
    if (key.startsWith('+')) { const l = flow.loras?.added?.[Number(key.slice(1))]; if (l) base.added[l.name] = { on, strength: Number.isFinite(strength) ? strength : l.strength }; } else base.tweaks[key] = { on, strength: Number.isFinite(strength) ? strength : (flow.loras.nodes.find(n => n.key === key)?.strength ?? 1) };
    rb.loras = base;
    li.classList.toggle('off', !on);
    $('.lr-num', li).disabled = !on;
    refresh({ lora: { section: key.startsWith('+') ? 'added' : 'tweaks', key: key.startsWith('+') ? flow.loras.added[Number(key.slice(1))].name : key, value: e.target.classList.contains('lr-on') ? { on } : { strength: Number.isFinite(strength) ? strength : 1 } } });
  });
  $('.rb-same', panel).addEventListener('click', () => { rb.size = rb.seed = rb.overrides = rb.loras = null; renderTakePanel(card); refresh({ reset: true }); toast(card.shared ? '↺ Selected takes use your Create size and render settings again' : '↺ This take uses your Create size and render settings again'); });
}

function updateRenderStatus(card) {
  const status = $('.rb-status', card.el);
  if (!status) return;
  const c = state.comfy;
  status.innerHTML = !c ? '' : c.ok ? '' : `<span class="dot bad"></span> ComfyUI offline`;
  status.title = c && !c.ok ? c.error : '';
}

const takeRenders = card => state.entry?.variations?.[card.index]?.renders || [];

function renderTiles(card) {
  const box = $('.renders', card.el);
  if (!box) return;
  const items = takeRenders(card).slice().reverse().flatMap(r => r.files.map(f => ({ entry: state.entry, index: card.index, render: r, file: f })));
  const ar = SIZE_CSS(state.entry);
  const video = animateTarget();
  const picking = pickStep() != null;
  // The same tiles as last time: left as they are (a redraw replays their entrance, so they'd jump up under the
  // mouse, and stops the video playing under it).
  const key = JSON.stringify([items.map(it => [it.render.id, it.file.file, it.render.secs, it.render.seed]), [...card.running.keys()], card.pending && !card.running.size, ar, video?.id, picking ? [...state.run.picks] : null, picking ? items.map(it => continuedFrom(state.run, it)) : null, items.map(goingIdOf)]);
  if (box.dataset.key === key && box.children.length) return;
  box.dataset.key = key;
  const tiles = items.map((it, n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `rtile${it.file.kind === 'audio' ? ' audio' : ''}`;
    b.dataset.key = galleryKey(it);
    b.style.setProperty('--ar', RENDER_CSS(it) || ar); // its own shape: a take can render at a size of its own
    b.setAttribute('aria-label', `Open render ${n + 1}${it.render.seed != null ? `, seed ${it.render.seed}` : ''}`);
    b.innerHTML = `${mediaTag(it.file, { hover: true })}${it.file.kind === 'video' ? '<span class="rt-kind">▶ video</span>' : ''}<span class="rt-meta">${it.render.seed != null ? `seed ${it.render.seed}` : ''}${it.render.secs ? ` · ${it.render.secs}s` : ''}</span>`;
    b.addEventListener('click', () => {
      const all = state.cards.flatMap(c => takeRenders(c).slice().reverse().flatMap(r => r.files.map(f => ({ entry: state.entry, index: c.index, render: r, file: f }))));
      openLightbox(all, Math.max(0, all.findIndex(x => galleryKey(x) === galleryKey(it))));
    });
    const gid = goingIdOf(it);
    if (gid) { // waiting to be deleted: greyed, with the seconds left and ↶ Undo
      const cell = document.createElement('div');
      cell.className = 'rcell going';
      cell.append(b, goingOverlay(gid));
      return cell;
    }
    if (it.file.kind !== 'image' || (!video && !picking)) return b;
    const cell = document.createElement('div');
    cell.className = 'rcell';
    const go = Object.assign(document.createElement('button'), { type: 'button', className: 'rt-next' });
    if (picking) {
      // In a chain run: choose which renders go on to the next step.
      const on = state.run.picks.has(pickKey(it));
      const used = continuedFrom(state.run, it);
      go.classList.add('rt-pick');
      go.classList.toggle('on', on);
      go.textContent = on ? '✓ Picked' : used ? '↳ Used' : '☐ Pick';
      go.title = used && !on ? 'This one already went on to the next step. Pick it to send it again' : 'Send this one on to the next step';
      go.setAttribute('aria-pressed', on);
      go.setAttribute('aria-label', `Pick render ${n + 1} for the next step`);
      go.addEventListener('click', () => togglePick(it));
    } else {
      go.textContent = '🎬 Animate';
      go.title = `Make a video from this still with ${video.name}: it becomes the first frame`;
      go.setAttribute('aria-label', `Animate render ${n + 1} with ${video.name}`);
      go.addEventListener('click', () => continueFrom(it, { animate: true }));
    }
    cell.append(b, go);
    return cell;
  });
  // The run's tiles stay where they started: a render that lands takes the place of its own running tile, so the
  // others don't move (×4: four tiles, each filled in as its render comes). Older renders follow, newest first.
  const slots = card.slots || [];
  const slotOf = card.slotOf || new Map();
  const inRun = slots.map(k => card.running.get(k) || items.flatMap((it, n) => (slotOf.get(it.render.id) === k ? [tiles[n]] : [])));
  const rest = tiles.filter((t, n) => !slots.includes(slotOf.get(items[n].render.id)));
  box.replaceChildren(...inRun.flat(), ...(card.pending && !card.running.size ? [card.waitTile ??= pendingTile()] : []), ...rest);
  box.hidden = !box.children.length;
  markTakeSeen();
}

// Where the render will show while the prompt is still being written (auto-render), so the take doesn't grow then.
function pendingTile() {
  const t = document.createElement('div');
  t.className = 'rtile running pending';
  t.style.setProperty('--ar', SIZE_CSS(state.entry));
  t.innerHTML = '<div class="rt-live"><span class="rt-stage">🎨 Renders when it\'s written</span></div>';
  return t;
}

// shape: the shape of the size it renders at (CSS aspect-ratio), so the tile is the picture's shape from the start.
function runningTile(shape) {
  const t = document.createElement('div');
  t.className = 'rtile running';
  t.style.setProperty('--ar', shape || SIZE_CSS(state.entry));
  t.innerHTML = '<div class="rt-shimmer"></div><div class="rt-live"><span class="rt-pct">…</span><span class="rt-stage">Waiting for ComfyUI…</span></div><div class="rt-bar"></div><button type="button" class="rt-cancel" aria-label="Cancel render" title="Cancel this render (a page reload keeps it going)">✕ Cancel</button>';
  return t;
}

// setup: the workflow, LoRAs and sampler settings a Generate was clicked with (see the line), instead of today's.
async function startRender(card, { quiet = false, setup = null } = {}) {
  const entry = state.entry; // the stage may show another entry by the time this finishes (chains)
  const flow = state.workflows.find(f => f.id === (setup?.workflowId || card.rb?.workflowId));
  if (!flow || !entry?.id) return;
  const needs = renderInputNeed(flow, entry);
  if (needs) return showError(`“${flow.name}” ${needs}. Add the missing input and write a new take, or choose another workflow.`);
  if (cardDirty(card)) await saveEdit(card, { quiet: true });
  if (!state.comfy?.ok) await loadComfyStatus();
  if (!state.comfy?.ok) return showError(state.comfy?.error || 'ComfyUI is not reachable.');
  const runId = crypto.randomUUID(); // the page's name for the job, so it can listen for it before the server has it
  // ⚙ The take's own settings (size, seed, sampler, LoRAs) go with it; a queued order's setup wins over them.
  // (A queued order, a batch or a chain keeps the size its prompt was written for.)
  const size = setup?.size || (!setup && !state.chainActive && !state.batchRun ? takeRenderSize(card) : card.rb?.size || null);
  const ownSetup = !setup && card.rb && (card.rb.overrides || card.rb.loras) ? { loras: takeLoras(card.rb, flow), overrides: card.rb.overrides ?? flow.overrides ?? {} } : null;
  const body = { runId, historyId: entry.id, index: card.index, versionIndex: card.view, workflowId: flow.id, count: card.rb.count, newSeed: card.rb.newSeed === true || undefined, ...(setup ? { setup: { loras: setup.loras, overrides: setup.overrides } } : ownSetup ? { setup: ownSetup } : {}), ...(size ? { size } : {}), ...(setup?.seed || card.rb?.seed ? { seed: setup?.seed || card.rb.seed } : {}) };
  const start = () => api('/api/render', { method: 'POST', body }).catch(err => {
    if (err.missing) noteMissingModels(flow.id, err.missing); // Fine-tune → Rendering offers to download them
    throw err;
  });
  // The size this render uses (the take's own, or what Create says now), which may not be the one it was written for.
  const shape = SIZE_CSS({ aspectRatio: size?.aspectRatio || entry.aspectRatio, resolution: size?.resolution || entry.resolution });
  return followRender(card, entry, { count: card.rb.count, flowName: flow.name, quiet, shape, open: (onEvent, signal) => watchRender(runId, onEvent, signal, start) });
}

// Every render this page follows shares one connection to the server (a browser only opens a few to one server:
// one per render left none for Stop, Cancel or saving once several rendered at once). It carries each job's events
// with their runId; n counts up per job, so what was already seen isn't shown twice when the page catches up.
const renderHub = { following: new Map(), conn: null };

function renderHubConnect() {
  if (renderHub.conn) return;
  const conn = renderHub.conn = new AbortController();
  const deliver = (f, ev) => {
    if (ev.type === 'end') return f.finish();
    if (ev.n <= f.last) return;
    f.last = ev.n;
    f.onEvent(ev);
  };
  // What a job has said so far (the page just started it, came back to it, or the connection was down a moment).
  renderHub.catchUp = async f => {
    if (!f.started || f.catching) return;
    f.catching = true;
    f.queue = [];
    const got = await api(`/api/renders/${f.runId}/events`).catch(err => (err.status === 404 ? { events: [], done: true } : null));
    f.catching = false;
    const queued = f.queue;
    f.queue = null;
    if (!renderHub.following.has(f.runId)) return;
    for (const ev of [...(got?.events || []), ...queued]) deliver(f, ev);
    if (got?.done) f.finish();
  };
  streamApi('/api/renders/stream', undefined, ev => {
    if (ev.type === 'hello') return renderHub.following.forEach(f => renderHub.catchUp(f));
    const f = renderHub.following.get(ev.runId);
    if (!f) return; // another tab's render, or one this page let go of
    if (f.queue) f.queue.push(ev); else deliver(f, ev);
  }, conn.signal).catch(() => {}).then(async () => {
    renderHub.conn = null;
    if (!renderHub.following.size) return;
    if (!conn.signal.aborted) await new Promise(r => setTimeout(r, 1000)); // the server restarted, or the connection dropped: again
    if (renderHub.following.size) renderHubConnect();
  });
}

// Follows one render job until it ends. start: asks the server for it first (a new render); without it the job is
// already running (picked up again). Rejects with an AbortError when signal says to let go.
function watchRender(runId, onEvent, signal, start = null) {
  return new Promise((resolve, reject) => {
    const leave = () => {
      renderHub.following.delete(runId);
      signal.removeEventListener('abort', stop);
      if (!renderHub.following.size) renderHub.conn?.abort(); // nothing renders: the connection is free again
    };
    const f = { runId, onEvent, last: 0, queue: [], started: false, catching: false, finish: () => { leave(); resolve(); } };
    const stop = () => { leave(); reject(Object.assign(new Error('Stopped'), { name: 'AbortError' })); };
    signal.addEventListener('abort', stop, { once: true });
    renderHub.following.set(runId, f);
    renderHubConnect();
    Promise.resolve(start?.()).then(() => { f.started = true; return renderHub.catchUp(f); }, err => { leave(); reject(err); });
  });
}

// Renders run on in Prompt Maker's server when the page reloads or closes. A page showing the entry picks them up
// again: same live tiles, progress and ✕ Cancel.
async function resumeRenders(entry) {
  const jobs = await api('/api/renders').catch(() => []);
  for (const job of jobs) {
    if (job.historyId !== entry.id || state.entry !== entry) continue;
    const following = [...state.renderRuns].find(r => r.runId === job.runId || (!r.runId && r.entryId === entry.id));
    if (following && (!following.runId || state.cards.includes(following.card))) continue;
    following?.detach(); // its tiles were on a stage that's gone: this one shows them now
    const card = state.cards.find(c => c.index === job.index && !c.interrupted);
    if (card) followRender(card, entry, { count: job.count, flowName: job.workflowName, runId: job.runId, shape: job.aspectRatio ? ASPECT_CSS(job.aspectRatio) : null, open: (onEvent, signal) => watchRender(job.runId, onEvent, signal) });
  }
}

// After a reload, the take that is still rendering comes back on the stage.
async function resumeAfterReload() {
  const [job] = await api('/api/renders').catch(() => []);
  if (!job || state.entry || state.busy) return;
  const entry = await api(`/api/history/${job.historyId}`).catch(() => null);
  if (!entry || state.entry) return;
  await openEntry(entry);
  toast('🎨 Your render is still going: picked it up where it is');
}

let runTileSeq = 0;
async function followRender(card, entry, { count, flowName, quiet = false, runId = null, shape = null, open }) {
  const controller = new AbortController();
  const run = { controller, runId, entryId: entry.id, card, cancelled: false, detached: false };
  // Another view of this take took over its live tiles: this one just lets go, quietly.
  run.detach = () => { run.detached = true; controller.abort(); };
  state.renderRuns.add(run);
  const keys = Array.from({ length: count }, () => `run-${++runTileSeq}`); // (a time would repeat when several start at once)
  const tiles = keys.map(() => runningTile(shape));
  keys.forEach((k, i) => card.running.set(k, tiles[i]));
  card.slots = keys; // the run's tiles in order: a render that lands takes its own tile's place (see renderTiles)
  card.pending = false;
  // Newest first: the tile for render 1 goes first.
  renderTiles(card);
  // The server's job is what renders, so cancelling tells it (leaving the page or reloading doesn't).
  const cancelRun = () => {
    run.cancelled = true;
    if (run.runId) api(`/api/runs/${run.runId}/cancel`, { method: 'POST' }).catch(() => controller.abort());
  };
  tiles.forEach(t => $('.rt-cancel', t).addEventListener('click', cancelRun));
  const setTile = (i, pct, stage, big) => {
    const t = tiles[i];
    if (!t) return;
    if (pct != null) { $('.rt-pct', t).textContent = `${Math.round(pct)}%`; $('.rt-bar', t).style.width = `${pct}%`; }
    if (big != null) $('.rt-pct', t).textContent = big;
    if (stage != null) $('.rt-stage', t).textContent = stage;
  };
  const done = new Set();
  let failed = null;
  let sized = false; // the workflow said the size it renders at
  let nodeTitle = '';
  const nodesSeen = new Map();
  announce(`Rendering with ${flowName}`);
  setTitle('🎨 Rendering');
  try {
    await open(ev => {
      const i = ev.i ?? 0;
      if (ev.type === 'start') {
        run.runId = ev.runId;
        if (run.cancelled) cancelRun(); // ✕ before ComfyUI even had it
        pollRenders();
      }
      else if (ev.type === 'queued' && ev.position != null) {
        const ahead = ev.position - 1;
        setTile(i, null, ahead > 0 ? `Waiting: ${ahead} job${ahead > 1 ? 's' : ''} ahead in ComfyUI` : 'Next up in ComfyUI', `#${ev.position}`);
      } else if (ev.type === 'queued') {
        setTile(i, null, 'Sent to ComfyUI…', '⏳');
        // The size the workflow really uses (it may round what was asked): this tile and the ones still to come.
        sized = Boolean(ev.applied?.size);
        if (sized) tiles.slice(i).forEach(t => t.style.setProperty('--ar', ASPECT_CSS(ev.applied.size)));
      } else if (ev.type === 'running') setTile(i, 0, 'Starting…');
      else if (ev.type === 'node') {
        nodeTitle = ev.title;
        if (!nodesSeen.has(i)) nodesSeen.set(i, new Set());
        nodesSeen.get(i).add(ev.node);
        setTile(i, null, ev.title);
      } else if (ev.type === 'progress') {
        const pct = ev.overall ?? (ev.max ? (ev.value / ev.max) * 100 : 0); // a video made in pieces: the whole render
        setTile(i, pct, `${nodeTitle || 'Sampling'} · ${ev.value}/${ev.max}`);
        setTitle(`🎨 ${Math.round(pct)}%${count > 1 ? ` (${i + 1}/${count})` : ''}`);
      } else if (ev.type === 'preview') {
        const t = tiles[i];
        let img = t && $('img.rt-preview', t);
        if (t && !img) {
          img = Object.assign(document.createElement('img'), { className: 'rt-preview', alt: '' });
          // A workflow that takes its shape from your picture (an edit) sets no size: the tile follows the live picture.
          img.addEventListener('load', () => { if (!sized && img.naturalWidth > 0 && img.naturalHeight > 0) tiles.slice(i).forEach(x => x.style.setProperty('--ar', `${img.naturalWidth} / ${img.naturalHeight}`)); });
          t.prepend(img);
        }
        if (img) img.src = ev.src;
      } else if (ev.type === 'render') {
        done.add(i);
        card.running.delete(keys[i]);
        (card.slotOf ??= new Map()).set(ev.render.id, keys[i]);
        const job = rendersNow.find(j => j.runId === run.runId); // Your renders fills the tile right now, not at the next poll
        if (job) job.finished = Math.max(job.finished, done.size);
        // Every copy of the set the page holds gets it, not only the one this run started from: saving an edit, a
        // tweak or a new take puts a fresh copy on the stage while the run goes on (1.84.1 and before: its renders
        // then showed nowhere until the whole run was done).
        const live = sessionEntry(entry.id) || entry;
        for (const e of new Set([entry, ...copiesOf(entry.id)])) {
          const v = e.variations?.[card.index];
          if (v && !(v.renders || []).some(r => r.id === ev.render.id)) (v.renders ||= []).push(ev.render); // (replayed when picked up again)
        }
        renderTiles(card);
        noteSession(live);
        announce(`Render ${i + 1} of ${count} done`);
        if (done.size === 1 && isView('create') && stageTab !== 'renders') $('#tabRenders').classList.add('fresh'); // (never switches the tab by itself: the dot says a render landed)
        if (state.batchRun) {
          state.batchRun.done++;
          state.batchRun.allDone++;
          updateGenerateLabel();
        }
      } else if (ev.type === 'error') {
        failed = ev.message;
        const t = tiles[i];
        if (t) {
          t.className = 'rtile failed';
          t.textContent = `⚠️ ${ev.message}`;
          t.title = ev.message;
        }
      }
    }, controller.signal);
  } catch (err) {
    if (err.name !== 'AbortError') failed = friendly(err);
  }
  state.renderRuns.delete(run);
  if (card.rb) card.rb.newSeed = false;
  refreshSeeds(); // increment / decrement moved the workflow's next seed on
  // Clear tiles that never finished (stopped); keep failed ones briefly so the reason is visible.
  keys.forEach((k, i) => {
    if (done.has(i)) return;
    const t = card.running.get(k);
    if (!t?.classList.contains('failed')) return card.running.delete(k);
    setTimeout(() => { card.running.delete(k); t.remove(); }, 12000); // (kept through a redraw of the take)
  });
  renderTiles(card);
  pollRenders();
  if (run.detached) return;
  if (failed) showError(failed);
  else if (quiet) { /* a batch says it once, at the end */ } else if (!done.size) toast('■ Render stopped');
  else toast(`🎨 ${done.size} render${done.size > 1 ? 's' : ''} ready`);
  setTitle(document.hidden && done.size ? '✓ Rendered' : '');
  loadComfyStatus();
}

// ---------- next step from a render (chaining) ----------

// The video model a still gets animated with: the one used last time, else the first video model.
function animateTarget() {
  const videos = state.models.filter(m => m.kind === 'video' && !m.motionVideo && !m.noImage); // character animation has no first frame; words-only models take none
  return videos.find(m => m.id === saved.get('animateModel', null)) || videos[0] || null;
}

// The character-animation model (e.g. Wan Animate 2): the one on Create if it is one, else the first.
const characterTarget = () => (currentModel()?.motionVideo ? currentModel() : state.models.find(m => m.motionVideo) || null);

// Starts the next step from a render: it becomes the input image on Create, linked back to where it came from.
// animate: switch to a video model and use the still as the first frame. character: switch to a character-animation
// model (Wan Animate 2) with the still as the character, for the motion video in your inputs.
async function continueFrom(it, { animate, character = false }) {
  if (state.busy) return toast('Hold on, a prompt is still cooking. Stop it or wait.', true);
  const target = character ? characterTarget() : animate ? animateTarget() : null;
  if (animate && !target) return toast('Add a video model first (Models tab).', true);
  if (character && !target) return toast('Add a character-animation model first, like Wan Animate 2 (Models tab).', true);
  let blob;
  try {
    if (/\.(mp4|m4v|webm|mov|mkv)$/i.test(it.file.file)) toast('⏳ Getting that video…'); // a clip can be large: say so while it comes
    blob = await (await fetch(`/renders/${encodeURIComponent(it.file.file)}`)).blob();
  } catch (err) {
    return toast(`Couldn't use that render: ${err.message}`, true);
  }
  await flushEdits();
  showView('create');
  setCreateWorkspace('create');
  if (target) {
    if (target.id !== state.modelId) selectModel(target.id);
    state.imageRole = character ? 'character' : 'animate';
    saved.set('imageRole', state.imageRole);
  }
  const source = { entryId: it.entry.id, index: it.index, renderId: it.render.id, file: it.file.file, modelName: renderModelOf(it).name, seed: it.render.seed ?? null };
  await loadImageFile(new File([blob], it.file.name || it.file.file, { type: blob.type || 'image/png' }), { source, quiet: true });
  if (character) {
    toast(`🧍 Your still is the character for ${target.name}.${state.video ? ' Say where they are (or leave it to the AI), then use the main button' : ' Now add a motion video for its moves'}`);
    announce(`The still is now the character for ${target.name}.`);
    $(state.video ? '#theme' : '#motionZone').scrollIntoView({ block: 'center', behavior: scrollMode() });
  } else if (target) {
    replaceTheme(''); // the theme now says what happens; ↶ Undo brings the still's theme back
    toast(`🎬 Ready to animate with ${target.name}. Say what happens (or leave it to the AI), then use the main button`);
    announce(`The still is now the first frame for ${target.name}. Describe what happens, then generate.`);
    $('#theme').scrollIntoView({ block: 'center', behavior: scrollMode() });
  } else {
    toast('🖼️ Render set as your image, linked to where it came from');
    $('#dropzone').scrollIntoView({ block: 'center', behavior: scrollMode() });
  }
}

// ---------- chains: build follow-up steps on the Chains page ----------
// Step 1 is the Create form itself; each "Then" step takes the renders of the step before as its input image.
// state.chain = { steps: [then steps], renders: renders per take for step 1, recipeId }.

// Between steps: you pick which renders go on, the Brain picks the best one, or every render goes on.
const GATES = ['pick', 'brain', 'auto'];
const USE_LABEL = { animate: 'first frame', reference: 'reference', recreate: 'recreate', character: 'character' };
// How a Then step's model can use the image of the step before: first frame first on video models.
const chainUses = m => (m?.imageRoles?.length ? withRecreate(m, m.imageRoles) : m?.kind === 'video' ? ['animate', 'reference', 'recreate'] : ['reference', 'recreate']);
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || lo));
const outputNoun = (m, n) => `${n} ${m?.kind === 'video' ? (n === 1 ? 'video' : 'videos') : (n === 1 ? 'still' : 'stills')}`;

function saveChainState() {
  saved.set('chain', { steps: state.chain.steps, renders: state.chain.renders, recipeId: state.chain.recipeId });
}

// The workflow a chain step renders with: the one asked for (by id, then by name), else the model's own pick
// if it can take an image, else the first one that can.
function chainWorkflow(modelId, ref) {
  const flows = workflowsFor(modelId);
  const hit = ref && (flows.find(f => f.id === ref.id) || flows.find(f => f.name === ref.name));
  if (hit) return hit.id;
  const active = flows.find(f => f.id === activeWorkflowId(modelId));
  return (active?.maps.image ? active : flows.find(f => f.maps.image))?.id || null;
}

// A Then step's video length: whole seconds on a 1–20 slider, kept as "6s" like the model's own durations.
function chainSeconds(duration, m) {
  const n = Number.parseFloat(duration) || Number.parseFloat(m.defaults.duration) || Number.parseFloat(m.durations[0]) || 5;
  return `${clampInt(n, 1, 20)}s`;
}

function thenStep(st = {}) {
  const m = modelById(st.modelId) || animateTarget() || state.models[0];
  const uses = chainUses(m);
  const flows = m ? workflowsFor(m.id) : [];
  return {
    modelId: m?.id || '',
    workflowId: flows.some(f => f.id === st.workflowId) ? st.workflowId : m ? chainWorkflow(m.id, st.workflow) : null,
    use: uses.includes(st.use) ? st.use : uses[0],
    direction: st.direction || '',
    takes: clampInt(st.takes ?? 1, 1, 4),
    renders: clampInt(st.renders ?? 1, 1, 4),
    duration: m?.kind === 'video' ? chainSeconds(st.duration, m) : '',
    gate: GATES.includes(st.gate) ? st.gate : saved.get('chainBrainPicks', false) ? 'brain' : 'pick',
    open: st.open ?? true,
  };
}

// What stops the chain from running: { all: reason or '', steps: [reason or '' per Then step] }.
function chainProblems() {
  const m0 = currentModel();
  const steps = state.chain.steps;
  let all = '';
  if (m0?.kind === 'video') all = `A video can't feed the next step yet, so start the chain with an image model. (Extending clips is coming.)`;
  else if (m0 && !workflowsFor(m0.id).length) all = `Chains continue from renders: add a workflow for ${m0.name} in Fine-tune → Rendering first.`;
  const per = steps.map((st, i) => {
    const m = modelById(st.modelId);
    if (!m) return 'Pick a model for this step.';
    const flows = workflowsFor(m.id);
    const flow = flows.find(f => f.id === st.workflowId);
    if (!flow) return flows.some(f => f.maps.image) ? `Pick a workflow for ${m.name}.` : `${m.name} has no workflow that takes an image yet. Add one with ＋ (it needs a Load Image node).`;
    if (!flow.maps.image) return `“${flow.name}” has no image input, so it can't take the image from the step before. Pick an image-to-${m.kind} workflow.`;
    if (m.motionVideo && !state.video?.file) return `${m.name} copies the moves of a motion video: add one in your inputs (this step uses it).`;
    if (m.kind === 'video' && i < steps.length - 1) return 'A video can\'t feed the next step yet. (Extending clips is coming.)';
    return '';
  });
  return { all, steps: per };
}

function chainCost() {
  const m0 = currentModel();
  let n = state.variations * state.chain.renders;
  const parts = [outputNoun(m0, n)];
  for (const st of state.chain.steps) {
    const m = modelById(st.modelId);
    if (st.gate === 'pick') {
      parts.push('you pick', outputNoun(m, 2).replace(/^2 /, ''));
      break;
    }
    if (st.gate === 'brain') {
      parts.push('🧠 the best one');
      n = 1;
    }
    n *= st.takes * st.renders;
    parts.push(outputNoun(m, n));
  }
  return parts.join(' → ');
}

function updateGenerateLabel() {
  const chained = chainOn();
  const list = chained ? [] : pickedBatches();
  const run = state.batchRun;
  const model = currentModel();
  const flow = model && activeFlow();
  const exact = wordForWord(model);
  const direct = Boolean(flow && (exact || saved.get(autoRenderKey(model.id), false)));
  const amount = exact ? state.manualRenders : state.variations * (direct ? state.chain.renders : 1);
  const media = model?.kind === 'video' ? 'video' : 'image';
  const action = direct ? `Make ${amount > 1 ? `${amount} ${media}s` : media}` : exact ? 'Keep my prompt' : `Write ${state.variations > 1 ? `${state.variations} prompts` : 'prompt'}`;
  $('#reviewChoice').hidden = exact || chained || Boolean(list.length);
  $('#reviewFirst').checked = !flow || !saved.get(autoRenderKey(model?.id), false);
  $('#reviewFirst').disabled = !flow;
  $('#outcomeHint').textContent = chained ? 'Runs the steps set up in Chains.' : list.length ? `${list.reduce((n, b) => n + b.count, 0)} ${media}s across ${list.length} batch${list.length > 1 ? 'es' : ''}.`
    : direct ? `${model.fixedPrompt ? 'Its own prompt, word for word' : state.manual ? 'Your exact prompt' : 'Writes the prompt'}, then makes ${amount} ${media}${amount > 1 ? 's' : ''}.${!state.comfy?.ok || flowTrouble(flow.id) ? ' Rendering setup needs attention in Fine-tune → Rendering.' : ''}`
      : !flow ? `${state.manual ? 'Saves your exact prompt' : 'Writes a prompt to use anywhere'}. Add a workflow in Fine-tune → Rendering to make it here.` : `You can edit the prompt before making your ${media}.`;
  const which = run && (run.list.length > 1 ? `Batch ${run.index + 1}/${run.list.length}` : `“${cut(run.name, 22)}”`);
  const status = run ? (run.stopped ? 'Stopping…' : state.busy ? `${which}: writing…` : `${which}: ${run.done} of ${run.total} rendered`)
    : state.busy ? 'Writing prompt…' : state.chainActive ? 'Steps running…' : '';
  // While it cooks the button stays live and lines the next one up: it says so itself, and what's cooking moves to
  // the line above it (a chain can't wait in line, so its button keeps the status and waits).
  const cooking = running() && !chained;
  const waiting = line.orders.length;
  $('#outcomeHint').classList.toggle('live', cooking);
  if (cooking) $('#outcomeHint').innerHTML = `<span class="live-spark" aria-hidden="true">✦</span> ${esc(status)}`;
  $('#genLabel').textContent = cooking ? 'Line up another' : status
    || (chained ? 'Run all steps' : list.length ? `Make ${list.reduce((n, b) => n + b.count, 0)} ${media}s` : action);
  $('#generateBtn .gen-spark').textContent = cooking ? '＋' : '✦';
  $('#generateBtn').title = cooking ? `Puts the form, as it is now, in line (Ctrl+Enter). It starts when what's running is done, and changing the form afterwards won't change it.` : '';
  // The Ctrl ↵ hint only fits beside the short label; a longer one gets the room.
  $('#generateBtn').classList.toggle('long-label', !cooking && $('#genLabel').textContent.length > 14);
  const total = list.reduce((n, b) => n + b.count, 0);
  const chainLine = chained && !state.busy && !state.chainActive ? chainCost() : '';
  const cost = cooking ? (waiting ? `⏳ ${waiting} waiting · each starts after the one before` : 'The next one starts when this one is done.') : chainLine ? `⛓ ${chainLine}`
    : list.length && !state.busy && !run ? `🎞 ${list.length > 1 ? `${list.length} batches · ${total} ${outputWord(total)}` : batchLine(list[0])}` : '';
  $('#genCost').hidden = !cost;
  $('#genCost').textContent = cost;
  renderCreationProgress();
}

function renderCreationProgress() {
  const progress = $('#creationProgress');
  if (!progress) return;
  const entry = state.entry;
  const jobs = typeof rendersNow === 'undefined' ? [] : rendersNow.filter(j => j.historyId === entry?.id);
  const rendering = jobs.length || [...state.renderRuns].some(r => r.card && state.cards.includes(r.card));
  const count = entry?.variations?.reduce((n, v) => n + (v.renders?.length || 0), 0) || 0;
  const kinds = new Set(entry?.variations?.flatMap(v => (v.renders || []).flatMap(r => (r.files || []).map(f => f.kind))) || []);
  const kind = kinds.size === 1 && kinds.has('video') ? 'video' : kinds.size === 1 && kinds.has('image') ? 'image' : 'render';
  progress.hidden = !entry && !state.busy;
  progress.textContent = state.busy ? 'Writing prompt…' : rendering ? `Rendering…${count ? ` ${count} ready.` : ''}` : count ? `Ready · ${count} ${kind}${count > 1 ? 's' : ''} saved` : entry ? 'Prompt ready · review it, then make your picture or video.' : '';
  $('#resultCount').textContent = count ? String(count) : '';
}

function stepCardHtml(st, i, warn) {
  const m = modelById(st.modelId);
  const video = m?.kind === 'video';
  const flows = m ? workflowsFor(m.id) : [];
  const flow = flows.find(f => f.id === st.workflowId);
  const uses = chainUses(m);
  const open = st.open || Boolean(warn);
  const summary = [USE_LABEL[st.use], flow?.name || 'no workflow', `${st.takes} take${st.takes > 1 ? 's' : ''}${st.renders > 1 ? ` ×${st.renders}` : ''}`, video ? st.duration : ''].filter(Boolean).join(' · ');
  const models = [...state.models].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'video' ? -1 : 1));
  const from = i === 0 ? 'your first step' : 'the step before';
  return `
    <li class="chain-gate" data-i="${i}">
      <div class="seg gate" role="radiogroup" aria-label="Between ${from} and this step">
        <button type="button" role="radio" data-gate="pick" title="Wait while you pick which renders go on">⏸️ Let me pick</button>
        <button type="button" role="radio" data-gate="brain" title="The Brain looks at every render and only the best one goes on">🧠 Brain picks</button>
        <button type="button" role="radio" data-gate="auto" title="Send every render on straight away">⚡ Auto</button>
      </div>
    </li>
    <li class="chain-card${open ? ' open' : ''}${warn ? ' bad' : ''}" data-i="${i}" style="--m:${m ? modelColor(m) : 'var(--hot)'}">
      <div class="cc-head">
        <button type="button" class="cc-toggle" data-act="toggle" aria-expanded="${open}">
          <span class="cc-ico" aria-hidden="true">${kindIcon(m?.kind)}</span>
          <span class="cc-title"><b>Then ${esc(m?.name || 'pick a model')}</b><small>${esc(summary)}</small></span>
          <span class="cc-caret" aria-hidden="true">▾</span>
        </button>
        <button type="button" class="icon-btn" data-act="remove" aria-label="Remove this step" title="Remove this step">✕</button>
      </div>
      <div class="cc-body"${open ? '' : ' hidden'}>
        <div class="cc-grid">
          <label class="dial"><span>Model</span><select data-f="modelId">${models.map(x => `<option value="${esc(x.id)}"${x.id === st.modelId ? ' selected' : ''}>${kindIcon(x.kind)} ${esc(x.name)}</option>`).join('')}</select></label>
          <label class="dial"><span>Use the image as</span><select data-f="use">${uses.map(u => `<option value="${u}"${u === st.use ? ' selected' : ''}>${USE_LABEL[u]}</option>`).join('')}</select></label>
        </div>
        <label class="dial"><span>${st.use === 'animate' ? 'What happens' : st.use === 'character' ? 'Where, and from what angle' : 'What changes'} <small class="cc-opt">optional</small></span>
          <textarea data-f="direction" rows="2" spellcheck="true" placeholder="${st.use === 'animate' ? 'e.g. she takes a sip and laughs, slow push-in. Empty = the AI picks fitting motion' : st.use === 'character' ? 'e.g. on a rooftop at sunset, low angle. The moves come from the motion video in your inputs' : 'e.g. make it night, add rain. Empty = keep it as is'}">${esc(st.direction)}</textarea></label>
        <div class="dial"><span>Workflow</span>
          <div class="cc-wf">
            <select data-f="workflowId" aria-label="Workflow for this step"><option value="">— pick a workflow —</option>${flows.map(f => `<option value="${esc(f.id)}"${f.id === st.workflowId ? ' selected' : ''}${f.maps.image ? '' : ' disabled'}>${esc(f.name)}${f.maps.image ? '' : ' (no image input)'}</option>`).join('')}</select>
            <button type="button" class="btn small" data-act="addwf" title="Add a workflow for ${esc(m?.name || 'this model')}" aria-label="Add a workflow">＋</button>
          </div>
        </div>
        <div class="cc-grid">
          <div class="dial"><span>Takes</span><div class="seg" data-f="takes" role="radiogroup" aria-label="Takes">${[1, 2, 3, 4].map(n => `<button type="button" role="radio" data-value="${n}">${n}</button>`).join('')}</div></div>
          <div class="dial"><span>Renders each</span><div class="seg" data-f="renders" role="radiogroup" aria-label="Renders per take">${[1, 2, 3, 4].map(n => `<button type="button" role="radio" data-value="${n}">×${n}</button>`).join('')}</div></div>
        </div>
        ${video ? `<label class="dial cc-dur"><span>Duration <output class="temp-val">${esc(st.duration)}</output></span><input type="range" data-f="duration" min="1" max="20" step="1" value="${Number.parseFloat(st.duration)}" aria-label="Duration in seconds"><span class="range-labels"><span>1s</span><span>20s</span></span></label>` : ''}
        <p class="warn-line cc-warn"${warn ? '' : ' hidden'}>${esc(warn ? `⚠️ ${warn}` : '')}</p>
      </div>
    </li>`;
}

function renderChainEditor() {
  const box = $('#chainBox');
  if (!box) return;
  $('#motionBlock').hidden = !currentModel()?.motionVideo && !chainNeedsVideo();
  const focus = document.activeElement?.closest?.('#chainBox') ? { i: document.activeElement.closest('[data-i]')?.dataset.i, sel: document.activeElement.dataset.f ? `[data-f="${document.activeElement.dataset.f}"]` : document.activeElement.dataset.act ? `[data-act="${document.activeElement.dataset.act}"]` : null } : null;
  const steps = state.chain.steps;
  // Fill in workflows that weren't known yet (e.g. just added with ＋).
  steps.forEach(st => { if (!st.workflowId && st.modelId) st.workflowId = chainWorkflow(st.modelId); });
  const m0 = currentModel();
  const lastKind = (steps.length ? modelById(steps.at(-1).modelId) : m0)?.kind;
  const canAdd = Boolean(m0) && lastKind !== 'video' && steps.length < 4;
  const problems = state.workflowsLoaded ? chainProblems() : { all: '', steps: [] };
  const recipe = state.recipes.find(r => r.id === state.chain.recipeId);
  const brainPicks = steps.length ? steps.every(st => st.gate === 'brain') : saved.get('chainBrainPicks', false);
  const mixed = steps.length > 1 && !brainPicks && steps.some(st => st.gate === 'brain');
  box.innerHTML = `
    <label class="chain-ai" title="On: the AI looks at every render of a step and only the best one goes on to the next (a still becomes the first frame of the video). Off: the chain waits while you pick.">
      <input type="checkbox" data-act="brain-all"${brainPicks ? ' checked' : ''}> <span><b>Let AI choose</b> the best picture to carry on <span class="muted">(off: you pick)</span></span>
    </label>
    ${steps.length && problems.all ? `<p class="warn-line">⚠️ ${esc(problems.all)}</p>` : ''}
    ${steps.length ? `<ol class="chain-steps">${steps.map((st, i) => stepCardHtml(st, i, problems.steps[i])).join('')}</ol>` : ''}
    <div class="chain-bar">
      <button type="button" class="btn small" data-act="add"${canAdd ? '' : ' disabled'} title="${canAdd ? 'Add a step that continues from the renders before it' : lastKind === 'video' ? 'A video can\'t feed the next step yet (extending clips is coming)' : 'That\'s as long as a chain gets'}">＋ Then…</button>
      ${steps.length ? `<button type="button" class="btn small" data-act="save">💾 ${recipe ? 'Save chain' : 'Save as a chain'}</button>` : `<span class="muted small">${!canAdd && lastKind === 'video' ? 'A video can\'t be carried on yet: pick an image model to add a next step.' : 'Turn your stills into videos, or chain any steps.'}</span>`}
    </div>
    <div class="chain-save" hidden>
      <input maxlength="80" placeholder="Name this chain, e.g. Still → Video" aria-label="Chain name" value="${esc(recipe?.name || '')}">
      <button type="button" class="btn small primary" data-act="save-ok">Save</button>
      <button type="button" class="btn small" data-act="save-cancel">Cancel</button>
    </div>
    <div class="chain-recipes">
      <span class="cr-label">⛓ Chains</span>
      ${state.recipes.map(r => `<span class="cr-item${r.id === state.chain.recipeId ? ' on' : ''}"><button type="button" class="chip-btn" data-recipe="${esc(r.id)}" aria-pressed="${r.id === state.chain.recipeId}" title="${esc(r.steps.map(s => modelById(s.modelId)?.name || s.modelId).join(' → '))}">${esc(r.name)}</button>${r.id === state.chain.recipeId ? `<button type="button" class="icon-btn" data-act="export" title="Export “${esc(r.name)}”" aria-label="Export this chain">⤒</button><button type="button" class="icon-btn" data-act="delete-recipe" title="Delete “${esc(r.name)}”" aria-label="Delete this chain">🗑</button>` : ''}</span>`).join('')}
      <button type="button" class="chip-btn" data-act="import" title="Import a chain someone shared (.json)">⤓ Import</button>
    </div>`;
  steps.forEach((st, i) => {
    setActive($(`.chain-gate[data-i="${i}"] .gate`, box), st.gate);
    $$(`.chain-gate[data-i="${i}"] .gate button`, box).forEach(b => { b.classList.toggle('active', b.dataset.gate === st.gate); b.setAttribute('aria-checked', b.dataset.gate === st.gate); });
    setActive($(`.chain-card[data-i="${i}"] [data-f="takes"]`, box), st.takes);
    setActive($(`.chain-card[data-i="${i}"] [data-f="renders"]`, box), st.renders);
  });
  $('[data-act="brain-all"]', box).indeterminate = mixed; // (some steps the AI picks, some you do)
  if (focus?.sel) $(`${focus.i != null ? `[data-i="${focus.i}"].chain-card ` : ''}${focus.sel}`, box)?.focus();
  setActive($('#wfpRenders .seg'), state.chain.renders);
  const start = currentModel();
  const summary = [start?.name || 'Choose a model', $('#theme').value.trim() || 'Add your idea in Create'].join(' · ');
  $('#chainStartSummary').textContent = summary;
  $('#createChainSummary').textContent = steps.length ? `${steps.length + 1} steps ready · ${steps.map(st => modelById(st.modelId)?.name || 'Choose model').join(' → ')}` : 'Continue from your best picture.';
  renderBatch(); // a chain turns the batch off, and hides auto-render

}

const chainStepOf = el => state.chain.steps[Number(el.closest('[data-i]')?.dataset.i)];

// ☐ Let AI choose: every step's gate at once (and the steps added later), 🧠 Brain picks or ⏸️ Let me pick.
$('#chainBox').addEventListener('change', e => {
  if (e.target.dataset.act !== 'brain-all') return;
  const on = e.target.checked;
  saved.set('chainBrainPicks', on);
  state.chain.steps.forEach(st => { st.gate = on ? 'brain' : 'pick'; });
  saveChainState();
  renderChainEditor();
  $('#chainBox [data-act="brain-all"]')?.focus();
  toast(on ? '🧠 The AI picks the best render at each step' : '⏸️ The chain waits for you to pick');
});

$('#chainBox').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  const st = chainStepOf(b);
  const act = b.dataset.act;
  if (act === 'add') {
    state.chain.steps.forEach(s => { s.open = false; });
    state.chain.steps.push(thenStep({ open: true }));
    saveChainState();
    renderChainEditor();
    $('.chain-card:last-of-type [data-f="direction"]', $('#chainBox'))?.focus();
    return;
  }
  if (act === 'remove' && st) {
    state.chain.steps.splice(state.chain.steps.indexOf(st), 1);
  } else if (act === 'toggle' && st) {
    st.open = !st.open;
  } else if (act === 'addwf' && st) {
    return openWorkflowDialog({ modelId: st.modelId });
  } else if (act === 'save') {
    const form = $('.chain-save', $('#chainBox'));
    form.hidden = false;
    $('input', form).focus();
    $('input', form).select();
    return;
  } else if (act === 'save-cancel') {
    $('.chain-save', $('#chainBox')).hidden = true;
    return;
  } else if (act === 'save-ok') {
    return saveRecipe();
  } else if (act === 'import') {
    return $('#chainImportInput').click();
  } else if (act === 'export') {
    const r = state.recipes.find(x => x.id === state.chain.recipeId);
    if (r) { download(`${r.id}.prompt-maker-chain.json`, (({ builtin, edited, ...x }) => x)(r)); toast(`⤒ Exported “${r.name}”`); }
    return;
  } else if (act === 'delete-recipe') {
    const r = state.recipes.find(x => x.id === state.chain.recipeId);
    if (!r) return;
    return confirmClick(b, 'Sure?', async () => {
      try {
        await api(`/api/chains/${r.id}`, { method: 'DELETE' });
        state.chain.recipeId = null;
        await loadRecipes();
        toast(`🗑️ Deleted the chain “${r.name}” (its steps are still here)`);
      } catch (err) {
        toast(err.message, true);
      }
    });
  } else if (b.dataset.recipe) {
    const r = state.recipes.find(x => x.id === b.dataset.recipe);
    if (r) applyRecipe(r);
    return;
  } else if (b.dataset.gate && st) {
    st.gate = b.dataset.gate;
  } else if (b.dataset.value && st) {
    const f = b.closest('[data-f]')?.dataset.f;
    if (f === 'takes' || f === 'renders') st[f] = Number(b.dataset.value);
  } else return;
  saveChainState();
  renderChainEditor();
});
$('#chainBox').addEventListener('change', e => {
  const f = e.target.dataset.f;
  const st = f && chainStepOf(e.target);
  if (!st || f === 'direction') return;
  if (f === 'modelId') Object.assign(st, thenStep({ ...st, modelId: e.target.value, workflowId: null, duration: '' }), { open: true });
  else if (f === 'duration') st.duration = `${e.target.value}s`;
  else st[f] = e.target.value || null;
  saveChainState();
  renderChainEditor();
});
$('#chainBox').addEventListener('input', e => {
  if (e.target.dataset.f === 'duration') { $('output', e.target.closest('.dial')).textContent = `${e.target.value}s`; return; } // saved on release
  if (e.target.dataset.f !== 'direction') return;
  chainStepOf(e.target).direction = e.target.value;
  saveChainState();
});
// The name box sits inside the Create form: Enter saves the chain instead of submitting (= generating).
$('#chainBox').addEventListener('keydown', e => {
  if (!e.target.closest('.chain-save')) return;
  if (e.key === 'Enter') { e.preventDefault(); saveRecipe(); }
  if (e.key === 'Escape') { e.preventDefault(); $('.chain-save', $('#chainBox')).hidden = true; }
});
async function saveRecipe() {
  const input = $('.chain-save input', $('#chainBox'));
  const name = input.value.trim();
  if (!name) return input.focus();
  try {
    const r = await api('/api/chains?overwrite=1', { method: 'POST', body: chainRecipe(name) });
    state.chain.recipeId = r.id;
    saveChainState();
    await loadRecipes();
    toast(`💾 Saved the chain “${r.name}”`);
  } catch (err) {
    toast(err.message, true);
  }
}
$('#wfpRenders').addEventListener('click', e => {
  const b = e.target.closest('button[data-value]');
  if (!b) return;
  state.chain.renders = Number(b.dataset.value);
  saveChainState();
  renderChainEditor();
});
$('#chainImportInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const r = await api('/api/chains?overwrite=1', { method: 'POST', body: JSON.parse(await file.text()) });
    await loadRecipes();
    applyRecipe(state.recipes.find(x => x.id === r.id) || r);
  } catch (err) {
    toast(`Import failed: ${err.message}`, true);
  }
});

// The current setup as a recipe (also what a run remembers, so it can be continued later).
function chainRecipe(name = '') {
  const m0 = currentModel();
  const ref = id => { const f = state.workflows.find(x => x.id === id); return f ? { id: f.id, name: f.name } : null; };
  return {
    name,
    steps: [
      { modelId: m0.id, workflow: ref(activeWorkflowId(m0.id)), takes: state.variations, renders: state.chain.renders, dials: { aspectRatio: $('#aspect').value, resolution: $('#resolution').value, length: state.length, temperature: Number($('#temperature').value) } },
      ...state.chain.steps.map(s => ({ modelId: s.modelId, workflow: ref(s.workflowId), takes: s.takes, renders: s.renders, use: s.use, direction: s.direction, duration: s.duration, gate: s.gate })),
    ],
  };
}

function applyRecipe(r, { quiet = false } = {}) {
  const [first, ...rest] = r.steps;
  const missing = r.steps.find(s => !modelById(s.modelId));
  if (missing) return toast(`“${r.name}” uses the model “${missing.modelId}”, which isn't in your Models.`, true);
  const dials = first.dials || {};
  selectModel(first.modelId, Object.keys(dials).length ? { values: { ...(state.dials[first.modelId] || {}), ...dials } } : {});
  setVariations(first.takes);
  const wf0 = chainWorkflow(first.modelId, first.workflow) || activeWorkflowId(first.modelId);
  if (first.workflow && wf0) pickWorkflow(first.modelId, wf0);
  state.chain = { recipeId: r.id || null, renders: first.renders || 1, steps: rest.map(s => thenStep({ ...s, open: false })) };
  saveChainState();
  renderChainEditor();
  if (!quiet) toast(`⛓ “${r.name}” is set up. Describe the shot, then Run all steps`);
}

async function loadRecipes() {
  state.recipes = await api('/api/chains').catch(() => []);
  if (state.chain.recipeId && !state.recipes.some(r => r.id === state.chain.recipeId)) state.chain.recipeId = null;
  renderChainEditor();
}

// ---------- chains: running them ----------
// state.run = { id, theme, steps: [{ modelId, workflowId, takes, renders, use?, direction?, duration?, gate? }],
//   entries (history entries of the run), picks (renders chosen to continue), rendering (entry ids), status }

// A run's step k. Then steps come from the chain on screen, so changes you make while picking (say, what
// happens next) apply when you Continue. Step 0 and steps no longer on screen come from the run itself.
function runStep(run, k) {
  return (k > 0 && state.chain.steps[k - 1]) || run.steps[k];
}
const runLength = run => (run.steps.length ? Math.max(run.steps.length, state.chain.steps.length + 1) : 0);

function setChainActive(on) {
  state.chainActive = on;
  setBusy(state.busy);
}

// A run's steps as the client uses them, from the recipe-shaped snapshot stored on its first entry.
const runSteps = snapshot => snapshot.map((s, i) => (i === 0
  ? { modelId: s.modelId, workflowId: chainWorkflow(s.modelId, s.workflow) || activeWorkflowId(s.modelId), takes: s.takes, renders: s.renders }
  : thenStep({ ...s, open: false })));

async function runChain() {
  const { all, steps: per } = chainProblems();
  const stepProblem = per.find(Boolean);
  if (all || stepProblem) {
    showError(all || `Then step ${per.indexOf(stepProblem) + 1}: ${stepProblem}`);
    showView('chains');
    return;
  }
  const body = await formRequest();
  if (!body) return;
  const llm = selectedLlm();
  if (llm?.vision === false) return showError(`${llm.name} is text-only, and each Then step shows the image to the Brain. Pick a vision model (👁) in the top bar.`);
  const m0 = currentModel();
  const recipe = chainRecipe();
  const run = { id: crypto.randomUUID(), theme: body.theme, steps: runSteps(recipe.steps), entries: [], picks: new Map(), rendering: new Set(), status: 'running', stopped: false };
  state.run = run;
  body.chain = { runId: run.id, step: 0, steps: recipe.steps };
  setChainActive(true);
  renderRunStrip();
  const entry = await runGeneration(body, m0);
  if (!entry || run.stopped) return finishRun(run);
  run.entries.push(entry);
  renderRunStrip();
  await renderStep(run, entry, 0);
  await advance(run, 0);
}

// Renders a step's freshly written takes with the step's workflow. Must start while they're on the stage.
async function renderStep(run, entry, k) {
  const step = runStep(run, k);
  if (state.entry !== entry) return;
  if (step.workflowId && workflowsFor(entry.modelId).some(f => f.id === step.workflowId)) pickWorkflow(entry.modelId, step.workflowId);
  const cards = state.cards.filter(c => c.rb && !c.interrupted);
  run.rendering.add(entry.id);
  renderRunStrip();
  await Promise.all(cards.map(c => { c.rb.count = step.renders; return startRender(c); }));
  run.rendering.delete(entry.id);
  renderRunStrip();
}

// The image renders a step made (what the next step can continue from).
function stepOutputs(run, k) {
  return run.entries.filter(e => e.chain?.step === k).flatMap(entry => entry.variations.flatMap((v, index) =>
    (v.renders || []).flatMap(render => render.files.filter(f => f.kind === 'image').map(file => ({ entry, index, render, file })))));
}
const pickKey = it => `${it.render.id}|${it.file.file}`;
const continuedFrom = (run, it) => run.entries.some(e => e.source?.renderId === it.render.id && e.source.file === it.file.file);

async function advance(run, k) {
  const next = runStep(run, k + 1);
  if (!next) return finishRun(run, '✓ Chain done');
  if (next.gate === 'auto') return continueWith(run, k, stepOutputs(run, k).filter(it => !continuedFrom(run, it)));
  if (next.gate === 'brain') {
    const best = await brainBest(run, k, next);
    if (best) return continueWith(run, k, [best]);
    if (run.stopped || state.run !== run) return finishRun(run);
  }
  finishRun(run);
  toast(`⏸️ Pick the ${outputNoun(modelById(runStep(run, k).modelId), 2).replace(/^2 /, '')} to continue with, then Continue ▶`);
}

async function continueWith(run, k, items) {
  const step = runStep(run, k + 1);
  const model = modelById(step?.modelId);
  if (!model) return showError('This chain\'s next model no longer exists.');
  const problem = state.chain.steps[k] === step && chainProblems().steps[k];
  if (problem) return showError(`Then step ${k + 1}: ${problem}`);
  if (!items.length) {
    finishRun(run);
    return toast(`Nothing to continue with: step ${k + 1} has no image renders.`, true);
  }
  run.status = 'running';
  run.stopped = false;
  items.forEach(it => run.picks.delete(pickKey(it)));
  setChainActive(true);
  renderRunStrip();
  const rendering = [];
  for (const it of items) {
    if (run.stopped) break;
    let img;
    try {
      img = await imageFromRender(it.file);
    } catch (err) {
      showError(`Couldn't use that render: ${friendly(err)}`);
      break;
    }
    // A character animation takes the character's shape (and the motion video from your inputs, cropped to it).
    const motion = model.motionVideo ? videoForRequest() : null;
    const shape = img.ratio || (motion && state.video.ratio);
    const aspect = ownAspect(model, shape) || closestAspect(model, shape) || model.defaults.aspectRatio || '';
    const body = {
      modelId: model.id,
      theme: step.direction.trim(),
      imageRole: chainUses(model).includes(step.use) ? step.use : chainUses(model)[0],
      ...(motion ? { video: motion } : {}),
      aspectRatio: aspect,
      resolution: resolutionFor({ ...model, resolutions: sizeChoices(model, aspect) }, aspect, model.defaults.resolution) || model.defaults.resolution || '',
      duration: model.kind === 'video' ? step.duration : '',
      length: model.defaults.length,
      temperature: model.defaults.temperature,
      variations: step.takes,
      imageFile: img.file,
      source: { entryId: it.entry.id, index: it.index, renderId: it.render.id, file: it.file.file },
      chain: { runId: run.id, step: k + 1 },
    };
    const entry = await runGeneration(body, model);
    if (!entry) break;
    run.entries.push(entry);
    renderRunStrip();
    rendering.push(renderStep(run, entry, k + 1)); // ComfyUI renders while the brain writes the next one
  }
  await Promise.all(rendering);
  if (run.stopped || state.run !== run) return finishRun(run);
  await advance(run, k + 1);
}

// The Brain picks the one render of step k the next step goes on from; null (and a toast) if it can't.
async function brainBest(run, k, next) {
  const items = stepOutputs(run, k).filter(it => !it.render.hidden && !continuedFrom(run, it));
  if (items.length < 2) return items[0] || null;
  const m = modelById(next.modelId);
  const role = USE_LABEL[next.use] || 'starting picture';
  const purpose = `the ${role} of the next step (${m?.name || 'the next model'}${next.direction.trim() ? `: ${next.direction.trim()}` : ''}), for “${run.theme || 'the idea'}”`;
  run.picking = true;
  renderRunStrip();
  try {
    needVision();
    const { it, why } = await brainPicks(items, purpose);
    if (run.stopped || state.run !== run) return null;
    toast(`🧠 Out of ${items.length}, the Brain picked take ${it.index + 1}: ${why.replace(/[.!]+$/, '')}`);
    return it;
  } catch (err) {
    if (!run.stopped) toast(`🧠 The Brain couldn't pick: ${friendly(err)}`, true);
    return null;
  } finally {
    run.picking = false;
    renderRunStrip();
  }
}

function finishRun(run, message) {
  run.status = runStep(run, run.entries.reduce((k, e) => Math.max(k, e.chain?.step ?? 0), 0) + 1) ? 'waiting' : 'done';
  setChainActive(false);
  renderRunStrip();
  if (run.status === 'waiting' && !run.stopped && isView('create')) {
    setCreateWorkspace('results');
    showStageTab('pipeline');
  }
  state.cards.forEach(renderTiles);
  if (message && !run.stopped) toast(message);
}

// A refine or a saved edit brings back a new copy of the entry: keep the run pointing at it.
function syncRunEntry(entry) {
  const list = state.run?.entries;
  const i = list ? list.findIndex(e => e.id === entry.id) : -1;
  if (i < 0) return;
  list[i] = entry;
  renderRunStrip();
}

function closeRun() {
  state.run = null;
  renderRunStrip();
}

// Shows one of the run's entries on the stage, leaving the Create form as it is.
function showEntry(entry) {
  if (state.busy) return toast('Hold on, a prompt is still cooking.', true);
  state.timings = {};
  renderResults(entry);
  syncDurationNote();
  setCreateWorkspace('results');
  renderRunStrip();
}

// Which step of the current run the stage's entry belongs to, if a next step can continue from it.
function pickStep() {
  const run = state.run;
  if (!run || !state.entry?.chain || state.entry.chain.runId !== run.id) return null;
  const k = state.entry.chain.step;
  return runStep(run, k + 1) && !state.chainActive ? k : null;
}

// The step Continue and Pick all act on: the one on stage if it can go on, else the newest step.
function focusStep(run) {
  return pickStep() ?? run.entries.reduce((k, e) => Math.max(k, e.chain?.step ?? 0), 0);
}

function togglePick(it) {
  const run = state.run;
  if (!run) return;
  const key = pickKey(it);
  if (run.picks.has(key)) run.picks.delete(key); else run.picks.set(key, it);
  state.cards.forEach(renderTiles);
  renderRunStrip();
}

function renderRunStrip() {
  $('.pipeline-intro').hidden = Boolean(state.run);
  const el = $('#runStrip');
  const run = state.run;
  el.hidden = !run;
  if (!run) return;
  const steps = Array.from({ length: runLength(run) }, (_, k) => runStep(run, k));
  const last = focusStep(run);
  const next = steps[last + 1];
  const outputs = next ? stepOutputs(run, last) : [];
  const fresh = outputs.filter(it => !continuedFrom(run, it));
  const pool = fresh.length ? fresh : outputs;
  const picks = [...run.picks.values()].filter(it => it.entry.chain?.step === last);
  const writing = state.chainActive && state.busy;
  const status = run.status === 'running'
    ? (writing ? `✍️ Writing step ${state.entry?.chain?.step + 1 || 1}…` : run.picking ? '🧠 Picking the best one…' : run.rendering.size ? '🎨 Rendering…' : '⛓ Running…')
    : next ? (outputs.length ? `⏸️ Pick ${outputNoun(modelById(steps[last].modelId), 2).replace(/^2 /, '')} to continue with` : 'Waiting for renders') : '✓ Done';
  const chip = e => {
    const files = e.variations.flatMap(v => (v.renders || []).flatMap(r => r.files.map(f => ({ ...f, at: r.createdAt })))).filter(f => f.kind !== 'audio');
    const cover = files.sort((a, b) => (a.at < b.at ? 1 : -1))[0];
    const m = modelById(e.modelId);
    return `<button type="button" class="rs-chip${e === state.entry ? ' on' : ''}${run.rendering.has(e.id) ? ' busy' : ''}" data-id="${esc(e.id)}" style="--m:${modelColor(m || { id: e.modelId })}" aria-label="Show ${esc(e.modelName)}${e.source ? `, from take ${e.source.index + 1}` : ''}" aria-current="${e === state.entry}">${cover ? mediaTag(cover) : e.imageFile ? `<img src="/images/${esc(e.imageFile)}" alt="">` : `<span class="rs-ico">${kindIcon(e.modelKind)}</span>`}${files.length > 1 ? `<em>${files.length}</em>` : ''}</button>`;
  };
  el.innerHTML = `
    <div class="rs-head">
      <span class="rs-title">⛓ Chain</span>
      <span class="rs-theme" title="${esc(run.theme || '')}">${esc(run.theme || 'from an image')}</span>
      <span class="rs-status" aria-live="polite">${esc(status)}</span>
      <span class="spacer"></span>
      ${next && run.status !== 'running' && outputs.length ? `${pool.length > 1 ? `<button type="button" class="btn small" data-act="pick-all">Pick all ${pool.length}</button>` : ''}<button type="button" class="btn small primary" data-act="continue"${picks.length ? '' : ' disabled'}>Continue ▶${picks.length ? ` ${picks.length}` : ''}</button>` : ''}
      <button type="button" class="icon-btn" data-act="close" aria-label="Close the chain view" title="Close (the run stays in Saved prompts)">✕</button>
    </div>
    <p class="hint">Open a step below to see its prompts and renders. Pick the pictures you want to carry on, then return to Pipeline and Continue.</p>
    <ol class="rs-steps">${steps.map((st, k) => {
      const m = modelById(st.modelId);
      const entries = run.entries.filter(e => e.chain?.step === k);
      return `${k ? `<li class="rs-gate" title="${({ auto: 'Every render goes on', brain: 'The Brain picks the best render to go on' })[st.gate] || 'You pick which renders go on'}">${({ auto: '⚡', brain: '🧠' })[st.gate] || '⏸️'}</li>` : ''}
        <li class="rs-step" style="--m:${m ? modelColor(m) : 'var(--hot)'}">
          <span class="rs-label">${k + 1} · ${kindIcon(m?.kind)} ${esc(m?.name || st.modelId)}</span>
          <div class="rs-items">${entries.map(chip).join('') || '<span class="rs-wait">…</span>'}</div>
        </li>`;
    }).join('')}</ol>`;
}

$('#runStrip').addEventListener('click', e => {
  const run = state.run;
  const b = e.target.closest('button');
  if (!b || !run) return;
  if (b.dataset.act === 'close') return closeRun(), state.cards.forEach(renderTiles);
  const last = focusStep(run);
  if (b.dataset.act === 'pick-all') {
    const outputs = stepOutputs(run, last);
    const fresh = outputs.filter(it => !continuedFrom(run, it));
    (fresh.length ? fresh : outputs).forEach(it => run.picks.set(pickKey(it), it));
    state.cards.forEach(renderTiles);
    return renderRunStrip();
  }
  if (b.dataset.act === 'continue') return continueWith(run, last, [...run.picks.values()].filter(it => it.entry.chain?.step === last));
  if (b.classList.contains('rs-chip')) {
    const entry = run.entries.find(x => x.id === b.dataset.id);
    if (entry && entry !== state.entry) showEntry(entry);
  }
});

// Reopens a whole run from Saved prompts: the Create form gets its first step and its chain back.
async function openRun(entry) {
  const all = await api('/api/history').catch(() => null);
  if (!all) return toast('Couldn\'t load Saved prompts.', true);
  state.history = all;
  const entries = all.filter(e => e.chain?.runId === entry.chain.runId).reverse();
  const root = entries.find(e => e.chain.step === 0);
  const live = entries.find(e => e.id === entry.id) || entry;
  await loadForm(root || live);
  if (root?.chain.steps) {
    const [first, ...rest] = root.chain.steps;
    const wf0 = chainWorkflow(first.modelId, first.workflow);
    if (wf0) pickWorkflow(first.modelId, wf0);
    // Each step as it actually ran (you can change a step while picking), from its newest entry.
    const ran = rest.map((st, i) => {
      const kid = entries.filter(e => e.chain.step === i + 1).at(-1);
      if (!kid) return thenStep({ ...st, open: false });
      const render = kid.variations.flatMap(v => v.renders || []).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).at(-1);
      return thenStep({ ...st, modelId: kid.modelId, direction: kid.theme || '', use: kid.imageRole || st.use, takes: kid.variations.length, duration: kid.duration || st.duration, workflowId: render?.workflowId, open: false });
    });
    state.chain = { recipeId: null, renders: first.renders || 1, steps: ran };
    saveChainState();
    renderChainEditor();
  }
  state.run = { id: entry.chain.runId, theme: (root || live).theme, steps: root?.chain.steps ? runSteps(root.chain.steps) : [], entries, picks: new Map(), rendering: new Set(), status: 'waiting', stopped: false };
  if (!root?.chain.steps) state.run.steps = [...new Set(entries.map(e => e.chain.step))].map(k => ({ modelId: entries.find(e => e.chain.step === k).modelId }));
  finishRun(state.run);
  showView('create');
  showEntry(live);
}

// ---------- lightbox ----------

// pin: the render kept on the left while you compare (⇆ Compare), or null. shown: what the stage holds now, so
// rating or redrawing the side panel doesn't start a playing video again.
const lb = { items: [], index: 0, fromGallery: false, fromReel: false, returnFocus: null, pin: null, shown: '' };

function openLightbox(items, index, { fromGallery = false, fromReel = false, compare = false, filtered = false } = {}) {
  lb.items = [...items];
  lb.filtered = filtered; // what Your renders' filters let through: a render rated out of them leaves
  lb.index = index;
  lb.fromGallery = fromGallery;
  lb.fromReel = fromReel; // opened from Your renders (on Create or in the Library)
  lb.pin = compare ? items[0] : null;
  lb.returnFocus = document.activeElement;
  $('#lightbox').hidden = false;
  document.body.style.overflow = 'hidden';
  lbRender();
  $('#lbClose').focus();
}

function closeLightbox() {
  // Stopped and unloaded before it goes, so no browser keeps a player going out of sight, and the file is let go.
  for (const m of $$('video, audio', $('#lbStage'))) { m.pause(); m.removeAttribute('src'); m.load(); }
  $('#lightbox').hidden = true;
  $('#lbStage').innerHTML = '';
  holdHoverUnderPointer();
  lb.shown = '';
  lb.pin = null;
  document.body.style.overflow = '';
  const seen = lb.items[lb.index];
  if ((lb.fromGallery || lb.fromReel) && seen) {
    // Your renders and the Library mark the render you looked at last (you may have browsed on from the one you opened).
    state.gallerySeen = galleryKey(seen);
    const tile = markSeen();
    if (tile) {
      tile.focus({ preventScroll: true });
      tile.scrollIntoView({ block: 'nearest' });
      return;
    }
  }
  lb.returnFocus?.focus?.({ preventScroll: true });
  requestAnimationFrame(resizeTextareas);
}

const galleryKey = it => `${it.render.id}/${it.file.file}`;
function markSeen() {
  let hit = null;
  $$('#reelGrid > .reel-cell').forEach(t => { const on = t.dataset.key === state.gallerySeen; t.classList.toggle('seen', on); if (on) hit = $('.rtile', t); });
  return hit;
}

function stepLightbox(d) {
  if (!lb.items.length) return;
  lb.index = (lb.index + d + lb.items.length) % lb.items.length;
  lbRender();
}

// The stage: the render, or with ⇆ Compare two side by side (the one you kept on the left, the one you browse on
// the right), each with its stars. Drawn again only when what it shows changes.
function drawLbStage(it) {
  const stage = $('#lbStage');
  const key = r => `${r.render.id}/${r.file.file}`;
  const pin = lb.pin && lb.items.find(x => key(x) === key(lb.pin)); // (gone if it was deleted meanwhile)
  if (lb.pin && !pin) lb.pin = null;
  const shown = pin ? `${key(pin)}|${key(it)}` : key(it);
  const stars = (r, side) => `<div class="lb-pane-bar"><span class="lb-pane-name">${side === 'left' ? 'Pinned · ' : ''}${esc(cut(r.entry.theme || 'From an image', 40))} · take ${r.index + 1}${r.render.seed != null ? ` · seed ${r.render.seed}` : ''}</span>${rateBarHtml(ratingOf(r.render), side === 'left' ? 'the one on the left' : 'the one on the right')}${side === 'right' ? '<button type="button" class="btn small" data-pane="keep" title="Use this as the comparison reference. Ratings are saved separately.">Pin on the left</button>' : ''}</div>`;
  if (shown !== lb.shown) {
    lb.shown = shown;
    stage.classList.toggle('pair', Boolean(pin));
    stage.innerHTML = pin
      ? `<figure class="lb-pane" data-side="left">${mediaTag(pin.file, { controls: true })}<div class="lb-pane-slot"></div></figure><figure class="lb-pane" data-side="right">${mediaTag(it.file, { controls: true })}<div class="lb-pane-slot"></div></figure>`
      : mediaTag(it.file, { controls: true });
    lbSound(stage);
  }
  if (!pin) return;
  $('[data-side="left"] .lb-pane-slot', stage).innerHTML = stars(pin, 'left');
  $('[data-side="right"] .lb-pane-slot', stage).innerHTML = key(pin) === key(it) ? '<div class="lb-pane-bar"><span class="lb-pane-name">The same one: ← → picks another to compare with</span></div>' : stars(it, 'right');
}

// Lightbox videos play with the sound you left the last one at (on or off, and how loud), remembered across
// reloads; in ⇆ Compare only the one on the right is heard. If the browser won't start it with sound, it starts muted.
function lbSound(stage) {
  const vids = $$('video', stage);
  vids.forEach((v, i) => {
    const heard = i === vids.length - 1;
    const s = heard ? saved.get('lbSound', { muted: false, volume: 1 }) : { muted: true, volume: 1 };
    v.volume = s.volume;
    v.muted = s.muted;
    let forced = false;
    if (heard) v.addEventListener('volumechange', () => { if (forced) forced = false; else saved.set('lbSound', { muted: v.muted, volume: v.volume }); });
    v.play().catch(err => { if (err.name !== 'NotAllowedError' || v.muted) return; forced = true; v.muted = true; v.play().catch(() => {}); });
  });
}

$('#lbStage').addEventListener('click', async e => {
  const side = e.target.closest('.lb-pane')?.dataset.side;
  if (!side || !lb.pin) return;
  const item = side === 'left' ? lb.items.find(x => x.render.id === lb.pin.render.id && x.file.file === lb.pin.file.file) : lb.items[lb.index];
  const star = e.target.closest('[data-rate]');
  if (star && item && side === 'right') {
    e.stopPropagation();
    rateInLightbox(Number(star.dataset.rate)); // rated out of the filters, it leaves like from the side panel
  } else if (star && item) {
    e.stopPropagation();
    const n = Number(star.dataset.rate);
    try {
      item.render = await rateRender(item.entry, item.render, n === ratingOf(item.render) ? 0 : n);
      if (side === 'left') lb.pin = item;
      lbRender();
    } catch (err) {
      toast(err.message, true);
    }
  } else if (e.target.closest('[data-pane="keep"]')) {
    e.stopPropagation();
    lb.pin = lb.items[lb.index];
    stepLightbox(1);
  }
});

// What the filters no longer let through (rated or changed while the viewer is open) leaves what you browse;
// the one pinned in ⇆ Compare stays.
function lbPrune() {
  if (!lb.filtered) return;
  const keep = x => (lb.pin && x.render.id === lb.pin.render.id) || reelMatch(x);
  if (lb.items.every(keep)) return;
  const cur = lb.items[lb.index];
  const before = lb.items.slice(0, lb.index).filter(keep).length;
  lb.items = lb.items.filter(keep);
  lb.index = cur && keep(cur) ? lb.items.indexOf(cur) : before < lb.items.length ? before : 0;
}

// The Brain attached to the exact prompt version this render used. Newer history has its stable model id;
// older history may only have a display name, which is linked only when it has one unambiguous current match.
function brainForRender(entry, render, takeIndex) {
  const version = entry.variations?.[takeIndex]?.versions?.[render.versionIndex];
  const id = version?.llmModel || entry.llmModel || '';
  const name = render.brain || version?.llmName || id || (entry.fixed ? `${entry.modelName}'s own prompt (no Brain)` : entry.manual ? 'Your own prompt (no Brain)' : entry.llmName || 'Not recorded');
  const named = state.llms.filter(m => m.name === name);
  const model = llmById(id) || (named.length === 1 ? named[0] : null);
  return { name, model };
}

function brainFactHtml(brain, model) {
  if (!brain.model) return esc(brain.name);
  const m = brain.model;
  const kept = isKept(m, model);
  // 📌 Like what it wrote? Keep this Brain for the model the prompt was written for.
  const keep = model ? `<button type="button" class="lb-brain-keep${kept ? ' on' : ''}" data-lb-brain-keep aria-pressed="${kept}" title="${kept ? `Your pick for ${esc(model.name)}. Click to let it go` : `Keep this Brain for ${esc(model.name)}: it stays at the top of the Brain menu whenever you make something with ${esc(model.name)}`}">📌 ${kept ? 'Your pick for' : 'Keep for'} ${esc(model.name)}</button>` : '';
  return `<span class="lb-brain"><a href="#brains" data-lb-brain="${esc(m.id)}" title="Open ${esc(m.name)} on the Brains page">${esc(brain.name)}</a><label><span class="sr-only">Your rating for ${esc(m.name)}</span><select class="lb-brain-rating" data-lb-brain-rating aria-label="Rating for ${esc(m.name)}">${brainRatingOptions(m)}</select></label>${keep}</span>`;
}

function openBrainFromLightbox(m) {
  closeLightbox();
  // A saved search or filter must not turn a direct link into an empty Brains page.
  $('#brainSearch').value = m.name;
  brainFilter.traits = [];
  brainFilter.providers = [];
  saved.set('brainFilters', brainFilter);
  showView('brains');
  renderBrains();
  requestAnimationFrame(() => {
    const card = $$('.brain', $('#brainsPane')).find(el => el.dataset.id === m.id);
    if (!card) return;
    card.tabIndex = -1;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'center', behavior: scrollMode() });
  });
}

function lbRender() {
  lbPrune();
  const it = lb.items[lb.index];
  if (!it) return closeLightbox();
  const { entry, render, file } = it;
  const renderModel = renderModelOf(it);
  const brain = brainForRender(entry, render, it.index);
  const rating = ratingOf(render);
  const onStage = !lb.fromGallery && state.entry?.id === entry.id && state.cards.some(c => c.index === it.index && c.rb);
  $('#lightbox').style.setProperty('--m', modelColor(renderModel));
  drawLbStage(it);
  const gid = goingIdOf(it);
  $('#lbStage').classList.toggle('going', Boolean(gid));
  if (($('#lbStage > .going-over [data-undo]')?.dataset.undo || null) !== gid) {
    $('#lbStage > .going-over')?.remove();
    if (gid) $('#lbStage').append(goingOverlay(gid));
  }
  $('#lbPrev').disabled = $('#lbNext').disabled = lb.items.length < 2;
  const facts = [
    ['Model', renderModel.name],
    ['Brain', brainFactHtml(brain, modelById(entry.modelId)), true],
    entry.source ? ['From', takeLabel(entry.source)] : null,
    ['Workflow', render.workflowName],
    entry.line?.text ? ['Says', `“${entry.line.text}”${entry.line.voice?.name ? ` · 🎙 ${entry.line.voice.name}` : ''}`] : null,
    render.seed != null ? ['Seed', render.seed] : null,
    render.sampler ? ['Sampler', `${render.sampler}${render.steps ? ` · ${render.steps} steps` : ''}${render.cfg != null ? ` · CFG ${render.cfg}` : ''}`] : null,
    render.loras?.length ? ['LoRAs', render.loras.map(l => `${loraShort(l.name)} ${Number(l.strength).toFixed(2)}${lb.changedLoras?.id === render.id && lb.changedLoras.names.includes(l.name) ? ' ⚠️ file changed since' : ''}`).join(', ')] : null,
    render.size || render.aspect ? ['Size', render.size || render.aspect] : null,
    render.frames ? ['Frames', `${render.frames}${render.duration ? ` (${render.duration})` : ''}`] : render.duration ? ['Duration', render.duration] : null,
    render.cut ? ['Cut to the line', `${render.cut.to} s (the model made ${render.cut.from} s and went on past the words)`] : null,
    render.secs ? ['Took', `${render.secs}s`] : null,
    ['Made', new Date(render.createdAt).toLocaleString()],
  ].filter(Boolean);
  if (render.loras?.some(l => l.file) && lb.changedLoras?.id !== render.id) {
    lb.changedLoras = { id: render.id, names: [] };
    loraFilesChanged(render.loras).then(names => {
      if (lb.changedLoras?.id !== render.id || !names.length) return;
      lb.changedLoras.names = names;
      if (lb.items[lb.index]?.render.id === render.id && !$('#lightbox').hidden) lbRender();
    });
  }
  $('#lbInfo').innerHTML = `
    <div class="lb-idea${saved.get('lbIdeaOpen', false) ? ' open' : ''}"><button type="button" class="lb-idea-btn" aria-expanded="${saved.get('lbIdeaOpen', false)}">${saved.get('lbIdeaOpen', false) ? '▾' : '▸'} Your idea</button><p class="lb-idea-text">${esc(entry.theme || 'From an image')}</p></div>
    <div class="lb-rate" role="group" aria-label="How good is it?"><span class="lb-rate-q">How good is it?</span>${[1, 2, 3].map(n => `<button type="button" class="chip-btn" data-lb-rate="${n}" aria-pressed="${rating === n}" title="${rating === n ? 'Click again to take the rating off' : `Rate it ${RATINGS[n].toLowerCase()} (key ${n})`}"><b>${starsOf(n)}</b> ${RATINGS[n]}</button>`).join('')}</div>
    <div class="lb-prompt-box" id="lbPromptBox"><pre class="lb-prompt" tabindex="0" aria-label="Prompt text">${esc(render.text)}</pre><div class="lb-prompt-sizebar"><button type="button" id="lbPromptGrip" class="lb-prompt-grip" title="Drag to resize the prompt box (double-click to reset)"><span aria-hidden="true">⤡</span></button><span aria-hidden="true">Drag corner to resize</span></div></div>
    <div class="lb-actions">
      <a class="btn small primary" href="/renders/${encodeURIComponent(file.file)}" download="${esc(file.name || file.file)}">${utilityIcon('download')} Download</a>
      <button type="button" class="btn small" data-lb="copy">${utilityIcon('copy')} Copy prompt</button>
      ${file.kind === 'image' && animateTarget() ? `<button type="button" class="btn small" data-lb="animate" title="Make a video from this still: it becomes the first frame">🎬 Animate this</button>` : ''}
      ${file.kind === 'image' && characterTarget() ? `<button type="button" class="btn small" data-lb="character" title="Make it perform a motion video's moves with ${esc(characterTarget().name)}">🧍 Animate as a character</button>` : ''}
      ${file.kind === 'video' && characterTarget() ? `<button type="button" class="btn small" data-lb="motion" title="Use this video's moves for a character, with ${esc(characterTarget().name)}">🕺 Use as motion video</button>` : ''}
      ${file.kind === 'image' ? '<button type="button" class="btn small" data-lb="use" title="Use this render as the input image for your next prompt">🖼️ Use as input image</button>' : ''}
      ${render.seed != null && state.workflows.some(f => f.id === render.workflowId) ? '<button type="button" class="btn small" data-lb="seed" title="Render with this seed from now on">🔒 Use this seed</button>' : ''}
      ${onStage ? '<button type="button" class="btn small" data-lb="again">Render again</button>' : ''}
      ${entry.joined ? '' : `<span class="lb-open"><button type="button" class="btn small" data-lb="open" title="Back to this prompt on Create: just this take, with this render ringed (every take, with Open all takes)">Open original prompt</button><label><input type="checkbox" data-lb="openall"${saved.get('lbOpenAll', false) ? ' checked' : ''}> Open all takes</label></span>`}
      ${lb.items.length > 1 ? `<button type="button" class="btn small" data-lb="compare" aria-pressed="${Boolean(lb.pin)}" title="${lb.pin ? 'Back to one at a time' : 'Pin this on the left and browse the others beside it'}">${lb.pin ? '✕ Stop comparing' : `${utilityIcon('compare')} Compare`}</button>` : ''}
      ${going.has(render.id) ? '<button type="button" class="btn small primary" data-lb="undo">↶ Undo delete</button>' : `<button type="button" class="btn small danger" data-lb="delete" title="Deletes this render for good, here and in ComfyUI. You get a few seconds to undo">${utilityIcon('delete')} Delete</button>`}
    </div>
    <dl class="lb-facts">${facts.map(([k, v, html]) => `<dt>${esc(k)}</dt><dd>${html ? v : esc(v)}</dd>`).join('')}</dl>
    <p class="muted small">${lb.index + 1} of ${lb.items.length} · ← → to browse · 1 2 3 to rate · Esc to close</p>`;
  wireLightboxPromptResize();
  $('[data-lb="compare"]', $('#lbInfo'))?.addEventListener('click', () => {
    if (lb.pin) lb.pin = null;
    else {
      lb.pin = it;
      lb.index = (lb.index + 1) % lb.items.length; // the next one comes up beside it; ← → pick another
    }
    lbRender();
    $('[data-lb="compare"]', $('#lbInfo'))?.focus();
  });
  // The idea it was made from: two lines, ▸ opens it all (and stays open for the next ones).
  $('.lb-idea-btn', $('#lbInfo')).addEventListener('click', e => {
    const open = !saved.get('lbIdeaOpen', false);
    saved.set('lbIdeaOpen', open);
    $('.lb-idea', $('#lbInfo')).classList.toggle('open', open);
    e.currentTarget.setAttribute('aria-expanded', open);
    e.currentTarget.textContent = `${open ? '▾' : '▸'} Your idea`;
  });
  $('[data-lb="copy"]', $('#lbInfo')).addEventListener('click', e => copyText(render.text, e.currentTarget));
  $$('[data-lb-rate]', $('#lbInfo')).forEach(b => b.addEventListener('click', () => rateInLightbox(Number(b.dataset.lbRate))));
  $('[data-lb-brain]', $('#lbInfo'))?.addEventListener('click', e => {
    e.preventDefault();
    openBrainFromLightbox(brain.model);
  });
  $('[data-lb-brain-keep]', $('#lbInfo'))?.addEventListener('click', async () => {
    const model = modelById(entry.modelId);
    try {
      await keepBrain(brain.model, model, !isKept(brain.model, model));
      if (!$('#lightbox').hidden && lb.items[lb.index]?.render.id === render.id) {
        lbRender();
        $('[data-lb-brain-keep]', $('#lbInfo'))?.focus();
      }
    } catch (err) {
      toast(err.message, true);
    }
  });
  $('[data-lb-brain-rating]', $('#lbInfo'))?.addEventListener('change', async e => {
    const select = e.currentTarget;
    select.disabled = true;
    try {
      await saveBrainRating(brain.model, Number(select.value));
      if (!$('#lightbox').hidden && lb.items[lb.index]?.render.id === render.id) {
        lbRender();
        $('[data-lb-brain-rating]', $('#lbInfo'))?.focus();
      }
    } catch (err) {
      select.disabled = false;
      select.value = String(Number(brain.model.rating || 0));
      toast(err.message, true);
    }
  });
  // Open original prompt: just the take this render came from (its tile ringed), or every take with Open all
  // takes ticked (remembered in this browser).
  $('[data-lb="openall"]', $('#lbInfo'))?.addEventListener('change', e => saved.set('lbOpenAll', e.target.checked));
  $('[data-lb="open"]', $('#lbInfo'))?.addEventListener('click', () => {
    const only = !$('[data-lb="openall"]', $('#lbInfo')).checked;
    closeLightbox();
    openEntry(entry, { take: it.index, seen: galleryKey(it), only });
  });
  $('[data-lb="animate"]', $('#lbInfo'))?.addEventListener('click', () => { closeLightbox(); continueFrom(it, { animate: true }); });
  $('[data-lb="use"]', $('#lbInfo'))?.addEventListener('click', () => { closeLightbox(); continueFrom(it, { animate: false }); });
  $('[data-lb="character"]', $('#lbInfo'))?.addEventListener('click', () => { closeLightbox(); continueFrom(it, { animate: false, character: true }); });
  $('[data-lb="motion"]', $('#lbInfo'))?.addEventListener('click', async () => {
    if (state.busy) return toast('Hold on, a prompt is still cooking. Stop it or wait.', true);
    closeLightbox();
    await flushEdits();
    showView('create');
    setCreateWorkspace('create');
    const target = characterTarget();
    if (target.id !== state.modelId) selectModel(target.id);
    await useRenderAsVideo(it);
    $('#motionZone').scrollIntoView({ block: 'center', behavior: scrollMode() });
  });
  $('[data-lb="seed"]', $('#lbInfo'))?.addEventListener('click', () => {
    const flow = state.workflows.find(f => f.id === render.workflowId);
    if (!flow) return;
    setSeed(flow, { mode: 'fixed', value: render.seed });
    toast(`🔒 “${flow.name}” now renders with seed ${render.seed}`);
  });
  $('[data-lb="again"]', $('#lbInfo'))?.addEventListener('click', () => {
    const card = state.cards.find(c => c.index === it.index);
    if (!card || !card.rb) return;
    if (state.workflows.some(f => f.id === render.workflowId)) setTakeWorkflow(card, render.workflowId);
    renderSharedBar(state.entry, false);
    card.rb.newSeed = true; // "again" always means a new seed, whatever the seed mode
    closeLightbox();
    renderZone(card);
    startRender(card);
  });
  // The lightbox may show another render (or be closed) by the time a delete or its undo lands.
  const redraw = redrawGoing;
  $('[data-lb="undo"]', $('#lbInfo'))?.addEventListener('click', () => undoDelete(render.id, redraw));
  $('[data-lb="delete"]', $('#lbInfo'))?.addEventListener('click', e => confirmClick(e.currentTarget, rating ? `Sure? It's rated ${starsOf(rating)}` : 'Sure?', () => {
    deleteSoon(render.id, `/api/history/${entry.id}/renders/${render.id}`, 'this render', () => deleteRenderNow(entry, render), redraw);
  }));
}

// Rates the render in the lightbox (its buttons, or keys 1 2 3); the rating it has already takes it off.
async function rateInLightbox(n) {
  const it = lb.items[lb.index];
  if (!it) return;
  const was = ratingOf(it.render);
  const want = n === was ? 0 : n;
  try {
    it.render = await rateRender(it.entry, it.render, want);
    // Browsing ★★★ and rated ★★: it no longer fits the filters, so it leaves and the next one comes up.
    const pinned = lb.pin && lb.pin.render.id === it.render.id;
    if (lb.filtered && !pinned && !reelMatch(it)) {
      const at = lb.items.indexOf(it);
      lb.items.splice(at, 1);
      if (lb.index >= lb.items.length) lb.index = 0;
      if (lb.items.length) lbRender(); else closeLightbox();
      toast(`${want ? `Rated ${RATINGS[want].toLowerCase()}` : 'Rating taken off'}: it no longer fits your filters, so it left`, false, { label: '↶ Undo', run: async () => {
        try {
          it.render = await rateRender(it.entry, it.render, was);
          if ($('#lightbox').hidden) return;
          lb.items.splice(Math.min(at, lb.items.length), 0, it);
          lb.index = lb.items.indexOf(it);
          lbRender();
        } catch (err) { toast(err.message, true); }
      } });
      return;
    }
    lbRender();
    $(`[data-lb-rate="${n}"]`, $('#lbInfo'))?.focus();
    announce(want ? `Rated ${RATINGS[want].toLowerCase()}` : 'Rating taken off');
  } catch (err) {
    toast(err.message, true);
  }
}

// Deletes one render for good (the lightbox's Delete, and the assistant after you confirm).
async function deleteRenderNow(entry, render, { quiet = false } = {}) {
  stopWaiting(render.id);
  const { left, ...updated } = await api(`/api/history/${entry.id}/renders/${render.id}`, { method: 'DELETE' });
  forgetRender(updated);
  forgetSeenImages();
  if (!$('#lightbox').hidden) {
    const at = lb.items.findIndex(x => x.render.id === render.id);
    lb.items = lb.items.filter(x => x.render.id !== render.id);
    if (at >= 0 && at < lb.index) lb.index--; // you browsed on while it waited: stay on the one you're looking at
    lb.index = Math.min(lb.index, lb.items.length - 1);
    if (lb.items.length) lbRender(); else closeLightbox();
  }
  if (!quiet) toast(left || '🗑️ Render deleted', Boolean(left));
  return left || null;
}

$('#lbClose').addEventListener('click', closeLightbox);
$('#lbPrev').addEventListener('click', () => stepLightbox(-1));
$('#lbNext').addEventListener('click', () => stepLightbox(1));
// A picture or video fills the stage and is fitted inside it (object-fit: contain), so the dark bands beside or
// above it are still the element: a click there closes the viewer like the empty stage does. A video's own
// controls run along its bottom edge across the full width, so that strip is left to them.
function lbOffMedia(e) {
  const el = e.target;
  if (!el.matches?.('#lbStage img, #lbStage video')) return false;
  const w = el.naturalWidth || el.videoWidth, h = el.naturalHeight || el.videoHeight;
  if (!w || !h) return false;
  const r = el.getBoundingClientRect();
  const k = Math.min(r.width / w, r.height / h);
  const x0 = r.left + (r.width - w * k) / 2, y0 = r.top + (r.height - h * k) / 2;
  if (el.tagName === 'VIDEO' && e.clientY > r.bottom - 64) return false;
  return e.clientX < x0 || e.clientX > x0 + w * k || e.clientY < y0 || e.clientY > y0 + h * k;
}
$('#lightbox').addEventListener('click', e => { if (e.target.id === 'lightbox' || e.target.id === 'lbStage' || lbOffMedia(e)) closeLightbox(); });

// ---------- gallery ----------

async function loadGallery() {
  try {
    state.history = await api('/api/history');
    // (Copies kept from this session give way to the fresh ones: a render whose file is gone leaves.)
    for (const e of state.history) if (sessionCache.has(e.id)) sessionCache.set(e.id, e);
  } catch (err) {
    toast(err.message, true);
  }
  renderReel();
}

function galleryItems() {
  const items = [];
  for (const entry of state.history) {
    entry.variations.forEach((v, index) => {
      for (const render of v.renders || []) for (const file of render.files) items.push({ entry, index, render, file });
    });
  }
  return items.sort((a, b) => (a.render.createdAt < b.render.createdAt ? 1 : -1));
}

// ---------- models → workflows ----------

const MAP_CHIPS = [['prompt', '✍️ Prompt'], ['motion', '🕺 Motion'], ['image', '🖼️ Image'], ['video', '🎞️ Video'], ['size', '📐 Size'], ['duration', '⏱️ Duration'], ['seed', '🎲 Seed']];
// Motion chips only matter on character-animation models.
const mapChips = m => MAP_CHIPS.filter(([k]) => m?.motionVideo || (k !== 'motion' && k !== 'video'));
const sourceLabel = src => (src.startsWith('comfyui:') ? 'from your ComfyUI library' : src.startsWith('comfytemplate:') ? 'ComfyUI template' : src.startsWith('starter:') ? 'came with Prompt Maker' : 'uploaded file');

function renderWorkflowList() {
  const list = $('#wfList');
  const id = state.editId;
  const m = modelById(id);
  $('#wfCard').style.setProperty('--m', m ? modelColor(m) : 'var(--hot)');
  $('#addWorkflowBtn').disabled = !id;
  if (!id) {
    list.innerHTML = '<li class="wf-empty">Save this model first, then attach workflows to it.</li>';
    return;
  }
  const flows = workflowsFor(id);
  if (!flows.length) {
    list.innerHTML = '<li class="wf-empty">No workflows yet. Click <b>＋ Add workflow</b> to pick one you\'ve saved in ComfyUI. It\'s optional: prompts work fine without one.</li>';
    return;
  }
  list.innerHTML = flows.map(f => `
    <li class="wf-row" data-id="${esc(f.id)}">
      <span aria-hidden="true">🎨</span>
      <div><div class="wf-name">${esc(f.name)}${state.wfStale.has(f.id) ? ' <span class="tag warn">↻ changed in ComfyUI</span>' : ''}</div><div class="wf-src">${sourceLabel(f.source)} · ${f.nodes} nodes</div></div>
      <div class="wf-maps">${mapChips(m).map(([k, label]) => `<span class="${f.maps[k] ? 'on' : ''}" title="${f.maps[k] ? 'Set by Prompt Maker' : 'Left as the workflow has it'}">${label}</span>`).join('')}</div>
      <div class="wf-actions">
        <button type="button" class="btn small" data-workflow-help="${esc(f.id)}" aria-haspopup="dialog">Help</button>
        ${state.wfStale.has(f.id) ? '<button type="button" class="btn small primary" data-act="refresh">↻ Update</button>' : ''}
        <button type="button" class="btn small" data-act="setup">⚙ Edit</button>
        <button type="button" class="btn small" data-act="export">Export</button>
        <button type="button" class="btn small danger" data-act="delete">Delete</button>
      </div>
    </li>`).join('');
}

$('#wfList').addEventListener('click', async e => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('.wf-row').dataset.id;
  try {
    if (btn.dataset.act === 'refresh') {
      await updateWorkflow(id);
    } else if (btn.dataset.act === 'setup') {
      const data = await api(`/api/workflows/${id}`);
      openWorkflowDialog({ edit: data });
    } else if (btn.dataset.act === 'export') {
      const w = await api(`/api/workflows/${id}`);
      download(`${slug(w.name) || 'workflow'}.prompt-maker.json`, { format: 'prompt-maker-workflow', version: 1, name: w.name, prompt: w.prompt, mapping: w.mapping, options: w.options, models: w.models || [] });
      toast('⤒ Workflow exported');
    } else if (btn.dataset.act === 'delete') {
      confirmClick(btn, 'Sure?', async () => {
        try {
          await api(`/api/workflows/${id}`, { method: 'DELETE' });
          await loadWorkflows();
          toast('🗑️ Workflow removed');
        } catch (err) {
          toast(`Couldn't remove the workflow: ${err.message}`, true);
        }
      });
    }
  } catch (err) {
    toast(err.message, true);
  }
});

// ---------- add / set up a workflow (dialog) ----------

const dlg = { editId: null, modelId: null, prepared: null, saved: [] };

// Opens on the picker to add a workflow to modelId, or straight on the setup of an existing one (edit).
function openWorkflowDialog({ edit = null, modelId = null, focusSampler = false } = {}) {
  const d = $('#wfDialog');
  dlg.modelId = edit?.modelId || modelId;
  const m = modelById(dlg.modelId);
  d.style.setProperty('--m', m ? modelColor(m) : 'var(--hot)');
  dlg.editId = edit?.id || null;
  $('#wfPickMsg').hidden = true;
  $('#wfDelete').hidden = !edit;
  $('#wfRefresh').hidden = !edit;
  if (edit) $('#wfRefresh').textContent = edit.source?.startsWith('starter:') ? '↻ Update to this version\'s' : edit.source?.startsWith('comfyui:') || edit.source?.startsWith('comfytemplate:') ? '↻ Update from ComfyUI' : '↻ Update from a file';
  if (edit) {
    $('#wfDialogTitle').textContent = `Edit “${edit.name}”`;
    showSetup(edit);
  } else {
    $('#wfDialogTitle').textContent = `Add a workflow to ${m?.name || 'this model'}`;
    $('#wfPick').hidden = false;
    $('#wfSetup').hidden = true;
    $('#wfBack').hidden = true;
    $('#wfSave').hidden = true;
    switchWfTab('comfy');
  }
  if (!d.open) d.showModal();
  if (focusSampler) requestAnimationFrame(() => { $('#rowSeed').scrollIntoView({ block: 'center' }); $('#samplerCtl input:not(:disabled), #samplerCtl select:not(:disabled)')?.focus(); });
}

function switchWfTab(tab) {
  setActive($('.wf-tabs'), tab);
  $$('.wf-tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.value === tab));
  $('#wfFromComfy').hidden = tab !== 'comfy';
  $('#wfFromFile').hidden = tab !== 'upload';
  if (tab === 'comfy') loadSavedWorkflows();
}

// The workflows that come with Prompt Maker for the model, offered first (they show even while ComfyUI is off).
async function renderStarters() {
  const modelId = dlg.modelId;
  $('#wfStarters').hidden = true;
  const list = await api(`/api/workflows/starters?model=${encodeURIComponent(modelId || '')}`).catch(() => []);
  if (dlg.modelId !== modelId) return;
  $('#wfStarters').hidden = !list.length;
  $('#wfStModel').textContent = modelById(modelId)?.name || '';
  const have = new Set(workflowsFor(modelId).map(f => f.source));
  $('#wfStList').innerHTML = list.map(t => `<li><button type="button" data-starter="${esc(t.key)}"><span aria-hidden="true">🎁</span><span class="ws-tpl">${esc(t.title)}${t.note ? `<span class="ws-note">${esc(t.note)}</span>` : ''}</span>${have.has(`starter:${t.key}`) ? '<span class="ws-date">added already</span>' : ''}</button></li>`).join('');
}
$('#wfStList').addEventListener('click', e => {
  const b = e.target.closest('button[data-starter]');
  if (b) prepareWorkflow({ starter: b.dataset.starter });
});

async function loadSavedWorkflows() {
  const list = $('#wfSaved');
  renderStarters();
  list.innerHTML = '<li class="muted small">Looking in ComfyUI…</li>';
  const st = await loadComfyStatus();
  if (!st.ok) {
    list.innerHTML = `<li class="wf-empty">🔌 ComfyUI isn't answering at ${esc(st.url || state.settings?.comfyUrl || '')}. Start it, then <button type="button" class="btn small" id="wfRetry">Try again</button><br><small class="muted">Or switch to <b>Upload a file</b> to use an API-format export.</small></li>`;
    $('#wfRetry').addEventListener('click', loadSavedWorkflows);
    return;
  }
  renderTemplates();
  try {
    dlg.saved = await api('/api/comfy/workflows');
  } catch (err) {
    list.innerHTML = `<li class="wf-empty">${esc(err.message)}</li>`;
    return;
  }
  renderSavedList();
}

// ComfyUI's own templates for the model (its playbook names them), offered above your saved workflows.
function renderTemplates() {
  const m = modelById(dlg.modelId);
  const list = m?.comfyTemplates || [];
  $('#wfTemplates').hidden = !list.length;
  $('#wfTplModel').textContent = m?.name || '';
  const have = new Set(workflowsFor(dlg.modelId).map(f => f.source));
  $('#wfTplList').innerHTML = list.map(t => `<li><button type="button" data-template="${esc(t.name)}" data-title="${esc(t.title)}"><span aria-hidden="true">⭐</span><span class="ws-tpl">${esc(t.title)}${t.note ? `<span class="ws-note">${esc(t.note)}</span>` : ''}</span>${have.has(`comfytemplate:${t.name}`) ? '<span class="ws-date">added already</span>' : ''}</button></li>`).join('');
}
$('#wfTplList').addEventListener('click', e => {
  const b = e.target.closest('button[data-template]');
  if (b) prepareWorkflow({ template: b.dataset.template, templateTitle: b.dataset.title });
});

function renderSavedList() {
  const q = $('#wfSearch').value.trim().toLowerCase();
  const items = dlg.saved.filter(f => !q || f.path.toLowerCase().includes(q));
  $('#wfSaved').innerHTML = items.length
    ? items.map(f => `<li><button type="button" data-path="${esc(f.path)}"><span aria-hidden="true">🧩</span><span class="ws-name">${esc(f.path.replace(/\.json$/i, ''))}</span><span class="ws-date">${f.modified ? timeAgo(new Date(f.modified).toISOString()) : ''}</span></button></li>`).join('')
    : `<li class="wf-empty">${dlg.saved.length ? 'No matches.' : 'No saved workflows in ComfyUI yet. Save one there (Workflow → Save), or upload a file.'}</li>`;
}

$('#wfSearch').addEventListener('input', renderSavedList);
$('#wfSaved').addEventListener('click', e => {
  const b = e.target.closest('button[data-path]');
  if (b) prepareWorkflow({ comfyPath: b.dataset.path });
});
$('.wf-tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) switchWfTab(b.dataset.value); });
$('#wfClose').addEventListener('click', () => $('#wfDialog').close());
$('#wfBack').addEventListener('click', () => openWorkflowDialog({ modelId: dlg.modelId }));
$('#wfRefresh').addEventListener('click', () => {
  const flow = state.workflows.find(f => f.id === dlg.editId);
  if (!flow) return;
  if (/^(comfyui|comfytemplate|starter):/.test(flow.source)) updateWorkflow(flow.id, { review: true });
  else $('#wfRefreshFile').click();
});
$('#wfRefreshFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || !dlg.editId) return;
  try {
    await updateWorkflow(dlg.editId, { json: JSON.parse(await file.text()), review: true });
  } catch {
    wfToast('That file isn\'t valid JSON. Pick a ComfyUI workflow (.json).');
  }
});
$('#wfDelete').addEventListener('click', e => {
  const id = dlg.editId;
  if (!id) return;
  confirmClick(e.currentTarget, 'Sure? Delete it', async () => {
    try {
      await api(`/api/workflows/${id}`, { method: 'DELETE' });
      $('#wfDialog').close();
      await loadWorkflows();
      toast('🗑️ Workflow removed');
    } catch (err) {
      wfToast(err.message);
    }
  });
});
$('#wfDrop').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#wfFile').click(); } });
$('#wfFile').addEventListener('change', e => { readWorkflowFile(e.target.files[0]); e.target.value = ''; });
$('#wfDrop').addEventListener('dragover', e => { e.preventDefault(); e.currentTarget.classList.add('drag'); });
$('#wfDrop').addEventListener('dragleave', e => e.currentTarget.classList.remove('drag'));
$('#wfDrop').addEventListener('drop', e => {
  e.preventDefault();
  e.stopPropagation();
  e.currentTarget.classList.remove('drag');
  readWorkflowFile(e.dataTransfer.files[0]);
});

async function readWorkflowFile(file) {
  if (!file) return;
  let json;
  try {
    json = JSON.parse(await file.text());
  } catch {
    return wfMessage('That file isn\'t valid JSON. Pick a ComfyUI workflow (.json).');
  }
  prepareWorkflow({ json, name: file.name });
}

function wfMessage(msg) {
  const el = $('#wfPickMsg');
  el.textContent = msg || '';
  el.hidden = !msg;
}

async function prepareWorkflow(payload) {
  wfMessage('');
  $('#wfBusy').hidden = false;
  try {
    const data = await api('/api/workflows/prepare', { method: 'POST', body: payload });
    dlg.editId = null;
    showSetup(data);
  } catch (err) {
    wfMessage(err.message);
  } finally {
    $('#wfBusy').hidden = true;
  }
}

const targetKey = t => (t ? `${t.node}|${t.input}` : '');

const PARAM_LABEL = { seed: 'Seed', steps: 'Steps', cfg: 'CFG', sampler: 'Sampler', scheduler: 'Scheduler', denoise: 'Denoise', pose: 'Pose strength', poseStart: 'Pose start', poseEnd: 'Pose end', identity: 'Character strength' };
// What the character-animation knobs do (Wan Animate 2), shown on hover.
const PARAM_TIP = {
  pose: 'How strongly the motion video drives the moves. 1 is as trained; lower loosens it, higher follows it harder.',
  poseStart: 'When, in the sampling steps (0–1), the motion video starts to count.',
  poseEnd: 'When, in the sampling steps (0–1), the motion video stops counting. Around 0.7 keeps the moves but loosens fine detail.',
  identity: 'How closely the character keeps the image\'s look. Below 1 lets the prompt restyle it; above 1 holds it tighter.',
};
const paramLabel = p => {
  const stage = /^(stage\d+|first|second|pass\d+|hires|refiner|base)_/i.exec(p.input)?.[1];
  const base = p.input.toLowerCase() === 'guidance' ? 'Guidance' : PARAM_LABEL[p.kind];
  return stage ? `${base} (${stage.replace(/_/g, ' ')})` : base;
};

// The workflow's seed / steps / CFG / sampler / scheduler, shown as they are and editable.
function renderSamplerControls(data) {
  const box = $('#samplerCtl');
  const params = data.candidates?.params || [];
  const overrides = data.overrides || {};
  const groups = new Map();
  for (const p of params) {
    if (!groups.has(p.node)) groups.set(p.node, []);
    groups.get(p.node).push(p);
  }
  box.innerHTML = '';
  for (const [node, list] of groups) {
    const wrap = document.createElement('div');
    wrap.className = 'sp-node';
    wrap.innerHTML = `<b>#${esc(node)} ${esc(list[0].title)}</b><div class="sp-grid"></div>`;
    for (const p of list) {
      const key = `${p.node}|${p.input}`;
      const current = p.kind === 'seed' ? data.options?.seed ?? overrides[key] ?? p.value : overrides[key] ?? p.value;
      const field = document.createElement('label');
      field.className = 'sp-field';
      field.dataset.key = key;
      field.dataset.kind = p.kind;
      field.dataset.original = String(p.value);
      if (PARAM_TIP[p.kind]) field.title = PARAM_TIP[p.kind];
      const control = p.options
        ? `<select>${p.options.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join('')}</select>`
        : `<input type="${p.kind === 'sampler' || p.kind === 'scheduler' ? 'text' : 'number'}" ${p.kind === 'cfg' ? 'step="0.1" min="0"' : ['denoise', 'poseStart', 'poseEnd'].includes(p.kind) ? 'step="0.01" min="0" max="1"' : ['pose', 'identity'].includes(p.kind) ? 'step="0.05" min="0" max="10"' : p.kind === 'steps' ? 'step="1" min="1"' : 'step="1" min="0"'}>`;
      const locked = p.kind === 'cfg' && Number(p.value) === 1 && overrides[key] === undefined;
      field.innerHTML = `<span>${esc(paramLabel(p))} <button type="button" class="sp-reset" title="Back to the workflow's value (${esc(p.value)})" hidden>↺</button>${locked ? '<button type="button" class="sp-unlock" title="CFG 1 is what distilled, turbo and lightning models need. Unlock only if you know this model takes more.">🔒 unlock</button>' : ''}</span>${control}${locked ? '<small class="sp-lock">Locked at 1 (distilled/turbo)</small>' : ''}`;
      const input = $('input, select', field);
      input.value = String(current);
      input.title = `Workflow value: ${p.value}`;
      if (locked) input.disabled = true;
      const sync = () => {
        const edited = String(input.value) !== String(p.value);
        field.classList.toggle('edited', edited && !input.disabled);
        $('.sp-reset', field).hidden = !edited || input.disabled;
      };
      input.addEventListener('input', sync);
      input.addEventListener('change', sync);
      $('.sp-reset', field).addEventListener('click', e => { e.preventDefault(); input.value = String(p.value); sync(); });
      $('.sp-unlock', field)?.addEventListener('click', e => {
        e.preventDefault();
        input.disabled = false;
        e.currentTarget.remove();
        $('.sp-lock', field)?.remove();
        input.focus();
      });
      sync();
      $('.sp-grid', wrap).append(field);
    }
    box.append(wrap);
  }
  syncSeedFields();
}

// Seed fields only matter when the seed isn't random.
function syncSeedFields() {
  const random = $('#optSeedMode').value === 'random';
  $$('#samplerCtl .sp-field[data-kind="seed"]').forEach(f => {
    const input = $('input', f);
    input.disabled = random;
    f.title = random ? 'A new random seed is used every render' : '';
    f.classList.toggle('edited', !random && input.value !== f.dataset.original);
  });
}
$('#optSeedMode').addEventListener('change', syncSeedFields);

function readOverrides() {
  const out = {};
  for (const f of $$('#samplerCtl .sp-field')) {
    const input = $('input, select', f);
    if (input.disabled) continue;
    if (f.dataset.kind === 'seed') continue; // the seed is the seed mode's value, saved with the options
    if (String(input.value) === f.dataset.original) continue;
    out[f.dataset.key] = f.dataset.kind === 'sampler' || f.dataset.kind === 'scheduler' ? input.value : Number(input.value);
  }
  return out;
}
const parseTarget = v => (v ? { node: v.slice(0, v.lastIndexOf('|')), input: v.slice(v.lastIndexOf('|') + 1) } : null);

function optionLabel(c) {
  let extra = '';
  if (typeof c.value === 'string' && c.value) extra = ` — “${c.value.slice(0, 42)}${c.value.length > 42 ? '…' : ''}”`;
  else if (typeof c.value === 'number') extra = ` (${c.value})`;
  return `${c.label}${extra}`;
}

function fillMap(sel, list, current, none = '— leave as the workflow has it —') {
  const opts = list.slice();
  if (current && !opts.some(c => c.node === current.node && c.input === current.input)) opts.unshift({ ...current, label: `#${current.node} → ${current.input}` });
  sel.innerHTML = `<option value="">${esc(none)}</option>${opts.map(c => `<option value="${esc(targetKey(c))}">${esc(optionLabel(c))}</option>`).join('')}`;
  sel.value = targetKey(current);
}

function addPromptRow(current) {
  const row = document.createElement('div');
  row.className = 'map-multi';
  const first = !$('#mapPrompt .map-multi');
  row.innerHTML = `<select aria-label="${first ? 'Prompt goes into' : 'Also send the prompt to'}"></select>${first ? '' : '<button type="button" class="icon-btn" aria-label="Remove">✕</button>'}`;
  fillMap($('select', row), dlg.prepared.candidates.text, current, first ? '— pick where the prompt goes —' : '— pick an input —');
  $('button', row)?.addEventListener('click', () => row.remove());
  const add = $('#mapPrompt .map-add');
  if (add) add.before(row); else $('#mapPrompt').append(row);
}

function showSetup(data) {
  dlg.prepared = data;
  $('#wfPick').hidden = true;
  $('#wfSetup').hidden = false;
  $('#wfBack').hidden = Boolean(dlg.editId);
  $('#wfSave').hidden = false;
  $('#wfSave').textContent = dlg.editId ? 'Save changes' : 'Save workflow';
  $('#wfName').value = data.name || '';
  $('#wfWarnings').innerHTML = (data.warnings || []).map(w => `<p class="wf-warn">⚠️ ${esc(w)}</p>`).join('');
  const c = data.candidates;
  const m = data.mapping;
  $('#mapPrompt').innerHTML = '<button type="button" class="btn small map-add">＋ Also send the prompt to…</button>';
  $('#mapPrompt .map-add').addEventListener('click', () => addPromptRow(null));
  (m.prompt?.length ? m.prompt : [null]).forEach(t => addPromptRow(t));
  if (!c.text.length) $('#wfWarnings').insertAdjacentHTML('beforeend', '<p class="wf-warn">⚠️ This workflow has no text input to put a prompt into. It can\'t be used for rendering prompts.</p>');
  fillMap($('#mapImage'), c.image, m.image);
  fillMap($('#mapMotion'), c.motion || [], m.motion?.[0] || null);
  fillMap($('#mapVideo'), c.video || [], m.video || null);
  fillMap($('#mapWidth'), c.width, m.width);
  fillMap($('#mapHeight'), c.height, m.height);
  fillMap($('#mapAspect'), c.aspect, m.aspect);
  fillMap($('#mapSeconds'), c.seconds, m.seconds);
  fillMap($('#mapFrames'), c.frames, m.frames);
  fillMap($('#mapFps'), c.fps, m.fps);
  $('#optSnap').value = String(data.options.snap);
  $('#optFps').value = data.options.fps;
  $('#optFrameRule').value = data.options.frameRule;
  $('#optSeedMode').value = data.options.seedMode || (data.options.randomizeSeed === false ? 'fixed' : 'random');
  $('#optSeedLabel').textContent = c.seed.length ? `${c.seed.length} seed input${c.seed.length > 1 ? 's' : ''}` : 'This workflow has no seed input';
  $('#optSeedMode').disabled = !c.seed.length;
  renderSamplerControls(data);
  // Only show what this workflow can actually take; name the rest.
  const rows = [
    ['#rowMotion', 'a motion prompt', c.motion?.length || m.motion?.length],
    ['#rowImage', 'an input image', c.image.length || m.image],
    ['#rowVideo', 'a motion video', c.video?.length || m.video],
    ['#rowSize', 'a size', c.width.length || c.height.length || c.aspect.length || m.width || m.aspect],
    ['#rowDuration', 'a duration', c.seconds.length || c.frames.length || m.seconds || m.frames],
    ['#rowSeed', 'sampler settings', c.seed.length || (c.params || []).length],
  ];
  const missing = [];
  const motionModel = Boolean(modelById(dlg.modelId || data.modelId)?.motionVideo);
  for (const [sel, what, has] of rows) {
    const motionRow = sel === '#rowMotion' || sel === '#rowVideo';
    $(sel).hidden = motionRow && !has && !motionModel; // only character animation cares
    $(sel).classList.toggle('unused', !has);
    if (!has && !$(sel).hidden) missing.push(what);
  }
  $('#mapMissing').hidden = !missing.length;
  $('#mapMissing').textContent = missing.length ? `Not in this workflow: ${missing.join(', ')}. Those stay as the workflow has them.` : '';
  $('#wfName').focus();
}

$('#wfSave').addEventListener('click', async () => {
  const data = dlg.prepared;
  const prompt = $$('#mapPrompt select').map(s => parseTarget(s.value)).filter(Boolean);
  if (!prompt.length) return wfToast('Pick where the prompt goes first.');
  // The picture slots found in the workflow stay (names, hints, optional); the first follows the Image choice.
  const image = parseTarget($('#mapImage').value);
  const slots = (data.mapping?.images || []).filter(x => !image || x.node !== image.node || x.input !== image.input);
  const mapping = {
    prompt,
    motion: [parseTarget($('#mapMotion').value)].filter(Boolean),
    image,
    images: image ? [{ ...((data.mapping?.images || []).find(x => x.node === image.node && x.input === image.input) || {}), ...image, optional: false }, ...slots] : [],
    video: parseTarget($('#mapVideo').value),
    width: parseTarget($('#mapWidth').value),
    height: parseTarget($('#mapHeight').value),
    aspect: parseTarget($('#mapAspect').value),
    seconds: parseTarget($('#mapSeconds').value),
    frames: parseTarget($('#mapFrames').value),
    fps: parseTarget($('#mapFps').value),
    seed: data.candidates.seed.map(t => ({ node: t.node, input: t.input })),
  };
  const seedField = $('#samplerCtl .sp-field[data-kind="seed"] input');
  const options = { snap: Number($('#optSnap').value), fps: Number($('#optFps').value) || 24, frameRule: $('#optFrameRule').value, seedMode: $('#optSeedMode').value, ...(seedField && $('#optSeedMode').value !== 'random' ? { seed: Number(seedField.value) } : {}) };
  const name = $('#wfName').value.trim() || data.name;
  try {
    const overrides = readOverrides();
    if (dlg.editId) await api(`/api/workflows/${dlg.editId}`, { method: 'PUT', body: { name, mapping, options, overrides } });
    else {
      const added = await api('/api/workflows', { method: 'POST', body: { modelId: dlg.modelId, name, source: data.source, sourceModified: data.sourceModified, prompt: data.prompt, models: data.models || [], mapping, options, overrides } });
      saved.set(`wf.${dlg.modelId}`, added.id); // a workflow you just added is the one you want next
    }
    $('#wfDialog').close();
    await loadWorkflows();
    toast(dlg.editId ? '💾 Workflow updated' : `🎨 “${name}” is ready: hit ▶ Render on any take`);
    loadComfyStatus();
  } catch (err) {
    wfToast(err.message);
  }
});

function wfToast(msg) {
  const w = $('#wfWarnings');
  w.querySelector('.wf-err')?.remove();
  w.insertAdjacentHTML('afterbegin', `<p class="wf-warn wf-err">✋ ${esc(msg)}</p>`);
  w.scrollIntoView({ block: 'nearest' });
}

$('#addWorkflowBtn').addEventListener('click', () => openWorkflowDialog({ modelId: state.editId }));

// Settings: ComfyUI connection test.
$('#sComfyTest').addEventListener('click', async () => {
  const out = $('#sComfyResult');
  out.hidden = false;
  out.className = 'test-result';
  out.textContent = 'Testing…';
  const res = await api(`/api/comfy/status?url=${encodeURIComponent($('#sComfyUrl').value.trim())}`).catch(err => ({ ok: false, error: err.message }));
  out.className = `test-result ${res.ok ? 'ok' : 'bad'}`;
  out.textContent = res.ok
    ? `✓ Connected to ComfyUI ${res.version}${res.gpu ? ` on ${res.gpu}` : ''}${res.vramTotal ? ` (${Math.round(res.vramTotal / 2 ** 30)} GB)` : ''}.`
    : `✗ ${res.error}`;
});

// ---------- the assistant (✦ Ask) ----------
// Chat with the Brain, which can look at and use the app through tools. The tools run here, through the same
// functions the buttons use, so everything it does shows up on screen. The conversation lives in the data folder.

const as = { messages: [], plan: null, loaded: false, busy: false, stopped: false, controller: null, running: null, live: null, turnVideos: 0 }; // plan: its to-do list for a long task; turnVideos: video renders this turn started

const T = (name, description, properties = {}, required = []) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
const S = description => ({ type: 'string', description });
const N = description => ({ type: 'number', description });
const I = description => ({ type: 'integer', description });
const B = description => ({ type: 'boolean', description });
const E = (values, description) => ({ type: 'string', enum: values, description });

// The tools a job's steps can use: the ones that set up Create and make things (nothing that deletes or asks).
const JOB_TOOLS = new Set(['set_model', 'set_theme', 'set_dials', 'use_image', 'set_image_role', 'clear_image', 'use_motion_video', 'clear_motion_video', 'edit_motion_video', 'character_from_render', 'pick_workflow', 'add_lora', 'set_lora', 'remove_lora', 'set_seed', 'set_sampler', 'set_auto_render', 'new_session', 'generate', 'refine_take', 'render', 'animate_render', 'use_render_as_image', 'pick_best', 'judge_renders', 'set_line', 'make_voice', 'join_videos', 'build_chain', 'clear_chain', 'load_chain', 'continue_chain', 'rate_render', 'favorite_entry']);

const TOOLS = [
  T('get_state', 'A short look at the Create page (model, theme, image, takes, ComfyUI). The full state is under "The app right now" in your instructions every turn.'),
  T('plan', 'Your to-do list for a task that takes more than about 3 tool calls. Call it first with the goal and the steps (3–12 short lines); then do the steps one at a time and tick each with done; note keeps one line later steps need (a folder, a count, a render id). The plan stays on screen for the user and in your instructions every turn, so you never re-plan or explain it again. clear ends it once everything is ticked (or the user changes their mind).', {
    goal: S('One line: what the user asked for'),
    steps: { type: 'array', items: { type: 'string' }, description: 'The steps in order, each a short line (replaces the old list)' },
    done: { type: 'array', items: { type: 'integer' }, description: 'Step numbers now done (1 = the first)' },
    note: S('One line to remember for the next steps (replaces the old note)'),
    clear: B('true: the plan is finished or dropped'),
  }),
  T('list_models', 'The target models (image and video) with their aspect ratios, resolutions and durations.'),
  T('list_workflows', 'The ComfyUI workflows of a model, and which one is picked.', { model: S('Model name; default: the current model') }),
  T('list_loras', 'The LoRAs available for a model (from its LoRA folder) and the ones in use on the picked workflow.', { model: S('Model name; default: the current model'), search: S('Words to filter by') }),
  T('read_guide', 'Look up how something in Prompt Maker works, in its user guide. Use it before answering how-to questions.', { topic: S('What to look up, e.g. "LoRAs" or "animate a still"') }, ['topic']),
  T('search_history', 'Find earlier prompts in Saved prompts by words in their theme or text.', { query: S('Words to look for'), limit: I('How many, up to 10') }, ['query']),
  T('read_take', 'The full text of a take on screen, and its renders.', { take: I('Take number, starting at 1') }, ['take']),
  T('set_model', 'Pick the target model on Create.', { model: S('Model name, e.g. "LTX 2.3"') }, ['model']),
  T('set_theme', 'Write Your idea: what the shot shows, or what happens (when animating an image).', { text: S('The theme') }, ['text']),
  T('set_dials', 'Set size and variations dials. Only the ones given change.', { aspect: S('e.g. "16:9", "9:16"'), resolution: S('One of the model\'s, e.g. "1920×1080", or any W×H of your own'), duration: S('Video only: seconds, 1 to 20, e.g. "6s"'), length: E(['short', 'medium', 'long'], 'Prompt length'), takes: I('How many versions to write, 1–4'), temperature: N('0 = precise … 2 = wild'), look: S('How the camera and light feel (Choose a look, below the image inputs): "brain picks" suits them to the theme, "no look" adds none of the Brain\'s own, one of Natural, Intimate, Powerful, Lonely, Suspense, Horror, Noir, Dreamy, Gritty, Epic, Luxury, or the name of a look the user made (get_state lists them)'), batch: S('What Generate runs: the name of a saved batch, "all" (every batch, one after another) or "off"') }),
  T('set_image_role', 'How the image in your inputs is used.', { role: E(['reference', 'recreate', 'animate', 'character'], 'animate = first frame of a video (video models only); character = the character a motion video animates (character-animation models like Wan Animate 2 only)') }, ['role']),
  T('clear_image', 'Remove the image from your inputs.'),
  T('use_motion_video', 'Set the motion video in your inputs for a character-animation model (Wan Animate 2): the character copies its moves. From a folder (list_folder lists videos too), or a video render (take and render; or the one in the lightbox when neither is given). Switches to that model if needed.', { folder: S('The folder, as list_folder took it'), file: S('The video file name, from list_folder'), take: I('Take number of a video render'), render: I('1 = newest render of that take') }),
  T('clear_motion_video', 'Remove the motion video from your inputs.'),
  T('edit_motion_video', 'Change the motion video in your inputs (needs ffmpeg; each makes a copy and uses it): use only part of it (start and seconds, e.g. the stretch the workflow animates), crop the black bars around its picture, make a 24 fps copy of a fast one, or smooth one that skips (fills in its missing frames and takes out black flashes; slow, a few seconds per second of video).', { start: N('Use part of it: seconds from its start'), seconds: N('Use part of it: how many seconds'), crop_bars: B('Crop the black bars around the picture'), fps24: B('Make a 24 fps copy'), smooth: B('Smooth a video that skips') }),
  T('character_from_render', 'Make a still render the character for Wan Animate 2: switches to that model and attaches the still. Then set a motion video (use_motion_video) and a theme for the place and camera, and generate.', { take: I('Take number; default 1'), render: I('1 = newest render of that take') }),
  T('pick_workflow', 'Pick the ComfyUI workflow that renders the takes (Fine-tune → Rendering).', { name: S('Workflow name') }, ['name']),
  T('add_lora', 'Add a LoRA (from the model\'s LoRA folder) to the picked workflow.', { name: S('LoRA name or part of it'), strength: N('Strength, usually 0.3–1.2; default 1') }, ['name']),
  T('set_lora', 'Change a LoRA\'s strength or switch it on or off (the workflow\'s own LoRAs or added ones), or load another version of it in its place (same switch and strength). The result says when a newer version is in the LoRA folder.', { name: S('LoRA name or part of it'), strength: N('New strength'), on: B('On or off'), version: S('"newest" for the newest version in the LoRA folder, or another file\'s name (or part of it) from the same folder') }, ['name']),
  T('remove_lora', 'Remove a LoRA that was added (the workflow\'s own LoRAs can only be switched off).', { name: S('LoRA name or part of it') }, ['name']),
  T('set_seed', 'Set how the picked workflow seeds each render: random, fixed, increment (+1 each render) or decrement (−1), and/or the seed number.', { mode: E(['random', 'fixed', 'increment', 'decrement'], 'Seed mode'), value: I('The seed (the next one, for increment / decrement)') }),
  T('set_sampler', 'Change the sampler settings of the picked workflow (Fine-tune → Rendering): steps, CFG, sampler, scheduler, denoise, and Wan Animate 2\'s strengths. Only the ones given change; they stay with the workflow until changed again (like the user\'s own tweaks). A workflow with several samplers gets the value in each.', {
    steps: I('Sampling steps, e.g. 20'),
    cfg: N('CFG (guidance)'),
    sampler: S('Sampler name, e.g. "euler"'),
    scheduler: S('Scheduler, e.g. "simple" or "karras"'),
    denoise: N('0–1: how much an image-to-image render may change the input image'),
    pose_strength: N('Wan Animate 2: how strongly the motion video drives the moves (1 = as trained)'),
    character_strength: N('Wan Animate 2: how closely the character keeps the image\'s look (1 = as trained)'),
    reset: B('First put every sampler setting back to the workflow\'s own'),
    unlock_cfg: B('Allow changing a CFG of 1 (distilled, turbo and lightning models need 1): only when the user asks for it'),
  }),
  T('set_auto_render', 'Turn auto-render on or off for the current model (renders every new prompt right away), and how many renders each take gets.', { on: B('On or off'), renders_per_take: I('Renders per take, 1–4 (also where each take\'s Render bar starts)') }, ['on']),
  T('new_session', 'Clear the theme, image and takes to start fresh. Everything stays in Saved prompts.'),
  T('generate', 'Write the takes for the current setup (or run the chain if one is built in Chains). Waits until they are written. The number of takes and the video length stay as last set until changed: give takes whenever the request says how many for this step ("4 takes", "just 1 take"), and on a video model give seconds, judged from what happens in the scene.', { takes: I('How many takes to write, 1–4: the request\'s number for this step. Left out, the dial stays as it is'), seconds: I('Video only: how long the clip should be, 1–20, judged from the action (she picks up her coffee, sips and goes back to typing: about 8; a look up and a nod: 5). A spoken line adds its own length on top when it is longer, so give the seconds for the action around it') }),
  T('refine_take', 'Change a take with an instruction, e.g. "golden hour" or "shorter".', { take: I('Take number, starting at 1'), instruction: S('What to change') }, ['take', 'instruction']),
  T('render', 'Render takes with ComfyUI and wait for the result.', { take: I('Take number; leave out to render every take'), count: I('Renders per take, 1–50; default 1') }),
  T('animate_render', 'Make a still render the first frame of a video: switches to the video model and attaches the still. Then use set_theme for what happens, and generate.', { take: I('Take number; default 1'), render: I('1 = newest render of that take') }),
  T('use_render_as_image', 'Put a still render in your inputs for the next prompt: as the first frame of a video (animate), the character (Wan Animate 2), or a reference / recreate image. Default: the render in the lightbox, else take 1\'s newest.', {
    use: E(['animate', 'character', 'reference', 'recreate'], 'How the next prompt uses it'),
    take: I('Take number on screen'),
    render: I('1 = newest render of that take'),
    render_id: S('A render\'s id from look_at, for one that isn\'t on screen (Your renders, Library)'),
    model: S('The model to use it with, e.g. the video model to animate with; default: the last video model for animate, else the one on Create'),
  }, ['use']),
  T('build_chain', 'Set the steps after step 1 in Chains (replaces any there). Each step continues from the renders of the step before.', {
    steps: { type: 'array', description: 'The Then steps, in order', items: { type: 'object', properties: { model: S('Model name'), use: E(['animate', 'reference', 'recreate', 'character'], 'How it uses the image; animate = first frame; character = Wan Animate 2 (uses the motion video in your inputs)'), what_happens: S('Optional direction'), workflow: S('Optional workflow name'), takes: I('1–4'), renders: I('1–4'), duration: S('Video only: seconds, 1 to 20, e.g. "6s"'), gate: E(['pick', 'brain', 'auto'], 'pick = wait for the user to choose renders; brain = you (the Brain) pick the best render and only it goes on; auto = all go on') }, required: ['model'] } },
  }, ['steps']),
  T('clear_chain', 'Remove every following step from Chains, back to a single step.'),
  T('load_chain', 'Load a saved chain by name.', { name: S('Chain name') }, ['name']),
  T('continue_chain', 'In a chain run that is waiting, send renders on to the next step.', { takes: { type: 'array', items: { type: 'integer' }, description: 'Take numbers whose renders go on; leave out for all of them' } }),
  T('read_playbook', 'Read a model\'s playbook: its instructions for the Brain, description, aspect ratios, resolutions, durations, length targets and example prompts.', { model: S('Model name; default: the current model') }),
  T('edit_playbook', 'Change a model\'s playbook and save it (the user can undo). Only the fields given change. Use it when the user asks you to write, fix or fill in a playbook.', {
    model: S('Model name; default: the current model'),
    instructions: S('The full new instructions (markdown), replacing the old ones'),
    description: S('One line shown under the model picker'),
    aspect_ratios: { type: 'array', items: { type: 'string' }, description: 'e.g. ["1:1", "16:9", "9:16"]' },
    resolutions: { type: 'array', items: { type: 'string' }, description: 'e.g. ["1024×1024", "1920×1080"]' },
    durations: { type: 'array', items: { type: 'string' }, description: 'Video only, e.g. ["5s", "10s"]' },
    length_guide: { type: 'object', properties: { short: S('e.g. "≈40–70 words"'), medium: S('…'), long: S('…') }, description: 'What short, medium and long mean' },
    add_examples: { type: 'array', items: { type: 'string' }, description: 'Complete example prompts to add' },
  }),
  T('undo_playbook_edit', 'Put back the playbook as it was before your last edit_playbook.'),
  T('go_to', 'Open a page of the app. History is Saved prompts; gallery is the Library.', { page: E(VIEWS, 'The page') }, ['page']),
  T('open_history', 'Open an earlier prompt from Saved prompts on the Create page.', { query: S('Words from its theme or text') }, ['query']),
  T('look_at', 'See renders (images, or frames of videos), the input image, or pictures and videos in a folder, with your own eyes. Use it whenever the user asks about how something looks, which one is better, what to change. Renders are numbered per take, 1 = newest. When the user speaks of renders they made ("in the gallery", "my renders", "the ones of the diver"), use gallery with find: every render Prompt Maker ever made is there.', {
    what: E(['takes', 'lightbox', 'input_image', 'this_session', 'gallery', 'files'], 'takes (default): renders of the takes on screen; lightbox: what is open full screen; input_image: the image in your inputs; this_session: every render since Prompt Maker started, newest run first; gallery: every render ever made, newest first; files: pictures or videos in a folder on this computer (folder, files). Each render comes with its render id (for use_render_as_image)'),
    find: S('this_session or gallery: words of what the renders show or of their prompt, e.g. "woman walking apartment"; the best matches come first'),
    take: I('Only this take'),
    renders: { type: 'array', items: { type: 'integer' }, description: 'Only these renders of the take (1 = newest)' },
    folder: S('files: the folder (full path, ~/…, or its name)'),
    files: { type: 'array', items: { type: 'string' }, description: 'files: file names in that folder, or full paths; leave out for the folder\'s first pictures' },
    limit: I('At most this many pictures, up to 8; default 6'),
  }),
  T('pick_best', 'Look at renders and pick the best one for a purpose, then (if asked) rate it and put it in your inputs for the next step. In a job it picks among what the job made so far (this_run: only what this run made), so a job can go: stills, then pick the best, then animate it. Only stills can go in your inputs. Hidden renders are left out.', {
    for: S('What it\'s for, or what makes one the best, e.g. "a stranger sits down next to her: room beside her, moody light"'),
    from: E(['job', 'this_run', 'this_session', 'on_screen', 'gallery'], 'Which renders: in a job, the job\'s (default) or only this run\'s; else this session\'s (default), the takes on screen, or the newest in the Library'),
    kind: E(['any', 'image', 'video'], 'Only stills or only videos (default any; then other than nothing takes stills)'),
    then: E(['nothing', 'animate', 'character', 'reference', 'recreate'], 'What to do with the winner: nothing (default, just say which), or put it in your inputs that way'),
    rate: I('Only when the user asked for the winner to be rated: 1 ★ pretty good, 2 ★★ very good, 3 ★★★ excellent (never lowers a rating it has). Never rate on your own'),
    model: S('The model for the next step, e.g. the video model to animate with'),
  }, ['for']),
  T('judge_renders', 'Look at renders and rate each one for a purpose: ★ pretty good, ★★ very good, ★★★ excellent; a clear failure (warped face or hands, garbled text, broken motion, not what was asked) is hidden from 🎞 Your renders instead (the hidden filter shows it again; nothing is deleted). Renders already rated are left as they are. The reasons go in the job log. It sees videos as a few still frames: it can\'t hear sound or check lip sync. Works in a job (default: what this run made) and in chat (a finished job by its title).', {
    for: S('What makes one good, e.g. "her face matches the still, the sign is spelled right, natural motion"'),
    from: E(['this_run', 'job', 'this_session', 'on_screen', 'gallery'], 'Which renders: in a job, this run\'s (default) or the whole job\'s; else this session\'s (default), the takes on screen, the newest in the Library, or job with job set'),
    kind: E(['any', 'image', 'video'], 'Only stills or only videos (default any)'),
    job: S('With from job outside a job: the job\'s title'),
  }, ['for']),
  T('set_line', '🎙 Give the person a line to say, in a kept voice (video models whose picked workflow takes a sound file, like MiniMax H3): at Generate the line is said in that voice and the video follows it, lips in time. Empty text takes the line off. Needs Voices installed (🎙 Voices page) and a kept voice: the state says which there are.', { text: S('What they say, word for word; "" for no line'), voice: S('A kept voice, by name; default the one picked (else the first)') }, ['text']),
  T('make_voice', '🎙 Make and keep a new voice from a description, for set_line (a name already kept is simply used again). Takes a few seconds (longer the first time). Say what it sounds like: age, warmth, accent, pace, mood.', { name: S('A short name, e.g. "Jess"'), description: S('What it sounds like, e.g. "a woman in her late twenties, warm light alto, soft Midwestern lilt, relaxed pace"'), text: S('A sentence it says as its sample; default a friendly greeting'), language: S('English, German, … ; default auto') }, ['name', 'description']),
  T('join_videos', '🎬 Join videos into one, in order (a new "Joined video" render in 🎞 Your renders and the Library). In a job (from job, the default there): the best video of each run so far, in the runs\' order (the highest rated, else the newest), so a job can end with one film of its cuts. Else: the videos shown in 🎞 Your renders in their order, or render ids.', { from: E(['job', 'shown', 'ids'], 'Which videos: the job\'s best per run; the ones shown in Your renders (their order); or render_ids'), render_ids: { type: 'array', items: { type: 'string' }, description: 'With from ids: render ids (look_at shows them), in order' }, title: S('A name for the joined video') }),
  T('show_render', 'Open a render full screen in the lightbox for the user.', { take: I('Take number; default 1'), render: I('1 = newest render of that take') }),
  T('close_lightbox', 'Close the full-screen lightbox.'),
  T('rate_render', 'Rate a render: 1 ★ pretty good, 2 ★★ very good, 3 ★★★ excellent, 0 takes the rating off (🎞 Your renders and the Library show it, and filter by it). Default: the one in the lightbox.', { take: I('Take number'), render: I('1 = newest render of that take'), rating: I('0–3; default 3') }),
  T('favorite_entry', 'Bookmark the prompt on screen in Saved prompts, or remove its bookmark.', { on: B('true = bookmark (default), false = remove bookmark') }),
  T('delete_render', 'Delete a render for good (asks the user to confirm on screen). Default: the one in the lightbox. Only when the user asked.', { take: I('Take number'), render: I('1 = newest render of that take') }),
  T('delete_entry', 'Delete a prompt from Saved prompts for good, with its renders (asks the user to confirm on screen). Default: the one on screen. Only when the user asked.', { query: S('Words from its theme or text; default: the one on screen') }),
  T('cancel_renders', 'Cancel renders in progress (🎨 Rendering): those of one take on screen, or all.', { take: I('Take number on screen; leave out for every render') }),
  T('set_brain', 'Switch the Brain (the LLM in the top bar) that writes prompts and runs you. A ☁️ cloud Brain asks the user first.', { name: S('Brain name or part of it') }, ['name']),
  T('list_folder', 'List the pictures (and videos) in a folder on this computer (for a job, look_at, use_image or use_motion_video). A name alone, or one close to it ("renderings" finds "renders"), is looked for in Prompt Maker\'s and ComfyUI\'s folders, then everywhere in the home folder and on other drives; others lists more folders that fit.', { folder: S('Full path, ~/…, or just the folder name') }, ['folder']),
  T('find', 'Find files or folders on this computer by name, anywhere in the home folder and on every drive (USB, second disk). Names close to it count too.', { name: S('The name or part of it'), kind: E(['folder', 'file', 'any'], 'default: any'), in: S('Optional: only inside this folder') }, ['name']),
  T('use_image', 'Put a picture from a folder into your inputs.', { folder: S('The folder, as list_folder took it'), file: S('The file name, from list_folder') }, ['folder', 'file']),
  T('start_job', `The job sheet: a task the user wrote out as steps (a message that starts with "job:", a numbered list, counts like "4 takes, 1 render each") or that takes many steps ("for each picture in folder X…", "skip problems and log them", "I'll be back later") is filled in here, start to finish, before anything runs; never done step by step in chat. A job is runs × pictures: with a folder, every run is done for every picture (the picture is put in your inputs first); without one, each run is done once. A run is a list of steps; a step is one of these tools with the same arguments: ${[...JOB_TOOLS].join(', ')}. Every number in the user's words goes on the sheet: generate {takes: N} is how many takes that step writes (1 for "one take" or "just 1"; a generate without takes is sent back), render {count: N} how many renders of each take. Steps work on the Create page as it is, and what a step doesn't set carries over (the theme too: set_theme with "" clears it; clear_chain if a chain is built). pick_best looks at what the job made so far and can put the winner in your inputs (then: animate, with the video model), so a job can go: stills, the best one animated. Rate only when the user asked. If a step fails, the rest of that run for that picture is skipped and logged, and the job goes on. Example, "the pictures in ABC, 2 takes each: low then high temperature": folder "ABC", runs [{label:"low temp", steps:[{tool:"set_dials",args:{temperature:0.3}},{tool:"generate",args:{takes:1}}]}, {label:"high temp", steps:[{tool:"set_dials",args:{temperature:1.4}},{tool:"generate",args:{takes:1}}]}]. Example, "job: 1. a voice, Jeff, a calm man in his forties 2. 4 stills of a man at a desk, 4 takes 1 render each 3. the best one as first frame in MiniMax, 1 take 1 render 4. Jeff says 'Welcome'": no folder, runs [{label:"Jeff's voice", steps:[{tool:"make_voice",args:{name:"Jeff",description:"a calm man in his forties, warm baritone, unhurried"}}]}, {label:"4 stills", steps:[{tool:"set_model",args:{model:"Z-Image Turbo"}},{tool:"set_theme",args:{text:"a man in his late 40s at a desk with a laptop"}},{tool:"generate",args:{takes:4}},{tool:"render",args:{count:1}}]}, {label:"the best, animated", steps:[{tool:"pick_best",args:{for:"a man in his late 40s at a desk, natural face and hands",then:"animate",model:"MiniMax H3 i2v"}},{tool:"set_line",args:{text:"Welcome",voice:"Jeff"}},{tool:"set_theme",args:{text:"he looks up from the laptop and speaks to the camera"}},{tool:"generate",args:{takes:1}},{tool:"render",args:{count:1}}]}].`, {
    title: S('A short name for the job'),
    folder: S('Optional: the folder of pictures to work through'),
    limit: I('Optional: only the first N pictures'),
    runs: { type: 'array', description: 'What to do (for each picture)', items: { type: 'object', properties: { label: S('e.g. "low temp"'), steps: { type: 'array', items: { type: 'object', properties: { tool: E([...JOB_TOOLS], 'The tool'), args: { type: 'object', description: 'Its arguments' } }, required: ['tool'] } } }, required: ['steps'] } },
  }, ['title', 'runs']),
  T('shot_list', `The shot list: a request about scenes, stills, videos, a voice or a spoken line ("job:" with scenes, "4 stills, pick the best, animate it", "Sarah says…", "join them into one video") is filled in here, scene by scene, and the app turns it into the job's steps itself (model, picture, takes, render, pick, first frame, line, length, join), so no step can be left out. Fill every slot from the user's words: the model they name, their counts (takes; renders of each, default 1), the seconds of each video judged from what happens (a look up and a nod: 5; a sip of coffee and back to typing: 8; the line stretches it when longer), and the voice. A still's "person" is an earlier scene whose picked still is the person to keep (a model that takes a person, like Krea 2 Character); a video with no still of its own starts "from" an earlier scene's still, or carries on from an earlier scene's video ("continues": that scene's number; its last frame is this one's first frame, the same shot going on, so no new still and no person to keep; keep the person instead when the place or the angle changes). Only models whose workflow takes a sound file (MiniMax H3 i2v) can say a line. The list is shown to the user in 🗂 Jobs to check and run (unless they switched that off: then it starts at once); tell them so. Example, "job: 1. a voice, Sarah, calm, late thirties 2. scene 1 on Krea 2 RAW t2i: a woman in a cabin typing, 4 takes 1 render each, the best one animated on LTX 2.3 i2v: she types 3. scene 2 on Krea 2 Character with scene 1's still as the person: she looks up, 4 takes; animate on MiniMax H3 i2v, Sarah says 'Hi' 4. join them": {title:"Cabin", voice:{name:"Sarah",description:"a woman in her late thirties, calm, warm alto"}, scenes:[{label:"Scene 1", still:{model:"Krea 2 RAW t2i", prompt:"a woman in a cozy cabin at a desk, typing on a laptop", takes:4, renders:1}, pick:"natural face and hands, the woman for every scene", video:{model:"LTX 2.3 i2v", action:"she types away on the laptop", seconds:6}}, {label:"Scene 2", still:{model:"Krea 2 Character", person:1, prompt:"the same woman at the desk, looking up from the laptop toward the camera", takes:4}, video:{model:"MiniMax H3 i2v", action:"she looks up and speaks to the camera", seconds:5, line:{text:"Hi", voice:"Sarah"}}}], join:true}.`, {
    title: S('A short name for the job'),
    voice: { type: 'object', description: 'A voice to make first, when the request asks for one', properties: { name: S('Its name, e.g. "Sarah"'), description: S('What it sounds like: age, warmth, accent, pace, mood'), text: S('A sentence it says as its sample; default a greeting') }, required: ['name', 'description'] },
    scenes: { type: 'array', description: 'The scenes, in order', items: { type: 'object', properties: {
      label: S('e.g. "Scene 1: at the desk"'),
      still: { type: 'object', description: 'The still(s) this scene makes; leave out when the video starts from an earlier scene\'s still', properties: { model: S('An image model, the one the user named'), prompt: S('What is in the picture'), takes: I('How many takes to write, 1–8: the user\'s number'), renders: I('Renders of each take, 1–4; default 1'), person: I('The number of an earlier scene whose picked still is the person to keep (models that take a person, like Krea 2 Character)'), reference: I('The number of an earlier scene whose picked still is a reference picture') }, required: ['model', 'prompt', 'takes'] },
      pick: S('What makes a still the best, when there is more than one take: e.g. "natural face and hands, late thirties"'),
      video: { type: 'object', description: 'The video this scene makes from its best still', properties: { model: S('A video model that starts from a picture, the one the user named'), action: S('What happens in the video'), seconds: I('How long, 1–20, judged from the action'), takes: I('Video takes, 1–4; default 1'), renders: I('Renders of each, 1–4; default 1'), from: I('With no still in this scene: the number of the earlier scene whose picked still is the first frame'), continues: I('With no still in this scene: the number of the earlier scene whose video this one carries on from; its last frame is the first frame here (the same shot going on: no new still, no person to keep)'), line: { type: 'object', description: 'A spoken line, on a model that takes one (MiniMax H3 i2v)', properties: { text: S('What they say, word for word'), voice: S('The voice, by name; default the voice this list makes') }, required: ['text'] } }, required: ['model', 'action', 'seconds'] },
    } } },
    join: B('Join the videos into one at the end, in order'),
  }, ['title', 'scenes']),
  T('job_status', 'How a job is going, or how it went: done, skipped (with why) and left. Default: the newest job.', { title: S('Words from its title') }),
  T('control_job', 'Pause, resume or stop a job, retry what it skipped, or show the user the Jobs window.', { action: E(['pause', 'resume', 'stop', 'retry_skipped', 'show'], 'pause = after the current item; stop = now'), title: S('Words from its title; default: the newest job') }, ['action']),
  T('see_screen', 'What the app shows right now, as numbered controls (buttons, boxes, menus, switches, folds) grouped by where they are, with their values. Use it for anything your other tools don\'t do: setting up or editing workflows, batches, models and playbooks, Brains (Quick check), Settings, Services, the lightbox, any dialog. Numbers hold until the screen changes: look again after pressing something. go_to opens another page first.', { find: S('Optional: words to show only matching controls, e.g. "steps" or "batch"') }),
  T('press', 'Press a control from see_screen: a button, link, tab, switch, checkbox, or a fold (opens or closes it). Anything that deletes or removes asks the user first.', { control: S('Its number from see_screen') }, ['control']),
  T('fill', 'Type into a box from see_screen, replacing what is in it.', { control: S('Its number from see_screen'), text: S('What to type') }, ['control', 'text']),
  T('choose', 'Pick an option in a menu from see_screen.', { control: S('Its number from see_screen'), option: S('The option, as see_screen shows it') }, ['control', 'option']),
  T('wait', 'Wait (up to 2 minutes) for something started on screen to finish, e.g. a download or a Quick check, then look again.', { seconds: I('How long, 1–120') }, ['seconds']),
  T('run_command', `Run a command or program on this computer, as the user, and get its output. ${navigator.platform.startsWith('Win') ? 'PowerShell' : 'bash'}; it starts in the home folder. A program that keeps running (an app with a window) goes in the background: \`gimp file.png &\`. Anything that deletes asks the user first.`, { command: S('The command'), folder: S('Optional: the folder to run it in'), seconds: I('How long it may take, 1–600; default 60') }, ['command']),
  T('read_file', 'Read a text file anywhere on this computer (or what is in a folder). Long files come in parts: give from to read on.', { path: S('Full path or ~/…'), from: I('Where to go on reading (more_from of the last part)') }, ['path']),
  T('write_file', 'Write a text file anywhere on this computer (makes its folder if needed). Replacing a file that is already there asks the user first.', { path: S('Full path or ~/…'), text: S('What to write'), append: B('Add to the end instead of replacing') }, ['path', 'text']),
  T('change_setting', 'Change a setting.', { setting: E(['thinking', 'top_p', 'max_tokens', 'comfy_cleanup', 'dod_wipe', 'dod_passes'], 'thinking: off/low/medium/high/default; top_p: 0–1; max_tokens: 256–32768; comfy_cleanup: delete ComfyUI\'s copy after copying a render; dod_wipe: on/off, overwrite and verify before deletion; dod_passes: 3 or 7, does not turn on the wipe'), value: S('The new value, e.g. "on", "off", "high", "0.9"') }, ['setting', 'value']),
];

// Tools for this computer beyond Prompt Maker: only sent, and only run, while Settings allows it.
const COMPUTER_TOOLS = new Set(['run_command', 'read_file', 'write_file']);
const mayUseComputer = () => Boolean(state.settings?.assistantComputer);
const assistantTools = () => TOOLS.filter(t => mayUseComputer() || !COMPUTER_TOOLS.has(t.function.name));
function needComputer() {
  if (!mayUseComputer()) throw new Error('I\'m not allowed to do that outside Prompt Maker. You can allow it in Settings → ✦ Assistant → 💻 Let the assistant use my computer.');
}
// Commands that may delete or replace something for good: the user says yes first. A command counts by its name
// wherever it stands: after a path (/bin/rm), inside quotes (bash -c "rm …"), after -exec or xargs.
const CMD_START = String.raw`(^|[\s;&|(\`$'"\\/])(sudo\s+)?`;
const CMD_END = String.raw`(?=$|[\s;&|)'"])`;
const CHANGES = [
  // deleting, and wiping disks
  'rm|rmdir|unlink|shred|srm|wipe|trash|trash-put|trash-rm|trash-empty|del|erase|rd|ri|rimraf|Remove-Item|Clear-RecycleBin|Clear-Content|Format-Volume|mkfs(\\.\\w+)?|wipefs|dd|truncate|fdisk|parted',
  // moving and copying replace what is already there; xargs runs what it is handed
  'mv|cp|install|rsync|scp|tee|xargs|move|copy|xcopy|robocopy|ren|Move-Item|Copy-Item|Rename-Item|Set-Content|Out-File|mi|cpi|rni',
].join('|');
const DELETES = new RegExp([
  `${CMD_START}(${CHANGES})${CMD_END}`,
  String.raw`\bgio\s+(trash|remove|move|copy)\b`,
  String.raw`\s--?delete\b|--remove-source-files\b`,
  String.raw`\bgit\s+(clean|reset|checkout|restore|switch|stash\s+(drop|clear)|branch\s+-D|push\s.*(-f|--force))\b`,
  String.raw`\b(sed|perl)\b[^|;&]*\s-\w*i`, // edits files in place
  String.raw`\b(ffmpeg|unzip)\b[^|;&]*\s-(y|o)\b`, // overwrites without asking
  String.raw`(^|[^0-9&>-])>(?!>|&|\s*(\/dev\/null|\$null)\b)`, // > file replaces it (>> adds to it)
  String.raw`\b(python[\d.]*|perl|ruby|node|php|lua|pwsh|powershell)(\.exe)?\b[^|;&]*\s-{1,2}(c|e|eval|command|encodedcommand)\b`, // code it can't be read from
  String.raw`\bdrop\s+(table|database)\b`,
].join('|'), 'i');
// Prompt Maker's own server: a command that talks to it could do what the app would ask you about first.
const callsThisApp = cmd => location.port && new RegExp(String.raw`(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):${location.port}\b`, 'i').test(cmd);

// What the assistant shows while a tool runs.
const TOOL_RUNNING = {
  generate: 'Writing the takes…', refine_take: 'Refining…', render: 'Rendering…', continue_chain: 'Continuing the chain…', read_guide: 'Reading the guide…',
  search_history: 'Looking through Saved prompts…', list_loras: 'Looking at the LoRAs…', animate_render: 'Setting up the video…',
  run_command: 'Running it…', read_file: 'Reading…', write_file: 'Writing…', look_at: 'Looking…', find: 'Searching this computer…', cancel_renders: 'Cancelling…', list_folder: 'Looking in the folder…', use_image: 'Opening the picture…', use_motion_video: 'Opening the video…', start_job: 'Starting the job…',
  pick_best: 'Choosing the best…', judge_renders: 'Rating the renders…', use_render_as_image: 'Putting it in your inputs…', set_sampler: 'Changing the sampler settings…', see_screen: 'Looking at the screen…', wait: 'Waiting…',
};

// ---- what the assistant can see ----

const THINKING = ['off', 'low', 'medium', 'high', 'default']; // as the server's THINKING_LEVELS
const lightboxItem = () => ($('#lightbox').hidden ? null : lb.items[lb.index] || null);
function describeItem(it) {
  const renders = (it.entry.variations?.[it.index]?.renders || []).slice().reverse();
  const n = renders.findIndex(r => r.id === it.render.id) + 1;
  return { take: it.index + 1, render: n || null, kind: it.file.kind, model: renderModelOf(it).name, theme: it.entry.theme, seed: it.render.seed ?? null, rating: RATINGS[ratingOf(it.render)] };
}
// A take's renders as lightbox items, newest first (render 1 = newest).
const takeItems = card => takeRenders(card).slice().reverse().flatMap(r => r.files.map(f => ({ entry: state.entry, index: card.index, render: r, file: f })));
function needRender({ take, render }) {
  if (take == null && lightboxItem()) return lightboxItem();
  const card = needCard(take || 1);
  const it = takeItems(card)[(render || 1) - 1];
  if (!it) throw new Error(`Take ${take || 1} has no render ${render || 1}.`);
  return it;
}

// A picture for the Brain: JPEG, at most 768 px. Videos give two frames (start and middle).
function loadInto(el, src) {
  return new Promise((resolve, reject) => {
    el.onerror = () => reject(new Error('Couldn\'t load it.'));
    if (el.tagName === 'IMG') { el.onload = () => resolve(el); el.src = src; return; }
    el.onloadeddata = () => resolve(el);
    el.muted = true;
    el.preload = 'auto';
    el.src = src;
  });
}
function snapshot(el, w, h) {
  const scale = Math.min(1, 768 / Math.max(w, h));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(w * scale) || 1, height: Math.round(h * scale) || 1 });
  c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}
async function picturesOf(src, kind) {
  if (kind !== 'video') {
    const img = await loadInto(new Image(), src);
    return [snapshot(img, img.naturalWidth, img.naturalHeight)];
  }
  const v = await loadInto(document.createElement('video'), src);
  const out = [];
  // Start, middle and end: a shot that drifts or breaks late shows in the last frame.
  for (const t of [Math.min(0.1, v.duration / 2), v.duration / 2, Math.max(v.duration / 2, v.duration - 0.3)]) {
    await new Promise(r => { v.onseeked = r; v.currentTime = t; });
    out.push(snapshot(v, v.videoWidth, v.videoHeight));
  }
  v.removeAttribute('src');
  v.load();
  return out;
}

// After a delete, pictures of it the assistant was shown are dropped from the conversation too.
function forgetSeenImages() {
  for (const m of as.messages) {
    if (Array.isArray(m.content)) m.content = m.content.map(p => (p.type === 'image_url' ? { type: 'text', text: '(an image shown earlier)' } : p));
  }
}

// Asks the user on screen, in the conversation (for what can't be undone).
function confirmInChat(question, yes, { no = 'Keep it', detail = '' } = {}) {
  return new Promise(resolve => {
    as.confirm = { question, yes, no, detail, resolve };
    renderAssistantLog();
  });
}

// The models a name fits: the one it names exactly, else those whose name holds every word of it ("krea t2i" is
// only Krea 2 RAW t2i), else those it is part of ("krea" is both Krea 2 RAW models).
function modelsLike(q) {
  const s = squash(q);
  const exact = state.models.filter(m => m.id === q || squash(m.name) === s);
  if (exact.length) return exact.slice(0, 1);
  const words = (String(q).toLowerCase().match(/[a-z0-9.]+/g) || []).map(squash).filter(Boolean);
  const byWords = words.length ? state.models.filter(m => words.every(w => squash(m.name).includes(w) || squash(m.id).includes(w))) : [];
  if (byWords.length) return byWords;
  return state.models.filter(m => squash(m.name).includes(s) || squash(m.id).includes(s) || s.includes(squash(m.id)));
}
// Video renders take minutes each. In a chat turn, a couple go ahead; more than that is asked on screen first
// (a job is the place for many). Jobs and stills aren't asked.
const VIDEOS_UNASKED = 2;
async function okToRenderVideos(n, what) {
  if (jobs.current || currentModel()?.kind !== 'video' || !n) return;
  if (as.turnVideos + n > VIDEOS_UNASKED) {
    const ok = await confirmInChat(`${what}: ${n} video${n > 1 ? 's' : ''}${as.turnVideos ? `, on top of the ${as.turnVideos} already started this turn` : ''}. Each can take many minutes. Go ahead?`, `▶ Go ahead`, { no: 'No' });
    if (!ok) throw new Error(`The user said no to ${n} more video render${n > 1 ? 's' : ''}. Ask what they'd like instead; many renders belong in a job (start_job).`);
  }
  as.turnVideos += n;
}

function findModel(q) {
  if (!q) return currentModel();
  const like = modelsLike(q);
  return like.find(m => m.id === state.modelId) || like[0] || null;
}
// A name that fits several models is an error (unless one of them is the model on Create), not a guess: "Krea 2"
// picked the i2i model over the t2i one once, and a video was made from the wrong picture.
function needModel(q) {
  const like = q ? modelsLike(q) : [currentModel()].filter(Boolean);
  if (!like.length) throw new Error(`There's no model called “${q}”. The models are: ${state.models.map(x => x.name).join(', ')}.`);
  if (like.length > 1) {
    const current = like.find(m => m.id === state.modelId);
    if (current) return current;
    throw new Error(`“${q}” could be ${like.map(m => m.name).join(' or ')}: say which.`);
  }
  return like[0];
}
function needCard(n) {
  const card = state.cards[Number(n) - 1];
  if (!card || card.interrupted) throw new Error(state.cards.length ? `There's no take ${n}. There ${state.cards.length === 1 ? 'is 1 take' : `are ${state.cards.length} takes`} on screen.` : 'There are no takes on screen. Generate first.');
  return card;
}
function notBusy() {
  if (lineBusy()) throw new Error(`Something is still running${line.orders.length ? `, with ${line.orders.length} more in line` : ''}. Wait for it, or press Stop.`);
}
const pick = (options, q) => {
  const s = squash(q);
  return options.find(o => o === q) || options.find(o => squash(o) === s) || options.find(o => ratioOf(o) && ratioOf(q) && Math.abs(ratioOf(o) - ratioOf(q)) < 0.01) || null;
};
const stageError = () => (!$('#stageError').hidden && $('#stageError p')?.textContent) || '';

function assistantState() {
  const m = currentModel();
  const flow = activeFlow();
  return {
    page: VIEWS.find(isView),
    brain: selectedLlm()?.name || null,
    model: m && { name: m.name, kind: m.kind, ...(m.motionVideo ? { characterAnimation: true } : {}) },
    theme: $('#theme').value,
    ...(state.manual ? {} : { look: state.look === 'none' ? 'none: no camera or light of the Brain\'s own' : state.look ? lookName(state.look) : 'brain picks', ...(state.looks.length ? { own_looks: state.looks.map(l => l.name) } : {}) }),
    ...(lineOn() ? { line: state.line.text && state.line.voice ? { voice: voiceById(state.line.voice)?.name || state.line.voice, text: state.line.text, ...(lineSeconds() ? { clip_seconds: lineSeconds(), video_at_least: `${leastSeconds(lineSeconds())}s: the render is made at least as long as the line, whatever the duration dial says` } : {}) } : voicesReady() ? 'none (set_line gives the person a line to say in a kept voice)' : 'voices not installed (🎙 Voices page)' } : {}),
    ...(m?.characterSheet && state.image && !state.manual ? { character_sheet: state.sheet.trim() || 'not written yet: Generate writes it from the image first (your inputs, the user can edit it)' } : {}),
    ...(state.manual ? { own_prompt: 'on: the user\'s ✍️ switch under Your idea. Generate sends the theme word for word as the prompt (no Brain) and renders it, and dials.takes is how many renders. Only the user switches it' } : {}),
    image: state.image ? { role: effectiveRole(), from: state.image.source ? takeLabel(state.image.source) : 'uploaded' } : null,
    ...(m?.motionVideo ? { motion_video: state.video ? { seconds: state.video.seconds, size: `${state.video.width}×${state.video.height}`, fps: state.video.fps || null, ready: Boolean(state.video.file), ...(state.video.bars ? { black_bars: `picture is ${state.video.bars.width}×${state.video.bars.height}` } : {}), ...(videoSkips(state.video) ? { skips: `${state.video.missing || 0} frames missing, ${(state.video.flashes || []).length} black flashes: edit_motion_video smooth fixes it` } : {}), ...(renderFps(state.video) !== state.video.fps ? { renders_at: `${renderFps(state.video)} fps (a steady copy)` } : {}), workflow_animates: activeFlow()?.motionFrames === 'all' ? 'the whole video' : typeof activeFlow()?.motionFrames === 'number' ? `${activeFlow().motionFrames} frames` : 'unknown' } : null } : {}),
    dials: m && {
      aspect: $('#aspect').value, aspects: m.aspectRatios,
      resolution: $('#resolution').value, resolutions: m.resolutions,
      ...(m.kind === 'video' ? { duration: durationValue(), durations: m.durations } : {}),
      ...(state.manual ? { takes: state.manualRenders } : { length: state.length, takes: state.variations, temperature: Number($('#temperature').value) }),
    },
    comfyui: state.comfy ? (state.comfy.ok ? 'ready' : 'offline') : 'unknown',
    workflow: flow && { name: flow.name, takesImage: flow.maps.image, ...(flow.maps.video ? { takesMotionVideo: true } : {}), ...(flowTrouble(flow.id) ? { needs_setup: `it can't render: ${flowSetupWords(flow.id)}. Say so and ask; don't try other workflows or models blindly` } : {}), others: workflowsFor(m.id).filter(f => f.id !== flow.id).map(f => (flowTrouble(f.id) ? `${f.name} (needs setup: ${flowSetupWords(f.id)})` : f.name)), autoRender: saved.get(autoRenderKey(m.id), false), rendersPerTake: state.chain.renders },
    loras: flow ? [...flowLoras(flow).own.map(l => ({ name: loraShort(l.name), strength: l.strength, on: l.on, inWorkflow: true })), ...flowLoras(flow).added.map(l => ({ name: loraShort(l.name), strength: l.strength, on: l.on }))] : [],
    batches: batches().map(b => ({ name: b.name, count: b.count, prompts: b.mode })),
    batch_runs: pickedBatches().map(b => b.name), // what Generate runs: none, one batch, or all in order
    chain: state.chain.steps.length ? state.chain.steps.map(s => ({ model: modelById(s.modelId)?.name, use: s.use, whatHappens: s.direction, gate: s.gate, takes: s.takes })) : null,
    chainRun: state.run ? { status: state.run.status, steps: state.run.entries.length } : null,
    takes: state.entry?.id ? state.cards.filter(c => !c.interrupted).map(c => ({ take: c.index + 1, words: countWords($('.prompt-text', c.el).value), renders: takeRenders(c).length, rated: takeRenders(c).filter(r => ratingOf(r)).map(r => RATINGS[ratingOf(r)]), text: $('.prompt-text', c.el).value.slice(0, 500), ...($('.prompt-text', c.el).value.length > 500 ? { more: 'read_take gives the whole text' } : {}) })) : [],
    lightbox: lightboxItem() ? describeItem(lightboxItem()) : null, // what the user is looking at, full screen
    this_session: reelGroups().map(g => ({ theme: g.entry?.theme ?? g.jobs[0]?.theme, model: g.entry?.modelName || g.jobs[0]?.modelName, on_screen: g.id === state.entry?.id, renders: g.items.length, rendering: g.jobs.length, rated: g.items.filter(it => ratingOf(it.render)).length })),
    rendering_now: rendersNow.map(j => ({ theme: j.theme, model: j.modelName, take: j.index + 1, left: j.count - j.finished, stage: j.stage, pct: j.pct })),
    settings: { thinking: state.settings?.thinking, use_this_computer: mayUseComputer() },
    busy: lineBusy(),
    in_line: line.orders.map(o => ({ theme: o.body.theme, model: o.model.name })), // queued Generates, waiting their turn
    line_on_hold: line.held,
    jobs: jobs.list.slice(0, 3).map(j => ({ title: j.title, status: j.status, ...jobCounts(j), ...(j.why ? { why: j.why } : {}), ...(j.status === 'draft' ? { waiting_for: 'the user to check it in 🗂 Jobs and press ▶ Run (it runs nothing until then)' } : {}) })),
  };
}

async function ensureLoraList() {
  if (!state.loraList || state.loraError) await loadLoraList();
  if (state.loraError) throw new Error(`Couldn't get the LoRA list from ComfyUI: ${state.loraError}`);
}
function findLora(flow, q) {
  const s = squash(q);
  const { own, added } = flowLoras(flow);
  const all = [...own.map(l => ({ l, key: l.key })), ...added.map((l, i) => ({ l, key: `+${i}` }))];
  return all.find(x => squash(loraShort(x.l.name)) === s) || all.find(x => squash(x.l.name).includes(s)) || null;
}

// Saves a playbook the way the Models editor does, and refreshes what's on screen.
async function savePlaybook(model) {
  const saved = await api(`/api/models/${model.id}`, { method: 'PUT', body: model });
  await loadModels();
  if (state.editId === saved.id && !state.dirty) fillModelForm(saved, false);
  return saved;
}

// ---- the screen: what the user sees, as numbered controls (for what the other tools don't do) ----

const CONTROLS = 'button, a[href], input:not([type="hidden"]):not([type="file"]), select, textarea, summary, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="menuitem"], [role="option"]';
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const shown = el => (el.checkVisibility ? el.checkVisibility({ checkVisibilityCSS: true }) : el.getClientRects().length > 0);
// What can be used: a dialog that's open (or the lightbox) covers the rest. Never the assistant's own panel.
const screenTop = () => document.activeElement?.closest('dialog:modal') || [...document.querySelectorAll('dialog:modal')].at(-1) || ($('#lightbox').hidden ? null : $('#lightbox'));
const screenControls = () => [...(screenTop() || document.body).querySelectorAll(CONTROLS)].filter(el => !el.closest('#assistant, [inert], [data-not-assistant]') && shown(el)); // never its own permission switch

// An element's own words, without the controls in it (a label's text, not its menu's options). drop: more to leave
// out, e.g. a label's buttons and hint.
function ownText(el, drop = '') {
  const copy = el.cloneNode(true);
  copy.querySelectorAll(`select, textarea, input, option${drop}`).forEach(x => x.remove());
  const words = [];
  const walk = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) words.push(walk.currentNode.nodeValue);
  return clean(words.join(' '));
}
const labelOf = el => (el.labels?.[0] ? ownText(el.labels[0], ', button, small, .hint') : '');
const hintOf = el => clean(el.labels?.[0]?.querySelector('small, .hint')?.textContent);
function controlName(el) {
  const aria = clean(el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => id && document.getElementById(id)?.textContent).filter(Boolean).join(' '));
  const text = ['BUTTON', 'A', 'SUMMARY'].includes(el.tagName) || el.getAttribute('role') ? ownText(el) : '';
  const label = labelOf(el);
  const words = /[\p{L}\p{N}]{2}/u.test(text) ? text : ''; // icon buttons (⚙, ✕, ↺) are named by their label or tooltip
  return (aria || words || label || clean(el.title) || text || el.placeholder || el.name || el.id || el.tagName.toLowerCase()).slice(0, 90);
}
// The heading of the part of the page a control is in ("5 Render it", "🔌 LM Studio", a fold's title).
function sectionName(el) {
  for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
    for (const c of a.children) {
      if (c === el || c.contains(el)) continue;
      if (/^H[1-4]$|^LEGEND$/.test(c.tagName)) return clean(`${a.querySelector(':scope > .num')?.textContent || ''} ${ownText(c)}`).slice(0, 60);
      const head = (c.tagName === 'HEADER' || c.matches('.panel-head, .take-head, .wf-head, .form-head')) && c.querySelector('h1, h2, h3, h4, b, strong, legend');
      if (head) return clean(`${c.querySelector('.num')?.textContent || ''} ${ownText(head)}`).slice(0, 60);
      if (c.tagName === 'SUMMARY' && a.tagName === 'DETAILS') return ownText(c).slice(0, 60);
    }
  }
  return '';
}
function describeControl(el) {
  const type = (el.getAttribute('type') || '').toLowerCase();
  const role = el.getAttribute('role');
  const kind = el.tagName === 'SELECT' ? 'menu' : el.tagName === 'TEXTAREA' ? 'text box' : el.tagName === 'SUMMARY' ? 'fold' : el.tagName === 'A' ? 'link'
    : el.tagName === 'INPUT' ? ({ checkbox: 'checkbox', radio: 'choice', range: 'slider', number: 'number box' }[type] || 'box')
      : role === 'switch' || role === 'checkbox' ? 'switch' : role === 'tab' ? 'tab' : 'button';
  let line = `${kind} “${controlName(el)}”`;
  if (el.tagName === 'SELECT') {
    const opts = [...el.options].map(o => clean(o.textContent));
    line += ` = “${clean(el.selectedOptions[0]?.textContent)}”${opts.length > 1 ? ` (options: ${opts.slice(0, 15).join(' | ')}${opts.length > 15 ? ` | …${opts.length - 15} more` : ''})` : ''}`;
  } else if (type === 'checkbox' || type === 'radio') line += el.checked ? ' = on' : ' = off';
  else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
    const max = el.tagName === 'TEXTAREA' ? 120 : 60;
    line += ` = “${clean(el.value).slice(0, max)}${clean(el.value).length > max ? '…' : ''}”`;
  } else if (el.tagName === 'SUMMARY') line += el.parentElement.open ? ' (open)' : ' (closed)';
  if ([el.getAttribute('aria-pressed'), el.getAttribute('aria-selected'), el.getAttribute('aria-checked')].includes('true')) line += ' (on)';
  if (el.getAttribute('aria-expanded') === 'true' && el.tagName !== 'SUMMARY') line += ' (open)';
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') line += ' (can\'t be used now)';
  const tip = clean(el.title) || hintOf(el);
  if (tip && tip.length <= 120 && !controlName(el).includes(tip.slice(0, 24))) line += ` — ${tip}`;
  return line;
}
const overlayName = top => (top ? clean(top.querySelector('h2')?.textContent) || (top.id === 'lightbox' ? 'the lightbox' : 'a dialog') : null);
// What changed after a press: the page, what's open on top, and a message that popped up.
const screenNow = () => ({ page: VIEWS.find(isView), open: overlayName(screenTop()), ...($('#toast').hidden ? {} : { message: clean($('#toast').textContent).slice(0, 200) }) });

// as.screen: the controls the Brain was shown, by number; as.seen: everything on screen then. as.screenGen goes up
// whenever the numbers change, so a call made with older numbers (in the same turn, after a press) isn't misread.
function readScreen(find) {
  const words = clean(find).toLowerCase().split(' ').filter(Boolean);
  const top = screenTop();
  const all = screenControls();
  const lines = [];
  as.screen = [];
  as.seen = new Set(all);
  as.screenGen = (as.screenGen || 0) + 1;
  let section = null;
  let inSection = 0;
  let left = 0;
  for (const el of all) {
    const sec = sectionName(el);
    const line = describeControl(el);
    if (words.length && !words.some(w => `${sec} ${line}`.toLowerCase().includes(w))) continue;
    if (sec !== section) { section = sec; inSection = 0; lines.push(`## ${sec || 'Top'}`); }
    if (++inSection > 30 || lines.join('\n').length > 4000) { left++; continue; }
    as.screen.push(el);
    lines.push(`[${as.screen.length}] ${line}`);
  }
  const msg = screenNow().message;
  return [
    `Page: ${VIEWS.find(isView)}${top ? `. Open on top: ${overlayName(top)} (${top.matches('[data-not-assistant]') ? 'a question only the user can answer: tell them it is waiting for their click, and do nothing else until it has closed' : 'only its controls work until it closes'})` : ''}${msg ? `. Message: “${msg}”` : ''}`,
    ...lines,
    ...(left ? [`(${left} more not shown: look with find to narrow it down)`] : []),
  ].join('\n');
}

function screenControl(control) {
  if (as.screenGen !== as.roundGen) throw new Error('Not done: the screen changed earlier in this turn, so this number may point at something else now. Use the numbers you were given after that change.');
  const el = as.screen?.[Number(control) - 1];
  if (!el) throw new Error(as.screen?.length ? `There's no control ${control} on the screen you looked at. Look again with see_screen.` : 'Look at the screen first (see_screen), then use its numbers.');
  if (!el.isConnected || !shown(el) || !screenControls().includes(el)) throw new Error('The screen changed since you looked, and that control isn\'t there now. Look again with see_screen.');
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') throw new Error(`“${controlName(el)}” can't be used right now${el.title ? ` (${clean(el.title)})` : ''}.`);
  if (jobs.current && el.closest('#view-create')) throw new Error(`The job “${jobs.current.title}” is using the Create page right now. Pause it (control_job) or wait for it.`);
  return el;
}
// Presses that may lose something for good: the user says yes first. A button that reads "Sure?" after a first
// press (confirmClick) is the app asking the user, so the second press is theirs to allow too.
const RISKY = /delete|remove|discard|erase|wipe|uninstall|overwrite|🗑/i;
const risky = el => el.classList.contains('danger') || Boolean(el.dataset.armed) || RISKY.test(`${controlName(el)} ${el.title}${el.dataset.armed ? ` ${el.dataset.armLabel}` : ''}`);
const settle = () => new Promise(r => setTimeout(r, 400));

// After a press (or typing): if the screen changed, number it again and say what's new, so the next step can use it.
function screenChange() {
  const fresh = screenControls();
  const now = new Set(fresh);
  const appeared = fresh.filter(el => !as.seen?.has(el));
  if (!appeared.length && [...(as.seen || [])].every(el => now.has(el))) return {};
  as.screen = fresh;
  as.seen = now;
  as.screenGen++;
  const lines = appeared.slice(0, 25).map(el => `[${fresh.indexOf(el) + 1}] ${describeControl(el)}${sectionName(el) ? ` (in ${sectionName(el)})` : ''}`);
  return { screen_changed: `${appeared.length ? `New on screen:\n${lines.join('\n')}${appeared.length > 25 ? `\n(${appeared.length - 25} more: see_screen)` : ''}` : 'Some controls went away.'}\nThe screen is numbered again: use these numbers from now on (see_screen shows everything).` };
}

// ---- renders the assistant can name: on screen (take, render), or anywhere by the id look_at showed ----

const renderRef = it => it.render.id.slice(0, 8);
async function findRender({ take, render, render_id: id }) {
  if (!id) return needRender({ take, render });
  const s = String(id).trim().toLowerCase();
  const match = it => it.render.id.toLowerCase().startsWith(s) && it.file.kind !== 'audio';
  let it = reelGroups().flatMap(g => g.items).find(match);
  if (!it) {
    state.history = await api('/api/history');
    it = galleryItems().find(match);
  }
  if (!it) throw new Error(`There's no render with the id ${id}. Look again (look_at) for its id.`);
  return it;
}

// Puts a still in your inputs the way the next step uses it, on the model it's for.
async function useRenderAs(it, use, model) {
  notBusy();
  if (it.file.kind !== 'image') throw new Error('Only a still can go in your inputs: that one is a video.');
  const m = model ? needModel(model) : null;
  if (use === 'animate') {
    if (m && (m.kind !== 'video' || m.motionVideo || m.noImage)) throw new Error(`${m.name} can't animate a still: pick a video model that starts from a picture.`);
    if (m) saved.set('animateModel', m.id);
    await continueFrom(it, { animate: true });
  } else if (use === 'character' && (m ? m.motionVideo : currentModel()?.motionVideo || !rolesFor(currentModel()).includes('character'))) {
    if (m && m.id !== state.modelId) selectModel(m.id);
    await continueFrom(it, { animate: false, character: true });
  } else { // the picture is the person to keep (Krea 2 Character, MiniMax H3 Reference), or a reference or recreate
    if (m && m.id !== state.modelId) selectModel(m.id);
    await continueFrom(it, { animate: false });
    TOOL_IMPL.set_image_role({ role: use });
  }
  if (state.image?.source?.renderId !== it.render.id) throw new Error(stageError() || 'Couldn\'t put it in your inputs.');
  return `${USE_LABEL[use] || use} on ${currentModel().name}`;
}

// The last frame of a video render as the first frame of the next clip (a scene that carries on from the one before),
// taken at full size and put in step 3 the way a still from Your renders is, linked to the clip it came from.
async function useFrameAs(it, model) {
  notBusy();
  if (it.file.kind !== 'video') throw new Error('Only a video has a last frame to carry on from: that one is a still.');
  const m = model ? needModel(model) : null;
  if (m && (m.kind !== 'video' || m.motionVideo || m.noImage)) throw new Error(`${m.name} can't animate a picture: pick a video model that starts from one.`);
  if (m) saved.set('animateModel', m.id);
  const target = animateTarget();
  if (!target) throw new Error('Add a video model first (Models tab).');
  const v = await loadInto(document.createElement('video'), `/renders/${encodeURIComponent(it.file.file)}`);
  await new Promise(r => { v.onseeked = r; v.currentTime = Math.max(0, (v.duration || 0) - 0.05); });
  const c = Object.assign(document.createElement('canvas'), { width: v.videoWidth || 1, height: v.videoHeight || 1 });
  c.getContext('2d').drawImage(v, 0, 0);
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  v.removeAttribute('src');
  v.load();
  if (!blob) throw new Error('Couldn\'t take the last frame of that video.');
  await flushEdits();
  showView('create');
  setCreateWorkspace('create');
  if (target.id !== state.modelId) selectModel(target.id);
  state.imageRole = 'animate';
  saved.set('imageRole', 'animate');
  const source = { entryId: it.entry.id, index: it.index, renderId: it.render.id, file: it.file.file, modelName: renderModelOf(it).name, seed: it.render.seed ?? null, frame: 'last' };
  await loadImageFile(new File([blob], `${(it.file.name || it.file.file).replace(/\.\w+$/, '')}-end.png`, { type: 'image/png' }), { source, quiet: true });
  if (state.image?.source?.renderId !== it.render.id) throw new Error(stageError() || 'Couldn\'t put the frame in your inputs.');
  return `first frame on ${currentModel().name}`;
}

// The Brain looks at up to 8 pictures at once and names the best for the purpose: { item, why }.
async function brainPicksOne(group, purpose) {
  const content = [{ type: 'text', text: `(Prompt Maker) Pick the best of these ${group.length} renders for: ${purpose}\nJudge them as an art director would (composition, light, mood, story, what the next step needs, technical flaws like extra fingers or warped faces). Reply with its number first, then one short sentence why, like “3: the light…”.` }];
  group.forEach((g, i) => content.push({ type: 'text', text: `${i + 1}:` }, ...g.pics.map(url => ({ type: 'image_url', image_url: { url } }))));
  let done = null;
  let failed = null;
  await streamApi('/api/assistant', { messages: [{ role: 'user', content }], state: {}, tools: [] }, ev => {
    if (ev.type === 'done') done = ev;
    else if (ev.type === 'error') failed = ev.message;
  });
  if (failed) throw new Error(failed);
  const said = done?.text || '';
  const n = Number((/^\W*(\d+)/.exec(said) || /(?:number|no\.|#|render|picture|image|option)\s*(\d+)/i.exec(said) || /(\d+)/.exec(said))?.[1]);
  if (!(n >= 1 && n <= group.length)) throw new Error(`The Brain didn't pick one of them (it said “${clean(done?.text).slice(0, 120)}”).`);
  const why = clean(said.replace(/^\D*\d+\s*[:.)-]?\s*/, '')).split(/(?<=[.!?])\s/)[0]; // the reason, not what it offers next
  return { item: group[n - 1], why: why.slice(0, 300) };
}

// Rounds of up to 8 pictures (a video shows 3), the winners meeting until one is left.
async function brainPicks(items, purpose) {
  let pool = [];
  for (const it of items) {
    const pics = await picturesOf(`/renders/${encodeURIComponent(it.file.file)}`, it.file.kind).catch(() => []);
    if (pics.length) pool.push({ it, pics });
  }
  if (!pool.length) throw new Error('Couldn\'t load any of those renders.');
  let why = 'the only one';
  while (pool.length > 1) {
    const next = [];
    let group = [];
    const flush = async () => {
      if (group.length === 1) next.push(group[0]);
      else if (group.length) { const r = await brainPicksOne(group, purpose); next.push(r.item); why = r.why; }
      group = [];
    };
    for (const p of pool) {
      if (group.reduce((n, g) => n + g.pics.length, 0) + p.pics.length > 8) await flush();
      group.push(p);
    }
    await flush();
    pool = next;
  }
  return { it: pool[0].it, why };
}

// The Brain scores up to 8 pictures at once: 3 excellent … 0 a failure, with a reason each. [{ item, score, why }]
async function brainJudgesOne(group, purpose) {
  const content = [{ type: 'text', text: `(Prompt Maker) Judge each of these ${group.length} renders for: ${purpose}\nScore every one as an art director would: 3 excellent, 2 very good, 1 pretty good, 0 a failure to throw away (warped face or hands, garbled text, broken motion, not what was asked). A video shows as a few frames. One line each, in order, the number, the score, then a few words why, like “1: 2 – right light, the sign is misspelled”.` }];
  group.forEach((g, i) => content.push({ type: 'text', text: `${i + 1}:` }, ...g.pics.map(url => ({ type: 'image_url', image_url: { url } }))));
  let done = null;
  let failed = null;
  await streamApi('/api/assistant', { messages: [{ role: 'user', content }], state: {}, tools: [] }, ev => {
    if (ev.type === 'done') done = ev;
    else if (ev.type === 'error') failed = ev.message;
  });
  if (failed) throw new Error(failed);
  const out = new Map();
  for (const line of String(done?.text || '').split('\n')) {
    const m = /^\W*(\d+)\s*[:.)\-–—]\s*\**\s*([0-3])(?:\s*\/\s*3)?\b\**\s*[-–—:,.)]?\s*(.*)$/.exec(line.trim());
    const n = Number(m?.[1]);
    if (m && n >= 1 && n <= group.length && !out.has(n)) out.set(n, { item: group[n - 1], score: Number(m[2]), why: clean(m[3]).slice(0, 200) });
  }
  return [...out.values()];
}

async function brainJudges(items, purpose) {
  const pool = [];
  for (const it of items) {
    const pics = await picturesOf(`/renders/${encodeURIComponent(it.file.file)}`, it.file.kind).catch(() => []);
    if (pics.length) pool.push({ it, pics });
  }
  if (!pool.length) throw new Error('Couldn\'t load any of those renders.');
  const out = [];
  let group = [];
  const flush = async () => {
    if (group.length) out.push(...(await brainJudgesOne(group, purpose)).map(v => ({ it: v.item.it, score: v.score, why: v.why })));
    group = [];
  };
  for (const p of pool) {
    if (group.reduce((n, g) => n + g.pics.length, 0) + p.pics.length > 8) await flush();
    group.push(p);
  }
  await flush();
  return out;
}

function needVision() {
  const llm = selectedLlm();
  if (llm && llm.vision === false) throw new Error(`${llm.name} can't see images. Switch the Brain (top bar) to a 👁 vision model.`);
}

const whereWords = (where, title) => ({ job: title ? `from the job “${title}”` : 'from this job', this_run: 'from this run', on_screen: 'on screen', gallery: 'in the Library' })[where] || 'this session';

// Renders to pick from or judge, newest first: a job's (or only what this run of it made), this session's, the takes
// on screen or the Library's.
// Waits for the renders of these takes (auto-render's, or ones started before) to finish; stops with the job or the turn.
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitForCards(cards, { maxMinutes = 60 } = {}) {
  const until = Date.now() + maxMinutes * 60e3;
  while (cards.some(c => c.running.size > 0)) {
    if (jobs.cancel || as.stopped) throw new Error('Stopped by the user while waiting for the renders.');
    if (Date.now() > until) throw new Error(`The renders are still running after ${maxMinutes} minutes: look_at shows them once they're done.`);
    await sleep(1000);
  }
}
// Waits for the renders in flight of these prompts (a job's), so a pick or a judgement sees them all.
async function waitForEntries(ids, { maxMinutes = 60 } = {}) {
  const until = Date.now() + maxMinutes * 60e3;
  for (;;) {
    const list = await api('/api/renders').catch(() => []);
    if (!list.some(j => ids.has(j.historyId)) && !state.cards.some(c => ids.has(state.entry?.id) && c.running.size > 0)) return;
    if (jobs.cancel || as.stopped) throw new Error('Stopped by the user while waiting for the renders.');
    if (Date.now() > until) throw new Error(`The renders are still running after ${maxMinutes} minutes: look_at shows them once they're done.`);
    await sleep(2000);
  }
}

async function rendersFrom(where, title) {
  if (where === 'job' || where === 'this_run') {
    const job = title ? needJob(title) : jobs.current;
    if (!job) throw new Error('There\'s no job running: say which job (its title), or use this_session, on_screen or gallery.');
    const unit = where === 'this_run' ? (job === jobs.current ? jobs.unit : null) : null;
    if (where === 'this_run' && !unit) throw new Error('this_run is for a step in a running job: use job (with its title) instead.');
    const ids = new Set(unit ? unit.entries : job.units.flatMap(u => u.entries));
    if (job === jobs.current) await waitForEntries(ids); // what the job set rendering (auto-render, say) counts: wait for it
    state.history = await api('/api/history');
    return galleryItems().filter(it => ids.has(it.entry.id) && (!unit || (it.render.createdAt || '') >= unit.startedAt));
  }
  if (where === 'on_screen') return state.cards.filter(c => !c.interrupted).flatMap(takeItems);
  if (where === 'gallery') {
    state.history = await api('/api/history');
    return galleryItems();
  }
  return reelGroups().flatMap(g => g.items);
}

// Renders whose prompt fits the words, best first (then newest): most of the words found in the theme or the take.
const FIND_STOP = new Set(['the', 'and', 'her', 'his', 'with', 'from', 'that', 'this', 'are', 'was', 'for', 'images', 'image', 'pictures', 'picture', 'renders', 'render', 'created', 'made', 'gallery', 'ones', 'seen']);
function rendersLike(items, find) {
  const words = [...new Set(String(find).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])].filter(w => !FIND_STOP.has(w)).map(w => w.replace(/(ing|s)$/, '').slice(0, 7));
  if (!words.length) return items;
  const need = Math.max(1, Math.ceil(words.length / 2));
  return items.map(x => {
    const v = x.it.entry.variations?.[x.it.index];
    const text = `${x.it.entry.theme || ''} ${v?.versions?.at(-1)?.text || ''} ${renderModelOf(x.it).name || ''}`.toLowerCase();
    return { x, score: words.filter(w => text.includes(w)).length };
  }).filter(m => m.score >= need).sort((a, b) => b.score - a.score).map(m => m.x);
}

// look_at for pictures and videos in a folder on this computer (read-only, the way list_folder and use_image are).
async function lookAtFiles({ folder, files, max }) {
  const f = folder ? await api(`/api/folder?path=${encodeURIComponent(folder)}`) : null;
  const names = Array.isArray(files) && files.length ? files.map(String) : f ? [...f.images.map(i => i.name), ...(f.videos || [])] : [];
  if (!names.length) throw new Error(folder ? `There are no pictures or videos in ${f.shown}.` : 'Say which folder (folder) or which files (full paths).');
  const images = [];
  const seen = [];
  for (const name of names) {
    if (images.length >= max) break;
    const video = /\.(mp4|m4v|webm|mov|mkv)$/i.test(name);
    if (!video && !/\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(name)) continue;
    const full = f && !/[/\\]/.test(name) ? `${f.folder}/${name}` : name;
    const pics = await picturesOf(`/api/folder/${video ? 'video' : 'image'}?path=${encodeURIComponent(full)}`, video ? 'video' : 'image').catch(() => []);
    const label = `${name.split(/[/\\]/).pop()}${video ? ' (video: its start and middle)' : ''}`;
    pics.slice(0, max - images.length).forEach(url => images.push({ label, url }));
    if (pics.length) seen.push(label);
  }
  if (!images.length) throw new Error('Couldn\'t open any of those as pictures or videos.');
  return { summary: `Looked at ${seen.length === 1 ? seen[0] : `${seen.length} files`}${f ? ` in ${f.shown}` : ''}`, pictures: seen, ...(names.length > seen.length ? { not_shown: names.length - seen.length } : {}), _images: images };
}

const TOOL_IMPL = {
  look_at: async ({ what = 'takes', take, renders, limit, find, folder, files }) => {
    const llm = selectedLlm();
    if (llm && llm.vision === false) throw new Error(`${llm.name} can't see images. Switch the Brain (top bar) to a 👁 vision model, then ask again.`);
    const max = clampInt(limit ?? 6, 1, 8);
    if (what === 'files') return lookAtFiles({ folder, files, max });
    let items = [];
    if (what === 'lightbox') {
      if (!lightboxItem()) throw new Error('Nothing is open in the lightbox.');
      items = [{ it: lightboxItem(), label: 'the render open in the lightbox' }];
    } else if (what === 'input_image') {
      if (!state.image) throw new Error('There\'s no image in your inputs.');
      const pics = await picturesOf(state.image.dataUrl || `/images/${encodeURIComponent(state.image.file)}`, 'image');
      return { summary: 'Looked at the input image', pictures: ['the input image (your inputs)'], _images: pics.map(url => ({ label: 'the input image', url })) };
    } else if (what === 'this_session' || what === 'earlier_runs') {
      items = reelGroups().flatMap((g, run) => g.items.map(it => ({ it, label: `${g.id === state.entry?.id ? 'the run on screen' : `session run ${run + 1}`} (“${(it.entry.theme || 'from an image').slice(0, 40)}”), take ${it.index + 1}` })));
    } else if (what === 'gallery') {
      state.history = await api('/api/history'); // renders made since Saved prompts was last opened count too
      items = galleryItems().map(it => ({ it, label: `“${(it.entry.theme || 'from an image').slice(0, 40)}” (${renderModelOf(it).name})` }));
    } else {
      const cards = take ? [needCard(take)] : state.cards.filter(c => !c.interrupted);
      for (const card of cards) {
        takeItems(card).forEach((it, i) => { if (!renders?.length || renders.includes(i + 1)) items.push({ it, label: `take ${card.index + 1}, render ${i + 1}` }); });
      }
      if (!items.length) throw new Error(take ? `Take ${take} has no renders yet.` : 'There are no renders on screen yet. Render first.');
    }
    if (find && (what === 'gallery' || what === 'this_session')) {
      items = rendersLike(items, find);
      if (!items.length) throw new Error(`No render's prompt has words like “${find}”. Look with fewer or other words, or without find for the newest.`);
    }
    const images = [];
    const seen = [];
    for (const { it, label } of items) {
      if (images.length >= max || it.file.kind === 'audio') continue;
      const pics = await picturesOf(`/renders/${encodeURIComponent(it.file.file)}`, it.file.kind).catch(() => []);
      const name = `${label}${it.render.seed != null ? `, seed ${it.render.seed}` : ''}${ratingOf(it.render) ? `, rated ${RATINGS[ratingOf(it.render)].toLowerCase()}` : ''}${it.file.kind === 'video' ? ' (video: its start and middle)' : ''}, render id ${renderRef(it)}`;
      pics.slice(0, max - images.length).forEach(url => images.push({ label: name, url }));
      seen.push(name);
    }
    if (!images.length) throw new Error('Couldn\'t load any of those.');
    return { summary: `Looked at ${seen.length === 1 ? seen[0] : `${seen.length} renders`}`, pictures: seen, ...(items.length > seen.length ? { not_shown: items.length - seen.length } : {}), _images: images };
  },
  show_render: ({ take, render }) => {
    const card = needCard(take || 1);
    const items = takeItems(card);
    const n = (render || 1) - 1;
    if (!items[n]) throw new Error(`Take ${take || 1} has no render ${render || 1}.`);
    showView('create');
    openLightbox(items, n);
    return { summary: `Showing take ${card.index + 1}, render ${n + 1}` };
  },
  close_lightbox: () => { if (!$('#lightbox').hidden) closeLightbox(); return { summary: 'Closed the lightbox' }; },
  rate_render: async ({ take, render, rating }) => {
    const it = needRender({ take, render });
    const want = clampInt(rating ?? 3, 0, 3);
    const rated = await rateRender(it.entry, it.render, want);
    if (lightboxItem()?.render.id === it.render.id) { lightboxItem().render = rated; lbRender(); }
    return { summary: want ? `${starsOf(want)} Rated ${RATINGS[want].toLowerCase()}` : 'Rating taken off' };
  },
  favorite_render: ({ take, render, on }) => TOOL_IMPL.rate_render({ take, render, rating: on === false ? 0 : 3 }), // jobs saved before ratings
  favorite_entry: async ({ on }) => {
    if (!state.entry?.id) throw new Error('There\'s no prompt on screen.');
    const want = on !== false;
    const updated = await api(`/api/history/${state.entry.id}`, { method: 'PATCH', body: { favorite: want } });
    state.entry.favorite = updated.favorite;
    const h = state.history.find(x => x.id === state.entry.id);
    if (h) h.favorite = updated.favorite;
    if (isView('history')) renderHistory();
    return { summary: want ? 'Bookmarked in Saved prompts' : 'Bookmark removed' };
  },
  delete_render: async ({ take, render }) => {
    const it = needRender({ take, render });
    const d = describeItem(it);
    if (!(await confirmInChat(`Delete take ${d.take}'s render ${d.render} for good? Its file goes, here and in ComfyUI.`, '🗑 Delete it'))) return { summary: 'Kept it: the user said no', declined: true };
    const left = await deleteRenderNow(it.entry, it.render);
    return { summary: `Deleted take ${d.take}'s render ${d.render}${left ? `. ${left}` : ''}` };
  },
  delete_entry: async ({ query }) => {
    let entry = state.entry?.id ? state.history.find(e => e.id === state.entry.id) || state.entry : null;
    if (query) {
      const all = await api('/api/history');
      const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
      entry = all.find(x => [x.theme, x.modelName, ...x.variations.map(v => v.versions.at(-1).text)].join(' ').toLowerCase().includes(words.join(' '))) || all.find(x => { const t = [x.theme, x.modelName, ...x.variations.map(v => v.versions.at(-1).text)].join(' ').toLowerCase(); return words.every(w => t.includes(w)); });
    }
    if (!entry) throw new Error(query ? `Nothing in Saved prompts matches “${query}”.` : 'There\'s no prompt on screen to delete.');
    notBusy();
    const renders = entry.variations.reduce((n, v) => n + (v.renders?.length || 0), 0);
    if (!(await confirmInChat(`Delete “${entry.theme || 'from an image'}” (${entry.modelName}) for good? Its prompts${renders ? ` and ${renders} render${renders > 1 ? 's' : ''}` : ''} go, here and in ComfyUI.`, '🗑 Delete for good'))) return { summary: 'Kept it: the user said no', declined: true };
    const left = await deleteEntryNow(entry);
    return { summary: `Deleted “${entry.theme || 'from an image'}”${left ? `. ${left}` : ''}` };
  },
  cancel_renders: async ({ take }) => {
    const jobs = (await api('/api/renders')).filter(j => take == null || (j.historyId === state.entry?.id && j.index === take - 1));
    if (!jobs.length) throw new Error(take ? `Take ${take} isn't rendering.` : 'Nothing is rendering.');
    await Promise.all(jobs.map(j => api(`/api/runs/${j.runId}/cancel`, { method: 'POST' })));
    pollRenders();
    const n = jobs.reduce((k, j) => k + j.count - j.finished, 0);
    return { summary: `Cancelled ${n} render${n === 1 ? '' : 's'}` };
  },
  set_brain: async ({ name }) => {
    const s = squash(name);
    const m = state.llms.find(x => squash(x.name) === s || x.id === name) || state.llms.find(x => squash(x.name).includes(s) || squash(x.id).includes(s));
    if (!m) throw new Error(`No Brain like “${name}”. The Brains are: ${state.llms.map(x => x.name).slice(0, 20).join(', ')}.`);
    await setBrain(m.id);
    if (state.settings?.llmModel !== m.id) throw new Error(m.cloud ? 'The user didn\'t allow that cloud Brain.' : `Couldn't switch to ${m.name}.`);
    return { summary: `Brain → ${m.cloud ? '☁️ ' : ''}${m.name}`, vision: m.vision !== false };
  },
  change_setting: async ({ setting, value }) => {
    const v = String(value ?? '').trim().toLowerCase();
    const onOff = () => { if (['on', 'true', 'yes', '1'].includes(v)) return true; if (['off', 'false', 'no', '0'].includes(v)) return false; throw new Error(`Say on or off for ${setting}.`); };
    const num = (lo, hi) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${setting} goes from ${lo} to ${hi}.`); return n; };
    const body = setting === 'comfy_cleanup' ? { comfyCleanup: onOff() }
      : setting === 'dod_wipe' ? { dodWipe: onOff() }
      : setting === 'dod_passes' ? { dodPasses: Number(v) }
      : setting === 'top_p' ? { topP: num(0, 1) }
      : setting === 'max_tokens' ? { maxTokens: Math.round(num(256, 32768)) }
      : setting === 'thinking' ? (THINKING.includes(v) ? { thinking: v } : (() => { throw new Error(`Thinking is one of: ${THINKING.join(', ')}.`); })())
      : null;
    if (!body) throw new Error(`I can't change “${setting}”.`);
    state.settings = await api('/api/settings', { method: 'PUT', body });
    showDodWipe(state.settings.dodWipe, state.settings.dodPasses);
    renderPromptSetChoices();
    if (isView('settings') && !state.settingsDirty) renderSettings();
    return { summary: `${setting.replace(/_/g, ' ')} → ${Object.values(body)[0] === true ? 'on' : Object.values(body)[0] === false ? 'off' : Object.values(body)[0]}` };
  },
  read_playbook: async ({ model }) => {
    const m = await api(`/api/models/${needModel(model).id}`);
    const long = (m.instructions || '').length > 4000; // (it stays in the chat for every turn after: the gist is enough)
    return { summary: `Read the ${m.name} playbook`, name: m.name, kind: m.kind, description: m.description, instructions: (m.instructions || '').slice(0, 4000), ...(long ? { instructions_more: 'cut here; edit_playbook replaces the whole text, so ask the user before rewriting it' } : {}), aspect_ratios: m.aspectRatios, resolutions: m.resolutions, durations: m.durations, length_guide: m.lengthGuide, examples: (m.examples || []).slice(0, 3).map(e => e.slice(0, 600)), examples_count: (m.examples || []).length };
  },
  edit_playbook: async ({ model, instructions, description, aspect_ratios: aspects, resolutions, durations, length_guide: lengths, add_examples: examples }) => {
    const before = await api(`/api/models/${needModel(model).id}`);
    const next = structuredClone(before);
    const changed = [];
    if (typeof instructions === 'string' && instructions.trim()) { next.instructions = instructions.trim(); changed.push('instructions'); }
    if (typeof description === 'string') { next.description = description.trim(); changed.push('description'); }
    if (Array.isArray(aspects)) { next.aspectRatios = aspects; changed.push('aspect ratios'); }
    if (Array.isArray(resolutions)) { next.resolutions = resolutions; changed.push('resolutions'); }
    if (Array.isArray(durations)) { next.durations = durations; changed.push('durations'); }
    if (lengths && typeof lengths === 'object') { next.lengthGuide = { ...next.lengthGuide, ...lengths }; changed.push('lengths'); }
    if (Array.isArray(examples) && examples.length) { next.examples = [...(next.examples || []), ...examples]; changed.push(`${examples.length} example${examples.length > 1 ? 's' : ''}`); }
    if (!changed.length) throw new Error('Nothing to change: give the new instructions, description, sizes or examples.');
    const saved = await savePlaybook(next);
    as.undoPlaybook = before;
    return { summary: `Saved the ${saved.name} playbook: ${changed.join(', ')}`, saved: changed };
  },
  undo_playbook_edit: async () => {
    if (!as.undoPlaybook) throw new Error('There is no playbook edit to undo.');
    const saved = await savePlaybook(as.undoPlaybook);
    as.undoPlaybook = null;
    return { summary: `Put the ${saved.name} playbook back as it was` };
  },
  list_folder: async ({ folder }) => {
    const f = await api(`/api/folder?path=${encodeURIComponent(folder || '')}`);
    return { summary: `${f.images.length}${f.more ? '+' : ''} picture${f.images.length === 1 ? '' : 's'}${f.videos?.length ? ` and ${f.videos.length} video${f.videos.length === 1 ? '' : 's'}` : ''} in ${f.shown}`, folder: f.shown, pictures: f.images.slice(0, 60).map(i => i.name), ...(f.images.length > 60 || f.more ? { more: f.images.length - 60 + (f.more || 0), more_note: 'Only the first 60 names are listed; a job (start_job) with this folder works through all of them.' } : {}), ...(f.videos?.length ? { videos: f.videos.slice(0, 30) } : {}), subfolders: (f.folders || []).slice(0, 40), ...(f.others ? { others: f.others } : {}), ...(f.note ? { note: f.note } : {}) };
  },
  run_command: async ({ command, folder, seconds }) => {
    needComputer();
    const cmd = String(command || '').trim();
    if ((DELETES.test(cmd) || callsThisApp(cmd)) && !(await confirmInChat(callsThisApp(cmd) ? 'Run this command? It talks to Prompt Maker itself, behind the screen.' : 'Run this command? It may delete or replace something for good.', '▶ Run it', { no: 'Don\'t run it', detail: cmd }))) return { summary: 'Didn\'t run it: the user said no', declined: true };
    const r = await api('/api/computer/run', { method: 'POST', body: { command: cmd, folder, seconds } });
    return { summary: `Ran ${cmd.length > 60 ? `${cmd.slice(0, 60)}…` : cmd}${r.stopped ? ' (stopped: it took too long)' : r.exit_code ? ` (it failed, code ${r.exit_code})` : ''}`, ...r };
  },
  read_file: async ({ path, from }) => {
    needComputer();
    const r = await api(`/api/computer/read?path=${encodeURIComponent(path || '')}${from ? `&from=${encodeURIComponent(from)}` : ''}`);
    return { summary: `Read ${r.path}`, ...r };
  },
  write_file: async ({ path, text, append }) => {
    needComputer();
    const send = overwrite => api('/api/computer/write', { method: 'POST', body: { path, text, append: append === true, overwrite } });
    let r;
    try {
      r = await send(false);
    } catch (err) {
      if (err.status !== 409) throw err;
      if (!(await confirmInChat(`Replace ${path}? What's in it now is lost.`, 'Replace it', { detail: String(text ?? '').slice(0, 600) }))) return { summary: 'Didn\'t replace it: the user said no', declined: true };
      r = await send(true);
    }
    return { summary: `${r.created ? 'Wrote' : r.appended ? 'Added to' : 'Replaced'} ${r.path}`, ...r };
  },
  find: async ({ name, kind = 'any', in: inside }) => {
    const r = await api(`/api/find?q=${encodeURIComponent(name || '')}&kind=${encodeURIComponent(kind)}${inside ? `&in=${encodeURIComponent(inside)}` : ''}`);
    const what = kind === 'folder' ? 'folder' : kind === 'file' ? 'file' : 'match';
    return {
      summary: r.found.length ? `Found ${r.found.length}${r.more ? '+' : ''} ${what}${r.found.length === 1 ? '' : what === 'match' ? 'es' : 's'} like “${name}”` : `Nothing called “${name}”`,
      found: r.found.map(x => `${x.shown}${x.folder ? '/' : ''}`), ...(r.more ? { more: r.more } : {}),
      looked_in: r.looked_in, ...(r.finished ? {} : { note: 'Stopped looking after a few seconds: give a folder to look in (in) to look deeper.' }),
    };
  },
  use_image: async ({ folder, file, path }) => {
    const q = path ? `path=${encodeURIComponent(path)}` : `folder=${encodeURIComponent(folder || '')}&name=${encodeURIComponent(file || '')}`;
    const res = await fetch(`/api/folder/image?${q}`).catch(err => { throw new Error(friendly(err)); });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Couldn't open ${file || path}.`);
    const name = file || String(path).split(/[/\\]/).pop();
    const blob = await res.blob();
    const before = state.image;
    await loadImageFile(new File([blob], name, { type: blob.type || 'image/png' }), { quiet: true });
    if (state.image === before || !state.image?.file) throw new Error(`Couldn't use ${name}: it didn't open as a picture.`);
    return { summary: `Image → ${name}` };
  },
  start_job: async ({ title, folder, limit, runs }) => {
    let kind = currentModel()?.kind || 'image'; // the model each step runs on, followed through the sheet
    const used = []; // the models the sheet sets (set_model, a pick's model)
    let pending = null; // a pick that put the winner in step 3 and hasn't been generated with yet: { label, model }
    let madeVoice = ''; // the voice the sheet makes: a line without a voice is said in it
    const asked = [...as.messages].reverse().find(m => m.role === 'user' && !m.auto && typeof m.content === 'string')?.content || '';
    const saysVoice = /\b([A-Z][\p{L}]+) says\b/u.exec(asked)?.[1] || ''; // "Sarah says …" in the request
    const list = (Array.isArray(runs) ? runs : []).slice(0, 40).map((r, i) => {
      const label = String(r?.label || `Run ${i + 1}`).slice(0, 80);
      let takesSet = false; // the sheet says how many takes each generate writes: the dial carries over otherwise
      let secondsSet = false; // and, on a video model, how long the clip is
      const steps = (Array.isArray(r?.steps) ? r.steps : []).slice(0, 40).map(st => {
        const tool = String(st?.tool || '');
        if (!JOB_TOOLS.has(tool)) throw new Error(`A job step can't use “${tool}”. Steps can use: ${[...JOB_TOOLS].join(', ')}.`);
        let args = st.args ?? {};
        if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
        if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
        // Scenes have their own sheet, with a slot for each thing a scene needs, so no step can be left out.
        if (tool === 'make_voice' || (tool === 'set_line' && clean(args.text)) || tool === 'animate_render' || tool === 'join_videos' || (tool === 'pick_best' && args.then && args.then !== 'nothing') || (tool === 'use_render_as_image' && args.use === 'animate')) throw new Error(`“${label}” uses ${tool}: scenes, a still to animate, a voice, a line and joined videos go on a shot list (shot_list), which has a slot for each (still model, prompt, takes, pick, video model, what happens, seconds, line, voice) and fills in the steps itself. start_job is for working through a folder of pictures or trying settings.`);
        // A pick that put a still in step 3 is for the next prompt: changing the model or picking again before any
        // take was written with it loses that step (a scene's video that never got made).
        if (pending && (tool === 'set_model' || tool === 'new_session' || (tool === 'pick_best' && args.then && args.then !== 'nothing'))) throw new Error(`In “${pending.label}”, the pick puts the winner in step 3${pending.model ? ` for ${pending.model}` : ''}, but no take is written with it before “${label}” ${tool === 'set_model' ? 'changes the model' : tool === 'new_session' ? 'starts fresh' : 'picks again'}. Right after the pick: set_theme (what happens), generate {takes, seconds} and render, in that run.`);
        if (tool === 'set_model') { const m = needModel(args.model); kind = m.kind; used.push(m.name); }
        else if (tool === 'animate_render' || tool === 'use_render_as_image' && args.use === 'animate') kind = 'video';
        else if (tool === 'pick_best' && args.then && args.then !== 'nothing') {
          if (args.model) { const m = needModel(args.model); kind = m.kind; used.push(m.name); } else if (args.then === 'animate') kind = 'video';
          pending = { label, model: args.model ? needModel(args.model).name : '' };
        }
        if (tool === 'set_dials') { if (args.takes != null) takesSet = true; if (args.duration != null && args.duration !== '') secondsSet = true; }
        if (tool === 'make_voice' && args.name) madeVoice = String(args.name);
        if (tool === 'set_line' && args.text && !args.voice) { // the line is said in the voice the sheet makes, never in whichever was picked last
          const v = madeVoice || (saysVoice && voices.list.some(x => x.name.toLowerCase() === saysVoice.toLowerCase()) ? saysVoice : '');
          if (v) args = { ...args, voice: v };
        }
        if (tool === 'generate') {
          if (args.takes == null && !takesSet) throw new Error(`In “${label}”, generate doesn't say how many takes to write. Give generate {takes: N}: the user's number for that step (1 for "one take" or "just 1").`);
          if (kind === 'video' && args.seconds == null && !secondsSet) throw new Error(`In “${label}”, generate doesn't say how long the video should be. Give generate {seconds: N} (1–20), judged from what happens in the scene; a spoken line adds its own length when it's longer.`);
          takesSet = true;
          if (args.seconds != null) secondsSet = true;
          pending = null;
        }
        return { tool, args };
      });
      if (!steps.length) throw new Error(`Run ${i + 1} has no steps.`);
      return { label, steps };
    });
    if (!list.length) throw new Error('A job needs at least one run with steps.');
    if (pending) throw new Error(`In “${pending.label}”, the pick puts the winner in step 3${pending.model ? ` for ${pending.model}` : ''}, but the sheet ends before any take is written with it. Right after the pick: set_theme (what happens), generate {takes, seconds} and render.`);
    // The models the user names are the models: each one named in the request has to be used by the sheet.
    const named = [];
    let rest = asked;
    for (const m of [...state.models].sort((a, b) => b.name.length - a.name.length)) {
      const at = rest.toLowerCase().indexOf(m.name.toLowerCase());
      if (at < 0) continue;
      named.push(m.name);
      rest = rest.slice(0, at) + rest.slice(at + m.name.length); // "Krea 2 RAW t2i" doesn't also count as "Krea 2 RAW"
    }
    const unused = named.filter(n => !used.some(u => u.toLowerCase().startsWith(n.toLowerCase())));
    if (unused.length) throw new Error(`The request names ${unused.map(n => `“${n}”`).join(' and ')}, but the sheet never uses ${unused.length === 1 ? 'it' : 'them'}. The models the user names are the models: set_model (or the pick's model) for each, where the request says.`);
    // A sheet that covers fewer steps than the user numbered went back before it ran (a Brain that stops after
    // the first run, then tries to add the rest to a job that's already running).
    const numbered =(asked.match(/^\s*\d+[.)]\s+\S/gm) || []).length;
    const stepCount = list.reduce((n, r) => n + r.steps.length, 0);
    if (numbered >= 2 && list.length < numbered && stepCount < numbered) throw new Error(`The request has ${numbered} numbered steps and this sheet covers only ${list.length === 1 ? 'one run' : `${list.length} runs`} (${stepCount} step${stepCount === 1 ? '' : 's'}). Put every step on the sheet in one start_job: a job can't be added to once it's started.`);
    // Takes have to be written before they can be rendered or refined: a plan that doesn't do that goes back now.
    let takes = state.cards.some(c => !c.interrupted);
    for (const r of list) {
      for (const st of r.steps) {
        if (['render', 'refine_take'].includes(st.tool) && !takes) throw new Error(`In “${r.label}”, ${st.tool} comes before any takes are written for it. Add a generate step first (after set_model, set_theme and any image).`);
        if (st.tool === 'generate') takes = true;
        else if (['set_model', 'new_session', 'animate_render', 'character_from_render', 'use_render_as_image'].includes(st.tool) || (st.tool === 'pick_best' && st.args.then && st.args.then !== 'nothing')) takes = false;
      }
    }
    let pics = [null];
    let where = null;
    if (folder) {
      const f = await api(`/api/folder?path=${encodeURIComponent(folder)}`);
      if (!f.images.length) throw new Error(`There are no pictures in ${f.shown}.`);
      pics = f.images.slice(0, limit ? clampInt(limit, 1, 500) : 500);
      where = { path: f.folder, shown: f.shown };
    }
    const units = pics.flatMap(img => list.map((r, run) => ({
      label: [img?.name, list.length > 1 || !img ? r.label : ''].filter(Boolean).join(' · '),
      image: img && { name: img.name, path: img.path }, run, status: 'pending', log: [], entries: [],
    })));
    if (units.length > 1000) throw new Error(`That's ${units.length} items: more than a job takes (1000). Use fewer pictures (limit) or runs.`);
    const job = { id: crypto.randomUUID(), title: String(title || 'Job').slice(0, 80), request: asked.slice(0, 600), createdAt: new Date().toISOString(), status: 'queued', folder: where, runs: list, units };
    jobs.list.unshift(job);
    await saveJob(job);
    const waiting = jobs.current && jobs.current !== job;
    runJobs();
    // The sheet in plain words, so the user sees the numbers before anything runs.
    const sheet = sheetWords(list);
    return { summary: `Started the job “${job.title}”: ${units.length} item${units.length === 1 ? '' : 's'}${waiting ? ' (after the one running now)' : ''}${where ? `, the pictures in ${where.shown}` : ''}. The sheet: ${sheet.join(' — ')}. Follow it in 🗂 Jobs`, items: units.length, sheet, steps_each: list.map(r => r.steps.length) };
  },
  // The shot list: the Brain fills in the slots, the app checks them against the request and writes the steps.
  shot_list: async args => {
    const asked = [...as.messages].reverse().find(m => m.role === 'user' && !m.auto && typeof m.content === 'string')?.content || '';
    const shot = await checkShots(args, asked);
    const ask = saved.get('jobsAsk', true);
    const job = { id: crypto.randomUUID(), title: shot.title, request: asked.slice(0, 600), createdAt: new Date().toISOString(), status: ask ? 'draft' : 'queued', shot, runs: [], units: [], picks: {} };
    shotIntoJob(job);
    jobs.list.unshift(job);
    await saveJob(job);
    const sheet = sheetWords(job.runs);
    const n = shot.scenes.length;
    const time = shotTimeText(shot);
    if (ask) {
      drawJobs();
      toast(`🎬 The shot list “${job.title}” is ready: check it, then press ▶ Run`, false, { label: 'Check it', run: () => openJobs(job.id) });
      return { summary: `The shot list “${job.title}” (${n} scene${n === 1 ? '' : 's'}) is in 🗂 Jobs, waiting for the user to check it and press ▶ Run; nothing runs until they do. The list: ${sheet.join(' — ')}. ${time}`, scenes: n, sheet, time, waiting_for: 'the user to press Run in 🗂 Jobs' };
    }
    const waiting = jobs.current && jobs.current !== job;
    runJobs();
    return { summary: `Started the shot list “${job.title}”: ${n} scene${n === 1 ? '' : 's'}${waiting ? ' (after the job running now)' : ''}. The list: ${sheet.join(' — ')}. ${time} Follow it in 🗂 Jobs`, scenes: n, sheet, time };
  },
  // Job-only steps the shot list compiles to (not offered to the Brain): the pick of a scene's still, remembered
  // under the scene's number so a later scene can start from it or keep the person.
  pick_still: async ({ scene, for: purpose, then = 'nothing', model }) => {
    const job = jobs.current;
    const items = (await rendersFrom('this_run')).filter(it => !it.render.hidden && it.file.kind === 'image').slice(0, 48);
    if (!items.length) throw new Error(`Scene ${scene} has no still renders to pick from.`);
    let it;
    let why = '';
    if (items.length === 1) it = items[0]; // the only still is the still: nothing to judge
    else { needVision(); ({ it, why } = await brainPicks(items, clean(purpose) || 'the best picture')); }
    if (job) { job.picks ||= {}; job.picks[scene] = it.render.id; }
    const name = `“${(it.entry.theme || 'from an image').slice(0, 60)}” (${renderModelOf(it).name}), take ${it.index + 1}${it.render.seed != null ? `, seed ${it.render.seed}` : ''}`;
    let summary = items.length === 1 ? `Scene ${scene}'s still: ${name}` : `Picked ${name} out of ${items.length} for scene ${scene}: ${why.replace(/[.!]+$/, '')}`;
    if (then !== 'nothing') summary += `. Step 3 → it as ${await useRenderAs(it, then, model)}`;
    return { summary, render_id: renderRef(it) };
  },
  use_scene_still: async ({ scene, use, model }) => {
    const id = jobs.current?.picks?.[scene];
    if (!id) throw new Error(`Scene ${scene} has no picked still (it was skipped, or made nothing), so there's nothing to start this one from.`);
    const it = await findRender({ render_id: id });
    return { summary: `Scene ${scene}'s still → step 3 as ${await useRenderAs(it, use, model)}` };
  },
  // A scene that carries on from an earlier scene's video: where that clip ends is this one's first frame.
  use_scene_video_end: async ({ scene, model }) => {
    const job = jobs.current;
    const k = job ? job.runs.findIndex(r => r.scene === scene) : -1;
    const unit = k >= 0 ? job.units[k] : null;
    if (!unit) throw new Error(`There's no scene ${scene} on this list.`);
    await waitForEntries(new Set(unit.entries)); // its clip may still be rendering (auto-render, say)
    state.history = await api('/api/history');
    const clips = galleryItems().filter(it => unit.entries.includes(it.entry.id) && it.file.kind === 'video' && !it.render.hidden && (it.render.createdAt || '') >= (unit.startedAt || ''));
    if (!clips.length) throw new Error(`Scene ${scene} made no video (it was skipped, or hasn't rendered), so there's nothing to carry on from.`);
    return { summary: `Where scene ${scene}'s video ends → step 3 as ${await useFrameAs(clips[0], model)}` };
  },
  job_status: ({ title }) => {
    const job = needJob(title);
    const c = jobCounts(job);
    const skipped = job.units.filter(u => u.status === 'skipped');
    return {
      summary: `Job “${job.title}”: ${JOB_STATUS[job.status]}, ${c.done} done, ${c.skipped} skipped, ${c.left} left`,
      status: job.status, ...c, ...(job.why ? { why: job.why } : {}),
      skipped_items: skipped.slice(0, 40).map(u => ({ item: u.label, why: u.error })),
    };
  },
  control_job: ({ action, title }) => {
    const job = needJob(title);
    if (action === 'show') { openJobs(job.id); return { summary: 'Opened 🗂 Jobs' }; }
    jobAction(job, action === 'retry_skipped' ? 'retry' : action);
    return { summary: `Job “${job.title}” → ${action.replace('_', ' ')}` };
  },
  get_state: () => { // (the whole state is in the instructions every turn: this one stays small, it's kept in the chat)
    const st = assistantState();
    return { summary: 'Looked at the Create page', page: st.page, model: st.model?.name || null, theme: String(st.theme || '').slice(0, 300), look: st.look, image: st.image, takes: st.takes?.length || 0, comfyui: st.comfyui, workflow: st.workflow?.name || null, note: 'The full state is under "The app right now" in your instructions every turn.' };
  },
  plan: ({ goal, steps, done, note, clear }) => {
    if (clear === true) {
      const had = as.plan;
      as.plan = null;
      renderPlan();
      return { summary: had ? `📋 Plan done: ${had.goal || `${had.steps.length} steps`}` : 'There was no plan' };
    }
    if (Array.isArray(steps) && steps.length) {
      const list = steps.slice(0, 20).map(x => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 140)).filter(Boolean);
      const same = as.plan && list.length === as.plan.steps.length && list.every((text, i) => text === as.plan.steps[i].text); // sent again with its ticks: keep them
      as.plan = { goal: String(goal ?? as.plan?.goal ?? '').trim().slice(0, 200), steps: list.map((text, i) => ({ text, done: same ? as.plan.steps[i].done : false })), note: same ? as.plan.note : '' };
    }
    if (!as.plan) throw new Error('There is no plan yet: give the goal and the steps first.');
    if (typeof goal === 'string' && goal.trim() && !steps) as.plan.goal = goal.trim().slice(0, 200);
    for (const n of Array.isArray(done) ? done : []) if (as.plan.steps[Number(n) - 1]) as.plan.steps[Number(n) - 1].done = true;
    if (typeof note === 'string') as.plan.note = note.replace(/\s+/g, ' ').trim().slice(0, 300);
    renderPlan();
    const next = as.plan.steps.findIndex(x => !x.done);
    const left = as.plan.steps.filter(x => !x.done).length;
    return {
      summary: done?.length ? `☑ Step ${done.join(', ')} done · ${left} left` : steps?.length ? `📋 Plan: ${as.plan.steps.length} steps` : '📋 Plan noted',
      next: next < 0 ? 'every step is ticked: say so in a line and call plan {"clear": true}' : `step ${next + 1}: ${as.plan.steps[next].text}`,
    };
  },
  list_models: () => ({ summary: `${state.models.length} models`, models: state.models.map(m => ({ name: m.name, kind: m.kind, description: m.description, aspects: m.aspectRatios, resolutions: m.resolutions, durations: m.durations, ...(modelSetupWords(m) ? { needs_setup: modelSetupWords(m) } : {}) })) }),
  list_workflows: ({ model }) => {
    const m = needModel(model);
    const flows = workflowsFor(m.id);
    return { summary: `${flows.length} workflow${flows.length === 1 ? '' : 's'} for ${m.name}`, workflows: flows.map(f => ({ name: f.name, picked: f.id === activeWorkflowId(m.id), takesImage: f.maps.image, loras: loraCount(f) })) };
  },
  list_loras: async ({ model, search }) => {
    const m = needModel(model);
    await ensureLoraList();
    const { folder } = loraFolderFor(m);
    const q = squash(search);
    const available = state.loraList.filter(n => (!folder || loraFolderOf(n) === folder) && (!q || squash(n).includes(q))).map(loraShort);
    const flow = m.id === state.modelId ? activeFlow() : null;
    return { summary: `${available.length} LoRAs for ${m.name}${folder ? ` (${folder}/)` : ''}`, folder, available: available.slice(0, 80), inUse: flow ? assistantState().loras : [] };
  },
  read_guide: async ({ topic }) => {
    const found = await api(`/api/assistant/guide?q=${encodeURIComponent(topic || '')}`);
    return { summary: `Read the guide: ${found.map(f => f.title).join(', ') || 'nothing found'}`, sections: found };
  },
  search_history: async ({ query, limit }) => {
    const all = await api('/api/history');
    state.history = all;
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    const hits = all.filter(e => { const t = [e.theme, e.modelName, ...e.variations.map(v => v.versions.at(-1).text)].join(' ').toLowerCase(); return words.every(w => t.includes(w)); });
    return { summary: `${hits.length} match${hits.length === 1 ? '' : 'es'} in Saved prompts`, results: hits.slice(0, Math.min(10, limit || 6)).map(e => ({ when: timeAgo(e.createdAt), model: e.modelName, theme: e.theme, takes: e.variations.length, renders: e.variations.reduce((n, v) => n + (v.renders?.length || 0), 0) })) };
  },
  read_take: ({ take }) => {
    const card = needCard(take);
    return { summary: `Read take ${take}`, text: $('.prompt-text', card.el).value, renders: takeRenders(card).length };
  },
  set_model: ({ model }) => {
    const m = needModel(model);
    showView('create');
    selectModel(m.id);
    const held = state.image ? `. Step 3 still holds the picture (${state.image.source ? takeLabel(state.image.source) : 'uploaded'}) as ${USE_LABEL[effectiveRole()] || effectiveRole()}: clear_image if the next prompt shouldn't use it` : '';
    const setup = modelSetupWords(m);
    return { summary: `Model → ${m.name}${held}${setup ? `. ⚠ Needs setup: ${setup}` : ''}` };
  },
  set_theme: ({ text }) => {
    showView('create');
    replaceTheme(String(text || ''), { focus: false });
    return { summary: `Theme → “${String(text).slice(0, 80)}${String(text).length > 80 ? '…' : ''}”` };
  },
  set_dials: args => {
    const m = currentModel();
    const done = [];
    const choose = (key, sel, options, label) => {
      if (args[key] == null || args[key] === '') return;
      const v = pick(options, String(args[key]));
      if (!v) throw new Error(`${m.name} has no ${label} “${args[key]}”. It has: ${options.join(', ')}.`);
      $(sel).value = v;
      done.push(`${label} ${v}`);
    };
    const options = sel => [...$(sel).options].map(o => o.value).filter(v => v !== CUSTOM_RES); // includes the image's own ratio, if any
    choose('aspect', '#aspect', options('#aspect'), 'aspect');
    if (args.aspect) { $('#aspectNote').hidden = true; syncResolution(); }
    if (isSize(args.resolution) && !options('#resolution').includes(String(args.resolution).replace(/\s*x\s*/, '×'))) {
      keepOwnSize(String(args.resolution).replace(/\s*[×x]\s*/, '×'));
      useSizeShape(String(args.resolution).replace(/\s*[×x]\s*/, '×'));
      done.push(`resolution ${$('#resolution').value}`);
    } else if (args.resolution) {
      choose('resolution', '#resolution', options('#resolution'), 'resolution');
      $('#resolution').dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (m.kind === 'video' && !$('#durationField').hidden && args.duration != null && args.duration !== '') {
      const n = clampInt(Number.parseFloat(args.duration) || 0, 1, 20);
      if (!n) throw new Error(`Duration is whole seconds from 1 to 20, not “${args.duration}”.`);
      $('#duration').value = n;
      done.push(`duration ${n}s`);
    }
    if (args.batch) {
      const want = String(args.batch).trim().toLowerCase();
      if (want === 'off' || want === 'none') setBatchPick('');
      else {
        if (!workflowsFor(m.id).length) throw new Error(`A batch renders everything it makes, and ${m.name} has no workflow yet.`);
        if (want === 'all' && batches().length > 1) setBatchPick('*');
        else {
          const b = batches().find(x => x.name.toLowerCase() === want) || batches().find(x => x.name.toLowerCase().includes(want));
          if (!b) throw new Error(`There's no batch “${args.batch}”. ${batches().length ? `The batches are: ${batches().map(x => x.name).join(', ')}.` : 'None are saved yet: make one in Batches.'}`);
          setBatchPick(b.id);
        }
      }
      const l = pickedBatches();
      done.push(!l.length ? 'no batch' : l.length > 1 ? `all ${l.length} batches` : `batch “${l[0].name}”`);
    }
    if (args.look != null) {
      const want = String(args.look).trim().toLowerCase().replace(/\s+look$/, '');
      const plain = v => lookName(v).replace(/^[^\p{L}\p{N}]+\s*/u, '').toLowerCase(); // "🕵️ Noir" → "noir"
      const ids = [...Object.keys(BUILTIN_LOOKS).filter(v => v && v !== 'none'), ...state.looks.map(l => l.id)];
      const look = ['', 'brain picks', 'automatic', 'auto'].includes(want) ? '' : ['none', 'no', 'no look'].includes(want) ? 'none' : ids.find(v => v === want || plain(v) === want);
      if (look === undefined) throw new Error(`There's no look “${args.look}”. The looks are: brain picks, no look, ${ids.map(plain).join(', ')}.`);
      setLook(look);
      done.push(look ? lookWord(look) : 'the Brain picks the look');
    }
    if (['short', 'medium', 'long'].includes(args.length)) { state.length = args.length; setActive($('#lengthSeg'), state.length); done.push(`${args.length} length`); }
    if (args.takes != null && state.manual) { // ✍️ own prompt: one prompt, this many renders
      state.manualRenders = clampInt(args.takes, 1, 4);
      saved.set('manualRenders', state.manualRenders);
      renderManualDials();
      done.push(`${state.manualRenders} render${state.manualRenders > 1 ? 's' : ''} of the prompt`);
    } else if (args.takes != null) { setVariations(clampInt(args.takes, 1, 4)); done.push(`${state.variations} take${state.variations > 1 ? 's' : ''}`); }
    if (args.temperature != null) { setTemperature(Math.min(2, Math.max(0, Number(args.temperature) || 0))); done.push(`temperature ${Number($('#temperature').value).toFixed(2)}`); }
    savePrefs();
    showView('create');
    return { summary: done.length ? done.join(', ') : 'Nothing to change' };
  },
  set_image_role: ({ role }) => {
    if (!state.image) throw new Error('There\'s no image in your inputs.');
    if (role === 'animate' && currentModel()?.kind !== 'video') throw new Error('Animate only works with a video model.');
    if (!rolesFor(currentModel()).includes(role)) throw new Error(`${currentModel()?.name} uses the image only as: ${rolesFor(currentModel()).join(', ')}.`);
    state.imageRole = role;
    saved.set('imageRole', role);
    renderRole();
    return { summary: `Image used as ${USE_LABEL[role] || role}` };
  },
  clear_image: () => { setImage(null); return { summary: 'Image removed' }; },
  use_motion_video: async ({ folder, file, take, render }) => {
    let blob;
    let name;
    if (folder || file) {
      const res = await fetch(`/api/folder/video?folder=${encodeURIComponent(folder || '')}&name=${encodeURIComponent(file || '')}`).catch(err => { throw new Error(friendly(err)); });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Couldn't open ${file}.`);
      blob = await res.blob();
      name = file;
    } else {
      const it = needRender({ take, render });
      if (it.file.kind !== 'video') throw new Error('That render is a still, not a video. Pick a video render, or a video from a folder.');
      blob = await (await fetch(`/renders/${encodeURIComponent(it.file.file)}`)).blob();
      name = it.file.name || it.file.file;
    }
    const before = state.video;
    await loadVideoFile(new File([blob], name, { type: blob.type || '' }), { quiet: true });
    if (state.video === before || !state.video?.file) throw new Error(`Couldn't use ${name}: it didn't open as a video.`);
    return { summary: `Motion video → ${name} (${secsLabel(state.video.seconds || 0)})` };
  },
  clear_motion_video: () => { setVideo(null); return { summary: 'Motion video removed' }; },
  edit_motion_video: async ({ start, seconds, crop_bars: crop, fps24, smooth }) => {
    if (!state.video?.file) throw new Error('There is no motion video in your inputs yet.');
    if (!state.video.ffmpeg) throw new Error('Changing the video needs ffmpeg, which isn\'t installed on this computer.');
    const done = [];
    if (crop) {
      if (!state.video.bars) throw new Error('This video has no black bars to crop.');
      await videoCopy(null, 'crop', null, { quiet: true });
      done.push(`black bars cropped (${state.video.width}×${state.video.height})`);
    }
    if (start != null || seconds != null) {
      const from = Math.max(0, Number(start) || 0);
      const length = Number(seconds) > 0 ? Number(seconds) : (state.video.seconds || 0) - from;
      await videoCopy(null, 'trim', { start: from, seconds: length }, { quiet: true });
      done.push(`${secsLabel(state.video.seconds || length)} from ${secsLabel(from)}`);
    }
    if (fps24) {
      await videoCopy(null, 'retime', null, { quiet: true });
      done.push('24 fps');
    }
    if (smooth) {
      await videoCopy(null, 'smooth', null, { quiet: true });
      done.push('smoothed');
    }
    if (!done.length) throw new Error('Say what to change: start and seconds, crop_bars, fps24 or smooth.');
    return { summary: `Motion video → ${done.join(', ')}` };
  },
  character_from_render: async ({ take, render }) => {
    notBusy();
    const card = needCard(take || 1);
    const items = takeRenders(card).slice().reverse().flatMap(r => r.files.filter(f => f.kind === 'image').map(f => ({ entry: state.entry, index: card.index, render: r, file: f })));
    const it = items[(render || 1) - 1];
    if (!it) throw new Error(`Take ${take || 1} has no still render${render > 1 ? ` number ${render}` : ''}. Render it first.`);
    await continueFrom(it, { animate: false, character: true });
    return { summary: `The still is now the character for ${currentModel()?.name}` };
  },
  pick_workflow: ({ name }) => {
    const m = currentModel();
    const flows = workflowsFor(m.id);
    const s = squash(name);
    const f = flows.find(x => squash(x.name) === s) || flows.find(x => squash(x.name).includes(s));
    if (!f) throw new Error(flows.length ? `${m.name} has no workflow like “${name}”. It has: ${flows.map(x => x.name).join(', ')}.` : `${m.name} has no workflows yet. Add one in Fine-tune → Rendering (＋).`);
    pickWorkflow(m.id, f.id);
    return { summary: `Workflow → ${f.name}` };
  },
  add_lora: async ({ name, strength }) => {
    const flow = activeFlow();
    if (!flow) throw new Error('Pick a workflow in Fine-tune → Rendering first: LoRAs belong to a workflow.');
    await ensureLoraList();
    const m = currentModel();
    const { folder } = loraFolderFor(m);
    const { own, added } = flowLoras(flow);
    const taken = new Set([...own, ...added].map(l => l.name));
    const pool = state.loraList.filter(n => (!folder || loraFolderOf(n) === folder) && !taken.has(n));
    const s = squash(name);
    const hit = pool.find(n => squash(loraShort(n)) === s) || pool.filter(n => squash(n).includes(s)).sort((a, b) => a.length - b.length)[0];
    if (!hit) {
      const close = pool.filter(n => s.split(/(?=[a-z]{3})/).some(part => squash(n).includes(part.slice(0, 4)))).slice(0, 8).map(loraShort);
      throw new Error(`No LoRA like “${name}” in ${folder ? `${folder}/` : 'ComfyUI'}${close.length ? `. Close ones: ${close.join(', ')}` : ''}.`);
    }
    const v = strengthOf(strength ?? 1);
    flow.loras.added.push({ name: hit, strength: v, on: true });
    saveLoras(flow, { now: true });
    renderLoraPanel();
    return { summary: `Added LoRA ${loraShort(hit)} at ${v.toFixed(2)}` };
  },
  set_lora: async ({ name, strength, on, version }) => {
    const flow = activeFlow();
    const found = flow && findLora(flow, name);
    if (!found) throw new Error(`No LoRA like “${name}” on the picked workflow.`);
    if (!state.loraList || state.loraError) await loadLoraList();
    let swapped = '';
    if (version) {
      const v = String(version);
      const pick = /^(newest|latest|new)$/i.test(v.trim())
        ? newestLora(found.l.name)?.name
        : (state.loraList || []).filter(n => loraFolderOf(n) === loraFolderOf(found.l.name) && n !== found.l.name && squash(n).includes(squash(v))).sort((a, b) => a.length - b.length)[0];
      if (!pick) throw new Error(/^(newest|latest|new)$/i.test(v.trim()) ? `${loraShort(found.l.name)} is the newest version in its folder.` : `No other LoRA like “${v}” next to ${loraShort(found.l.name)}.`);
      swapLora(flow, found.key, pick);
      swapped = `${loraShort(pick)} in place of ${loraShort(found.l.name)}`;
    }
    const change = {};
    if (strength != null) change.strength = strengthOf(strength);
    if (on != null) change.on = Boolean(on);
    if (Object.keys(change).length || !swapped) saveLoras(setLora(found.key, change), { now: true });
    renderLoraPanel();
    const l = found.key.startsWith('+') ? flow.loras.added[Number(found.key.slice(1))] : { ...found.l, ...flow.loras.tweaks[found.key] };
    const newer = newestLora(l.name);
    return { summary: `${swapped || loraShort(found.l.name)} → ${l.on === false ? 'off' : Number(l.strength).toFixed(2)}${newer ? ` (a newer version is in the folder: ${loraShort(newer.name)})` : ''}` };
  },
  remove_lora: ({ name }) => {
    const flow = activeFlow();
    const found = flow && findLora(flow, name);
    if (!found) throw new Error(`No LoRA like “${name}” on the picked workflow.`);
    if (!found.key.startsWith('+')) throw new Error(`${loraShort(found.l.name)} is part of the workflow. It can be switched off (set_lora on=false), not removed.`);
    flow.loras.added.splice(Number(found.key.slice(1)), 1);
    saveLoras(flow, { now: true });
    renderLoraPanel();
    return { summary: `Removed LoRA ${loraShort(found.l.name)}` };
  },
  set_seed: async ({ mode, value }) => {
    const flow = activeFlow();
    if (!flow?.seed?.inputs) throw new Error('The picked workflow has no seed to set.');
    const change = {};
    if (['random', 'fixed', 'increment', 'decrement'].includes(mode)) change.mode = mode;
    if (value != null && Number.isSafeInteger(Number(value)) && Number(value) >= 0) change.value = Number(value);
    if (!Object.keys(change).length) throw new Error('Give a seed mode or a seed number.');
    await setSeed(flow, change);
    const s = flow.seed;
    return { summary: s.mode === 'random' ? 'Seed → random each render' : `Seed → ${SEED_ICON[s.mode]} ${s.value}` };
  },
  set_sampler: async ({ reset, unlock_cfg: unlock, ...args }) => {
    const flow = activeFlow();
    if (!flow) throw new Error('Pick a workflow in Fine-tune → Rendering first: sampler settings belong to a workflow.');
    const data = await api(`/api/workflows/${flow.id}`);
    const params = (data.candidates?.params || []).filter(p => p.kind !== 'seed');
    const overrides = reset ? {} : { ...(data.overrides || {}) };
    const patch = reset ? Object.fromEntries(Object.keys(data.overrides || {}).map(k => [k, null])) : {};
    const done = reset ? ['back to the workflow\'s own'] : [];
    const kinds = { steps: 'steps', cfg: 'cfg', sampler: 'sampler', scheduler: 'scheduler', denoise: 'denoise', pose_strength: 'pose', character_strength: 'identity' };
    for (const [arg, kind] of Object.entries(kinds)) {
      const v = args[arg];
      if (v == null || v === '') continue;
      const list = params.filter(p => p.kind === kind);
      if (!list.length) throw new Error(`${flow.name} has no ${arg.replace('_', ' ')} setting.`);
      let value;
      for (const p of list) {
        const key = `${p.node}|${p.input}`;
        if (kind === 'sampler' || kind === 'scheduler') {
          value = p.options ? p.options.find(o => o === v) || p.options.find(o => squash(o) === squash(v)) : String(v).trim();
          if (!value) throw new Error(`There's no ${kind} “${v}”. ${flow.name} takes: ${p.options.slice(0, 40).join(', ')}.`);
        } else {
          value = Number(v);
          if (!Number.isFinite(value) || value < 0) throw new Error(`${arg.replace('_', ' ')} must be a number.`);
          if (kind === 'steps') value = clampInt(value, 1, 300);
          if (kind === 'denoise') value = Math.min(1, value);
          if (kind === 'cfg' && Number(p.value) === 1 && overrides[key] === undefined && value !== 1 && !unlock) {
            throw new Error(`${flow.name} runs at CFG 1, which distilled, turbo and lightning models need: more usually ruins the render. Only if the user asks for it, call again with unlock_cfg.`);
          }
        }
        patch[key] = String(value) === String(p.value) ? null : value;
      }
      done.push(`${arg.replace('_', ' ')} ${value}${list.length > 1 ? ` (all ${list.length} samplers)` : ''}`);
    }
    if (!done.length) throw new Error('Say what to change: steps, cfg, sampler, scheduler, denoise, pose_strength or character_strength.');
    const updated = await api(`/api/workflows/${flow.id}`, { method: 'PUT', body: { overridePatch: patch } });
    const i = state.workflows.findIndex(f => f.id === flow.id);
    if (i >= 0) state.workflows[i] = { ...state.workflows[i], ...updated };
    $('#wfpSettings').innerHTML = settingsHtml(activeFlow());
    renderDenoise();
    state.cards.forEach(updateSettingsLine);
    return { summary: `${flow.name}: ${done.join(', ')}`, now: updated.settings };
  },
  use_render_as_image: async ({ use, model, ...which }) => {
    if (!['animate', 'character', 'reference', 'recreate'].includes(use)) throw new Error('Say how to use it: animate, character, reference or recreate.');
    const it = await findRender(which);
    return { summary: `Step 3 → the render as ${await useRenderAs(it, use, model)}` };
  },
  pick_best: async ({ for: purpose, from, kind, then = 'nothing', rate, model }) => {
    needVision();
    // In a job: this run's renders when it made some (scene 3's pick must not choose scene 2's still), else the job's.
    const where = from || (jobs.current ? (jobs.unit?.entries?.length ? 'this_run' : 'job') : 'this_session');
    const stills = then !== 'nothing';
    const fits = it => !it.render.hidden && (stills || kind === 'image' ? it.file.kind === 'image' : kind === 'video' ? it.file.kind === 'video' : it.file.kind !== 'audio');
    let items = await rendersFrom(where);
    if (!from && where === 'job' && !items.some(fits)) items = reelGroups().flatMap(g => g.items); // e.g. an earlier job made them
    items = items.filter(fits).slice(0, 48);
    if (!items.length) throw new Error(`There are no ${stills || kind === 'image' ? 'still ' : kind === 'video' ? 'video ' : ''}renders ${whereWords(where)} to pick from yet.`);
    const { it, why } = await brainPicks(items, clean(purpose) || 'the best picture');
    const name = `“${(it.entry.theme || 'from an image').slice(0, 60)}” (${renderModelOf(it).name}), take ${it.index + 1}${it.render.seed != null ? `, seed ${it.render.seed}` : ''}`;
    const out = { summary: `Picked ${name} out of ${items.length}: ${why.replace(/[.!]+$/, '')}`, render_id: renderRef(it), why };
    if (rate) {
      const want = Math.max(clampInt(rate, 1, 3), ratingOf(it.render));
      it.render = await rateRender(it.entry, it.render, want);
      out.summary += `. Rated ${starsOf(want)}`;
    }
    if (then !== 'nothing') out.summary += `. Step 3 → it as ${await useRenderAs(it, then, model)}`;
    return out;
  },
  judge_renders: async ({ for: purpose, from, kind, job: title }) => {
    needVision();
    const where = from || (jobs.current ? 'this_run' : 'this_session');
    const seen = new Set();
    const items = (await rendersFrom(where, title)).filter(it => {
      if (it.render.hidden || ratingOf(it.render) || seen.has(it.render.id)) return false;
      if (kind === 'image' ? it.file.kind !== 'image' : kind === 'video' ? it.file.kind !== 'video' : it.file.kind === 'audio') return false;
      seen.add(it.render.id); // one look per render, not per file
      return true;
    }).slice(0, 48);
    if (!items.length) return { summary: `Nothing to rate ${whereWords(where, title)}: no renders that aren't rated or hidden yet` };
    const verdicts = await brainJudges(items, clean(purpose) || 'a good render');
    const count = [0, 0, 0, 0];
    const failed = [];
    for (const { it, score, why } of verdicts) {
      const label = `take ${it.index + 1}${it.render.seed != null ? ` (seed ${it.render.seed})` : ''}`;
      if (score > 0) await rateRender(it.entry, it.render, score);
      else { await hideRender(it.entry, it.render, true); failed.push(`${label}: ${why || 'a failure'}`); }
      count[score]++;
    }
    const left = items.length - verdicts.length;
    const parts = [3, 2, 1].filter(n => count[n]).map(n => `${count[n]} ${starsOf(n)}`);
    const summary = `Rated ${verdicts.length - count[0]} of ${items.length}${parts.length ? ` (${parts.join(', ')})` : ''}`
      + (count[0] ? `; hid ${count[0]} that failed (🎞 Your renders' hidden filter shows them): ${failed.join('; ')}` : '')
      + (left ? `; ${left} the Brain didn't score, left as they were` : '');
    return { summary, ratings: verdicts.map(v => ({ render_id: renderRef(v.it), take: v.it.index + 1, rating: v.score, why: v.why })) };
  },
  join_videos: async ({ from, render_ids, title }) => {
    const where = from || (jobs.current ? 'job' : render_ids?.length ? 'ids' : 'shown');
    let items;
    if (where === 'job') {
      if (!jobs.current) throw new Error('There\'s no job running: join the videos shown (from shown) or by their ids.');
      state.history = await api('/api/history');
      const all = galleryItems().filter(it => it.file.kind === 'video' && !it.render.hidden);
      items = [];
      for (const u of jobs.current.units) {
        if (!u.entries.length) continue;
        const mine = all.filter(it => u.entries.includes(it.entry.id) && (it.render.createdAt || '') >= (u.startedAt || ''));
        const best = mine.sort((a, b) => ratingOf(b.render) - ratingOf(a.render) || (a.render.createdAt < b.render.createdAt ? 1 : -1))[0];
        if (best) items.push(best);
      }
    } else if (where === 'ids') {
      items = [];
      for (const id of render_ids || []) items.push(await findRender({ render_id: id }));
    } else items = reelItems.filter(it => it.file.kind === 'video');
    if (items.length < 2) {
      let seen = '';
      if (where === 'job') { // what the job did make, so a missing video is explained
        const ids = new Set(jobs.current.units.flatMap(u => u.entries));
        const made = galleryItems().filter(it => ids.has(it.entry.id) && !it.render.hidden);
        const videos = made.filter(it => it.file.kind === 'video').length;
        seen = made.length ? `: its runs made ${made.length} render${made.length === 1 ? '' : 's'}, ${videos} of them video${videos === 1 ? '' : 's'}${videos > items.length ? ` (${videos - items.length} from before the run started)` : ''}` : ': its runs made no renders';
      }
      throw new Error(`Joining needs at least two videos; there ${items.length === 1 ? 'is one' : 'are none'} ${where === 'job' ? `from this job (one per run)${seen}` : where === 'shown' ? 'shown in Your renders' : 'with those ids'}.`);
    }
    const r = await joinVideos(items, title);
    return { summary: `🎬 Joined ${items.length} videos into “${r.entry.theme}”${r.seconds ? ` (${Math.round(r.seconds)}s)` : ''}`, render_id: r.render.id.slice(0, 8) };
  },
  set_line: async ({ text, voice: which }) => {
    const line = clean(text);
    if (!line) { setLine({ voice: '', text: '' }); return { summary: 'No line: the video has no spoken line' }; } // taking a line off needs no voices and no model
    const m = currentModel();
    if (m?.kind !== 'video') throw new Error(`${m?.name || 'This model'} makes images: a spoken line needs a video model like MiniMax H3.`);
    if (!activeFlow()?.maps?.audio && !(await ensureLineWorkflow(m))) throw new Error(`No workflow of ${m.name} takes a spoken line (a Load Audio node). MiniMax H3's own one does: pick that model.`);
    if (!voices.status) await loadVoices();
    if (!voicesReady()) throw new Error('Voices aren\'t installed: the user installs them with one click on the 🎙 Voices page.');
    const s = squash(which);
    const v = s ? voices.list.find(x => squash(x.name) === s) || voices.list.find(x => squash(x.name).includes(s)) : voices.list.find(x => x.id === state.line.voice) || voices.list[0];
    if (!v) throw new Error(which ? `No voice like “${which}”. The voices are: ${voices.list.map(x => x.name).join(', ') || 'none yet (make_voice)'}.` : 'There are no voices yet: make one with make_voice, or on the 🎙 Voices page.');
    setLine({ voice: v.id, text: line });
    return { summary: `🎙 ${v.name} says “${line}” (said at Generate; the video follows it)` };
  },
  make_voice: async ({ name, description, text, language }) => {
    if (!voices.status) await loadVoices();
    if (!voicesReady()) throw new Error('Voices aren\'t installed: the user installs them with one click on the 🎙 Voices page.');
    const had = voices.list.find(v => v.name.toLowerCase() === clean(name).toLowerCase()); // a job run twice keeps its voice
    // The same name with the same description is the same voice; a new description is a new voice under that name
    // (the old one is let go), so "make Sarah: late thirties, calming" isn't answered with an earlier, different Sarah.
    if (had && squash(had.description) === squash(description)) return { summary: `🎙 The voice “${had.name}” is already there (${had.description.slice(0, 80)}); using it`, voice: had.name };
    const sample = clean(text) || 'Hi there. Glad you could make it; let me show you around.';
    const d = await api('/api/voice/design', { method: 'POST', body: { description: clean(description), text: sample, language: language || 'Auto' } });
    const v = await api('/api/voice/voices', { method: 'POST', body: { name: clean(name), description: clean(description), text: sample, file: d.file, language: language || 'Auto', ...(had ? { replace: had.id } : {}) } }); // the remade voice takes the old one's place (keeping first and deleting after clashed on the name)
    if (had) {
      voices.list = voices.list.filter(x => x.id !== had.id);
      if (state.line?.voice === had.id) setLine({ ...state.line, voice: v.id });
    }
    voices.list.push(v);
    if (isView('voices')) renderVoices();
    renderLine();
    return { summary: had ? `🎙 Remade the voice “${v.name}” for its new description (${clean(description).slice(0, 80)}); the earlier “${had.name}” (${had.description.slice(0, 60)}) is gone` : `🎙 Made and kept the voice “${v.name}” (${d.seconds}s sample; the user can hear it on the Voices page)`, voice: v.name };
  },
  set_auto_render: ({ on, renders_per_take }) => {
    const m = currentModel();
    if (!workflowsFor(m.id).length) throw new Error(`${m.name} has no workflow to render with yet.`);
    saved.set(autoRenderKey(m.id), Boolean(on));
    if (renders_per_take != null) { state.chain.renders = clampInt(renders_per_take, 1, 4); saveChainState(); renderChainEditor(); }
    renderWorkflowPicker();
    return { summary: `Auto-render ${on ? 'on' : 'off'} for ${m.name}${on ? `, ×${state.chain.renders} per take` : ''}` };
  },
  new_session: async () => {
    notBusy();
    await newSession();
    return { summary: 'Started a new session' };
  },
  generate: async ({ takes: want, seconds } = {}) => {
    notBusy();
    showView('create');
    if (want != null && want !== '') TOOL_IMPL.set_dials({ takes: want }); // this step's own number: the dial carries over otherwise
    if (seconds != null && seconds !== '' && currentModel()?.kind === 'video') TOOL_IMPL.set_dials({ duration: `${clampInt(seconds, 1, 20)}s` }); // its own length too
    const m = currentModel();
    const auto = m && (state.manual || saved.get(autoRenderKey(m.id), false)) && workflowsFor(m.id).length > 0 && !chainOn();
    if (auto && state.manual) await okToRenderVideos(state.manualRenders, `Generate would render your own prompt${state.manualRenders > 1 ? ` ${state.manualRenders} times` : ''} right away (✍️ your own prompt is on)`);
    else if (auto) await okToRenderVideos(state.variations * state.chain.renders, `Generate would also render ${state.variations} take${state.variations > 1 ? 's' : ''}${state.chain.renders > 1 ? ` ×${state.chain.renders}` : ''} right away (auto-render is on for ${m.name})`);
    const before = state.entry;
    await generate();
    if (!state.entry?.id || state.entry === before) throw new Error(stageError() || 'Nothing was generated.');
    const takes = state.cards.filter(c => !c.interrupted).map(c => ({ take: c.index + 1, text: $('.prompt-text', c.el).value }));
    if (state.run) return { summary: `Chain ${state.run.status === 'done' ? 'done' : state.run.status === 'waiting' ? 'waiting for picks' : 'ran'}`, run: state.run.status, takes };
    const rendered = state.cards.reduce((n, c) => n + takeRenders(c).length, 0);
    const rendering = state.cards.filter(c => c.running.size > 0).length; // auto-render: already started, not waited for
    if (state.entry.fixed) return { summary: `Used ${state.entry.modelName}'s own prompt word for word (it takes no other)${rendering ? `; ${rendering > 1 ? 'they are' : 'it is'} rendering now: don't render again (look_at shows them once they're done)` : rendered ? `, rendered ${rendered}` : ''}`, takes };
    if (state.entry.manual) return { summary: `Sent the theme word for word as the prompt for ${state.entry.modelName} (✍️ own prompt is on)${rendering ? `; ${rendering > 1 ? 'they are' : 'it is'} rendering now: don't render again (look_at shows them once they're done)` : rendered ? `, rendered ${rendered}` : ', no workflow to render with'}`, takes };
    const also = state.entry.batch ? ` (batch “${state.entry.batch}”), rendered ${rendered}` : rendered ? `, and rendered ${rendered} (auto-render is on: don't render them again)` : rendering ? `; ${rendering} render${rendering > 1 ? 's are' : ' is'} already running (auto-render is on: don't render them again; look_at shows them once they're done)` : '';
    return { summary: `Wrote ${takes.length} take${takes.length > 1 ? 's' : ''} for ${state.entry.modelName}${also}`, takes };
  },
  refine_take: async ({ take, instruction }) => {
    notBusy();
    const card = needCard(take);
    const ok = await refineCard(card, String(instruction || ''));
    if (!ok) throw new Error(stageError() || 'The refine didn\'t go through.');
    return { summary: `Refined take ${take}: “${instruction}”`, text: $('.prompt-text', card.el).value };
  },
  render: async ({ take, count }) => {
    notBusy();
    const cards = take ? [needCard(take)] : state.cards.filter(c => !c.interrupted);
    if (!cards.length) throw new Error('There are no takes to render. Generate first.');
    if (!cards.every(c => c.rb)) throw new Error(`${currentModel()?.name || 'This model'} has no workflow to render with. Add one in Fine-tune → Rendering.`);
    const each = clampInt(count ?? 1, 1, BATCH_MAX);
    // Auto-render already started these at Generate: they are the renders asked for. Wait for them, count them, and
    // render only what's still missing (a job's "render ×1" after "write 4 takes" used to fail here and skip the run).
    const inFlight = cards.filter(c => c.running.size > 0);
    if (inFlight.length) await waitForCards(inFlight);
    const had = cards.reduce((n, c) => n + takeRenders(c).length, 0);
    const autos = cards.filter(c => c.auto); // counted once: a later render call renders again
    const todo = cards.map(c => ({ c, n: c.auto ? Math.max(0, each - takeRenders(c).length) : each })).filter(x => x.n > 0);
    const auto = autos.reduce((n, c) => n + takeRenders(c).length, 0);
    autos.forEach(c => { c.auto = false; });
    if (!todo.length) return { summary: `Rendered ${auto} file${auto === 1 ? '' : 's'} (auto-render made them at Generate; don't render them again)` };
    await okToRenderVideos(todo.reduce((n, x) => n + x.n, 0), `Render ${todo.reduce((n, x) => n + x.n, 0) > 1 ? `${todo.reduce((n, x) => n + x.n, 0)} videos` : 'a video'}`);
    await Promise.all(todo.map(({ c, n }) => { c.rb.count = n; return startRender(c); }));
    const made = cards.reduce((n, c) => n + takeRenders(c).length, 0) - had;
    if (!made) throw new Error(stageError() || 'The render didn\'t come back.');
    return { summary: `Rendered ${made + auto} file${made + auto > 1 ? 's' : ''}${auto ? ` (${auto} of them by auto-render at Generate)` : ''}` };
  },
  animate_render: async ({ take, render }) => {
    notBusy();
    const card = needCard(take || 1);
    const items = takeRenders(card).slice().reverse().flatMap(r => r.files.filter(f => f.kind === 'image').map(f => ({ entry: state.entry, index: card.index, render: r, file: f })));
    const it = items[(render || 1) - 1];
    if (!it) throw new Error(`Take ${take || 1} has no still render${render > 1 ? ` number ${render}` : ''}. Render it first.`);
    await continueFrom(it, { animate: true });
    return { summary: `The still is now the first frame for ${currentModel()?.name}` };
  },
  build_chain: ({ steps }) => {
    const m0 = currentModel();
    if (m0?.kind === 'video') throw new Error('Chains start with an image model in step 1 (a video can\'t feed the next step yet).');
    const list = (Array.isArray(steps) ? steps : []).slice(0, 4).map(st => {
      const m = needModel(st.model);
      const flows = workflowsFor(m.id);
      const wf = st.workflow && (flows.find(f => squash(f.name) === squash(st.workflow)) || flows.find(f => squash(f.name).includes(squash(st.workflow))));
      return thenStep({ modelId: m.id, workflowId: wf?.id, use: st.use, direction: st.what_happens || '', takes: st.takes, renders: st.renders, duration: st.duration, gate: st.gate, open: false });
    });
    if (!list.length) throw new Error('A chain needs at least one step after step 1.');
    state.chain = { ...state.chain, recipeId: null, steps: list };
    saveChainState();
    renderChainEditor();
    showView('create');
    const problems = chainProblems();
    return { summary: `Chain: ${[m0.name, ...list.map(s => modelById(s.modelId).name)].join(' → ')}`, cost: chainCost(), problems: [problems.all, ...problems.steps].filter(Boolean) };
  },
  clear_chain: () => {
    state.chain = { ...state.chain, recipeId: null, steps: [] };
    saveChainState();
    renderChainEditor();
    return { summary: 'Chain cleared' };
  },
  load_chain: ({ name }) => {
    const s = squash(name);
    const r = state.recipes.find(x => squash(x.name) === s) || state.recipes.find(x => squash(x.name).includes(s));
    if (!r) throw new Error(`No saved chain like “${name}”. Saved chains: ${state.recipes.map(x => x.name).join(', ') || 'none'}.`);
    applyRecipe(r, { quiet: true });
    showView('create');
    return { summary: `Loaded the chain “${r.name}”`, cost: chainCost() };
  },
  continue_chain: async ({ takes }) => {
    notBusy();
    const run = state.run;
    if (!run || run.status === 'running') throw new Error('There\'s no chain waiting for picks.');
    const k = focusStep(run);
    if (!runStep(run, k + 1)) throw new Error('That chain has no next step.');
    const outputs = stepOutputs(run, k);
    const items = Array.isArray(takes) && takes.length ? outputs.filter(it => takes.includes(it.index + 1)) : outputs.filter(it => !continuedFrom(run, it));
    if (!items.length) throw new Error('No renders to send on from those takes.');
    await continueWith(run, k, items);
    return { summary: `Sent ${items.length} render${items.length > 1 ? 's' : ''} on: chain ${run.status === 'done' ? 'done' : run.status}` };
  },
  go_to: ({ page }) => { showView(page); return { summary: `Opened ${page[0].toUpperCase()}${page.slice(1)}` }; },
  see_screen: ({ find }) => {
    const screen = readScreen(find);
    return { summary: `Looked at the screen (${VIEWS.find(isView)}${screenTop() ? `, ${overlayName(screenTop())}` : ''})`, screen };
  },
  press: async ({ control }) => {
    const el = screenControl(control);
    const name = controlName(el);
    if (el.tagName === 'A' && el.origin !== location.origin) throw new Error('That link goes to a website: tell the user to open it.');
    const ask = risky(el);
    const what = el.dataset.armed ? clean(el.dataset.armLabel) : name; // armed: its name is the "Sure?" it shows now
    if (ask && !(await confirmInChat(`Press “${what}”${sectionName(el) ? ` (${sectionName(el)})` : ''}?${el.dataset.armed ? ` It asks: “${name}”.` : ''} It may delete, reset or remove something for good.`, 'Yes, press it'))) {
      return { summary: `Didn't press “${what}”: the user said no`, declined: true };
    }
    if (!el.isConnected) throw new Error('The screen changed while the user was asked, and that control isn\'t there now. Look again with see_screen.');
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
    el.click();
    if (ask && el.isConnected && el.dataset.armed) el.click(); // it asks "Sure?" now, and the user just said yes
    await settle();
    return { summary: `Pressed “${what}”`, ...screenNow(), ...screenChange() };
  },
  fill: async ({ control, text }) => {
    const el = screenControl(control);
    const name = controlName(el);
    if (!(el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(el.type)))) {
      throw new Error(`“${name}” isn't a box to type in: ${el.tagName === 'SELECT' ? 'use choose' : 'use press'}.`);
    }
    if (el.readOnly) throw new Error(`“${name}” can't be typed in.`);
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
    el.value = String(text ?? '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    return { summary: `${name} → “${clean(el.value).slice(0, 80)}”`, value: el.value.slice(0, 300), ...screenNow(), ...screenChange() };
  },
  choose: async ({ control, option }) => {
    const el = screenControl(control);
    const name = controlName(el);
    if (el.tagName !== 'SELECT') throw new Error(`“${name}” isn't a menu: use press or fill.`);
    const opts = [...el.options].filter(o => !o.disabled);
    const o = opts.find(x => x.value === option || clean(x.textContent) === clean(option)) || opts.find(x => squash(x.textContent) === squash(option)) || opts.find(x => squash(x.textContent).includes(squash(option)));
    if (!o || !squash(option)) throw new Error(`“${name}” has no option like “${option}”. It has: ${opts.map(x => clean(x.textContent)).join(' | ')}.`);
    el.scrollIntoView({ block: 'center' });
    el.value = o.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    return { summary: `${name} → ${clean(o.textContent)}`, ...screenNow(), ...screenChange() };
  },
  wait: async ({ seconds }) => {
    const until = Date.now() + clampInt(seconds, 1, 120) * 1000;
    while (Date.now() < until && !as.stopped) await new Promise(r => setTimeout(r, 250));
    return { summary: `Waited ${clampInt(seconds, 1, 120)} s`, ...screenNow() };
  },
  open_history: async ({ query }) => {
    notBusy();
    const all = await api('/api/history');
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    const e = all.find(x => { const t = [x.theme, x.modelName, ...x.variations.map(v => v.versions.at(-1).text)].join(' ').toLowerCase(); return words.every(w => t.includes(w)); });
    if (!e) throw new Error(`Nothing in Saved prompts matches “${query}”.`);
    await openEntry(e);
    return { summary: `Opened “${e.theme || 'from an image'}” (${e.modelName})` };
  },
};

const REPEATS_OK = new Set(['wait', 'job_status']); // calls that are meant to be made again with the same answer
async function runTool(call) {
  let args = {};
  try {
    args = call.arguments ? JSON.parse(call.arguments) : {};
  } catch {
    return { error: `The arguments for ${call.name} weren't valid JSON.` };
  }
  const fn = TOOL_IMPL[call.name];
  if (!fn) return { error: `There's no tool called ${call.name}.` };
  if (jobs.current && (JOB_TOOLS.has(call.name) || ['delete_entry', 'open_history'].includes(call.name))) {
    return { error: `The job “${jobs.current.title}” is using the Create page right now. Pause it (control_job) or wait for it.` };
  }
  as.running = TOOL_RUNNING[call.name] || null;
  renderAssistantLog();
  try {
    // Create may still be finishing what the last step started (saving, a render starting): wait a little, as jobs do.
    for (let i = 0; JOB_TOOLS.has(call.name) && lineBusy() && i < 40 && !as.stopped; i++) await new Promise(r => setTimeout(r, 500));
    return { ok: true, ...(await fn(args || {})) };
  } catch (err) {
    return { error: friendly(err) };
  } finally {
    as.running = null;
  }
}

// ---------- making room: a long chat folds into a progress note ----------
// How much the Brain can take: the room it was loaded with (LM Studio), minus the answer it may write, minus what
// the server adds every turn (instructions ≈ 1k, the state ≤ 2.3k, the tools ≈ 7k tokens). 4 characters ≈ 1 token.
const SERVER_TOKENS = 10500;
const IMAGE_TOKENS = 800;
const FOLD_AT = 0.55; // of the room: fold before it's tight, not when it is
const OVERFLOW = /context length|tokens to keep|context window|too many tokens|exceeds? the (?:model'?s? )?context/i; // LM Studio's "doesn't fit"
function messageTokens(m) {
  if (!Array.isArray(m.content)) return Math.ceil(JSON.stringify(m).length / 4);
  return m.content.reduce((n, p) => n + (p.type === 'image_url' ? IMAGE_TOKENS : Math.ceil((p.text || '').length / 4)), 8);
}
function chatRoom() {
  const llm = selectedLlm();
  const ctx = llm?.cloud ? 120000 : llm?.contextLoaded || Math.min(llm?.context || 8192, 16384); // loaded size unknown: LM Studio's usual default, no more
  const answer = Math.min(Math.max(Number(state.settings?.maxTokens) || 4096, 2048), Math.floor(ctx / 4)); // (a Max tokens above the context can't all be used)
  return Math.max(2000, ctx - answer - SERVER_TOKENS - 1000);
}
const chatTokens = () => wireMessages().reduce((n, m) => n + messageTokens(m), 0);
const foldFallback = old => `Steps taken: ${old.filter(m => m.role === 'tool').map(m => { try { return JSON.parse(m.content).summary; } catch { return ''; } }).filter(Boolean).join('; ').slice(0, 1500) || 'nothing yet'}.`;
const noPictures = m => (Array.isArray(m.content) ? { ...m, content: m.content.map(p => (p.type === 'image_url' ? { type: 'text', text: '(a picture)' } : p)) } : m);

// Makes room when the conversation outgrows what the Brain can take (or force: it just said so). First, older tool
// results keep only their one-line summary and older pictures go (no Brain needed); then, if it's still too big and
// brain is allowed, the oldest part becomes one progress note written by the Brain (the user's request stays in it).
// True when something changed. The saved conversation shrinks the same way.
async function foldChat({ force = false, brain = true } = {}) {
  const over = () => chatTokens() > FOLD_AT * chatRoom();
  if (!force && !over()) return false;
  let changed = false;
  const rounds = as.messages.map((m, i) => (m.role === 'assistant' && m.tool_calls?.length ? i : -1)).filter(i => i >= 0);
  const keepFrom = rounds.at(force ? -1 : -3) ?? Infinity; // the last three rounds stay whole (forced: only the last)
  as.messages.forEach((m, i) => {
    if (i >= keepFrom) return;
    if (m.role === 'tool' && !m.folded && String(m.content).length > 160) {
      let r = null;
      try { r = JSON.parse(m.content); } catch { /* not ours */ }
      if (r?.summary) { m.content = JSON.stringify(r.error ? { summary: r.summary, error: String(r.error).slice(0, 200) } : { summary: r.summary }); m.folded = true; changed = true; }
    } else if (m.role === 'user' && m.auto && Array.isArray(m.content) && m.content.some(p => p.type === 'image_url')) {
      m.content = m.content.map(p => (p.type === 'image_url' ? { type: 'text', text: '(an image shown earlier)' } : p));
      changed = true;
    }
  });
  if (!brain || (!force && !over())) { if (changed) saveChat(); return changed; }
  let cut = Math.max(0, as.messages.length - 10);
  while (cut < as.messages.length && as.messages[cut]?.role !== 'assistant') cut++; // at a turn's start: no answer left without its call
  // Forced (the Brain said it doesn't fit): everything before the request in hand goes into the note.
  const request = as.messages.findLastIndex(m => m.role === 'user' && !m.auto);
  if (force && request > cut) cut = request;
  if (cut < 2) { if (changed) saveChat(); return changed; }
  const old = as.messages.slice(0, cut);
  const first = old[0];
  const asked = first?.fold ? first.asked : first?.role === 'user' && !first.auto && typeof first.content === 'string' ? first.content.slice(0, 600) : '';
  as.live = { text: '', thinking: false, status: '🗜 Making room: folding earlier steps into a note…' };
  renderAssistantLog();
  const r = await api('/api/assistant/fold', { method: 'POST', body: { messages: old.filter(m => !m.note).map(noPictures), plan: as.plan } }).catch(() => null);
  as.live = null;
  const note = r?.note?.trim() || foldFallback(old);
  // The app's own record of what the tools reported goes with the note: a fact the Brain's note can't lose
  // ("no images rendered yet" right after "Rendered 4 files").
  const record = old.filter(m => m.role === 'tool').map(m => {
    try { const x = JSON.parse(m.content); return x.error ? `⚠️ ${String(x.error).slice(0, 100)}` : x.summary ? `✓ ${String(x.summary).slice(0, 100)}` : null; } catch { return null; }
  }).filter(Boolean).slice(-24);
  as.messages.splice(0, cut, { role: 'user', auto: true, fold: true, asked, content: `(Prompt Maker) Earlier in this conversation, in short:\n${asked ? `The user asked: "${asked}"\n` : ''}${note}${record.length ? `\n\nWhat the tools reported, in order (Prompt Maker's own record: each line is a fact, whatever the note says):\n${record.join('\n')}` : ''}` });
  saveChat();
  renderAssistantLog();
  return true;
}

// The conversation as sent to the Brain: no display-only notes, and every tool call answered.
function wireMessages() {
  const out = [];
  for (const m of as.messages) {
    if (m.note) continue;
    out.push(m);
    for (const c of m.tool_calls || []) {
      if (!as.messages.some(x => x.role === 'tool' && x.tool_call_id === c.id)) out.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify({ error: 'Stopped by the user.' }) });
    }
  }
  // Only the newest pictures go along (the Brain is shown no more than that anyway): every picture it ever looked at,
  // sent again each turn, would grow until the server refuses the request as too large.
  let images = 0;
  for (let i = out.length - 1; i >= 0; i--) {
    if (!Array.isArray(out[i].content)) continue;
    out[i].content = out[i].content.map(p => (p.type !== 'image_url' || ++images <= 8 ? p : { type: 'text', text: '(an image shown earlier)' })); // (in the kept conversation too)
  }
  return out;
}

async function askAssistant(text, pictures = []) {
  if (as.busy || (!text.trim() && !pictures.length)) return;
  const words = text.trim() || (pictures.length > 1 ? 'Here are some pictures.' : 'Here is a picture.');
  as.messages.push({ role: 'user', content: pictures.length ? [{ type: 'text', text: words }, ...pictures.map(url => ({ type: 'image_url', image_url: { url } }))] : words });
  as.busy = true;
  as.stopped = false;
  as.turnVideos = 0;
  syncAssistantBusy();
  renderAssistantLog();
  try {
    let retried = false; // once per message: the Brain said the chat doesn't fit, so it was folded and asked again
    const again = new Map(); // call (name + arguments) → { result, n }: the same call with the same answer, n times in a row
    let circles = null; // the call the Brain kept repeating: the turn stops
    for (let round = 0; round < 60 && !as.stopped && !circles; round++) {
      await foldChat();
      let done = null;
      let failed = null;
      as.live = { text: '', thinking: false, status: '' };
      renderAssistantLog();
      as.controller = new AbortController();
      await streamApi('/api/assistant', { messages: wireMessages(), state: assistantState(), tools: assistantTools(), plan: as.plan }, ev => {
        if (ev.type === 'delta') { as.live.text = ev.text; as.live.thinking = ev.thinking; updateLiveBubble(); }
        else if (ev.type === 'status') { as.live.status = ev.text; updateLiveBubble(); }
        else if (ev.type === 'done') done = ev;
        else if (ev.type === 'error') failed = ev.message;
      }, as.controller.signal);
      as.live = null;
      if (failed && !retried && OVERFLOW.test(failed) && !as.stopped && (await foldChat({ force: true }))) { retried = true; round--; continue; }
      if (failed) throw new Error(failed);
      if (!done) break;
      const calls = done.toolCalls || [];
      as.messages.push({ role: 'assistant', content: done.text || '', ...(calls.length ? { tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments || '{}' } })) } : {}) });
      renderAssistantLog();
      if (!calls.length) break;
      const seen = [];
      as.roundGen = as.screenGen; // screen numbers in these calls are the ones the Brain has seen so far
      let broke = null; // the rest of a message's calls don't run after one fails: the plan they were part of is off
      for (const c of calls) {
        if (as.stopped) break;
        const { _images, ...result } = broke ? { error: `Not run: ${broke} failed before it in the same step. Look at what the app holds now and go on from there.` } : await runTool(c);
        if (result.error && !broke) broke = c.name;
        if (_images) seen.push(..._images);
        // Going in circles: the same call, the same answer, again and again (a Brain that says "let me click it" and
        // looks at the screen once more instead). The second time it's told; the third time the turn stops, so it
        // doesn't burn its 60 rounds and the Brain's room re-reading the screen. Waiting and job_status are meant to
        // repeat.
        if (!broke && !REPEATS_OK.has(c.name)) {
          const key = `${c.name} ${c.arguments || '{}'}`;
          const same = JSON.stringify(result);
          const prev = again.get(key);
          const n = prev?.result === same ? prev.n + 1 : 1;
          again.set(key, { result: same, n });
          if (n === 2) result.again = `You made this exact call before and got the same answer. Don't call it again: do the next step with what it shows (press, fill or choose a numbered control), or tell the user what's in the way.`;
          if (n >= 3) circles = c.name;
        }
        as.messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result) });
        renderAssistantLog();
        saveChat(); // as it goes: a long turn (renders) leaves its log even if the page closes
      }
      if (circles && !as.stopped) as.messages.push({ role: 'assistant', content: '', note: `⚠️ Stopped: the assistant asked the app the same thing three times (${circles}) and got the same answer each time. Say what to do next, or do it yourself on the page.` });
      // What look_at showed goes to the Brain as pictures (tool results can only be text).
      if (seen.length && !as.stopped) {
        as.messages.push({ role: 'user', auto: true, content: [
          { type: 'text', text: `(Prompt Maker) What you asked to see, in order: ${seen.map((x, i) => `${i + 1}) ${x.label}`).join('; ')}.` },
          ...seen.map(x => ({ type: 'image_url', image_url: { url: x.url } })),
        ] });
        renderAssistantLog();
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') as.messages.push({ role: 'assistant', content: '', note: `⚠️ ${friendly(err)}` });
  }
  as.live = null;
  as.running = null;
  as.busy = false;
  syncAssistantBusy();
  renderAssistantLog();
  saveChat();
}

// The conversation, saved; the pictures it looked at go as their names only (they're never saved).
let saving = null;
function saveChat() {
  if (saving) return;
  saving = setTimeout(() => {
    saving = null;
    const messages = as.messages.map(m => (Array.isArray(m.content) ? { ...m, content: m.content.map(p => (p.type === 'image_url' ? { type: 'text', text: '(an image shown earlier)' } : p)) } : m));
    api('/api/assistant/chat', { method: 'PUT', body: { messages, plan: as.plan } }).catch(() => {});
  }, 300);
}

function stopAssistant() {
  as.stopped = true;
  if (as.confirm) { as.confirm.resolve(false); as.confirm = null; }
  as.controller?.abort();
  if (state.busy || state.chainActive) stop();
}

// Short, safe formatting: paragraphs, bullet lists, **bold** and `code`.
function mdLite(text) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = [];
  let list = null;
  for (const line of String(text).split('\n')) {
    const li = /^\s*(?:[-*•]|\d+[.)])\s+(.*)/.exec(line);
    if (li) { (list ||= []).push(`<li>${inline(li[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('');
}

const STARTERS = [
  ['👁 Which render is best?', 'Which of these renders do you like best, and why?', true],
  ['🎬 Set up a shot', 'Set up a 16:9 shot of '],
  ['🧬 Add a LoRA', 'Add the  LoRA at 0.6'],
  ['📽️ Animate my last still', 'Turn my newest still into a video'],
  ['❓ How do chains work?', 'How do chains work?', true],
];

function renderAssistantLog() {
  const log = $('#asLog');
  if (!log) return;
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const items = [];
  for (const m of as.messages) {
    if (m.role === 'user' && m.fold) {
      if (m.asked) items.push(`<div class="as-msg me">${mdLite(m.asked)}</div>`);
      items.push('<div class="as-act as-fold">🗜 Earlier steps were folded into a short note to make room</div>');
    } else if (m.role === 'user' && m.auto) {
      const pics = Array.isArray(m.content) ? m.content.filter(p => p.type === 'image_url') : [];
      items.push(`<div class="as-act as-seen">👁 ${pics.length ? pics.map(p => `<img src="${esc(p.image_url.url)}" alt="">`).join('') : 'Looked at the pictures'}</div>`);
    } else if (m.role === 'user') {
      const parts = Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }];
      const pics = parts.filter(p => p.type === 'image_url');
      items.push(`<div class="as-msg me">${pics.length ? `<div class="as-pics">${pics.map(p => `<img src="${esc(p.image_url.url)}" alt="A picture you sent">`).join('')}</div>` : ''}${mdLite(parts.filter(p => p.type === 'text').map(p => p.text).join('\n'))}</div>`);
    } else if (m.role === 'assistant') {
      if (m.note) items.push(`<div class="as-act bad">${esc(m.note)}</div>`);
      else if (m.content) items.push(`<div class="as-msg bot">${mdLite(m.content)}<button type="button" class="icon-btn as-copy" data-copy="${as.messages.indexOf(m)}" title="Copy this reply" aria-label="Copy this reply">📋</button></div>`);
    } else if (m.role === 'tool') {
      let r = {};
      try { r = JSON.parse(m.content); } catch { /* shown as done */ }
      // A short result is a pill; a long one (the pick's reasons, say) is a plain card, so it reads as text, not as a badge.
      const summary = r.summary || 'Done';
      items.push(r.error ? `<div class="as-act bad">⚠️ ${esc(r.error)}</div>` : `<div class="as-act${summary.length > 90 ? ' long' : ''}"><span class="as-tick">✓</span> ${esc(summary)}</div>`);
    }
  }
  if (!as.messages.length) {
    items.push(`<div class="as-hello"><b>What would you like to make?</b><p>I can set up a shot, help with a prompt, or compare your results. Tell me what you have in mind.</p>
      <div class="as-starters">${STARTERS.map(([label, text, send], i) => `<button type="button" class="chip-btn" data-starter="${i}">${esc(label)}</button>`).join('')}</div></div>`);
  }
  if (as.confirm) items.push(`<div class="as-confirm" role="group" aria-label="Confirm"><p>${esc(as.confirm.question)}</p>${as.confirm.detail ? `<pre class="as-cmd">${esc(as.confirm.detail)}</pre>` : ''}<div class="row"><button type="button" class="btn small danger" data-confirm="yes">${esc(as.confirm.yes)}</button><button type="button" class="btn small" data-confirm="no">${esc(as.confirm.no)}</button></div></div>`);
  if (as.running && !as.confirm) items.push(`<div class="as-act live">⏳ ${esc(as.running)}</div>`);
  if (as.live) items.push('<div class="as-msg bot live" id="asLive"></div>');
  log.innerHTML = items.join('');
  updateLiveBubble();
  if (atBottom || as.busy) log.scrollTop = log.scrollHeight;
}

// The assistant's to-do list (the plan tool), above the log: one line that says which step it's on, of how many; click
// it for the whole list (goal, the steps ticked off, its note). Redrawn in place and always one line tall when folded,
// so the steps never move the chat under it. Whether it's unfolded is remembered.
function renderPlan() {
  const box = $('#asPlan');
  if (!box) return;
  const p = as.plan;
  box.hidden = !p?.steps?.length;
  if (box.hidden) { box.innerHTML = ''; return; }
  const done = p.steps.filter(x => x.done).length;
  const now = p.steps.findIndex(x => !x.done);
  const open = saved.get('assistantPlanOpen', false);
  const head = now < 0 ? `<b>All ${p.steps.length} steps done</b><span class="as-plan-now">${esc(p.goal || '')}</span>` : `<b>Step ${now + 1} of ${p.steps.length}</b><span class="as-plan-now">${esc(p.steps[now].text)}</span>`;
  box.innerHTML = `<details${open ? ' open' : ''}><summary title="${open ? 'Fold the plan' : 'See the whole plan'}">📋 ${head}</summary><div class="as-plan-body">${p.goal ? `<p class="as-plan-goal">${esc(p.goal)}</p>` : ''}<ol>${p.steps.map((x, i) => `<li class="${x.done ? 'done' : i === now ? 'now' : ''}">${x.done ? '☑' : '☐'} ${esc(x.text)}</li>`).join('')}</ol>${p.note ? `<p class="as-plan-note">${esc(p.note)}</p>` : ''}</div></details>`;
  box.querySelector('details').addEventListener('toggle', e => { if (e.target.open !== open) saved.set('assistantPlanOpen', e.target.open); });
}

function updateLiveBubble() {
  const el = $('#asLive');
  if (!el || !as.live) return;
  el.innerHTML = as.live.text ? mdLite(as.live.text) : `<p class="as-typing">${esc(as.live.status || (as.live.thinking ? 'Thinking…' : '…'))}</p>`;
  const log = $('#asLog');
  log.scrollTop = log.scrollHeight;
}

function syncAssistantBusy() {
  $('#asSend').hidden = as.busy;
  $('#asStop').hidden = !as.busy;
  $('#asBrain').textContent = selectedLlm()?.name ? `· ${selectedLlm().name}` : '';
}

// Ask starts compact. An opened panel stays as the user left it on wide screens.
async function openAssistant(open = $('#assistant').hidden, { focus = true } = {}) {
  const panel = $('#assistant');
  panel.hidden = !open;
  saved.set('assistantOpen', open);
  document.body.classList.toggle('as-open', open);
  syncAssistantWidth();
  $('#askBtn').setAttribute('aria-expanded', open);
  document.documentElement.style.setProperty('--topbar-h', `${$('.topbar').offsetHeight}px`);
  if (!open) { if (focus) $('#askBtn').focus(); return; }
  syncAssistantBusy();
  if (!as.loaded) {
    as.loaded = true;
    const chat = await api('/api/assistant/chat').catch(() => ({ messages: [] }));
    as.messages = chat.messages;
    as.plan = chat.plan || null;
    renderPlan();
    if (!as.busy) foldChat({ brain: false }); // older steps keep their one-line summary only; the Brain's note waits for the next turn
  }
  renderAssistantLog();
  sizeAssistantInput();
  if (focus) $('#asInput').focus();
}

// The panel's width: drag its left edge (or focus it and press ← →), or ⤢ to fill the window and back.
function syncAssistantWidth() {
  syncNarrow();
  const full = assistantWidth() >= innerWidth;
  const b = $('#asWide');
  b.textContent = full ? '⤡' : '⤢';
  b.title = full ? 'Back to the side' : 'Fill the window';
  b.setAttribute('aria-label', b.title);
  b.setAttribute('aria-pressed', full);
  const grip = $('#asGrip');
  grip.setAttribute('aria-valuemin', AS_MIN_W);
  grip.setAttribute('aria-valuemax', innerWidth);
  grip.setAttribute('aria-valuenow', assistantWidth());
}
function setAssistantWidth(w) {
  saved.set('assistantWidth', w >= innerWidth ? AS_FULL : Math.round(Math.max(AS_MIN_W, w)));
  syncAssistantWidth();
  sizeAssistantInput();
}
// The page beside the panel has a new width: what sizes itself to the window does so again.
const assistantResized = () => window.dispatchEvent(new Event('resize'));

// The message box grows with what you write (up to 160px), and is as tall as you dragged it when that's more.
function sizeAssistantInput() {
  const t = $('#asInput');
  if (!t.offsetParent) return;
  const max = Math.max(44, $('#assistant').offsetHeight - 220);
  t.style.height = 'auto';
  t.style.height = `${Math.min(max, Math.max(saved.get('assistantInputHeight', 0), Math.min(t.scrollHeight + 2, 160)))}px`;
  const grip = $('#asInputGrip');
  grip.setAttribute('aria-valuemin', 44);
  grip.setAttribute('aria-valuemax', max);
  grip.setAttribute('aria-valuenow', t.offsetHeight);
}
function setAssistantInputHeight(h) {
  saved.set('assistantInputHeight', Math.round(Math.max(0, h)));
  sizeAssistantInput();
}

// A grip you drag: start() gives the size it had, move(size it had, how far the pointer went) sets the new one.
function dragGrip(grip, start, move, end) {
  grip.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    const was = start();
    grip.setPointerCapture(e.pointerId);
    grip.classList.add('dragging');
    const moved = ev => move(was, ev.clientX - e.clientX, ev.clientY - e.clientY);
    const done = () => {
      grip.classList.remove('dragging');
      grip.removeEventListener('pointermove', moved);
      grip.removeEventListener('pointerup', done);
      grip.removeEventListener('pointercancel', done);
      end?.();
    };
    grip.addEventListener('pointermove', moved);
    grip.addEventListener('pointerup', done);
    grip.addEventListener('pointercancel', done);
  });
}
dragGrip($('#asGrip'), () => $('#assistant').offsetWidth, (was, dx) => setAssistantWidth(was - dx), assistantResized);
$('#asGrip').addEventListener('dblclick', () => { setAssistantWidth(AS_W); assistantResized(); });
$('#asGrip').addEventListener('keydown', e => {
  const step = { ArrowLeft: 40, ArrowRight: -40, PageUp: 200, PageDown: -200 }[e.key];
  if (e.key === 'Home') setAssistantWidth(AS_MIN_W);
  else if (e.key === 'End') setAssistantWidth(innerWidth);
  else if (step) setAssistantWidth($('#assistant').offsetWidth + step);
  else return;
  e.preventDefault();
  assistantResized();
});
$('#asWide').addEventListener('click', () => {
  if (assistantWidth() >= innerWidth) setAssistantWidth(saved.get('assistantWidthSide', AS_W));
  else { saved.set('assistantWidthSide', assistantWidth()); setAssistantWidth(innerWidth); }
  assistantResized();
});
dragGrip($('#asInputGrip'), () => $('#asInput').offsetHeight, (was, dx, dy) => setAssistantInputHeight(was - dy));
$('#asInputGrip').addEventListener('dblclick', () => setAssistantInputHeight(0));
$('#asInputGrip').addEventListener('keydown', e => {
  const step = { ArrowUp: 40, ArrowDown: -40, PageUp: 200, PageDown: -200 }[e.key];
  if (!step) return;
  e.preventDefault();
  setAssistantInputHeight($('#asInput').offsetHeight + step);
});
$('#asInput').addEventListener('input', sizeAssistantInput);

function sendAssistant() {
  const input = $('#asInput');
  const text = input.value;
  if ((!text.trim() && !as.attach.length) || as.busy) return;
  input.value = '';
  const pictures = as.attach.map(a => a.url);
  as.attach = [];
  renderAttachments();
  sizeAssistantInput();
  askAssistant(text, pictures);
}

// ---- pictures pasted or dropped into the message box: small thumbnails until they go with the message ----
as.attach = [];
function renderAttachments() {
  const box = $('#asAttach');
  box.hidden = !as.attach.length;
  box.innerHTML = as.attach.map((a, i) => `<span class="as-att"><img src="${esc(a.url)}" alt="${esc(a.name)}"><button type="button" data-drop="${i}" title="Don't send ${esc(a.name)}" aria-label="Don't send ${esc(a.name)}">✕</button></span>`).join('');
}
async function attachPictures(files) {
  const pics = [...files].filter(f => f.type.startsWith('image/'));
  if (!pics.length) return false;
  const llm = selectedLlm();
  if (llm && llm.vision === false) { toast(`🙈 ${llm.name} can't see images. Switch the Brain (top bar) to a 👁 vision model.`, true); return true; }
  for (const f of pics.slice(0, Math.max(0, 8 - as.attach.length))) {
    const src = URL.createObjectURL(f);
    try {
      const [url] = await picturesOf(src, 'image'); // JPEG, at most 768 px: what the Brain is shown
      as.attach.push({ url, name: f.name || 'pasted picture' });
    } catch { toast(`Couldn't read ${f.name || 'that picture'}.`, true); } finally { URL.revokeObjectURL(src); }
  }
  renderAttachments();
  $('#asInput').focus();
  return true;
}
$('#asInput').addEventListener('paste', e => {
  if ([...(e.clipboardData?.files || [])].some(f => f.type.startsWith('image/'))) { e.preventDefault(); attachPictures(e.clipboardData.files); }
});
$('#asAttach').addEventListener('click', e => {
  const b = e.target.closest('[data-drop]');
  if (!b) return;
  as.attach.splice(Number(b.dataset.drop), 1);
  renderAttachments();
});
for (const ev of ['dragenter', 'dragover']) $('.as-compose').addEventListener(ev, e => { if (hasFiles(e)) { e.preventDefault(); e.stopPropagation(); $('.as-compose').classList.add('drop'); } });
$('.as-compose').addEventListener('dragleave', () => $('.as-compose').classList.remove('drop'));
$('.as-compose').addEventListener('drop', e => {
  $('.as-compose').classList.remove('drop');
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.stopPropagation();
  dragDepth = 0;
  $('#dropOverlay').hidden = true;
  attachPictures(e.dataTransfer.files);
});

$('#askBtn').addEventListener('click', () => openAssistant());
$('#asClose').addEventListener('click', () => openAssistant(false));
$('#asSend').addEventListener('click', sendAssistant);
$('#asStop').addEventListener('click', stopAssistant);
$('#asClear').addEventListener('click', e => confirmClick(e.currentTarget, 'Sure?', () => {
  if (as.busy) return;
  as.messages = [];
  as.plan = null;
  renderPlan();
  renderAssistantLog();
  api('/api/assistant/chat', { method: 'PUT', body: { messages: [], plan: null } }).catch(() => {});
}));
$('#asInput').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendAssistant(); }
});
$('#asLog').addEventListener('click', e => {
  const copy = e.target.closest('[data-copy]');
  if (copy) {
    const m = as.messages[Number(copy.dataset.copy)];
    if (m?.content) copyText(String(m.content), copy);
    return;
  }
  const c = e.target.closest('[data-confirm]');
  if (c && as.confirm) {
    const { resolve } = as.confirm;
    as.confirm = null;
    resolve(c.dataset.confirm === 'yes');
    return renderAssistantLog();
  }
  const b = e.target.closest('[data-starter]');
  if (!b) return;
  const [, text, send] = STARTERS[Number(b.dataset.starter)];
  if (send) return askAssistant(text);
  const input = $('#asInput');
  input.value = text;
  sizeAssistantInput();
  input.focus();
  const gap = text.indexOf('  ');
  input.setSelectionRange(gap >= 0 ? gap + 1 : text.length, gap >= 0 ? gap + 1 : text.length);
});
$('#assistant').addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  if (as.busy) stopAssistant(); else openAssistant(false);
});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openAssistant(); }
});
window.addEventListener('resize', () => { document.documentElement.style.setProperty('--topbar-h', `${$('.topbar').offsetHeight}px`); if (!$('#assistant').hidden) { syncAssistantWidth(); sizeAssistantInput(); } });

// ---------- jobs (the assistant's long tasks) ----------
// The assistant plans a job (start_job): runs × pictures, each a list of tool steps. The job runs here, on Create,
// one item after another, through the same tools. Whatever fails is skipped and logged, and the job goes on. The plan
// and log are saved after every step, so a reload loses nothing (the item it was on is marked to check).

const jobs = { list: [], current: null, unit: null, pause: false, cancel: false, open: new Set(), onlySkipped: new Set() };
const JOB_STATUS = { draft: 'waiting for you to check it', queued: 'waiting to start', running: 'running', paused: 'paused', done: 'done' };
const JOB_ICON = { pending: '·', running: '⏳', done: '✓', skipped: '⏭' };

function jobCounts(job) {
  const c = { done: 0, skipped: 0, left: 0, total: job.units.length };
  for (const u of job.units) {
    if (u.status === 'done') c.done++;
    else if (u.status === 'skipped') c.skipped++;
    else c.left++;
  }
  return c;
}
function needJob(title) {
  const s = squash(title);
  const job = s ? jobs.list.find(j => squash(j.title).includes(s)) : jobs.list[0];
  if (!job) throw new Error(jobs.list.length ? `No job like “${title}”. The jobs are: ${jobs.list.map(j => j.title).join(', ')}.` : 'There are no jobs yet.');
  return job;
}

function saveJob(job) {
  job.beat = Date.now();
  return api(`/api/jobs/${job.id}`, { method: 'PUT', body: job }).catch(err => toast(`Couldn't save the job's log: ${friendly(err)}`, true));
}

// A job step in plain words (the sheet the chat shows when a job starts).
function stepWords({ tool, args: a = {} }) {
  const q = s => `“${String(s).slice(0, 40)}${String(s).length > 40 ? '…' : ''}”`;
  if (tool === 'set_model') { try { return `model ${needModel(a.model).name}`; } catch { return `model ${a.model}`; } }
  if (tool === 'set_theme') return a.text ? `theme ${q(a.text)}` : 'no theme';
  if (tool === 'generate') return `${a.takes != null ? `write ${a.takes} take${a.takes === 1 ? '' : 's'}` : 'write the takes'}${a.seconds != null ? ` · ${clampInt(a.seconds, 1, 20)} s` : ''}`;
  if (tool === 'render') return `render ×${a.count ?? 1}${a.take ? ` (take ${a.take})` : ''}`;
  if (tool === 'pick_best') return `pick the best${a.then && a.then !== 'nothing' ? ` → ${a.then}${a.model ? ` on ${a.model}` : ''}` : ''}${a.rate ? `, rate it ${starsOf(clampInt(a.rate, 1, 3))}` : ''}`;
  if (tool === 'pick_still') return `pick the best${a.then && a.then !== 'nothing' ? ` → first frame on ${a.model}` : ''}`;
  if (tool === 'use_scene_still') return `scene ${a.scene}'s still as ${USE_LABEL[a.use] || a.use}${a.model ? ` on ${a.model}` : ''}`;
  if (tool === 'use_scene_video_end') return `where scene ${a.scene}'s video ends as first frame${a.model ? ` on ${a.model}` : ''}`;
  if (tool === 'make_voice') return `voice ${q(a.name || '')}`;
  if (tool === 'set_line') return a.text ? `${a.voice || 'the voice'} says ${q(a.text)}` : 'no line';
  if (tool === 'clear_image') return 'no picture';
  if (tool === 'pick_workflow') return `workflow ${q(a.name || '')}`;
  if (tool === 'join_videos') return 'join the videos';
  if (tool === 'set_dials' || tool === 'set_sampler') return Object.entries(a).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ') || tool.replace(/_/g, ' ');
  return tool.replace(/_/g, ' ');
}
const sheetWords = runs => runs.map((r, i) => `${i + 1}. ${r.label}: ${r.steps.map(stepWords).join(' · ')}`);

// ---------- the shot list ----------
// A job about scenes has a fixed shape the Brain fills in (a voice, scenes with a still and a video, a join) and the
// app checks against the request and turns into steps itself, so a scene can't lose its video, its model or its
// voice to a Brain that drifts. SHOT = { title, voice: {name, description, text} | null, scenes: [{ label, still:
// {model, prompt, takes, renders, person, reference} | null, pick, video: {model, action, seconds, takes, renders,
// from, line: {text, voice} | null} | null }], join: bool }. Models are kept by name, resolved.
const SHOT_MAX = { scenes: 12, takes: 8, renders: 4, videoTakes: 4, seconds: 20 };
const imageModels = () => state.models.filter(m => m.kind === 'image');
const videoModels = () => state.models.filter(m => m.kind === 'video' && !m.motionVideo);
const personModels = () => state.models.filter(m => rolesFor(m).includes('character') && !m.motionVideo);
const num = (v, lo, hi) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };
// The workflow a scene's still or video renders with: one of the model's that takes the picture the scene gives it
// (the person, or the first frame) and nothing more, or none at all when the scene gives none. The one picked for
// the model is kept when it fits (a two-picture "into your picture" doesn't fit a scene that gives the person alone).
function sceneFlow(m, { picture, at, what }) {
  const flows = workflowsFor(m.id);
  if (!flows.length) throw new Error(`${at}: ${m.name} has no workflow to render with yet (Models & workflows).`);
  const takesOne = f => Boolean(f.maps?.image);
  const extras = f => (f.imageSlots || []).filter((sl, i) => i > 0 && !sl.optional);
  const fits = flows.filter(f => (picture ? takesOne(f) && !extras(f).length : !takesOne(f)));
  if (!fits.length) {
    const names = flows.map(f => `“${f.name}”`).join(', ');
    if (!picture) throw new Error(`${at}: every workflow of ${m.name} (${names}) needs a picture, and the ${what} gives none. Give the still a person (person: an earlier scene's number), or make it on a model that works from words alone.`);
    if (!flows.some(takesOne)) throw new Error(`${at}: no workflow of ${m.name} (${names}) takes a picture, so the ${what} can't start from one there.`);
    const more = [...new Set(flows.filter(takesOne).flatMap(f => extras(f).map(sl => sl.label || 'another picture')))].join(', ');
    throw new Error(`${at}: ${m.name}'s workflows (${names}) need more than the ${what} (${more}). Add a workflow of ${m.name} that takes it alone (Models & workflows → ＋, the ones that come with the app), or keep the person another way.`);
  }
  const picked = saved.get(`wf.${m.id}`);
  return fits.find(f => f.id === picked && !flowTrouble(f.id)) || fits.find(f => !flowTrouble(f.id)) || fits.find(f => f.id === picked) || fits[0];
}

async function checkShots({ title, voice, scenes, join } = {}, asked = '') {
  const shot = { title: clean(title).slice(0, 80) || 'Shot list', voice: null, scenes: [], join: false };
  const nothing = v => v == null || v === '' || (typeof v === 'object' && !Object.values(v).some(x => x != null && x !== ''));
  if (!nothing(voice)) {
    if (typeof voice !== 'object') throw new Error('voice is {name, description}.');
    if (!clean(voice.name)) throw new Error('The voice needs a name (voice.name).');
    if (!clean(voice.description)) throw new Error(`The voice “${clean(voice.name)}” needs a description (what it sounds like: age, warmth, accent, pace, mood).`);
    shot.voice = { name: clean(voice.name).slice(0, 40), description: clean(voice.description).slice(0, 300), text: clean(voice.text).slice(0, 200) };
  }
  const list = Array.isArray(scenes) ? scenes : [];
  if (!list.length) throw new Error('A shot list needs at least one scene (scenes: [{still, video}]).');
  if (list.length > SHOT_MAX.scenes) throw new Error(`That's ${list.length} scenes: a shot list takes up to ${SHOT_MAX.scenes}.`);
  const saysVoice = /\b([A-Z][\p{L}]+) says\b/u.exec(asked)?.[1] || ''; // "Sarah says …" in the request
  const used = [];
  const hasStill = n => shot.scenes[n - 1]?.still;
  let joinSaid = false;
  for (const [i, sc] of list.entries()) {
    const n = i + 1;
    const label = clean(sc?.label).slice(0, 80) || `Scene ${n}`;
    const at = `Scene ${n}${label !== `Scene ${n}` ? ` (${label})` : ''}`;
    const out = { label, still: null, pick: clean(sc?.pick).slice(0, 300), video: null };
    if (!nothing(sc?.still)) {
      const st = sc.still;
      const m = needModel(st.model);
      if (m.kind !== 'image') throw new Error(`${at}: the still's model, ${m.name}, makes videos. A still takes an image model: ${imageModels().map(x => x.name).join(', ')}.`);
      used.push(m.name);
      const prompt = clean(st.prompt).slice(0, 2000);
      if (!prompt) throw new Error(`${at}: the still has no prompt (what is in the picture).`);
      const takes = num(st.takes, 1, SHOT_MAX.takes);
      if (st.takes == null || st.takes === '') throw new Error(`${at}: the still doesn't say how many takes to write (still.takes: the user's number; 1 for "one take").`);
      if (!takes) throw new Error(`${at}: takes is a number from 1 to ${SHOT_MAX.takes}, not “${st.takes}”.`);
      const renders = st.renders == null || st.renders === '' ? 1 : num(st.renders, 1, SHOT_MAX.renders);
      if (!renders) throw new Error(`${at}: renders is a number from 1 to ${SHOT_MAX.renders}, not “${st.renders}”.`);
      const person = nothing(st.person) ? null : num(st.person, 1, 99);
      const reference = nothing(st.reference) ? null : num(st.reference, 1, 99);
      for (const [what, k] of [['person', person], ['reference', reference]]) {
        if (k == null) continue;
        if (!(k < n) || !hasStill(k)) throw new Error(`${at}: the ${what} is scene ${k}'s still, but ${k >= n ? 'that scene comes later' : `scene ${k} makes no still`}. It has to be an earlier scene with a still.`);
      }
      if (person != null && !rolesFor(m).includes('character')) throw new Error(`${at}: ${m.name} can't keep a person from a picture. The models that can: ${personModels().filter(x => x.kind === 'image').map(x => x.name).join(', ') || 'none here'}. Use one of them, or make it a reference instead.`);
      const flow = sceneFlow(m, { picture: person != null || reference != null, at, what: person != null ? 'person' : reference != null ? 'reference picture' : 'still' });
      out.still = { model: m.name, prompt, takes, renders, person, reference, workflow: flow.name };
    }
    if (!nothing(sc?.video)) {
      const v = sc.video;
      const m = needModel(v.model);
      if (m.kind !== 'video' || m.motionVideo) throw new Error(`${at}: the video's model, ${m.name}, ${m.kind !== 'video' ? 'makes stills' : 'animates a character from a motion video, not a still'}. A video takes: ${videoModels().map(x => x.name).join(', ')}.`);
      used.push(m.name);
      const action = clean(v.action).slice(0, 2000);
      if (!action) throw new Error(`${at}: the video doesn't say what happens (video.action).`);
      if (v.seconds == null || v.seconds === '') throw new Error(`${at}: the video doesn't say how long it is (video.seconds, 1–${SHOT_MAX.seconds}), judged from what happens in it; a spoken line adds its own length when it's longer.`);
      const seconds = num(v.seconds, 1, SHOT_MAX.seconds);
      if (!seconds) throw new Error(`${at}: seconds is a number from 1 to ${SHOT_MAX.seconds}, not “${v.seconds}”.`);
      const takes = v.takes == null || v.takes === '' ? 1 : num(v.takes, 1, SHOT_MAX.videoTakes);
      const renders = v.renders == null || v.renders === '' ? 1 : num(v.renders, 1, SHOT_MAX.renders);
      if (!takes || !renders) throw new Error(`${at}: the video's takes and renders are numbers from 1 to ${SHOT_MAX.videoTakes}.`);
      const from = out.still || nothing(v.from) ? null : num(v.from, 1, 99);
      const continues = out.still || nothing(v.continues) ? null : num(v.continues, 1, 99);
      if (from === n) throw new Error(`${at}: the video says it starts from this scene's own still, but the scene has no still. Give the scene its still (still: {model, prompt, takes}) and leave from off, or make from an earlier scene that has one.`);
      if (from != null && (!(from < n) || !hasStill(from))) throw new Error(`${at}: the video starts from scene ${from}'s still, but ${from >= n ? 'that scene comes later' : `scene ${from} makes no still`}.`);
      if (from != null && continues != null) throw new Error(`${at}: the video starts from scene ${from}'s still and carries on from scene ${continues}'s video: one or the other.`);
      if (continues != null && (!(continues < n) || !shot.scenes[continues - 1]?.video)) throw new Error(`${at}: the video carries on from scene ${continues}'s video, but ${continues >= n ? 'that scene comes later' : `scene ${continues} makes no video`}.`);
      if (!out.still && from == null && continues == null && !m.noImage) throw new Error(`${at}: the video has no still to start from. Give the scene a still (still: {model, prompt, takes}), from: the number of an earlier scene whose still is its first frame, or continues: the number of an earlier scene whose video it carries on from.`);
      let line = null;
      if (!nothing(v.line)) {
        const text = clean(typeof v.line === 'string' ? v.line : v.line.text).slice(0, 1000);
        if (text) {
          if (!(await lineAvailable(m))) throw new Error(`${at}: ${m.name} can't say a line: no workflow of it takes a sound file. ${state.models.filter(x => x.kind === 'video' && workflowsFor(x.id).some(f => f.maps?.audio)).map(x => x.name).join(', ') || 'MiniMax H3 i2v'} can: make this video there, or leave the line out.`);
          if (!voices.status) await loadVoices();
          const want = clean(typeof v.line === 'string' ? '' : v.line.voice);
          const kept = voices.list.map(x => x.name);
          const has = name => name && (shot.voice?.name.toLowerCase() === name.toLowerCase() || kept.some(k => k.toLowerCase() === name.toLowerCase()));
          const voiceName = want ? (has(want) ? want : null) : has(shot.voice?.name) ? shot.voice.name : has(saysVoice) ? saysVoice : null;
          if (!voiceName) throw new Error(want ? `${at}: there's no voice called “${want}”. The voices: ${[shot.voice?.name, ...kept].filter(Boolean).join(', ') || 'none yet'}; the list can make one (voice: {name, description}).` : `${at}: the line doesn't say whose voice (line.voice). Put a voice on the list (voice: {name, description}), or name a kept one: ${kept.join(', ') || 'none yet'}.`);
          line = { text, voice: voiceName };
        }
      }
      const flow = sceneFlow(m, { picture: Boolean(out.still) || from != null || continues != null, at, what: 'first frame' }); // a line picks its own (sound-taking) workflow at set_line
      out.video = { model: m.name, action, seconds, takes, renders, from, continues, line, workflow: flow.name };
    }
    if (!out.still && !out.video) {
      // A Brain now and then writes the join as a last "scene" with nothing in it ("Join all five in order"): that is
      // the join, not a scene, and the list isn't sent back for it.
      if (i === list.length - 1 && /\b(join|combine|stitch|one (film|video|clip))\b/i.test(`${label} ${clean(sc?.pick)}`)) { joinSaid = true; continue; }
      throw new Error(`${at} has neither a still nor a video.${/\b(join|combine|stitch)\b/i.test(label) ? " A join isn't a scene: take it off the scenes and set join: true." : ''}`);
    }
    shot.scenes.push(out);
  }
  shot.join = Boolean(join === true || join === 'true' || (join && typeof join === 'object')) || joinSaid;
  if (shot.join && shot.scenes.filter(s => s.video).length < 2) throw new Error('Joining needs at least two scenes with a video.');
  // The models the user names are the models: each one named in the request has to be on the list.
  const named = [];
  let rest = asked;
  for (const m of [...state.models].sort((a, b) => b.name.length - a.name.length)) {
    const at = rest.toLowerCase().indexOf(m.name.toLowerCase());
    if (at < 0) continue;
    named.push(m.name);
    rest = rest.slice(0, at) + rest.slice(at + m.name.length);
  }
  const unused = named.filter(n => !used.some(u => u.toLowerCase().startsWith(n.toLowerCase())));
  if (unused.length) throw new Error(`The request names ${unused.map(n => `“${n}”`).join(' and ')}, but the list never uses ${unused.length === 1 ? 'it' : 'them'}. The models the user names are the models: put each where the request says.`);
  return shot;
}

// The steps a shot list runs: one run per scene (plus the voice first and the join last). Every scene starts with
// its model and its picture (an earlier scene's still, or none: step 3 carries over otherwise), writes and renders
// its takes, picks its still (remembered by scene number), puts it in as the first frame, sets or clears the line,
// says what happens, and writes and renders the video.
function compileShots(shot) {
  const runs = [];
  if (shot.voice) runs.push({ label: `Voice: ${shot.voice.name}`, steps: [{ tool: 'make_voice', args: { name: shot.voice.name, description: shot.voice.description, ...(shot.voice.text ? { text: shot.voice.text } : {}) } }] });
  shot.scenes.forEach((sc, i) => {
    const n = i + 1;
    const steps = [];
    if (sc.still) {
      steps.push({ tool: 'set_model', args: { model: sc.still.model } });
      if (sc.still.workflow) steps.push({ tool: 'pick_workflow', args: { name: sc.still.workflow } });
      if (sc.still.person != null) steps.push({ tool: 'use_scene_still', args: { scene: sc.still.person, use: 'character', model: sc.still.model } });
      else if (sc.still.reference != null) steps.push({ tool: 'use_scene_still', args: { scene: sc.still.reference, use: 'reference', model: sc.still.model } });
      else steps.push({ tool: 'clear_image', args: {} });
      steps.push({ tool: 'set_theme', args: { text: sc.still.prompt } });
      steps.push({ tool: 'generate', args: { takes: sc.still.takes } });
      steps.push({ tool: 'render', args: { count: sc.still.renders } });
      steps.push({ tool: 'pick_still', args: { scene: n, for: sc.pick || sc.still.prompt, ...(sc.video ? { then: 'animate', model: sc.video.model } : {}) } });
    }
    if (sc.video) {
      if (!sc.still) {
        if (sc.video.from != null) steps.push({ tool: 'use_scene_still', args: { scene: sc.video.from, use: 'animate', model: sc.video.model } });
        else if (sc.video.continues != null) steps.push({ tool: 'use_scene_video_end', args: { scene: sc.video.continues, model: sc.video.model } });
        else steps.push({ tool: 'set_model', args: { model: sc.video.model } }, { tool: 'clear_image', args: {} });
      }
      if (sc.video.workflow) steps.push({ tool: 'pick_workflow', args: { name: sc.video.workflow } });
      steps.push({ tool: 'set_line', args: sc.video.line ? { text: sc.video.line.text, voice: sc.video.line.voice } : { text: '' } });
      steps.push({ tool: 'set_theme', args: { text: sc.video.action } });
      steps.push({ tool: 'generate', args: { takes: sc.video.takes, seconds: sc.video.seconds } });
      steps.push({ tool: 'render', args: { count: sc.video.renders } });
    }
    runs.push({ label: sc.label, scene: n, steps });
  });
  if (shot.join) runs.push({ label: 'Join the videos', steps: [{ tool: 'join_videos', args: { from: 'job', title: shot.title } }] });
  return runs;
}
function shotIntoJob(job) {
  job.runs = compileShots(job.shot);
  job.units = job.runs.map((r, run) => ({ label: r.label, image: null, run, status: 'pending', log: [], entries: [] }));
  job.picks = {};
}

// About how long a shot list renders here, going by the last renders on each of its models (Saved prompts): seconds
// per render for a picture; for a video, seconds per second of clip when the renders say their length (a 10 s clip
// takes about twice a 5 s one), else per render. A model nothing has rendered on here yet isn't counted: the line says so.
function renderPace(modelId) {
  const rs = [];
  for (const e of state.history) if (e.modelId === modelId && !e.joined) for (const v of e.variations || []) for (const r of v.renders || []) if (r.secs > 0) rs.push(r);
  if (!rs.length) return null;
  const last = rs.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 8);
  const avg = xs => xs.reduce((a, x) => a + x, 0) / xs.length;
  const length = r => (r.files?.some(f => f.kind === 'video') ? Number.parseFloat(r.duration) || 0 : 0);
  const timed = last.filter(r => length(r) > 0);
  return { perRender: avg(last.map(r => r.secs)), perSecond: timed.length ? avg(timed.map(r => r.secs / length(r))) : null };
}
function shotEstimate(shot) {
  let seconds = 0;
  let counted = 0;
  const missing = new Set();
  const add = (name, renders, length) => {
    const m = name && state.models.find(x => x.name === name);
    const pace = m && renderPace(m.id);
    if (!pace) { if (m) missing.add(m.name); return; }
    seconds += renders * (pace.perSecond && length ? pace.perSecond * length : pace.perRender);
    counted++;
  };
  for (const sc of shot.scenes || []) {
    if (sc.still?.model) add(sc.still.model, (sc.still.takes || 1) * (sc.still.renders || 1), 0);
    if (sc.video?.model) add(sc.video.model, (sc.video.takes || 1) * (sc.video.renders || 1), sc.video.seconds || 0);
  }
  return { seconds, counted, missing: [...missing] };
}
const spanWords = s => {
  let m = Math.round(s / 60);
  if (m < 1) return 'under a minute';
  if (m >= 10) m = Math.round(m / 5) * 5; // an estimate: no false precision
  if (m < 60) return `about ${m} minute${m === 1 ? '' : 's'}`;
  return `about ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
function shotTimeText(shot) {
  const { seconds, counted, missing } = shotEstimate(shot);
  if (!counted) return `No estimate of how long it takes yet: nothing has rendered here on ${missing.length ? missing.join(' or ') : 'its models'}.`;
  const span = spanWords(seconds);
  return `${span[0].toUpperCase()}${span.slice(1)} of rendering on this computer, going by your last renders${missing.length ? `; not counting ${missing.join(' and ')}, nothing has rendered on ${missing.length === 1 ? 'it' : 'them'} here yet` : ''}.`;
}

// The form the user checks before a shot list runs (🗂 Jobs). Plain fields, one per slot; Run reads them back.
function shotFormHtml(job) {
  const s = job.shot;
  const opt = (list, v, none) => `<option value="">${esc(none)}</option>${list.map(x => `<option value="${esc(x)}"${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('')}`;
  const earlierWords = (n, v, none) => `<option value="">${esc(none)}</option>${s.scenes.slice(0, n - 1).map((x, k) => (x.still ? `<option value="${k + 1}"${v === k + 1 ? ' selected' : ''}>Scene ${k + 1}'s still</option>` : '')).join('')}`;
  const voicesOpt = v => opt([...(s.voice ? [s.voice.name] : []), ...voices.list.map(x => x.name).filter(x => x !== s.voice?.name)], v || '', 'The list\'s voice');
  // Where a video starts: this scene's best still, an earlier scene's still, or where an earlier scene's video ends.
  const starts = (n, from, continues) => `<option value="">This scene's best still</option>${s.scenes.slice(0, n - 1).map((x, k) => `${x.still ? `<option value="${k + 1}"${from === k + 1 ? ' selected' : ''}>Scene ${k + 1}'s still</option>` : ''}${x.video ? `<option value="end:${k + 1}"${continues === k + 1 ? ' selected' : ''}>Where scene ${k + 1}'s video ends</option>` : ''}`).join('')}`;
  const scene = (sc, i) => {
    const n = i + 1;
    return `<li class="shot-scene" data-scene="${n}">
      <div class="shot-scene-head"><h3>Scene ${n}</h3><label class="field grow"><span>Label</span><input name="label" value="${esc(sc.label)}" maxlength="80"></label>${s.scenes.length > 1 ? `<button type="button" class="btn small" data-shot="remove" title="Take this scene off the list">✕ Remove</button>` : ''}</div>
      <fieldset class="shot-still"><legend>Still</legend>
        <label class="field"><span>Model</span><select name="still.model">${opt(imageModels().map(m => m.name), sc.still?.model || '', 'No still of its own')}</select></label>
        <label class="field grow"><span>What's in the picture</span><textarea name="still.prompt" rows="2">${esc(sc.still?.prompt || '')}</textarea></label>
        <label class="field narrow"><span>Takes</span><input type="number" name="still.takes" min="1" max="${SHOT_MAX.takes}" value="${sc.still?.takes ?? 4}"></label>
        <label class="field narrow"><span>Renders of each</span><input type="number" name="still.renders" min="1" max="${SHOT_MAX.renders}" value="${sc.still?.renders ?? 1}"></label>
        <label class="field"><span>Same person as</span><select name="still.person">${earlierWords(n, sc.still?.person, 'nobody in particular')}</select></label>
        <label class="field grow"><span>Pick the best for</span><input name="pick" value="${esc(sc.pick || '')}" placeholder="what makes a still the best; the prompt otherwise"></label>
      </fieldset>
      <fieldset class="shot-video"><legend>Video</legend>
        <label class="field"><span>Model</span><select name="video.model">${opt(videoModels().map(m => m.name), sc.video?.model || '', 'No video')}</select></label>
        <label class="field"><span>First frame</span><select name="video.from">${starts(n, sc.video?.from, sc.video?.continues)}</select></label>
        <label class="field grow"><span>What happens</span><textarea name="video.action" rows="2">${esc(sc.video?.action || '')}</textarea></label>
        <label class="field narrow"><span>Seconds</span><input type="number" name="video.seconds" min="1" max="${SHOT_MAX.seconds}" value="${sc.video?.seconds ?? ''}"></label>
        <label class="field narrow"><span>Takes</span><input type="number" name="video.takes" min="1" max="${SHOT_MAX.videoTakes}" value="${sc.video?.takes ?? 1}"></label>
        <label class="field narrow"><span>Renders of each</span><input type="number" name="video.renders" min="1" max="${SHOT_MAX.renders}" value="${sc.video?.renders ?? 1}"></label>
        <label class="field grow"><span>Spoken line</span><textarea name="video.line.text" rows="2" placeholder="only on a model that takes a sound file, like MiniMax H3 i2v">${esc(sc.video?.line?.text || '')}</textarea></label>
        <label class="field"><span>Said by</span><select name="video.line.voice">${voicesOpt(sc.video?.line?.voice)}</select></label>
      </fieldset>
    </li>`;
  };
  return `<form class="shot-form" data-shot novalidate>
    <p class="hint">Check the list, change what you like, then press ▶ Run. Nothing runs until you do.</p>
    <label class="field"><span>Title</span><input name="title" value="${esc(s.title)}" maxlength="80"></label>
    <fieldset class="shot-voice"><legend>Voice to make first</legend>
      <label class="field narrow"><span>Name</span><input name="voice.name" value="${esc(s.voice?.name || '')}" placeholder="none"></label>
      <label class="field grow"><span>Sounds like</span><input name="voice.description" value="${esc(s.voice?.description || '')}" placeholder="age, warmth, accent, pace, mood"></label>
    </fieldset>
    <ol class="shot-scenes">${s.scenes.map(scene).join('')}</ol>
    <div class="job-acts"><button type="button" class="btn small" data-shot="add">＋ Add a scene</button><label class="check"><input type="checkbox" name="join"${s.join ? ' checked' : ''}> Join the videos into one at the end</label></div>
    <p class="shot-time small">${esc(shotTimeText(s))}</p>
    <div class="job-acts"><button type="button" class="btn primary" data-job="run">▶ Run</button><button type="button" class="btn danger" data-job="remove">🗑 Discard</button></div>
  </form>`;
}
// The form read back into the shape checkShots takes (names as the Brain gives them).
function readShotForm(form) {
  const val = (root, name) => root.querySelector(`[name="${name}"]`)?.value ?? '';
  return {
    title: val(form, 'title'),
    voice: val(form, 'voice.name') ? { name: val(form, 'voice.name'), description: val(form, 'voice.description') } : null,
    scenes: $$('.shot-scene', form).map(el => ({
      label: val(el, 'label'),
      pick: val(el, 'pick'),
      still: val(el, 'still.model') ? { model: val(el, 'still.model'), prompt: val(el, 'still.prompt'), takes: val(el, 'still.takes'), renders: val(el, 'still.renders'), person: val(el, 'still.person') || null } : null,
      video: val(el, 'video.model') ? { model: val(el, 'video.model'), action: val(el, 'video.action'), seconds: val(el, 'video.seconds'), takes: val(el, 'video.takes'), renders: val(el, 'video.renders'), from: /^end:/.test(val(el, 'video.from')) ? null : val(el, 'video.from') || null, continues: /^end:/.test(val(el, 'video.from')) ? val(el, 'video.from').slice(4) : null, line: val(el, 'video.line.text').trim() ? { text: val(el, 'video.line.text'), voice: val(el, 'video.line.voice') } : null } : null,
    })),
    join: form.querySelector('[name="join"]')?.checked || false,
  };
}
// Run (or re-shape) a draft from its form: the same checks the Brain's list went through, then the steps.
async function runShotForm(job, el, { then = 'run' } = {}) {
  const form = $('form[data-shot]', el);
  if (!form) return;
  let shot;
  try {
    shot = await checkShots(readShotForm(form), job.request);
  } catch (err) {
    return toast(friendly(err), true);
  }
  job.shot = shot;
  job.title = shot.title;
  shotIntoJob(job);
  if (then === 'run') {
    job.status = 'queued';
    job.why = '';
  }
  await saveJob(job);
  $('form[data-shot]', el)?.remove(); // drawn afresh from the saved list
  renderJobsList();
  drawJobs();
  if (then === 'run') runJobs();
}

// Boot: a job that was running when the page went away stops at the item it was on (marked to check).
async function loadJobs() {
  const list = await api('/api/jobs').catch(() => null);
  if (!list) return;
  jobs.list = list.map(j => (jobs.current?.id === j.id ? jobs.current : j));
  const stale = jobs.list.filter(j => j.status === 'running' && j !== jobs.current && Date.now() - (j.beat || 0) > 45e3);
  for (const j of stale) {
    for (const u of j.units) if (u.status === 'running') Object.assign(u, { status: 'skipped', error: 'Interrupted: the page was reloaded or closed while this ran. Check what it made, or retry it.', endedAt: new Date().toISOString() });
    j.status = 'paused';
    j.why = 'The page was reloaded or closed while this job ran.';
    saveJob(j);
    toast(`🗂 The job “${j.title}” was interrupted`, false, { label: 'Resume', run: () => jobAction(j, 'resume') });
  }
  // Running in another tab (or the reload was seconds ago): look again once its heartbeat should have come.
  if (jobs.list.some(j => j.status === 'running' && j !== jobs.current)) setTimeout(loadJobs, 50e3);
  drawJobs();
  if (jobs.list.some(j => j.status === 'queued')) runJobs();
}

// One job at a time, oldest first.
async function runJobs() {
  if (jobs.current) return;
  for (;;) {
    const job = jobs.list.filter(j => j.status === 'queued').at(-1);
    if (!job) break;
    jobs.current = job;
    jobs.pause = jobs.cancel = false;
    job.status = 'running';
    job.why = '';
    const beat = setInterval(() => saveJob(job), 15e3);
    try {
      await runJob(job);
    } finally {
      clearInterval(beat);
      jobs.current = jobs.unit = null;
      jobs.pause = jobs.cancel = false;
      await saveJob(job);
      drawJobs();
    }
    if (job.status === 'done') {
      const c = jobCounts(job);
      toast(`🗂 Job “${job.title}” done: ${c.done} made${c.skipped ? `, ${c.skipped} skipped` : ''}`, Boolean(c.skipped), { label: 'See the log', run: () => openJobs(job.id) });
    }
  }
}

async function runJob(job) {
  let lastError = '';
  let sameErrors = 0;
  for (;;) {
    if (jobs.cancel || jobs.pause) {
      job.status = 'paused';
      job.why = jobs.cancel ? 'Stopped by you.' : 'Paused by you.';
      return;
    }
    const u = job.units.find(x => x.status === 'pending');
    if (!u) { job.status = 'done'; job.endedAt = new Date().toISOString(); return; }
    Object.assign(u, { status: 'running', error: '', log: [], startedAt: new Date().toISOString() });
    jobs.unit = u;
    saveJob(job);
    drawJobs();
    try {
      if (u.image) await jobStep(job, u, 'use_image', { path: u.image.path });
      for (const st of job.runs[u.run]?.steps || []) await jobStep(job, u, st.tool, st.args);
      u.status = 'done';
      sameErrors = 0;
    } catch (err) {
      u.status = 'skipped';
      u.error = jobs.cancel ? 'Stopped by you.' : friendly(err);
      // The same failure three times in a row is something to fix (LM Studio down, ComfyUI off…), not to skip past.
      sameErrors = u.error === lastError ? sameErrors + 1 : 1;
      lastError = u.error;
      if (sameErrors >= 3 && !jobs.cancel) {
        u.endedAt = new Date().toISOString();
        job.status = 'paused';
        job.why = `The last 3 items failed the same way: ${u.error} Fix that, then Resume (and Retry the skipped ones).`;
        toast(`🗂 Job “${job.title}” paused: the same problem 3 times`, true, { label: 'See why', run: () => openJobs(job.id) });
        return;
      }
    }
    jobs.unit = null;
    u.endedAt = new Date().toISOString();
    saveJob(job);
    drawJobs();
  }
}

async function jobStep(job, u, tool, args) {
  // Waits while Create is busy with something else (you, or the assistant, may be generating, or have a line).
  while (lineBusy()) {
    if (jobs.cancel) throw new Error('Stopped by you.');
    await new Promise(r => setTimeout(r, 1000));
  }
  if (jobs.cancel) throw new Error('Stopped by you.');
  u.now = tool;
  drawJobs();
  quietNav = true;
  try {
    const r = await TOOL_IMPL[tool]({ ...(args || {}) });
    u.log.push({ tool, text: r.summary || 'Done' });
    if (['generate', 'refine_take', 'render'].includes(tool) && state.entry?.id && !u.entries.includes(state.entry.id)) u.entries.push(state.entry.id);
  } catch (err) {
    u.log.push({ tool, error: friendly(err) });
    throw err;
  } finally {
    quietNav = false;
    u.now = null;
  }
}

function jobAction(job, action) {
  job = jobs.list.find(j => j.id === job.id) || job; // the list may have been reloaded since
  const mine = jobs.current === job;
  if (action === 'pause') {
    if (!mine) throw new Error('That job isn\'t running.');
    jobs.pause = true;
  } else if (action === 'stop') {
    if (!mine) throw new Error('That job isn\'t running.');
    jobs.cancel = true;
    stop(); // whatever is being written
    // And its renders: the ones of what this item made, and of what's on Create (the job put it there).
    const u = job.units.find(x => x.status === 'running');
    const ids = new Set([...(u?.entries || []), state.entry?.id].filter(Boolean));
    api('/api/renders').then(list => list.filter(j => ids.has(j.historyId)).forEach(j => api(`/api/runs/${j.runId}/cancel`, { method: 'POST' }).catch(() => {}))).catch(() => {});
  } else if (action === 'resume' || action === 'retry') {
    if (action === 'retry') {
      const skipped = job.units.filter(u => u.status === 'skipped');
      if (!skipped.length) throw new Error('Nothing was skipped.');
      for (const u of skipped) Object.assign(u, { status: 'pending', error: '', log: [] });
    }
    if (mine) return drawJobs();
    if (!job.units.some(u => u.status === 'pending')) throw new Error('That job has nothing left to do.');
    job.status = 'queued';
    job.why = '';
    saveJob(job);
    runJobs();
  }
  drawJobs();
}

// The pill (top bar) shows while a job is on, or has a log you haven't seen; the strip on Create while one runs.
function drawJobs() {
  const active = jobs.list.filter(j => j.status !== 'done');
  const unseen = jobs.list.filter(j => j.status === 'done' && !j.seen);
  const btn = $('#jobsBtn');
  btn.hidden = !active.length && !unseen.length;
  const run = jobs.current;
  const c = run && jobCounts(run);
  const drafts = active.filter(j => j.status === 'draft').length;
  $('#jobsCount').textContent = run ? `${c.done + c.skipped}/${c.total}` : drafts ? '✎' : active.length ? '⏸' : '✓';
  btn.classList.toggle('on', Boolean(run));
  btn.setAttribute('aria-label', run ? `Job running: ${c.done + c.skipped} of ${c.total}. Show jobs` : drafts ? `${drafts === 1 ? 'A shot list is' : `${drafts} shot lists are`} waiting for you to check. Show jobs` : 'Show jobs');
  $('#asJobs').hidden = !jobs.list.length;
  const bar = $('#jobBar');
  bar.hidden = !run;
  if (run) {
    const u = run.units.find(x => x.status === 'running');
    bar.innerHTML = `<span aria-hidden="true">🗂</span><span class="jb-text">The job <b>${esc(run.title)}</b> is using this page: item ${Math.min(c.total, c.done + c.skipped + 1)} of ${c.total}${u ? ` (${esc(u.label)}${u.now ? `, ${esc(u.now.replace(/_/g, ' '))}` : ''})` : ''}. Changes you make here go into it.</span>
      <button type="button" class="btn small" data-jb="show">Watch</button><button type="button" class="btn small" data-jb="pause"${jobs.pause ? ' disabled' : ''}>${jobs.pause ? 'Pausing after this one…' : '⏸ Pause'}</button>`;
  }
  if (isView('jobs')) renderJobsList();
}

function jobUnitHtml(job, u, n) {
  const last = u.error || (u.status === 'running' ? (u.now ? `${u.now.replace(/_/g, ' ')}…` : 'Starting…') : u.log.map(l => l.text).join(' · '));
  const thumb = u.image ? `<button type="button" class="ju-thumb" data-ju="view" data-n="${n}" title="Look at ${esc(u.image.name)}"><img src="/api/folder/image?path=${encodeURIComponent(u.image.path)}" alt="" loading="lazy"></button>` : '';
  return `<li class="ju s-${u.status}"><span class="ju-ico" aria-hidden="true">${JOB_ICON[u.status]}</span>${thumb}
    <div class="ju-main"><b>${esc(u.label)}</b>${last ? `<span>${esc(last)}</span>` : ''}</div>
    ${u.entries.length ? `<div class="ju-acts"><button type="button" class="btn small" data-ju="renders" data-n="${n}" title="See what it rendered">👁 View</button><button type="button" class="btn small" data-ju="open" data-n="${n}" title="Open it on Create">↗ Open</button></div>` : ''}</li>`;
}

// Redraws in place: only the log rows that changed are replaced, so pictures don't reload at every step.
function renderJobsList() {
  const box = $('#jobsList');
  if (!jobs.list.length) {
    box.innerHTML = '<p class="muted">No jobs yet. Ask the assistant for something long, for example “use the pictures in ~/Pictures/ABC: 2 takes each, the first at low temperature, the second at high. Skip any problems and log them.”</p>';
    return;
  }
  $$(':scope > :not(.job)', box).forEach(el => el.remove());
  const ids = new Set(jobs.list.map(j => j.id));
  $$('.job', box).forEach(el => { if (!ids.has(el.dataset.id)) el.remove(); });
  jobs.list.forEach((job, i) => {
    let el = $(`.job[data-id="${CSS.escape(job.id)}"]`, box);
    if (!el) {
      el = document.createElement('section');
      el.className = 'job';
      el.dataset.id = job.id;
      el.innerHTML = `<div class="job-top"></div><details data-job-log${jobs.open.has(job.id) ? ' open' : ''}><summary></summary><label class="job-only" hidden><input type="checkbox" data-job="only"> Only the skipped ones</label><ol class="job-log"></ol></details>`;
    }
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    const c = jobCounts(job);
    const mine = jobs.current === job;
    const pct = c.total ? Math.round(((c.done + c.skipped) / c.total) * 100) : 0;
    const log = $('details[data-job-log]', el);
    if (job.status === 'draft' && job.shot) { // the form the user checks: drawn once, so their edits stay while other jobs redraw
      el.className = 'job s-draft';
      log.hidden = true;
      if ($('form[data-shot]', el)) return;
      $('.job-top', el).innerHTML = `<div class="job-head"><b>${esc(job.title)}</b><span class="job-chip">${esc(JOB_STATUS.draft)}</span><span class="spacer"></span><span class="muted small">${esc(timeAgo(job.createdAt))}</span></div>
        ${job.request ? `<p class="job-req">“${esc(job.request)}”</p>` : ''}${shotFormHtml(job)}`;
      if (!state.history.length && !jobs.historyAsked) { // the time line goes by past renders, loaded with History or 🎞 Your renders otherwise
        jobs.historyAsked = true;
        api('/api/history').then(h => { state.history = h; $$('.job.s-draft form[data-shot]').forEach(f => { $('.shot-time', f).textContent = shotTimeText(looseShot(readShotForm(f))); }); }).catch(() => {});
      }
      return;
    }
    log.hidden = false;
    const acts = [
      mine && `<button type="button" class="btn small" data-job="pause"${jobs.pause ? ' disabled' : ''}>${jobs.pause ? 'Pausing…' : '⏸ Pause'}</button>`,
      mine && '<button type="button" class="btn small danger" data-job="stop">■ Stop now</button>',
      !mine && job.status !== 'running' && c.left > 0 && `<button type="button" class="btn small primary" data-job="resume"${job.status === 'queued' ? ' disabled' : ''}>${job.status === 'queued' ? 'Waiting to start…' : '▶ Resume'}</button>`,
      c.skipped > 0 && job.status !== 'running' && `<button type="button" class="btn small" data-job="retry" title="Try the skipped items again">↻ Retry ${c.skipped} skipped</button>`,
      !mine && job.status !== 'running' && '<button type="button" class="btn small danger" data-job="remove" title="Remove this job and its log (what it made stays in Saved prompts)">🗑 Remove</button>',
    ].filter(Boolean).join('');
    el.className = `job s-${job.status}`;
    $('.job-top', el).innerHTML = `<div class="job-head"><b>${esc(job.title)}</b><span class="job-chip">${job.status === 'running' && !mine ? 'running in another tab' : esc(JOB_STATUS[job.status])}</span><span class="spacer"></span><span class="muted small">${esc(timeAgo(job.createdAt))}</span></div>
      ${job.request ? `<p class="job-req">“${esc(job.request)}”</p>` : ''}
      <div class="job-progress" role="progressbar" aria-label="Progress" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
      <p class="small">${c.done} done${c.skipped ? ` · <b class="job-skips">${c.skipped} skipped</b>` : ''}${c.left ? ` · ${c.left} to go` : ''}${job.folder ? ` · 📁 ${esc(job.folder.shown)}` : ''}</p>
      ${job.why ? `<p class="warn-line">${esc(job.why)}</p>` : ''}
      ${acts ? `<div class="job-acts">${acts}</div>` : ''}`;
    $('summary', el).textContent = `Log: ${c.total} item${c.total === 1 ? '' : 's'}`;
    const only = jobs.onlySkipped.has(job.id) && c.skipped > 0;
    $('.job-only', el).hidden = !c.skipped;
    $('.job-only input', el).checked = only;
    const ol = $('.job-log', el);
    const rows = job.units.map((u, n) => [u, n]).filter(([u]) => !only || u.status === 'skipped');
    while (ol.children.length > rows.length) ol.lastElementChild.remove();
    rows.forEach(([u, n], k) => {
      const html = jobUnitHtml(job, u, n);
      const li = ol.children[k];
      if (li?._html === html) return;
      const tpl = document.createElement('template');
      tpl.innerHTML = html.trim();
      const fresh = tpl.content.firstElementChild;
      fresh._html = html;
      if (li) li.replaceWith(fresh); else ol.append(fresh);
    });
  });
}

function openJobs(id) {
  if (id) jobs.open.add(id);
  else if (jobs.list[0]) jobs.open.add(jobs.list[0].id);
  for (const j of jobs.list) if (j.status === 'done' && !j.seen) { j.seen = true; saveJob(j); }
  showView('jobs', { byUser: true });
  renderJobsList();
  drawJobs();
  if (id) $(`.job[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

// What a job item made, as lightbox items.
async function jobItems(u) {
  const out = [];
  for (const id of u.entries) {
    const e = await api(`/api/history/${id}`).catch(() => null);
    if (e) e.variations.forEach((v, index) => (v.renders || []).slice().reverse().forEach(r => r.files.forEach(f => out.push({ entry: e, index, render: r, file: f }))));
  }
  return out;
}

$('#jobsBtn').addEventListener('click', () => openJobs());
$('#asJobs').addEventListener('click', () => openJobs());
$('#jobAsk').addEventListener('click', () => openAssistant(true, { focus: true }));
$('#jobsAsk').checked = saved.get('jobsAsk', true);
$('#jobsAsk').addEventListener('change', e => saved.set('jobsAsk', e.target.checked));
$('#jobBar').addEventListener('click', e => {
  const b = e.target.closest('[data-jb]');
  if (!b || !jobs.current) return;
  if (b.dataset.jb === 'show') openJobs(jobs.current.id);
  else jobAction(jobs.current, 'pause');
});
$('#jobsList').addEventListener('toggle', e => {
  const d = e.target.closest?.('[data-job-log]');
  const id = d?.closest('.job')?.dataset.id;
  if (id) { if (d.open) jobs.open.add(id); else jobs.open.delete(id); }
}, true);
$('#jobsList').addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.closest('.ju-thumb')?.classList.add('broken'); }, true);
$('#jobsList').addEventListener('change', e => {
  if (e.target.dataset.job !== 'only') return;
  const id = e.target.closest('.job').dataset.id;
  if (e.target.checked) jobs.onlySkipped.add(id); else jobs.onlySkipped.delete(id);
  renderJobsList();
});
// The time line follows the form as the user changes takes, renders, seconds or models.
$('#jobsList').addEventListener('input', e => {
  const form = e.target.closest('form[data-shot]');
  if (form) $('.shot-time', form).textContent = shotTimeText(looseShot(readShotForm(form)));
});
// A draft's form, reshaped without the checks (a scene added or taken off), so the user can go on filling it in.
function looseShot(raw) {
  const n = v => (v == null || v === '' ? null : Number(v));
  return { title: raw.title, voice: raw.voice, join: raw.join, scenes: raw.scenes.map(sc => ({ label: sc.label, pick: sc.pick, still: sc.still && { ...sc.still, takes: n(sc.still.takes), renders: n(sc.still.renders), person: n(sc.still.person) }, video: sc.video && { ...sc.video, seconds: n(sc.video.seconds), takes: n(sc.video.takes), renders: n(sc.video.renders), from: n(sc.video.from), continues: n(sc.video.continues) } })) };
}
$('#jobsList').addEventListener('click', async e => {
  const b = e.target.closest('[data-job], [data-ju], [data-shot]');
  if (!b || b.dataset.job === 'only') return;
  const el = b.closest('.job');
  const job = jobs.list.find(j => j.id === el.dataset.id);
  if (!job) return;
  if (b.dataset.job === 'run') return runShotForm(job, el);
  if (b.dataset.shot) {
    const form = $('form[data-shot]', el);
    const shot = looseShot(readShotForm(form));
    if (b.dataset.shot === 'add') shot.scenes.push({ label: `Scene ${shot.scenes.length + 1}`, pick: '', still: null, video: null });
    else shot.scenes.splice(Number(b.closest('.shot-scene').dataset.scene) - 1, 1);
    job.shot = shot;
    job.title = shot.title || job.title;
    saveJob(job);
    form.remove();
    return renderJobsList();
  }
  if (b.dataset.job === 'remove') {
    return confirmClick(b, 'Sure?', async () => {
      await api(`/api/jobs/${job.id}`, { method: 'DELETE' }).catch(err => toast(friendly(err), true));
      jobs.list = jobs.list.filter(j => j !== job);
      drawJobs();
      renderJobsList();
    });
  }
  if (b.dataset.job) {
    try { jobAction(job, b.dataset.job); } catch (err) { toast(err.message, true); }
    return renderJobsList();
  }
  const u = job.units[Number(b.dataset.n)];
  if (!u) return;
  if (b.dataset.ju === 'view') return openImageView(`/api/folder/image?path=${encodeURIComponent(u.image.path)}`);
  if (b.dataset.ju === 'open') {
    if (jobs.current) return toast('The job is using Create right now. Pause it first, or use 👁 View.', true);
    const entry = await api(`/api/history/${u.entries.at(-1)}`).catch(() => null);
    if (!entry) return toast('That one is no longer in Saved prompts.', true);
    return openEntry(entry);
  }
  const items = await jobItems(u);
  if (!items.length) return toast(`${u.label} wrote ${u.entries.length > 1 ? 'prompts' : 'a prompt'} but has no renders. Use ↗ Open to read ${u.entries.length > 1 ? 'them' : 'it'}.`);
  openLightbox(items, 0, { fromGallery: true });
});

// Optional controls have their own roomy surface; they never extend the setup column.
function showCreateOptionsTab(name, focus = false) {
  const tabs = $$('#createOptions [data-tune-tab]');
  if (!tabs.some(b => b.dataset.tuneTab === name && !b.hidden)) name = 'render';
  tabs.forEach(b => {
    const selected = b.dataset.tuneTab === name;
    b.setAttribute('aria-selected', String(selected));
    b.tabIndex = selected ? 0 : -1;
    if (selected && focus) b.focus();
  });
  $$('#createOptions [data-tune-pane]').forEach(p => { p.hidden = p.dataset.tunePane !== name; });
  $('#settingsStep').scrollTop = 0;
}
$('#openCreateOptions').addEventListener('click', () => {
  setCreateWorkspace('create'); // Keep the dialog's form visible if the window becomes narrow.
  $('#createOptions').showModal();
});
$('#createOptions').addEventListener('close', () => {
  if ($('#toast')?.parentElement === $('#createOptions')) document.body.append($('#toast'));
});
for (const id of ['closeCreateOptions', 'doneCreateOptions']) $(`#${id}`).addEventListener('click', () => $('#createOptions').close());
$('#createOptions').addEventListener('click', e => {
  const tab = e.target.closest('[data-tune-tab]');
  if (tab) showCreateOptionsTab(tab.dataset.tuneTab);
  if (e.target.closest('a[data-studio-go]')) $('#createOptions').close();
});
$('.tune-tabs').addEventListener('keydown', e => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const tabs = $$('.tune-tabs [role=tab]').filter(b => !b.hidden);
  const index = tabs.indexOf(document.activeElement);
  if (index < 0) return;
  e.preventDefault();
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  showCreateOptionsTab(tabs[next].dataset.tuneTab, true);
});

// ---------- collapsible panels ----------
// Anything with data-panel="key" folds down to its header plus a one-line summary, by its ▾ button or a click on
// the header. Remembered per panel (takes aren't: they come and go). data-default="collapsed" starts folded.

const panelState = saved.get('panels', {});
const shorten = (s, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const PANEL_SUMMARY = {
  'create-model': () => { const m = currentModel(); return m ? `${m.kind === 'video' ? '🎬' : '📷'} ${m.name}` : ''; },
  'create-theme': () => [`${state.manual ? '✍️ ' : ''}${shorten($('#theme').value.trim()) || 'Nothing yet'}`, !state.manual && state.look && lookWord(state.look)].filter(Boolean).join(' · '),
  'create-image': () => {
    const img = state.image ? `🖼️ Image attached${state.manual ? '' : ` · ${effectiveRole()}`}` : 'No image';
    if (!currentModel()?.motionVideo && !chainNeedsVideo()) return img;
    const bg = !$('#wfpBackground').hidden && activeFlow()?.background;
    return `${state.image ? '🧍 Character attached' : 'No character'} · ${state.video ? `🕺 Motion video${state.video.seconds ? ` ${secsLabel(state.video.seconds)}` : ''}` : 'no motion video'}${bg ? ` · 🏞️ background from your ${bg.value}` : ''}`;
  },
  'create-dials': () => [
    !$('#aspectField').hidden && $('#aspect').value, !$('#resolutionField').hidden && $('#resolution').value,
    durationValue(),
    ...(state.manual ? [!$('#takesField').hidden && `×${state.manualRenders}`] : [`${state.variations} take${state.variations > 1 ? 's' : ''}`]),
  ].filter(Boolean).join(' · '),
  'create-render': () => (workflowsFor(state.modelId).length ? `${activeFlow()?.name || ''}${$('#wfpAuto').checked && !state.manual ? ` · ⚡ auto-render${state.chain.renders > 1 ? ` ×${state.chain.renders}` : ''}` : ''}` : 'No workflow yet'),
  'create-render-adv': () => [
    !$('#wfpSeed').hidden && ({ random: 'Seed: new each render', fixed: 'Seed: the same each render', increment: 'Seed: one higher each render', decrement: 'Seed: one lower each render' }[activeFlow()?.seed?.mode] || 'Seed'),
    // (Counted from the workflow, not from the rows on screen, which arrive a moment later.)
    `🧬 ${activeFlow() ? loraCount(activeFlow()) : 0} LoRA${activeFlow() && loraCount(activeFlow()) === 1 ? '' : 's'} on`,
  ].filter(Boolean).join(' · '),
  'create-render-batch': () => {
    const l = pickedBatches();
    return !batches().length ? 'No batches yet' : l.length > 1 ? `🎞 All ${l.length} batches, in order` : l.length ? `🎞 ${l[0].name} · ${batchLine(l[0])}` : `Off · ${batches().length} saved`;
  },
  'create-settings': () => [PANEL_SUMMARY['create-render'](), PANEL_SUMMARY['create-chain']()].filter(Boolean).join(' · '),
  'create-chain': () => [
    `${$('#lengthSeg .active')?.textContent.toLowerCase() || ''} length`, imaginationWord(Number($('#temperature').value)),
    state.chain?.steps?.length ? `⛓ ${state.chain.steps.length} more step${state.chain.steps.length > 1 ? 's' : ''}` : 'no more steps',
  ].filter(Boolean).join(' · '),
  take: el => shorten(($('.prompt-text', el)?.value || '').replace(/\s+/g, ' ').trim(), 140),
  'set-services': () => state.services ? `LM Studio ${state.services.lms.running ? 'on' : 'off'} · ComfyUI ${state.services.comfy.running ? 'on' : 'off'}` : '',
  'set-lmstudio': () => $('#sUrl').value,
  'set-cloud': () => (state.providers?.length ? state.providers.map(p => `☁️ ${p.name}`).join(' · ') : 'None: local Brains only'),
  'set-comfy': () => $('#sComfyUrl').value,
  'set-thinking': () => `Thinking ${THINKING_LABELS[$('#sThinking').value] || ''} · max ${$('#sMax').value} tokens`,
  'models-workflows': () => { const n = workflowsFor(state.editId).length; return `${n} workflow${n === 1 ? '' : 's'}`; },
  'models-form': () => `${$('#mKind').value === 'video' ? '🎬' : '📷'} ${$('#mName').value || 'New model'}`,
  'model-basics': () => [$('#mName').value, $('#mKind').value, $('#mDesc').value].filter(Boolean).join(' · '),
  'model-instructions': () => { const t = $('#mInstr').value.trim(); return t ? `${(t.match(/\S+/g) || []).length} words · ${(t.match(/^#{1,3} .*/gm) || []).length} sections` : 'Empty: the Brain writes without a guide'; },
  'model-examples': () => { const n = $$('#examplesList textarea').filter(t => t.value.trim()).length; return n ? `${n} example${n > 1 ? 's' : ''}` : 'None yet'; },
  'model-sizes': () => [$('#mAspects').value, $('#mRes').value, $('#mKind').value === 'video' && $('#mDur').value].filter(Boolean).join(' · ') || 'None set',
  'model-sources': () => { const n = $('#mSources').value.split('\n').filter(x => x.trim()).length; return n ? `${n} source${n > 1 ? 's' : ''}` : 'None'; },
  'models-defaults': () => [$('#dAspect').value, $('#dRes').value, $('#dLen').value, $('#dTemp').value && `temp ${$('#dTemp').value}`].filter(Boolean).join(' · '),
  'set-master': () => $('#sMaster').value.trim() === (state.settings?.defaultMasterPrompt || '').trim() ? 'Default' : 'Customized',
  'set-assistant': () => ($('#sComputer').checked ? '💻 Can use this computer' : 'Only Prompt Maker'),
  'models-lengths': () => [$('#lShort').value, $('#lMed').value, $('#lLong').value].filter(Boolean).join(' · '),
};

function decoratePanel(el) {
  if (el._sum || el.hasAttribute('data-fixed')) return;
  const head = el.querySelector(':scope > .step-head, :scope > .panel-head, :scope > .take-head, :scope > .wf-head, :scope > .form-head, :scope > h2, :scope > legend');
  if (!head) return;
  head.classList.add('panel-toggle');
  el._btn = Object.assign(document.createElement('button'), { type: 'button', className: 'collapse-btn' });
  el._name = (head.querySelector('h2, h3, b, legend') || head).textContent.replace(/\s+/g, ' ').trim(); // so its button says "Expand Batch", not just "Expand"
  (head.querySelector(':scope > .head-actions, :scope > .take-actions, :scope > .form-actions') || head).append(el._btn); // with the header's buttons, so it never wraps alone
  el._sum = Object.assign(document.createElement('p'), { className: 'panel-summary' });
  head.after(el._sum);
  const key = el.dataset.panel;
  setPanel(el, key in panelState ? panelState[key] : el.dataset.default === 'collapsed', false);
}

function setPanel(el, collapsed, remember = true) {
  el.classList.toggle('collapsed', collapsed);
  el._btn.setAttribute('aria-expanded', String(!collapsed));
  el._btn.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'}${el._name ? ` ${el._name}` : ''}`);
  el._btn.title = collapsed ? 'Expand' : 'Collapse';
  if (remember && el.dataset.panel !== 'take') {
    panelState[el.dataset.panel] = collapsed;
    saved.set('panels', panelState);
  }
  updatePanelSummary(el);
}

function updatePanelSummary(el) {
  if (!el.classList.contains('collapsed')) return;
  try { el._sum.textContent = PANEL_SUMMARY[el.dataset.panel]?.(el) || ''; } catch { el._sum.textContent = ''; }
}
const refreshPanelSummaries = () => $$('[data-panel].collapsed').forEach(updatePanelSummary);
let summaryTimer = null;
const soonRefreshSummaries = () => { clearTimeout(summaryTimer); summaryTimer = setTimeout(refreshPanelSummaries, 120); };
for (const type of ['input', 'change', 'click']) document.addEventListener(type, soonRefreshSummaries, true);

document.addEventListener('click', e => {
  const head = e.target.closest('.panel-toggle');
  if (!head) return;
  // Buttons and fields in a header do their own thing; only the ▾ button or the header itself folds.
  if (!e.target.closest('.collapse-btn') && e.target.closest('button, a, input, select, textarea, label, [role="radio"], [contenteditable]')) return;
  const el = head.parentElement;
  setPanel(el, !el.classList.contains('collapsed'));
  if (!el.classList.contains('collapsed')) resizeTextareas(); // a box filled while folded was never measured
});

// ---------- steady layout ----------
// Folding a panel or swapping takes for shorter ones makes the page shorter. Scrolled near the end, the browser then
// pulls everything down to fill the gap, so the header just clicked jumps away. A floor under the page (and under
// the steps and the takes, which scroll on their own on wide screens) keeps each as long as what's on screen: the gap
// stays at the end and closes as you scroll back up.
function holdFloor(scroller, parent) {
  const floor = Object.assign(document.createElement('div'), { className: 'scroll-floor' });
  floor.setAttribute('aria-hidden', 'true');
  parent.append(floor);
  const win = scroller === window;
  const update = () => { floor.style.height = `${win ? scrollY + innerHeight : scroller.scrollTop + scroller.clientHeight}px`; };
  scroller.addEventListener('scroll', update, { passive: true });
  if (win) addEventListener('resize', update); else new ResizeObserver(update).observe(scroller);
  update();
}
holdFloor(window, document.body);
holdFloor($('.director-steps'), $('.director-steps'));
holdFloor($('.stage'), $('.stage'));

// On wide screens Create fills the window under the top bar, and under the LM Studio banner while it shows.
const barsObserver = new ResizeObserver(() => {
  const root = document.documentElement.style;
  root.setProperty('--topbar-h', `${$('.topbar').offsetHeight}px`);
  root.setProperty('--banner-h', `${$('#banner').hidden ? 0 : $('#banner').offsetHeight}px`);
  const heading = $('.create-heading');
  if (heading.offsetHeight) {
    const mainStyle = getComputedStyle($('main'));
    const headingStyle = getComputedStyle(heading);
    root.setProperty('--create-chrome-h', `${heading.getBoundingClientRect().height + parseFloat(headingStyle.marginBottom) + parseFloat(mainStyle.paddingTop) + parseFloat(mainStyle.paddingBottom)}px`);
  }
});
barsObserver.observe($('.topbar'));
barsObserver.observe($('#banner'));
barsObserver.observe($('.create-heading'));

// ---------- boot ----------

async function loadModels() {
  state.models = await api('/api/models');
  if (!modelById(state.modelId)) state.modelId = state.models[0]?.id || null;
  selectModel(state.modelId);
  renderModelList();
  await refreshHiddenBuiltins();
}

(async function boot() {
  $('#historyFav').innerHTML = `${bookmarkIcon} Bookmarks`;
  $$('[data-panel]').forEach(decoratePanel);
  try {
    [state.settings, state.models, state.looks, state.ownSizes, state.dials] = await Promise.all([api('/api/settings'), api('/api/models'), api('/api/looks').catch(() => []), api('/api/sizes').catch(() => ({})), api('/api/dials').catch(() => ({}))]);
    showDodWipe(state.settings.dodWipe, state.settings.dodPasses); // Model deletion can open before Settings.
    checkFirstSetup(); // Windows, first start: the set-up screen over everything until ComfyUI, LM Studio and a Brain are in
    adoptBrowserSizes();
    adoptBrowserDials();
    state.imageRole = saved.get('imageRole', 'reference');
    const line = saved.get('line', null);
    if (line && typeof line === 'object') state.line = { voice: String(line.voice || ''), text: String(line.text || '') };
    const chain = saved.get('chain', null);
    state.batchPick = String(saved.get('batchPick', '') || '');
    if (chain && Array.isArray(chain.steps)) state.chain = { steps: chain.steps.filter(x => x && typeof x === 'object'), renders: clampInt(chain.renders ?? 1, 1, 4), recipeId: chain.recipeId || null };
    selectModel(saved.get('modelId', null));
    renderModelList();
    setVariations(saved.get('variations', 1));
    renderLooks();
    loadUpdateStatus(); // says so if a newer copy is on disk than the one running
    $('#resUse').title = 'Use this size and keep it in the menu'; 
    setLook(saved.get('look', ''), { persist: false });
    state.manualRenders = clampInt(saved.get('manualRenders', 1), 1, 4);
    setManual(saved.get('manual', false), { persist: false });
    renderPromptSetChoices();
    $('#theme').value = saved.get('theme', '');
    $('#themeClear').disabled = !$('#theme').value;
    const img = saved.get('image', null);
    const sheet = saved.get('sheet', '');
    if (img && (await api(`/api/images/${encodeURIComponent(img)}`).catch(() => ({}))).exists) {
      setImage({ file: img, source: saved.get('imageSource', null) });
    } else saved.set('image', null);
    const extras = saved.get('extras', []);
    if (Array.isArray(extras) && extras.some(Boolean)) {
      const kept = [];
      for (const f of extras) kept.push(f && (await api(`/api/images/${encodeURIComponent(f)}`).catch(() => ({}))).exists ? f : null);
      setExtras(kept);
    }
    if (state.image) setSheet(sheet); // Restore after both picture slots.
    const vid = saved.get('video', null);
    if (vid?.file && (await api(`/api/videos/${encodeURIComponent(vid.file)}`).catch(() => ({}))).exists) restoreVideo(vid);
    else saved.set('video', null);
    syncHolds();
    renderRole();
    renderResults(null);
    showView(location.hash.slice(1) || 'create', { push: false });
    history.replaceState(null, '', `#${VIEWS.find(v => isView(v))}`);
    requestAnimationFrame(sizeTheme);
    state.booted = true;
    openFilesIfAsked(); // a set-up that just finished: the model files come next
  } catch (err) {
    showError(`Could not start: ${friendly(err)}`);
  }
  const historyLoad = api('/api/history').then(h => { state.history = h; sessionFromHistory(h); $('#historyBadge').textContent = h.length; $('#historyBadge').hidden = !h.length; }).catch(() => {});
  loadAutostart();
  loadProviders();
  await Promise.all([loadLlms(), loadWorkflows(), refreshHiddenBuiltins(), loadRecipes()]);
  if (state.workflows.length) await loadComfyStatus();
  await resumeAfterReload();
  await historyLoad;
  showStageTab(state.entry ? 'takes' : allRenders().length ? 'renders' : 'takes');
  pollRenders();
  pollDownloads(); // model downloads keep going through a reload
  loadJobs();
  if (saved.get('assistantOpen', false) && innerWidth >= 1100) await openAssistant(true, { focus: false });
  document.documentElement.dataset.ready = '1';
  syncNarrow();
  renderStudioStatus();
  $('#studioVersion').textContent = state.settings?.version ? `Version ${state.settings.version}` : '';
})();

// Keeps a copy of the page, so it still opens (with a Start button) when Prompt Maker's server is off.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Remember the workspace split without constraining the one-column mobile layout.
const createGrip = $('#createGrip');
function sizeCreateSplit(width = saved.get('createWidth', null), remember = false) {
  const layout = $('.create');
  if (!layout.offsetWidth || innerWidth <= 900 || document.body.classList.contains('narrow')) return;
  const gap = parseFloat(getComputedStyle(layout).columnGap) || 32;
  const max = Math.max(280, layout.clientWidth - gap - 320);
  const normal = innerWidth <= 1250 ? 360 : 400;
  const next = Math.round(Math.min(max, Math.max(280, Number(width) || normal)));
  layout.style.setProperty('--create-width', `${next}px`);
  createGrip.style.left = `${next + (gap - 12) / 2}px`;
  createGrip.setAttribute('aria-valuemin', '280');
  createGrip.setAttribute('aria-valuemax', String(Math.floor(max)));
  createGrip.setAttribute('aria-valuenow', String(next));
  createGrip.setAttribute('aria-valuetext', `Controls ${next} pixels wide`);
  if (remember) saved.set('createWidth', next);
}
const finishCreateResize = () => {
  saved.set('createWidth', $('#createForm').offsetWidth);
  resizeTextareas();
  if (!$('#reel').hidden) sizeReel();
};
dragGrip(createGrip, () => $('#createForm').offsetWidth, (was, dx) => sizeCreateSplit(was + dx), finishCreateResize);
createGrip.addEventListener('dblclick', () => {
  saved.set('createWidth', null);
  sizeCreateSplit();
  resizeTextareas();
});
createGrip.addEventListener('keydown', e => {
  const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
  if (!step && e.key !== 'Home' && e.key !== 'End') return;
  e.preventDefault();
  const width = e.key === 'Home' ? 280 : e.key === 'End' ? Number(createGrip.getAttribute('aria-valuemax')) : $('#createForm').offsetWidth + step * (e.shiftKey ? 5 : 1);
  sizeCreateSplit(width, true);
  resizeTextareas();
});
new ResizeObserver(() => sizeCreateSplit()).observe($('.create'));

// The prompt's lower-left corner grows into the image area, keeping its right edge on screen.
function sizeLightboxPrompt(size = saved.get('lbPromptSize', null), remember = false) {
  const box = $('#lbPromptBox');
  if (!box) return;
  const info = $('#lbInfo'), style = getComputedStyle(info);
  const inset = info.offsetWidth - info.clientWidth + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  const width = Math.round(Math.min(Math.max(180, innerWidth - (innerWidth > 800 ? 100 : 0) - inset), Math.max(180, Number(size?.width) || 315)));
  const height = Math.round(Math.min(Math.max(80, innerHeight - 120), Math.max(80, Number(size?.height) || innerHeight * .4)));
  $('#lightbox').style.setProperty('--lb-width', `${width + inset}px`);
  box.style.width = `${width}px`;
  box.style.height = `${height}px`;
  $('#lbPromptGrip').setAttribute('aria-label', `Resize prompt box, ${width} by ${height} pixels. Drag or use arrow keys; double-click to reset.`);
  if (remember) saved.set('lbPromptSize', { width, height });
}
function wireLightboxPromptResize() {
  sizeLightboxPrompt();
  const grip = $('#lbPromptGrip');
  const current = () => ({ width: $('#lbPromptBox').offsetWidth, height: $('#lbPromptBox').offsetHeight });
  dragGrip(grip, current, (was, dx, dy) => sizeLightboxPrompt({ width: was.width - dx, height: was.height + dy }), () => saved.set('lbPromptSize', current()));
  grip.addEventListener('dblclick', () => { saved.set('lbPromptSize', null); sizeLightboxPrompt(); });
  grip.addEventListener('keydown', e => {
    const delta = { ArrowLeft: [20, 0], ArrowRight: [-20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
    if (!delta) return;
    e.preventDefault();
    e.stopPropagation(); // Arrow keys resize the box instead of browsing to another render.
    const was = current(), step = e.shiftKey ? 5 : 1;
    sizeLightboxPrompt({ width: was.width + delta[0] * step, height: was.height + delta[1] * step }, true);
  });
}
addEventListener('resize', () => { if (!$('#lightbox').hidden) sizeLightboxPrompt(); });
