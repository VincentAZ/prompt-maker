// End-to-end UI test: the real app server + a mock LM Studio + headless Chrome driven over the
// DevTools protocol. Clicks are real mouse events, so a button hidden under something else fails.
// Usage: node tests/ui.test.mjs [name-filter]   (several filters: "a|b")   Screenshots go to $SHOTS (default: /tmp/prompt-maker-ui).
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { startMock, addModel } from './mock-lmstudio.mjs';
import { startMockElevenLabs } from './mock-elevenlabs.mjs';
import { startMockComfy, SAVED_WORKFLOW, OBJECT_INFO, MODEL_BYTES, modelBytesNow, CIVITAI_KEY, civitaiBytes } from './mock-comfyui.mjs';
import { convertUiWorkflow, pruneToOutputs } from '../lib/comfy-convert.js';
import * as wfLib from '../lib/workflows.js';
import * as modelsLib from '../lib/models.js';
import * as videotools from '../lib/videotools.js';
import * as comfyLib from '../lib/comfy.js';
import { parseDrift, LOOKS } from '../lib/prompt.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const BUILT_IN = (await fs.readdir(path.join(ROOT, 'playbooks'))).filter(f => f.endsWith('.json')).length; // the models that ship
const APP_PORT = Number(process.env.APP_PORT) || 5399;
const MOCK_PORT = Number(process.env.MOCK_PORT) || 12399;
const CDP_PORT = Number(process.env.CDP_PORT) || 9333;
const COMFY_PORT = Number(process.env.COMFY_PORT) || 12488;
const EL_PORT = MOCK_PORT + 11; // the stand-in for ElevenLabs: a test never reaches the real one
const APP = `http://127.0.0.1:${APP_PORT}`;
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'prompt-maker-ui');
const FILTER = process.argv[2] || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let restartApp = null; // set in main(): stops the app server and starts it again on the same data folder

// ---------- fixtures ----------

function crc32(buf) {
  let crc = ~0;
  for (const byte of buf) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function makePng(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = (x / w) * 255;
      raw[o + 1] = 60 + (y / h) * 120;
      raw[o + 2] = 200;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

// ---------- DevTools protocol ----------

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`)); else p.resolve(msg.result);
      } else (this.handlers.get(msg.method) || []).forEach(fn => fn(msg.params));
    });
  }
  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener('open', () => resolve(new Cdp(ws)));
      ws.addEventListener('error', reject);
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method }));
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
}

let cdp;
const problems = [];

// If the page stops answering (stuck in a loop), pause it and report where, instead of hanging the run.
async function frozenAt() {
  const within = p => Promise.race([p, sleep(4000).then(() => null)]);
  await within(cdp.send('Debugger.enable'));
  const paused = new Promise(r => cdp.on('Debugger.paused', r));
  await within(cdp.send('Debugger.pause'));
  const p = await within(paused);
  const where = p ? p.callFrames.slice(0, 8).map(f => `${f.functionName || '(anonymous)'}:${f.location.lineNumber + 1}`).join(' ← ') : 'not in JavaScript (the renderer is blocked)';
  await within(cdp.send('Debugger.resume').catch(() => {}));
  return where;
}

async function js(expr) {
  // Only a pending evaluation may pause the page. A losing Promise.race
  // timeout used to interrupt unrelated test steps 30 seconds later.
  let timer, r;
  try {
    r = await Promise.race([
      cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 30000); }),
    ]);
  } finally { clearTimeout(timer); }
  if (!r) throw new Error(`The page froze. Stuck in: ${await frozenAt()}`);
  if (r.exceptionDetails) throw new Error(`JS error in test expression: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}\n  ${expr.slice(0, 200)}`);
  return r.result.value;
}
const q = sel => JSON.stringify(sel);

async function waitFor(expr, label, timeout = 8000) {
  const t = Date.now();
  let last;
  for (;;) {
    last = await js(expr).catch(e => { last = e.message; return null; });
    if (last) return last;
    if (Date.now() - t > timeout) throw new Error(`Timed out (${timeout}ms) waiting for ${label || expr}`);
    await sleep(50);
  }
}

const visible = sel => js(`(() => { const el = document.querySelector(${q(sel)}); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; })()`);
const text = sel => js(`document.querySelector(${q(sel)})?.textContent.trim() ?? null`);
const count = sel => js(`document.querySelectorAll(${q(sel)}).length`);
const value = sel => js(`document.querySelector(${q(sel)})?.value ?? null`);

async function click(sel) {
  // Follow the new disclosure/navigation controls before exercising the existing feature.
  // These remain real clicks; assertions about default visibility do not use this helper.
  for (let disclosures = 0; disclosures < 12; disclosures++) {
  const reveal = await js(`(() => {
    const el = document.querySelector(${q(sel)});
    if (!el) return '';
    const options = document.querySelector('#createOptions');
    if (options?.open && !el.closest('dialog') && !document.querySelector('dialog[open]:not(#createOptions)')) return '#doneCreateOptions';
    if (el.closest('#createOptions')) {
      if (!options.open) return '#openCreateOptions';
      const pane = el.closest('[data-tune-pane]');
      if (pane?.hidden) return '[data-tune-tab="' + pane.dataset.tunePane + '"]';
    }
    if (el.closest('.studio-sidebar') && innerWidth <= 760 && !document.body.classList.contains('nav-open')) return '#navToggle';
    const view = el.closest('.view');
    if (view && !view.classList.contains('active')) return '.tabs [data-view="' + view.id.slice(5) + '"]';
    const settingsGroup = el.closest('[data-settings-group]');
    if (settingsGroup && !settingsGroup.classList.contains('settings-visible')) return '[data-settings-tab="' + settingsGroup.dataset.settingsGroup + '"]';
    if (el.closest('#pipelinePane') && document.querySelector('#pipelinePane').hidden) return '#tabPipeline';
    if (el.closest('#modelsPane') && document.querySelector('#modelsPane').hidden) return '#customizeModels';
    if (el.closest('.director') && getComputedStyle(document.querySelector('.director')).display === 'none') return '#showCreate';
    if (el.closest('.stage') && getComputedStyle(document.querySelector('.stage')).display === 'none') return '#showResults';
    if (el.closest('#rendersPane') && document.querySelector('#rendersPane').hidden) return '#tabRenders';
    if (el.closest('#takesPane') && document.querySelector('#takesPane').hidden) return '#tabTakes';
    let fold = el.closest('details:not([open])');
    if (fold && fold.querySelector(':scope > summary')?.contains(el)) fold = fold.parentElement.closest('details:not([open])');
    if (fold) return '#' + (fold.id || (fold.id = 'test-disclosure')) + ' > summary';
    // A folded panel hides what's inside it, except its own header; folds nest (Settings holds Render and Writing).
    let panel = el.closest('[data-panel].collapsed');
    while (panel && panel.querySelector(':scope > .panel-toggle')?.contains(el)) panel = panel.parentElement?.closest('[data-panel].collapsed');
    if (panel) return '[data-panel="' + panel.dataset.panel + '"] .collapse-btn';
    if (el.closest('#reelFilterOptions') && !el.closest('#reelFilterOptions').offsetParent) return '#reelFilterToggle';
    return '';
  })()`);
  if (!reveal || reveal === sel) break;
  await click(reveal);
  }
  // Like a person: wait until the element holds still (async updates can move things for a moment).
  let box;
  for (let tries = 0; tries < 20; tries++) {
    box = await locate(sel);
    if (box.err) break;
    await sleep(30);
    const again = await locate(sel);
    if (!again.err && Math.abs(again.x - box.x) < 1 && Math.abs(again.y - box.y) < 1) { box = again; break; }
  }
  if (box.err) throw new Error(`click(${sel}): ${box.err}`);
  // A click is lost when the page redraws the element between press and release (a person would click again).
  for (let attempt = 0; ; attempt++) {
    const before = await js('window.__input?.clicks ?? -1');
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    }
    await sleep(40);
    if (before < 0 || attempt === 1 || (await js('window.__input?.clicks ?? -1').catch(() => -1)) !== before) break; // -1: the page is changing (navigation)
    console.log(`      (a click on ${sel} never reached the page: clicking again)`);
    const again = await locate(sel);
    if (again.err) throw new Error(`click(${sel}): ${again.err}`);
    box = again;
  }
}

// Where to click an element (its center), after scrolling it into view; or why it can't be clicked.
function locate(sel) {
  return js(`(() => {
    const el = document.querySelector(${q(sel)});
    if (!el) return { err: 'element not found' };
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return { err: 'element is not visible' };
    if (el.disabled) return { err: 'element is disabled' };
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!(hit === el || el.contains(hit))) {
      const d = hit ? hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') + (typeof hit.className === 'string' && hit.className ? '.' + hit.className.trim().split(/\\s+/).join('.') : '') : 'nothing';
      return { err: 'covered by ' + d };
    }
    return { x, y };
  })()`);
}

async function type(sel, str, { clear = true } = {}) {
  await click(sel);
  if (clear) await js(`(() => { const el = document.querySelector(${q(sel)}); el.select?.(); })()`);
  else await js(`(() => { const el = document.querySelector(${q(sel)}); el.selectionStart = el.selectionEnd = el.value.length; })()`);
  if (clear && !str) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  } else {
    await cdp.send('Input.insertText', { text: str });
  }
  await sleep(30);
}

async function press(key, { ctrl = false } = {}) {
  const codes = { Enter: 13, Escape: 27, Delete: 46, ' ': 32, ArrowDown: 40, ArrowUp: 38 };
  const base = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: codes[key], modifiers: ctrl ? 2 : 0 };
  for (let attempt = 0; ; attempt++) {
    const before = await js('window.__input?.keys ?? -1');
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if ((key === 'Enter' || key === ' ') && !ctrl) await cdp.send('Input.dispatchKeyEvent', { type: 'char', ...base, text: key === ' ' ? ' ' : '\r' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(40);
    if (before < 0 || attempt === 1 || (await js('window.__input?.keys ?? -1').catch(() => -1)) !== before) break; // -1: the page is changing (navigation)
    console.log(`      (${key} never reached the page: pressing again)`);
  }
}

async function choose(sel, val) {
  await js(`(() => { const el = document.querySelector(${q(sel)}); el.value = ${q(val)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(80);
}

async function setFiles(sel, files) {
  const { root } = await cdp.send('DOM.getDocument', { depth: 1 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
  await cdp.send('DOM.setFileInputFiles', { nodeId, files });
}

async function viewport(width, height, mobile = false) {
  vp = { width, height, mobile };
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  await sleep(150);
}

let vp = { width: 1440, height: 900, mobile: false };
async function shot(name, { full = false } = {}) {
  if (full) {
    // Grow the viewport to the page height so sticky elements render where they really sit.
    const scrollY = await js('scrollY');
    await js('scrollTo(0, 0)');
    const h = await js('document.documentElement.scrollHeight');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: Math.min(h, 5000), deviceScaleFactor: 1, mobile: vp.mobile });
    await sleep(200);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.mobile });
    await js(`scrollTo(0, ${scrollY})`);
    await sleep(100);
    return;
  }
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  await fs.writeFile(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
}

async function goto(url) {
  const here = await js('location.href').catch(() => '');
  await js('document.documentElement.dataset.ready = ""').catch(() => {});
  // Only the #hash differs = no page load at all; go via a blank page so "after a reload" really means it.
  if (here.split('#')[0] === url.split('#')[0]) {
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await waitFor('location.href === "about:blank"', 'left the page');
  }
  await cdp.send('Page.navigate', { url });
  await sleep(150);
  await waitFor('document.documentElement.dataset.ready === "1"', 'app boot', 10000);
}

// MiniMax H3's own workflow takes a sound file (a spoken line). An earlier test may have given it another: add the starter.
async function h3WithSound() {
  if (!(await (await fetch(`${APP}/api/workflows`)).json()).some(f => f.modelId === 'minimax-h3' && f.maps.audio)) {
    const prep = await (await fetch(`${APP}/api/workflows/prepare`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ starter: 'minimax-h3/image-to-video.json' }) })).json();
    await fetch(`${APP}/api/workflows`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modelId: 'minimax-h3', name: prep.name, source: prep.source, prompt: prep.prompt, mapping: prep.mapping, options: prep.options, models: prep.models }) });
    await goto(`${APP}/#create`);
  }
}

// 🗑 Recently deleted, emptied the way "Delete all of these for good" does.
async function emptyDeleted() {
  await sleep(800); // (what Create just let go of is told to the server a moment later)
  for (const { id } of (await fetch(`${APP}/api/deleted`).then(r => r.json())).items) await fetch(`${APP}/api/deleted/${id}`, { method: 'DELETE', headers: { Origin: APP } });
}
// All but the newest n.
async function emptyDeletedBut(n) {
  for (const { id } of (await fetch(`${APP}/api/deleted`).then(r => r.json())).items.slice(n)) await fetch(`${APP}/api/deleted/${id}`, { method: 'DELETE', headers: { Origin: APP } });
}
async function toastText(expected = '', timeout = 8000) {
  return waitFor(`(() => { const t = document.querySelector("#toast"); return !t.hidden && t.textContent.includes(${q(expected)}) && t.textContent; })()`, `toast "${expected}"`, timeout);
}
// A toast that is on screen, or was a moment ago: one that the next toast replaced at once (a save's "Settings
// saved" by "ComfyUI is connected") is gone before toastText can see it.
async function toasted(expected, timeout = 8000) {
  const since = Date.now() - 3000;
  return waitFor(`(window.__toasts || []).findLast(t => t.at > ${since} && t.text.includes(${q(expected)}))?.text || false`, `toast "${expected}"`, timeout);
}
async function reloadPage() {
  await js('document.documentElement.dataset.ready = ""');
  // Let DevTools navigate directly; evaluating location.reload() can destroy its own reply.
  await cdp.send('Page.reload');
  await waitFor('document.documentElement.dataset.ready === "1"', 'reloaded', 15000);
}
const UNDO_WAIT = 14000; // a clicked delete waits 8 s for ↶ Undo before it happens

const fileExists = p => fs.access(p).then(() => true, () => false);
// Unfolds a collapsible panel (data-panel="key") if it's folded.
// Opens a fold, and the folds it sits in (Settings holds Render and Writing): like a person, outermost first.
const openPanel = async key => {
  const target = await js(`(() => { const el = document.querySelector('[data-panel="${key}"]'); const view = el?.closest('.view'); return { view: view && !view.classList.contains('active') ? view.id.slice(5) : null, options: !!el?.closest('#createOptions'), pane: el?.closest('[data-tune-pane]')?.dataset.tunePane }; })()`);
  if (target.view) await click(`.tabs [data-view="${target.view}"]`);
  if (target.options) {
    if (!(await js('document.querySelector("#createOptions").open'))) await click('#openCreateOptions');
    if (target.pane) await click(`[data-tune-tab="${target.pane}"]`);
  }
  await js(`(() => { const el = document.querySelector('[data-panel="${key}"]'); const chain = []; for (let p = el; p; p = p.parentElement?.closest('[data-panel]')) chain.unshift(p); for (const p of chain) if (p.classList.contains('collapsed')) p._btn.click(); })()`);
};

function assert(cond, msg) { if (!cond) throw new Error(`Assertion failed: ${msg}`); }
function eq(actual, expected, msg) { if (actual !== expected) throw new Error(`${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }

// ---------- harness ----------

const results = [];
async function test(name, fn) {
  if (FILTER && !FILTER.split('|').some(f => name.includes(f)) && !['boot'].includes(name)) return;
  const t = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t });
    console.log(`  ✓ ${name} (${Date.now() - t}ms)`);
  } catch (err) {
    results.push({ name, ok: false, err: err.message });
    console.log(`  ✗ ${name}\n      ${err.message}`);
    const toasts = await js('(window.__toasts || []).slice(-4).map(t => `${((Date.now() - t.at) / 1000).toFixed(1)}s ago: ${t.text}`)').catch(() => []);
    if (toasts?.length) console.log(`      last toasts: ${toasts.join(' | ')}`);
    await shot(`FAIL-${name}`).catch(() => {});
  }
}

async function main() {
  await fs.rm(OUT, { recursive: true, force: true });
  await fs.mkdir(OUT, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-test-'));
  const dataDir = path.join(tmp, 'data');
  await fs.mkdir(dataDir, { recursive: true });
  // The app must never write into its own folder: remember how it looks now.
  const shipped = {};
  for (const f of await fs.readdir(path.join(ROOT, 'playbooks'))) shipped[f] = await fs.readFile(path.join(ROOT, 'playbooks', f), 'utf8');
  const hadLegacyData = await fileExists(path.join(ROOT, 'data'));
  const shippedChains = {};
  for (const f of await fs.readdir(path.join(ROOT, 'chains'))) shippedChains[f] = await fs.readFile(path.join(ROOT, 'chains', f), 'utf8');
  await fs.writeFile(path.join(dataDir, 'settings.json'), JSON.stringify({ lmStudioUrl: `http://127.0.0.1:${MOCK_PORT}`, comfyUrl: `http://127.0.0.1:${COMFY_PORT}`, llmModel: 'mock/vision-8b', checkTheme: false }));
  const lmsMarker = path.join(tmp, 'lms-called');
  const lmsLog = path.join(tmp, 'lms.log'); // every call, for the set-up test
  const lmsGot = path.join(tmp, 'lms-got'); // "lms get" ran: from then on "lms ls" lists a Brain that sees
  const lmsListed = path.join(tmp, 'lms-ls.json'); // what "lms ls" says instead, while it's there (the 🗑 Brain test)
  const fakeLms = path.join(tmp, 'fake-lms');
  await fs.writeFile(fakeLms, `#!/bin/sh
echo "$@" > ${JSON.stringify(lmsMarker)}
echo "$@" >> ${JSON.stringify(lmsLog)}
case "$1" in
  ls) if [ -f ${JSON.stringify(lmsListed)} ]; then cat ${JSON.stringify(lmsListed)}; elif [ -f ${JSON.stringify(lmsGot)} ]; then echo '[{"type":"llm","vision":true,"modelKey":"qwen/qwen3-vl-8b"}]'; else echo '[]'; fi ;;
  get) echo "Downloading 10%"; sleep 0.2; echo "Downloading 60%"; sleep 0.2; echo "Downloading 100%"; touch ${JSON.stringify(lmsGot)} ;;
  server) echo "Server running" ;;
esac
`, { mode: 0o755 });
  // LM Studio's install script, as the set-up fetches it (PM_LMS_INSTALL_SH): puts the fake lms where LMS_BIN points.
  const installShLog = path.join(tmp, 'install-sh.log');
  const installSh = `#!/bin/sh\necho "$@" > ${JSON.stringify(installShLog)}\necho "Installing llmster..."\ncp ${JSON.stringify(`${fakeLms}.off`)} ${JSON.stringify(fakeLms)}\n`;
  // ffmpeg's "build", as the set-up fetches it (PM_FFMPEG_URL): an archive with two scripts that answer -version.
  const fakeFfmpegDir = path.join(tmp, 'ffmpeg-fake', 'bin');
  await fs.mkdir(fakeFfmpegDir, { recursive: true });
  for (const n of ['ffmpeg', 'ffprobe']) await fs.writeFile(path.join(fakeFfmpegDir, n), `#!/bin/sh\necho "${n} version fake-1.0 Copyright (c) 2000-2026"\n`, { mode: 0o755 });
  execFileSync('tar', ['-cJf', path.join(tmp, 'ffmpeg-fake.tar.xz'), '-C', tmp, 'ffmpeg-fake']);
  const fakeFfmpegTar = await fs.readFile(path.join(tmp, 'ffmpeg-fake.tar.xz'));
  const INSTALL_PORT = MOCK_PORT + 7;
  const installServer = http.createServer((req, res) => {
    if (req.url.endsWith('.tar.xz')) { res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fakeFfmpegTar.length }); return res.end(fakeFfmpegTar); }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(installSh);
  });
  await new Promise(r => installServer.listen(INSTALL_PORT, '127.0.0.1', r));
  // Start-up setup goes to temp folders and a fake systemctl, never to your real app menu or services.
  const xdgConfig = path.join(tmp, 'xdg-config');
  const xdgData = path.join(tmp, 'xdg-data');
  const desktopDir = path.join(tmp, 'Desktop');
  const systemctlLog = path.join(tmp, 'systemctl.log');
  const fakeSystemctl = path.join(tmp, 'fake-systemctl');
  await fs.writeFile(fakeSystemctl, `#!/bin/sh
echo "$@" >> ${JSON.stringify(systemctlLog)}
case "$*" in
  *ActiveEnterTimestampMonotonic*prompt-maker-comfyui*)
    marker=${JSON.stringify(path.join(tmp, 'comfy-active'))}
    if [ -f "$marker" ]; then
      echo ActiveState=active
      if [ -s "$marker" ]; then stamp=$(cat "$marker"); else stamp=$(awk '{printf "%.0f", $1*1000000}' /proc/uptime); fi
      echo "ActiveEnterTimestampMonotonic=$stamp"
    fi ;;
  *is-active*prompt-maker-comfyui*) if [ -f ${JSON.stringify(path.join(tmp, 'comfy-active'))} ]; then echo active; else echo inactive; exit 3; fi ;;
  *"stop prompt-maker-comfyui"*) rm -f ${JSON.stringify(path.join(tmp, 'comfy-active'))} ;;
  *list-unit-files*gpu*) if [ -f ${JSON.stringify(path.join(tmp, 'second-link'))} ]; then echo "gpu4090-link.service disabled enabled"; fi ;;
  *"start gpu4090-link"*) touch ${JSON.stringify(path.join(tmp, 'second-on'))} ;;
  *"stop gpu4090-link"*) rm -f ${JSON.stringify(path.join(tmp, 'second-on'))} ;;
  *is-active*gpu4090-link*) if [ -f ${JSON.stringify(path.join(tmp, 'second-on'))} ]; then echo active; else echo inactive; exit 3; fi ;;
  *--version*) echo "systemd 255" ;;
  *is-enabled*) if [ -f ${JSON.stringify(path.join(tmp, 'enabled'))} ]; then echo enabled; else echo disabled; exit 1; fi ;;
  *" enable "*) touch ${JSON.stringify(path.join(tmp, 'enabled'))} ;;
  *disable*) rm -f ${JSON.stringify(path.join(tmp, 'enabled'))} ;;
esac
`, { mode: 0o755 });
  const systemdRunLog = path.join(tmp, 'systemd-run.log');
  const fakeSystemdRun = path.join(tmp, 'fake-systemd-run');
  await fs.writeFile(fakeSystemdRun, `#!/bin/sh\n[ "$1" = --version ] && exit 0\necho "$@" >> ${JSON.stringify(systemdRunLog)}\ntouch ${JSON.stringify(path.join(tmp, 'comfy-active'))}\n`, { mode: 0o755 });
  const fixture = path.join(tmp, 'fixture.png');
  await fs.writeFile(fixture, makePng(640, 400));
  const portrait = path.join(tmp, 'portrait.png');
  await fs.writeFile(portrait, makePng(400, 700));
  const square = path.join(tmp, 'square.png');
  await fs.writeFile(square, makePng(300, 300));

  const mock = startMock(MOCK_PORT);
  await mock.start();
  const comfyRoot = path.join(tmp, 'ComfyUI');
  for (const d of ['output', 'input', 'custom_nodes', 'models/checkpoints', 'models/loras/krea2']) await fs.mkdir(path.join(comfyRoot, d), { recursive: true });
  // A five-second video for the mock to "render" when a prompt says MP4TEST (needs ffmpeg; without it, no video tests);
  // longer than a short spoken line, so a lined clip gets cut to its line.
  const clipFile = path.join(tmp, 'mock-clip.mp4');
  const clip = await new Promise(resolve => {
    const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '5', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clipFile], { stdio: 'ignore' });
    p.on('error', () => resolve(null));
    p.on('close', code => resolve(code === 0 ? fs.readFile(clipFile).catch(() => null) : null));
  });
  const comfy = startMockComfy(COMFY_PORT, { png: makePng(96, 96), root: comfyRoot, mp4: await clip });
  // The clip with a recipe in its metadata, the way ComfyUI's Save Video keeps it.
  const recipeClip = !(await clip) ? null : await new Promise(resolve => {
    const out = path.join(tmp, 'with-recipe.mp4');
    const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-i', clipFile, '-c', 'copy', '-movflags', 'use_metadata_tags', '-metadata', `prompt=${JSON.stringify({ 3: { class_type: 'KSampler', inputs: { seed: 7, steps: 20, cfg: 1, sampler_name: 'euler', scheduler: 'normal', denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['6', 0], latent_image: ['5', 0] } }, 4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'mock_model.safetensors' } }, 5: { class_type: 'EmptyLatentImage', inputs: { width: 160, height: 96, batch_size: 1 } }, 6: { class_type: 'CLIPTextEncode', inputs: { text: 'waves rolling in, video recipe', clip: ['4', 1] } }, 9: { class_type: 'SaveVideo', inputs: { video: ['3', 0] } } })}`, out], { stdio: 'ignore' });
    p.on('error', () => resolve(null));
    p.on('close', code => resolve(code === 0 ? fs.readFile(out) : null));
  });
  await comfy.start();
  const eleven = startMockElevenLabs(EL_PORT);
  await eleven.start();
  const apiWorkflowFile = path.join(tmp, 'mock-api.json');
  const turbo = pruneToOutputs(convertUiWorkflow(SAVED_WORKFLOW, OBJECT_INFO), OBJECT_INFO);
  turbo['3'].inputs.cfg = 1; // a distilled/turbo-style workflow: CFG must stay 1
  await fs.writeFile(apiWorkflowFile, JSON.stringify(turbo));
  // A workflow that loads a LoRA of its own between the checkpoint and the sampler.
  const loraWorkflowFile = path.join(tmp, 'mock-lora.json');
  const withLora = pruneToOutputs(convertUiWorkflow(SAVED_WORKFLOW, OBJECT_INFO), OBJECT_INFO);
  withLora['20'] = { class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'krea2/baked_in.safetensors', strength_model: 0.5, model: ['4', 0] }, _meta: { title: 'Baked-in LoRA' } };
  withLora['3'].inputs.model = ['20', 0];
  await fs.writeFile(loraWorkflowFile, JSON.stringify(withLora));
  // A picture and a video that keep their recipe (ComfyUI's graph, as it ran), made with a workflow of their own: its
  // LoRA at another strength, one LoRA added and one ComfyUI doesn't have, a seed, steps and a size. And A1111's text.
  const recipeFlow = structuredClone(withLora);
  recipeFlow['21'] = { ...recipeFlow['20'], _meta: { title: 'Its own LoRA' } };
  delete recipeFlow['20'];
  recipeFlow['3'].inputs.model = ['21', 0];
  const recipeGraph = structuredClone(recipeFlow);
  recipeGraph['21'].inputs.strength_model = 0.3;
  recipeGraph.pm_lora_1 = { class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'krea2/film_grain.safetensors', strength_model: 0.6, model: ['4', 0] } };
  recipeGraph.pm_lora_2 = { class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'krea2/gone.safetensors', strength_model: 1, model: ['pm_lora_1', 0] } };
  recipeGraph['21'].inputs.model = ['pm_lora_2', 0];
  Object.assign(recipeGraph['3'].inputs, { seed: 4242, steps: 33 });
  Object.assign(recipeGraph['5'].inputs, { width: 640, height: 960 });
  recipeGraph['6'].inputs.text = 'a lighthouse at dusk, recipe test';
  const recipePng = path.join(tmp, 'with-recipe.png');
  const plainPng = makePng(64, 96);
  await fs.writeFile(recipePng, Buffer.concat([plainPng.subarray(0, -12), pngChunk('tEXt', Buffer.from(`prompt\0${JSON.stringify(recipeGraph)}`)), plainPng.subarray(-12)]));
  const a1111Text = 'a red kite over the dunes, <lora:krea2/film_grain:0.7>\nNegative prompt: blurry\nSteps: 28, Sampler: DPM++ 2M, Schedule type: Karras, CFG scale: 6, Seed: 99, Size: 832x1216, Model: sd_xl_base_1.0';
  // EXIF as A1111 writes it in a JPEG: UserComment, "UNICODE" then UTF-16 big-endian, in the Exif IFD.
  const comment = Buffer.concat([Buffer.from('UNICODE\0'), Buffer.from(a1111Text, 'utf16le').swap16()]);
  const tiff = Buffer.alloc(44);
  tiff.write('II*\0', 0, 'latin1'); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(0x8769, 10); tiff.writeUInt16LE(4, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt32LE(26, 18);
  tiff.writeUInt16LE(1, 26); tiff.writeUInt16LE(0x9286, 28); tiff.writeUInt16LE(7, 30); tiff.writeUInt32LE(comment.length, 32); tiff.writeUInt32LE(44, 36);
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, comment]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255]), exif]);
  // An image-to-video style workflow: same graph plus a Load Image node for the first frame.
  const i2vWorkflowFile = path.join(tmp, 'mock-i2v.json');
  // A workflow with two picture slots: the picture to edit and an optional "Another picture" (with a helper of its own).
  const twoPicFile = path.join(tmp, 'mock-two-pics.json');
  await fs.writeFile(twoPicFile, JSON.stringify({ ...pruneToOutputs(convertUiWorkflow(SAVED_WORKFLOW, OBJECT_INFO), OBJECT_INFO), 11: { class_type: 'LoadImage', inputs: { image: 'example.png' }, _meta: { title: 'Picture to edit' } }, 12: { class_type: 'LoadImage', inputs: { image: 'example_2.png' }, _meta: { title: 'Another picture' } }, 13: { class_type: 'VAEEncode', inputs: { pixels: ['12', 0], vae: ['4', 2] }, _meta: { title: 'VAE Encode (another)' } } }));
  // One that takes five pictures (like MiniMax H3 Image Edit's sixteen): the picture to edit and four optional ones.
  const manyPicFile = path.join(tmp, 'mock-many-pics.json');
  await fs.writeFile(manyPicFile, JSON.stringify({ ...pruneToOutputs(convertUiWorkflow(SAVED_WORKFLOW, OBJECT_INFO), OBJECT_INFO), ...Object.fromEntries([11, 12, 13, 14, 15].map((id, i) => [id, { class_type: 'LoadImage', inputs: { image: 'example.png' }, _meta: { title: i ? `Picture ${i + 1}` : 'Picture to edit' } }])) }));
  await fs.writeFile(i2vWorkflowFile, JSON.stringify({ ...pruneToOutputs(convertUiWorkflow(SAVED_WORKFLOW, OBJECT_INFO), OBJECT_INFO), 11: { class_type: 'LoadImage', inputs: { image: 'example.png' }, _meta: { title: 'First frame' } } }));

  // A saved workflow whose checkpoint ComfyUI doesn't have yet, with the download link ComfyUI's templates carry.
  const bigModelWorkflowFile = path.join(tmp, 'needs-big-model.json');
  const bigModel = structuredClone(SAVED_WORKFLOW);
  Object.assign(bigModel.nodes.find(n => n.type === 'CheckpointLoaderSimple'), { widgets_values: ['big_model.safetensors'], properties: { models: [{ name: 'big_model.safetensors', url: `http://127.0.0.1:${COMFY_PORT}/hf/demo/resolve/main/big_model.safetensors`, directory: 'checkpoints' }] } });
  await fs.writeFile(bigModelWorkflowFile, JSON.stringify(bigModel));
  // One whose checkpoint Hugging Face hands only to a signed-in account (FLUX 3 Klein's are like that).
  const gatedWorkflowFile = path.join(tmp, 'needs-gated-model.json');
  const gatedModel = structuredClone(SAVED_WORKFLOW);
  Object.assign(gatedModel.nodes.find(n => n.type === 'CheckpointLoaderSimple'), { widgets_values: ['locked_model.safetensors'], properties: { models: [{ name: 'locked_model.safetensors', url: `http://127.0.0.1:${COMFY_PORT}/hf/gated/locked_model.safetensors`, directory: 'checkpoints' }] } });
  await fs.writeFile(gatedWorkflowFile, JSON.stringify(gatedModel));
  // One whose checkpoint lives on Civitai only (Dirty-Moss is like that): Civitai hands it to a signed-in account.
  const civitaiWorkflowFile = path.join(tmp, 'needs-civitai-model.json');
  const civitaiModel = structuredClone(SAVED_WORKFLOW);
  Object.assign(civitaiModel.nodes.find(n => n.type === 'CheckpointLoaderSimple'), { widgets_values: ['members_model.safetensors'], properties: { models: [{ name: 'members_model.safetensors', url: `http://127.0.0.1:${COMFY_PORT}/api/download/models/1021?fileId=10210`, directory: 'checkpoints' }] } });
  await fs.writeFile(civitaiWorkflowFile, JSON.stringify(civitaiModel));
  // The tests set up their own workflows: the starters count as added already (one test takes this back).
  const starterModels = await fs.readdir(path.join(ROOT, 'workflows'));
  const starterKeys = Object.fromEntries(await Promise.all(starterModels.map(async id => [id, (await fs.readdir(path.join(ROOT, 'workflows', id))).map(f => `${id}/${f}`)])));
  await fs.writeFile(path.join(dataDir, 'starters.json'), JSON.stringify(starterKeys));

  // A fake pkexec for the one-click ComfyUI set-up and updates: logs what it was asked to run as root.
  const rootDir = path.join(tmp, 'root-steps');
  await fs.mkdir(rootDir, { recursive: true });
  const pkexecLog = path.join(rootDir, 'pkexec.log');
  const fakePkexec = path.join(rootDir, 'pkexec');
  await fs.writeFile(fakePkexec, `#!/bin/sh\necho "$@" >> ${JSON.stringify(pkexecLog)}\n`, { mode: 0o755 });

  // A fake computer for the one-click ComfyUI set-up: git (makes a ComfyUI-shaped folder), python (venv copies
  // itself, pip logs what it was asked for and "installs" torch), nvidia-smi (a card with a driver), no uv.
  const setupDir = path.join(tmp, 'setup');
  await fs.mkdir(setupDir, { recursive: true });
  const gitLog = path.join(setupDir, 'git.log');
  const fakeGit = path.join(setupDir, 'git');
  await fs.writeFile(fakeGit, `#!/bin/sh
echo "$@" >> ${JSON.stringify(gitLog)}
[ "$1" = --version ] && { echo "git version 2.43.0"; exit 0; }
if [ "$1" = -C ]; then exec git "$@"; fi
if [ "$1" = clone ]; then for a in "$@"; do d="$a"; done; mkdir -p "$d/comfy" "$d/models/checkpoints"; echo 'print("comfy")' > "$d/main.py"; echo 'torch' > "$d/requirements.txt"; echo "Cloning into '$d'..."; exit 0; fi
exit 1
`, { mode: 0o755 });
  const pipLog = path.join(setupDir, 'pip.log');
  const fakePython = path.join(setupDir, 'python3');
  await fs.writeFile(fakePython, `#!/bin/sh
here="$(cd "$(dirname "$0")" && pwd)"
case "$*" in
  *"version_info"*) echo 3.12.9 ;;
  *"import venv, ensurepip"*) exit 0 ;;
  *"import torch"*) [ -f "$here/torch-ok" ] ;;
  "-m venv "*) d="$3"; mkdir -p "$d/bin"; cp "$0" "$d/bin/python"; chmod +x "$d/bin/python" ;;
  "-m pip install "*) echo "$@" >> ${JSON.stringify(pipLog)}; echo "Collecting $4"; sleep 1; echo "Downloading $4 (2.1 GB)"; sleep 1; case "$*" in *torch*) touch "$here/torch-ok";; esac; echo "Successfully installed $4" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  const fakeNvidiaSmi = path.join(setupDir, 'nvidia-smi');
  await fs.writeFile(fakeNvidiaSmi, '#!/bin/sh\ncase "$*" in *memory.total*) echo 24564;; *) echo "NVIDIA GeForce RTX 4090, 580.65.06";; esac\n', { mode: 0o755 });

  // A fake LM Studio home: its server logs quote every request, and deleting from History must clean them.
  const lmsHome = path.join(tmp, 'lmstudio-home');
  await fs.mkdir(path.join(lmsHome, 'server-logs', '2026-10'), { recursive: true });
  // PM_MODEL_HOSTS: model downloads may come from the mock ComfyUI's fake Hugging Face.
  // The studio under test gets a home folder of its own: 📁 Save to… and the folder choosers start there, never in yours.
  const testHome = path.join(tmp, 'studio-home');
  await fs.mkdir(testHome, { recursive: true });
  const appEnv = { ...process.env, HOME: testHome, USERPROFILE: testHome, PORT: String(APP_PORT), PROMPT_MAKER_ELEVENLABS: `http://127.0.0.1:${EL_PORT}`, PROMPT_MAKER_DATA: dataDir, LMS_BIN: fakeLms, XDG_CONFIG_HOME: xdgConfig, XDG_DATA_HOME: xdgData, PM_DESKTOP_DIR: desktopDir, GIO_BIN: '/bin/true', SYSTEMCTL_BIN: fakeSystemctl, SYSTEMD_RUN_BIN: fakeSystemdRun, XDG_MIME_BIN: '/bin/true', PM_MODEL_HOSTS: '127.0.0.1', PROMPT_MAKER_VOICE_PYTHON: path.join(ROOT, 'tests', 'mock-voice-python.sh'), PROMPT_MAKER_VOICE_WORKER: path.join(ROOT, 'tests', 'mock-voice-worker.mjs'), LMSTUDIO_HOME: lmsHome, XDG_CACHE_HOME: path.join(tmp, 'xdg-cache'), PM_PKEXEC_BIN: fakePkexec, PM_GIT_BIN: fakeGit, PM_PYTHON_BIN: fakePython, PM_NVIDIA_SMI_BIN: fakeNvidiaSmi, PM_LSPCI_BIN: '/bin/true', PM_UV_BIN: 'none', PM_LMS_INSTALL_SH: `http://127.0.0.1:${INSTALL_PORT}/install.sh`, PM_FIRST_BRAIN: 'qwen/qwen3-vl-8b', PM_FFMPEG_URL: `http://127.0.0.1:${INSTALL_PORT}/ffmpeg.tar.xz`, PM_HF_API: `http://127.0.0.1:${COMFY_PORT}`, PM_CIVITAI_API: `http://127.0.0.1:${COMFY_PORT}` };
  let app = null;
  let appLog = '';
  // The app server (started again by the test of a restart mid-render; its log is kept across starts).
  const startApp = async () => {
    // Over IPC, so a restart the app does on its own (↻ Restart) comes back here
    // for a fresh start, instead of a detached copy the suite can't stop.
    app = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: appEnv, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    const mark = appLog.length;
    app.stdout.on('data', d => { appLog += d; });
    app.stderr.on('data', d => { appLog += d; });
    app.on('message', m => { if (m?.restart) app.once('exit', () => startApp().catch(err => console.log(`App did not come back: ${err.message}`))); });
    for (let i = 0; i < 80 && !appLog.slice(mark).includes('running at'); i++) await sleep(100);
    if (!appLog.slice(mark).includes('running at')) throw new Error(`App did not start:\n${appLog.slice(mark)}`);
  };
  restartApp = async () => {
    const gone = new Promise(r => app.once('exit', r));
    app.kill('SIGTERM');
    await gone;
    await startApp();
  };
  await startApp();

  const chrome = spawn('google-chrome', [
    '--headless=new', '--enable-unsafe-swiftshader', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${path.join(tmp, 'chrome')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-allow-origins=*',
    '--window-size=1440,900', '--hide-scrollbars', 'about:blank',
  ], { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(150);
    target = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then(r => r.json()).then(l => l.find(t => t.type === 'page')).catch(() => null);
  }
  if (!target) throw new Error('Chrome did not start');
  cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable', 'DOM.enable'].map(m => cdp.send(m)));
  // Every toast, in order, with when it showed: there's one toast slot, and a later toast replaces the one before.
  // And every click and key press that reached the page, so a lost one can be told apart from one the app ignored.
  // The technical cards start folded for a new user; the tests work in them, so here they start open.
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.origin === ${JSON.stringify(APP)} && localStorage.getItem('pm.panels') === null) localStorage.setItem('pm.panels', JSON.stringify({ 'set-lmstudio': false, 'set-comfy': false, 'set-thinking': false, 'set-master': false, 'model-instructions': false, 'model-sizes': false, 'models-defaults': false, 'models-lengths': false }));` });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__toasts = [];
    window.__input = { clicks: 0, keys: 0 };
    addEventListener('click', () => { window.__input.clicks++; }, true);
    addEventListener('keydown', () => { window.__input.keys++; }, true);
    document.addEventListener('DOMContentLoaded', () => {
      const t = document.querySelector('#toast');
      if (t) new MutationObserver(() => { if (!t.hidden) window.__toasts.push({ text: t.textContent, at: Date.now() }); }).observe(t, { attributes: true, attributeFilter: ['hidden'] });
    });` });
  // Reloading with unsaved Settings asks "Leave site?" (on purpose); the tests always leave.
  cdp.on('Page.javascriptDialogOpening', () => cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}));
  cdp.on('Runtime.exceptionThrown', p => problems.push(`exception: ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`));
  cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error' || p.type === 'warning') problems.push(`console.${p.type}: ${p.args.map(a => a.value ?? a.description).join(' ')}`); });
  cdp.on('Log.entryAdded', ({ entry }) => {
    // Deliberate negative tests produce 4xx/5xx from our own API; anything else is a real problem.
    if (entry.level === 'error' && !(entry.source === 'network' && /\/api\//.test(entry.url || ''))) problems.push(`log: ${entry.text} ${entry.url || ''}`);
  });
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); // stable screenshots
  await cdp.send('Browser.grantPermissions', { origin: APP, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }).catch(() => {});
  await viewport(1440, 900);

  const mockCalls = () => mock.log.length;
  const loadAgain = async () => {
    await js('document.querySelector("#llmRefresh").click()');
    await waitFor('document.querySelector("#banner").hidden && document.querySelector("#llmDot").classList.contains("ok")', 'reconnected');
  };
  const lastCall = () => mock.log.at(-1);
  const genDone = () => waitFor('!document.querySelector("#generateBtn").classList.contains("cooking") && document.querySelector("#stopBtn").hidden', 'generation to finish', 15000);

  // 🗑 Delete in the model editor asks in the delete dialog, whatever files the model has.
  const deleteTheModel = async () => {
    await click('#deleteModelBtn');
    await waitFor('document.querySelector("#modelDeleteDlg").open', 'it asks first', 10000);
    await click('#mdGo');
    await waitFor('!document.querySelector("#modelDeleteDlg").open', 'the model is deleted', 10000);
  };

  console.log(`\nPrompt Maker UI tests → screenshots in ${OUT}\n`);

  await test('boot', async () => {
    await goto(`${APP}/`);
    assert(await js('document.querySelector("#view-create").classList.contains("active")'), 'Create view is active');
    eq(await count('.model-card'), BUILT_IN, 'model cards');
    await waitFor('document.querySelector("#llmDot").classList.contains("ok")', 'LLM status dot to be green');
    eq(await value('#llmSelect'), 'mock/vision-8b', 'selected brain');
    assert(!(await visible('#banner')), 'offline banner hidden');
    assert(await visible('#resultsEmpty'), 'empty state visible');
    eq(await js('document.fonts.check("16px Studio")'), true, 'bundled display font loaded');
    await shot('01-create-empty');
  });

  await test('creator experience: task first, optional details, model chooser and reachable results', async () => {
    assert(!(await visible('#assistant')), 'Ask leaves room for the work by default');
    eq(await count('#taskChoices .task-choice'), 6, 'Make is a row of available task buttons');
    assert(await js('[...document.querySelectorAll("#taskChoices .task-choice")].every(b => b.querySelector("svg") && b.title && b.getAttribute("aria-label"))'), 'each task has an icon and an accessible tooltip');
    assert(!(await js('document.querySelector("#quickModelChoice").open')), 'the quick model chooser starts folded');
    await click('#quickModelChoice summary');
    assert(await visible('#targetSelect'), 'opening Model reveals its chooser');
    await click('#taskChoices .task-choice[aria-pressed="true"]');
    assert(await js('document.querySelector("#quickModelChoice").open'), 'picking a task leaves Model open');
    eq(await js('localStorage.getItem("pm.quickModelOpen")'), 'true', 'and Model remembers it was left open');
    await click('#quickModelChoice summary');
    eq(await js('localStorage.getItem("pm.quickModelOpen")'), 'false', 'or folded');
    assert(!(await js('document.querySelector("#modelChoice").open')), 'model choices start folded');
    assert(!(await js('document.querySelector("#modelGuide").open')), 'the guide starts folded');
    assert(!(await js('document.querySelector("#writingOptions").open')), 'precise dials start folded');
    eq(await text('#genLabel'), 'Write prompt', 'review is the safe existing default');
    assert(await visible('#resolution'), 'Size sits in view, next to Shape');
    eq(await text('#resolution option:checked'), 'Medium · 1024×1024', 'it starts on the model\'s usual size, in plain words');
    eq(await js('[...document.querySelectorAll("#resolution option")].map(o => o.value).join("|")'), '736×736|1024×1024|1248×1248|1440×1440|1760×1760|2048×2048|__custom', 'small to about 4 megapixels, all square, then your own');
    await choose('#aspect', '16:9');
    eq(await value('#resolution'), '1344×768', 'the size follows the shape, the model\'s own first');
    await choose('#resolution', '1920×1088');
    await choose('#aspect', '1:1');
    eq(await value('#resolution'), '1440×1440', 'and keeps about the same size');
    await choose('#resolution', '1024×1024');
    await viewport(1280, 800);
    assert(await js('document.querySelector("#theme").getBoundingClientRect().top < innerHeight - 150'), 'idea field is in the first laptop viewport');
    await click('#taskChoices [data-task="edit"]');
    assert((await text('#chosenModel')).includes('Edit'), 'the task chooses an editing model');
    eq(await js('[...document.querySelectorAll("#targetSelect option")].map(o => o.value).sort().join()'), 'flux-3-klein-base-edit,krea-2-raw-i2i,minimax-h3-image-edit,qwen-image-edit', 'Model lists the editing models only');
    await click('#taskChoices [data-task="picture"]');
    await click('#askBtn');
    assert(await visible('#showResults'), 'laptop with Ask has workspace switching');
    await click('#showResults');
    assert(await visible('#resultsEmpty') && !(await visible('#theme')), 'results replace the long form');
    await click('#showCreate');
    assert(await visible('#theme'), 'one click returns to the idea');
    await click('#askBtn');
    await viewport(390, 844, true);
    await click('#showResults');
    assert(await visible('#resultsEmpty'), 'phone results are immediately reachable');
    await click('#showCreate');
    assert(await visible('#theme'), 'phone creation is reachable');
    assert(await js('document.documentElement.scrollWidth <= innerWidth + 1'), 'no sideways scrolling');
    await click('#generateBtn');
    await waitFor('!document.querySelector("#stageError").hidden', 'validation feedback');
    assert(await visible('#stageError'), 'phone validation is visible in Results');
    await click('#stageError .x');
    await click('#showCreate');
    await viewport(1440, 900);
    await click('.tabs [data-view="models"]');
    assert(await visible('#modelCatalog'), 'Models starts as a chooser');
    assert(!(await visible('#modelsPane')), 'editing is behind Customize');
    eq(await count('[data-catalog-use]'), BUILT_IN, 'every model can be chosen');
    await click('[data-catalog-edit="krea2-raw"]');
    assert(await visible('#modelsPane'), 'Customize opens the existing editor');
    const description = await value('#mDesc');
    await type('#mDesc', 'An unsaved description');
    await click('#backToModels');
    assert(await visible('#modelFormMsg'), 'returning to the catalog guards unsaved changes');
    await click('#backToModels');
    await click('[data-catalog-edit="krea2-raw"]');
    eq(await value('#mDesc'), description, 'discarding restores the saved playbook');
    await click('#backToModels');
    await click('[data-catalog-use="krea2-raw"]');
    assert(await visible('#theme'), 'Use this model returns to the idea');
    await goto(`${APP}/#create`);
    eq(await text('#chosenModel'), 'Krea 2 RAW', 'the selected model is remembered');
  });

  await test('workspace redesign: essentials fit, fine-tune stays separate and keyboard navigation works', async () => {
    eq(await js('document.querySelector(\'link[rel="icon"][sizes="16x16"]\').getAttribute("href")'), 'icons/prompt-maker-16.png?v=1.72.4', 'the title bar uses its own fresh 16-pixel icon');
    await goto(`${APP}/#create`);
    await click('#taskChoices [data-task="picture"]');
    for (const [width, height] of [[1440, 900], [1280, 800]]) {
      await viewport(width, height);
      await js('document.querySelector(".director-steps").scrollTop = 0; scrollTo(0, 0)');
      const layout = await js(`(() => {
        const steps = document.querySelector('.director-steps').getBoundingClientRect();
        return ['#taskChoices', '#quickModelChoice', '#theme', '#aspect', '#resolution', '#varSeg', '#openCreateOptions'].map(sel => {
          const r = document.querySelector(sel).getBoundingClientRect();
          return { sel, top: r.top, bottom: r.bottom, visible: r.top >= steps.top && r.bottom <= steps.bottom + 1 };
        });
      })()`);
      assert(layout.every(r => r.visible), `essential controls fit at ${width}×${height}: ${JSON.stringify(layout)}`);
      assert(await js('document.querySelector("#generateBtn").getBoundingClientRect().bottom <= innerHeight'), 'main action stays in the viewport');
    }
    const height = await js('document.querySelector(".director-steps").scrollHeight');
    await click('#openCreateOptions');
    assert(await js('document.querySelector("#createOptions").matches(":modal")'), 'Fine-tune is a modal, with focus contained');
    assert(await js('document.querySelector("#createOptions").getBoundingClientRect().width > 700'), 'details have room on a laptop');
    await click('#tuneRender');
    await press('End');
    eq(await js('document.activeElement.id'), 'tuneWriting', 'End selects Writing');
    assert(await visible('#temperature'), 'writing controls appear without nested folds');
    await press('Home');
    eq(await js('document.activeElement.id'), 'tuneRender', 'Home selects Rendering');
    await click('#tuneLook');
    assert(await visible('#lookRow'), 'looks are directly reachable');
    await click('#lookAdd');
    await click('#lkSave');
    await toastText('name');
    assert(await js('document.querySelector("#createOptions").contains(document.querySelector("#toast")) && document.querySelector("#toast").checkVisibility()'), 'validation feedback stays inside the modal');
    await click('#lkCancel');
    await press('Escape');
    assert(!(await js('document.querySelector("#createOptions").open')), 'Escape closes Fine-tune');
    eq(await js('document.activeElement.id'), 'openCreateOptions', 'focus returns to the opener');
    eq(await js('document.querySelector(".director-steps").scrollHeight'), height, 'options do not extend the setup column');
    // A desktop session may still remember Results as its narrow-screen pane.
    await js('document.querySelector("#showResults").click()');
    await click('#openCreateOptions');
    await viewport(390, 844, true);
    assert(await visible('#createOptions'), 'an open dialog stays visible when narrowing a results workspace');
    await click('#tuneWriting');
    assert(await js('document.querySelector("#createOptions").scrollWidth <= document.querySelector("#createOptions").clientWidth + 1'), 'Fine-tune fits a phone');
    const calls = mockCalls();
    await click('#temperature');
    await press('Enter');
    eq(mockCalls(), calls, 'Enter in Fine-tune never generates');
    await click('#doneCreateOptions');
    await viewport(1440, 900);
    await click('label:has(#manualMode)');
    await click('#openCreateOptions');
    assert(!(await visible('#tuneLook')) && !(await visible('#tuneWriting')), 'word-for-word mode only offers controls it uses');
    assert(await visible('#tuneRender'), 'rendering stays available');
    await click('#doneCreateOptions');
    await click('label:has(#manualMode)');
    await goto(`${APP}/#create`);
  });


  await test('size: one recommended choice per shape, including Dirty-Moss when every size fits', async () => {
    const pick = async id => { await js(`document.querySelector('.model-card[data-id="${id}"]').click()`); await sleep(200); };
    const first = () => text('#resolution option:first-of-type'); // the first option in the menu
    const was = await js('JSON.parse(localStorage.getItem("pm.modelId"))');
    await pick('krea2-raw');
    assert(!(await text('#resolution')).includes('Recommended') && !(await visible('#sizeAdvice')), 'no recommendation without published guidance');
    await pick('dirty-moss');
    await choose('#aspect', '1:1');
    eq(await first(), '★ Recommended · 1280×1280', 'the square menu leads with one concrete choice');
    eq(await js('document.querySelector("#resolution").firstElementChild.label'), 'Sateluco recommends', 'under a heading of its own, like the groups below it');
    assert(!(await text('#resolution')).includes('Standard'), 'no size is called Standard: only Recommended means "use this one"');
    eq(await text('#resolution option:checked'), await first(), 'the recommendation follows the shape');
    eq(await js('[...document.querySelector("#resolution").options].filter(o => o.value === "1280×1280").length'), 1, 'the size appears only once');
    await choose('#resolution', '2048×2048');
    await pick('moss-image');
    await pick('dirty-moss');
    eq(await value('#resolution'), '2048×2048', 'a saved alternative stays selected');
    eq(await text('#sizeAdvice button'), '★ Use recommended · 1280×1280', 'the recommended size is visible even with the menu closed');
    assert(await js('document.querySelector("#sizeAdvice button").classList.contains("btn")'), 'as a button, not a line of small text');
    await shot('size-use-recommended');
    await click('#sizeAdvice button');
    eq(await value('#resolution'), '1280×1280', 'one click restores the recommended pick');
    assert(!(await visible('#sizeAdvice')), 'the shortcut disappears once selected');
    await choose('#aspect', '4:5');
    eq(await text('#resolution option:checked'), '★ Recommended · 1152×1440', 'portrait gets its own model preset');
    await pick('moss-image');
    eq(await first(), '★ Recommended · 1024×1024', 'MOSS starts at its own default');
    eq(await text('#resolution option:checked'), await first(), 'a model you have not set a size for starts on its recommended size');
    eq(await js(`Array.from(document.querySelector('#resolution optgroup[label="Also in range"]').children, o => o.value).join("|")`), '1248×1248|1440×1440', 'the other in-range sizes are still available');
    for (const [size, warning] of [['2048×2048', 'Bigger'], ['736×736', 'Smaller']]) {
      await choose('#resolution', size);
      assert((await text('#sizeAdvice')).includes(`${warning} than OpenMOSS recommends.`), 'out-of-range sizes explain the tradeoff');
      await click('#sizeAdvice button');
      eq(await value('#resolution'), '1024×1024', 'both shortcuts use the same first choice');
    }
    await pick('minimax-h3-image');
    eq(await first(), '★ Recommended · 2048×2048', 'a model with smaller exports starts with its native size');
    eq(await text('#resolution option:checked'), await first(), 'and that size is the one picked');
    await choose('#resolution', '1024×1024');
    assert((await text('#sizeAdvice')).includes('Drawn at the size MiniMax recommends'), 'a small export explains the resize');
    await click('#sizeAdvice button');
    await pick(was);
  });

  await test('shape menu: Shape opens as tiles, the same picture cropped to each shape, each with the size it gets', async () => {
    const pick = async id => { await js(`document.querySelector('.model-card[data-id="${id}"]').click()`); await sleep(200); };
    const open = () => js('document.querySelector("#shapeMenu").matches(":popover-open")');
    const was = await js('JSON.parse(localStorage.getItem("pm.modelId"))');
    await pick('dirty-moss');
    await choose('#aspect', '1:1');
    await click('#aspect');
    await waitFor('document.querySelector("#shapeMenu").matches(":popover-open")', 'the tiles open in place of the dropdown');
    eq(await count('#shapeTiles .shape-tile'), 8, 'one tile for each of the model\'s eight shapes');
    eq(await js('new Set([...document.querySelectorAll("#shapeTiles img")].map(i => i.getAttribute("src"))).size'), 1, 'the same picture in every tile');
    await waitFor('[...document.querySelectorAll("#shapeTiles img")].every(i => i.complete && i.naturalWidth > 0)', 'the sample picture loads');
    assert(await js(`[...document.querySelectorAll('#shapeTiles .shape-tile')].every(t => { const [w, h] = t.dataset.value.split(':').map(Number); const r = t.querySelector('.st-pic').getBoundingClientRect(); return Math.abs(r.width / r.height - w / h) < 0.06; })`), 'each tile is drawn in its own shape');
    eq(await text('#shapeTiles .shape-tile[aria-selected="true"] b'), 'Square', 'the shape in use is marked');
    eq(await text('#shapeTiles .shape-tile[data-value="4:5"] .st-size'), '1152×1440', 'each tile says the size that shape gets');
    assert(await js('(() => { const r = document.querySelector("#shapeMenu").getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()'), 'the menu fits in the window');
    await shot('shape-menu');
    await click('#shapeTiles .shape-tile[data-value="4:5"]');
    eq(await value('#aspect'), '4:5', 'a click on a tile picks the shape');
    eq(await value('#resolution'), '1152×1440', 'with the size the tile promised');
    assert(!(await open()), 'and the menu closes');
    // By keyboard: Space opens it on the shape in use, the arrows move, Enter picks, Escape leaves it as it was.
    await js('document.querySelector("#aspect").focus()');
    await press(' ');
    await waitFor('document.activeElement?.dataset.value === "4:5"', 'Space opens it, on the shape in use');
    await press('ArrowDown');
    eq(await js('document.activeElement.dataset.value'), '1:1', 'an arrow moves to the tile below');
    await press('Enter');
    eq(await value('#aspect'), '1:1', 'Enter picks it');
    eq(await js('document.activeElement.id'), 'aspect', 'and focus is back on Shape');
    await press(' ');
    await waitFor('document.querySelector("#shapeMenu").matches(":popover-open")', 'open again');
    await press('Escape');
    assert(!(await open()), 'Escape closes it');
    eq(await value('#aspect'), '1:1', 'and changes nothing');
    await pick(was);
  });

  await test('studio navigation: every page, mobile menu, settings sections and pipeline keyboard', async () => {
    assert(await js('(() => { const ids = [...document.querySelectorAll("[id]")].map(el => el.id); return new Set(ids).size === ids.length; })()'), 'every control has a unique identity');
    const pages = ['create', 'gallery', 'video-editor', 'history', 'models', 'brains', 'voices', 'chains', 'batches', 'jobs', 'settings'];
    for (const width of [1440, 900, 390]) {
      await viewport(width, 900, width === 390);
      for (const page of pages) {
        await click(`.tabs [data-view="${page}"]`);
        eq(await js('document.querySelector(".view.active").id'), `view-${page}`, `${page} opens at ${width}`);
        assert(await js('document.documentElement.scrollWidth <= innerWidth + 1'), `${page} fits at ${width}`);
      }
    }
    assert(await js('document.querySelector("#studioSidebar").inert'), 'closed mobile navigation cannot receive focus');
    await click('#navToggle');
    assert(await js('!document.querySelector("#studioSidebar").inert && document.querySelector("#studioSidebar").contains(document.activeElement)'), 'opening navigation focuses the current page');
    await press('Escape');
    eq(await js('document.activeElement.id'), 'navToggle', 'Escape returns focus to navigation');
    await viewport(1440, 900);
    assert(await js('!document.querySelector("#studioSidebar").inert'), 'desktop navigation is reachable again');
    await click('[data-settings-tab="prompting"]');
    const max = await value('#sMax');
    await type('#sMax', '4096');
    await click('[data-settings-tab="rendering"]');
    assert(!(await visible('#sMax')), 'unselected settings are out of the way');
    assert(await js('[...document.querySelectorAll("[data-settings-group]:not(.settings-visible)")].every(el => !el.getClientRects().length)'), 'only the selected Settings section is visible');
    await click('.tabs [data-view="brains"]');
    await click('.tabs [data-view="settings"]');
    await click('[data-settings-tab="prompting"]');
    eq(await value('#sMax'), '4096', 'unsaved settings survive section and page changes');
    await type('#sMax', max);
    await click('#settingsForm button[type="submit"]');
    await click('.tabs [data-view="create"]');
    await click('#tabRenders');
    await press('End');
    eq(await js('document.activeElement.id'), 'tabPipeline', 'End reaches Pipeline');
    assert(await visible('#pipelinePane'), 'Pipeline is visible');
    await press('Home');
    eq(await js('document.activeElement.id'), 'tabRenders', 'Home reaches renders');
    await click('#tabTakes');
    await goto(`${APP}/#models/brains`);
    assert(await js('document.querySelector("#view-brains").classList.contains("active")'), 'old Brains links still work');
    await goto(`${APP}/#create`);
  });

  await test('validation: nothing to work with', async () => {
    await type('#theme', '');
    await click('#generateBtn');
    assert(await visible('#stageError'), 'error card shown');
    assert((await text('#stageError')).includes('Give me something'), 'friendly validation message');
    await click('#stageError .x');
    assert(!(await visible('#stageError')), 'error dismissed');
  });

  await test('surprise me and try chips fill the theme', async () => {
    await click('#surpriseBtn');
    assert((await value('#theme')).length > 10, 'surprise filled theme');
    await click('#tryChips button');
    assert((await value('#theme')).includes('beach'), 'try chip filled beach theme');
  });

  await test('❓ Help: the guide inside the app, with topics, a search that marks what it finds, links that stay inside, and Back', async () => {
    await click('.tabs button[data-view="help"]');
    await waitFor('document.querySelector("#view-help").classList.contains("active") && document.querySelectorAll("#helpArticle .help-start").length > 8', 'the first page, with its shortcuts');
    eq(await text('#helpArticle h1'), 'How can we help?', 'it opens on the first page');
    assert((await text('#helpTopics')).includes('Troubleshooting') && (await text('#helpTopics')).includes('What\'s new') && !(await text('#helpTopics')).includes('Development'), 'every topic a creator needs, in a list');
    await shot('02a-help');
    // A shortcut opens its page, at that part.
    await js('[...document.querySelectorAll("#helpArticle .help-start")].find(b => b.textContent.includes("LoRA")).click()');
    await waitFor('location.hash === "#help/loras" && document.querySelector("#helpArticle h1")?.textContent === "Rendering with ComfyUI (optional)"', 'the LoRAs part of its topic, with an address of its own');
    assert(await js('(() => { const r = document.querySelector("#help-loras").getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })()'), 'scrolled to it');
    eq(await text('#helpTopics .help-subs [aria-current="true"]'), 'LoRAs', 'and the list says where you are');
    // A link in the text stays inside the help.
    await js('document.querySelector("#helpArticle a[data-help]").click()');
    await waitFor('location.hash.startsWith("#help/") && location.hash !== "#help/loras"', 'a link leads to another help page');
    await js('history.back()');
    await waitFor('location.hash === "#help/loras" && !!document.querySelector("#help-loras")', 'Back comes back');
    // The search: every word, marked where it is.
    await type('#helpSearch', 'seed fixed');
    await waitFor('document.querySelectorAll("#helpArticle [data-hit]").length > 0', 'places found');
    assert((await text('#helpArticle h1')).includes('for “seed fixed”') && (await count('#helpArticle [data-hit] mark')) > 0, `the results, the words marked: ${await text('#helpArticle h1')}`);
    await click('#helpArticle [data-hit]');
    await waitFor('document.querySelectorAll("#helpArticle mark").length > 0 && !document.querySelector("#helpArticle [data-hit]")', 'its page, with the words marked');
    assert(await js('(() => { const r = document.querySelector("#helpArticle mark").getBoundingClientRect(); return r.width > 0; })()'), 'in sight');
    await type('#helpSearch', 'qqqzzz');
    await waitFor('(document.querySelector("#helpArticle h1")?.textContent || "").startsWith("Nothing for")', 'nothing found says so');
    assert(await visible('#helpArticle [data-help-ask]'), 'and offers the assistant');
    // A page's address opens it directly, and a picture opens large.
    await goto(`${APP}/#help/troubleshooting`);
    await waitFor('document.querySelector("#helpArticle h1")?.textContent === "Troubleshooting" && document.querySelectorAll("#helpArticle details").length > 10', 'opened by its address');
    await goto(`${APP}/#help/create`);
    await waitFor('!!document.querySelector("#helpArticle figure img")', 'a page with a picture');
    await js('document.querySelector("#helpArticle figure a").click()');
    await waitFor('document.querySelector("#helpShot").open && document.querySelector("#helpShotImg").src.includes("/help/screenshots/create.png")', 'the picture, large');
    await press('Escape');
    eq((await fetch(`${APP}/help/screenshots/..%2Fguide.md`)).status, 404, 'only the guide\'s pictures are served there');
    await click('.tabs button[data-view="create"]');
  });

  await test('clear empties the theme, undo brings it back', async () => {
    const orig = await value('#theme');
    await type('#theme', '');
    assert(await js('document.querySelector("#themeClear").disabled'), 'nothing to clear: greyed out');
    await type('#theme', 'a fox in the snow');
    await click('#themeClear');
    eq(await value('#theme'), '', 'theme cleared');
    await click('#themeUndo');
    eq(await value('#theme'), 'a fox in the snow', 'undo restored theme');
    await type('#theme', orig);
  });

  await test('generate 2 takes (theme only)', async () => {
    await click('.model-card[data-id="krea2-raw"]');
    await click('#varSeg button[data-value="2"]');
    eq(await text('#genLabel'), 'Write 2 prompts', 'button label');
    await type('#theme', 'woman at beach with soda in her hand');
    const before = mockCalls();
    await click('#generateBtn');
    await waitFor('document.querySelector("#generateBtn").classList.contains("cooking")', 'busy state');
    eq(await text('#genLabel'), 'Line up another', 'while it cooks the button lines up the next one');
    assert((await text('#outcomeHint')).includes('Writing prompt…'), 'and what is cooking shows above it');
    await waitFor('[...document.querySelectorAll(".take .prompt-view")].some(v => !v.hidden)', 'streaming text');
    await shot('02-streaming');
    await genDone();
    eq(await count('.take'), 2, 'two takes');
    eq(await count('.take .prompt-text:not([hidden])'), 2, 'both takes finished');
    eq(await text('.take:nth-child(1) .take-title'), 'Take 1', 'take title');
    assert((await text('.take:nth-child(1) .meter')).includes('target'), 'word meter shows target');
    assert((await text('#stageHead')).includes('Mock Vision 8B'), 'stage head names the brain');
    eq(await text('#historyBadge'), '1', 'history badge');
    eq(mockCalls() - before, 2, 'two LLM calls');
    eq(mock.log.at(-1).reasoning_effort, 'none', 'thinking is off by default');
    assert(JSON.stringify(mock.log.at(-1).messages).includes('VARIATION 2 OF 2'), 'second take asked for a different variation');
    assert((await value('.take:nth-child(2) .prompt-text')).startsWith('Alternate take 2'), 'take 2 text');
    await shot('03-two-takes', { full: true });
    // The bar over the takes stays under the tabs while the takes scroll by.
    const bar = () => js(`(() => { const s = document.querySelector('#stage'); const h = document.querySelector('#stageHead').getBoundingClientRect(); const t = document.querySelector('.stage-tabs').getBoundingClientRect(); return { scrolled: s.scrollTop, gap: Math.round(h.top - t.bottom), onTop: document.elementFromPoint(h.left + 60, h.top + h.height / 2)?.closest('#stageHead') !== null }; })()`);
    await js(`document.querySelector('#stage').scrollTop = 1e6`);
    const at = await bar();
    assert(at.scrolled > 100 && Math.abs(at.gap) <= 2 && at.onTop, `scrolled down, the bar is still there: ${JSON.stringify(at)}`);
    await shot('03a-takes-scrolled');
    await js(`document.querySelector('#stage').scrollTop = 0`);
  });

  await test('refine with a quick chip + version paging', async () => {
    await click('.take:nth-child(1) .refine input');
    await click('.take:nth-child(1) .chips button[data-instr="Shorter"]');
    await waitFor('document.querySelector(".take:nth-child(1) .vlabel")?.textContent === "v2/2"', 'v2/2');
    assert((await value('.take:nth-child(1) .prompt-text')).startsWith('Revised to be shorter'), 'refined text shown');
    assert((await text('.take:nth-child(1) .change')).includes('Shorter'), 'change label');
    await click('.take:nth-child(1) .versions .prev');
    eq(await text('.take:nth-child(1) .vlabel'), 'v1/2', 'paged back');
    assert((await value('.take:nth-child(1) .prompt-text')).startsWith('A candid'), 'original text');
    await click('.take:nth-child(1) .versions .next');
    eq(await text('.take:nth-child(1) .vlabel'), 'v2/2', 'paged forward');
    // A take filled while another tab is showing can't be measured: coming back to the takes measures it.
    await click('#tabRenders');
    const before = await value('.take:nth-child(1) .prompt-text');
    await js(`(() => { const ta = document.querySelector('.take:nth-child(1) .prompt-text'); ta.style.height = '40px'; ta.value += ' More words.'.repeat(80); return 1; })()`);
    await click('#tabTakes');
    assert(await js(`(() => { const ta = document.querySelector('.take:nth-child(1) .prompt-text'); return ta.clientHeight >= ta.scrollHeight; })()`), 'the take fits its text after the tab switch');
    await js(`(() => { document.querySelector('.take:nth-child(1) .prompt-text').value = ${JSON.stringify(before)}; return 1; })()`);
  });

  await test('refine an older version (no fake manual edit)', async () => {
    await click('.take:nth-child(1) .versions .prev');
    eq(await text('.take:nth-child(1) .vlabel'), 'v1/2', 'viewing v1');
    await click('.take:nth-child(1) .refine input');
    await click('.take:nth-child(1) .chips button[data-instr="More detailed"]');
    await waitFor('document.querySelector(".take:nth-child(1) .vlabel")?.textContent === "v3/3"', 'v3/3 (not v4/4)');
    assert((await text('.take:nth-child(1) .change')).includes('More detailed'), 'latest is the refine');
    // 🕘 Changes: both requests, the latest first, in a list that opens over the take; a click shows the version one made.
    const asked = '.take:nth-child(1) .changes';
    eq(await text(`${asked} summary`), '🕘 2 changes', 'the line under the prompt counts what you asked for');
    const tall = await js('document.querySelector(".take:nth-child(1)").offsetHeight');
    await click(`${asked} summary`);
    assert(await visible(`${asked} .change-item`), 'a click opens the list');
    await shot('04a-changes');
    eq(await js('document.querySelector(".take:nth-child(1)").offsetHeight'), tall, 'over the take: nothing moves');
    eq(await js(`[...document.querySelectorAll(${q(`${asked} .change-item`)})].map(b => b.textContent + (b.getAttribute('aria-current') ? ' *' : '')).join(' | ')`), 'v3More detailed * | v2Shorter', 'every request with its version, the one on screen marked');
    await click(`${asked} .change-item[data-v="1"]`);
    eq(await text('.take:nth-child(1) .vlabel'), 'v2/3', 'a click shows the version that request made');
    assert((await value('.take:nth-child(1) .prompt-text')).startsWith('Revised to be shorter') && await js(`document.querySelector(${q(`${asked} .change-item[data-v="1"]`)}).getAttribute('aria-current') === 'true'`), 'its text, and the mark moves');
    assert(!(await js(`document.querySelector(${q(asked)}).open`)), 'the list closes on a pick');
    await click(`${asked} summary`);
    await click('.take:nth-child(1) .prompt-text');
    assert(!(await js(`document.querySelector(${q(asked)}).open`)), 'and on a click elsewhere');
    await click(`${asked} summary`);
    await click(`${asked} .change-item[data-v="2"]`);
    eq(await text('.take:nth-child(1) .vlabel'), 'v3/3', 'and back to the latest');
    assert(await js('document.querySelector(".take:nth-child(2) .changes").hidden'), 'a take nothing was asked of shows no list');
  });

  await test('refine by typing + Enter keeps focus', async () => {
    await type('.take:nth-child(2) .refine input', 'make it golden hour');
    await press('Enter');
    eq(await value('.take:nth-child(2) .refine input'), '', 'the box is empty the moment the change is sent');
    await waitFor('document.querySelector(".take:nth-child(2) .vlabel")?.textContent === "v2/2"', 'take 2 v2/2');
    eq(await value('.take:nth-child(2) .refine input'), '', 'refine input cleared');
    assert(await js('document.activeElement === document.querySelector(".take:nth-child(2) .refine input")'), 'focus back in the tweak box');
    eq(`${await text('.take:nth-child(2) .changes summary')} | ${await text('.take:nth-child(2) .changes .change-item')}`, '🕘 1 change | v2make it golden hour', 'what you typed is kept under 🕘 Changes');
  });

  await test('manual edit + save as version', async () => {
    await type('.take:nth-child(1) .prompt-text', ' Extra sparkle.', { clear: false });
    assert(await visible('.take:nth-child(1) .save-edit'), 'save edit button appears');
    await click('.take:nth-child(1) .save-edit');
    await waitFor('document.querySelector(".take:nth-child(1) .vlabel")?.textContent === "v4/4"', 'v4/4 after save');
    assert((await text('.take:nth-child(1) .change')).includes('manual edit'), 'labelled as manual edit');
    eq(await text('.take:nth-child(1) .changes summary'), '🕘 2 changes', 'your own edit is not a change you asked the Brain for');
  });

  await test('unsaved edit survives paging', async () => {
    await type('.take:nth-child(1) .prompt-text', ' Another line.', { clear: false });
    await click('.take:nth-child(1) .versions .prev');
    await waitFor('document.querySelector(".take:nth-child(1) .vlabel")?.textContent === "v4/5"', 'edit auto-saved as v5, now viewing v4');
    await click('.take:nth-child(1) .versions .next');
    assert((await value('.take:nth-child(1) .prompt-text')).endsWith('Another line.'), 'edit kept');
  });

  await test('a prompt you delete comes back with what you were changing; two windows each keep their own change', async () => {
    const box = '.take:nth-child(1) .prompt-text', edits = () => js('JSON.parse(localStorage.getItem("pm.takeEdits") || "[]").map(d => d.text)');
    const set = body => fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const was = await value(box), version = await text('.take:nth-child(1) .vlabel'), count = await js('document.querySelectorAll(".take").length');
    const warned = await js('localStorage.getItem("pm.deleteWarned")');
    await js('localStorage.setItem("pm.deleteWarned", "true")');
    const remove = async () => { await click('.take:nth-child(1) .take-del'); await click('.take:nth-child(1) .take-del'); };
    await type(box, ' Green coat.', { clear: false });
    // The same prompt, changed in another window: its change stays its own.
    await js(`(() => { const [mine] = JSON.parse(localStorage.getItem("pm.takeEdits")); localStorage.setItem("pm.takeEdits", JSON.stringify([{ ...mine, page: "another", text: "Theirs.", at: Date.now() }, mine])); })()`);
    await type(box, ' Hat.', { clear: false });
    eq((await edits()).join('|'), `${was} Green coat. Hat.|Theirs.`, 'both are kept');
    // A delete that can't be brought back is never done when you were told it can.
    await set({ dodWipe: true });
    await remove();
    await toastText('Nothing was deleted');
    await set({ dodWipe: false });
    await js(`(() => { const real = window.realFetch ||= window.fetch; window.fetch = (url, o) => (url === '/api/deleted' && o?.method === 'POST' ? Promise.resolve(new Response('{"error":"Not found"}', { status: 404 })) : real(url, o)); })()`);
    await sleep(300);
    await remove();
    await toastText('Restart it first');
    await js('window.fetch = window.realFetch');
    eq(await js('document.querySelectorAll(".take").length'), count, 'it is still there');
    // Deleted, and brought back.
    await sleep(300);
    await remove();
    await toastText('Take deleted');
    await waitFor(`document.querySelectorAll(".take").length === ${count - 1}`, 'gone');
    await click('.tabs button[data-view="history"]');
    await click('#historyDeleted');
    const card = '#recentlyDeleted .earlier-card[data-kind="take"]';
    await waitFor(`document.querySelector('${card}')`, 'in Recently deleted');
    assert((await text(`${card} p`)).startsWith(was.slice(0, 30)), 'with its own words under the idea');
    await click(`${card} .primary`);
    await waitFor(`document.querySelector('${card} .primary').textContent === 'Show me'`, 'back');
    await click(`${card} .primary`);
    await waitFor(`document.querySelector("${box}")?.value.endsWith("Green coat. Hat.")`, 'on Create, with the change', 8000);
    eq(await js('document.querySelectorAll(".take").length'), count, 'where it was');
    eq(await text('.take:nth-child(1) .vlabel'), version, 'and nothing was saved over it');
    await js('localStorage.setItem("pm.takeEdits", JSON.stringify(JSON.parse(localStorage.getItem("pm.takeEdits")).filter(d => d.page !== "another")))');
    await type(box, was);
    eq((await edits()).length, 0, 'nothing left behind');
    if (warned == null) await js('localStorage.removeItem("pm.deleteWarned")');
  });

  await test('an edit to a prompt is never lost: a failed save, typing while it saves, and a reload', async () => {
    const box = '.take:nth-child(1) .prompt-text', label = () => text('.take:nth-child(1) .vlabel');
    const patches = how => js(`(() => { const real = window.realFetch ||= window.fetch; window.fetch = async (url, o) => { if (o?.method === 'PATCH' && String(url).includes('/api/history/')) { ${how} } return real(url, o); }; })()`);
    const was = await value(box);
    await patches("throw new TypeError('Failed to fetch');");
    await type(box, ' Red scarf.', { clear: false });
    await click('.take:nth-child(1) .save-edit');
    await toastText("isn't saved yet");
    eq(await value(box), `${was} Red scarf.`, 'the words stay in the box');
    eq(await label(), 'v5/5', 'and no version is claimed');
    await click('.take:nth-child(1) .versions .prev');
    await sleep(400);
    eq(await label(), 'v5/5', 'paging waits for it too');
    eq(await value(box), `${was} Red scarf.`, 'still there');
    // Typing goes on while a save is on its way.
    await patches('await new Promise(r => setTimeout(r, 900));');
    await click('.take:nth-child(1) .save-edit');
    await type(box, ' Blue hat.', { clear: false });
    await waitFor('document.querySelector(".take:nth-child(1) .vlabel").textContent === "v6/6"', 'saved');
    eq(await value(box), `${was} Red scarf. Blue hat.`, 'what was typed meanwhile is still there');
    assert(await visible('.take:nth-child(1) .save-edit'), 'and can be saved');
    // A reload without saving.
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(200);
    await goto(`${APP}/#create`);
    await toastText("isn't saved yet");
    await js('document.querySelector("#toast .toast-act").click()');
    await waitFor('document.querySelector(".take:nth-child(1) .prompt-text")?.value.endsWith("Blue hat.")', 'back on its take');
    await click('.take:nth-child(1) .save-edit');
    await waitFor('document.querySelector(".take:nth-child(1) .vlabel").textContent === "v7/7"', 'saved at last');
    eq(await js('JSON.parse(localStorage.getItem("pm.takeEdits") || "[]").length'), 0, 'nothing left behind');
    // The takes as the next steps know them.
    await type(box, `${was}`);
    await click('.take:nth-child(1) .save-edit');
    await waitFor('document.querySelector(".take:nth-child(1) .vlabel").textContent === "v8/8"', 'as before');
  });

  await test('copy + copy all', async () => {
    await click('.take:nth-child(1) .copy');
    await waitFor('document.querySelector(".take:nth-child(1) .copy").textContent.includes("Copied")', 'copied feedback');
    const clip = await js('navigator.clipboard.readText().catch(() => null)');
    if (clip !== null) assert(clip.endsWith('Another line.'), 'clipboard has take 1');
    await click('#copyAllBtn');
    await waitFor('document.querySelector("#copyAllBtn").textContent.includes("Copied")', 'copy all feedback');
    const all = await js('navigator.clipboard.readText().catch(() => null)');
    if (all !== null) assert(all.includes('--- Take 2 ---'), 'takes are clearly separated');
  });

  await test('image upload + animate on a video model', async () => {
    await setFiles('#imageInput', [fixture]);
    await waitFor('!document.querySelector(".dz-preview").hidden', 'image preview');
    assert(await visible('#roleBlock'), 'role picker visible');
    assert(!(await visible('#roleBlock [data-value="animate"]')), 'no animate for image model');
    // 640×400 (1.6) → Krea's closest ratio is 3:2, and the resolution follows.
    eq(await value('#aspect'), '3:2', 'aspect matched to the image');
    eq(await value('#resolution'), '1216×832', 'resolution matches the aspect');
    assert(await visible('#aspectNote'), '"from image" note');
    await toastText('aspect set to 3:2');
    await click('.model-card[data-id="moss-image-pose"]');
    eq(await text('#imageStepTitle'), 'Pose', 'the picture is a pose guide');
    assert(!(await visible('#roleBlock')), 'a pose has no role to pick');
    assert(await visible('#roleHint') && (await text('#roleHint')).includes('picture sets the body position'), 'explains the pose under the picture');
    await click('.model-card[data-id="krea2-raw"]');
    assert(await visible('#roleBlock') && !(await text('#roleHint')).includes('body position'), 'the ordinary image roles return');
    await click('.model-card[data-id="ltx-2-3"]');
    // A video's first frame sets its shape: no LTX preset fits 1.6, so it gets the image's own ratio.
    eq(await value('#aspect'), '8:5', 'LTX takes the image\'s own ratio');
    eq(await text('#aspect option:checked'), 'Landscape · 8:5 🖼️', 'and says so');
    eq(await js('[...document.querySelectorAll("#resolution option")].map(o => o.value).join("|")'), '928×576|1216×768|1600×992|1824×1152|2432×1504|3648×2272|__custom', 'its sizes and the ladder, drawn in that shape');
    eq(await value('#resolution'), '1824×1152', 'the one nearest the 1080p it had');
    assert(await visible('#aspectNote'), '"from image" note on the video model too');
    assert(await visible('#roleBlock [data-value="animate"]'), 'animate for video model');
    assert(await visible('#durationField'), 'duration shown for video');
    eq(await js('document.querySelector("#duration").type'), 'number', 'Duration is a number box, seconds');
    assert(Number(await value('#duration')) >= 1, `it starts at the model's first length: ${await value('#duration')}`);
    // The Shape tiles show your own picture, cropped to each shape (its own shape among them).
    await click('#aspect');
    await waitFor('document.querySelector("#shapeMenu").matches(":popover-open")', 'the Shape tiles');
    eq(await count('#shapeTiles .shape-tile'), 4, 'the model\'s three shapes and the picture\'s own');
    assert(await js('[...document.querySelectorAll("#shapeTiles img")].every(i => i.src === document.querySelector("#imagePreview").src)'), 'each tile shows the picture you added');
    assert((await text('#shapeMenuNote')).includes('Your picture'), 'and says so');
    await press('Escape');
    // Any length up to five minutes can be typed; past the model's own longest, a line says what to expect.
    const seconds0 = await value('#duration');
    assert(!(await visible('#durationAdvice')), 'no note at a length the model is made for');
    await choose('#duration', '999');
    eq(await value('#duration'), '300', 'the box takes up to 300 seconds');
    await choose('#duration', '45');
    assert((await text('#durationAdvice')).includes('Longer than LTX 2.3 is made for (20 s)'), 'past the model\'s longest, it says what to expect');
    await click('#durationAdvice button');
    eq(await value('#duration'), '20', 'one click goes back to the model\'s longest');
    assert(!(await visible('#durationAdvice')), 'and the note leaves');
    await choose('#duration', '45');
    await click('#roleBlock [data-value="animate"]');
    assert((await text('#roleHint')).includes('frame one'), 'animate hint');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'a gust of wind blows through');
    await click('#generateBtn');
    await waitFor('[...document.querySelectorAll(".take .status")].some(s => s.textContent.includes("Studying"))', '"Studying your image" status');
    await genDone();
    assert(JSON.stringify(lastCall().messages).includes('image_url'), 'image sent to the LLM');
    assert(JSON.stringify(lastCall().messages).includes('role = \\"animate\\"'), 'animate role sent');
    assert(JSON.stringify(lastCall().messages).includes('Clip duration: 45s'), 'the Brain is told the 45 seconds');
    eq(JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8'))[0].duration, '45s', 'and the take keeps them');
    await choose('#duration', seconds0);
    eq(await text('#historyBadge'), '2', 'history badge 2');
    // 🎲 Surprise me with a first frame in: the Brain looks at the picture and the look, and keeps the words typed.
    await click('#lookRow button[data-value="dreamy"]');
    await type('#theme', 'playful woman');
    const idea = 'she spins and laughs as the camera floats around her';
    const asked = from => JSON.stringify(mock.log.slice(from).find(b => b.messages[0].content.startsWith('You suggest one surprising idea'))?.messages || '');
    let from = mockCalls();
    await click('#surpriseBtn');
    await waitFor(`document.querySelector("#theme").value === ${JSON.stringify(idea)}`, 'the idea from the picture, unquoted');
    const first = asked(from);
    assert(first.includes('image_url') && first.includes('first frame') && first.includes('Dreamy') && first.includes('playful woman'), 'it saw the picture, the look and the words typed');
    assert(await visible('#themeUndo'), 'the words typed are one click back');
    from = mockCalls();
    await click('#surpriseBtn');
    await waitFor('!document.querySelector("#surpriseBtn").hasAttribute("aria-busy")', 'a second idea asked');
    const second = asked(from);
    assert(second.includes('Not one of these') && !second.includes('They wrote'), 'the next one differs and isn\'t built on the last idea');
    // While the Brain looks, the button turns into Stop and the step's title line says what's happening (a blink alone was missed).
    await type('#theme', 'SLOWTEST playful woman');
    await click('#surpriseBtn');
    await waitFor('!document.querySelector("#themeWorking").hidden && document.querySelector("#surpriseBtn").textContent.includes("Stop")', 'the button says Stop and the title line says it is looking');
    assert(/^🎲 (Looking at your picture|Studying your image)…$/.test(await text('#themeWorking')), 'what it is doing, in words (the Brain\'s own status takes over the line)');
    assert(!(await visible('#themeOpt')), 'the working line takes the place of "optional"');
    await waitFor(`document.querySelector("#theme").value === ${JSON.stringify(idea)}`, 'the idea arrives');
    assert(await js('document.querySelector("#themeWorking").hidden && document.querySelector("#surpriseBtn").textContent === "Surprise me" && !document.querySelector("#surpriseBtn").style.minWidth'), 'the line goes and the button is Surprise me again');
    await click('#lookRow button[data-value=""]');
    await shot('04-image-animate', { full: true });
  });

  await test('portrait image on a video model: its own shape; manual change wins; Krea snaps to a preset', async () => {
    await setFiles('#imageInput', [portrait]);
    await waitFor('document.querySelector("#aspect").value === "4:7"', 'portrait aspect: 400×700 is 4:7, not quite 9:16');
    eq(await value('#resolution'), '1088×1920', 'portrait resolution of about the same size');
    eq(await js('[...document.querySelectorAll("#aspect option")].filter(o => o.textContent.includes("🖼️")).length'), 1, 'only the new image\'s ratio is offered');
    await choose('#aspect', '9:16');
    eq(await value('#resolution'), '1080×1920', 'back on a preset: the preset sizes');
    await choose('#aspect', '1:1');
    eq(await value('#resolution'), '1440×1440', 'resolution follows a manual aspect change, about the same size');
    await choose('#resolution', '__custom');
    assert(await visible('#resCustom'), 'width and height boxes for your own size');
    eq(await value('#resolution'), '1440×1440', 'still on the size in use until one is typed');
    await type('#resW', '1000'); await type('#resH', '700');
    await shot('04b-own-size');
    await click('#resUse');
    eq(await value('#resolution'), '1000×700', 'your own size is picked');
    eq(await text('#resolution option:checked'), 'Your size: 1000×700', 'and says so');
    eq(await value('#aspect'), '10:7', 'Shape turns to the size\'s own shape');
    eq(await text('#aspect option:checked'), 'Landscape · 10:7 ✎', 'and says it is yours');
    const dials = () => fetch(`${APP}/api/dials`).then(r => r.json()).then(d => d['ltx-2-3'] || {});
    await waitFor(`fetch('/api/dials').then(r => r.json()).then(d => d['ltx-2-3']?.resolution === '1000×700')`, 'and remembered, in the data folder (every window, every restart)');
    eq((await dials()).aspectRatio, '10:7', 'with its shape');
    eq(await js('localStorage.getItem("pm.prefs.ltx-2-3")'), null, 'not in the browser');
    await choose('#aspect', '16:9');
    assert(await value('#resolution') !== '1000×700', 'another shape takes a size in that shape');
    assert(!(await js('[...document.querySelectorAll("#aspect option")].map(o => o.value)')).includes('10:7'), 'and the typed shape leaves the menu');
    await choose('#resolution', '1000×700');
    eq(await value('#aspect'), '10:7', 'picking your size again brings its shape back');
    await choose('#resolution', await js('document.querySelector("#resolution").options[0].value'));
    assert(!(await visible('#resCustom')), 'boxes hide on a preset');
    assert((await js('[...document.querySelectorAll("#resolution option")].map(o => o.value)')).includes('1000×700'), 'your size stays in the menu');
    eq(JSON.stringify((await (await fetch(`${APP}/api/sizes`)).json())['ltx-2-3']), '["1000×700"]', 'kept in the data folder, so across sessions and browsers');
    eq(await js('localStorage.getItem("pm.sizes.ltx-2-3")'), null, 'not in the browser');
    await choose('#resolution', '1000×700');
    assert(await visible('#resForget'), 'a size of yours can be forgotten');
    await click('#resForget');
    assert(!(await js('[...document.querySelectorAll("#resolution option")].map(o => o.value)')).includes('1000×700'), 'forgotten');
    await choose('#aspect', '1:1');
    assert(!(await visible('#aspectNote')), 'note cleared after a manual change');
    const prefs = async () => { await sleep(400); return (await dials()).aspectRatio; }; // (saved a moment after the change)
    eq(await prefs(), '1:1', 'a preset is remembered for the model');
    await choose('#aspect', '4:7');
    eq(await prefs(), '1:1', 'the image\'s own ratio is not: it belongs to the image');
    await click('.model-card[data-id="krea2-raw"]');
    eq(await value('#aspect'), '9:16', 'an image model snaps to its closest preset');
    eq(await js('[...document.querySelectorAll("#aspect option")].some(o => o.textContent.includes("🖼️"))'), false, 'no own ratio offered there');
    await click('.model-card[data-id="ltx-2-3"]');
    eq(await value('#aspect'), '4:7', 'back on the video model: the image\'s shape again');
    await choose('#aspect', '9:16');
  });

  await test('text-only brain warns and blocks images', async () => {
    await choose('#llmSelect', 'mock/text-only');
    await waitFor('!document.querySelector("#visionWarn").hidden', 'vision warning');
    const before = mockCalls();
    await click('#generateBtn');
    assert((await text('#stageError')).includes("can't see images"), 'blocked with explanation');
    eq(mockCalls(), before, 'no LLM call made');
    await click('#imageClear');
    assert(!(await visible('#visionWarn')), 'warning gone without image');
    await click('#generateBtn');
    await genDone();
    eq(mockCalls(), before + 1, 'text-only generation works');
    await choose('#llmSelect', 'mock/vision-8b');
  });

  await test('thinking model: loading + thinking statuses', async () => {
    await click('.tabs button[data-view="settings"]');
    await choose('#sThinking', 'default');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    await click('.tabs button[data-view="create"]');
    await choose('#llmSelect', 'mock/thinker');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'a tiny dragon napping in a teacup');
    await click('#generateBtn');
    await waitFor('[...document.querySelectorAll(".take .status")].some(s => s.textContent.includes("Loading Mock Thinker"))', 'model loading status');
    await waitFor('[...document.querySelectorAll(".take .status")].some(s => s.textContent.includes("Thinking"))', 'thinking status');
    assert(await visible('.take-thinking[open] .thinking-text'), 'thinking opens before the prompt arrives');
    const firstThought = await text('.thinking-text');
    assert(firstThought.includes('framing'), 'the panel shows what the Brain streamed');
    await shot('05-thinking');
    await click('.take-thinking summary');
    await waitFor(`document.querySelector(".thinking-text").textContent.length > ${firstThought.length} && !document.querySelector(".take-thinking").open`, 'thinking continues while folded');
    await click('.take-thinking summary');
    await waitFor('!document.querySelector(".prompt-view").hidden && !document.querySelector(".take-thinking").open', 'thinking folds when writing starts');
    await genDone();
    eq(await count('.take .prompt-text:not([hidden])'), 1, 'thinking model finished');
    await click('.take-thinking summary');
    assert((await text('.thinking-text')).includes(firstThought), 'thinking can be read again on the saved take');
    await click('.tabs button[data-view="settings"]');
    await choose('#sThinking', 'off');
    await click('#settingsForm button[type="submit"]');
    await click('.tabs button[data-view="create"]');
    await choose('#llmSelect', 'mock/vision-8b');
  });

  await test('brain that ignores Thinking: Off is switched off another way, and remembered', async () => {
    await choose('#llmSelect', 'mock/fable');
    await type('#theme', 'a lighthouse in a storm');
    const before = mockCalls();
    await click('#generateBtn');
    await genDone();
    eq(await count('.take .prompt-text:not([hidden])'), 1, 'prompt written');
    eq(mockCalls(), before + 2, 'stopped once it started thinking, then asked again');
    eq(mock.log.at(-2).messages.at(-1).role, 'user', 'first ask as usual');
    assert(/^<think>\s*<\/think>/.test(lastCall().messages.at(-1).content), 'second ask starts with its thinking over');
    await click('#generateBtn');
    await genDone();
    eq(mockCalls(), before + 3, 'next time it goes straight to the trick');
    assert(/^<think>/.test(lastCall().messages.at(-1).content), 'remembered');
    await waitFor('document.querySelector("#llmBox").title.includes("switches it off another way")', 'tooltip says how thinking is switched off');
    await choose('#llmSelect', 'mock/vision-8b');
    await click('#generateBtn');
    await genDone();
    eq(lastCall().messages.at(-1).role, 'user', 'a Brain that behaves gets no trick');
  });

  await test('empty output → clear error', async () => {
    await type('#theme', 'EMPTYTEST scene');
    await click('#generateBtn');
    await genDone();
    assert((await text('#stageError')).includes('ran out of room'), 'token-limit error title');
    assert(await visible('#resultsEmpty'), 'empty state restored');
  });

  await test('server error → clear error', async () => {
    await type('#theme', 'FAILTEST scene');
    await click('#generateBtn');
    await genDone();
    assert((await text('#stageError')).includes('Mock failure'), 'server error surfaced');
  });

  await test('stop mid-stream (button and Esc)', async () => {
    await type('#theme', 'SLOWTEST scene');
    await click('#generateBtn');
    await waitFor('[...document.querySelectorAll(".take .prompt-view")].some(v => !v.hidden)', 'streaming started', 8000);
    await click('#stopBtn');
    await genDone();
    await toastText('Stopped');
    assert(await visible('#resultsEmpty'), 'empty state after stop');
    await click('#generateBtn');
    await waitFor('document.querySelector("#generateBtn").classList.contains("cooking")', 'busy again');
    await press('Escape');
    await genDone();
  });

  await test('stop keeps takes that already finished', async () => {
    await click('#varSeg button[data-value="3"]');
    await type('#theme', 'SLOWSECOND stop test');
    const badge = Number(await text('#historyBadge'));
    await click('#generateBtn');
    await waitFor('document.querySelector(".take:nth-child(1) .status")?.textContent.includes("Done")', 'take 1 done', 8000);
    await waitFor('!document.querySelector(".take:nth-child(2) .prompt-view").hidden', 'take 2 streaming', 8000);
    await click('#stopBtn');
    await genDone();
    eq(await count('.take'), 1, 'finished take kept, unfinished removed');
    assert(await visible('.take .prompt-text'), 'kept take is editable');
    await toastText('Kept 1');
    eq(Number(await text('#historyBadge')), badge + 1, 'saved to history');
    await click('#varSeg button[data-value="1"]');
  });

  await test('nothing jumps: takes keep their size when written, folds keep their header, the steps stay put', async () => {
    const top = sel => js(`Math.round(document.querySelector(${q(sel)}).getBoundingClientRect().top)`);
    // Like a person, without scrolling first (click() does): presses the button where it is now.
    const pressAt = async sel => {
      const b = await js(`(() => { const r = document.querySelector(${q(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: b.x, y: b.y, button: 'left', clickCount: 1 });
      await sleep(80);
    };
    try {
      await click('#varSeg button[data-value="3"]');
      await type('#theme', 'SLOWSECOND nothing jumps');
      const theme = await top('#theme');
      await click('#generateBtn');
      await waitFor('document.querySelectorAll(".take").length === 3', 'three takes');
      // While they're written, each take's buttons are there already, greyed out, and so is Copy all.
      assert(await js('[...document.querySelectorAll(".take")].every(t => !t.querySelector(".refine").hidden && t.querySelector(".refine").classList.contains("writing") && !t.querySelector(".refine").inert && t.querySelector(".chips").inert)'), 'tweak box (dimmed, but you can type) and chips show greyed out while writing');
      assert(await js('[...document.querySelectorAll(".take .meter")].every(m => !m.hidden && m.textContent.includes("words"))'), 'the word meter is there, greyed, before a word arrives');
      assert(await js('[...document.querySelectorAll(".take .prompt-well")].every(w => parseFloat(getComputedStyle(w).minHeight) > 150)'), 'each prompt box holds the height its text is expected to need');
      eq(await js('document.querySelector("#copyAllBtn")?.disabled'), true, 'Copy all shows greyed out while writing');
      await waitFor('!document.querySelector(".take:nth-child(3) .prompt-view").hidden && document.querySelector(".take:nth-child(2) .status").textContent.includes("Done")', 'take 3 being written', 15000);
      await sleep(150);
      const take3 = await top('.take:nth-child(3)');
      await genDone();
      const moved = (await top('.take:nth-child(3)')) - take3;
      assert(Math.abs(moved) <= 6, `take 3 stays where it was when the takes are done (moved ${moved}px)`);
      assert(await js('[...document.querySelectorAll(".take")].every(t => !t.querySelector(".refine").inert)'), 'and their buttons work');
      eq(await top('#theme'), theme, 'the steps never moved');
      // A wide window: the steps and the takes scroll on their own, the page doesn't.
      if (await js('document.documentElement.scrollHeight > innerHeight + 1')) console.log('      overflow layout:', await js(`JSON.stringify({h:innerHeight,y:scrollY,chrome:getComputedStyle(document.documentElement).getPropertyValue('--create-chrome-h'),els:['body','main','.create-heading','.create','.director','.director-steps','.stage','body > .scroll-floor'].map(s=>{const e=document.querySelector(s),r=e.getBoundingClientRect(),c=getComputedStyle(e);return {s,top:r.top,bottom:r.bottom,h:r.height,scroll:e.scrollHeight,display:c.display,margin:c.margin,padding:c.padding}})})`));
      assert(await js('document.documentElement.scrollHeight <= innerHeight + 1'), `the page itself does not scroll (${await js('document.documentElement.scrollHeight - innerHeight')}px overflow)`);
      const tabs = await top('.stage-tabs');
      await js('document.querySelector(".stage").scrollTop = 1e6');
      await sleep(100);
      eq(await top('#theme'), theme, 'scrolling the takes leaves the steps where they are');
      eq(await top('.stage-tabs'), tabs, 'scrolling the takes leaves the results tabs where they are');

      // Fold a take, or a step, scrolled to the end: the header you clicked stays under the mouse.
      const take3Head = '.take:nth-child(3) > .take-head';
      // A take can be taller than the studio stage. Bring its header into view before clicking it.
      await js(`document.querySelector(${q(take3Head)}).scrollIntoView({ block: 'nearest' })`);
      await sleep(100);
      const takeHead = await top(take3Head);
      await pressAt(`${take3Head} .collapse-btn`);
      assert(await js('document.querySelector(".take:nth-child(3)").classList.contains("collapsed")'), 'take 3 folded');
      eq(await top(take3Head), takeHead, 'the folded take\'s header stays put');
      await pressAt(`${take3Head} .collapse-btn`);
      await openPanel('create-image');
      await js('document.querySelector(".director-steps").scrollTop = 1e6');
      await sleep(100);
      const dialsHead = '[data-panel="create-image"] > .step-head';
      await js(`document.querySelector(${q(dialsHead)}).scrollIntoView({ block: 'center' })`);
      const stepHead = await top(dialsHead);
      await pressAt(`${dialsHead} .collapse-btn`);
      assert(await js('document.querySelector(\'[data-panel="create-image"]\').classList.contains("collapsed")'), 'optional image step folded');
      eq(await top(dialsHead), stepHead, 'the folded step\'s header stays put');
    } finally {
      await openPanel('create-dials');
      await click('#varSeg button[data-value="1"]');
    }
  });

  await test('steady takes: nothing under a take moves while it is written, finished or refined', async () => {
    const probe = `window.__tops = []; window.__cls = [];
      window.__po = new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) __cls.push({ v: +e.value.toFixed(4), at: Math.round(e.startTime), src: e.sources.map(s => s.node?.id || s.node?.className || s.node?.nodeName) }); });
      __po.observe({ type: 'layout-shift' });
      window.__samp = setInterval(() => __tops.push(['.take:nth-child(3)', '#reel', '.generate-bar'].map(s => { const el = document.querySelector(s); return el && !el.hidden ? Math.round(el.getBoundingClientRect().top) : null; })), 100); true`;
    const stopProbe = () => js('clearInterval(__samp); __po.disconnect(); ({ tops: __tops, cls: __cls })');
    const spread = (tops, i) => { const v = tops.map(t => t[i]).filter(x => x != null); return v.length ? Math.max(...v) - Math.min(...v) : 0; };
    const shifts = cls => cls.reduce((n, e) => n + e.v, 0);
    const before = new Set((await (await fetch(`${APP}/api/history`)).json()).map(e => e.id));
    try {
      await click('#varSeg button[data-value="3"]');
      await type('#theme', 'SLOWSECOND steady takes');
      await click('#generateBtn');
      await waitFor('!document.querySelector(".take:nth-child(2) .prompt-view")?.hidden', 'take 2 being written', 15000);
      await sleep(400); // the stage's own scroll to the top is over
      await js(probe);
      await waitFor('document.querySelector(".take:nth-child(2) .status").textContent.includes("Done")', 'take 2 done', 30000);
      await sleep(300);
      const w = await stopProbe();
      assert(w.tops.length >= 20, `sampled while writing (${w.tops.length})`);
      assert(spread(w.tops, 0) <= 2, `take 3 stays put while take 2 is written and finished (moved ${spread(w.tops, 0)}px)`);
      assert(spread(w.tops, 1) <= 2, `Your renders stays put (moved ${spread(w.tops, 1)}px)`);
      assert(spread(w.tops, 2) <= 2, `the main button stays put (moved ${spread(w.tops, 2)}px)`);
      assert(shifts(w.cls) < 0.02, `no layout shift while writing: ${JSON.stringify(w.cls)}`);
      await genDone();
      // A refine: the box keeps its height while the new text replaces the old one.
      const h = await js('document.querySelector(".take:nth-child(1) .prompt-well").offsetHeight');
      const take1 = await js('Math.round(document.querySelector(".take:nth-child(1)").getBoundingClientRect().top)');
      await js(probe.replace('100)', '25)'));
      await js('document.querySelector(".take:nth-child(1) .chips button[data-instr=\\"Shorter\\"]").click()'); // (click() would scroll it into view first)
      await waitFor('document.querySelector(".take:nth-child(1) .vlabel")?.textContent === "v2/2"', 'refined');
      await sleep(200);
      const r = await stopProbe();
      assert(spread(r.tops, 0) <= 2, `take 3 stays put during a refine (moved ${spread(r.tops, 0)}px)`);
      assert((await js('document.querySelector(".take:nth-child(1) .prompt-well").offsetHeight')) >= h, 'the refined take is no shorter');
      eq(await js('Math.round(document.querySelector(".take:nth-child(1)").getBoundingClientRect().top)'), take1, 'take 1 itself stays put');
      assert(shifts(r.cls.filter(e => e.at > 600)) < 0.02, `no layout shift during the refine: ${JSON.stringify(r.cls)}`);
    } finally {
      await click('#varSeg button[data-value="1"]');
      // (Leave Saved prompts as the tests after this one expect it.)
      for (const e of (await (await fetch(`${APP}/api/history`)).json()).filter(x => !before.has(x.id))) await fetch(`${APP}/api/history/${e.id}`, { method: 'DELETE' });
      await goto(`${APP}/#create`);
    }
  });

  await test('LM Studio dies mid-answer → friendly error, partial kept', async () => {
    await type('#theme', 'SLOWTEST dropout');
    await click('#generateBtn');
    await waitFor('[...document.querySelectorAll(".take .prompt-view")].some(v => !v.hidden)', 'streaming', 8000);
    await mock.stop();
    await genDone();
    assert((await text('#stageError')).includes('dropped out'), 'friendly mid-answer error');
    assert(await visible('.take.interrupted .prompt-text'), 'partial text kept');
    assert((await text('.take.interrupted .status')).includes('Cut off'), 'marked as cut off');
    await mock.start();
    await loadAgain();
  });

  await test("LM Studio's scratch folder gone → put back, call made again, no error", async () => {
    const tempDir = path.join(lmsHome, '.internal', 'temp');
    await fs.rm(tempDir, { recursive: true, force: true });
    mock.loseTemp(tempDir);
    await type('#theme', 'TEMPTEST lighthouse at dusk');
    await click('#generateBtn');
    await genDone();
    assert(await js('document.querySelector("#stageError").hidden'), 'no error shown');
    eq(await count('.take .prompt-text:not([hidden])'), 1, 'the take came');
    assert((await fs.stat(tempDir).catch(() => null))?.isDirectory(), 'the folder is back');
    eq(mock.log.filter(b => b.messages.some(m => JSON.stringify(m.content).includes('TEMPTEST'))).length, 2, 'asked twice: once failed, once after the folder came back');
    mock.loseTemp(null);
  });

  await test('a Brain with little room is given more by itself so the take fits; too little for any: plain words; more room from Brains', async () => {
    // Krea 2 RAW gets thirty long example prompts (to exercise context trimming).
    const before = await (await fetch(`${APP}/api/models/krea2-raw`)).json();
    const had = new Set((await (await fetch(`${APP}/api/history`)).json()).map(x => x.id));
    const modelBefore = await js('document.querySelector(".model-card.active")?.dataset.id'); // (the tests after this one count Krea entries)
    const examples = Array.from({ length: 30 }, (_, i) => `Example take ${i + 1}: ${'a long example prompt about light and texture, '.repeat(12)}`);
    await fetch(`${APP}/api/models/krea2-raw`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...before, examples }) });
    try {
      await click('.model-card[data-id="krea2-raw"]');
      await choose('#llmSelect', 'mock/tiny-room');
      const calls = mock.log.length;
      await type('#theme', 'ROOMTEST a lighthouse at dusk');
      await click('#generateBtn');
      await genDone();
      assert(await js('document.querySelector("#stageError").hidden'), `no error shown (${await text('#stageError')})`);
      eq(await count('.take .prompt-text:not([hidden])'), 1, 'the take came');
      const sent = mock.log.slice(calls).find(b => JSON.stringify(b.messages).includes('ROOMTEST'));
      eq((sent.messages[0].content.match(/^Example \d+:/gm) || []).length, 30, 'every example went along');
      assert(mock.roomOf('mock/tiny-room') > 7000, `LM Studio loaded it again with more room: ${mock.roomOf('mock/tiny-room')}`);
      eq(mock.log.slice(calls).filter(b => JSON.stringify(b.messages).includes('ROOMTEST')).length, 1, 'fitted before asking: asked once');
      await fetch(`${APP}/api/lmstudio/room`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'mock/tiny-room', contextLength: 7000 }) });
      // A Brain with room for nothing: the error says the numbers and the way out, in plain words.
      await choose('#llmSelect', 'mock/no-room');
      await type('#theme', 'ROOMTEST2 a lighthouse at dawn');
      await click('#generateBtn');
      await genDone();
      const err = await text('#stageError');
      assert(/needs about [\d,]+ tokens and Mock No Room 1B has room for 1,000, the most it can take\. Pick a Brain with more room/.test(err), `plain words with the numbers: ${err}`);
      assert(!mock.log.slice(calls).some(b => JSON.stringify(b.messages).includes('ROOMTEST2')), 'not even asked: it could not fit');
      assert(await visible('#stageError .e-brain') && (await text('#stageError .e-brain')).startsWith('🔁 Write it with '), 'one click moves to a Brain with room and writes again');
      assert(!(await visible('#stageError .e-room')), 'no more room to give a Brain at its most');
      // Save a fixed size without evicting the loaded Brain. Only the next use applies it.
      await click('.tabs button[data-view="brains"]');
      await js('document.querySelector("#brainsNew").open = true');
      assert((await text('.brain[data-id="mock/no-room"]')).includes('room for 1,000 tokens'), 'the card says the room it has');
      const sel = '.brain[data-id="mock/tiny-room"] select[data-act="room"]';
      eq(await value(sel), '7000', 'the last explicit choice stays visible while unloaded');
      await choose(sel, 'custom');
      await type('.brain[data-id="mock/tiny-room"] .brain-context input', '7200');
      await click('.brain[data-id="mock/tiny-room"] .brain-context button');
      await toastText('7,200 tokens next time');
      eq(mock.loadedKeys().join(), 'mock/no-room', 'saving does not load or unload anything');
      await restartApp();
      await goto(APP + '/#brains');
      await js('document.querySelector("#brainsNew").open = true');
      eq(await value(sel), '7200', 'the custom size survives restart');
      const run = await fetch(`${APP}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId: 'krea2-raw', llmModel: 'mock/tiny-room', theme: 'FIXEDROOM' }) });
      assert((await run.text()).includes('"type":"saved"'), 'the smaller size works');
      eq(mock.roomOf('mock/tiny-room'), 7200, 'no minimum or automatic growth for a fixed size');
      assert((mock.log.at(-1).messages[0].content.match(/^Example \d+:/gm) || []).length < 30, 'examples dropped instead');
      const saveSize = contextLength => fetch(APP + '/api/brains', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'mock/tiny-room', contextLength }) });
      eq((await saveSize(33000)).status, 400, 'rejects a size above the model maximum');
      eq((await saveSize(31000)).status, 200, 'can save a size independently of loading');
      const beforeFailure = mockCalls();
      const failedLoad = await fetch(APP + '/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId: 'krea2-raw', llmModel: 'mock/tiny-room', theme: 'FAILEDLOAD' }) });
      assert((await failedLoad.text()).includes('smaller context length'), 'failed load explains how to recover');
      eq(mockCalls(), beforeFailure, 'a failed fixed load never falls back to chat with a different size');
      await goto(APP + '/#brains');
      await js('document.querySelector("#brainsNew").open = true');
      eq(await value(sel), '31000', 'the failed load did not change the preference');
      await choose(sel, '');
      await toastText('Automatic context length next time');
      eq(await value(sel), '', 'can go back to Automatic');
      await choose(sel, '32768');
      await toastText('32,768 tokens next time');
      eq(await value(sel), '32768', 'the menu shows the saved preference');
      await click('.tabs button[data-view="create"]');
      await choose('#llmSelect', 'mock/tiny-room');
      await type('#theme', 'ROOMTEST3 a lighthouse at noon');
      await click('#generateBtn');
      await genDone();
      assert(await js('document.querySelector("#stageError").hidden'), `no error with the bigger room (${await text('#stageError')})`);
      eq(mock.roomOf('mock/tiny-room'), 32768, 'next request applies the saved size');
      const whole = mock.log.slice(calls).find(b => JSON.stringify(b.messages).includes('ROOMTEST3'));
      eq((whole.messages[0].content.match(/^Example \d+:/gm) || []).length, 30, 'every example went along');
    } finally {
      await fetch(`${APP}/api/models/krea2-raw/reset`, { method: 'POST' });
      await fetch(`${APP}/api/lmstudio/room`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'mock/tiny-room', contextLength: 7000 }) });
      for (const e of (await (await fetch(`${APP}/api/history`)).json()).filter(x => !had.has(x.id))) await fetch(`${APP}/api/history/${e.id}`, { method: 'DELETE' });
      await choose('#llmSelect', 'mock/vision-8b');
      if (modelBefore) await click(`.model-card[data-id="${modelBefore}"]`);
      await goto(`${APP}/#create`);
    }
  });

  await test('a Brain that sees pictures is loaded with a step a picture fits in, and one that dies mid-answer is asked again', async () => {
    // Loaded with LM Studio's own step (512 tokens): a picture would kill it, so it's loaded again first.
    const had = new Set((await (await fetch(`${APP}/api/history`)).json()).map(x => x.id));
    const modelBefore = await js('document.querySelector(".model-card.active")?.dataset.id'); // (the tests after this one count Krea entries)
    await click('.tabs button[data-view="create"]');
    await choose('#llmSelect', 'mock/vision-8b');
    mock.setBatch('mock/vision-8b', 512);
    await click('.model-card[data-id="krea2-raw"]');
    await setFiles('#imageInput', [fixture]);
    await waitFor('!document.querySelector(".dz-preview").hidden', 'picture in');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'BATCHTEST a harbour at dawn');
    await click('#generateBtn');
    await genDone();
    assert(await js('document.querySelector("#stageError").hidden'), `no error (${await text('#stageError')})`);
    eq(mock.batchOf('mock/vision-8b'), 2048, 'loaded again with a step a picture fits in');
    // The model dies mid-request anyway: loaded again and asked once more, no error shown.
    const calls = mock.log.length;
    await type('#theme', 'CRASHTEST a harbour at dusk');
    await click('#generateBtn');
    await genDone();
    assert(await js('document.querySelector("#stageError").hidden'), `no error after the crash (${await text('#stageError')})`);
    eq(await count('.take .prompt-text:not([hidden])'), 1, 'the take came');
    eq(mock.log.slice(calls).filter(b => JSON.stringify(b.messages).includes('CRASHTEST a harbour')).length >= 2, true, 'asked again after the crash');
    await click('#imageClear');
    for (const e of (await (await fetch(`${APP}/api/history`)).json()).filter(x => !had.has(x.id))) await fetch(`${APP}/api/history/${e.id}`, { method: 'DELETE' });
    if (modelBefore) await click(`.model-card[data-id="${modelBefore}"]`);
    await goto(`${APP}/#create`);
  });

  await test('one Brain at a time: asking a Brain unloads the others, and it comes back with the room it had', async () => {
    mock.resetLoaded();
    eq(mock.loadedKeys().length, 4, 'four loaded, as the mock starts');
    try {
      await choose('#llmSelect', 'mock/fable');
      await type('#theme', 'ALONETEST a kite over a dune');
      await click('#generateBtn');
      await genDone();
      eq(await count('.take .prompt-text:not([hidden])'), 1, 'the take came');
      eq(mock.loadedKeys().join(), 'mock/fable', 'only the Brain asked is loaded now: the four others went first');
      // A Brain loaded again gets the room it had when it went.
      await choose('#llmSelect', 'mock/tiny-room');
      await type('#theme', 'ALONETEST a kite over a dune');
      await click('#generateBtn');
      await genDone();
      eq(mock.loadedKeys().join(), 'mock/tiny-room', 'the next Brain alone in turn');
      eq(mock.roomOf('mock/tiny-room'), 7000, 'with the room it had before it was unloaded');
    } finally {
      mock.resetLoaded();
      await choose('#llmSelect', 'mock/vision-8b');
    }
  });

  await test('Ctrl+Enter generates (and the tab title shows progress)', async () => {
    await type('#theme', 'keyboard warrior portrait');
    await press('Enter', { ctrl: true });
    await waitFor('document.querySelector("#generateBtn").classList.contains("cooking")', 'started by Ctrl+Enter');
    await waitFor('document.title.startsWith("✍️")', 'title shows progress');
    await genDone();
    eq(await count('.take .prompt-text:not([hidden])'), 1, 'result from Ctrl+Enter');
  });

  await test('LM Studio offline → banner, error, recovery', async () => {
    const lmsCalls = async () => (await fs.readFile(lmsLog, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
    const callsBefore = (await lmsCalls()).length;
    await mock.stop();
    await click('#llmRefresh');
    await waitFor('!document.querySelector("#banner").hidden', 'offline banner');
    assert(await js('document.querySelector("#llmDot").classList.contains("bad")'), 'red dot');
    // The banner asks whether LM Studio is on this computer. That must not run lms: any lms command wakes LM
    // Studio's background service, which takes LM Studio from the LM Studio app while it opens (the app closes).
    const brief = await (await fetch(`${APP}/api/lms/setup?brief=1`)).json();
    assert(brief.installed === true && brief.brain === undefined, `the brief answer says it's here, and nothing of the Brain: ${JSON.stringify(brief)}`);
    await sleep(800); // the banner's own question has been answered by now
    eq((await lmsCalls()).length, callsBefore, `LM Studio going off runs no lms command: ${(await lmsCalls()).slice(callsBefore)}`);
    await click('#generateBtn');
    await waitFor('document.querySelector("#stageError") && !document.querySelector("#stageError").hidden', 'error card');
    assert((await text('#stageError')).includes('LM Studio'), 'offline error');
    await shot('06-offline');
    // "Start it" runs `lms server start`; the fake lms records the call and we bring the mock back.
    await click('#bannerStart');
    for (let i = 0; i < 50 && !(await fs.stat(lmsMarker).catch(() => null)); i++) await sleep(100);
    eq((await fs.readFile(lmsMarker, 'utf8')).trim(), `server start --port ${MOCK_PORT}`, 'lms called with the right port');
    await mock.start();
    await waitFor('document.querySelector("#banner").hidden', 'banner cleared after start', 12000);
    assert(await js('document.querySelector("#llmDot").classList.contains("ok")'), 'green dot again');
    await toastText('LM Studio is back');
  });

  await test('reconnects on its own when LM Studio comes back', async () => {
    await mock.stop();
    await click('#llmRefresh');
    await waitFor('!document.querySelector("#banner").hidden', 'offline banner');
    await mock.start();
    await waitFor('document.querySelector("#banner").hidden', 'auto-reconnected without clicking', 9000);
  });

  await test("app server gone → its own banner, no LM Studio button, reconnects on its own", async () => {
    // The page can't reach Prompt Maker's server (stopped, or the computer restarted).
    await js('window.realFetch = window.fetch; window.fetch = () => Promise.reject(new TypeError("Failed to fetch"))');
    await click('#llmRefresh');
    await waitFor('!document.querySelector("#banner").hidden', 'banner');
    eq(await text('#bannerTitle'), "Prompt Maker's server isn't running.", 'says what is really down');
    assert((await text('#bannerLong')).includes('app menu') && !(await text('#bannerLong')).includes('start.sh'), 'says how to start it, by clicking');
    assert(!(await visible('#bannerStart')), "no Start button: there's nothing to ask");
    await js('window.fetch = window.realFetch');
    await toastText('Prompt Maker is back');
    assert(await js('document.querySelector("#banner").hidden'), 'banner gone without clicking');
    assert(await js('!document.querySelector("#bannerStart").hidden'), 'the LM Studio button is back for next time');
  });

  await test('start-up: start with the computer from Settings; the offline banner can start the app', async () => {
    const browserProfile = path.join(tmp, 'browser-profile');
    execFileSync(process.execPath, ['lib/browser-profile.js', browserProfile], { cwd: ROOT });
    const browserPrefs = JSON.parse(await fs.readFile(path.join(browserProfile, 'Default', 'Preferences'), 'utf8'));
    eq(browserPrefs.browser.custom_chrome_frame, false, 'the Linux app window uses normal system title-bar controls');
    await click('.tabs button[data-view="settings"]');
    await waitFor('!document.querySelector("#startupOpts").hidden', 'start-up switches');
    assert(!(await js('document.querySelector("#sAutostart").checked')), 'off at first');
    await click('#sAutostart');
    await toastText('starts with your computer');
    const unit = await fs.readFile(path.join(xdgConfig, 'systemd', 'user', 'prompt-maker.service'), 'utf8');
    assert(unit.includes(`ExecStart="${process.execPath}"`) && unit.includes('server.js') && unit.includes('Restart=on-failure') && unit.includes('server start'), 'service: runs the app, restarts it, turns on LM Studio');
    const desktop = await fs.readFile(path.join(xdgData, 'applications', 'prompt-maker.desktop'), 'utf8');
    assert(desktop.includes('Name=Prompt Maker') && desktop.includes('MimeType=x-scheme-handler/promptmaker;') && desktop.includes('start.sh" %u'), 'app-menu entry and the start link');
    // Its own icon: in the icon theme under the entry's name, and the window tied to the entry, so no generic gear.
    assert(desktop.includes('Icon=prompt-maker\n') && desktop.includes('StartupWMClass=prompt-maker'), 'the entry names the themed icon and the window class');
    for (const f of ['256x256/apps/prompt-maker.png', '32x32/apps/prompt-maker.png', 'scalable/apps/prompt-maker.svg']) assert(await fileExists(path.join(xdgData, 'icons', 'hicolor', f)), `the icon is installed: ${f}`);
    const desktopShortcut = path.join(desktopDir, 'Prompt Maker.desktop');
    assert(await fileExists(desktopShortcut), 'a launcher is put on the desktop too');
    assert(((await fs.stat(desktopShortcut)).mode & 0o111) !== 0, 'the desktop launcher is allowed to run');
    assert(await js('document.querySelector("#sDesktopShortcut").checked'), 'Settings shows the desktop shortcut');
    await click('#sDesktopShortcut');
    await toastText('removed');
    assert(!(await fileExists(desktopShortcut)), 'the desktop shortcut can be removed');
    await click('#sDesktopShortcut');
    await toastText('on your desktop');
    assert(await fileExists(desktopShortcut), 'and put back in one click');
    await js(`document.querySelector('#sDataDir').hidden = true; document.querySelector('#llmPickName').textContent = 'Local Brain'; document.querySelector('.svc[data-svc="lms"] .svc-state').textContent = 'Running'; document.querySelector('.svc[data-svc="comfy"] .svc-state').textContent = 'Running'; 1`);
    await viewport(1440, 650);
    await shot('desktop-shortcut');
    await viewport(1440, 900);
    // On Wayland the browser names the window itself ("brave-127.0.0.1__-Default"): start.sh gives the window that
    // name (--class) and points the entry's StartupWMClass at it, so the dock shows the icon there too (1.68.5).
    {
      const sh = (cmd) => execFileSync('bash', ['-c', `set -e; URL=http://127.0.0.1:5317; source <(sed -n '/^wm_class()/,/^}/p; /^name_entry()/,/^}/p' start.sh); ${cmd}`], { cwd: ROOT, env: { ...process.env, XDG_DATA_HOME: xdgData, XDG_DESKTOP_DIR: desktopDir }, encoding: 'utf8' }).trim();
      eq(sh('wm_class /usr/bin/brave-browser'), 'brave-127.0.0.1__-Default', 'the name Brave gives the window');
      eq(sh('wm_class /usr/bin/google-chrome'), 'chrome-127.0.0.1__-Default', 'and Chrome');
      eq(sh('wm_class /usr/bin/firefox'), 'prompt-maker', 'another browser: the plain name');
      sh('name_entry brave-127.0.0.1__-Default');
      assert((await fs.readFile(path.join(xdgData, 'applications', 'prompt-maker.desktop'), 'utf8')).includes('StartupWMClass=brave-127.0.0.1__-Default\n'), 'the entry follows the browser in use');
      assert((await fs.readFile(desktopShortcut, 'utf8')).includes('StartupWMClass=brave-127.0.0.1__-Default\n'), 'the desktop shortcut follows it too');
      sh('name_entry prompt-maker'); // back, for the checks below
    }
    assert((await fs.readFile(systemctlLog, 'utf8')).includes('--user enable prompt-maker.service'), 'starts at login');
    assert(!(await visible('#settingsDirty')), 'the switch saves on its own');
    assert((await text('#sAutostartHint')).includes('comes back on its own'), 'says what it does');
    assert(unit.includes(`ConditionPathExists=${path.join(ROOT, 'server.js')}`), 'does nothing once this copy is gone');
    assert(desktop.includes(`TryExec=${path.join(ROOT, 'start.sh')}`), 'the menu entry hides itself once this copy is gone');
    assert(!(await visible('#sSetupElsewhere')), 'set up for this copy: nothing to say');

    // The package was removed: the setup points at a folder that's gone. Settings says so; one click points it here.
    const unitPath = path.join(xdgConfig, 'systemd', 'user', 'prompt-maker.service');
    await fs.writeFile(unitPath, unit.replaceAll(ROOT, '/opt/prompt-maker-gone/app').replace(`ExecStart="${process.execPath}"`, 'ExecStart="/opt/prompt-maker-gone/node/bin/node"'));
    await click('.tabs button[data-view="create"]');
    await click('.tabs button[data-view="settings"]');
    await waitFor('!document.querySelector("#sSetupElsewhere").hidden', 'removed-copy notice');
    assert((await text('#sSetupElsewhere')).includes("been removed") && (await text('#sSetupElsewhere')).includes('/opt/prompt-maker-gone/app'), 'says where, plainly');
    await click('#sSetupRepair');
    await toastText('Set up for this copy');
    const fixed = await fs.readFile(unitPath, 'utf8');
    assert(fixed.includes(`WorkingDirectory=${ROOT}`) && fixed.includes(`ExecStart="${process.execPath}"`) && !fixed.includes('prompt-maker-gone'), 'points here again');
    assert(await js('document.querySelector("#sAutostart").checked'), 'still starts with the computer');
    assert(!(await visible('#sSetupElsewhere')), 'notice gone');

    // With the server gone, the banner now has a button that starts it.
    await js('window.realFetch = window.fetch; window.fetch = () => Promise.reject(new TypeError("Failed to fetch"))');
    await click('#llmRefresh');
    await waitFor('!document.querySelector("#banner").hidden', 'banner');
    assert(await visible('#bannerLaunch'), 'Start Prompt Maker button');
    eq(await js('document.querySelector("#bannerLaunch").getAttribute("href")'), 'promptmaker://start', 'opens the start link');
    assert((await text('#bannerLong')).includes('Click Start'), 'tells you to click it');
    await js('window.fetch = window.realFetch');
    await toastText('Prompt Maker is back');

    await click('#sAutostart');
    await toastText("won't start with your computer");
    assert((await fs.readFile(systemctlLog, 'utf8')).includes('--user disable prompt-maker.service'), 'off at login');
    await click('.tabs button[data-view="create"]');
  });

  await test('loaded models: release one Brain or render model', async () => {
    mock.resetLoaded();
    // The workflow whose files ComfyUI holds (the mock's two parts are Z-Image Turbo's).
    const prep = await fetch(`${APP}/api/workflows/prepare`, { method: 'POST', headers: { 'content-type': 'application/json', Origin: APP }, body: JSON.stringify({ starter: 'z-image-turbo/text-to-image.json' }) }).then(r => r.json());
    const held = await fetch(`${APP}/api/workflows`, { method: 'POST', headers: { 'content-type': 'application/json', Origin: APP }, body: JSON.stringify({ modelId: 'z-image-turbo', name: prep.name, source: prep.source, prompt: prep.prompt, mapping: prep.mapping, options: prep.options, models: prep.models }) }).then(r => r.json());
    try {
      await click('.tabs button[data-view="settings"]');
      await click('[data-settings-tab="memory"]');
      await waitFor('document.querySelectorAll("#memoryList [data-release]").length === 6', 'loaded models from both services');
      // ComfyUI's parts are one box, named after the workflow that loads them, with one Release for all of it.
      eq(await count('#memoryList .mem-group'), 1, 'one box for the render model, not a row per part');
      eq(await text('#memoryList .mem-group .svc-text b'), 'Z-Image Turbo: text to image', 'named after its workflow');
      const renderRows = await text('#memoryList .mem-group');
      assert(renderRows.includes('2 parts · GPU 0 · 5 GB'), `the box says how much it holds in all: ${renderRows}`);
      assert(renderRows.includes('z_image_turbo_bf16.safetensors') && renderRows.includes('Main model · 4 GB') && renderRows.includes('Reads your prompt · 1 GB'), `each part inside says what it does: ${renderRows}`);
      eq(await js('document.querySelector("#memoryList [data-release-group]")?.dataset.releaseGroup'), 'image encoder', 'its Release frees every part');
      await viewport(1440, 1050);
      await js("document.querySelector('#sDataDir').hidden = true");
      await shot('loaded-models');
      await viewport(1440, 900);
      await click('[data-release="mock/small-room"]');
      await waitFor(`!document.querySelector('[data-release="mock/small-room"]')`, 'released Brain disappears');
      eq(mock.loadedKeys().length, 3, 'the other Brains are still loaded');
      eq(await js('document.querySelectorAll("#memoryList .mem-parts [data-kind=render]").length'), 2, 'render models are still loaded');
      await click('[data-release="image"]');
      await waitFor(`!document.querySelector('[data-release="image"]')`, 'a part released on its own disappears');
      eq(await text('#memoryList .mem-group .svc-text .svc-state'), '1 part · GPU 0 · 1 GB', 'the box keeps what is left');
      eq(await js('document.querySelectorAll("#memoryList [data-release]").length'), 3, 'the Brains are still there; a box with one part has only its own Release');
      // The box's Release frees all of it (the mock is given its parts back for the tests that follow).
      const comfyBefore = comfy.memory();
      await click('#memoryList [data-release-group]');
      await waitFor('!document.querySelector("#memoryList .mem-group")', 'the whole box goes');
      eq(comfy.memory().length, 0, 'nothing left in ComfyUI');
      comfy.memory(comfyBefore);
    } finally {
      mock.resetLoaded();
      await fetch(`${APP}/api/workflows/${held.id}`, { method: 'DELETE', headers: { Origin: APP } });
      await click('[data-settings-tab="services"]');
      await click('.tabs button[data-view="create"]');
    }
  });

  await test('services: see what runs; start and stop ComfyUI and LM Studio from Settings', async () => {
    await click('.tabs button[data-view="settings"]');
    await waitFor('document.querySelector(\'.svc[data-svc="comfy"] .svc-state\').textContent.startsWith("Running")', 'ComfyUI shown running');
    const count = mock.loadedKeys().length;
    const loadedText = count ? `${count} model${count > 1 ? 's' : ''} loaded` : 'no model loaded';
    await waitFor(`document.querySelector('.svc[data-svc="lms"] .svc-state').textContent.includes(${JSON.stringify(loadedText)})`, 'current LM Studio model count');

    // ComfyUI's folder (normally found on its own)
    const comfyDir = path.join(tmp, 'ComfyUI');
    await fs.mkdir(path.join(comfyDir, 'comfy'), { recursive: true });
    await fs.writeFile(path.join(comfyDir, 'main.py'), '');
    await type('#sComfyFolder', comfyDir);
    await click('#settingsForm button[type="submit"]');
    await toasted('Settings saved'); // (replaced at once by "ComfyUI is connected")

    // Started some other way (here: not a ComfyUI process at all), it's left alone, with a clear message.
    await click('.svc[data-svc="comfy"] [data-act="comfy-stop"]');
    await toastText('not as a program Prompt Maker can stop');

    // Off → ▶ Start runs it from its folder, in the background, and the page waits for it to answer.
    await comfy.stop();
    await click('.tabs button[data-view="create"]');
    await click('.tabs button[data-view="settings"]');
    await waitFor('!document.querySelector(\'[data-act="comfy-start"]\').hidden', 'Start button when off');
    assert((await text('#svcComfyHow')).includes(comfyDir), 'says where it starts from');
    await click('[data-act="comfy-start"]');
    await toastText('Starting ComfyUI');
    const started = await fs.readFile(systemdRunLog, 'utf8');
    assert(started.includes('--unit=prompt-maker-comfyui.service') && started.includes(`--working-directory=${comfyDir}`) && started.includes('main.py') && started.includes(`--port ${COMFY_PORT}`), `runs main.py in its folder on the right port: ${started}`);
    assert(!started.includes('--output-directory'), 'its own folders, as usual');
    assert(started.includes(`StandardOutput=append:${path.join(dataDir, 'comfyui.log')}`) && started.includes('StandardError=append:'), `its output goes to comfyui.log in the data folder, not the system journal: ${started}`);
    await waitFor('document.querySelector(\'.svc[data-svc="comfy"] .svc-state\').textContent.startsWith("Starting")', 'shown starting');
    await comfy.start(); // ComfyUI answers
    await toastText('ComfyUI is running');
    await waitFor('document.querySelector(\'.svc[data-svc="comfy"] .svc-state\').textContent.startsWith("Running")', 'shown running');

    // ■ Stop stops what Prompt Maker started.
    await click('[data-act="comfy-stop"]');
    await comfy.stop(); // it goes away
    await toastText('ComfyUI is off');
    assert((await fs.readFile(systemctlLog, 'utf8')).includes('--user stop prompt-maker-comfyui.service'), 'stopped its service');
    await comfy.start();

    // A second computer's graphics card: only where its link is set up.
    assert(!(await visible('.svc[data-svc="second"]')) && !(await visible('#sSecondAutostart')), 'nothing about it without a link');
    await fs.writeFile(path.join(tmp, 'second-link'), '');
    await click('.tabs button[data-view="create"]');
    await click('.tabs button[data-view="settings"]');
    await waitFor('!document.querySelector(\'[data-act="second-start"]\').hidden', 'its Connect button');
    assert((await text('.svc[data-svc="second"] .svc-state')).startsWith('Not connected'), 'said plainly');
    assert(await js('document.querySelector("#sSecondAutostart").checked'), 'connects along with Prompt Maker');
    await click('[data-act="second-start"]');
    await waitFor('document.querySelector(\'.svc[data-svc="second"] .svc-state\').textContent.includes("isn’t answering")', 'on its way');
    await click('#sSecondAutostart');
    await toastText("won't connect on its own");
    eq((await (await fetch(APP + '/api/settings')).json()).secondCardAutostart, false, 'kept');
    await click('#sSecondAutostart');
    await click('[data-act="second-stop"]');
    await toastText('second graphics card is disconnected');
    await fs.rm(path.join(tmp, 'second-link'));

    // LM Studio: unload everything, server off.
    await click('[data-act="lms-stop"]');
    for (let i = 0; i < 80 && (await fs.readFile(lmsMarker, 'utf8').catch(() => '')).trim() !== 'server stop'; i++) await sleep(100);
    eq((await fs.readFile(lmsMarker, 'utf8')).trim(), 'server stop', 'lms server stop, after unloading');

    // Stopping Prompt Maker (or everything) asks for a second click first.
    await click('#stopAllBtn');
    eq(await text('#stopAllBtn'), 'Click again to stop everything', 'asks to confirm');
    await type('#sComfyFolder', '');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    await click('.tabs button[data-view="create"]');
  });

  await test('Services offers recovery and updates a managed ComfyUI after its health check fails', async () => {
    const dir = path.join(tmp, 'managed-comfy'), upstream = path.join(tmp, 'upstream');
    const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-C', cwd, ...args], { stdio: 'pipe' });
    await fs.mkdir(upstream);
    git(upstream, 'init');
    for (const folder of ['input', 'output', 'models/loras']) await fs.mkdir(path.join(upstream, folder), { recursive: true });
    const examples = ['input/example.png', 'output/_output_images_will_be_put_here', 'models/loras/put_loras_here'];
    for (const file of ['main.py', ...examples]) await fs.writeFile(path.join(upstream, file), '');
    const versionFile = path.join(upstream, 'comfyui_version.py');
    await fs.writeFile(versionFile, '__version__ = "1.0"');
    git(upstream, 'add', '.');
    git(upstream, 'commit', '-m', 'First version');
    git(tmp, 'clone', upstream, dir);
    await fs.mkdir(path.join(dir, 'comfy'));
    await fs.mkdir(path.join(dir, 'venv/bin'), { recursive: true });
    await fs.copyFile(fakePython, path.join(dir, 'venv/bin/python'));
    await fs.writeFile(path.join(dir, '.prompt-maker-setup'), '');
    for (const file of examples) await fs.unlink(path.join(dir, file));
    await fs.writeFile(versionFile, '__version__ = "2.0"');
    git(upstream, 'commit', '-am', 'New version');
    const marker = path.join(tmp, 'comfy-active');
    const original = await fetch(APP + '/api/settings').then(r => r.json());
    const folder = comfyDir => fetch(APP + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ comfyDir }) });
    const update = '[data-act="comfy-update"]';
    try {
      await folder(dir);
      await comfy.stop();
      await fs.writeFile(marker, '');
      await goto(APP + '/#settings');
      await click('[data-settings-tab="services"]');
      await waitFor('document.querySelector(".svc[data-svc=comfy] .svc-state").textContent.startsWith("Starting")', 'new launches show Starting');
      assert(await visible(update) && !await js('document.querySelector("[data-act=comfy-update]").disabled'), 'can update during startup');
      await fs.writeFile(marker, '1'); // still alive long after its startup window, with no listening port
      const { comfy: stalled } = await fetch(APP + '/api/services').then(r => r.json());
      assert(stalled.unhealthy && !stalled.starting && stalled.canRestart, 'stalled launches also offer recovery');
      comfy.setHealthFailed(true);
      await comfy.start();
      await goto(APP + '/#settings');
      await click('[data-settings-tab="services"]');
      await waitFor('!document.querySelector("[data-act=comfy-restart]").hidden', 'offers a restart');
      assert(await visible(update), 'update is available despite the failed health check');
      assert((await text('.svc[data-svc="comfy"] .svc-state')).includes('ready to render'), 'no indefinite Starting state');
      await fs.writeFile(path.join(dir, 'main.py'), '# customized');
      await click(update);
      await waitFor('!document.querySelector("#comfyJobMessage").hidden', 'the reason stays in Services');
      assert((await text('#comfyJobMessage')).includes('edited'), 'explains local edits');
      assert(await fileExists(marker), 'the preflight left the service running');
      await fs.writeFile(path.join(dir, 'main.py'), '');
      await click(update);
      // Let the mock release its port once the updater has asked the service to stop.
      for (let i = 0; i < 80 && await fileExists(marker); i++) await sleep(50);
      assert(!await fileExists(marker), 'the updater stopped the unhealthy service');
      await comfy.stop();
      await waitFor('document.querySelector("[data-act=comfy-update]").textContent.includes("Installing")', 'new version downloaded');
      comfy.setHealthFailed(false);
      await comfy.start();
      await toastText('ComfyUI 2.0 is running');
      assert((await fs.readFile(path.join(dir, 'comfyui_version.py'), 'utf8')).includes('2.0'), 'one click fast-forwarded the local installation');
      assert((await fs.readFile(pipLog, 'utf8')).includes('-r requirements.txt'), 'installed the updated requirements');
      assert(!await visible('#comfyJobMessage'), 'successful retry clears the earlier failure');
    } finally {
      comfy.setHealthFailed(false);
      if (!await fetch(`http://127.0.0.1:${COMFY_PORT}/system_stats`).then(r => r.ok, () => false)) await comfy.start();
      await folder(original.comfyDir || '');
      await fs.rm(marker, { force: true });
      await goto(APP);
    }
  });

  await test('loaded models: a ComfyUI that started before the update offers one restart, then lists its models', async () => {
    const dir = path.join(tmp, 'ComfyUI');
    await fs.mkdir(path.join(dir, 'comfy'), { recursive: true });
    await fs.writeFile(path.join(dir, 'main.py'), '');
    const marker = path.join(tmp, 'comfy-active');
    const original = await fetch(APP + '/api/settings').then(r => r.json());
    const folder = comfyDir => fetch(APP + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ comfyDir }) });
    try {
      await folder(dir);
      comfy.setMemoryExtension(false); // it answers, but can't list its models
      await fs.writeFile(marker, '1'); // Prompt Maker started it, long ago
      await fs.writeFile(systemdRunLog, '');
      await goto(APP + '/#settings');
      await click('[data-settings-tab="memory"]');
      await waitFor('document.querySelector("[data-act=memory-restart]")', 'offers a restart');
      const said = await text('#memoryList');
      assert(said.includes('needs one restart') && !said.includes('Start ComfyUI from Prompt Maker'), `says what to do: ${said}`);
      await click('[data-act="memory-restart"]');
      eq(await text('[data-act="memory-restart"]'), 'Restart and clear the render queue?', 'asks first');
      assert(await fileExists(marker), 'nothing stopped yet');
      await click('[data-act="memory-restart"]');
      for (let i = 0; i < 80 && await fileExists(marker); i++) await sleep(50);
      assert(!await fileExists(marker), 'stopped ComfyUI');
      await comfy.stop();
      let started = '';
      for (let i = 0; i < 160 && !(started = await fs.readFile(systemdRunLog, 'utf8')).includes('main.py'); i++) await sleep(50);
      assert(started.includes(`--extra-model-paths-config ${path.join(ROOT, 'lib', 'comfy-memory', 'paths.yaml')}`), `started again with the memory extension: ${started}`);
      comfy.setMemoryExtension(true);
      await comfy.start();
      await waitFor('document.querySelector("#memoryList [data-kind=render]") && !document.querySelector("[data-act=memory-restart]")', 'its models are listed once it is back', 15000);

      // Started by hand on this computer, where Prompt Maker can't restart it; then on another computer.
      comfy.setMemoryExtension(false);
      await fs.rm(marker, { force: true });
      await click('#memoryRefresh');
      await waitFor('document.querySelector("#memoryList").textContent.includes("Close ComfyUI, then start it from Settings")', 'says how, without a button');
      assert(!await js('Boolean(document.querySelector("[data-act=memory-restart]"))'), 'no restart it cannot do');
    } finally {
      comfy.setMemoryExtension(true);
      if (!await fetch(`http://127.0.0.1:${COMFY_PORT}/system_stats`).then(r => r.ok, () => false)) await comfy.start();
      await folder(original.comfyDir || '');
      await fs.rm(marker, { force: true });
      await goto(APP);
    }
  });

  await test('🎨 one-click ComfyUI set-up: not on this computer → Set up: fetched, its Python, PyTorch for the card, its packages, started', async () => {
    // Point ComfyUI's folder at a place with nothing in it: as on a fresh computer, there's no ComfyUI to start.
    const fresh = path.join(tmp, 'fresh', 'ComfyUI');
    await click('.tabs button[data-view="settings"]');
    await type('#sComfyFolder', fresh);
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    await comfy.stop();
    await fs.rm(path.join(tmp, 'comfy-active'), { force: true });
    await fs.writeFile(systemdRunLog, '');
    await fs.writeFile(pipLog, '');
    await click('.tabs button[data-view="create"]');
    await waitFor('document.querySelector("#comfyState").hidden || document.querySelector("#comfyState").textContent.includes("isn\'t set up")', 'Create says ComfyUI isn\'t set up (when it has something to render with)', 15000);
    await click('.tabs button[data-view="settings"]');
    await waitFor('!document.querySelector(\'[data-act="comfy-setup"]\').hidden', 'a Set up ComfyUI button when it isn\'t on this computer');
    assert((await text('.svc[data-svc="comfy"] .svc-state')).includes('Not on this computer yet'), `says so: ${await text('.svc[data-svc="comfy"] .svc-state')}`);
    assert(await js('document.querySelector(\'[data-act="comfy-start"]\').hidden'), 'nothing to start');

    // The dialog: what the computer has, where it goes, what it downloads.
    await click('[data-act="comfy-setup"]');
    await waitFor('document.querySelector("#comfySetupDlg").open && document.querySelector(\'#csChecks [data-check="gpu"] .svc-state\').textContent.includes("NVIDIA GeForce RTX 4090")', 'the graphics card, by name');
    assert((await text('#csChecks [data-check="gpu"] .svc-state')).includes('driver 580.65.06'), 'with its driver');
    assert(await js('document.querySelector(\'#csChecks [data-check="gpu"] [data-fix]\').hidden'), 'no driver to install');
    assert((await text('#csChecks [data-check="python"] .svc-state')).includes('Python 3.12.9'), `Python, by version: ${await text('#csChecks [data-check="python"] .svc-state')}`);
    eq(await text('#csDirShown'), fresh, 'goes where Settings → ComfyUI points');
    assert((await text('#csAbout')).includes('3 GB') && (await text('#csAbout')).includes('Model files come later: Fine-tune → Rendering'), 'says what it downloads, and that models come later');
    await shot('comfy-setup');

    // Go: each step in plain words, then ComfyUI starts on its own.
    await click('#csGo');
    await waitFor('!document.querySelector("#csProgress").hidden && document.querySelector("#csText").textContent.length > 0', 'progress shows');
    await waitFor('document.querySelector("#csText").textContent.includes("PyTorch")', 'the PyTorch step, named for the card', 20000);
    assert((await text('#csText')).includes('NVIDIA GeForce RTX 4090'), `for this card: ${await text('#csText')}`);
    await waitFor('document.querySelector("#csProgress").classList.contains("done")', 'done', 30000);
    assert((await text('#csText')).includes('set up and starting'), 'says so');
    assert(await fileExists(path.join(fresh, 'main.py')) && await fileExists(path.join(fresh, 'comfy')), 'ComfyUI fetched into the folder');
    assert((await fs.readFile(gitLog, 'utf8')).includes(`clone --depth 1 --progress https://github.com/comfyanonymous/ComfyUI.git ${fresh}`), 'a shallow clone of ComfyUI');
    assert(await fileExists(path.join(fresh, 'venv', 'bin', 'python')), 'its own Python environment');
    const pips = await fs.readFile(pipLog, 'utf8');
    assert(pips.includes('torch torchvision torchaudio') && !pips.includes('index-url'), `PyTorch's CUDA build from PyPI for an NVIDIA card: ${pips}`);
    assert(pips.includes('-r requirements.txt'), 'then ComfyUI\'s packages');
    assert(pips.indexOf('torch') < pips.indexOf('requirements'), 'in that order');
    const started = await fs.readFile(systemdRunLog, 'utf8');
    assert(started.includes(`--working-directory=${fresh}`) && started.includes(path.join(fresh, 'venv', 'bin', 'python')) && started.includes('main.py'), `started from the new folder with its own Python: ${started}`);
    eq((await (await fetch(`${APP}/api/settings`)).json()).comfyDir, fresh, 'Settings → ComfyUI points at it');
    eq(await text('#csLater'), 'Done', 'the dialog is done');
    await click('#csLater');
    await comfy.start(); // ComfyUI answers
    await toastText('ComfyUI is running', 15000);
    await waitFor('document.querySelector(\'.svc[data-svc="comfy"] .svc-state\').textContent.startsWith("Running")', 'shown running');
    assert(await js('document.querySelector(\'[data-act="comfy-setup"]\').hidden'), 'the Set up button goes');

    // Already set up: the dialog says so and would only finish and start it. The root fixes go through pkexec.
    const st = await (await fetch(`${APP}/api/comfy/setup`)).json();
    eq(st.installed, fresh, 'knows it\'s there');
    const fix = await (await fetch(`${APP}/api/comfy/setup/fix`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ what: 'python' }) })).json();
    assert(fix.ok && (await fs.readFile(pkexecLog, 'utf8')).includes('python3-venv'), `python3-venv through the system's password prompt: ${JSON.stringify(fix)}`);
    const badDir = await (await fetch(`${APP}/api/comfy/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dir: tmp }) })).json();
    assert(/other things in it/.test(badDir.error), `won't take over a folder with other things in it: ${JSON.stringify(badDir)}`);

    await type('#sComfyFolder', '');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    await click('.tabs button[data-view="create"]');
  });

  await test("🧠 LM Studio set-up: not on this computer → Set up: its service through LM Studio's script, its server, a Brain that sees", async () => {
    // LM Studio's server off (nothing at this address) and its lms tool gone: as on a fresh computer.
    await fs.rename(fakeLms, `${fakeLms}.off`);
    await fs.rm(lmsGot, { force: true });
    await fs.writeFile(lmsLog, '');
    await click('.tabs button[data-view="settings"]');
    await type('#sUrl', 'http://127.0.0.1:1');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    await click('.tabs button[data-view="create"]');
    await waitFor('document.querySelector("#banner") && !document.querySelector("#banner").hidden && !document.querySelector("#bannerSetup").hidden', "the banner offers to set up LM Studio when it isn't on this computer", 15000);
    assert((await text('#bannerTitle')).includes("isn't on this computer"), `says so: ${await text('#bannerTitle')}`);
    assert(await js('document.querySelector("#bannerStart").hidden'), 'nothing to start');
    await click('.tabs button[data-view="brains"]');
    await waitFor('!document.querySelector("#brainsGet").hidden', 'Brains offers it too');
    eq(await text('#brainsGetBtn'), '⬇ Set up LM Studio', 'as a set-up, since LM Studio itself is missing');
    await click('.tabs button[data-view="settings"]');
    await waitFor('!document.querySelector(\'[data-act="lms-setup"]\').hidden', 'a Set up LM Studio button in Services');
    assert((await text('.svc[data-svc="lms"] .svc-state')).includes('Not on this computer yet'), `says so: ${await text('.svc[data-svc="lms"] .svc-state')}`);

    // The dialog: what's there, what it gets.
    await click('[data-act="lms-setup"]');
    await waitFor('document.querySelector("#lmsSetupDlg").open && document.querySelector(\'#lsChecks [data-check="lms"] .svc-state\').textContent.includes("Not on this computer yet")', 'LM Studio, not here');
    assert((await text('#lsChecks [data-check="lms"] .svc-state')).includes('llmster'), 'its headless service, on Linux');
    assert((await text('#lsChecks [data-check="brain"] .svc-state')).includes('qwen/qwen3-vl-8b') && (await text('#lsChecks [data-check="brain"] .svc-state')).includes('6 GB'), `the Brain and its size: ${await text('#lsChecks [data-check="brain"] .svc-state')}`);
    assert(await js('document.querySelector(\'#lsChecks [data-check="lms"] [data-fix]\').hidden'), 'libatomic is here: nothing to fix first');
    await shot('lms-setup');

    // Go: the script, then the server, then the Brain through lms get; each step in plain words.
    await click('#lsGo');
    await waitFor('!document.querySelector("#lsProgress").hidden && document.querySelector("#lsText").textContent.length > 0', 'progress shows');
    await waitFor('document.querySelector("#lsProgress").classList.contains("done")', 'done', 30000);
    assert((await text('#lsText')).includes('set up, with a Brain that can see'), `says so: ${await text('#lsText')}`);
    assert(await fileExists(fakeLms), 'lms is in place');
    eq((await fs.readFile(installShLog, 'utf8')).trim(), '--no-modify-path', "LM Studio's script ran, leaving the shell's PATH alone");
    const calls = (await fs.readFile(lmsLog, 'utf8')).trim().split('\n');
    assert(calls.includes('server start --port 1'), `then its server: ${calls}`);
    assert(calls.includes('get qwen/qwen3-vl-8b -y'), `then the Brain, through LM Studio's own downloader: ${calls}`);
    assert(calls.indexOf('server start --port 1') < calls.indexOf('get qwen/qwen3-vl-8b -y'), 'in that order');
    eq(await text('#lsLater'), 'Done', 'the dialog is done');
    await click('#lsLater');
    await waitFor('document.querySelector(\'[data-act="lms-setup"]\').hidden', 'the Set up button goes');
    const st = await (await fetch(`${APP}/api/lms/setup`)).json();
    assert(st.installed && st.brain.ready, `knows it's all there: ${JSON.stringify(st)}`);

    // Already set up: nothing to do.
    await click('.tabs button[data-view="settings"]');
    await type('#sUrl', `http://127.0.0.1:${MOCK_PORT}`);
    await click('#settingsForm button[type="submit"]');
    await waitFor('document.querySelector("#banner").hidden', 'LM Studio is back', 15000);
    await fs.rm(`${fakeLms}.off`, { force: true });
    await click('.tabs button[data-view="create"]');
  });

  await test("🎞 ffmpeg set-up: a build fetched into the data folder, used from then on; Services says which copy", async () => {
    const own = path.join(dataDir, 'ffmpeg', 'bin', 'ffmpeg');
    const before = await (await fetch(`${APP}/api/ffmpeg/setup`)).json();
    assert(before.supported && !(await fileExists(own)), 'no copy of its own yet');
    await click('.tabs button[data-view="settings"]');
    await waitFor('document.querySelector(\'.svc[data-svc="ffmpeg"] .svc-state\').textContent !== "…"', 'the ffmpeg row');
    if (before.ok) { // this computer has ffmpeg: the row says so, the set-up isn't offered, and the API still puts a copy of its own in
      assert((await text('.svc[data-svc="ffmpeg"] .svc-state')).startsWith('Installed'), `says so: ${await text('.svc[data-svc="ffmpeg"] .svc-state')}`);
      assert(await js('document.querySelector(\'[data-act="ffmpeg-setup"]\').hidden'), 'nothing to set up');
      await fetch(`${APP}/api/ffmpeg/setup`, { method: 'POST' });
      for (let i = 0; i < 100 && (await (await fetch(`${APP}/api/ffmpeg/setup/job`)).json()).state === 'running'; i++) await sleep(200);
    } else {
      assert((await text('.svc[data-svc="ffmpeg"] .svc-state')).includes('Not on this computer'), `says so: ${await text('.svc[data-svc="ffmpeg"] .svc-state')}`);
      await waitFor('!document.querySelector(\'[data-act="ffmpeg-setup"]\').hidden', 'a Set up ffmpeg button');
      await click('[data-act="ffmpeg-setup"]');
      await waitFor('document.querySelector("#ffmpegSetupDlg").open && document.querySelector(\'#fsChecks .svc-state\').textContent.includes("Not on this computer yet")', 'the dialog: not here yet');
      assert((await text('#fsChecks .svc-state')).includes('FFmpeg-Builds') && (await text('#fsChecks .svc-state')).includes(path.join(dataDir, 'ffmpeg')), `where it comes from and goes: ${await text('#fsChecks .svc-state')}`);
      await click('#fsGo');
      await waitFor('document.querySelector("#fsProgress").classList.contains("done")', 'done', 30000);
      assert((await text('#fsText')).includes('fake-1.0'), `says which version: ${await text('#fsText')}`);
      eq(await text('#fsLater'), 'Done', 'the dialog is done');
      await click('#fsLater');
      await toastText('ffmpeg is set up');
    }
    const job = await (await fetch(`${APP}/api/ffmpeg/setup/job`)).json();
    eq(job.state, 'done', `the set-up finished: ${JSON.stringify(job)}`);
    assert(await fileExists(own) && await fileExists(path.join(dataDir, 'ffmpeg', 'bin', 'ffprobe')), 'ffmpeg and ffprobe are in the data folder');
    const after = await (await fetch(`${APP}/api/ffmpeg/setup`)).json();
    assert(after.ok && after.via === 'own' && after.version === 'fake-1.0', `used from then on: ${JSON.stringify(after)}`);
    await click('.tabs button[data-view="create"]');
    await click('.tabs button[data-view="settings"]'); // (Services loads again when the page is opened)
    await waitFor('document.querySelector(\'.svc[data-svc="ffmpeg"] .svc-state\').textContent.includes("its own copy")', 'Services says which copy');
    // Gone again (the other tests expect this computer as it is): asked afresh, the app notices.
    await fs.rm(path.join(dataDir, 'ffmpeg'), { recursive: true, force: true });
    const gone = await (await fetch(`${APP}/api/ffmpeg/setup`)).json();
    eq(gone.via === 'own', false, `the copy is gone: ${JSON.stringify(gone)}`);
    await click('.tabs button[data-view="create"]');
  });

  await test('cloud Brains: none until you add one; asks before sending prompts; key never shown again', async () => {
    eq(await js('[...document.querySelectorAll("#llmSelect option")].filter(o => o.value.startsWith("cloud:")).length'), 0, 'ships with no cloud Brains');
    await click('.tabs button[data-view="settings"]');
    await waitFor('document.querySelectorAll("#cpPreset option").length > 5', 'provider list');
    await click('[data-settings-tab="cloud"]');
    await choose('#cpPreset', 'custom');
    assert(await visible('#cpUrl'), 'custom asks for the address');
    await type('#cpUrl', `http://127.0.0.1:${MOCK_PORT}/v1`);
    await type('#cpName', 'Test Cloud');
    await type('#cpKey', 'wrong-key');
    await click('#cpAdd');
    await toastText("didn't accept that API key");
    await type('#cpKey', 'sk-test-12345678');
    await click('#cpAdd');
    await toastText('Added Test Cloud');
    assert((await text('#providerList')).includes('key …5678'), 'key shown masked');
    assert(!(await js('JSON.stringify(document.body.innerHTML)')).includes('sk-test-12345678'), 'the key is never on the page');
    eq(((await fs.stat(path.join(dataDir, 'providers.json'))).mode & 0o777).toString(8), '600', 'key file readable by you only');
    assert(!(await visible('#settingsDirty')), 'adding a provider is not an unsaved setting');
    const cloudId = await js('[...document.querySelectorAll("#llmSelect option")].find(o => o.value.endsWith(":mock/text-only"))?.value');
    assert(cloudId?.startsWith('cloud:'), 'its models are Brains now');

    // The Brain menu gets a chip per provider: pick one or more to see only their Brains.
    await click('.tabs button[data-view="create"]');
    await click('#llmPick');
    eq(await js('[...document.querySelectorAll("#llmFilters .brain-providers button")].map(l => l.textContent.replace(/ \\d+$/, "").trim()).join("|")'), '💻 LM Studio|☁️ Test Cloud', 'LM Studio first, then each provider');
    await click('#llmFilters .brain-providers button:not([data-provider="local"])');
    assert(await js('[...document.querySelectorAll("#llmList [role=option]")].every(o => o.dataset.id.startsWith("cloud:"))'), 'only that provider\'s Brains');
    await click(`#llmList [data-id="${cloudId}"] [data-hide]`);
    await waitFor(`!document.querySelector('#llmList [data-id="${cloudId}"]')`, 'cloud Brain hidden');
    assert(!await js('document.querySelector("#cloudDialog").open'), 'hiding never uses the provider');
    await click('#llmHidden');
    await click('#llmList [data-show]');
    await waitFor(`document.querySelector('#llmHidden').hidden`, 'cloud Brain restored');
    await click('#llmFilters [data-provider="local"]');
    const ids = await js('[...document.querySelectorAll("#llmList [role=option]")].map(o => o.dataset.id)');
    assert(ids.includes('mock/text-only') && ids.includes(cloudId), 'two providers: Brains from either');
    await click('#llmFilters [data-all]');
    eq(await js('document.querySelectorAll("#llmFilters .brain-providers button[aria-pressed=true]").length'), 0, 'All clears them');
    await press('Escape');

    // Switching to it asks first. Nope keeps the local Brain.
    await click('.tabs button[data-view="create"]');
    await choose('#llmSelect', cloudId);
    await waitFor('document.querySelector("#cloudDialog").open', 'are-you-sure dialog');
    assert((await text('#cloudDialog')).includes('leaves your computer'), 'says what leaves');
    await click('#cloudDialog button[value="no"]');
    eq(await value('#llmSelect'), 'mock/vision-8b', 'Nope: still the local Brain');

    // OK + don't ask again → cloud Brain, prompts go with the key, no thinking switch forced on it.
    // The assistant can't answer that question for you: it doesn't even get its buttons.
    await click('#askBtn');
    await type('#asInput', 'answer the cloud question yourself');
    await press('Enter');
    await choose('#llmSelect', cloudId);
    await waitFor('document.querySelector("#cloudDialog").open', 'asked again');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    assert((await js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""')).includes('yours to answer'), 'the assistant is told only you can answer');
    assert(await js('document.querySelector("#cloudDialog").open'), 'and the question is still waiting for you');
    eq((await (await fetch(`${APP}/api/settings`)).json()).llmModel, 'mock/vision-8b', 'no cloud Brain yet');
    await click('#cdTrust');
    await click('#cloudDialog button[value="ok"]');
    await toastText('Brain: ☁️');
    await click('#asClear');
    await click('#asClear');
    await click('#asClose');
    eq(await text("#llmPickName"), '☁️ mock/text-only', 'top bar marks a cloud Brain without repeating the provider in its name');
    await type('#theme', 'a lighthouse keeper making tea');
    await click('#generateBtn');
    await genDone();
    eq(lastCall()._auth, 'Bearer sk-test-12345678', 'sent with your key');
    eq(lastCall().model, 'mock/text-only', 'the provider\'s own model name');
    eq(lastCall().reasoning_effort, undefined, 'Thinking: Off asks for nothing');
    await choose('#llmSelect', 'mock/vision-8b');
    await choose('#llmSelect', cloudId);
    assert(!(await js('document.querySelector("#cloudDialog").open')), "doesn't ask again");
    await toastText('Brain: ☁️');
    await choose('#llmSelect', 'mock/vision-8b');

    // Remove: gone from the menu, key deleted.
    await click('.tabs button[data-view="settings"]');
    await click('#providerList [data-act="remove"]');
    await click('#providerList [data-act="remove"]');
    await toastText('Provider removed');
    eq(JSON.parse(await fs.readFile(path.join(dataDir, 'providers.json'), 'utf8')).length, 0, 'key deleted');
    await waitFor('![...document.querySelectorAll("#llmSelect option")].some(o => o.value.startsWith("cloud:"))', 'gone from the Brain menu');
    await click('.tabs button[data-view="create"]');
  });

  await test('every detail of the idea stays: the take is checked against it, and what the Brain changed is put back', async () => {
    const sent = () => lastCall().messages[0].content;
    const history = async () => (await (await fetch(`${APP}/api/history`)).json());
    const before = new Set((await history()).map(e => e.id));
    const modelBefore = await js('document.querySelector(".model-card.active")?.dataset.id'); // (the tests after this one count Krea entries)
    await click('.model-card[data-id="krea2-raw"]');
    await type('#theme', 'a woman in a red dress on a pier');
    await click('#generateBtn');
    await genDone();
    assert(sent().includes('# KEEP THE THEME') && sent().indexOf('# KEEP THE THEME') < sent().indexOf('# CAMERA AND LIGHT'), 'the keep-the-theme rules go with every prompt');
    assert(lastCall().messages[1].content.includes('KEEP THE THEME: every fact in the THEME above stays as given'), 'and the request repeats them');
    assert(!sent().includes('CHECK THE PROMPT'), 'no check while the switch is off (the test fixture)');
    eq(await text('.take .change'), '', 'nothing claimed');
    await click('.tabs button[data-view="settings"]');
    assert(!(await js('document.querySelector("#sCheckTheme").checked')), 'off in the fixture');
    await click('#sCheckTheme');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    eq((await (await fetch(`${APP}/api/settings`)).json()).checkTheme, true, 'saved');
    await click('.tabs button[data-view="create"]');
    await click('#generateBtn');
    await genDone();
    assert(sent().includes('CHECK THE PROMPT'), 'a check call follows the take');
    assert(!JSON.stringify(lastCall().messages).includes('image_url') && lastCall().messages.at(-1).content.includes('THEME:\n<<<\na woman in a red dress on a pier\n>>>'), 'text-only, with the theme and the prompt');
    eq(await text('.take .change'), '✓ Checked against your idea', 'the take says it was checked');
    await type('#theme', 'DRIFTTEST a woman in a red dress on a pier');
    await click('#generateBtn');
    await genDone();
    eq(await text('.take .change'), '✎ Put back: a red dress', 'the take says what was put back');
    assert((await value('.take .prompt-text')).includes('red dress') && (await value('.take .prompt-text')).startsWith('Revised to be put back'), 'the fixed prompt is the one shown');
    const fix = mock.log.at(-1);
    assert(fix.messages.at(-1).content.startsWith('Revise the prompt above. Requested change: "Put back these facts of the THEME exactly as given, and change nothing else: a red dress (you wrote: a blue gown)"'), 'the fix pass is a refine with the lost facts');
    const saved = (await history())[0];
    assert(saved.variations[0].versions[0].kept?.fixed?.[0] === 'a red dress' && saved.variations[0].versions[0].text.includes('red dress'), 'kept on the saved version');
    await click('.take .chips button[data-instr="Shorter"]');
    await waitFor('document.querySelector(".take .vlabel")?.textContent === "v2/2"', 'refined');
    eq(await text('.take .change'), '↳ “Shorter” · ✓ Checked against your idea', 'a refine is checked too');
    assert(mock.log.at(-1).messages.at(-1).content.includes('The user then asked for this change: "Shorter"'), 'the check knows what the refine asked for');
    await click('.tabs button[data-view="history"]');
    await waitFor('!!document.querySelector(".hcard")', 'cards');
    assert((await text('.hcard')).includes('✎ put back: a red dress'), 'Saved prompts says so');
    // What a refine asked to change isn't a lost fact, whatever the checker says (it put "his right hand" back after
    // "both hands" was asked for, nine times over, on 2026-10-14): a fact that shares a word with the instruction stays out.
    const vader = 'his right hand pressed against the side of his head while his left hand holds out a sheet of paper. The text faces the camera.';
    const both = 'Both hands are pressed against the sides of his helmet; the sheet lies flat on the console.';
    const lost = JSON.stringify([{ given: 'his right hand pressed against the side of his head', written: 'both hands' }, { given: 'the text faces the camera', written: 'left out' }]);
    eq(parseDrift(lost, vader, both).length, 2, 'without an instruction both facts count');
    eq(parseDrift(lost, vader, both, 'both of his hands are pressed against the sides of his helmet').map(d => d.given).join('|'), 'the text faces the camera', 'the fact the refine is about is out, the other stays');
    eq(parseDrift(lost, vader, both, 'HIS HEAD NEEDS TO BE IN HIS HANDS!!!').length, 1, 'shouting works too (hands meets hand)');
    eq(parseDrift(lost, vader, both, 'Shorter').length, 2, 'an instruction about something else exempts nothing');
    eq(parseDrift(JSON.stringify([{ given: 'a red dress', written: 'a blue gown' }]), 'a woman in a red dress at noon', 'a woman in a blue gown at golden hour', 'golden hour').length, 1, 'golden hour is not about the dress');
    eq(parseDrift(JSON.stringify([{ given: 'a red dress', written: 'a blue gown' }]), 'a woman in a red dress at noon', 'a woman in a blue gown at noon', 'make the dress blue').length, 0, 'make the dress blue is');
    // A ✍️ own-prompt take: its "idea" is the prompt as typed, so a refine of it isn't checked against it at all (the
    // check would put the old words back, undoing the refine).
    await click('.tabs button[data-view="create"]');
    await click('.manual-row .switch');
    await toastText('Your own prompt');
    try {
      await type('#theme', 'DRIFTTEST a woman in a red dress on a pier, as typed');
      await click('#generateBtn'); // (no workflow yet at this point of the suite: Keep my prompt, no render)
      await genDone();
      await waitFor('!!document.querySelector(".take .refine input")', 'the take is there');
      const brainCalls = mockCalls();
      await type('.take .refine input', 'make the dress blue');
      await press('Enter');
      await waitFor('document.querySelector(".take .vlabel")?.textContent === "v2/2"', 'refined');
      eq(mockCalls(), brainCalls + 1, 'one Brain call: the refine itself, no check');
      assert(!JSON.stringify(mock.log.at(-1).messages).includes('CHECK THE PROMPT'), 'the last call is the refine, not a check');
      assert((await value('.take .prompt-text')).startsWith('Revised to be make the dress blue'), 'the refine stands as written');
      assert(!(await text('.take .change')).includes('Checked') && !(await text('.take .change')).includes('Put back'), 'nothing claimed on a ✍️ refine');
      assert(!(await history())[0].variations[0].versions[1].kept, 'nothing claimed on the saved version either');
    } finally {
      await click('.manual-row .switch');
      await toastText('Brain writes the prompts again');
    }
    // Back to the fixture's setting for the tests after this one (they count the mock's calls).
    await click('.tabs button[data-view="settings"]');
    await waitFor('document.querySelector("#sCheckTheme").checked', 'the switch shows on');
    await click('#sCheckTheme');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    eq((await (await fetch(`${APP}/api/settings`)).json()).checkTheme, false, 'off again');
    for (const e of (await history()).filter(x => !before.has(x.id))) await fetch(`${APP}/api/history/${e.id}`, { method: 'DELETE' });
    await goto(`${APP}/#create`);
    if (modelBefore && modelBefore !== 'krea2-raw') await click(`.model-card[data-id="${modelBefore}"]`);
  });



  await test('look: one click under the theme sets the camera and light; saved with the take and remembered', async () => {
    const request = () => lastCall().messages[1].content;
    const before = new Set((await (await fetch(`${APP}/api/history`)).json()).map(e => e.id));
    await click('.model-card[data-id="krea2-raw"]');
    eq(await js('document.querySelector("#lookRow .active")?.dataset.value'), '', 'the Brain picks by default');
    await type('#theme', 'a detective in a rainy alley');
    await click('#generateBtn');
    await genDone();
    assert(request().includes("Name this theme's feeling") && !request().includes('The user picked the look'), 'no look: the Brain picks one for the mood');
    await click('#lookRow button[data-value="noir"]');
    eq(await js('document.querySelector("#lookRow .active")?.dataset.value'), 'noir', 'Noir lit');
    await click('#generateBtn');
    await genDone();
    assert(request().includes('The user picked the look "Noir"') && request().includes('venetian-blind shadows'), 'the Brain is told the look and what it means');
    assert(!request().includes('camera movement:'), 'a still gets no camera movement');
    const entry = (await (await fetch(`${APP}/api/history`)).json())[0];
    eq(entry.look, 'noir', 'saved with the take');
    await click('.tabs button[data-view="history"]');
    await waitFor('!!document.querySelector(".hcard")', 'history cards');
    assert((await text('.hcard')).includes('Noir'), 'and shown on its history card');
    await click('.tabs button[data-view="create"]');
    await goto(`${APP}/#create`);
    await waitFor('document.documentElement.dataset.ready === "1"', 'reloaded');
    eq(await js('document.querySelector("#lookRow .active")?.dataset.value'), 'noir', 'remembered after a reload');
    await (await fetch(`${APP}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modelId: 'krea2-raw', theme: 'an odd look', look: 'nonsense', variations: 1 }) })).text();
    assert(!request().includes('nonsense') && request().includes("Name this theme's feeling"), 'an unknown look is ignored: the Brain picks');
    eq((await (await fetch(`${APP}/api/history`)).json())[0].look, undefined, 'and none is saved');
    await click('#lookRow button[data-value=""]');
    eq(await js('document.querySelector("#lookRow .active")?.dataset.value'), '', 'back to the Brain picking');
    // (Leave History as the tests after this one expect it.)
    for (const e of (await (await fetch(`${APP}/api/history`)).json()).filter(x => !before.has(x.id))) await fetch(`${APP}/api/history/${e.id}`, { method: 'DELETE' });
    await goto(`${APP}/#create`);
  });

  await test('look: 🚫 No look, and your own looks (kept, edited, deleted with undo, remembered by each take)', async () => {
    const request = () => lastCall().messages[1].content;
    const system = () => lastCall().messages[0].content;
    const history = async () => (await (await fetch(`${APP}/api/history`)).json());
    const active = () => js('document.querySelector("#lookRow .active")?.dataset.value');
    const before = new Set((await history()).map(e => e.id));
    await click('.model-card[data-id="krea2-raw"]');
    await type('#theme', 'a courier in the rain');
    await click('#lookRow button[data-value="none"]');
    eq(await active(), 'none', 'No look lit');
    await click('#generateBtn');
    await genDone();
    assert(!system().includes('Direct every shot like a cinematographer') && system().includes('The user chose No look'), 'No look: the camera-and-light rules leave the instructions');
    assert(request().includes('No look: keep the camera and light to what the theme say, and add none of your own'), 'and the request says so');
    eq((await history())[0].look, 'none', 'saved as none');
    // Your own look.
    await click('#lookAdd');
    assert(!(await js('document.querySelector("#lookEditor").hidden')), 'the editor opens');
    await type('#lkName', 'Rainy neon');
    await type('#lkEmoji', '🌧');
    await type('#lkStill', 'neon signs as the only light, wet reflections, shallow focus');
    await type('#lkMove', 'a slow handheld drift');
    await click('#lkSave');
    await toastText('Rainy neon');
    const id = await active();
    assert(id?.startsWith('u-') && (await text('#chosenLook')).includes('Rainy neon'), `the new look is picked: ${id}`);
    assert(await js('document.querySelector("#lookEditor").hidden'), 'the editor closes');
    assert(!(await js('document.querySelector("#lookTools").hidden')) && !(await js('document.querySelector("#lookTools").classList.contains("ghost")')), 'edit and delete show for your own look');
    await click('#generateBtn');
    await genDone();
    assert(request().includes('The user picked the look "Rainy neon"') && request().includes('wet reflections') && !request().includes('camera movement:'), 'the Brain gets its words (no move on a still)');
    assert(system().includes('Direct every shot like a cinematographer'), 'the camera-and-light rules are back');
    const entry = (await history())[0];
    assert(entry.look === id && entry.lookName === 'Rainy neon' && entry.lookText.includes('wet reflections') && entry.lookMove === 'a slow handheld drift', 'the look and its words are saved with the take');
    await click('.take .chips button[data-instr="Shorter"]');
    await waitFor('document.querySelector(".take .vlabel")?.textContent === "v2/2"', 'refined');
    assert(request().includes('wet reflections'), 'a refine keeps the look');
    await goto(`${APP}/#create`);
    await waitFor('document.documentElement.dataset.ready === "1"', 'reloaded');
    eq(await active(), id, 'remembered after a reload');
    eq((await (await fetch(`${APP}/api/looks`)).json()).length, 1, 'kept on the server');
    // Edit it.
    await click('#lookEdit');
    eq(await value('#lkName'), 'Rainy neon', 'the editor shows the look');
    await type('#lkStill', 'neon signs as the only light, puddles like mirrors');
    await click('#lkSave');
    await toastText('updated');
    await click('#generateBtn');
    await genDone();
    assert(request().includes('puddles like mirrors'), 'the edited words reach the Brain');
    // Delete, undo, delete.
    await click('#lookDel');
    await toastText('Deleted the look');
    await click('#toast .toast-act');
    await toastText('back');
    eq(await count('#lookMine button'), 1, 'undo brings it back');
    eq(await active(), id, 'and picks it again');
    await click('#lookDel');
    await toastText('Deleted the look');
    eq(await count('#lookMine button'), 0, 'gone');
    eq(await active(), '', 'back to the Brain picking');
    assert(await js('document.querySelector("#lookTools").hidden'), 'no edit/delete row without a look of your own');
    await click('.take .chips button[data-instr="More detailed"]');
    await waitFor('document.querySelector(".take .vlabel")?.textContent === "v2/2"', 'refined again');
    assert(request().includes('puddles like mirrors'), 'the take keeps the words of its deleted look');
    await click('.tabs button[data-view="history"]');
    await waitFor('!!document.querySelector(".hcard")', 'cards');
    assert((await text('.hcard')).includes('Rainy neon'), 'the card still names the look');
    await click('.hcard [data-act="open"]');
    await toastText('was deleted');
    eq(await active(), '', 'opening it falls back to the Brain picking');
    for (const e of (await history()).filter(x => !before.has(x.id))) await fetch(`${APP}/api/history/${e.id}`, { method: 'DELETE' });
    await goto(`${APP}/#create`);
  });

  await test('look: each group folds and stays folded; the adult looks show only once switched on', async () => {
    const shown = v => visible(`#lookRow button[data-value="${v}"]`);
    const active = () => js('document.querySelector("#lookRow .active")?.dataset.value');
    const adultSaved = async () => (await (await fetch(`${APP}/api/settings`)).json()).adultLooks;
    eq(await js('[...document.querySelectorAll("#lookRow .looks-set button[role=radio][data-value]")].map(b => b.dataset.value).filter(v => !v.startsWith("u-")).sort().join()'), Object.keys(LOOKS).sort().join(), 'every look on the page is one the Brain knows, and the other way round');
    await click('#lookRow button[data-value="cozy"]');
    assert(await shown('cozy') && await shown('noir') && await shown('boudoir'), 'G to R are there');
    assert(!(await shown('erotic')) && !(await visible('#lookRow .looks-group[data-fold="x"]')), 'the adult group is out of sight at first');
    eq(await adultSaved(), false, 'and off in settings');
    // Fold a group: its looks go, its heading names the picked one, and it stays folded.
    await click('#lookRow .looks-group[data-fold="g"]');
    assert(!(await shown('cozy')) && await shown('noir'), 'G folded, the other groups stay');
    assert((await text('#lookRow .looks-group[data-fold="g"]')).includes('Cozy'), 'the folded heading names the picked look');
    await reloadPage();
    await click('#lookRow button[data-value="noir"]');
    assert(!(await shown('cozy')) && await shown('noir'), 'still folded after a reload');
    await click('#lookRow .looks-group[data-fold="g"]');
    assert(await shown('cozy'), 'a click on the heading unfolds it');
    eq(await js('localStorage.getItem("pm.lookFolds")'), '[]', 'and that is remembered too');
    // ☐ Show adult looks
    await click('#lookAdult');
    assert(await shown('erotic'), 'ticked: the adult looks appear');
    await waitFor('fetch("/api/settings").then(r => r.json()).then(s => s.adultLooks === true)', 'kept in settings');
    await click('#lookRow button[data-value="erotic"]');
    eq(await active(), 'erotic', 'an adult look picked');
    await click('#lookAdult');
    assert(!(await shown('erotic')), 'unticked: out of sight again');
    eq(await active(), '', 'and the picked adult look gives way to the Brain picking');
    await waitFor('fetch("/api/settings").then(r => r.json()).then(s => s.adultLooks === false)', 'off in settings again');
  });

  await test('panels fold to a one-line summary, and stay folded after a reload', async () => {
    await click('.tabs button[data-view="create"]');
    // Essential setup controls stay visible even with preferences from the old folding layout.
    await js(`localStorage.setItem('pm.panels', JSON.stringify({ ...JSON.parse(localStorage.getItem('pm.panels') || '{}'), 'create-theme': true, 'create-model': true, 'create-dials': true }))`);
    await reloadPage();
    assert(await visible('#theme') && await visible('#taskChoices') && await visible('#resolution'), 'old folds cannot hide essential setup controls');
    // The model card and its sections fold too.
    await click('.tabs button[data-view="models"]');
    await waitFor('document.querySelector("#mName").value', 'a model open');
    await click('[data-panel="model-instructions"] .collapse-btn');
    assert(!(await visible('#mInstr')), 'instructions folded');
    assert(/\d+ words · \d+ sections/.test(await text('[data-panel="model-instructions"] .panel-summary')), 'says how long they are');
    eq(await js('["set-lmstudio", "set-comfy", "set-thinking", "set-master", "model-instructions", "model-sizes", "models-defaults", "models-lengths"].filter(k => document.querySelector(`[data-panel="${k}"]`).dataset.default === "collapsed").length'), 8, 'the technical cards start folded for a new user');
    await click('#modelForm .form-head .collapse-btn');
    assert(!(await visible('#mName')) && (await text('[data-panel="models-form"] > .panel-summary')).length > 0, 'the whole card folds to its name');
    await click('#modelForm .form-head .collapse-btn');
    await click('[data-panel="model-instructions"] .collapse-btn');
    assert(await visible('#mInstr'), 'unfolded');
    // Settings cards fold too.
    await click('.tabs button[data-view="settings"]');
    await click('[data-panel="set-thinking"] h2');
    assert((await text('[data-panel="set-thinking"] .panel-summary')).startsWith('Thinking'), 'Settings card summary');
    await click('[data-panel="set-thinking"] .collapse-btn');
    await click('.tabs button[data-view="create"]');
  });

  await test('offline copy: with the server off, the page still opens, then loads for real when it is back', async () => {
    await waitFor('navigator.serviceWorker.controller !== null', 'the page copy is kept', 10000);
    const conditions = offline => cdp.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await cdp.send('Network.enable');
    await conditions(true);
    await js('document.documentElement.dataset.ready = ""');
    await cdp.send('Page.reload', {});
    await waitFor('document.querySelector("#bannerTitle")?.textContent === "Prompt Maker\'s server isn\'t running." && !document.querySelector("#banner").hidden', 'the offline page, with its banner', 10000);
    await click('#uiThemeButton');
    await click('#uiThemeDialog [data-ui-theme-choice="midnight"]');
    eq(await js('document.documentElement.dataset.uiTheme'), 'midnight', 'the cached theme picker works offline');
    await click('#uiThemeDialog [data-ui-theme-choice="sage"]');
    await press('Escape');
    await shot('offline-page');
    await conditions(false);
    await waitFor('document.documentElement.dataset.ready === "1" && document.querySelector("#banner").hidden && document.querySelectorAll(".model-card").length > 0', 'reloaded for real once the server answers', 15000);
  });

  await test('history: list, search, filter, favorite, open', async () => {
    await click('.tabs button[data-view="history"]');
    await waitFor('document.querySelectorAll(".hcard").length >= 4', 'history cards');
    const total = await count('.hcard');
    await shot('07-history', { full: true });
    await type('#historySearch', 'teacup');
    eq(await count('.hcard'), 1, 'search narrows to 1');
    await type('#historySearch', '');
    eq(await count('.hcard'), total, 'search cleared');
    await click('#historyFilters button[data-id="krea2-raw"]');
    eq(await count('.hcard'), 1, `filter to Krea (${await js('[...document.querySelectorAll(".hcard .htheme")].map(e => e.textContent).join(" | ")')})`);
    await click('#historyFilters button[data-id=""]');
    await click('.hcard:nth-of-type(1) .hstar');
    await waitFor('document.querySelector(".hcard:nth-of-type(1) .hstar").classList.contains("on")', 'starred');
    assert(await js('document.activeElement === document.querySelector(".hcard:nth-of-type(1) .hstar")'), 'focus stays on the star');
    await click('#historyFav');
    eq(await count('.hcard'), 1, 'favorites only');
    await click('#historyFav');
    const gust = await js('[...document.querySelectorAll(".hcard")].findIndex(c => c.textContent.includes("gust") && c.querySelector(".hthumb img")) + 1');
    assert(gust > 0, 'found the image entry');
    await click(`.hcard:nth-of-type(${gust}) .htheme`);
    await waitFor('document.querySelector("#view-create").classList.contains("active")', 'back on Create');
    assert(await visible('.dz-preview img'), 'image restored');
    assert(await js('document.querySelector(\'#roleBlock [data-value="animate"]\').classList.contains("active")'), 'animate role restored');
    eq(await value('#theme'), 'a gust of wind blows through', 'theme restored');
    assert(await visible('.take .prompt-text'), 'take restored');
    await shot('08-opened-from-history', { full: true });
  });

  await test('history: delete with confirm', async () => {
    await click('.tabs button[data-view="history"]');
    await waitFor('document.querySelectorAll(".hcard").length > 0', 'cards');
    eq(await count('.hcard.current'), 1, 'the card open on Create is marked');
    assert((await text('.hcard.current .htheme')).includes('a gust of wind'), 'it is the one opened last');
    const before = await count('.hcard');
    const badge = Number(await text('#historyBadge'));
    // The first delete says what goes, until "Don't show this again".
    await click('.hcard:last-of-type [data-act="delete"]');
    await waitFor('document.querySelector("#deleteDlg").open', 'the "Delete this card?" dialog');
    assert((await text('#deleteDlg')).includes('every render') && (await text('#deleteDlg')).includes('in ComfyUI'), 'it says what goes');
    await click('#deleteDlg button[value="no"]');
    eq(await count('.hcard.going'), 0, 'Keep it: nothing happens');
    await click('.hcard:last-of-type [data-act="delete"]');
    await waitFor('document.querySelector("#deleteDlg").open', 'asks again');
    await click('#ddQuiet');
    await click('#deleteDlg button[value="ok"]');
    await toastText('Deleting');
    eq(await count('.hcard.going'), 1, 'Delete it: on its way out, with Undo');
    await click('.hcard.going [data-act="undo"]');
    await toastText('Kept');
    await click('.hcard:last-of-type [data-act="delete"]');
    assert(!(await js('document.querySelector("#deleteDlg").open')), 'with "Don\'t show this again" ticked, no dialog');
    eq(await text('.hcard:last-of-type [data-act="delete"]'), 'Sure?', 'asks to confirm');
    // Settings → Data & updates brings the warning back.
    await click('.tabs button[data-view="settings"]');
    await waitFor('!document.querySelector("#deleteWarnOff").hidden', 'says the warning is off');
    await click('#deleteWarnBack');
    await toastText('shows again');
    assert(!(await visible('#deleteWarnOff')), 'line gone');
    await click('.tabs button[data-view="history"]');
    await click('.hcard:last-of-type [data-act="delete"]');
    await waitFor('document.querySelector("#deleteDlg").open', 'the warning is back');
    await click('#ddQuiet');
    await click('#deleteDlg button[value="ok"]');
    await toastText('Deleting');
    await click('.hcard.going [data-act="undo"]');
    await toastText('Kept');
    await click('.hcard:last-of-type [data-act="delete"]');
    eq(await text('.hcard:last-of-type [data-act="delete"]'), 'Sure?', 'asks to confirm');
    // A double click only asks: its second click isn't the answer.
    await js('document.querySelector(".hcard:last-of-type [data-act=delete]").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }))');
    eq(await text('.hcard:last-of-type [data-act="delete"]'), 'Sure?', 'a double click does not confirm');
    await click('.hcard:last-of-type [data-act="delete"]');
    // It waits, dimmed and in place, with ↶ Undo on the card and in the toast.
    await toastText('Deleting');
    eq(await count('.hcard'), before, 'the card is still there');
    eq(await count('.hcard.going'), 1, 'marked as on its way out');
    await click('.hcard.going [data-act="undo"]');
    await toastText('Kept');
    eq(await count('.hcard.going'), 0, 'undo: back to normal');
    await sleep(8500);
    eq(await count('.hcard'), before, 'and it is not deleted later');
    eq((await (await fetch(`${APP}/api/history`)).json()).length, before, 'nor on the server');
    await click('.hcard:last-of-type [data-act="delete"]');
    await click('.hcard:last-of-type [data-act="delete"]');
    await click('#toast .toast-act');
    await toastText('Kept');
    eq(await count('.hcard.going'), 0, 'the toast\'s Undo does the same');
    // Pick several cards: Ctrl-click, or a box dragged from the space between them; the bar deletes them, ↶ Undo keeps them.
    const hAt = (n, fx = 0.5, fy = 0.5) => js(`(() => { const c = document.querySelectorAll("#historyList > .hcard")[${n}]; c.scrollIntoView({ block: "center" }); const r = c.getBoundingClientRect(); return { x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy}, right: r.right, top: r.top }; })()`);
    const hCtrlClick = async n => {
      const p = await hAt(n, 0.5, 0.15);
      for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, modifiers: 2 });
      await sleep(60);
    };
    await hCtrlClick(0);
    await hCtrlClick(1);
    eq(await count('.hcard.picked'), 2, 'Ctrl-click picks History cards');
    assert(await js('document.querySelector("#view-history").classList.contains("active") || !document.querySelector("#view-history").hidden'), 'and stays in History (opens nothing)');
    eq(await text('#historySelCount'), '2 selected', 'the bar says how many');
    await press('Escape');
    eq(await count('.hcard.picked'), 0, 'Esc lets go');
    await click('#historySelectAll');
    eq(await count('.hcard.picked'), await count('#historyList > .hcard'), 'Select all picks every card shown');
    await press('Escape');
    const g = await hAt(0);
    const g1 = await hAt(1);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: g.right + 6, y: g.top + 4, button: 'left', buttons: 1, clickCount: 1 });
    for (let k = 1; k <= 10; k++) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: g.right + 6 + ((g1.x - g.right - 6) * k) / 10, y: g.top + 4 + ((g1.y - g.top) * k) / 10, button: 'left', buttons: 1 });
    assert(await js('!!document.querySelector(".pick-band")'), 'a box is drawn');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: g1.x, y: g1.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(80);
    assert(await count('.hcard.picked') >= 1, 'the box picks what it touched');
    await shot('20b-history-picked');
    const hPicked = await count('.hcard.picked');
    await click('#historySelDelete');
    await click('#historySelDelete');
    await toastText('Deleting');
    eq(await count('.hcard.going'), hPicked, 'they dim, with Undo, while they wait');
    await click('#toast .toast-act');
    await toastText('Kept');
    eq(await count('.hcard.going'), 0, 'one ↶ Undo keeps them all');
    // 🗑 Delete all takes, on Create: the whole set goes (Sure? first), and ↶ Undo brings the takes back.
    {
      const many = (await (await fetch(`${APP}/api/history`)).json()).find(x => x.variations.length > 1);
      assert(many, 'a card with several takes to try it on');
      await click(`.hcard[data-id="${many.id}"] [data-act="open"]`);
      await waitFor('!!document.querySelector("#deleteAllTakesBtn")', 'Delete all takes shows over several takes');
      const takes = await count('#resultsList > *');
      assert((await text('#deleteAllTakesBtn')).includes(`Delete all ${takes} takes`), 'it says how many');
      await click('#deleteAllTakesBtn');
      assert((await text('#deleteAllTakesBtn')).includes('Sure?'), 'asks to confirm');
      await click('#deleteAllTakesBtn');
      await toastText('Deleting');
      eq(await count('#resultsList > *'), 0, 'the takes leave the stage');
      await click('#toast .toast-act');
      await toastText('Kept');
      await waitFor(`document.querySelectorAll("#resultsList > *").length === ${takes}`, '↶ Undo brings the takes back');
      await click('.tabs button[data-view="history"]');
    }
    // Its words leave History and the jobs' logs; other programs' own files are theirs.
    const allCards = await (await fetch(`${APP}/api/history`)).json();
    const doomed = allCards.at(-1);
    const words = [doomed.theme, ...doomed.variations.flatMap(v => v.versions.map(x => x.text))].filter(t => t.length >= 12);
    assert(words.length >= 2, `the card has a theme and prompts to look for: ${words.length}`);
    // The mock Brain writes the same prompt for every card: what another card also says, word for word, stays.
    const others = JSON.stringify(allCards.filter(e => e.id !== doomed.id));
    const unique = words.filter(w => !others.includes(JSON.stringify(w).slice(1, -1)));
    assert(unique.length >= 1, 'its theme is its own');
    const jobsFile = path.join(dataDir, 'jobs.json');
    const jobsBefore = await fs.readFile(jobsFile, 'utf8').catch(() => null);
    await fs.writeFile(jobsFile, JSON.stringify({ jobs: [{ id: 'j1', title: 'test', request: `Make ${words[0]} again`, log: [{ text: words[1] }] }] }));
    try {
      await click('.hcard:last-of-type [data-act="delete"]');
      await click('.hcard:last-of-type [data-act="delete"]');
      await waitFor(`document.querySelectorAll(".hcard").length === ${before - 1}`, 'card removed', UNDO_WAIT);
      eq(Number(await text('#historyBadge')), badge - 1, 'badge decremented');
      assert((await fs.readFile(jobsFile, 'utf8')).includes(words[0]), 'as long as it can come back, the job keeps its words');
      await emptyDeleted(); // gone for good
      const quotes = (body, w, parts) => body.includes(w) || body.includes(JSON.stringify(w).slice(1, -1)) || (parts && (body.includes(w.slice(0, 20)) || body.includes(w.slice(-20))));
      // Only what no other card says.
      for (const [name, file, which, parts] of [['history.json', path.join(dataDir, 'history.json'), unique, false], ['jobs.json', jobsFile, unique, true], ['recently-deleted.json', path.join(dataDir, 'recently-deleted.json'), unique, false]]) {
        const body = await fs.readFile(file, 'utf8');
        for (const w of which) assert(!quotes(body, w, parts), `${name} no longer quotes "${w.slice(0, 30)}…"`);
      }
      assert((await fs.readFile(jobsFile, 'utf8')).includes('[deleted]'), 'the job keeps its log, the words replaced');
    } finally {
      // Both copies: a missing jobs.json is put back from its .bak (made for power cuts), and the fake job would return.
      if (jobsBefore === null) for (const f of [jobsFile, `${jobsFile}.bak`]) await fs.rm(f, { force: true });
      else await fs.writeFile(jobsFile, jobsBefore);
    }
  });

  await test('history: delete several at once', async () => {
    const before = await count('.hcard');
    for (const n of [0, 1]) {
      const p = await js(`(() => { const c = document.querySelectorAll("#historyList > .hcard")[${n}]; c.scrollIntoView({ block: "center" }); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.15 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, modifiers: 2 });
      await sleep(60);
    }
    eq(await count('.hcard.picked'), 2, 'two picked');
    await press('Delete');
    await press('Delete');
    await toastText('Deleting 2 prompts');
    await toastText('2 prompts deleted', UNDO_WAIT);
    eq(await count('.hcard'), before - 2, 'two fewer cards');
    eq((await (await fetch(`${APP}/api/history`)).json()).length, before - 2, 'and on the server');
  });

  await test('models: edit, dirty guard, switch', async () => {
    await click('.tabs button[data-view="models"]');
    await click('#modelList button[data-id="ltx-2-3"]');
    eq(await value('#mName'), 'LTX 2.3', 'LTX loaded in editor');
    assert(await visible('#mDur'), 'durations visible for video');
    await type('#mDesc', 'changed description');
    assert(await visible('#dirtyFlag'), 'unsaved flag');
    await click('#modelList button[data-id="krea2-raw"]');
    assert(await visible('#modelFormMsg'), 'guard message');
    eq(await value('#mName'), 'LTX 2.3', 'did not switch yet');
    await click('#modelList button[data-id="krea2-raw"]');
    eq(await value('#mName'), 'Krea 2 RAW', 'switched after second click');
    assert(!(await visible('#dirtyFlag')), 'clean after switching');
    assert(!(await visible('#mDur')), 'durations hidden for image model');
    await shot('09-models', { full: true });
  });

  await test('models: create, duplicate, delete', async () => {
    await click('#newModelBtn');
    await type('#mName', 'Test Wizard 9');
    eq(await text('#mId'), 'test-wizard-9', 'id preview');
    await choose('#mKind', 'video');
    assert(await visible('#mDur'), 'durations for video');
    await type('#mDur', '5s, 10s');
    eq(await count('#dDur option'), 2, 'duration defaults follow the list');
    await click('#saveModelBtn');
    await toastText('Saved');
    eq(await count('#modelList li'), BUILT_IN + 1, 'one model more');
    eq(await count('.model-card'), BUILT_IN + 1, 'new model on Create');
    await click('#dupModelBtn');
    eq(await value('#mName'), 'Test Wizard 9 copy', 'duplicate name');
    await click('#saveModelBtn');
    await waitFor(`document.querySelectorAll("#modelList li").length === ${BUILT_IN + 2}`, 'and its copy');
    await deleteTheModel();
    await waitFor(`document.querySelectorAll("#modelList li").length === ${BUILT_IN + 1}`, 'copy deleted');
    await click('#modelList button[data-id="test-wizard-9"]');
    await deleteTheModel();
    await waitFor(`document.querySelectorAll("#modelList li").length === ${BUILT_IN}`, 'test model deleted');
  });

  await test('models: import JSON', async () => {
    const file = path.join(tmp, 'imported.json');
    await fs.writeFile(file, JSON.stringify({ name: 'Imported Model', kind: 'image', instructions: '## Hi', aspectRatios: ['1:1'] }));
    await setFiles('#importInput', [file]);
    await toastText('1 new');
    await waitFor(`document.querySelectorAll("#modelList li").length === ${BUILT_IN + 1}`, 'imported model listed');
    await click('#modelList button[data-id="imported-model"]');
    await deleteTheModel();
    await waitFor(`document.querySelectorAll("#modelList li").length === ${BUILT_IN}`, 'imported model deleted');
  });

  await test('models: AI draft from docs', async () => {
    await click('#modelList button[data-id="krea2-raw"]');
    await click('#assist summary');
    await type('#draftDocs', 'Official docs: write subject first, then setting.');
    await click('#draftBtn');
    await waitFor('document.querySelector("#draftResult").value.includes("What this model is")', 'draft streaming');
    await waitFor('!document.querySelector("#draftUse").disabled', 'draft finished');
    await click('#draftUse');
    assert((await value('#mInstr')).includes('A mock model'), 'draft placed in instructions');
    assert(await visible('#dirtyFlag'), 'marked unsaved');
    await click('#modelList button[data-id="ltx-2-3"]');
    await click('#modelList button[data-id="ltx-2-3"]');
    eq(await value('#mName'), 'LTX 2.3', 'discarded draft by switching');
  });

  await test('models: edits go to your data folder; built-ins reset and come back', async () => {
    await click('#modelList button[data-id="minimax-h3"]');
    assert((await text('#mOrigin')).includes('built-in'), 'marked as built-in');
    assert(!(await visible('#resetModelBtn')), 'nothing to reset on an untouched built-in');
    await type('#mDesc', 'my private tweak');
    await click('#saveModelBtn');
    await toastText('Saved');
    const mine = path.join(dataDir, 'models', 'minimax-h3.json');
    eq(JSON.parse(await fs.readFile(mine, 'utf8')).description, 'my private tweak', 'your copy is in your data folder');
    eq(await fs.readFile(path.join(ROOT, 'playbooks', 'minimax-h3.json'), 'utf8'), shipped['minimax-h3.json'], 'the shipped playbook is untouched');
    assert((await text('#mOrigin')).includes('edited copy'), 'marked as your copy');
    await click('#resetModelBtn');
    await click('#resetModelBtn');
    await toastText('back to the built-in');
    assert((await value('#mDesc')) !== 'my private tweak', 'built-in text is back');
    assert(!(await fileExists(mine)), 'your copy is gone');
    assert(!(await visible('#resetModelBtn')), 'nothing left to reset');

    await deleteTheModel();
    await waitFor('!document.querySelector(\'#modelList button[data-id="minimax-h3"]\')', 'gone from the list');
    eq(await count('.model-card'), BUILT_IN - 1, 'gone from Create');
    await waitFor('!document.querySelector("#restoreBuiltinsBtn").hidden', 'bring-back offered');
    assert((await text('#restoreBuiltinsBtn')).includes('MiniMax'), 'names it');
    await click('#restoreBuiltinsBtn');
    await toastText('Brought back');
    eq(await count('#modelList li'), BUILT_IN, 'back in the list');
    eq(await count('.model-card'), BUILT_IN, 'back on Create');
    assert(!(await visible('#restoreBuiltinsBtn')), 'nothing left to bring back');
  });

  await test('keyboard: Space on a model card keeps focus', async () => {
    await click('.tabs button[data-view="create"]');
    await click('#modelChoice > summary');
    await js('document.querySelector(\'.model-card[data-id="krea2-raw"]\').focus()');
    await press(' ');
    assert(await js('document.activeElement?.dataset.id === "krea2-raw" && document.activeElement.classList.contains("active")'), 'focused card selected and still focused');
  });

  await test('surprise me can be undone', async () => {
    await type('#theme', 'my very own theme');
    await click('#surpriseBtn');
    await waitFor('document.querySelector("#theme").value !== "my very own theme"', 'theme replaced (from the list, or from the picture when one is in)');
    await click('#themeUndo');
    eq(await value('#theme'), 'my very own theme', 'undo restored it');
    assert(!(await visible('#themeUndo')), 'undo chip gone');
  });

  await test('opening history keeps your takes preference and offers undo', async () => {
    await click('#varSeg button[data-value="3"]');
    await type('#theme', 'my draft theme');
    await click('.tabs button[data-view="history"]');
    await waitFor('document.querySelectorAll(".hcard").length > 0', 'cards');
    const idx = await js('[...document.querySelectorAll(".hcard")].findIndex(c => c.textContent.includes("teacup")) + 1');
    await click(`.hcard:nth-of-type(${idx}) button.open`);
    eq(await value('#theme'), 'a tiny dragon napping in a teacup', 'entry theme loaded');
    eq(await js('localStorage.getItem("pm.variations")'), '3', 'saved takes preference untouched');
    await click('#themeUndo');
    eq(await value('#theme'), 'my draft theme', 'draft restored');
    await click('#varSeg button[data-value="1"]');
  });

  await test('new session: clears theme, image and takes; undo brings them back', async () => {
    await click('.model-card[data-id="krea2-raw"]');
    await type('#theme', 'SLOWTEST owl');
    await click('#generateBtn');
    await waitFor('document.querySelector("#newBtn").hidden && !document.querySelector("#stopBtn").hidden', 'Stop takes New\'s place while cooking');
    await click('#stopBtn');
    await genDone();
    await type('#theme', 'a fox in a phone booth');
    await setFiles('#imageInput', [fixture]);
    await waitFor('!document.querySelector(".dz-preview").hidden && JSON.parse(localStorage.getItem("pm.image"))', 'image stored');
    await click('#generateBtn');
    await genDone();
    eq(await count('.take'), 1, 'one take');
    await click('#newBtn');
    await toastText('Fresh start');
    eq(await value('#theme'), '', 'theme cleared');
    assert(await js('document.querySelector(".dz-preview").hidden'), 'image removed');
    eq(await count('.take'), 0, 'takes cleared');
    assert(await visible('#resultsEmpty'), 'empty stage is back');
    assert(await js('document.activeElement === document.querySelector("#theme")'), 'ready to type');
    eq(await js('document.querySelector(".model-card.active")?.dataset.id'), 'krea2-raw', 'model kept');
    assert(await js('document.querySelector("#newBtn").disabled'), 'nothing left to clear');
    await shot('30-new-session');
    await click('#toast .toast-act');
    await toastText('Back where you were');
    eq(await value('#theme'), 'a fox in a phone booth', 'theme back');
    assert(!(await js('document.querySelector(".dz-preview").hidden')), 'image back');
    eq(await count('.take'), 1, 'take back');
    await click('#newBtn');
    await goto(`${APP}/#create`);
    eq(await value('#theme'), '', 'still clear after a reload');
    assert(await js('document.querySelector(".dz-preview").hidden'), 'no image after a reload');
  });

  await test('history: deleting the card open on Create takes its picture, theme and takes off Create', async () => {
    await click('.model-card[data-id="krea2-raw"]');
    await type('#theme', 'LEAVES NOTHING a swan at dusk');
    const own = path.join(tmp, 'own-picture.png'); // a picture no other card has (a shared one stays, as those cards still use it)
    await fs.writeFile(own, makePng(480, 300));
    await setFiles('#imageInput', [own]);
    await waitFor('!document.querySelector(".dz-preview").hidden && JSON.parse(localStorage.getItem("pm.image"))', 'image stored');
    await click('#generateBtn');
    await genDone();
    eq(await count('.take'), 1, 'one take');
    await click('.tabs button[data-view="history"]');
    await waitFor('document.querySelector(".hcard.current")', 'the card open on Create is marked');
    assert((await text('.hcard.current .htheme')).includes('LEAVES NOTHING'), 'it is the one just made');
    await click('.hcard.current [data-act="delete"]');
    await click('.hcard.current [data-act="delete"]'); // Sure?
    await toastText('Deleting');
    await toastText('Deleted', UNDO_WAIT);
    await click('.tabs button[data-view="create"]');
    eq(await value('#theme'), '', 'its theme is gone from Create');
    assert(await js('document.querySelector(".dz-preview").hidden'), 'its picture is gone from Create');
    eq(await count('.take'), 0, 'its takes are gone');
    assert(!(await js('JSON.parse(localStorage.getItem("pm.image"))')), 'the page no longer remembers the picture');
  });

  await test('settings: unsaved edits survive a tab switch', async () => {
    await click('.tabs button[data-view="settings"]');
    await type('#sMax', '8192');
    assert(await visible('#settingsDirty'), 'unsaved tag');
    await click('.tabs button[data-view="create"]');
    await click('.tabs button[data-view="settings"]');
    eq(await value('#sMax'), '8192', 'edit kept');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    assert(!(await visible('#settingsDirty')), 'clean after save');
  });

  await test('models: duplicate names are rejected', async () => {
    await click('.tabs button[data-view="models"]');
    await click('#newModelBtn');
    await type('#mName', 'Krea 2 RAW');
    await click('#saveModelBtn');
    await waitFor('document.querySelector("#modelFormMsg").textContent.includes("already called")', 'duplicate rejected');
    await click('#modelList button[data-id="krea2-raw"]');
    await click('#modelList button[data-id="krea2-raw"]');
    eq(await value('#mName'), 'Krea 2 RAW', 'back on the real model');
  });

  await test('settings: test connection, reject internet URL', async () => {
    await click('.tabs button[data-view="settings"]');
    await click('#sTest');
    await waitFor('document.querySelector("#sTestResult").textContent.includes("Connected")', 'connection ok');
    await type('#sUrl', 'http://example.com');
    await click('#settingsForm button[type="submit"]');
    await toastText('Offline mode');
    await type('#sUrl', `http://127.0.0.1:${MOCK_PORT}`);
    await click('#sResetMaster');
    assert((await value('#sMaster')).startsWith('You are an expert prompt engineer'), 'master prompt reset');
    await shot('10-settings', { full: true });
  });

  // ---------------- ComfyUI renders ----------------

  await test('converter: saved workflow → API format', async () => {
    const api = convertUiWorkflow(SAVED_WORKFLOW, OBJECT_INFO);
    eq(Object.keys(api).sort().join(','), '3,4,5,6,7,8,9', 'runnable nodes (note dropped)');
    eq(JSON.stringify(api['3'].inputs), JSON.stringify({ seed: 42, steps: 20, cfg: 7, sampler_name: 'euler', scheduler: 'normal', denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] }), 'KSampler inputs (control value skipped)');
    eq(api['6']._meta.title, 'Positive Prompt', 'titles kept');
    // A node whose input list names only its linked widget (as in ComfyUI's newer templates): the values follow
    // the node's definition, including a dynamic combo's sub-widgets and a "FLOAT,INT" widget.
    const info = {
      Loader: { input: { required: { clip_name: [['a.safetensors', 'b.safetensors']], type: [['stable_diffusion', 'wan']] }, optional: { device: [['default', 'cpu']] } }, input_order: { required: ['clip_name', 'type'], optional: ['device'] }, output: ['CLIP'] },
      Resize: { input: { required: { input: ['IMAGE'], resize_type: ['COMFY_DYNAMICCOMBO_V3', { options: [{ key: 'scale dimensions', inputs: { required: { width: ['INT', { default: 512 }], height: ['INT', { default: 512 }] } } }, { key: 'scale by multiplier', inputs: { required: { multiplier: ['FLOAT', { default: 1 }] } } }] }], scale_method: [['area', 'bilinear']], rate: ['FLOAT,INT', { widgetType: 'FLOAT', default: 25 }], batch: ['INT', { default: 1 }] } }, input_order: { required: ['input', 'resize_type', 'scale_method', 'rate', 'batch'] }, output: ['IMAGE'], output_node: true },
      Src: { input: { required: {} }, output: ['STRING', 'IMAGE'] },
    };
    const partial = convertUiWorkflow({
      nodes: [
        { id: 1, type: 'Src', mode: 0, inputs: [], outputs: [{ name: 'STRING', type: 'STRING', links: [1] }, { name: 'IMAGE', type: 'IMAGE', links: [2] }] },
        { id: 2, type: 'Loader', mode: 0, inputs: [{ name: 'clip_name', type: 'COMBO', widget: { name: 'clip_name' }, link: 1 }], outputs: [], widgets_values: ['b.safetensors', 'wan', 'cpu'] },
        { id: 3, type: 'Resize', mode: 0, inputs: [{ name: 'input', type: 'IMAGE', link: 2 }, { name: 'resize_type.width', type: 'INT', widget: { name: 'resize_type.width' }, link: null }], outputs: [], widgets_values: ['scale dimensions', 482, 854, 'bilinear', 30, 2] },
      ],
      links: [[1, 1, 0, 2, 0, 'STRING'], [2, 1, 1, 3, 0, 'IMAGE']],
    }, info);
    eq(JSON.stringify(partial['2'].inputs), JSON.stringify({ type: 'wan', device: 'cpu', clip_name: ['1', 0] }), 'the unlisted widgets keep their saved values');
    eq(JSON.stringify(partial['3'].inputs), JSON.stringify({ resize_type: 'scale dimensions', 'resize_type.width': 482, 'resize_type.height': 854, scale_method: 'bilinear', rate: 30, batch: 2, input: ['1', 1] }), 'dynamic sub-widgets and FLOAT,INT widgets in order');
  });

  await test('settings: ComfyUI connection', async () => {
    await click('.tabs button[data-view="settings"]');
    await click('#sComfyTest');
    await waitFor('document.querySelector("#sComfyResult").textContent.includes("Connected to ComfyUI 0.38.0-mock")', 'ComfyUI connected');
    assert((await text('#sComfyResult')).includes('Mock GPU (8 GB)'), 'GPU shown');
  });

  await test('workflows: add from the ComfyUI library (auto setup)', async () => {
    await click('.tabs button[data-view="models"]');
    await click('#modelList button[data-id="krea2-raw"]');
    assert((await text('#wfList')).includes('No workflows yet'), 'empty state');
    await click('#addWorkflowBtn');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    await waitFor('!!document.querySelector(\'#wfSaved button[data-path="Mock T2I.json"]\')', 'saved workflows listed');
    eq(await count('#wfSaved button'), 1, 'hidden files skipped');
    await shot('20-wf-pick');
    await click('#wfSaved button[data-path="Mock T2I.json"]');
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    eq(await value('#mapPrompt select'), '6|text', 'prompt → positive encoder, not the negative');
    eq(await value('#mapWidth'), '5|width', 'width');
    eq(await value('#mapHeight'), '5|height', 'height');
    assert((await text('#optSeedLabel')).includes('1 seed input'), 'seed found');
    await shot('21-wf-setup');
    await click('#wfSave');
    await toastText('is ready');
    assert(!(await js('document.querySelector("#wfDialog").open')), 'dialog closed');
    eq(await count('#wfList .wf-row'), 1, 'listed');
    eq(await js('[...document.querySelectorAll("#wfList .wf-maps span.on")].map(s => s.textContent.trim()).join(",")'), '✍️ Prompt,📐 Size,🎲 Seed', 'mapping chips');
    assert((await text('#modelList button[data-id="krea2-raw"]')).includes('🎨 1'), 'count in model list');
  });

  let renderedText = '';
  await test('render: a take becomes an image, live', async () => {
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'a lighthouse at dusk');
    await click('#generateBtn');
    await genDone();
    await waitFor('!!document.querySelector(".take .render-bar .rb-go")', 'render bar');
    renderedText = await value('.take .prompt-text');
    const before = comfy.prompts.length;
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile.running")', 'running tile');
    await waitFor('/\\d+%/.test(document.querySelector(".take .rtile.running .rt-pct")?.textContent || "")', 'live progress %');
    await shot('22-rendering');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'finished image', 10000);
    await toastText('render ready');
    eq(comfy.prompts.length, before + 1, 'one prompt queued');
    const sent = comfy.prompts.at(-1).prompt;
    eq(sent['6'].inputs.text, renderedText, 'take text injected');
    eq(sent['7'].inputs.text, 'blurry, low quality, watermark', 'negative untouched');
    assert(sent['5'].inputs.width % 16 === 0 && sent['5'].inputs.height % 16 === 0 && sent['5'].inputs.width >= 512, 'size set from the take');
    assert(Number.isInteger(sent['3'].inputs.seed) && sent['3'].inputs.seed !== 42, 'fresh seed');
    await shot('23-rendered', { full: true });
  });

  await test('render: ⚙ on a take sets its own size, seed, steps and LoRA strengths, for its renders only', async () => {
    // A size typed in step ④ (then step ④ put back as it was).
    const [aspect0, res0] = [await value('#aspect'), await value('#resolution')];
    await choose('#resolution', '__custom');
    await type('#resW', '1000'); await type('#resH', '700');
    await click('#resUse');
    await waitFor('document.querySelector("#resolution").value === "1000×700"', 'your size picked');
    await choose('#aspect', aspect0); await choose('#resolution', res0);
    await click('.take .rb-tune');
    await waitFor('!!document.querySelector(".take .rb-panel .rb-params")', 'the take\'s settings open');
    assert((await text('.take .rb-panel')).includes('same as your Create settings'), 'nothing of its own yet');
    eq(await js('[...document.querySelectorAll(".take .rb-panel .rb-size option")].find(o => o.value === "1000×700")?.textContent'), 'Your size: 1000×700', 'your sizes are offered for a take too');
    await choose('.take .rb-panel .rb-size', '1000×700');
    await waitFor('document.querySelector(".take .rb-panel .rb-aspect")?.value === "10:7" && document.querySelector(".take .rb-panel .rb-size").value === "1000×700"', 'with their shape');
    await choose('#resolution', '1000×700');
    await click('#resForget');
    await choose('#aspect', aspect0); await choose('#resolution', res0);
    await js('document.querySelector(".take .rb-panel .rb-size").selectedIndex = 0; document.querySelector(".take .rb-panel .rb-size").dispatchEvent(new Event("change", { bubbles: true }))');
    const picked = await value('.take .rb-panel .rb-size');
    await click('.take .rb-panel .rb-seedmode button[data-value="fixed"]');
    await type('.take .rb-panel .rb-seedval', '4242');
    await js('document.querySelector(".take .rb-panel .rb-seedval").dispatchEvent(new Event("change", { bubbles: true }))');
    const steps = '.take .rb-panel .rb-params [data-kind="steps"] input';
    await type(steps, '7');
    await js(`document.querySelector(${JSON.stringify(steps)}).dispatchEvent(new Event("change", { bubbles: true }))`);
    assert((await text('.take .rb-settings')).includes('own sampler settings') && (await text('.take .rb-settings')).includes(picked), 'the line under the bar says so');
    assert((await text('.take .rb-seed')).includes('4242'), 'the seed chip shows the take\'s seed');
    const before = comfy.prompts.length;
    await click('.take .rb-go');
    await waitFor('!document.querySelector(".take .rtile.running") && !!document.querySelector(".take .rtile img")', 'rendered', 15000);
    for (const t = Date.now(); comfy.prompts.length <= before && Date.now() - t < 5000;) await sleep(50);
    const sent = comfy.prompts.at(-1).prompt;
    eq(sent['3'].inputs.steps, 7, 'the take\'s steps');
    eq(sent['3'].inputs.seed, 4242, 'the take\'s seed');
    const [w, h] = picked.split('×').map(Number);
    assert(Math.abs(sent['5'].inputs.width - w) <= 16 && Math.abs(sent['5'].inputs.height - h) <= 16, `the take's size (${sent['5'].inputs.width}×${sent['5'].inputs.height} for ${picked})`);
    eq((await fetch(`${APP}/api/workflows`).then(r => r.json())).find(f => f.name === 'Mock T2I')?.settings.steps, 20, 'step ⑤\'s workflow keeps its own steps');
    await click('.take .rb-panel .rb-same');
    await toastText('Create size and render settings');
    assert(!(await text('.take .rb-settings')).includes('own sampler'), 'back to step ⑤\'s');
    // Step ④'s size, changed after the prompt was written, is what the take renders at (its ⚙ shows it).
    const stepWas = await value('#resolution');
    const other = await js('[...document.querySelectorAll("#resolution option")].map(o => o.value).find(v => v !== document.querySelector("#resolution").value && v !== "__custom")');
    await choose('#resolution', other);
    await waitFor(`document.querySelector(".take .rb-panel .rb-size")?.value === ${JSON.stringify(other)}`, 'the take follows step ④\'s size');
    await choose('#resolution', stepWas);
    await click('.take .rb-tune');
    await waitFor('document.querySelector(".take .rb-panel").hidden', 'folded away');
    // The render this made goes (newest first: the first tile), so the tests after count what they counted before.
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden && document.querySelector("#lbInfo").textContent.includes("4242")', 'the lightbox shows it');
    await click('[data-lb="delete"]');
    await click('[data-lb="delete"]');
    // Waiting to be deleted: greyed out, the seconds left and ↶ Undo on it, in the viewer and on the take.
    await waitFor('document.querySelector("#lbStage").classList.contains("going") && /Deleting in \\d+ s/.test(document.querySelector("#lbStage .going-left")?.textContent || "")', 'the viewer greys it and counts down');
    assert(await visible('#lbStage .going-over [data-undo]'), 'with ↶ Undo on it');
    assert(await js('!!document.querySelector(".take .rcell.going .going-over [data-undo]")'), 'the take\'s tile too');
    await click('#lbStage .going-over [data-undo]');
    await toastText('Kept');
    await waitFor('!document.querySelector("#lbStage").classList.contains("going") && !document.querySelector(".take .rcell.going")', 'Undo keeps it');
    await click('[data-lb="delete"]');
    await click('[data-lb="delete"]');
    await toastText('Render deleted', UNDO_WAIT);
    await press('Escape');
    await waitFor('document.querySelectorAll(".take .rtile img").length === 1', 'its render gone from the take');
  });

  await test('render: lightbox', async () => {
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox open');
    assert((await text('#lbInfo')).includes('Mock T2I'), 'workflow shown');
    assert(await js('document.querySelector("#lbInfo .lb-idea-text").getBoundingClientRect().height < 3 * parseFloat(getComputedStyle(document.querySelector("#lbInfo .lb-idea-text")).lineHeight)'), 'the idea starts folded to two lines');
    eq(await js('getComputedStyle(document.querySelector("#lbInfo .lb-idea-text")).fontWeight'), '400', 'not bold');
    await click('#lbInfo .lb-idea-btn');
    assert(await js('document.querySelector("#lbInfo .lb-idea").classList.contains("open")'), '▸ opens it');
    await click('#lbInfo .lb-idea-btn');
    assert((await text('#lbInfo .lb-prompt')) === renderedText, 'prompt shown');
    assert(await visible('#lbStage img'), 'image shown');
    await shot('24-lightbox');
    await press('Escape');
    assert(await js('document.querySelector("#lightbox").hidden'), 'Esc closes');
    // The picture is fitted inside a stage-wide element: a click on it stays, one on the dark beside it closes.
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden && document.querySelector("#lbStage img")?.naturalWidth', 'lightbox open again');
    const pic = await js(`(() => { const el = document.querySelector('#lbStage img'), r = el.getBoundingClientRect();
      const k = Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight), w = el.naturalWidth * k;
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, side: r.left + (r.width - w) / 2 - 12 }; })()`);
    const clickAt = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
    await clickAt(pic.cx, pic.cy);
    assert(!(await js('document.querySelector("#lightbox").hidden')), 'a click on the picture keeps it open');
    assert(pic.side > 80, 'there is a dark band beside the picture');
    await clickAt(pic.side, pic.cy);
    await waitFor('document.querySelector("#lightbox").hidden', 'a click beside the picture closes it');
  });

  await test('seed: random, keep it, fixed, ×2, +1, −1, the setup and the lightbox agree', async () => {
    await openPanel('create-render-adv');
    const seedOf = (k = -1) => comfy.prompts.at(k).prompt['3'].inputs.seed;
    const renderOnce = async n => {
      const before = await count('.take .rtile img');
      await click('.take .rb-go');
      await waitFor(`document.querySelectorAll(".take .rtile img").length === ${before + n} && !document.querySelector(".take .rtile.running")`, 'rendered', 12000);
    };
    await waitFor('!document.querySelector("#wfpSeed").hidden', 'a seed row in step 5');
    assert(await js('document.querySelector(\'#wfpSeed [data-value="random"]\').classList.contains("active")'), 'random by default');
    const last = seedOf();
    await waitFor(`document.querySelector("#wfpSeed .seed-last")?.textContent.includes("${last}")`, 'it shows the last seed');
    eq(await text('.take .rb-seed'), '🎲 Random seed', 'and the take says random');
    await shot('27-seed-random');
    await click('#wfpSeed [data-act="keep"]');
    await waitFor(`document.querySelector("#wfpSeed .seed-val")?.value === "${last}"`, 'kept: fixed at the last seed');
    eq(await text('.take .rb-seed'), `🔒 Seed ${last}`, 'the take shows it');
    await click('.take .rb-count button[data-value="2"]');
    eq(await text('.take .rb-seed'), `🔒 Seeds ${last}–${last + 1}`, 'with ×2 the take says which seeds');
    await renderOnce(2);
    eq(seedOf(-2), last, 'first render uses the fixed seed');
    eq(seedOf(-1), last + 1, '×2 in one go: the second steps by one');
    await click('.take .rb-count button[data-value="1"]');
    await renderOnce(1);
    eq(seedOf(), last, 'fixed stays fixed');

    await click('#wfpSeed [data-value="increment"]');
    await type('#wfpSeed .seed-val', '1000');
    await press('Enter');
    await waitFor('document.querySelector("#wfpSeed .dn-hint").textContent.includes("Next render: 1000, then 1001")', 'it says what comes next');
    await shot('28-seed-increment');
    await renderOnce(1);
    eq(seedOf(), 1000, 'increment starts at the seed');
    await waitFor('document.querySelector("#wfpSeed .seed-val").value === "1001"', 'then moves up by one');
    await renderOnce(1);
    eq(seedOf(), 1001, 'the next render uses the next seed');
    await click('#wfpSeed [data-value="decrement"]');
    await renderOnce(1);
    eq(seedOf(), 1002, 'decrement starts where increment left off');
    await waitFor('document.querySelector("#wfpSeed .seed-val").value === "1001"', 'then moves down by one');

    await openPanel('create-render');
    await click('#wfpSettings');
    await waitFor('document.querySelector("#wfDialog").open && !document.querySelector("#wfSetup").hidden', 'setup open');
    eq(await value('#optSeedMode'), 'decrement', 'the setup shows the same mode');
    eq(await value('#samplerCtl .sp-field[data-key="3|seed"] input'), '1001', 'and the same next seed');
    await click('#wfClose');

    await click('#wfpSeed [data-value="random"]');
    await renderOnce(1);
    const fresh = seedOf();
    assert(fresh < 1000 || fresh > 1002, 'random again');
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    await click('[data-lb="seed"]');
    await toastText('now renders with seed');
    await press('Escape');
    await waitFor(`document.querySelector("#wfpSeed .seed-val")?.value === "${fresh}"`, 'the render\'s seed is now fixed');
    await click('#wfpSeed [data-value="random"]');
  });

  await test('workflow sampler settings: see them, change them, lock CFG 1', async () => {
    assert((await text('.take .rb-settings')).includes('euler · normal'), 'render bar shows the sampler');
    assert((await text('.take .rb-settings')).includes('20 steps') && (await text('.take .rb-settings')).includes('CFG 7'), 'steps and CFG shown');
    await openPanel('create-render');
    await click('#wfpSettings');
    await waitFor('document.querySelector("#wfDialog").open && !document.querySelector("#wfSetup").hidden', 'settings open from Create');
    const field = k => `#samplerCtl .sp-field[data-key="3|${k}"]`;
    eq(await value(`${field('steps')} input`), '20', 'steps shown');
    eq(await value(`${field('cfg')} input`), '7', 'cfg shown');
    eq(await value(`${field('sampler_name')} select`), 'euler', 'sampler shown');
    eq(await value(`${field('scheduler')} select`), 'normal', 'scheduler shown');
    assert(await js(`document.querySelector('${field('seed')} input').disabled`), 'seed field idle while randomized');
    await type(`${field('cfg')} input`, '5');
    await type(`${field('steps')} input`, '12');
    await choose(`${field('sampler_name')} select`, 'dpmpp_2m');
    assert(await js(`document.querySelector('${field('cfg')}').classList.contains('edited')`), 'edited fields are marked');
    await shot('26-sampler-settings');
    await click('#wfSave');
    await toastText('Workflow updated');
    await waitFor('document.querySelector(".take .rb-settings").textContent.includes("dpmpp_2m")', 'summary updated');
    assert((await text('.take .rb-settings')).includes('12 steps') && (await text('.take .rb-settings')).includes('CFG 5'), 'new values in summary');
    await click('.take .rb-count button[data-value="1"]');
    await click('.take .rb-go');
    await waitFor('!document.querySelector(".take .rtile.running")', 'rendered', 10000);
    const ks = comfy.prompts.at(-1).prompt['3'].inputs;
    eq(`${ks.cfg}/${ks.steps}/${ks.sampler_name}/${ks.scheduler}`, '5/12/dpmpp_2m/normal', 'ComfyUI got the new settings');
  });

  await test('render: cancel mid-render', async () => {
    await type('#theme', 'SLOWRENDER harbor at night');
    await click('#generateBtn');
    await genDone();
    await waitFor('!!document.querySelector(".take .rb-go")', 'render bar');
    await click('.take .rb-count button[data-value="1"]');
    await click('.take .rb-go');
    await waitFor('/[1-9]\\d*%/.test(document.querySelector(".take .rtile.running .rt-pct")?.textContent || "")', 'running');
    await click('.take .rtile.running .rt-cancel');
    await waitFor('!document.querySelector(".take .rtile.running")', 'tile gone', 8000);
    await toastText('Render stopped');
  });

  await test('render: ComfyUI crashing mid-render ends it instead of leaving it stuck', async () => {
    await type('#theme', 'COMFYCRASH rooftop');
    await click('#generateBtn');
    await genDone();
    await waitFor('!!document.querySelector(".take .rb-go")', 'render bar');
    await click('.take .rb-go');
    await waitFor('document.querySelector("#stageError") && !document.querySelector("#stageError").hidden', 'error card', 15000);
    assert((await text('#stageError')).includes('ComfyUI stopped'), 'crash explained');
    eq((await (await fetch(`${APP}/api/renders`)).json()).length, 0, 'nothing left rendering');
  });

  await test('render: ComfyUI error is explained', async () => {
    await type('#theme', 'COMFYFAIL scene');
    await click('#generateBtn');
    await genDone();
    await waitFor('!!document.querySelector(".take .rb-go")', 'render bar');
    await click('.take .rb-go');
    await waitFor('document.querySelector("#stageError") && !document.querySelector("#stageError").hidden', 'error card', 8000);
    assert((await text('#stageError')).includes('Mock sampler exploded'), 'ComfyUI error surfaced');
    assert(await visible('.take .rtile.failed'), 'failed tile');
  });

  await test('render: ComfyUI offline → clear message, reconnects', async () => {
    await comfy.stop();
    await click('.take .rb-go');
    await waitFor('document.querySelector("#stageError") && document.querySelector("#stageError").textContent.includes("reach ComfyUI")', 'offline error', 8000);
    await waitFor('document.querySelector(".take .rb-status")?.textContent.includes("offline")', 'offline badge');
    assert(await visible('#stageError .e-comfy'), 'the message has ▶ Start ComfyUI');
    await comfy.start();
    await waitFor('!document.querySelector(".take .rb-status")?.textContent.includes("offline")', 'reconnected on its own', 9000);
    await toastText('ComfyUI is connected');
    await waitFor('document.querySelector("#stageError").hidden', 'the message goes once ComfyUI answers');
  });

  await test('viewer: Open original prompt opens just that take, its render ringed; Open all takes opens every take; Use its Brain brings back the Brain that wrote it, or not', async () => {
    // A prompt with two takes, one render each, from before this session.
    const file = path.join(dataDir, 'history.json');
    const all = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '[]')); // (run alone, there is no work yet)
    await fs.mkdir(path.join(dataDir, 'renders'), { recursive: true });
    const when = '2026-01-03T10:00:00.000Z';
    const take = n => ({ versions: [{ text: `two takes, take ${n}`, createdAt: when }], renders: [{ id: `two-takes-r${n}`, versionIndex: 0, text: `two takes, take ${n}`, workflowName: 'Mock', files: [{ file: `two-takes_${n}.png`, kind: 'image', name: `take${n}.png` }], createdAt: when }] });
    await fs.writeFile(path.join(dataDir, 'renders', 'two-takes_1.png'), makePng(48, 48));
    await fs.writeFile(path.join(dataDir, 'renders', 'two-takes_2.png'), makePng(48, 48));
    // Written by another Brain than the one in use now.
    const brainNow = (await (await fetch(`${APP}/api/settings`)).json()).llmModel;
    const wrote = brainNow === 'mock/small-room' ? 'mock/tiny-room' : 'mock/small-room';
    const brainIs = id => waitFor(`fetch('/api/settings').then(r => r.json()).then(s => s.llmModel === ${q(id)})`, `the Brain is ${id}`);
    all.push({ id: 'two-takes', createdAt: when, favorite: false, modelId: 'krea2-raw', modelName: 'Krea 2 RAW', modelKind: 'image', llmModel: wrote, theme: 'a kite over the dunes', aspectRatio: '1:1', variations: [take(1), take(2)] });
    await fs.writeFile(file, JSON.stringify(all));
    const second = '#reelGrid .reel-cell[data-file="two-takes_2.png"] .rtile';
    await click('.tabs button[data-view="gallery"]'); // (the page fetches History again when the Library opens)
    await waitFor(`!!document.querySelector('${second}')`, 'the second take\'s render is in the Library');
    await click(second);
    await waitFor('!document.querySelector("#lightbox").hidden', 'viewer');
    eq(await js('document.querySelector(\'[data-lb="openall"]\').checked'), false, 'Open all takes starts unticked');
    eq(await js('document.querySelector(\'[data-lb="openbrain"]\').checked'), true, 'Use its Brain starts ticked');
    assert(await visible('[data-lb="openbrain"]'), 'and is in sight under the button');
    await click('[data-lb="open"]');
    await waitFor('document.querySelector("#view-create").classList.contains("active") && document.querySelectorAll(".take").length === 2', 'back on Create with the prompt');
    await brainIs(wrote); // the Brain that wrote it is the Brain again
    await toastText('Brain:');
    assert((await text('#llmPick')).includes(wrote === 'mock/small-room' ? 'Mock Small Room' : 'Mock Tiny Room'), `the Brain menu says so: ${await text('#llmPick')}`);
    // Back on the Brain from before: unticked, the next Open original prompt leaves it alone.
    await js(`(() => { const s = document.querySelector('#llmSelect'); s.value = ${q(brainNow)}; s.dispatchEvent(new Event('change')); })()`);
    await brainIs(brainNow);
    eq(await count('.take:not([hidden])'), 1, 'just the take it came from');
    assert(await visible('.take[aria-label="Take 2"] .rtile.seen'), 'that render is ringed on its take');
    eq(await text('.take-only span'), 'Showing take 2 of 2', 'says which take');
    await click('.take-only button');
    await waitFor('document.querySelectorAll(".take:not([hidden])").length === 2 && !document.querySelector(".take-only")', 'Show all takes brings the other back');
    // Ticked, it opens every take, with that one ringed.
    await click('.tabs button[data-view="gallery"]');
    await click(second);
    await waitFor('!document.querySelector("#lightbox").hidden', 'viewer again');
    await click('[data-lb="openall"]');
    await click('[data-lb="openbrain"]');
    await click('[data-lb="open"]');
    await waitFor('document.querySelector("#view-create").classList.contains("active") && document.querySelectorAll(".take:not([hidden])").length === 2', 'every take on the stage');
    assert(!(await visible('.take-only')) && await visible('.take[aria-label="Take 2"] .rtile.seen'), 'no "showing take" line; the render still ringed');
    await sleep(400);
    eq((await (await fetch(`${APP}/api/settings`)).json()).llmModel, brainNow, 'Use its Brain unticked: the Brain you have stays');
    // (Unticked again, so the next tests find it as shipped.)
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'viewer from the stage');
    eq(await js('document.querySelector(\'[data-lb="openall"]\').checked'), true, 'the tick is remembered');
    eq(await js('document.querySelector(\'[data-lb="openbrain"]\').checked'), false, 'and so is Use its Brain, unticked');
    await click('[data-lb="openall"]');
    await click('[data-lb="openbrain"]');
    await press('Escape');
    // As it was: the two-take prompt gone again (off the stage first: the grid shows the stage's entry too).
    await click('#newBtn');
    await waitFor('!document.querySelector(".take")', 'the stage is clear');
    await fs.writeFile(file, JSON.stringify(all.filter(e => e.id !== 'two-takes')));
    await fs.rm(path.join(dataDir, 'renders', 'two-takes_1.png'));
    await fs.rm(path.join(dataDir, 'renders', 'two-takes_2.png'));
    await click('.tabs button[data-view="gallery"]');
    await waitFor(`!document.querySelector('${second}')`, 'its renders leave the Library with it');
    await click('.tabs button[data-view="create"]');
  });

  await test('gallery: every render, in Your renders\' grid, opens back into Create', async () => {
    await click('.tabs button[data-view="gallery"]');
    await waitFor('document.querySelector("#galleryHome #reel") && document.querySelectorAll("#reelGrid .reel-cell").length >= 3', 'Your renders moved into the Library');
    eq(await text('#galleryCount'), String(await count('#reelGrid .reel-cell')), 'count');
    assert(!(await visible('#reelToggle')) && !(await visible('#reelGrip')), 'always open, as tall as the window');
    await shot('25-gallery', { full: true });
    await click('#reelKinds [data-kind=""]');
    await click('#reelGrid .reel-cell .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    await click('[data-lb="open"]');
    await waitFor('document.querySelector("#view-create").classList.contains("active")', 'back on Create');
    eq(await value('#theme'), 'a lighthouse at dusk', 'entry restored');
    await waitFor('document.querySelectorAll(".take .rtile img").length >= 3', 'renders restored with the take');
  });

  await test('render: rate from the lightbox and Your renders, find it in the Library', async () => {
    const rated = async () => (await (await fetch(`${APP}/api/history`)).json()).flatMap(e => e.variations.flatMap(v => v.renders || [])).filter(r => r.rating != null);
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    await click('[data-lb-rate="2"]');
    await shot('24a-lightbox-rating');
    await waitFor('document.querySelector(\'[data-lb-rate="2"]\').getAttribute("aria-pressed") === "true"', 'rated very good');
    eq((await rated()).map(r => r.rating).join(), '2', 'saved on the render');
    await press('0');
    await waitFor(`document.querySelector('[data-lb-rate="0"][aria-pressed=true]')`, 'key 0: skull');
    eq((await rated())[0].rating, 0, 'zero is stored as a number');
    eq(await text('[data-lb-rate="0"]'), '💀 Total shit', 'zero has a skull');
    await press('4');
    await waitFor(`document.querySelector('[data-lb-rate="4"][aria-pressed=true]')`, 'key 4: diamond');
    eq((await rated())[0].rating, 4, 'four is stored as a number');
    eq(await text('[data-lb-rate="4"]'), '💎 REALLY Excellent', 'no fourth star');
    await press('4');
    await waitFor(`!document.querySelector('[data-lb-rate][aria-pressed=true]')`, 'same key clears it');
    eq((await rated()).length, 0, 'clearing removes the rating field');
    await press('3');
    await waitFor('document.querySelector(\'[data-lb-rate="3"]\').getAttribute("aria-pressed") === "true"', 'key 3: excellent');
    await press('Escape');
    // Your renders shows every render, with its rating; its stars rate in place.
    await waitFor('document.querySelectorAll("#reel .reel-cell").length >= 3 && !!document.querySelector(\'#reel .reel-cell[data-rating="3"]\')', 'the box shows the renders, rated');
    eq(await count('#reel .reel-cell[data-rating="3"] .rate-bar button.on'), 3, 'three lit stars');
    await js('document.querySelector(\'#reel .reel-cell[data-rating="unrated"]\').classList.add("rate-me")');
    await click('#reel .reel-cell.rate-me [data-rate="1"]');
    await waitFor('document.querySelectorAll(\'#reel .reel-cell[data-rating="1"]\').length === 1', 'rated pretty good from the box');
    eq((await rated()).map(r => r.rating).sort().join(), '1,3', 'both saved');
    await click('#reel .reel-cell[data-rating="1"] [data-rate="1"]');
    await waitFor('!document.querySelector(\'#reel .reel-cell[data-rating="1"]\')', 'clicking the lit star takes it off');
    await js('document.querySelector("#reel").scrollIntoView()');
    await js('document.querySelector(\'#reel .reel-cell[data-rating="unrated"]\').dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))');
    await shot('24b-your-renders');
    await click('#reel .reel-cell[data-rating="unrated"] [data-rate="0"]');
    await click('#reel .reel-cell[data-rating="unrated"] [data-rate="4"]');
    await waitFor(`document.querySelector('#reel [data-rating="4"] .symbol.on')`, 'diamond on the grid');
    eq(await count('#reel [data-rating="4"] .star.on'), 0, 'a diamond lights no stars');
    await click('#reelRated [data-stars="0"]');
    eq(await count('#reel .reel-cell'), 1, 'skull excludes unrated renders');
    await click('#reelRated [data-stars="4"]');
    eq(await count('#reel .reel-cell'), 2, 'skulls and diamonds together');
    await click('#reel .reel-cell[data-rating="0"] [data-rate="0"]');
    await click('#reel .reel-cell[data-rating="4"] [data-rate="4"]');
    await waitFor('!document.querySelector("#reel .reel-cell")', 'clearing each icon removes it from these filters');
    await click('#reelRated [data-stars="0"]');
    await click('#reelRated [data-stars="4"]');
    // Its filters: only the excellent one, then all again.
    await click('#reelRated button[data-stars="3"]');
    await waitFor('document.querySelectorAll("#reel .reel-cell").length === 1 && !!document.querySelector(\'#reel .reel-cell[data-rating="3"]\')', '★★★ only');
    assert((await text('#reelCount')).startsWith('1 of '), `the count says so: ${await text('#reelCount')}`);
    await click('#reelRated button[data-stars="3"]');
    await waitFor('document.querySelectorAll("#reel .reel-cell").length >= 3', 'all again');
    await click('#reel .reel-cell .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'a render opens in the lightbox');
    await press('Escape');
    await click('.tabs button[data-view="gallery"]');
    // Each star chip is its own switch: ★★ alone shows none here, ★★ with ★★★ the excellent one.
    await click('#reelRated button[data-stars="2"]');
    await waitFor('document.querySelectorAll("#galleryHome .reel-cell").length === 0', '★★ only: none is rated very good');
    await click('#reelRated button[data-stars="3"]');
    eq(await js('[...document.querySelectorAll("#reelRated button[aria-pressed=\'true\']")].map(b => b.dataset.stars).join("")'), '23', 'both chips are on');
    await waitFor('document.querySelectorAll("#galleryHome .reel-cell").length === 1 && !!document.querySelector(\'#galleryHome .reel-cell[data-rating="3"]\')', '★★ and ★★★: only the excellent one');
    await click('#galleryHome .reel-cell .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    await click('[data-lb-rate="3"]');
    // Rated out of ★★ and ★★★, the only one shown leaves what's browsed, so the viewer closes.
    await waitFor('document.querySelector("#lightbox").hidden', 'rating taken off: it left, and the viewer closed');
    await toastText('it no longer fits your filters');
    eq((await rated()).length, 0, 'no rating left');
    await click('#reelRated button[data-stars="2"]');
    await click('#reelRated button[data-stars="3"]');
    await click('#reelKinds button[data-kind=""]');
    await click('#reelGrid .reel-cell:nth-of-type(2) .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    await press('ArrowRight');
    await press('Escape');
    eq(await count('#reelGrid .reel-cell.seen'), 1, 'the Library marks the render you looked at last');
    assert(await js('document.querySelector("#reelGrid .reel-cell:nth-of-type(3)").classList.contains("seen")'), 'the one you browsed to, not the one you opened');
    assert(await js('document.activeElement === document.querySelector("#reelGrid .reel-cell.seen .rtile")'), 'and focus is back on it');
    await click('.tabs button[data-view="create"]');
    await waitFor('document.querySelector("#view-create #reel") && document.querySelector("#reelGrid .reel-cell:nth-of-type(3)").classList.contains("seen")', 'back on Create, the same box, still marked');
    // Your renders on Create rings what you looked at last too.
    if (await js('!!document.querySelector("#tabRenders") && document.querySelector("#tabRenders").getAttribute("aria-selected") !== "true"')) await click('#tabRenders');
    await click('#reelGrid .reel-cell:nth-of-type(1) .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox, from Create');
    await press('Escape');
    eq(await count('#reelGrid .reel-cell.seen'), 1, 'one render ringed on Create');
    assert(await js('document.querySelector("#reelGrid .reel-cell:nth-of-type(1)").classList.contains("seen")'), 'the one you looked at, on Create');
  });

  await test('your renders: every render, from before start-up too, in one grid; filters, drag to arrange, height, picture size, full screen', async () => {
    // (The page fetches History again when the Library opens; a filter click redraws the box right away.)
    const refetch = async () => {
      await click('.tabs button[data-view="gallery"]');
      await click('.tabs button[data-view="create"]');
      await click('#reelKinds button[data-kind=""]');
    };
    // A render made before Prompt Maker last started shows too (only 🕘 This session leaves it out).
    await fs.writeFile(path.join(dataDir, 'renders', 'earlier-run_0.png'), makePng(48, 64));
    const file = path.join(dataDir, 'history.json');
    const all = JSON.parse(await fs.readFile(file, 'utf8'));
    const old = '2026-01-02T10:00:00.000Z';
    all.push({ id: 'earlier-run', createdAt: old, favorite: false, modelId: 'krea2-raw', modelName: 'Krea 2 RAW', modelKind: 'image', theme: 'a paper boat on a puddle', aspectRatio: '3:4', variations: [{ versions: [{ text: 'a paper boat on a puddle', createdAt: old }], renders: [{ id: 'earlier-r', versionIndex: 0, text: 'a paper boat on a puddle', workflowName: 'Mock', files: [{ file: 'earlier-run_0.png', kind: 'image', name: 'boat.png' }], createdAt: old }] }] });
    await fs.writeFile(file, JSON.stringify(all));
    await refetch();
    const boat = 'document.querySelector(\'#reel .reel-cell[data-file="earlier-run_0.png"]\')';
    await waitFor(`!!${boat}`, 'a render from before start-up is in Your renders');
    assert(await js('document.querySelectorAll("#reel .reel-cell").length === document.querySelectorAll("#reelGrid > .reel-cell").length'), 'one grid, not a row per run');
    await waitFor(`Math.abs(${boat}.querySelector('.rtile').getBoundingClientRect().width / ${boat}.querySelector('.rtile').getBoundingClientRect().height - 0.75) < 0.02`, 'its card has the picture\'s shape');
    assert(/paper boat/.test(await text('#reel .reel-cell[data-file="earlier-run_0.png"] .rt-under b')) && /Krea 2 RAW/.test(await text('#reel .reel-cell[data-file="earlier-run_0.png"] .rt-under span')), 'a caption under it: the idea\'s first words and the model');
    await click('#reelSession');
    await waitFor(`!${boat} && document.querySelectorAll("#reel .reel-cell").length > 0`, '🕘 This session leaves it out');
    await click('#reelSession');
    await type('#reelFind', 'paper boat');
    await waitFor(`!!${boat} && document.querySelectorAll("#reel .reel-cell").length === 1`, 'find it by the words of its prompt');
    await type('#reelFind', 'no such words anywhere');
    await waitFor('!document.querySelector("#reelEmpty").hidden && !document.querySelector("#reel .reel-cell")', 'nothing matches: it says so');
    await click('#reelEmpty [data-reel="all"]');
    await waitFor(`!!${boat} && document.querySelector("#reelFind").value === ""`, 'Show everything clears the filters');

    // Drag a card past two others: it lands there, opens nothing, and the order is saved. Shift+← moves it back one.
    // Use small thumbnails so all three drag targets are visible together in the narrower studio stage.
    await js('(() => { const s = document.querySelector("#reelSize"); s.value = 160; s.dispatchEvent(new Event("input")); })()');
    const keys = () => js('[...document.querySelectorAll("#reelGrid > .reel-cell")].map(c => c.dataset.key)');
    const [k0, k1, k2] = await keys();
    await js('document.querySelector("#reelBody").scrollTop = 0; document.querySelector("#reel").scrollIntoView({ block: "start" })');
    const at = n => js(`(() => { const r = document.querySelectorAll("#reelGrid > .reel-cell")[${n}].getBoundingClientRect(); return { x: r.left + r.width * 0.7, y: r.top + r.height / 2 }; })()`); // (right half: it goes after)
    const from = await at(0);
    const to = await at(2);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
    for (let k = 1; k <= 12; k++) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + ((to.x - from.x) * k) / 12, y: from.y + ((to.y - from.y) * k) / 12, button: 'left', buttons: 1 });
    assert(await js('!!document.querySelector(".reel-ghost") && document.querySelector("#reel").classList.contains("sorting")'), 'the card is carried while dragging');
    await shot('24c-your-renders-dragging');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1 });
    // (Headless Chrome now and then drops the release right after a screenshot: a mouse move with no button down, as a hand would make, ends the drag too.)
    if (!(await waitFor('!document.querySelector(".reel-ghost")', 'the card is let go', 1500).catch(() => false))) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x + 1, y: to.y, button: 'none', buttons: 0 });
    await waitFor('!document.querySelector(".reel-ghost")', 'the card is let go');
    await sleep(100);
    eq((await keys()).slice(0, 3).join(), [k1, k2, k0].join(), 'over a card\'s right half, it lands after it');
    const after = await js('JSON.stringify({ viewerOpen: !document.querySelector("#lightbox").hidden, stillCarried: !!document.querySelector(".reel-ghost"), sorting: document.querySelector("#reel").classList.contains("sorting") })');
    eq(after, '{"viewerOpen":false,"stillCarried":false,"sorting":false}', 'dropping it opens nothing, and the card is let go');
    await waitFor(`(async () => { const o = (await (await fetch('/api/render-order')).json()).order; return o.indexOf(${q(k0)}) > o.indexOf(${q(k2)}) && o.indexOf(${q(k2)}) >= 0; })()`, 'the order is saved');
    await js(`document.querySelector('#reelGrid > .reel-cell[data-key="${k0}"] .rtile').focus()`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, modifiers: 8 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, modifiers: 8 });
    eq((await keys()).slice(0, 3).join(), [k1, k0, k2].join(), 'Shift+← moves it back one place');
    assert(await js(`document.activeElement === document.querySelector('#reelGrid > .reel-cell[data-key="${k0}"] .rtile')`), 'and it keeps the focus');
    assert(await visible('#reelNewest'), '↺ Newest first shows once you have your own order');
    await click('#reelNewest');
    await click('#reelNewest');
    eq((await keys()).slice(0, 3).join(), [k0, k1, k2].join(), '↺ Newest first puts them back');
    await waitFor('(async () => (await (await fetch("/api/render-order")).json()).order.length === 0)()', 'and forgets your order');
    assert(!(await visible('#reelNewest')), 'and the button goes');

    // Pick several: Ctrl-click, then a box dragged with Ctrl from a card; the bar deletes them, with ↶ Undo.
    const cell = n => `#reelGrid > .reel-cell:nth-child(${n + 1})`;
    const ctrlClick = async n => {
      // Undo can restore the grid at a different scroll position. Bring the first
      // cards back into view and keep the click clear of their rating controls.
      const p = await js(`(() => {
        document.querySelector('#reelBody').scrollTop = 0;
        const tile = document.querySelectorAll('#reelGrid > .reel-cell .rtile')[${n}];
        const r = tile.getBoundingClientRect();
        const x = r.left + r.width * .15, y = r.top + r.height * .2;
        return { x, y, hit: tile.contains(document.elementFromPoint(x, y)) };
      })()`);
      assert(p.hit, 'the card is visible and clear of its rating controls');
      for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, modifiers: 2 });
      await sleep(60);
    };
    await ctrlClick(0);
    await ctrlClick(1);
    eq(await count('#reelGrid > .reel-cell.picked'), 2, 'Ctrl-click picks cards');
    assert(!(await js('!document.querySelector("#lightbox").hidden')), 'and opens nothing');
    assert((await visible('#reelSel')) && (await text('#reelSelCount')) === '2 selected', 'the bar says how many');
    await ctrlClick(1);
    eq(await count('#reelGrid > .reel-cell.picked'), 1, 'Ctrl-click again lets one go');
    await press('Escape');
    eq(await count('#reelGrid > .reel-cell.picked'), 0, 'Esc lets go of them all');
    assert(!(await visible('#reelSel')), 'and the bar goes');
    // With Select on, a plain drag from a card draws the box too: no empty spot needed in a full grid.
    await click('#reelSelect');
    {
      const s0 = await at(0), s2 = await at(2);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: s0.x, y: s0.y, button: 'left', buttons: 1, clickCount: 1 });
      for (let k = 1; k <= 10; k++) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: s0.x + ((s2.x - s0.x) * k) / 10, y: s0.y + ((s2.y - s0.y) * k) / 10 + 2, button: 'left', buttons: 1 });
      assert(await js('!!document.querySelector(".pick-band") && !document.querySelector(".reel-ghost")'), 'with Select on, a drag from a card draws a box, it doesn\'t move the card');
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: s2.x, y: s2.y + 2, button: 'left', buttons: 0, clickCount: 1 });
      await waitFor('!document.querySelector(".pick-band")', 'the box goes when you let go', 3000);
      assert(await count('#reelGrid > .reel-cell.picked') >= 3, 'it picks every card it touched');
      assert(!(await js('!document.querySelector("#lightbox").hidden')), 'and opens nothing');
    }
    await click('#reelSelect');
    eq(await count('#reelGrid > .reel-cell.picked'), 0, 'Done selecting lets go of them');
    // Select all picks every card shown; so does Ctrl+A, without first clicking into the grid.
    assert(await visible('#reelSelectAll'), 'Select all shows over a grid of renders');
    await click('#reelSelectAll');
    eq(await count('#reelGrid > .reel-cell.picked'), await count('#reelGrid > .reel-cell'), 'Select all picks every card shown');
    await press('Escape');
    await js('document.activeElement?.blur(); document.body.focus()');
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
    eq(await count('#reelGrid > .reel-cell.picked'), await count('#reelGrid > .reel-cell'), 'Ctrl+A picks them all with the focus outside the grid');
    await press('Escape');
    // Once a card is picked, a plain drag from another card adds to the pick, it doesn't carry the card.
    await ctrlClick(0);
    {
      const s1 = await at(1), s2 = await at(2);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: s1.x, y: s1.y, button: 'left', buttons: 1, clickCount: 1 });
      for (let k = 1; k <= 10; k++) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: s1.x + ((s2.x - s1.x) * k) / 10, y: s1.y + ((s2.y - s1.y) * k) / 10 + 2, button: 'left', buttons: 1 });
      assert(await js('!!document.querySelector(".pick-band") && !document.querySelector(".reel-ghost")'), 'with a card picked, a drag from a card draws a box');
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: s2.x, y: s2.y + 2, button: 'left', buttons: 0, clickCount: 1 });
      await waitFor('!document.querySelector(".pick-band")', 'the box goes when you let go', 3000);
      assert(await count('#reelGrid > .reel-cell.picked') >= 3, 'and adds what it touched to the pick');
      assert(!(await js('!document.querySelector("#lightbox").hidden')), 'and opens nothing');
    }
    await press('Escape');
    const b0 = await at(0), b2 = await at(2);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b0.x, y: b0.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 2 });
    for (let k = 1; k <= 10; k++) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b0.x + ((b2.x - b0.x) * k) / 10, y: b0.y + ((b2.y - b0.y) * k) / 10 + 2, button: 'left', buttons: 1, modifiers: 2 });
    assert(await js('!!document.querySelector(".pick-band") && !document.querySelector(".reel-ghost")'), 'Ctrl-drag draws a box, it doesn\'t carry the card');
    // Capture after release: headless Chrome can lose pointer-up immediately after a screenshot.
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b2.x, y: b2.y + 2, button: 'left', buttons: 0, clickCount: 1, modifiers: 2 });
    await waitFor('!document.querySelector(".pick-band")', 'the box goes when you let go', 3000);
    assert(await count('#reelGrid > .reel-cell.picked') >= 3, 'it picks every card it touched');
    assert(!(await js('!document.querySelector("#lightbox").hidden')), 'and opens nothing');
    const picked = await count('#reelGrid > .reel-cell.picked');
    await shot('24e-your-renders-picked');
    await click('#reelSelDelete');
    await click('#reelSelDelete');
    await toastText('Deleting');
    eq(await count('#reelGrid > .reel-cell.going'), picked, 'they dim while they wait');
    await click('#toast .toast-act');
    await toastText('Kept');
    eq(await count('#reelGrid > .reel-cell.going'), 0, '↶ Undo keeps them all');
    const total = await count('#reelGrid > .reel-cell');
    await ctrlClick(0);
    await ctrlClick(1);
    // Delete on another tab is that tab's: it does not reach the renders picked here.
    const here = await js('location.hash');
    await click('.tabs [data-view="sketch"]');
    await waitFor('document.querySelector("#view-sketch.active #skCanvas")?.offsetWidth > 0', 'Sketch is open');
    await js('document.querySelector("#skCanvas").focus(); 1');
    await press('Delete');
    await press('Delete');
    await sleep(300);
    await js(`location.hash = ${q(here)}; 1`);
    await waitFor('document.querySelector("#reelGrid")?.checkVisibility()', 'back at the renders');
    eq(await count('#reelGrid > .reel-cell.going'), 0, 'Delete in Sketch did not delete the picked renders');
    assert(!(await js('document.querySelector("#reelSelDelete").disabled')), 'and they are still picked');
    await press('Delete');
    await press('Delete');
    await toastText('Deleting 2 renders');
    await toastText('2 renders deleted', UNDO_WAIT);
    await waitFor(`document.querySelectorAll("#reelGrid > .reel-cell").length === ${total - 2}`, 'two fewer, after the 8 s');

    // On a wide window the grid fills the stage beside the steps (renders scroll inside it): no bottom edge to drag.
    assert(!(await visible('#reelGrip')), 'no grip on a wide window: the box fills the stage');
    assert(await js('(() => { const b = document.querySelector("#reelBody").getBoundingClientRect(); const s = document.querySelector("#stage").getBoundingClientRect(); return Math.abs(b.bottom - s.bottom) < 24 && b.height > 200; })()'), 'the grid reaches the bottom of the stage');
    assert(!(await visible('#reelTitle')) && (await text('#tabRenders')).includes('Your renders'), 'the tab is its title');

    // ⛶ Full screen fills the window; 🔍 makes pictures as big as the box. The lightbox opens over it; Esc goes back.
    await click('#reelFull');
    assert(await js('(() => { const r = document.querySelector("#reel").getBoundingClientRect(); return r.top === 0 && r.left === 0 && r.bottom === innerHeight; })()'), 'full screen fills the window');
    assert(await js('document.querySelector("#reel").contains(document.elementFromPoint(100, 100))'), 'full screen artwork covers the studio sidebar');
    await js('(() => { const s = document.querySelector("#reelSize"); s.value = s.max; s.dispatchEvent(new Event("input")); })()');
    const tall = await js('document.querySelector("#reel .reel-cell").getBoundingClientRect().height');
    assert(tall > 600, `at its biggest, a picture fills the height: ${tall}px`);
    await shot('24d-your-renders-full-screen');
    await click('#reel .reel-cell .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'the lightbox opens over it');
    await press('Escape');
    assert(await js('document.querySelector("#lightbox").hidden && document.querySelector("#reel").classList.contains("full")'), 'Esc closes the lightbox first');
    await press('Escape');
    assert(!(await js('document.querySelector("#reel").classList.contains("full")')), 'then leaves full screen');
    assert(await js('document.querySelector("#reel .reel-cell").getBoundingClientRect().height <= document.querySelector("#reelBody").offsetHeight'), 'back in the box, pictures fit its height');

    // As it was: the usual sizes, and the earlier render gone again.
    await js('localStorage.removeItem("pm.reelSize"); localStorage.removeItem("pm.reelHeight"); dispatchEvent(new Event("resize"))');
    await fs.writeFile(file, JSON.stringify(JSON.parse(await fs.readFile(file, 'utf8')).filter(e => e.id !== 'earlier-run'))); // (as it is now: two renders were deleted)
    await fs.rm(path.join(dataDir, 'renders', 'earlier-run_0.png'));
    await refetch();
    await waitFor(`!${boat}`, 'the earlier render leaves with its entry');
  });

  await test('gallery: video tiles show a still of their first frame, and play on hover; the lightbox keeps your sound', async () => {
    const mp4 = path.join(dataDir, 'renders', 'poster-test_0.mp4');
    const made = await new Promise(resolve => {
      const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=12', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '1', '-pix_fmt', 'yuv420p', '-shortest', mp4], { stdio: 'ignore' });
      p.on('error', () => resolve(false));
      p.on('exit', code => resolve(code === 0));
    });
    if (!made) return console.log('      (skipped: ffmpeg not installed)');
    const file = path.join(dataDir, 'history.json');
    const all = JSON.parse(await fs.readFile(file, 'utf8'));
    all.unshift({ id: 'poster-test', createdAt: new Date().toISOString(), favorite: false, modelId: 'ltx-2-3', modelName: 'LTX 2.3', modelKind: 'video', theme: 'a test pattern', variations: [{ versions: [{ text: 'a test pattern', createdAt: new Date().toISOString() }], renders: [{ id: 'poster-r', versionIndex: 0, text: 'a test pattern', workflowName: 'Mock', files: [{ file: 'poster-test_0.mp4', kind: 'video', name: 'test.mp4' }], createdAt: new Date().toISOString() }] }] });
    await fs.writeFile(file, JSON.stringify(all));
    await click('.tabs button[data-view="gallery"]');
    await waitFor('/^data:image\\/jpeg/.test(document.querySelector(\'#reelGrid video[src*="poster-test_0.mp4"]\')?.getAttribute("poster") || "")', 'the video tile got its still', 15000);
    eq(await js('document.querySelector(\'#reelGrid video[src*="poster-test_0.mp4"]\').preload'), 'none', 'the video itself loads only when played');
    // The lightbox plays it with sound, and the next one with the sound you left this one at.
    await js('localStorage.removeItem("pm.lbSound")');
    const lbVid = '#lbStage video[src*="poster-test_0.mp4"]';
    const openLb = async () => {
      await click('#reelGrid .reel-cell:has(video[src*="poster-test_0.mp4"]) .rtile');
      await waitFor(`document.querySelector('${lbVid}')?.paused === false`, 'the lightbox plays the video', 10000);
    };
    await openLb();
    eq(await js(`document.querySelector('${lbVid}').muted`), false, 'with sound the first time');
    await js(`(v => { v.volume = 0.4; v.muted = true; })(document.querySelector('${lbVid}'))`);
    await waitFor('JSON.parse(localStorage.getItem("pm.lbSound") || "{}").muted === true', 'muting is remembered');
    await press('Escape');
    await openLb();
    eq(await js(`(v => v.muted + ' ' + v.volume)(document.querySelector('${lbVid}'))`), 'true 0.4', 'opens muted, at the volume you left');
    await js(`document.querySelector('${lbVid}').muted = false`);
    await press('Escape');
    await openLb();
    eq(await js(`document.querySelector('${lbVid}').muted`), false, 'sound back on, and it stays on');
    await press('Escape');
    await fs.writeFile(file, JSON.stringify(all.slice(1)));
    await fs.rm(mp4);
    await click('.tabs button[data-view="create"]');
  });

  await test('viewer: a closed video stops; the tile it was opened from keeps its still until you move to another', async () => {
    const mp4 = path.join(dataDir, 'renders', 'still-test_0.mp4');
    const made = await new Promise(resolve => {
      const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=12', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '3', '-pix_fmt', 'yuv420p', '-shortest', mp4], { stdio: 'ignore' });
      p.on('error', () => resolve(false));
      p.on('exit', code => resolve(code === 0));
    });
    if (!made) return console.log('      (skipped: ffmpeg not installed)');
    const file = path.join(dataDir, 'history.json');
    const all = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '[]'));
    const stamp = new Date().toISOString();
    all.unshift({ id: 'still-test', createdAt: stamp, favorite: false, modelId: 'ltx-2-3', modelName: 'LTX 2.3', modelKind: 'video', theme: 'a still pattern', variations: [{ versions: [{ text: 'a still pattern', createdAt: stamp }], renders: [{ id: 'still-r', versionIndex: 0, text: 'a still pattern', workflowName: 'Mock', files: [{ file: 'still-test_0.mp4', kind: 'video', name: 'still.mp4' }], createdAt: stamp }] }] });
    await fs.writeFile(file, JSON.stringify(all));
    await click('.tabs button[data-view="gallery"]');
    const tile = '#reelGrid video[src*="still-test_0.mp4"]';
    await waitFor(`!!document.querySelector('${tile}')`, 'the tile', 15000);
    const lbVid = '#lbStage video[src*="still-test_0.mp4"]';
    await click(`#reelGrid .reel-cell:has(video[src*="still-test_0.mp4"]) .rtile`); // (the pointer stays on the tile)
    await waitFor(`document.querySelector('${lbVid}')?.paused === false`, 'the viewer plays it', 10000);
    await js(`window.__closed = document.querySelector('${lbVid}')`);
    await press('Escape');
    await sleep(500);
    eq(await js('window.__closed.paused && !window.__closed.isConnected && !window.__closed.getAttribute("src")'), true, 'the closed video is stopped and let go');
    eq(await js(`document.querySelector('${tile}').paused`), true, 'the tile under the pointer stays still');
    const r = await js(`(r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2, out: r.bottom + 40 }))(document.querySelector('${tile}').getBoundingClientRect())`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x + 3, y: r.y + 3 }); // a nudge on the same tile
    await sleep(300);
    eq(await js(`document.querySelector('${tile}').paused`), true, 'and still after a nudge');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.out });
    await sleep(100);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    await waitFor(`document.querySelector('${tile}').paused === false`, 'back on the tile, it plays as hovering does', 3000);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.out });
    await js('delete window.__closed');
    await fs.writeFile(file, JSON.stringify(all.slice(1)));
    await fs.rm(mp4);
    await click('.tabs button[data-view="create"]');
  });

  // 1.84.1 and before: a prompt edited (or tweaked, or a take added) around a render put a new copy of the set on
  // the page, and the run kept adding its renders to the old one: nothing showed until every render was done.
  await test('render: each render shows the moment it lands, also when the prompt was edited just before or tweaked meanwhile', async () => {
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await type('#theme', 'SLOWRENDER a kite over a dune');
    await click('#generateBtn');
    await genDone();
    const landed = n => `(() => { const box = document.querySelector(".take .renders"); return !!box && box.querySelectorAll(".rtile.running").length === ${3 - n} && box.querySelectorAll(".rtile:not(.running) img").length === ${n}; })()`;
    const inReel = n => `document.querySelectorAll("#reelGrid .reel-cell:not(.reel-job)").length === ${n}`;
    const reelBefore = await count('#reelGrid .reel-cell:not(.reel-job)');
    await type('.take .prompt-text', ' SLOWRENDER, at dusk.', { clear: false }); // saved as a new version by Render
    await click('.take .rb-count button[data-value="3"]');
    await click('.take .rb-go');
    await waitFor('document.querySelectorAll(".take .rtile.running").length === 3', 'three running tiles');
    await waitFor(landed(1), 'the first render is on its take while two still run', 15000);
    await waitFor(inReel(reelBefore + 1), 'and in Your renders');
    // A tweak while the rest renders puts a fresh copy of the set on the page: the run still fills it.
    await type(".take .refine input", "warmer light");
    await press('Enter');
    await waitFor('document.querySelector(".take .vlabel")?.textContent === "v3/3"', 'tweaked meanwhile', 15000);
    await waitFor(`${landed(2)} || ${landed(3)}`, 'the next render shows as it lands, after the tweak', 20000);
    await click('.tabs button[data-view="gallery"]');
    await waitFor('document.querySelectorAll("#galleryHome .reel-cell:not(.reel-job)").length >= 2', 'the Library has them while the last one renders');
    await click('.tabs button[data-view="create"]');
    await waitFor('!document.querySelector(".take .rtile.running")', 'all done', 30000);
    eq(await count('.take .rtile img'), 3, 'three renders on the take');
    await click('.take .rb-count button[data-value="1"]');
  });

  // 1.84.1 and before: the tile took the shape the prompt was written for, also when the render used another size.
  await test('render: the tile with the percentage has the shape of the size being rendered, on the take and in Your renders', async () => {
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    const [aspect0, res0] = [await value('#aspect'), await value('#resolution')];
    await choose('#aspect', '16:9');
    await type('#theme', 'SLOWRENDER a tall lighthouse');
    await click('#generateBtn');
    await genDone();
    const ratio = sel => js(`(r => r.width / r.height)(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`);
    const near = (a, b) => Math.abs(a / b - 1) < 0.03;
    // The take gets a size of its own: upright, though the set was written for a wide picture.
    await click('.take .rb-tune');
    await waitFor('!!document.querySelector(".take .rb-panel .rb-aspect")', 'the take\'s settings open');
    await choose('.take .rb-panel .rb-aspect', '9:16');
    const [w, h] = (await value('.take .rb-panel .rb-size')).split('×').map(Number);
    assert(w > 0 && h > w, `the take renders upright: ${w}×${h}`);
    await click('.take .rb-go');
    await waitFor('/\\d+%/.test(document.querySelector(".take .rtile.running .rt-pct")?.textContent || "")', 'rendering, with its percentage');
    const live = await ratio('.take .rtile.running');
    assert(near(live, w / h), `the take's tile is ${w}×${h}'s shape (${(w / h).toFixed(3)}): ${live.toFixed(3)}`);
    await click('#tabRenders');
    await waitFor('!!document.querySelector("#reelGrid .reel-job")', 'its live card in Your renders');
    const card = await ratio('#reelGrid .reel-job');
    assert(near(card, w / h), `and so is its card in Your renders: ${card.toFixed(3)}`);
    await click('#tabTakes');
    await waitFor('!document.querySelector(".take .rtile.running") && !!document.querySelector(".take .rtile img")', 'rendered', 20000);
    // Done, the tile is the picture's own shape (the mock's picture is square whatever was asked): nothing cropped.
    if (await videotools.hasFfmpeg()) {
      await waitFor('document.querySelector(".take .rtile img").naturalWidth > 0', 'picture loaded');
      const own = await js('(i => i.naturalWidth / i.naturalHeight)(document.querySelector(".take .rtile img"))');
      const done = await ratio('.take .rtile');
      assert(near(done, own), `the finished tile has its picture's shape (${own.toFixed(3)}): ${done.toFixed(3)}`);
    }
    await choose('#aspect', aspect0); await choose('#resolution', res0);
  });

  await test('render: a render that lands takes its own tile\'s place (take and Your renders) and never switches the tab', async () => {
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await type('#theme', 'SLOWRENDER two lanterns on a jetty');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-count button[data-value="2"]');
    await click('.take .rb-go');
    await waitFor('document.querySelectorAll(".take .rtile.running").length === 2', 'two running tiles, in order');
    const order = () => js('(() => { const r = document.querySelector(".take .rtile.running"); const box = r?.parentElement; return box ? [...box.children].map(c => c.classList.contains("running") ? "run" : "done").join(",") : "none"; })()');
    await waitFor('(() => { const r = document.querySelector(".take .rtile.running"); const box = r?.parentElement; return box && box.children.length === 2 && !box.children[0].classList.contains("running") && box.children[1].classList.contains("running"); })()', 'the first render landed in the first tile, the second still runs in the second', 15000).catch(async e => { throw new Error(`${e.message} (tiles: ${await order()})`); });
    assert(await js('document.querySelector("#rendersPane").hidden'), 'the takes stay on screen: no switch to Your renders');
    assert(await js('document.querySelector("#tabRenders").classList.contains("fresh")'), 'the Your renders tab gets a dot instead');
    const grid = await js('[...document.querySelector("#reelGrid").children].slice(0, 3).map(c => c.classList.contains("reel-job") ? (c.classList.contains("waiting") ? "wait" : "live") : "card").join(",")');
    assert(/^live,card/.test(grid), `Your renders: the run keeps its first tile, the landed render fills the second: ${grid}`);
    await waitFor('!document.querySelector(".take .rtile.running")', 'both done', 20000);
    eq(await order(), 'none', '(no running tiles left)');
    eq(await count('.take .rtile'), 2, 'two renders on the take');
  });

  await test('render: delete from the lightbox', async () => {
    const before = await count('.take .rtile img');
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    await click('[data-lb="delete"]');
    await click('[data-lb="delete"]');
    await toastText('Render deleted', UNDO_WAIT);
    await press('Escape');
    eq(await count('.take .rtile img'), before - 1, 'one fewer');
  });

  await test('lightbox: use a render as the next input image', async () => {
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    await click('[data-lb="use"]');
    await waitFor('!document.querySelector(".dz-preview").hidden', 'render became the input image');
    await toastText('Render set as your image');
    assert(await visible('#roleBlock'), 'image modes offered');
    await click('#imageClear');
  });

  await test('render: a page reload doesn\'t stop it; the page picks it up, and ✕ Cancel still works', async () => {
    const reload = async () => {
      await reloadPage();
    };
    await type('#theme', 'SLOWRENDER lanterns on a river');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-count button[data-value="1"]');
    const before = comfy.prompts.length;
    await click('.take .rb-go');
    await waitFor('/[1-9]\\d*%/.test(document.querySelector(".take .rtile.running .rt-pct")?.textContent || "")', 'running');
    await reload();
    await waitFor('!!document.querySelector(".take .rtile.running")', 'the running render is back on the stage');
    await toastText('still going');
    eq(await value('#theme'), 'SLOWRENDER lanterns on a river', 'with its take');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'and it finishes', 15000);
    eq(comfy.prompts.length, before + 1, 'one job, not restarted');
    eq(await count('.take .rtile img'), 1, 'one render, shown once');

    await click('.take .rb-go');
    await waitFor('/[1-9]\\d*%/.test(document.querySelector(".take .rtile.running .rt-pct")?.textContent || "")', 'running again');
    await reload();
    await waitFor('!!document.querySelector(".take .rtile.running .rt-cancel")', 'back, with Cancel');
    await click('.take .rtile.running .rt-cancel');
    await waitFor('!document.querySelector(".take .rtile.running")', 'cancelled', 8000);
    await toastText('Render stopped');
    eq((await (await fetch(`${APP}/api/renders`)).json()).length, 0, 'nothing left running');
    eq(await count('.take .rtile img'), 1, 'no render from the cancelled job');
  });

  await test('render: a restart of Prompt Maker mid-render doesn\'t lose it; it lands on its take', async () => {
    await type('#theme', 'VERYSLOWRENDER a kite over the harbor');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-count button[data-value="1"]');
    const before = comfy.prompts.length;
    await click('.take .rb-go');
    await waitFor('/[1-9]\\d*%/.test(document.querySelector(".take .rtile.running .rt-pct")?.textContent || "")', 'running');
    const entryId = (await (await fetch(`${APP}/api/history`)).json()).find(e => e.theme === 'VERYSLOWRENDER a kite over the harbor').id;
    eq(Object.keys(await fs.readFile(path.join(dataDir, 'rendering.json'), 'utf8').then(JSON.parse)).length, 1, 'the render is noted while ComfyUI has it');
    assert(!(await fs.readFile(path.join(dataDir, 'rendering.json'), 'utf8')).includes('kite'), 'by its ids, without the prompt\'s words');
    await restartApp();
    await waitFor(`fetch('/api/renders').then(r => r.json()).then(l => l.length === 1)`, 'picked up again after the restart', 10000);
    await reloadPage();
    await waitFor('document.documentElement.dataset.ready === "1"', 'page back');
    await waitFor(`fetch('/api/history/${entryId}').then(r => r.json()).then(e => (e.variations[0].renders || []).length === 1)`, 'it lands on its take', 20000);
    eq(comfy.prompts.length, before + 1, 'one job in ComfyUI, not sent again');
    eq(JSON.stringify(JSON.parse(await fs.readFile(path.join(dataDir, 'rendering.json'), 'utf8'))), '{}', 'and its note goes');
    await waitFor('document.querySelector("#rendersBtn").hidden', 'nothing left rendering');
  });

  await test('rendering now: the top bar shows every render still going; open one, cancel one', async () => {
    assert(!(await visible('#rendersBtn')), 'no pill while nothing renders');
    await type('#theme', 'SLOWRENDER paper cranes in the wind');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-count button[data-value="2"]');
    await click('.take .rb-go');
    await waitFor('/[1-9]\\d*%/.test(document.querySelector(".take .rtile.running .rt-pct")?.textContent || "")', 'running');
    await waitFor('!document.querySelector("#rendersBtn").hidden', 'the pill shows');
    eq(await text('#rendersCount'), '2', 'it counts the renders left');
    await click('#newBtn'); // the take (and its live tiles) leave the stage
    await waitFor('!document.querySelector(".take")', 'stage cleared');
    await click('#rendersBtn');
    await waitFor('document.querySelectorAll("#rendersList .rp-row").length === 1', 'the panel lists it');
    assert((await text('#rendersList .rp-row')).includes('paper cranes'), 'by its theme');
    await waitFor('/Render [12] of 2/.test(document.querySelector("#rendersList .rp-stage").textContent)', 'with its progress');
    await shot('40-rendering-now');
    await click('#rendersList [data-rp="open"]');
    await waitFor('!!document.querySelector(".take .rtile.running")', 'Open brings the take back, rendering live');
    eq(await value('#theme'), 'SLOWRENDER paper cranes in the wind', 'its take');
    await click('#rendersBtn');
    await click('#rendersList [data-rp="cancel"]');
    await waitFor('document.querySelector("#rendersBtn").hidden', 'cancelled: the pill goes', 10000);
    await waitFor('!document.querySelector(".take .rtile.running")', 'and the live tiles stop');
    eq((await (await fetch(`${APP}/api/renders`)).json()).length, 0, 'nothing left running');
  });

  await test('assistant: closed by default, sees the renders and says which it likes; ratings; asks before deleting', async () => {
    const bot = () => js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""');
    const idle = () => waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    // With no choice saved, Ask leaves room for the work.
    // (ready is cleared first, so the wait below can't be met by the page that's going away)
    await js('localStorage.removeItem("pm.assistantOpen")');
    await reloadPage();
    assert(!(await visible('#assistant')), 'the assistant starts closed');
    await click('#askBtn');
    try {
    await click('.model-card[data-id="krea2-raw"]');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'a red balloon over the rooftops');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-count button[data-value="1"]');
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'a render to look at', 10000);

    await type('#asInput', 'Which of these renders do you like best?');
    await press('Enter');
    await idle();
    assert((await bot()).includes('take 1, render 1'), `it gives an opinion: ${await bot()}`);
    assert(await count('#asLog .as-seen img') >= 1, 'the chat shows what it looked at');
    const sent = JSON.stringify(lastCall().messages);
    assert(/data:image\/jpeg;base64,/.test(sent), 'the Brain got the pictures');

    // Renders you made, found by what they show (not just the newest ones).
    await type('#asInput', 'show me my renders of the red balloon over rooftops');
    await press('Enter');
    await idle();
    assert((await bot()).includes('Found them') && (await bot()).includes('red balloon'), `it finds renders by the words of their prompt: ${await bot()}`);
    await type('#asInput', 'show me my renders of a purple elephant skating');
    await press('Enter');
    await idle();
    assert((await bot()).includes('None of your renders'), `and says so when none match: ${await bot()}`);

    await type('#asInput', 'rate the first one excellent');
    await press('Enter');
    await idle();
    assert((await js('[...document.querySelectorAll("#asLog .as-act")].map(a => a.textContent).join("|")')).includes('Rated excellent'), 'rated');
    const fav = (await (await fetch(`${APP}/api/history`)).json()).flatMap(e => e.variations.flatMap(v => v.renders || [])).filter(r => r.rating === 3);
    assert(fav.length >= 1, 'saved as excellent');

    await type('#asInput', 'pick the best one for a poster');
    await press('Enter');
    await idle();
    const picked = await js('[...document.querySelectorAll("#asLog .as-act")].map(a => a.textContent).join("|")');
    assert(picked.includes('Picked') && picked.includes('the light is softer'), `it looks, picks one and says why: ${picked}`);
    assert(await js('!document.querySelector("#dropzone .dz-preview").hidden && !!document.querySelector("#roleBlock .role.active[data-value=reference]")'), 'and puts it in step 3 as the reference');
    await js('document.querySelector("#imageClear").click()');
    assert(/reads better\. Rated ★★(★)?\. Step 3/.test(picked), `and rates it (never lower than it was): ${picked}`);

    // Judging: every unrated render gets a rating for the purpose; a clear failure is hidden, with the reason.
    await click('.take .rb-count button[data-value="2"]');
    await click('.take .rb-go');
    await waitFor('document.querySelectorAll(".take .rtile img").length >= 3 && !document.querySelector(".take .rtile.running")', 'two more renders', 15000);
    await type('#asInput', 'judge the renders for a poster');
    await press('Enter');
    await idle();
    assert((await bot()).includes('Rated 1 of 2 (1 ★★★)') && (await bot()).includes('hid 1 that failed') && (await bot()).includes('warped hands'), `rates them, hides the failure and says why: ${await bot()}`);
    const judged = (await (await fetch(`${APP}/api/history`)).json()).flatMap(e => e.variations.flatMap(v => (v.renders || []).map(r => ({ ...r, entry: e.id }))));
    const gone = judged.filter(r => r.hidden);
    eq(gone.length, 1, 'one hidden, none deleted');
    eq(judged.filter(r => r.rating === 3).length, 2, 'the one rated before kept its rating, the good one got ★★★');
    await fetch(`${APP}/api/history/${gone[0].entry}/renders/${gone[0].id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hidden: false }) });

    const before = (await (await fetch(`${APP}/api/history`)).json()).length;
    await type('#asInput', 'delete this prompt');
    await press('Enter');
    await waitFor('!!document.querySelector("#asLog .as-confirm")', 'it asks on screen first');
    await click('#asLog [data-confirm="no"]');
    await idle();
    assert((await bot()).includes('kept it'), 'and keeps it when you say no');
    eq((await (await fetch(`${APP}/api/history`)).json()).length, before, 'nothing deleted');
    await waitFor('!!document.querySelector("#asLog .as-msg.bot")', 'saved');
    await sleep(300);
    assert(!(await fs.readFile(path.join(dataDir, 'assistant.json'), 'utf8')).includes('data:image'), 'pictures it saw aren\'t saved to disk');
    } finally {
      if (await visible('#assistant')) {
        await click('#asClear'); // a fresh conversation for the tests after this
        await click('#asClear');
        await click('#asClose');
      }
    }
  });

  await test('history: opening a card puts back everything it was made with, render setup too', async () => {
    const flows = async () => (await fetch(`${APP}/api/workflows`)).json();
    const picked = await js('document.querySelector(".take .rb-wf")?.selectedOptions[0]?.textContent || ""');
    const flow = (await flows()).find(f => f.modelId === 'krea2-raw' && f.name === picked);
    await fetch(`${APP}/api/workflows/${flow.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seedPatch: { mode: 'fixed', value: 4242 } }) });
    await reloadPage();
    await click('.model-card[data-id="krea2-raw"]');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'a glass of lemonade on a porch');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-count button[data-value="2"]');
    await click('.take .rb-go');
    await waitFor('document.querySelectorAll(".take .rtile img").length === 2 && !document.querySelector(".take .rtile.running")', 'rendered ×2', 10000);
    // Change the setup: random seed, ×1, another prompt.
    await fetch(`${APP}/api/workflows/${flow.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seedPatch: { mode: 'random' } }) });
    await reloadPage();
    await type('#theme', 'something else entirely');
    await click('.tabs button[data-view="history"]');
    await waitFor(`[...document.querySelectorAll(".hcard")].some(c => c.textContent.includes("a glass of lemonade"))`, 'the card');
    const n = await js(`[...document.querySelectorAll(".hcard")].findIndex(c => c.textContent.includes("a glass of lemonade")) + 1`);
    await click(`.hcard:nth-of-type(${n}) [data-act="open"]`);
    await waitFor('document.querySelector("#theme").value === "a glass of lemonade on a porch"', 'the theme is back');
    await waitFor('document.querySelector(".take .rb-count .active")?.dataset.value === "2"', 'renders per take back to ×2');
    const seed = (await flows()).find(f => f.id === flow.id).seed;
    eq(seed.mode, 'fixed', 'the seed mode is back');
    eq(seed.value, 4242, 'and the seed');
    await fetch(`${APP}/api/workflows/${flow.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seedPatch: { mode: 'random' } }) });
  });

  await test('render all takes at once', async () => {
    await click('#varSeg button[data-value="2"]');
    await type('#theme', 'twin lighthouses');
    await click('#generateBtn');
    await genDone();
    await waitFor('!!document.querySelector("#renderAllBtn")', 'render-all button');
    const before = comfy.prompts.length;
    await click('#renderAllBtn');
    await waitFor(`document.querySelectorAll(".take .rtile img").length === 2 && !document.querySelector(".take .rtile.running")`, 'both takes rendered', 12000);
    eq(comfy.prompts.length, before + 2, 'one render per take');
    await click('#varSeg button[data-value="1"]');
  });

  await test('shared render panel: selected takes, differing settings, reset and empty selection', async () => {
    assert(await js('document.querySelector(".shared-render-body").hidden'), 'collapsed by default');
    await click('.shared-toggle');
    await waitFor('!!document.querySelector("#sharedRender .rb-params")', 'shared editor');
    await click('.shared-take[data-index="1"]');
    await waitFor('!!document.querySelector("#sharedRender .rb-params")', 'selected editor');
    const steps = '#sharedRender [data-kind="steps"] input';
    await type(steps, '7');
    await js(`document.querySelector(${JSON.stringify(steps)}).dispatchEvent(new Event('change', { bubbles: true }))`);
    await click('.shared-take[data-index="1"]');
    await waitFor('!!document.querySelector("#sharedRender .rb-params")', 'both selected');
    // Re-enter the displayed value: it must reach the second take even if the first already has it.
    await js(`document.querySelector(${JSON.stringify(steps)}).dispatchEvent(new Event('change', { bubbles: true }))`);
    const before = comfy.prompts.length;
    await click('#sharedRender .rb-go');
    await waitFor(`document.querySelectorAll(".take .rtile img").length === 4 && !document.querySelector(".take .rtile.running")`, 'selected renders', 15000);
    eq(comfy.prompts.length, before + 2, 'both selected takes rendered');
    assert(comfy.prompts.slice(-2).every(p => p.prompt['3'].inputs.steps === 7), 'same edit reaches differing takes');
    await click('.shared-take[data-index="1"]');
    await waitFor('!!document.querySelector("#sharedRender .rb-same")', 'reset available');
    await click('#sharedRender .rb-same');
    assert(!(await text('.take:nth-child(1) .rb-settings')).includes('own sampler'), 'selected take reset');
    assert((await text('.take:nth-child(2) .rb-settings')).includes('own sampler'), 'unselected take unchanged');
    await click('.shared-take[data-index="0"]');
    assert((await text('#sharedRender')).includes('Select a take above'), 'empty selection explained');
    await click('.shared-take[data-index="0"]');
    await click('.shared-take[data-index="1"]');
    await waitFor('!!document.querySelector("#sharedRender .rb-same")', 'both available');
    await click('#sharedRender .rb-same');
    // Documentation uses only the isolated test data; remove every prompt and seed from view.
    await js(`document.querySelectorAll('.prompt-text, #theme').forEach(e => e.value = ''); document.querySelectorAll('.rb-seedval').forEach(e => e.value = '0'); document.querySelectorAll('.renders').forEach(e => e.hidden = true);`);
    await js(`document.querySelector('#theme').placeholder = 'Describe your idea…'; document.querySelectorAll('.toast').forEach(e => e.remove());`);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1760, height: 1100, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    await shot('shared-render');
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...vp, deviceScaleFactor: 1 });
    await click('.shared-toggle');
  });

  await test('render again: several picked in the Library, the same controls as on Create; each as it was made, with a new seed', async () => {
    // (After the two tests above: two takes, each rendered once with the workflow's steps and once with 7.)
    await click('.tabs [data-view="gallery"]');
    if (await visible('#reelFilterClear')) await click('#reelFilterClear');
    const made = await js(`(async () => (await (await fetch('/api/history')).json()).flatMap(e => e.variations.flatMap(v => (v.renders || []).map(r => ({ id: r.id, eid: e.id, vi: e.variations.indexOf(v), seed: r.seed, steps: r.steps, flow: r.workflowId, file: r.files[0].file, at: r.createdAt })))).sort((a, b) => (a.at < b.at ? 1 : -1)))()`);
    const seven = made.filter(r => r.steps === 7).slice(0, 2);
    const plain = made.find(r => r.steps !== 7 && r.flow === seven[0].flow);
    assert(seven.length === 2 && plain, 'two renders made with 7 steps and one with the workflow\'s own');
    const flowId = plain.flow;
    // The workflow's seed is fixed for this test: Render again must still draw new pictures.
    await js(`fetch('/api/workflows/${flowId}', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seedPatch: { mode: 'fixed', value: 4242 } }) }).then(r => r.json())`);
    await reloadPage();
    await waitFor('!!document.querySelector("#reelGrid .reel-cell")', 'the Library is back');
    assert(await js('!document.querySelector("#reelSel").checkVisibility()'), 'nothing picked: no bar');
    await click('#reelSelect');
    for (const r of [seven[0], seven[1], plain]) await click(`#reelGrid .reel-cell[data-file="${r.file}"] .rtile`);
    eq(await text('#reelSelCount'), '3 selected', 'three picked');
    await click('#reelSelAgain');
    await waitFor('document.querySelector("#againDialog").open && !!document.querySelector("#againBody .rb-params")', 'the dialog, with the take settings panel');
    eq(await text('#againTitle'), '🎨 Render 3 again', 'says how many');
    eq(await text('#againBody .rb-go'), '▶ Render 3', 'one new render each to start with');
    eq(await js('document.querySelector("#againBody .rb-wf").value'), '', 'the workflow each was made with');
    assert(await js('document.querySelector("#againBody .rb-seedmode [data-value=random]").classList.contains("active")'), 'a new seed, though the workflow\'s is fixed');
    // As it was made: the first picked was made with 7 steps and shows it; the third wasn't, and the field says so.
    eq(await js('document.querySelector("#againBody [data-kind=steps] input").value'), '7', 'the first one\'s steps');
    await waitFor('document.querySelector("#againBody [data-kind=steps]").classList.contains("differs")', 'steps marked as not the same for all');
    assert(await js('!document.querySelector("#againBody [data-kind=cfg]").classList.contains("differs")'), 'what they share is not marked');
    assert((await text('#againBody .rb-ptitle')).includes('Selected pictures'), 'the panel speaks of pictures');
    await click('#againBody .rb-count [data-value="2"]');
    eq(await text('#againBody .rb-go'), '▶ Render 3 × 2 = 6', 'the total shows before anything starts');
    await shot('render-again');
    await click('#againBody .rb-count [data-value="1"]');
    const cells = await count('#reelGrid .reel-cell');
    let before = comfy.prompts.length;
    await click('#againBody .rb-go');
    await waitFor('!document.querySelector("#againDialog").open', 'the dialog closes');
    await waitFor(`document.querySelectorAll("#reelGrid .reel-cell").length === ${cells + 3} && !document.querySelector("#reelGrid .reel-job")`, 'three new renders land in the Library', 20000);
    eq(comfy.prompts.length, before + 3, 'one job per picture');
    const sent = comfy.prompts.slice(-3).map(p => p.prompt['3'].inputs);
    eq(sent.map(i => i.steps).sort().join(), [7, 7, plain.steps].sort().join(), 'each with the steps it was made with');
    assert(sent.every(i => i.seed !== 4242) && new Set(sent.map(i => i.seed)).size === 3, 'each with a new seed, not the workflow\'s fixed one');
    assert(await js('!document.querySelector("#reelSel").checkVisibility() || document.querySelector("#reelSelCount").textContent === "0 selected"'), 'the selection is let go');
    assert(!(await count('#reelGrid .reel-fail')), 'nothing failed');
    // Each new render records the size that was asked for, so it can be made again as it was.
    const newest = await js(`(async () => (await (await fetch('/api/history')).json()).flatMap(e => e.variations.flatMap(v => v.renders || [])).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0])()`);
    assert(newest.asked?.resolution && newest.asked.aspectRatio, 'the size asked for is kept with the render');
    // A change in the panel reaches every one picked, and makes them the same.
    if (await js('document.querySelector("#reelSelect").getAttribute("aria-pressed") !== "true"')) await click('#reelSelect');
    for (const r of [seven[0], plain]) await click(`#reelGrid .reel-cell[data-file="${r.file}"] .rtile`);
    await click('#reelSelAgain');
    await waitFor('document.querySelector("#againBody [data-kind=steps]")?.classList.contains("differs")', 'two made differently');
    const steps = '#againBody [data-kind="steps"] input';
    await type(steps, '9');
    await js(`document.querySelector(${JSON.stringify(steps)}).dispatchEvent(new Event('change', { bubbles: true }))`);
    await waitFor('!document.querySelector("#againBody [data-kind=steps]").classList.contains("differs")', 'now the same for both');
    before = comfy.prompts.length;
    await click('#againBody .rb-go');
    await waitFor(`document.querySelectorAll("#reelGrid .reel-cell").length === ${cells + 5} && !document.querySelector("#reelGrid .reel-job")`, 'two more', 20000);
    assert(comfy.prompts.slice(before).length === 2 && comfy.prompts.slice(before).every(p => p.prompt['3'].inputs.steps === 9), 'the change reached both');
    // ↺ Use today's settings forgets how they were made.
    if (await js('document.querySelector("#reelSelect").getAttribute("aria-pressed") !== "true"')) await click('#reelSelect');
    await click(`#reelGrid .reel-cell[data-file="${seven[0].file}"] .rtile`);
    await click('#reelSelAgain');
    await waitFor('document.querySelector("#againBody [data-kind=steps] input")?.value === "7"', 'as it was made');
    eq(await text('#againTitle'), '🎨 Render it again', 'one picture');
    await click('#againBody .rb-same');
    await waitFor(`document.querySelector("#againBody [data-kind=steps] input")?.value === ${JSON.stringify(String(plain.steps))}`, 'today\'s steps');
    assert(await js('document.querySelector("#againBody .rb-seedmode [data-value=random]").classList.contains("active")'), 'still a new seed');
    await click('#againClose');
    // One made at a size of its own (the ⚙ test above, when it ran) comes back at that size and shape.
    const own = await js(`(async () => (await (await fetch('/api/history')).json()).flatMap(e => e.variations.flatMap(v => v.renders || [])).find(r => r.asked?.resolution === '1000×700')?.files[0].file || null)()`);
    if (own) {
      await js(`document.querySelector('#reelSelClear').click()`);
      if (await js('document.querySelector("#reelSelect").getAttribute("aria-pressed") !== "true"')) await click('#reelSelect');
      await js(`document.querySelector('#reelGrid .reel-cell[data-file="${own}"] .rtile').scrollIntoView({ block: 'center' })`);
      await click(`#reelGrid .reel-cell[data-file="${own}"] .rtile`);
      await click('#reelSelAgain');
      await waitFor('document.querySelector("#againBody .rb-size")?.value === "1000×700" && document.querySelector("#againBody .rb-aspect").value === "10:7"', 'its own size and shape');
      console.log('    (checked a picture made at a size of its own)');
      await click('#againClose');
      await js(`document.querySelector('#reelSelClear').click()`);
      if (await js('document.querySelector("#reelSelect").getAttribute("aria-pressed") !== "true"')) await click('#reelSelect');
      await click(`#reelGrid .reel-cell[data-file="${seven[0].file}"] .rtile`);
    }
    // A picture in a folder: the one made again from it joins that folder.
    const folder = await js(`fetch('/api/library-folders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Again test' }) }).then(r => r.json())`);
    await js(`fetch('/api/library-folders/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ renderIds: [${q(plain.id)}], folderId: ${q(folder.id)} }) }).then(r => r.json())`);
    await click('#reelSelAgain');
    await waitFor('document.querySelector("#againDialog").open && !!document.querySelector("#againBody .rb-params")', 'open again');
    before = comfy.prompts.length;
    await js(`document.querySelector('#reelSelClear').click()`);
    await click('#againClose');
    if (await js('document.querySelector("#reelSelect").getAttribute("aria-pressed") !== "true"')) await click('#reelSelect');
    await click(`#reelGrid .reel-cell[data-file="${plain.file}"] .rtile`);
    await click('#reelSelAgain');
    await waitFor('document.querySelector("#againDialog").open && !!document.querySelector("#againBody .rb-params")', 'the one in the folder');
    await click('#againBody .rb-go');
    await waitFor(`(async () => Object.values((await (await fetch('/api/library-folders')).json()).items).filter(f => f === ${q(folder.id)}).length === 2)()`, 'the new render is in the folder too', 20000);
    // ...and on the page as well, without a reload: its folder counts two, and holds both.
    await waitFor(`document.querySelector('#reelFolders [data-folder="${folder.id}"]')?.textContent.includes('2 items')`, 'the folder shows both at once');
    await click(`#reelFolders [data-folder="${folder.id}"]`);
    await waitFor('document.querySelectorAll("#reelGrid .reel-cell").length === 2', 'both in the open folder');
    await click('#reelFolders [data-folder="all"]');
    await js(`fetch('/api/library-folders/${folder.id}', { method: 'DELETE' }).then(r => r.json())`);
    // Its take is found by the picture, not by a position that may have shifted (a take deleted in another window).
    const second = made.find(r => r.vi === 1);
    const onTake = `(async () => (await (await fetch('/api/history')).json()).find(e => e.id === ${q(second.eid)}).variations.map(v => (v.renders || []).length))()`;
    const [first0, second0] = await js(onTake);
    await js(`fetch('/api/render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId: crypto.randomUUID(), historyId: ${q(second.eid)}, index: 0, versionIndex: 0, workflowId: ${q(flowId)}, count: 1, fromRender: ${q(second.id)} }) }).then(r => r.json())`);
    await waitFor(`(async () => { const [a, b] = await ${onTake}; return a === ${first0} && b === ${second0 + 1}; })()`, 'made again on the take the picture belongs to', 20000);
    await waitFor('!document.querySelector("#reelGrid .reel-job")', 'that one is done', 20000);
    // One that can't start leaves a card saying why (here: its picture was deleted in another window meanwhile).
    const lost = await js(`(async () => (await (await fetch('/api/history')).json()).flatMap(e => e.variations.flatMap(v => (v.renders || []).map(r => ({ id: r.id, eid: e.id, file: r.files[0].file, at: r.createdAt })))).sort((a, b) => (a.at < b.at ? 1 : -1))[0])()`);
    await reloadPage(); // (the render just above was started behind this page's back)
    await waitFor(`!!document.querySelector('#reelGrid .reel-cell[data-file="${lost.file}"]')`, 'the newest one shows');
    if (await js('document.querySelector("#reelSelect").getAttribute("aria-pressed") !== "true"')) await click('#reelSelect');
    await js(`document.querySelector('#reelGrid .reel-cell[data-file="${lost.file}"] .rtile').scrollIntoView({ block: 'center' })`);
    await click(`#reelGrid .reel-cell[data-file="${lost.file}"] .rtile`);
    await click('#reelSelAgain');
    await waitFor('document.querySelector("#againDialog").open && !!document.querySelector("#againBody .rb-params")', 'the dialog for it');
    await js(`fetch('/api/history/${lost.eid}/renders/${lost.id}', { method: 'DELETE' }).then(r => r.json())`);
    await click('#againBody .rb-go');
    await waitFor('!!document.querySelector("#reelGrid .reel-fail")', 'a card for the one that did not start');
    assert((await text('#reelGrid .reel-fail')).includes('no longer in the Library'), 'it says why');
    await click('#reelGrid .reel-fail [data-act="dismiss"]');
    await waitFor('!document.querySelector("#reelGrid .reel-fail")', 'closed with ✕');
    // The viewer offers it for any picture in the Library.
    await waitFor('!document.querySelector("#reelGrid .reel-job")', 'done rendering', 20000);
    if (await js('document.querySelector("#reelSelect").getAttribute("aria-pressed") === "true"')) await click('#reelSelect');
    await click(`#reelGrid .reel-cell[data-file="${seven[1].file}"] .rtile`);
    await click('#lbInfo [data-lb="again-as-made"]');
    await waitFor('document.querySelector("#againDialog").open && document.querySelector("#lightbox").hidden', 'from the viewer');
    eq(await text('#againTitle'), '🎨 Render it again', 'that one');
    await click('#againClose');
    await js(`fetch('/api/workflows/${flowId}', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seedPatch: { mode: 'random' } }) }).then(r => r.json())`);
    await reloadPage();
    await click('.tabs [data-view="create"]');
  });

  await test('creator review: output totals, saved preference, Library selection and narrow filters', async () => {
    await click('.tabs [data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await click('#varSeg [data-value="4"]');
    await js('localStorage.setItem("pm.autoRender.krea2-raw", "false")');
    await goto(`${APP}/#create`);
    eq(await text('#genLabel'), 'Write 4 prompts', 'existing review preference is preserved');
    await click('#reviewFirst');
    await click('#wfpRenders button[data-value="2"]');
    eq(await text('#genLabel'), 'Make 8 images', 'four variations times two renders is explicit');
    await goto(`${APP}/#create`);
    eq(await text('#genLabel'), 'Make 8 images', 'direct creation is remembered');
    await click('#reviewFirst');
    await click('#varSeg [data-value="1"]');
    await click('#wfpRenders button[data-value="1"]');
    await click('.tabs [data-view="gallery"]');
    if (await visible('#reelFilterClear')) await click('#reelFilterClear');
    const candidates = await js('[...document.querySelectorAll("#reelGrid .reel-cell")].slice(0,3).map(c => c.dataset.key)');
    assert(candidates.length === 3, 'at least three candidates');
    await click('#reelSelect');
    assert(await js('document.querySelector("#reelCompare").disabled'), 'comparison requires two');
    await click('#reelGrid .reel-cell:nth-child(1) .rtile');
    await click('#reelGrid .reel-cell:nth-child(3) .rtile');
    eq(await text('#reelSelCount'), '2 selected', 'nonadjacent choices selected');
    await click('#reelCompare');
    eq(await count('#lbStage .lb-pane'), 2, 'two large comparison panes');
    assert((await text('#lbStage')).includes('Pin on the left'), 'pinning is explicit');
    await viewport(390, 844, true);
    assert(await js('[...document.querySelectorAll("#lbStage .lb-pane")].every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })'), 'both comparison panes fit on a phone');
    await viewport(1440, 900);
    await press('Escape');
    // ⬇ Download asks where, starting in the download folder. Another device gets one .zip holding both, as they are.
    eq(await text('#reelSelCount'), '2 selected', 'still picked after comparing');
    await fs.mkdir(path.join(appEnv.HOME, 'Downloads'), { recursive: true });
    await click('#reelSelDownload');
    await waitFor('document.querySelector("#saveToDialog").open && !document.querySelector("#saveToHere").disabled', 'asks where to save');
    eq(await text('#saveToTitle'), '⬇ Download', 'says what it does');
    eq(await text('#saveToDestination'), path.join('~', 'Downloads'), 'starts in the download folder');
    await click('#saveToHere');
    await toastText('2 saved to ' + path.join('~', 'Downloads'));
    eq((await fs.readdir(path.join(appEnv.HOME, 'Downloads'))).length, 2, 'two files');
    await fs.rm(path.join(appEnv.HOME, 'Downloads'), { recursive: true });
    const zip = await js(`(async () => {
      const files = [...document.querySelectorAll("#reelGrid .reel-cell.picked")].map(c => c.dataset.file);
      const r = await fetch("/api/renders/download", { method: "POST", body: new URLSearchParams({ files: JSON.stringify([...files, "../settings.json"]) }) });
      const b = new Uint8Array(await r.arrayBuffer());
      const sizes = await Promise.all(files.map(f => fetch("/renders/" + encodeURIComponent(f)).then(x => x.arrayBuffer()).then(x => x.byteLength)));
      const text = new TextDecoder().decode(b);
      return { status: r.status, type: r.headers.get("content-type"), named: r.headers.get("content-disposition"), magic: b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4,
        length: b.length, sizes, names: files.map(f => text.includes(f.split("/").pop())), settings: text.includes("settings.json") };
    })()`);
    eq(zip.status, 200, 'the zip is served');
    eq(zip.type, 'application/zip', 'as a zip');
    assert(/attachment; filename="prompt-maker-2-renders-/.test(zip.named), 'saved under a plain name');
    assert(zip.magic && zip.names.every(Boolean), 'a zip with both files in it');
    assert(zip.length > zip.sizes[0] + zip.sizes[1], 'the files whole');
    assert(!zip.settings, 'nothing from outside the renders folder');
    await click('#reelSelect');
    // Browsing ★★★ in the full-screen view, one rated ★★ leaves it (↶ Undo puts it back).
    const rated = await js('[...document.querySelectorAll("#reelGrid .reel-cell[data-rating=\'unrated\']")].slice(0, 2).map(c => (c.querySelector(".rate-bar [data-rate=\'3\']").click(), c.dataset.key))');
    await waitFor(`${JSON.stringify(rated)}.every(k => document.querySelector(\`#reelGrid .reel-cell[data-key="\${k}"]\`)?.dataset.rating === "3")`, 'two rated excellent');
    const before3 = await js('document.querySelectorAll("#reelGrid .reel-cell[data-rating=\'3\']").length');
    await click('#reelRated button[data-stars="3"]');
    eq(await count('#reelGrid .reel-cell'), before3, 'only the excellent ones');
    await click('#reelGrid .reel-cell:nth-child(1) .rtile');
    assert((await text('#lbInfo')).includes(`1 of ${before3}`), 'browsing the excellent ones');
    await press('2');
    await toastText('it no longer fits your filters');
    await waitFor(`document.querySelector("#lbInfo").textContent.includes("1 of ${before3 - 1}")`, 'it left what is browsed');
    await click('#toast .toast-act');
    await waitFor(`document.querySelector("#lbInfo").textContent.includes("1 of ${before3}")`, 'Undo puts it back');
    // Browsed on first, rated with the side panel's stars: it leaves too.
    await press('ArrowRight');
    await click('[data-lb-rate="2"]');
    await waitFor(`document.querySelector("#lbInfo").textContent.includes("of ${before3 - 1}")`, 'browsed to and rated out: it left');
    await click('#toast .toast-act');
    await waitFor(`document.querySelector("#lbInfo").textContent.includes("2 of ${before3}")`, 'Undo puts it back where it was');
    // In ⇆ Compare, the one browsed beside the pinned one leaves when its stars rate it out; the pinned one stays.
    await click('[data-lb="compare"]');
    await click('#lbStage [data-side="right"] [data-rate="1"]');
    await waitFor(`document.querySelector("#lbInfo").textContent.includes("of ${before3 - 1}")`, 'rated out in Compare: it left');
    await click('#toast .toast-act');
    await waitFor(`document.querySelector("#lbInfo").textContent.includes("of ${before3}")`, 'Undo puts it back');
    await press('Escape');
    eq(await count('#reelGrid .reel-cell'), before3, 'still excellent after Undo');
    await click('#reelRated button[data-stars="3"]');
    for (const k of rated) await js(`document.querySelector('#reelGrid .reel-cell[data-key="${k}"] .rate-bar [data-rate="3"]').click()`);
    await waitFor(`${JSON.stringify(rated)}.every(k => document.querySelector(\`#reelGrid .reel-cell[data-key="\${k}"]\`)?.dataset.rating === "unrated")`, 'ratings taken off again');
    await viewport(390, 844, true);
    assert(await visible('#reelFind'), 'search remains visible');
    await js('if (document.querySelector("#reelFilterToggle").getAttribute("aria-expanded") === "true") document.querySelector("#reelFilterToggle").click()'); // (opened earlier to reach a chip)
    assert(!(await visible('#reelFilterOptions')), 'the filters fold behind the Filters button');
    await click('#reelFilterToggle');
    assert(await visible('#reelFilterOptions'), 'Filters reveals all choices');
    await type('#reelFind', 'lighthouse');
    assert((await text('#reelFilterToggle')).includes('1'), 'active filter count');
    await click('#reelFilterClear');
    eq(await value('#reelFind'), '', 'clear removes the query');
    await viewport(1440, 900);
    // The finer filters: when, shape, not rated, and the menus of what the renders were made with.
    const shown = await count('#reelGrid .reel-cell');
    if (await js('document.querySelector("#reelFilterToggle").getAttribute("aria-expanded") === "true"')) await click('#reelFilterToggle');
    assert(!(await visible('#reelWhen')), 'the finer filters wait under Filters');
    await click('#reelFilterToggle');
    assert(await visible('#reelWhen'), 'Filters opens them');
    const today = await js('[...document.querySelectorAll("#reelGrid .reel-cell .rt-cap span")].filter(s => /\\d:\\d\\d/.test(s.textContent)).length'); // (a card made today shows its time, an older one its date)
    await click('#reelWhen [data-when="today"]');
    eq(await count('#reelGrid .reel-cell'), today, 'the ones made today');
    await click('#reelWhen [data-when="older"]');
    const older = await count('#reelGrid .reel-cell');
    assert(older <= shown - today && (await js('[...document.querySelectorAll("#reelGrid .reel-cell .rt-cap span")].every(s => !/\\d:\\d\\d/.test(s.textContent))')), 'none of the older ones was made today');
    await click('#reelWhen [data-when="older"]');
    eq(await count('#reelGrid .reel-cell'), shown, 'a second click lets go of the filter');
    const landscape = await js('[...document.querySelectorAll("#reelGrid .reel-cell")].filter(c => c.getBoundingClientRect().width > c.getBoundingClientRect().height * 1.05).length');
    await click('#reelShape [data-shape="landscape"]');
    eq(await count('#reelGrid .reel-cell'), landscape, 'only the wide ones');
    await click('#reelUnrated');
    assert((await text('#reelFilterToggle')).includes('2'), 'two filters on');
    assert(await js('[...document.querySelectorAll("#reelGrid .reel-cell .rate-bar .on")].length === 0'), 'none of them rated');
    await click('#reelRated button[data-stars="1"]');
    eq(await js('document.querySelector("#reelUnrated").getAttribute("aria-pressed")'), 'true', 'a star filter adds to Not rated: both show');
    assert(await visible('#reelWorkflow') || (await count('#reelWorkflow option')) < 3, 'the workflow menu shows once there is a choice');
    const seed = await js('document.querySelector("#reelGrid .reel-cell .rt-meta, #reelGrid .reel-cell .rt-cap")?.textContent.match(/seed (\\d+)/)?.[1] || ""');
    await click('#reelFilterClear');
    if (seed) {
      await type('#reelFind', seed);
      assert((await count('#reelGrid .reel-cell')) >= 1 && (await count('#reelGrid .reel-cell')) < shown, 'search finds a seed');
      await click('#reelFilterClear');
    }
    eq(await count('#reelGrid .reel-cell'), shown, 'all back');
    await viewport(1440, 900);
    await click('.tabs [data-view="create"]');
  });

  await test('batches: named, each its own count and prompts; run one or all in order; Stop; saved', async () => {
    await openPanel('create-settings');
    await openPanel('create-render');
    await openPanel('create-render-batch');
    assert(await visible('#batchBox'), 'Batch shows once the model has a workflow');
    eq(await value('#batchPick'), '', 'no batch at first');

    // A new batch: you name it, pick how many images and how its prompts work.
    await click('#batchAdd');
    eq(await js('document.activeElement.classList.contains("b-name")'), true, 'ready to be named');
    await type('#batchList li:nth-child(1) .b-name', 'Hero shots');
    await press('Enter');
    await type('#batchList li:nth-child(1) .b-count input', '4');
    await press('Enter');
    eq(await text('#batchList li:nth-child(1) .b-count span'), 'images', 'counted in images for an image model');
    await click('#batchList li:nth-child(1) [data-mode="same"]');
    eq(await text('#batchPick option:checked'), '🎞 Hero shots · 4 images, one prompt', 'picked, and says what it is');
    eq(await text('#genLabel'), 'Make 4 images', 'the button promises the total output');
    eq(await text('#genCost'), '🎞 4 images, one prompt', 'what it will do');
    assert(await js('[...document.querySelectorAll("#varSeg button")].every(b => b.disabled)'), 'Takes are set by the batch');
    assert(!(await visible('#wfpAutoRow')) && !(await visible('#wfpRenders')), 'a batch always renders and counts its own: no auto-render switch, no renders per take');
    await js('document.querySelector("#renderStep").scrollIntoView({ block: "center" })');
    await shot('batch');

    // One prompt, four renders, a new seed each; the History entry carries the batch's name.
    await type('#theme', 'a paper boat in the rain');
    let before = comfy.prompts.length;
    await click('#generateBtn');
    await waitFor('/Hero shots/.test(document.querySelector("#outcomeHint").textContent)', 'progress above the button');
    await genDone();
    eq(await count('.take'), 1, 'one prompt written');
    eq(await count('.take .rtile img'), 4, 'rendered four times');
    let sent = comfy.prompts.slice(before);
    eq(sent.length, 4, 'four renders queued');
    eq(new Set(sent.map(p => p.prompt['6'].inputs.text)).size, 1, 'all of the same prompt');
    eq(new Set(sent.map(p => p.prompt['3'].inputs.seed)).size, 4, 'a new seed each');
    await toastText('“Hero shots” done: 4 images');
    assert((await text('#stageHead')).includes('🎞 Hero shots'), 'the takes say which batch they came from');

    // A second batch with its own choice: a different prompt each.
    await click('#batchAdd');
    await type('#batchList li:nth-child(2) .b-name', 'Explore');
    await press('Enter');
    await type('#batchList li:nth-child(2) .b-count input', '3');
    await press('Enter');
    await click('#batchList li:nth-child(2) [data-mode="different"]');
    eq(await js('[...document.querySelectorAll("#batchList [data-mode].active")].map(b => b.dataset.mode).join("|")'), 'same|different', 'each batch keeps its own choice');

    // All batches, one after another: each its own takes and History entry.
    await choose('#batchPick', '*');
    eq(await text('#genLabel'), 'Make 7 images', 'the button totals every batch');
    eq(await text('#genCost'), '🎞 2 batches · 7 images', 'how much in all');
    before = comfy.prompts.length;
    await click('#generateBtn');
    await genDone();
    sent = comfy.prompts.slice(before);
    eq(sent.length, 7, '4 + 3 renders');
    eq(new Set(sent.slice(4).map(p => p.prompt['6'].inputs.text)).size, 3, '“Explore”: a different prompt each');
    eq(await count('.take'), 3, 'the stage shows the last batch');
    await toastText('All 2 batches done: 7 images');
    const tagged = JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8')).slice(0, 2).map(e => e.batch).join('|');
    eq(tagged, 'Explore|Hero shots', 'one History entry per batch, named after it');

    // Stop: what's running is cancelled, nothing new starts, finished renders stay.
    await type('#batchList li:nth-child(2) .b-count input', '8');
    await press('Enter');
    await choose('#batchPick', await js('document.querySelector("#batchList li:nth-child(2)").dataset.id'));
    before = comfy.prompts.length;
    await click('#generateBtn');
    await waitFor('!!document.querySelector(".take .rtile.running")', 'the batch started rendering', 15000);
    await click('#stopBtn');
    await genDone();
    assert(comfy.prompts.length - before < 8, 'the rest never started');
    await toastText('Batch stopped');

    // Saved: still there after a reload. Delete, with undo.
    await goto(`${APP}/#create`);
    eq(await js('[...document.querySelectorAll("#batchList .b-name")].map(i => i.value).join("|")'), 'Hero shots|Explore', 'batches are saved');
    eq(await text('#genLabel'), 'Make 8 images', 'and so is the pick');
    await openPanel('create-render-batch');
    await click('#batchList li:nth-child(2) .b-del');
    eq(await count('#batchList li'), 1, 'deleted');
    eq(await value('#batchPick'), '', 'its pick went with it');
    // The other batch changes before the undo: that change stays.
    await js('(() => { const i = document.querySelector("#batchList li .b-count input"); i.value = "7"; i.dispatchEvent(new Event("change", { bubbles: true })); })()');
    await click('#toast .toast-act');
    await waitFor('document.querySelectorAll("#batchList li").length === 2', 'undo brings it back');
    eq(await js('[...document.querySelectorAll("#batchList .b-name")].map(i => i.value).join("|")'), 'Hero shots|Explore', 'where it was');
    eq(await value('#batchList li .b-count input'), '7', 'and what changed meanwhile is kept');
    await choose('#batchPick', '');
    eq(await text('#genLabel'), 'Write prompt', 'no batch: prompt review again');
    assert(!(await js('document.querySelector("#varSeg button").disabled')), 'Takes are yours again');
  });

  await test('history cards show the latest render', async () => {
    await click('.tabs button[data-view="history"]');
    await waitFor('document.querySelectorAll(".hcard").length > 0', 'cards');
    const idx = await js('[...document.querySelectorAll(".hcard")].findIndex(c => c.textContent.includes("a lighthouse at dusk")) + 1');
    assert(await js(`!!document.querySelector('.hcard:nth-of-type(${idx}) .hthumb img[src^="/renders/"]')`), 'render as the thumbnail');
    assert(/\d+ renders/.test(await text(`.hcard:nth-of-type(${idx}) .hthumb .tag`)), 'render count');
  });

  await test('brains: cards, records, suggestions, own Thinking level, Quick check', async () => {
    // a refusal counts against the Brain
    await click('.tabs button[data-view="create"]');
    await type('#theme', 'REFUSETEST a quiet harbor');
    await click('#generateBtn');
    await genDone();

    // the picker suggests Brains for the model on Create, with the reason
    const group = await js('document.querySelector("#llmSelect optgroup")?.label');
    assert(group.startsWith('Suggested for'), `first group is the suggestions (got "${group}")`);
    assert(await js('[...document.querySelectorAll("#llmSelect optgroup:first-of-type option")].some(o => o.value === "mock/vision-8b" && /rendered/.test(o.textContent))'), 'the Brain you rendered with is suggested, saying why');

    await click('.tabs button[data-view="models"]');
    await click('.tabs button[data-view="brains"]');
    await waitFor('document.querySelector(\'.brain[data-id="mock/vision-8b"]\')?.textContent.includes("refused 1×")', 'Brain cards, with the refusal counted');
    eq(await js('location.hash'), '#brains', 'own address');
    assert(await visible('#modelsPane') === false, 'model editor hidden');
    eq(await js('document.querySelector("#brainList .brain").dataset.id'), 'mock/vision-8b', 'the Brain in use comes first');
    const card = await text('.brain[data-id="mock/vision-8b"]');
    assert(card.includes('per prompt'), 'speed from your runs');
    assert(/\d+ rendered/.test(card), 'record from History');
    assert(card.includes('8B · Q4_K_M · 6.2 GB') && card.includes('🛠 tools'), "LM Studio's facts");
    assert((await text('.brain[data-id="mock/fable"]')).includes('switches it off another way'), 'thinking behavior learned earlier');
    assert(!(await js('document.querySelector("#brainsNew").hidden')), 'unused Brains are folded away');
    assert(await js('!!document.querySelector("#brainListNew .brain[data-id=\\"mock/fresh\\"]")'), 'the never-used Brain is in the fold');

    // a Brain's own Thinking level wins over Settings
    await choose('.brain[data-id="mock/thinker"] select[data-act="thinking"]', 'default');
    await toastText("Thinking Model's default");
    await click('.brain[data-id="mock/thinker"] button[data-act="use"]');
    await toastText('Brain: Mock Thinker 9B');
    assert((await js('document.querySelector("#llmBox").title')).includes("Thinking: Model's default (this Brain's own setting)"), 'tooltip shows its own level');
    await click('.tabs button[data-view="create"]');
    await type('#theme', 'a paper boat on a pond');
    await click('#generateBtn');
    await genDone();
    eq(lastCall().reasoning_effort, undefined, 'its own level was used');
    await click('.tabs button[data-view="models"]');
    await choose('.brain[data-id="mock/thinker"] select[data-act="thinking"]', '');
    await toastText('follows Settings (Off)');
    await click('.brain[data-id="mock/vision-8b"] button[data-act="use"]');
    await toastText('Brain: Mock Vision 8B');

    // Quick check: loads the Brain, writes an image and a video prompt; text-only Brains skip the image test
    await js('document.querySelector("#brainsNew").open = true');
    const before = mockCalls();
    await click('.brain[data-id="mock/fresh"] button[data-act="check"]');
    await toastText('Mock Fresh 3B passed the Quick check');
    eq(mock.loadedKeys().join(), 'mock/fresh', 'loaded first, alone');
    eq(mockCalls(), before + 2, 'then an image and a video prompt');
    const fresh = await text('#brainList .brain[data-id="mock/fresh"]');
    assert(fresh && /✓ image .*✓ video/.test(fresh) && !fresh.includes('sees images'), 'results on its card, out of the fold');
    await click('.brain[data-id="mock/vision-8b"] button[data-act="check"]');
    await toastText('Mock Vision 8B · Q4_K_M passed the Quick check');
    assert((await text('.brain[data-id="mock/vision-8b"]')).includes('✓ sees images'), 'vision test passed');
    await shot('brains');
    await click('.tabs button[data-view="models"]');
    eq(await js('location.hash'), '#models', 'back to the model editor');
  });

  await test('brain picker: hide and restore without switching, losing picks or deleting', async () => {
    const thinker = '#llmList [data-id="mock/thinker"]';
    const current = '#llmList [data-id="mock/vision-8b"]';
    await click('.tabs [data-view="create"]');
    await click('#llmPick');
    const all = Number(await text('#llmFilters [data-all] .n'));
    const vision = Number(await text('#llmFilters [data-trait="vision"] .n'));
    eq(await count('#llmList [data-id=""] [data-hide]'), 0, 'Automatic stays available');
    await click(thinker + ' [data-keep]');
    await toastText('is your pick');
    await click(thinker + ' [data-rate="2"]');
    await waitFor(`document.querySelector('${thinker} [data-rate="2"].on')`, 'rated');
    await click(thinker + ' [data-hide]');
    await toastText('Mock Thinker 9B hidden');
    assert(await visible('#llmMenu') && !(await visible('#llmKept')), 'menu stays open and pin shortcut disappears');
    eq(await text('#llmHidden'), 'Hidden (1)', 'one hidden');
    eq(await count(thinker), 0, 'gone from recommended and pinned groups');
    eq(Number(await text('#llmFilters [data-all] .n')), all - 1, 'visible count');
    eq(Number(await text('#llmFilters [data-trait="vision"] .n')), vision - 1, 'visible Vision count');
    await type('#llmSearch', 'thinker');
    eq(await count('#llmList [role="option"]'), 0, 'search excludes hidden Brains');
    await press('Escape');
    await click('.tabs [data-view="brains"]');
    assert(await visible('#brainList .brain[data-id="mock/thinker"]'), 'still on the Brains page');
    await click('.tabs [data-view="create"]');
    await reloadPage();
    await click('#llmPick');
    eq(await count(thinker), 0, 'stays hidden after reload');
    await click(current + ' [data-hide]');
    await toastText('hidden. Find it under Hidden');
    eq(await value('#llmSelect'), 'mock/vision-8b', 'the selected Brain remains in use');
    eq(await count(current), 0, 'also gone from In use');
    await click('#llmFilters [data-trait="thinking"]'); // (any filter: since 1.101.0 no other Brain is loaded here, so ⚡ Loaded isn't offered)
    await type('#llmSearch', 'vision');
    await click('#llmHidden');
    eq(await count('#llmList [role="option"]'), 2, 'Hidden ignores picker filters');
    await type('#llmSearch', 'thinker');
    await press('Enter');
    await toastText('Mock Thinker 9B is back');
    eq(await value('#llmSelect'), 'mock/vision-8b', 'restoring never selects it');
    await press('Escape');
    await viewport(390, 844, true);
    await click('#llmPick');
    eq(await text('#llmHidden'), 'Hidden (1)', 'reopening starts in the normal menu');
    eq(await value('#llmSearch'), 'vision', 'searching Hidden leaves the main search as it was');
    assert(await js('["#llmMenu", "#llmList"].every(s => document.querySelector(s).scrollWidth <= document.querySelector(s).clientWidth)'), 'fits a phone screen');
    await shot('brain-picker-phone');
    await click('#llmHidden');
    await click(current + ' [data-show]');
    await toastText('is back in the Brain picker');
    assert(!(await visible('#llmHidden')), 'last restore returns to the picker');
    await viewport(1440, 900);
    await click('#llmFilters [data-all]');
    await type('#llmSearch', '');
    eq(await count(thinker + ' [data-keep][aria-pressed=true]'), 1, 'pin preserved');
    eq(await count(thinker + ' [data-rate="2"].on'), 1, 'rating preserved');
    await click(thinker + ' [data-keep]');
    await toastText('no longer your pick');
    await click(thinker + ' [data-rate="2"]');
    await press('Escape');
  });

  await test('brain picker: find a Brain and reverse use, name and rating sorts; Brains page search', async () => {
    await click('.tabs button[data-view="create"]');
    await click('#llmPick');
    assert(await visible('#llmMenu'), 'menu opens');
    eq(await js('document.activeElement.id'), 'llmSearch', 'focus in the search box');
    eq(await text('#llmList [data-id="mock/vision-8b"] .brain-creator'), 'by Example Studio', 'creator is visible beside the model details');
    eq(await count('#llmList [data-id="mock/no-room"] .brain-creator'), 0, 'unknown creators stay empty');
    await type('#llmSearch', 'EXAMPLE vision');
    eq(await count('#llmList [role="option"]'), 1, 'search combines creator and model name, ignoring case');
    eq(await text('#llmList .brain-creator mark'), 'Example', 'creator match highlighted');
    await type('#llmSearch', 'think');
    eq(await count('#llmList [role="option"]'), 1, 'narrowed to one');
    eq(await text('#llmList [role="option"] mark'), 'Think', 'match highlighted');
    await press('Enter');
    await toastText('Brain: Mock Thinker 9B');
    assert(!(await visible('#llmMenu')), 'closed after picking');
    eq(await value('#llmSelect'), 'mock/thinker', 'Brain set');
    eq(await text('#llmPickName'), 'Mock Thinker 9B', 'button shows it');

    // words in any order, arrow keys move the highlight
    await click('#llmPick');
    eq(await value('#llmSearch'), 'think', 'the search stays after picking and reopening');
    eq(await count('#llmList [role="option"]'), 1, 'the reopened list is still filtered');
    await press('Escape');
    await click('#llmPick');
    eq(await value('#llmSearch'), 'think', 'Escape also preserves the search');
    await type('#llmSearch', '8b vision');
    eq(await js('[...document.querySelectorAll("#llmList [role=option]")].map(o => o.dataset.id).join()'), 'mock/vision-8b', 'every word must match');
    assert((await text('#llmList [role="option"] .brain-size')).includes('6.2 GB') && await js('Boolean(document.querySelector("#llmList [role=option] .brain-size .fit-dot.ok"))'), `its size, with a green dot: it fits the 24 GB card: ${await text('#llmList [role="option"] .d')}`);
    assert((await js('document.querySelector("#llmList [role=option] .brain-size").title')).includes('Fits your graphics card (24 GB)'), 'and says so in words');
    await type('#llmSearch', 'mock');
    await press('ArrowDown');
    eq(await js('document.querySelector("#llmList .active").dataset.i'), '1', 'arrow moves the highlight');
    await type('#llmSearch', 'vision');
    await press('Enter');
    await toastText('Brain: Mock Vision 8B');

    // last used: the Brain that just wrote comes first
    await type('#theme', 'a kite over the dunes');
    await click('#generateBtn');
    await genDone();
    mock.resetLoaded(); // four loaded again, as the mock starts (the app leaves one Brain loaded)
    await click('#llmRefresh');
    await toastText('models found in LM Studio');
    await click('#llmPick');
    await type('#llmSearch', '');
    await choose('#llmSort', 'recent');
    eq(await js('[...document.querySelectorAll("#llmList .grp")].map(g => g.textContent).join("|")'), 'In use|Last used|Not used yet', 'the Brain in use on top, then grouped by use');
    eq(await js('document.querySelector("#llmList .grp + [role=option]").dataset.id'), 'mock/vision-8b', 'in use: the current Brain');
    assert((await text('#llmList [data-id="mock/vision-8b"] .d')).includes('Used just now'), 'says when');
    await type('#llmSearch', 'mo');
    await shot('brain-picker');
    await type('#llmSearch', '');
    await click('#llmSortDirection');
    assert((await text('#llmSortDirection')).includes('Oldest first'), 'the direction button reverses Last used to oldest first');
    assert((await text('#llmList .grp')).includes('In use'), 'the Brain in use stays easy to reach when reversed');
    assert((await text('#llmList')).includes('First used'), 'the used Brains are grouped as First used');
    await choose('#llmSort', 'name');
    const names = await js('[...document.querySelectorAll("#llmList .grp:last-of-type ~ [role=option]")].map(o => o.querySelector(".n").textContent.replace("👁 ", ""))');
    eq(names.join('|'), [...names].sort((a, b) => a.localeCompare(b)).join('|'), 'A to Z');
    eq(await text('#llmSortDirection'), '↑ A–Z', 'the active direction is visible');
    await click('#llmSortDirection');
    const reverseNames = await js('[...document.querySelectorAll("#llmList .grp:last-of-type ~ [role=option]")].map(o => o.querySelector(".n").textContent.replace("👁 ", ""))');
    eq(reverseNames.join('|'), [...names].reverse().join('|'), 'clicking Name again sorts Z to A');
    eq(await text('#llmSortDirection'), '↓ Z–A', 'the reverse direction is visible');
    await choose('#llmSort', 'creator');
    eq(await text('#llmSortDirection'), '↑ A–Z', 'creator starts A to Z');
    eq(await js('[...document.querySelectorAll("#llmList [role=option]")].filter(o => o.dataset.id && o.dataset.id !== "mock/vision-8b").slice(0, 3).map(o => o.dataset.id).join()'), 'mock/fresh,mock/text-only,mock/thinker', 'creator order, same-creator models ordered by name');
    assert(!(await js('document.querySelector("#llmList [role=option]:last-child .brain-creator")')), 'unknown creator stays last');
    await click('#llmSortDirection');
    eq(await js('[...document.querySelectorAll("#llmList [role=option]")].filter(o => o.dataset.id && o.dataset.id !== "mock/vision-8b").slice(0, 3).map(o => o.dataset.id).join()'), 'mock/thinker,mock/fresh,mock/text-only', 'creator order reverses, name tie-break stays stable');
    assert(!(await js('document.querySelector("#llmList [role=option]:last-child .brain-creator")')), 'unknown creator stays last when reversed');
    await choose('#llmSort', 'size');
    eq(await text('#llmSortDirection'), '↓ Biggest first', 'size sorts biggest first');
    assert((await text('#llmList')).includes('Size not known'), 'Brains with no size wait in their own group');
    await choose('#llmSort', 'smart');
    // Filters: any number at once, with counts; All clears them.
    await click('#llmFilters [data-trait="vision"]');
    assert(await js('[...document.querySelectorAll("#llmList [role=option]")].every(o => [...o.querySelectorAll(".d span")].some(s => s.textContent === "Vision"))'), 'vision only');
    assert(!(await js('!!document.querySelector(\'#llmList [data-id="mock/text-only"]\')')), 'text-only Brains hidden');
    assert(/Vision \d+/.test(await text('#llmFilters [data-trait="vision"]')), 'with a count');
    await click('#llmFilters [data-trait="loaded"]');
    eq(await js('[...document.querySelectorAll("#llmFilters [aria-pressed=true]")].map(b => b.dataset.trait).join("|")'), 'vision|loaded', 'two at once');
    eq(await js('[...document.querySelectorAll("#llmList [role=option]")].map(o => o.dataset.id).join("|")'), 'mock/vision-8b|mock/small-room', 'only Brains that are both (the small-room Brain is loaded and sees too)');
    eq(await js('document.querySelector("#llmFilters").scrollWidth <= document.querySelector("#llmFilters").clientWidth'), true, 'the filters wrap instead of running off the menu');
    await click('#llmFilters [data-all]');
    eq(await js('document.querySelectorAll("#llmFilters [data-trait][aria-pressed=true]").length'), 0, 'All clears them');
    // Faces on every row (😞 😐 🙂 🤩): click one to rate the Brain in the list, without picking it; the same face again removes it.
    eq(await count('#llmList [data-id="mock/text-only"] .llm-faces button'), 4, 'each Brain row has four faces');
    await click('#llmList [data-id="mock/text-only"] [data-rate="2"]');
    await waitFor(`fetch('/api/llms').then(r=>r.json()).then(r=>r.models.find(m=>m.id==='mock/text-only').rating===2)`, 'the star saves the rating');
    assert(await visible('#llmMenu'), 'rating keeps the menu open');
    eq(await value('#llmSelect'), 'mock/vision-8b', 'rating does not pick the Brain');
    eq(await count('#llmList [data-id="mock/text-only"] .llm-faces button.on'), 1, 'that face lit');
    eq(await js('document.querySelector(\'#llmList [data-id="mock/text-only"] .llm-faces button.on\').textContent'), '🙂', 'the smile');
    await click('#llmList [data-id="mock/text-only"] [data-rate="-1"]');
    await waitFor(`fetch('/api/llms').then(r=>r.json()).then(r=>r.models.find(m=>m.id==='mock/text-only').rating===-1)`, 'Poor is its own rating, not the same as none');
    eq(await js('document.querySelector(\'#llmList [data-id="mock/text-only"] .llm-faces button.on\').textContent'), '😞', 'the sad face');
    await click('#llmList [data-id="mock/text-only"] [data-rate="2"]');
    await waitFor(`fetch('/api/llms').then(r=>r.json()).then(r=>r.models.find(m=>m.id==='mock/text-only').rating===2)`, 'back to Good');
    eq(await js('document.activeElement.id'), 'llmSearch', 'focus back in the search box');
    await click('#llmList [data-id="mock/text-only"] [data-rate="2"]');
    await waitFor(`fetch('/api/llms').then(r=>r.json()).then(r=>r.models.find(m=>m.id==='mock/text-only').rating===0)`, 'the same star again removes the rating');
    eq(await count('#llmList [data-id="mock/text-only"] .llm-faces button.on'), 0, 'no face lit');
    await press('Escape');
    assert(!(await visible('#llmMenu')), 'Esc closes');

    // Models → Brains: search and sort
    await click('.tabs button[data-view="models"]');
    await click('.tabs button[data-view="brains"]');
    await type('#brainSearch', 'example studio');
    eq(await js('[...document.querySelectorAll("#brainList .brain")].map(b => b.dataset.id).join()'), 'mock/vision-8b', 'creator search also finds the Brain card');
    eq(await text('#brainList .brain-creator'), 'by Example Studio', 'card shows the creator');
    await type('#brainSearch', 'fresh');
    eq(await js('[...document.querySelectorAll("#brainList .brain")].map(b => b.dataset.id).join()'), 'mock/fresh', 'search narrows the cards');
    await type('#brainSearch', 'zzz');
    assert((await text('#brainsEmpty')).includes('No Brain matches'), 'says when nothing matches');
    await type('#brainSearch', '');
    await click('.brain-sort button[data-sort="name"]');
    const cards = await js('[...document.querySelectorAll("#brainList .brain .brain-name")].map(n => n.textContent)');
    eq(cards.join('|'), [...cards].sort((a, b) => a.localeCompare(b)).join('|'), 'cards A to Z, none folded');
    assert(await js('document.querySelector("#brainsNew").hidden'), 'no fold when sorted by name');
    await click('.brain-sort button[data-sort="name"]');
    const reverseCards = await js('[...document.querySelectorAll("#brainList .brain .brain-name")].map(n => n.textContent)');
    eq(reverseCards.join('|'), [...cards].reverse().join('|'), 'cards reverse to Z to A');
    await click('.brain-sort button[data-sort="creator"]');
    eq(await text('.brain-sort button[data-sort="creator"]'), 'Creator A–Z ↑', 'creator direction visible on page');
    eq(await js('[...document.querySelectorAll("#brainList .brain")].slice(0, 4).map(o => o.dataset.id).join()'), 'mock/fresh,mock/text-only,mock/vision-8b,mock/thinker', 'cards ordered by creator');
    await click('.brain-sort button[data-sort="creator"]');
    eq(await js('[...document.querySelectorAll("#brainList .brain")].slice(0, 4).map(o => o.dataset.id).join()'), 'mock/thinker,mock/vision-8b,mock/fresh,mock/text-only', 'card creator order reverses');
    assert(!(await js('document.querySelector("#brainList .brain:last-child .brain-creator")')), 'unknown creator cards stay last');
    await click('.brain-sort button[data-sort="fit"]');
    await click('.tabs button[data-view="models"]');
  });

  await test('your picks: keep a Brain for a model, find it first in the menu, get back to it in one click', async () => {
    const pick = async id => { await js(`document.querySelector('.model-card[data-id="${id}"]').click()`); await sleep(200); };
    const keptFor = id => fetch(`${APP}/api/llms`).then(r => r.json()).then(r => r.models.find(m => m.id === id).keptFor.join());
    const groups = () => js('[...document.querySelectorAll("#llmList .grp")].map(g => g.textContent)');
    await click('.tabs button[data-view="create"]');
    await pick('krea2-raw');
    eq(await value('#llmSelect'), 'mock/vision-8b', 'starts on the vision Brain');
    assert(!(await visible('#llmKept')), 'no pick yet, so nothing in the top bar');

    // 📌 on a row keeps that Brain for the model on Create, without picking it
    await click('#llmPick');
    await choose('#llmSort', 'smart');
    assert(!(await groups()).some(g => g.startsWith('📌')), 'no picks group before the first pick');
    eq(await count('#llmFilters [data-trait="picks"]'), 0, 'and no My picks filter while there is nothing to show');
    eq(await js('document.querySelector(\'#llmList [data-id="mock/text-only"] [data-keep]\').getAttribute("aria-pressed")'), 'false', 'every row has a pin, off');
    await click('#llmList [data-id="mock/text-only"] [data-keep]');
    await toastText('📌 Mock Text 7B is your pick for Krea 2 RAW');
    eq(await keptFor('mock/text-only'), 'krea2-raw', 'saved in the data folder');
    assert(await visible('#llmMenu'), 'keeping leaves the menu open');
    eq(await value('#llmSelect'), 'mock/vision-8b', 'keeping does not pick the Brain');
    assert((await groups()).includes('📌 Your picks for Krea 2 RAW'), `your picks get their own group: ${await groups()}`);
    eq(await js('[...document.querySelectorAll("#llmList .grp")].find(g => g.textContent.startsWith("📌")).nextElementSibling.dataset.id'), 'mock/text-only', 'with the kept Brain in it');
    assert((await groups()).findIndex(g => g.startsWith('📌')) < ((await groups()).findIndex(g => g.startsWith('Suggested')) + 1 || 99), 'ahead of the suggestions');
    eq(await js('document.querySelector(\'#llmList [data-id="mock/text-only"] [data-keep]\').getAttribute("aria-pressed")'), 'true', 'its pin is on');
    eq(await js('document.activeElement.id'), 'llmSearch', 'focus back in the search box');
    eq(await js('document.querySelector("#llmSelect optgroup").label'), '📌 Your picks for Krea 2 RAW', 'first in the plain list too');
    await shot('picks-menu');
    // 📌 My picks narrows the menu to them, in any sort
    await choose('#llmSort', 'rating');
    eq(await text('#llmFilters [data-trait="picks"]'), '📌 My picks 1', 'a My picks filter, with a count');
    await click('#llmFilters [data-trait="picks"]');
    eq(await js('[...document.querySelectorAll("#llmList [role=option]")].map(o => o.dataset.id).join()'), 'mock/text-only', 'only the Brains kept for the model on Create');
    await click('#llmFilters [data-all]');
    await choose('#llmSort', 'smart');
    await press('Escape');

    // the top bar offers the pick while another Brain is in use: one click
    assert(await visible('#llmKept'), 'Your pick shows beside the Brain');
    assert((await js('document.querySelector("#llmKept").title')).includes('Your pick for Krea 2 RAW: Mock Text 7B'), 'and names it');
    await shot('picks-topbar');
    await click('#llmKept');
    await toastText('Brain: Mock Text 7B');
    eq(await value('#llmSelect'), 'mock/text-only', 'one click uses it');
    assert(!(await visible('#llmKept')), 'nothing to offer once it is in use');
    assert(await js('document.querySelector("#llmPick").classList.contains("kept")'), 'the Brain in use carries the pin');

    // picks belong to one model
    await pick('ltx-2-3');
    assert(!(await js('document.querySelector("#llmPick").classList.contains("kept")')) && !(await visible('#llmKept')), 'another model has its own picks');
    await click('#llmPick');
    assert(!(await groups()).some(g => g.startsWith('📌')), 'no picks group for a model with none');
    eq(await js('document.querySelector(\'#llmList [data-id="mock/text-only"] [data-keep]\').getAttribute("aria-pressed")'), 'false', 'and its pin is off there');
    await press('Escape');

    // the Brains page: a card lists the models its Brain is kept for, ✕ lets one go, a menu adds one
    await click('.tabs button[data-view="brains"]');
    await type('#brainSearch', '');
    await choose('#brainTarget', 'krea2-raw');
    await js('document.querySelector("#brainsNew").open = true');
    eq(await js('[...document.querySelectorAll(\'.brain[data-id="mock/text-only"] .pick-chip\')].map(c => c.firstChild.textContent).join()'), 'Krea 2 RAW', 'the card of a kept Brain names the model, once');
    eq(await count('.brain [data-act="keep"]:not(select)'), 0, 'no button that depends on the Best for menu');
    eq(await text('.brain[data-id="mock/thinker"] select[data-act="keep"] option:checked'), '📌 Keep for a model…', 'other cards offer a menu of models');
    eq(await js('document.querySelector(\'.brain[data-id="mock/thinker"] select[data-act="keep"]\').options[1].value'), 'krea2-raw', 'the model in Best for is the first in it');
    await choose('.brain[data-id="mock/thinker"] select[data-act="keep"]', 'krea2-raw');
    await toastText('📌 Mock Thinker 9B is your pick for Krea 2 RAW');
    eq(await keptFor('mock/thinker'), 'krea2-raw', 'saved');
    eq(await js('[...document.querySelectorAll("#brainList .brain")].slice(0, 2).map(b => b.dataset.id).join()'), 'mock/text-only,mock/thinker', 'your picks lead Best fit, after the Brain in use');
    await choose('.brain[data-id="mock/thinker"] select[data-act="keep"]', 'ltx-2-3');
    await toastText('📌 Mock Thinker 9B is your pick for LTX 2.3');
    eq(await js('[...document.querySelectorAll(\'.brain[data-id="mock/thinker"] .pick-chip\')].map(c => c.firstChild.textContent).join()'), 'Krea 2 RAW,LTX 2.3', 'one Brain, several models, all on one line');
    eq(await text('.brain[data-id="mock/thinker"] select[data-act="keep"] option:checked'), '＋ Another model…', 'and the menu adds more');
    assert(!(await js('[...document.querySelector(\'.brain[data-id="mock/thinker"] select[data-act="keep"]\').options].some(o => ["krea2-raw", "ltx-2-3"].includes(o.value))')), 'without the ones already kept');
    await js('document.querySelector(\'.brain[data-id="mock/text-only"]\').scrollIntoView({ block: "start" })');
    await shot('picks-brains');
    await click('#brainFilters [data-trait="picks"]');
    eq(await js('[...document.querySelectorAll("#brainsPane .brain")].map(b => b.dataset.id).sort().join()'), 'mock/text-only,mock/thinker', 'on Brains, My picks shows the Brains kept for any model');
    await click('#brainFilters [data-all]');
    await js('document.querySelector("#brainsNew").open = true');
    await choose('#brainTarget', 'ltx-2-3');
    eq(await js('[...document.querySelectorAll(\'.brain[data-id="mock/thinker"] .pick-chip\')].map(c => c.firstChild.textContent).join()'), 'Krea 2 RAW,LTX 2.3', 'the line is the same whatever Best for says');
    await click('.brain[data-id="mock/thinker"] [data-act="unkeep"][data-model="ltx-2-3"]');
    await toastText('Mock Thinker 9B is no longer your pick for LTX 2.3');
    eq(await keptFor('mock/thinker'), 'krea2-raw', '✕ on a chip lets that pick go');

    // two picks: the top bar opens the menu on them
    await click('.brain[data-id="mock/vision-8b"] button[data-act="use"]');
    await toastText('Brain: Mock Vision 8B');
    await click('.tabs button[data-view="create"]');
    await pick('krea2-raw');
    assert((await js('document.querySelector("#llmKept").title')).includes('You keep 2 Brains for Krea 2 RAW'), 'two picks: it says so');
    await click('#llmKept');
    assert(await visible('#llmMenu'), 'and opens the menu');
    eq(await js('(g => [g.nextElementSibling.dataset.id, g.nextElementSibling.nextElementSibling.dataset.id].sort().join())([...document.querySelectorAll("#llmList .grp")].find(g => g.textContent.startsWith("📌")))'), 'mock/text-only,mock/thinker', 'both picks lead it');

    // let them go
    await click('#llmList [data-id="mock/thinker"] [data-keep]');
    await toastText('Mock Thinker 9B is no longer your pick for Krea 2 RAW');
    await click('#llmList [data-id="mock/text-only"] [data-keep]');
    await toastText('Mock Text 7B is no longer your pick for Krea 2 RAW');
    eq(await keptFor('mock/text-only') + (await keptFor('mock/thinker')), '', 'nothing kept');
    assert(!(await groups()).some(g => g.startsWith('📌')), 'the group is gone');
    await press('Escape');
    assert(!(await visible('#llmKept')), 'and so is the top bar button');
  });

  await test('workflows: upload an API file, pick between two, export, delete', async () => {
    await click('.tabs button[data-view="models"]');
    await click('#modelList button[data-id="krea2-raw"]');
    await click('#addWorkflowBtn');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    await click('.wf-tabs button[data-value="upload"]');
    await setFiles('#wfFile', [apiWorkflowFile]);
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    eq(await value('#mapPrompt select'), '6|text', 'mapped from an API file too');
    assert(await js('document.querySelector(\'#samplerCtl .sp-field[data-key="3|cfg"] input\').disabled'), 'CFG 1 is locked');
    await click('#samplerCtl .sp-field[data-key="3|cfg"] .sp-unlock');
    assert(!(await js('document.querySelector(\'#samplerCtl .sp-field[data-key="3|cfg"] input\').disabled')), 'unlocks on request');
    await type('#wfName', 'Uploaded API flow');
    await click('#wfSave');
    await toastText('is ready');
    eq(await count('#wfList .wf-row'), 2, 'two workflows');
    await click('#wfList .wf-row:nth-child(2) [data-act="export"]');
    await waitFor('document.querySelector("#saveToDialog").open && !document.querySelector("#saveToHere").disabled', 'Export asks where to save');
    await click('#saveToClose'); // changed your mind: nothing saved, nothing claimed
    assert(!(await js('[...document.querySelectorAll(".toast, #toast")].some(t => t.textContent.includes("Workflow exported"))')), 'no word of an export');
    await click('#wfList .wf-row:nth-child(2) [data-act="delete"]');
    await click('#wfList .wf-row:nth-child(2) [data-act="delete"]');
    await waitFor('document.querySelectorAll("#wfList .wf-row").length === 1', 'deleted');
  });

  await test('notes and ratings: on a workflow and on a Brain, kept and shown where you pick them', async () => {
    await click('.tabs button[data-view="models"]');
    await click('#modelList button[data-id="krea2-raw"]');
    const row = '#wfList .wf-row:nth-child(1)';
    await choose(`${row} [data-act="rating"]`, '3');
    await toastText('Wow');
    await type(`${row} [data-note]`, 'great skin, slow');
    await js(`document.querySelector('${row} [data-note]').blur()`);
    await toastText('Note saved');
    await shot('workflow-note');
    await reloadPage();
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await openPanel('create-render');
    assert((await js('document.querySelector("#wfpSelect").selectedOptions[0].textContent')).startsWith('🤩 '), 'its face in the workflow menu');
    eq(await text('#wfpNote'), '📝 great skin, slow', 'and your note under it');
    const flow = await js(`fetch('/api/workflows').then(r => r.json()).then(l => l.find(f => f.modelId === 'krea2-raw'))`);
    eq(`${flow.rating}|${flow.note}`, '3|great skin, slow', 'kept with the workflow');
    const bad = await js(`fetch('/api/workflows/${flow.id}/about', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rating: 9 }) }).then(r => r.status)`);
    eq(bad, 400, 'no such rating');
    await js(`fetch('/api/workflows/${flow.id}/about', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rating: 0, note: '' }) })`);

    await click('.tabs button[data-view="brains"]');
    const card = '#brainsPane .brain[data-id="mock/vision-8b"]';
    await js(`(() => { const d = document.querySelector('${card}').closest('details'); if (d) d.open = true; })()`);
    await type(`${card} [data-note]`, 'vivid light');
    await js(`document.querySelector('${card} [data-note]').blur()`);
    await toastText('Note saved');
    await type('#brainSearch', 'vivid light');
    await waitFor(`!!document.querySelector('${card}') && document.querySelectorAll('#brainsPane .brain').length === 1`, 'search finds a Brain by your note');
    await shot('brain-note');
    await type('#brainSearch', '');
    await reloadPage();
    await click('.tabs button[data-view="create"]');
    await click('#llmPick');
    assert((await js('document.querySelector(\'#llmList [data-id="mock/vision-8b"] .llm-note\')?.textContent || ""')).includes('vivid light'), 'and the Brain menu shows it');
    await click('#llmPick');
    await js(`fetch('/api/brains', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'mock/vision-8b', note: '' }) })`);
    await reloadPage();
  });

  await test('create: pick, add, edit and delete workflows without leaving Create', async () => {
    const picked = () => js('document.querySelector("#wfpSelect").selectedOptions[0]?.textContent');
    const optionId = name => js(`[...document.querySelectorAll("#wfpSelect option")].find(o => o.textContent === ${q(name)})?.value`);
    const setupOpen = () => waitFor('document.querySelector("#wfDialog").open && !document.querySelector("#wfSetup").hidden', 'workflow setup open');
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await openPanel('create-render');
    assert(await visible('#wfpBox'), 'picker shown');
    eq(await count('#wfpSelect option'), 1, 'one workflow');
    eq(await picked(), 'Mock T2I', 'it is picked');
    assert((await text('#wfpSettings')).includes('dpmpp_2m'), 'its sampler settings are shown');
    assert((await text('#comfyState')).includes('ComfyUI ready'), 'ComfyUI status');

    await click('#wfpAdd');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    assert((await text('#wfDialogTitle')).includes('Krea 2 RAW'), 'adds to the model picked on Create');
    await click('.wf-tabs button[data-value="upload"]');
    await setFiles('#wfFile', [apiWorkflowFile]);
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    await type('#wfName', 'Turbo flow');
    await click('#wfSave');
    await toastText('is ready');
    assert(await js('document.querySelector("#view-create").classList.contains("active")'), 'still on Create');
    eq(await count('#wfpSelect option'), 2, 'two workflows');
    eq(await picked(), 'Turbo flow', 'the new one is picked');
    assert((await text('#wfpSettings')).includes('CFG 1 🔒'), 'its settings are shown');
    const mockId = await optionId('Mock T2I');
    const turboId = await optionId('Turbo flow');

    await type('#theme', 'a paper boat in a gutter stream');
    await click('#generateBtn');
    await genDone();
    await waitFor('!!document.querySelector(".take .rb-wf")', 'render bar');
    eq(await value('.take .rb-wf'), turboId, 'the take uses the picked workflow');
    await choose('#wfpSelect', mockId);
    eq(await value('.take .rb-wf'), mockId, 'the take follows the picker');
    assert((await text('.take .rb-settings')).includes('dpmpp_2m'), 'and so do its settings');
    await choose('.take .rb-wf', turboId);
    eq(await value('#wfpSelect'), mockId, 'a take can use a different workflow from Create');
    await choose('#wfpSelect', mockId);

    await click('#wfpEdit');
    await setupOpen();
    eq(await value('#wfName'), 'Mock T2I', 'editing the picked workflow');
    assert(await visible('#wfDelete'), 'delete offered while editing');
    await type('#samplerCtl .sp-field[data-key="3|steps"] input', '9');
    await shot('31-wf-edit-from-create');
    await click('#wfSave');
    await toastText('Workflow updated');
    await waitFor('document.querySelector("#wfpSettings").textContent.includes("9 steps")', 'picker shows the new steps');
    assert((await text('.take .rb-settings')).includes('9 steps'), 'the take shows them too');
    await click('#wfpSettings');
    await setupOpen();
    await waitFor('document.activeElement?.closest("#samplerCtl")', 'settings chips jump to the sampler'); // on the next frame
    await click('#wfClose');

    await choose('#wfpSelect', turboId);
    await click('#wfpEdit');
    await setupOpen();
    await click('#wfDelete');
    await click('#wfDelete');
    await toastText('Workflow removed');
    assert(!(await js('document.querySelector("#wfDialog").open')), 'dialog closed');
    eq(await count('#wfpSelect option'), 1, 'one left');
    eq(await value('.take .rb-wf'), mockId, 'the take falls back to the one left');

    await click('#renderStep .switch');
    assert(await js('document.querySelector("#wfpAuto").checked'), 'auto-render on');
    await toastText('Auto-render on');
    let before = comfy.prompts.length;
    await type('#theme', 'a red kite over the dunes');
    await click('#generateBtn');
    await genDone();
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered with no click', 10000);
    eq(comfy.prompts.length, before + 1, 'one render queued by itself');
    eq(comfy.prompts.at(-1).prompt['6'].inputs.text, await value('.take .prompt-text'), 'the new take was sent');
    // Renders per take sits under the switch: ×2 renders each new take twice, and the take's Render bar starts there.
    await openPanel('create-render');
    assert(await visible('#wfpRenders'), 'renders per take shows with a workflow, no chain needed');
    await click('#wfpRenders button[data-value="2"]');
    before = comfy.prompts.length;
    await click('#generateBtn');
    await genDone();
    await waitFor('document.querySelectorAll(".take .rtile img").length === 2 && !document.querySelector(".take .rtile.running")', 'two renders with no click', 12000);
    eq(comfy.prompts.length, before + 2, 'two renders queued by themselves');
    eq(await js('document.querySelector(".take .rb-count .active")?.dataset.value'), '2', 'the Render bar starts at ×2');
    await click('#wfpRenders button[data-value="1"]');
    await click('.take .rb-count button[data-value="1"]');
    before = comfy.prompts.length;
    await click('.take .refine input');
    await click('.take .chips button');
    await waitFor('document.querySelectorAll(".take .rtile img").length === 3 && !document.querySelector(".take .rtile.running")', 'refined take rendered too', 12000);
    eq(comfy.prompts.length, before + 1, 'refining renders again');
    await shot('32-auto-render', { full: true });
    await click('#renderStep .switch');
    assert(!(await js('document.querySelector("#wfpAuto").checked')), 'auto-render off again');

    await viewport(390, 844, true);
    await sleep(200);
    eq(await js('document.documentElement.scrollWidth - innerWidth'), 0, 'no sideways scroll on a phone');
    await shot('33-picker-phone', { full: true });
    await viewport(1440, 900);

    await click('.model-card[data-id="ltx-2-3"]');
    assert(await visible('#wfpEmpty'), 'a model with no workflows gets the add prompt');
    assert(!(await visible('#wfpBox')), 'and no picker');
    assert((await text('#wfpEmpty')).includes('videos'), 'video wording');
    await click('#wfpAddFirst');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    assert((await text('#wfDialogTitle')).includes('LTX'), 'adds to LTX');
    await click('#wfClose');
    await click('.model-card[data-id="krea2-raw"]');
  });

  await test('create: your own prompt, word for word, with no Brain', async () => {
    await click('.model-card[data-id="krea2-raw"]');
    assert(!(await js('document.querySelector("#manualMode").checked')), 'off by default');
    eq(await text('[data-panel="create-theme"] h2'), 'Your idea', 'the Brain writes from your idea');
    await setFiles('#imageInput', [fixture]);
    await waitFor('!document.querySelector(".dz-preview").hidden', 'image preview');
    assert(await visible('#roleBlock'), 'the Brain asks how to use the image');
    await click('.manual-row .switch');
    await toastText('Your own prompt');
    eq(await text('[data-panel="create-theme"] h2'), 'Your prompt', 'step 2 is your prompt now');
    assert(!(await visible('#roleBlock')) && !(await visible('#roleHint')), 'the image goes in as it is: no role to pick');
    assert(!(await visible('#surpriseBtn')) && !(await visible('#lengthField')) && !(await visible('#tempField')), 'the Brain\'s dials step aside');
    assert(!(await visible('#wfpAutoRow')) && !(await visible('#wfpRenders')), 'no auto-render switch: your own prompt always renders, Takes counts them');
    assert(!(await visible('#chainStep')), 'no chain: its steps are written by the Brain');
    eq(await text('#takesLabel'), 'Pictures', 'Variations becomes the number of finished outputs');
    await click('#varSeg button[data-value="2"]');
    eq(await text('#genLabel'), 'Make 2 images', 'the button says what it makes');
    const prompt = 'masterpiece, (red kite:1.3) over dunes, 35mm — keep EXACTLY as typed';
    await type('#theme', prompt);
    const calls = mockCalls();
    const before = comfy.prompts.length;
    await click('#generateBtn');
    await genDone();
    await waitFor('document.querySelectorAll(".take .rtile img").length === 2 && !document.querySelector(".take .rtile.running")', 'rendered twice with no click', 15000);
    eq(mockCalls(), calls, 'no Brain was asked');
    eq(await count('.take'), 1, 'one take');
    eq(await value('.take .prompt-text'), prompt, 'the take is your text');
    eq(comfy.prompts.length, before + 2, 'two renders');
    eq(comfy.prompts.at(-1).prompt['6'].inputs.text, prompt, 'ComfyUI got it word for word');
    assert((await text('#stageHead')).includes('your own prompt'), 'the stage says who wrote it');
    assert(!(await text('.take .meter')).includes('target'), 'no Brain length target to meet');
    eq(await text('.take .rb-count .active'), '×2', 'the take shows the renders it got');
    const entry = (await js('fetch("/api/history").then(r => r.json())'))[0];
    assert(entry.manual && entry.imageFile && !entry.llmModel, 'History keeps it as yours, with the image');
    await shot('33a-own-prompt', { full: true });

    await click('.manual-row .switch');
    await toastText('Brain writes the prompts again');
    assert(await js('!document.querySelector("#tempField").hidden') && await visible('#roleBlock') && !(await js('document.querySelector("#chainStep").hidden')), 'writing options are restored under More options, and image and chain controls return');
    eq(await text('#takesLabel'), 'Takes', 'prompt takes again');
    await click('#imageClear');
    await click('#varSeg button[data-value="1"]');
  });

  await test('create: a model with its one trained prompt (360 Orbit) renders your picture with it, no Brain', async () => {
    const fixed = JSON.parse(await fs.readFile(path.join(ROOT, 'playbooks', 'minimax-h3-orbit.json'), 'utf8')).fixedPrompt;
    if (!(await (await fetch(`${APP}/api/workflows`)).json()).some(f => f.modelId === 'minimax-h3-orbit')) {
      const prep = await (await fetch(`${APP}/api/workflows/prepare`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ starter: 'minimax-h3-orbit/orbit.json' }) })).json();
      await fetch(`${APP}/api/workflows`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modelId: 'minimax-h3-orbit', name: prep.name, source: prep.source, prompt: prep.prompt, mapping: prep.mapping, options: prep.options, models: prep.models }) });
      await goto(`${APP}/#create`);
    }
    await click('#taskChoices [data-task="animate"]');
    eq(await js('[...document.querySelectorAll("#targetSelect option")].map(o => o.value).sort().join()'), 'ltx-2-3,minimax-h3,minimax-h3-orbit', 'Model lists the models that animate a picture');
    await choose('#targetSelect', 'minimax-h3-orbit');
    eq(await text('#themeOpt'), 'not needed', 'nothing to write');
    assert((await js('document.querySelector("#theme").placeholder')).includes('Nothing to write'), 'and the idea box says why');
    assert(!(await visible('#surpriseBtn')), 'no Brain, so no surprise idea');
    eq(await text('#takesLabel'), 'Videos', 'how many videos of its one prompt');
    await click('#varSeg button[data-value="1"]');
    eq(await text('#genLabel'), 'Make video', 'the button says what it makes');
    await click('#generateBtn');
    await waitFor('!document.querySelector("#stageError").hidden', 'it asks for the picture');
    assert((await text('#stageError')).includes('Add a picture'), 'the picture is what it needs');
    await click('#stageError .x');
    await setFiles('#imageInput', [fixture]);
    await waitFor('!document.querySelector(".dz-preview").hidden', 'image preview');
    const calls = mockCalls();
    const before = comfy.prompts.length;
    await click('#generateBtn');
    await genDone();
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered with no click', 15000);
    await waitFor('fetch("/api/renders").then(r => r.json()).then(l => !l.length)', 'and the render is done');
    eq(mockCalls(), calls, 'no Brain was asked');
    eq(await value('.take .prompt-text'), fixed, 'the take is the prompt the LoRA was trained on');
    eq(comfy.prompts.length, before + 1, 'one render');
    const sent = comfy.prompts.at(-1).prompt;
    eq(sent['8'].inputs.prompt, fixed, 'ComfyUI got it word for word');
    assert(sent['5'].inputs.image.startsWith('prompt-maker_') && JSON.stringify(sent['8'].inputs.first_frame) === '["5",0]' && JSON.stringify(sent['8'].inputs.last_frame) === '["5",0]', 'your picture is the first and the last frame');
    assert((await text('#stageHead')).includes('MiniMax H3 360 Orbit\'s own prompt'), 'the stage says whose prompt it is');
    assert(!(await visible('.take .refine')) && (await text('.take .change')).includes('trained on'), 'nothing for a Brain to change, and the take says why');
    eq(sent['2'].inputs.lora_name, 'minimax_h3/minimax_h3_flf2v_lora_v1.safetensors', 'the orbit LoRA, found in its folder');
    const entry = (await js('fetch("/api/history").then(r => r.json())'))[0];
    assert(entry.manual && entry.fixed && !entry.llmModel && entry.imageFile, 'History keeps it as the model\'s prompt, with the picture');
    const refused = await fetch(`${APP}/api/refine`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: APP }, body: JSON.stringify({ historyId: entry.id, index: 0, instruction: 'make it spin faster' }) });
    eq(refused.status, 400, 'and the server won\'t rewrite it either');
    assert(!(await js('document.querySelector("#manualMode").checked')), '✍️ your own prompt stays off');
    await click('#imageClear');
  });

  await test('step 3: a workflow that takes many pictures shows one empty slot at a time; several picked at once fill the next ones', async () => {
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await openPanel('create-render');
    await click((await visible('#wfpAdd')) ? '#wfpAdd' : '#wfpAddFirst');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    await click('.wf-tabs button[data-value="upload"]');
    await setFiles('#wfFile', [manyPicFile]);
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    await type('#wfName', 'Mock many pics');
    await click('#wfSave');
    await toastText('is ready');
    await waitFor('!document.querySelector("#extraSlots").hidden', 'the extra slots show');
    eq(await count('#extraSlots .xslot'), 1, 'one empty slot, not four');
    assert((await text('#extraSlots .xslot-label')).includes('up to 5 pictures in all'), 'it says how many the workflow takes');
    await setFiles('#extraSlots .xslot input[type="file"]', [fixture, fixture, fixture]);
    await waitFor('document.querySelectorAll("#extraSlots .xslot.filled").length === 3', 'three pictures fill three slots');
    eq(await count('#extraSlots .xslot'), 4, 'and the next empty one shows');
    await click('#extraSlots .xslot[data-slot="0"] [data-act="clear"]');
    await waitFor('document.querySelectorAll("#extraSlots .xslot.filled").length === 2', 'one removed');
    eq(await js('[...document.querySelectorAll("#extraSlots .xslot")].map(x => x.classList.contains("filled") ? 1 : 0).join("")'), '110', 'the ones after it move up: no gap');
    await setFiles('#extraSlots .xslot[data-slot="2"] input[type="file"]', [fixture, fixture, fixture]);
    await toastText('left out');
    await waitFor('document.querySelectorAll("#extraSlots .xslot.filled").length === 4', 'all slots full');
    for (let n = 3; n >= 0; n--) { await click('#extraSlots .xslot[data-slot="0"] [data-act="clear"]'); await waitFor(`document.querySelectorAll("#extraSlots .xslot.filled").length === ${n}`, 'emptied'); }
    await click('#wfpEdit');
    await waitFor('document.querySelector("#wfDialog").open && !document.querySelector("#wfDelete").hidden', 'editing it');
    await click('#wfDelete');
    await click('#wfDelete');
    await waitFor('!document.querySelector("#wfDialog").open', 'deleted');
    await waitFor('document.querySelector("#extraSlots").hidden', 'slots gone with the workflow');
  });

  await test('step 3: a workflow with two picture slots grows a second slot; both go to the Brain and the render, an empty optional one is left out', async () => {
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await openPanel('create-render');
    await click((await visible('#wfpAdd')) ? '#wfpAdd' : '#wfpAddFirst');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    await click('.wf-tabs button[data-value="upload"]');
    await setFiles('#wfFile', [twoPicFile]);
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    eq(await value('#mapImage'), '11|image', 'the first Load Image is the picture');
    await type('#wfName', 'Mock 2 pics');
    await click('#wfSave');
    await toastText('is ready');
    await waitFor('!document.querySelector("#extraSlots").hidden', 'a second slot shows');
    eq(await count('#extraSlots .xslot'), 1, 'one extra slot');
    assert((await text('#extraSlots .xslot-label')).includes('Another picture') && (await text('#extraSlots .xslot-label')).includes('optional'), 'named by the node, optional');
    if (!(await visible('.dz-preview'))) { await setFiles('#imageInput', [fixture]); await waitFor('!document.querySelector(".dz-preview").hidden', 'first picture'); }
    await setFiles('#extraSlots .xslot input[type="file"]', [fixture]);
    await waitFor('document.querySelector("#extraSlots .xslot").classList.contains("filled")', 'the second picture is in');
    await toastText('Another picture added');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'two pictures together');
    await click('#generateBtn');
    await genDone();
    const sent = lastCall().messages.findLast(m => m.role === 'user' && Array.isArray(m.content));
    eq(sent.content.filter(p => p.type === 'image_url').length, 2, 'the Brain got both pictures');
    assert(sent.content.find(p => p.type === 'text').text.includes('MORE PICTURES') && sent.content.find(p => p.type === 'text').text.includes('Another picture'), 'and was told what the second is');
    let entry = JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8'))[0];
    eq(entry.theme, 'two pictures together', 'saved');
    assert(entry.images?.[0] && entry.imageSlots?.length === 2, 'with the second picture and the slots');
    const uploads = comfy.uploads.length;
    const before = comfy.prompts.length;
    await click('.take .rb-go');
    await waitFor('!document.querySelector(".take .rtile.running") && !!document.querySelector(".take .rtile img")', 'rendered', 15000);
    for (const t = Date.now(); comfy.prompts.length <= before && Date.now() - t < 5000;) await sleep(50);
    let p = comfy.prompts.at(-1).prompt;
    assert(comfy.uploads.length >= uploads + 2, 'both pictures uploaded');
    assert(p['11'].inputs.image.startsWith('prompt-maker_') && p['12'].inputs.image.startsWith('prompt-maker_') && p['13'], 'both slots filled in the workflow');
    // The optional slot emptied: the render leaves its node, and its helper, out.
    await click('#extraSlots .xslot [data-act="clear"]');
    await waitFor('!document.querySelector("#extraSlots .xslot").classList.contains("filled")', 'slot empty again');
    await click('#generateBtn');
    await genDone();
    entry = JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8'))[0];
    assert(!entry.images?.length, 'no extra picture saved');
    const before2 = comfy.prompts.length;
    await click('.take .rb-go');
    await waitFor('!document.querySelector(".take .rtile.running") && !!document.querySelector(".take .rtile img")', 'rendered again', 15000);
    for (const t = Date.now(); comfy.prompts.length <= before2 && Date.now() - t < 5000;) await sleep(50);
    p = comfy.prompts.at(-1).prompt;
    assert(p['11'] && !p['12'] && !p['13'], 'the empty slot and its helper are left out');
    // Tidy up: the workflow goes, the first picture too.
    await click('#wfpEdit');
    await waitFor('document.querySelector("#wfDialog").open && !document.querySelector("#wfDelete").hidden', 'editing it');
    await click('#wfDelete');
    await click('#wfDelete');
    await waitFor('!document.querySelector("#wfDialog").open', 'deleted');
    await waitFor('document.querySelector("#extraSlots").hidden', 'slots gone with the workflow');
    await click('#imageClear');
  });

  await test('chain: animate a still (first frame at full quality, linked both ways)', async () => {
    await click('.model-card[data-id="ltx-2-3"]');
    await click('#wfpAddFirst');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    await click('.wf-tabs button[data-value="upload"]');
    await setFiles('#wfFile', [i2vWorkflowFile]);
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    eq(await value('#mapImage'), '11|image', 'the Load Image node takes the frame');
    await type('#wfName', 'Mock I2V');
    await click('#wfSave');
    await toastText('is ready');
    assert((await text('#wfpWarn')).includes('needs an input image'), 'warns that this workflow wants a frame');

    await click('.model-card[data-id="krea2-raw"]');
    await type('#theme', 'a lighthouse keeper on the rocks');
    await click('#generateBtn');
    await genDone();
    const stillText = await value('.take .prompt-text');
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rcell .rt-next") && !document.querySelector(".take .rtile.running")', 'still rendered, with Animate', 10000);

    await click('.take .rcell .rt-next');
    await waitFor('document.querySelector(".model-card.active")?.dataset.id === "ltx-2-3" && !document.querySelector(".dz-preview").hidden && !document.querySelector("#dzSource").hidden', 'still loaded as the first frame');
    await toastText('Ready to animate');
    assert((await text('#dzSource')).startsWith('🔗 From Krea 2 RAW · take 1 · seed'), 'the image says where it came from');
    eq(await js('document.querySelector("#roleBlock .role.active")?.dataset.value'), 'animate', 'animate is picked');
    eq(await value('#theme'), '', 'the theme is free for the motion');
    assert(await visible('#themeUndo'), 'the still\'s theme can come back');
    assert((await js('document.querySelector("#theme").placeholder')).startsWith('What happens?'), 'the box asks what happens');
    assert(!(await visible('#wfpWarn')), 'the image-to-video workflow fits');
    await shot('34-animate-ready', { full: true });

    await type('#theme', 'the keeper raises a lantern');
    await click('#generateBtn');
    await genDone();
    const asked = JSON.stringify(mock.log.at(-1).messages);
    assert(asked.includes('PREVIOUS STEP') && asked.includes(stillText.slice(0, 60)), 'the LLM gets the still\'s prompt as context');
    assert((await text('#srcLink')).includes('from Krea 2 RAW · take 1'), 'results link back to the still');
    const entry = (await (await fetch(`${APP}/api/history`)).json()).find(e => e.theme === 'the keeper raises a lantern');
    eq(entry.source.text, stillText, 'the link keeps the still\'s prompt');
    assert(/\.png$/.test(entry.source.file), 'the link points at the original render');

    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'video rendered', 10000);
    eq(comfy.uploads.at(-1), `prompt-maker_${entry.source.file}`, 'ComfyUI got the original render, not the smaller copy');
    eq(comfy.prompts.at(-1).prompt['11'].inputs.image, `prompt-maker_${entry.source.file}`, 'and it went into the first-frame input');
    await shot('35-animated', { full: true });

    await click('#srcLink');
    await waitFor('document.querySelector("#theme").value === "a lighthouse keeper on the rocks"', 'back on the still');
    eq(await js('document.querySelector(".model-card.active")?.dataset.id'), 'krea2-raw', 'with its model');

    await click('.tabs button[data-view="history"]');
    await waitFor('document.querySelectorAll(".hcard").length > 0', 'cards');
    assert(await js('[...document.querySelectorAll(".hcard")].some(c => c.textContent.includes("the keeper raises a lantern") && c.querySelector(".hsrc")?.textContent.includes("from Krea 2 RAW"))'), 'History shows the link');
    await click('.tabs button[data-view="create"]');
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    assert(await visible('[data-lb="animate"]'), 'the lightbox offers Animate this');
    await press('Escape');
  });

  await test('workflows: edits made in ComfyUI are noticed and pulled in, setup kept', async () => {
    const setupOpen = () => waitFor('document.querySelector("#wfDialog").open && !document.querySelector("#wfSetup").hidden', 'workflow setup open');
    await click('.model-card[data-id="krea2-raw"]');
    eq(await js('document.querySelector("#wfpSelect").selectedOptions[0]?.textContent'), 'Mock T2I', 'the ComfyUI workflow is picked');
    assert(!(await visible('#wfpStale')), 'up to date at first');
    const id = await value('#wfpSelect');
    comfy.editSaved(w => { w.nodes.find(n => n.id === 7).widgets_values[0] = 'ugly, deformed'; return w; });
    await js('window.dispatchEvent(new Event("focus"))'); // coming back from the ComfyUI tab
    await waitFor('!document.querySelector("#wfpStale").hidden', 'noticed the edit made in ComfyUI');
    assert((await text('#wfpStale')).includes('was changed in ComfyUI'), 'says what happened');
    assert(await visible('.take .rb-stale'), 'the take\'s render bar says so too');
    await click('.tabs button[data-view="models"]');
    await click('#modelList button[data-id="krea2-raw"]');
    assert((await text('#wfList')).includes('changed in ComfyUI'), 'Models shows it too');
    await click('.tabs button[data-view="create"]');
    await shot('36-wf-changed');
    await click('#wfpStale button');
    await toastText('updated');
    assert(!(await visible('#wfpStale')), 'notice gone');
    const w = await (await fetch(`${APP}/api/workflows/${id}`)).json();
    eq(w.prompt['7'].inputs.text, 'ugly, deformed', 'the new version is in');
    eq(JSON.stringify(w.mapping.prompt), JSON.stringify([{ node: '6', input: 'text' }]), 'prompt spot kept');
    eq(w.overrides['3|steps'], 9, 'sampler tweaks kept');

    await type('#theme', 'a quiet harbor at dawn');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered', 10000);
    eq(comfy.prompts.at(-1).prompt['7'].inputs.text, 'ugly, deformed', 'ComfyUI got the updated workflow');
    eq(comfy.prompts.at(-1).prompt['3'].inputs.steps, 9, 'with your tweaks');

    // The prompt node got a new id in ComfyUI: that part of the setup can't be kept, so the setup opens for a check.
    comfy.editSaved(wf => {
      wf.nodes.find(n => n.id === 6).id = 16;
      wf.links.forEach(l => { if (l[1] === 6) l[1] = 16; if (l[3] === 6) l[3] = 16; });
      return wf;
    });
    await click('#wfpEdit');
    await setupOpen();
    eq(await text('#wfRefresh'), '↻ Update from ComfyUI', 'manual update offered');
    await click('#wfRefresh');
    await waitFor('!!document.querySelector("#wfWarnings .wf-note")', 'update note');
    assert((await text('#wfWarnings .wf-note')).includes('Couldn\'t keep where the prompt went'), 'explains what needs a check');
    eq(await value('#mapPrompt select'), '16|text', 'a new spot was picked for the prompt');
    await shot('37-wf-updated-review');
    await click('#wfSave');
    await toastText('Workflow updated');
    await click('#wfpEdit');
    await setupOpen();
    await click('#wfRefresh');
    await waitFor('document.querySelector("#wfWarnings .wf-note")?.textContent.includes("Already up to date")', 'nothing new');
    await click('#wfClose');
  });

  await test('chains: build one in Chains, pick the stills, continue to video', async () => {
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await click('#varSeg button[data-value="2"]');
    eq(await count('.chain-card'), 0, 'no Then steps yet');
    await click('#chainBox [data-act="add"]');
    eq(await count('.chain-card'), 1, 'a Then step');
    eq(await value('.chain-card [data-f="modelId"]'), 'ltx-2-3', 'a video model by default');
    eq(await value('.chain-card [data-f="use"]'), 'animate', 'the still becomes the first frame');
    eq(await js('document.querySelector(".chain-card [data-f=workflowId]").selectedOptions[0].textContent'), 'Mock I2V', 'an image-to-video workflow is picked');
    assert(await js('document.querySelector(\'.chain-gate button[data-gate="pick"]\').classList.contains("active")'), 'you pick by default');
    eq(await text('#genLabel'), 'Run all steps', 'the button describes the chain');
    eq(await text('#genCost'), '⛓ 2 stills → you pick → videos', 'it says what it will make');
    await click('.tabs [data-view="create"]');
    await openPanel('create-render');
    assert((await visible('#wfpRenders')) && !(await visible('#wfpAutoRow')), 'step 5 asks for renders per take instead');
    await type('.chain-card [data-f="direction"]', 'a calm sea');
    eq(await js('[document.querySelector(\'.chain-card [data-f="duration"]\').type, document.querySelector(\'.chain-card [data-f="duration"]\').min, document.querySelector(\'.chain-card [data-f="duration"]\').max].join()'), 'number,1,300', 'duration is a number box, like the one on Create');
    await js(`(() => { const r = document.querySelector('.chain-card [data-f="duration"]'); r.value = 7; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    assert((await text('.chain-card .cc-title small')).endsWith('7s'), 'and the step\'s summary too');
    await type('#theme', 'a lighthouse in a storm');
    await shot('38-chain-built', { full: true });
    const before = comfy.prompts.length;
    await click('#generateBtn');
    await waitFor('!document.querySelector("#runStrip").hidden', 'run strip');
    await waitFor('document.querySelectorAll(".take .rt-pick").length === 2', 'two stills to pick from', 20000);
    eq(comfy.prompts.length, before + 2, 'each take rendered once');
    assert((await text('#runStrip .rs-status')).includes('Pick'), 'waiting for you');
    assert(await js('document.querySelector(\'#runStrip [data-act="continue"]\').disabled'), 'nothing picked yet');
    await click('.take .rt-pick');
    eq(await text('#runStrip [data-act="continue"]'), 'Continue ▶ 1', 'one picked');
    await type('.chain-card [data-f="direction"]', 'the waves crash against the rocks'); // decided after seeing the stills
    await shot('39-chain-pick', { full: true });
    await click('#runStrip [data-act="continue"]');
    await waitFor('document.querySelectorAll("#runStrip .rs-step:last-child .rs-chip").length === 1', 'step 2 started', 15000);
    await waitFor('document.querySelector("#runStrip .rs-status")?.textContent.includes("Done")', 'chain done', 20000);
    await toastText('Chain done');
    eq(await js('document.querySelector(".model-card.active")?.dataset.id'), 'krea2-raw', 'the form still shows step 1');
    assert((await text('#stageHead')).includes('LTX 2.3') && (await text('#srcLink')).includes('from Krea 2 RAW'), 'the stage shows the video step, linked to its still');
    const asked = JSON.stringify(mock.log.at(-1).messages);
    assert(asked.includes('THEME: the waves crash against the rocks') && asked.includes('PREVIOUS STEP'), 'step 2 got the direction as changed while picking, and the still\'s prompt');
    const all = await (await fetch(`${APP}/api/history`)).json();
    const root = all.find(e => e.chain?.step === 0 && e.theme === 'a lighthouse in a storm');
    const child = all.find(e => e.chain?.runId === root.chain.runId && e.chain.step === 1);
    eq(root.chain.steps.length, 2, 'the run remembers its steps');
    eq(child.source.entryId, root.id, 'step 2 links to step 1');
    eq(child.duration, '7s', 'step 2 rendered at the slider\'s duration');
    eq(comfy.uploads.at(-1), `prompt-maker_${child.source.file}`, 'the original still went to ComfyUI');
    await shot('40-chain-done', { full: true });
    await click('.take .refine input');
    await click('.take .chips button');
    await waitFor('document.querySelector(".take .vlabel")?.textContent === "v2/2"', 'refined the video prompt');
    await click('#runStrip .rs-step:first-child .rs-chip');
    await waitFor('document.querySelector("#stageHead")?.textContent.includes("Krea 2 RAW")', 'step 1 back on stage');
    assert(await js('[...document.querySelectorAll(".take .rt-pick")].some(b => b.textContent.includes("Used"))'), 'the still that went on is marked');
    await click('#runStrip .rs-step:last-child .rs-chip');
    await waitFor('document.querySelector(".take .vlabel")?.textContent === "v2/2"', 'the run kept the refined version');
  });

  await test('chains: the Brain picks the best still, and only it goes on', async () => {
    await click('.chain-gate button[data-gate="brain"]');
    await click('#varSeg button[data-value="2"]');
    await click('#wfpRenders button[data-value="2"]');
    eq(await text('#genCost'), '⛓ 4 stills → 🧠 the best one → 1 video', 'four stills, one video');
    const before = comfy.prompts.length;
    await type('#theme', 'a hot air balloon at dawn');
    await click('#generateBtn');
    await toastText('the Brain picked take 1', 30000);
    await waitFor('document.querySelector("#runStrip .rs-status")?.textContent.includes("Done")', 'ran straight through', 30000);
    eq(comfy.prompts.length, before + 5, 'four stills and one video, no clicks');
    const all = await (await fetch(`${APP}/api/history`)).json();
    const root = all.find(e => e.chain?.step === 0 && e.theme === 'a hot air balloon at dawn');
    const kids = all.filter(e => e.chain?.runId === root.chain.runId && e.chain.step === 1);
    eq(kids.length, 1, 'one still went on');
    eq(kids[0].source.renderId, root.variations[0].renders[1].id, 'the one the Brain named (number 2 of 4)');
    await click('#wfpRenders button[data-value="1"]');
    await click('.chain-gate button[data-gate="pick"]');
    // ☐ Let AI choose sets every step's gate at once, and the default for steps added later.
    assert(!(await js('document.querySelector(\'#chainBox [data-act="brain-all"]\').checked')), 'Let AI choose is off while you pick');
    await click('#chainBox [data-act="brain-all"]');
    assert(await js('[...document.querySelectorAll(".chain-gate")].every(g => g.querySelector(\'[data-gate="brain"]\').classList.contains("active"))'), 'on: the AI picks at every step');
    eq(await js('JSON.parse(localStorage.getItem("pm.chain")).steps.every(st => st.gate === "brain")'), true, 'and it is kept with the chain');
    await click('#chainBox [data-act="brain-all"]');
    assert(await js('[...document.querySelectorAll(".chain-gate")].every(g => g.querySelector(\'[data-gate="pick"]\').classList.contains("active"))'), 'off: back to you picking');
  });

  await test('chains: auto runs straight through; save, reload, load, export, delete', async () => {
    await click('.chain-gate button[data-gate="auto"]');
    await click('#varSeg button[data-value="1"]');
    eq(await text('#genCost'), '⛓ 1 still → 1 video', 'auto goes the whole way');
    await click('#chainBox [data-act="save"]');
    await type('.chain-save input', 'My still to video');
    await press('Enter');
    await toastText('Saved the chain');
    eq(await js('document.querySelector(".cr-item.on button")?.textContent'), 'My still to video', 'listed and active');
    const before = comfy.prompts.length;
    await type('#theme', 'a fox in the snow');
    await click('#generateBtn');
    await waitFor('document.querySelector("#runStrip .rs-status")?.textContent.includes("Done")', 'ran straight through', 25000);
    eq(comfy.prompts.length, before + 2, 'one still and one video, no clicks');
    await goto(`${APP}/#create`);
    eq(await count('.chain-card'), 1, 'the chain being built survives a reload');
    eq(await text('#genLabel'), 'Run all steps', 'still a chain');
    await click('.chain-card [data-act="remove"]');
    eq(await count('.chain-card'), 0, 'step removed');
    eq(await text('#genLabel'), 'Write prompt', 'back to a single step');
    await click('.cr-item button[data-recipe="my-still-to-video"]');
    await toastText('is set up');
    eq(await count('.chain-card'), 1, 'loading the chain brings its step back');
    assert((await value('.chain-card [data-f="direction"]')).includes('waves'), 'with its settings');
    assert(await js('document.querySelector(\'.chain-gate button[data-gate="auto"]\').classList.contains("active")'), 'and its gate');
    assert(await visible('.cr-item button[data-recipe="still-to-video"]'), 'the starter chains are there too');
    await click('.cr-item.on [data-act="export"]');
    await waitFor('document.querySelector("#saveToDialog").open && !document.querySelector("#saveToHere").disabled', 'Export asks where to save');
    await click('#saveToHere');
    await toastText('1 saved to ');
    await click('.cr-item.on [data-act="delete-recipe"]');
    await click('.cr-item.on [data-act="delete-recipe"]');
    await toastText('Deleted the chain');
    assert(!(await js('!!document.querySelector(\'[data-recipe="my-still-to-video"]\')')), 'gone from the list');
    eq(await count('.chain-card'), 1, 'its steps stay in the form');
  });

  await test('chains: starter chains find your workflows; History reopens a run', async () => {
    await click('.cr-item button[data-recipe="still-to-video"]');
    eq(await count('.chain-card'), 1, 'one Then step');
    eq(await js('document.querySelector(".chain-card [data-f=workflowId]").selectedOptions[0]?.textContent'), 'Mock I2V', 'the starter chain found your image-to-video workflow');
    eq(await text('#genCost'), '⛓ 2 stills → you pick → videos', 'two stills, then you pick');
    await click('.tabs button[data-view="history"]');
    await waitFor('document.querySelectorAll(".hcard").length > 0', 'cards');
    const idx = await js('[...document.querySelectorAll(".hcard")].findIndex(c => c.textContent.includes("a lighthouse in a storm") && c.querySelector(".tag.chain")) + 1');
    assert(idx > 0, 'the run is in History, marked as a chain');
    await click(`.hcard:nth-of-type(${idx}) button.open`);
    await waitFor('!document.querySelector("#runStrip").hidden', 'run reopened');
    eq(await count('#runStrip .rs-step'), 2, 'both steps');
    eq(await count('#runStrip .rs-chip'), 2, 'the still and the video');
    eq(await value('#theme'), 'a lighthouse in a storm', 'the form gets step 1 back');
    assert(await js('[...document.querySelectorAll(".chain-card [data-f=direction]")].some(t => t.value.includes("waves"))'), 'and the chain as it ran');
    await click('#tabPipeline');
    assert(await visible('#runStrip [data-act="continue"]'), 'a finished run can still send another still on');
    await click('#resultsList .take:nth-of-type(2) .rt-pick');
    await click('#runStrip [data-act="continue"]');
    await waitFor('document.querySelectorAll("#runStrip .rs-step:last-child .rs-chip").length === 2 && document.querySelector("#runStrip .rs-status").textContent.includes("Done")', 'a second video from the other still', 20000);
    await click('#runStrip .rs-step:first-child .rs-chip');
    await waitFor('document.querySelectorAll(".take .rt-pick").length === 2 && [...document.querySelectorAll(".take .rt-pick")].every(b => b.textContent.includes("Used"))', 'both stills now marked as used');
    await viewport(390, 844, true);
    await sleep(200);
    eq(await js('document.documentElement.scrollWidth - innerWidth'), 0, 'no sideways scroll on a phone');
    await shot('41-chain-phone', { full: true });
    await viewport(1440, 900);
    await click('#runStrip [data-act="close"]');
    assert(!(await visible('#runStrip')), 'closed');
    while (await count('.chain-card')) await click('.chain-card [data-act="remove"]');
  });

  await test('LoRAs: the workflow\'s own and yours, from the model\'s folder, with strengths', async () => {
    await openPanel('create-render-adv');
    const lora = sel => `#wfpLoras ${sel}`;
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await click('#wfpAdd');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    await click('.wf-tabs button[data-value="upload"]');
    await setFiles('#wfFile', [loraWorkflowFile]);
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    await type('#wfName', 'Mock LoRA flow');
    await click('#wfSave');
    await toastText('is ready');
    eq(await js('document.querySelector("#wfpSelect").selectedOptions[0]?.textContent'), 'Mock LoRA flow', 'picked');
    eq(await count(lora('.lora-row')), 1, 'the workflow\'s own LoRA is listed');
    assert((await text(lora('.lora-row'))).includes('baked_in') && (await text(lora('.lora-row'))).includes('in workflow'), 'named, and marked as part of the workflow');
    eq(await value(lora('.lora-row .lr-num')), '0.50', 'at the workflow\'s strength');
    await type(lora('[data-key="20"] .lr-num'), '0.8');
    await press('Enter');
    await waitFor(`!!document.querySelector('${lora('[data-key="20"] .lr-reset')}')`, 'changed, with ↺ to go back');

    await click(lora('[data-act="lora-add"]'));
    await waitFor(`document.querySelectorAll('${lora('.lp-list button')}').length > 0`, 'the LoRA list');
    eq(await value(lora('.lp-folder')), 'krea2', 'the model\'s folder is picked for you');
    eq(await js(`[...document.querySelectorAll('${lora('.lp-list button')}')].map(b => b.dataset.lora).join(',')`), 'krea2/detail_slider.safetensors,krea2/film_grain.safetensors', 'only Krea LoRAs, minus the one already in');
    await type(lora('.lp-search'), 'grain');
    eq(await count(lora('.lp-list button')), 1, 'search narrows it');
    await click(lora('.lp-list button'));
    eq(await count(lora('.lora-row')), 2, 'added');
    eq(await js(`[document.querySelector('${lora('.lr-range')}').min, document.querySelector('${lora('.lr-range')}').max].join()`), '-5,5', 'the slider spans −5 to 5');
    await type(lora('[data-key="+0"] .lr-num'), '100');
    await press('Enter');
    await waitFor(`fetch('/api/workflows').then(r => r.json()).then(l => l.find(w => w.id === ${q(await value('#wfpSelect'))})?.loras.added[0]?.strength === 100)`, 'a typed 100 is kept as 100');
    eq(`${await value(lora('[data-key="+0"] .lr-num'))}|${await value(lora('[data-key="+0"] .lr-range'))}`, '100.00|5', 'the box shows it, the slider sits at its end');
    await type(lora('[data-key="+0"] .lr-num'), '-0.5');
    await press('Enter');
    await waitFor('document.querySelector("#wfpSettings").textContent.includes("2 LoRAs")', 'the chips count them');
    await js('document.querySelector("#wfpLoras").scrollIntoView({ block: "center" })');
    await shot('42-loras');

    await type('#theme', 'a portrait in window light');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered', 10000);
    let p = comfy.prompts.at(-1).prompt;
    eq(p['20'].inputs.strength_model, 0.8, 'the workflow\'s LoRA re-weighted');
    eq(p.pm_lora_1?.inputs.lora_name, 'krea2/film_grain.safetensors', 'yours went in');
    eq(p.pm_lora_1.inputs.strength_model, -0.5, 'at your strength');
    eq(JSON.stringify(p.pm_lora_1.inputs.model), '["4",0]', 'right after the model loader');
    eq(JSON.stringify(p['20'].inputs.model), '["pm_lora_1",0]', 'feeding the rest of the chain');
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    assert((await text('#lbInfo')).includes('baked_in 0.80, film_grain -0.50'), 'the lightbox lists the LoRAs it used');
    await press('Escape');

    await click(lora('[data-key="20"] .switch'));
    await waitFor(`document.querySelector('${lora('[data-key="20"]')}').classList.contains('off')`, 'switched off');
    const id = await value('#wfpSelect');
    await waitFor(`fetch('/api/workflows').then(r => r.json()).then(l => l.find(w => w.id === ${q(id)})?.loras.tweaks['20']?.on === false)`, 'saved');
    await click('.take .rb-go');
    await waitFor('document.querySelectorAll(".take .rtile img").length === 2 && !document.querySelector(".take .rtile.running")', 'rendered again', 10000);
    p = comfy.prompts.at(-1).prompt;
    assert(!p['20'], 'switched off: left out of the render entirely');
    eq(JSON.stringify(p['3'].inputs.model), '["pm_lora_1",0]', 'the sampler gets your LoRA straight');

    await goto(`${APP}/#create`);
    eq(await count(lora('.lora-row')), 2, 'kept after a reload');
    assert(await js(`document.querySelector('${lora('[data-key="20"]')}').classList.contains('off')`), 'still off');
    await click('.model-card[data-id="ltx-2-3"]');
    await click(lora('[data-act="lora-add"]'));
    await waitFor(`document.querySelectorAll('${lora('.lp-list button')}').length > 0`, 'the LTX list');
    eq(await value(lora('.lp-folder')), 'LTX_2.3', 'LTX gets its own folder');
    eq(await js(`[...document.querySelectorAll('${lora('.lp-list button')}')].map(b => b.dataset.lora).join(',')`), 'LTX_2.3/motion_boost.safetensors', 'and only its LoRAs');
    await press('Escape');
    await click('.model-card[data-id="krea2-raw"]');
  });

  await test('LoRAs: a newer version in the folder is offered, one click swaps it; a missing one offers the version you have', async () => {
    const lora = sel => `#wfpLoras ${sel}`;
    const loras = OBJECT_INFO.LoraLoaderModelOnly.input.required.lora_name[0];
    const id = await value('#wfpSelect');
    const flowOf = () => js(`fetch('/api/workflows').then(r => r.json()).then(l => l.find(w => w.id === ${q(id)}).loras)`);
    const before = await flowOf();
    loras.push('krea2/baked_in_v2.safetensors', 'krea2/baked_in_v3.safetensors', 'krea2/film_grain-000800.safetensors');
    try {
      await goto(`${APP}/#create`);
      await openPanel('create-render-adv');
      await waitFor(`!!document.querySelector('${lora('[data-key="20"] .lr-newer')}')`, 'the newest version is offered');
      eq(await text(lora('[data-key="20"] .lr-newer')), '🆕 v3', 'the newest, not just any newer one');
      assert(!(await js(`document.querySelector('${lora('[data-key="+0"] .lr-newer')}')`)), 'a training step is no version of a LoRA without one');
      const h = await js(`document.querySelector('${lora('[data-key="20"]')}').offsetHeight`);
      await click(lora('[data-key="20"] .lr-newer'));
      await toastText('Now using baked_in_v3');
      assert((await text(lora('[data-key="20"] .lr-name'))).includes('baked_in_v3') && (await text(lora('[data-key="20"] .lr-name'))).includes('in place of baked_in'), 'it says what it replaced');
      eq(await js(`document.querySelector('${lora('[data-key="20"]')}').offsetHeight`), h, 'the row keeps its height');
      await waitFor(`fetch('/api/workflows').then(r => r.json()).then(l => l.find(w => w.id === ${q(id)}).loras.tweaks['20']?.name === 'krea2/baked_in_v3.safetensors')`, 'saved on the workflow');
      eq((await flowOf()).tweaks['20'].strength, before.tweaks['20'].strength, 'same strength');
      if (await js(`document.querySelector('${lora('[data-key="20"]')}').classList.contains('off')`)) await click(lora('[data-key="20"] .switch'));
      if (!(await js('!!document.querySelector(".take .rb-go")'))) {
        await type('#theme', 'a portrait in window light');
        await click('#generateBtn');
        await genDone();
      }
      const v3file = path.join(comfyRoot, 'models/loras/krea2/baked_in_v3.safetensors');
      await fs.writeFile(v3file, 'aaa');
      await click('.take .rb-go');
      await waitFor('!document.querySelector(".take .rtile.running")', 'rendered', 10000);
      eq(comfy.prompts.at(-1).prompt['20'].inputs.lora_name, 'krea2/baked_in_v3.safetensors', 'the render loads the new file');
      // A LoRA switched in step ⑤ shows in an open take's ⚙ at once; one the take changed itself stays as the take has it.
      await click('.take .rb-tune');
      await waitFor('!!document.querySelector(\'.take .rb-panel .rb-lora[data-key="20"]:not(.off)\')', 'the take shows it on');
      await click(lora('[data-key="20"] .switch'));
      await waitFor('!!document.querySelector(\'.take .rb-panel .rb-lora[data-key="20"].off\')', 'switched off in step ⑤: off in the take too');
      await click(lora('[data-key="20"] .switch'));
      await waitFor('!!document.querySelector(\'.take .rb-panel .rb-lora[data-key="20"]:not(.off)\')', 'and on again');
      await click('.take .rb-panel .rb-lora[data-key="20"] .switch');
      await click(lora('[data-key="20"] .switch'));
      await click(lora('[data-key="20"] .switch'));
      await sleep(500);
      assert(await js('!!document.querySelector(\'.take .rb-panel .rb-lora[data-key="20"].off\')'), 'the take\'s own choice stays');
      await click('.take .rb-panel .rb-same');
      await click('.take .rb-tune');

      // The render remembers the file it used; replaced under the same name, the lightbox says so.
      const made = (await (await fetch(`${APP}/api/history`)).json()).flatMap(e => e.variations.flatMap(v => v.renders || [])).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
      eq(made.loras.find(l => l.name === 'krea2/baked_in_v3.safetensors')?.file?.size, 3, 'the file it used is recorded');
      // A ComfyUI on another computer: its model list says the same (also for a file named without its subfolder).
      const remote = await comfyLib.loraFilesOverApi(`http://127.0.0.1:${COMFY_PORT}`, ['krea2/baked_in_v3.safetensors', 'baked_in_v3.safetensors', 'krea2/nope.safetensors']);
      eq(`${remote['krea2/baked_in_v3.safetensors']?.size}|${remote['baked_in_v3.safetensors']?.size}|${remote['krea2/nope.safetensors']}`, '3|3|undefined', 'ComfyUI\'s model list gives sizes too');
      assert(Math.abs(remote['krea2/baked_in_v3.safetensors'].mtime - made.loras.find(l => l.name === 'krea2/baked_in_v3.safetensors').file.mtime) <= 1000, 'and the same date');
      await fs.writeFile(v3file, 'bbbbbb');
      await click('.take .rtile');
      await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
      await waitFor('document.querySelector("#lbInfo").textContent.includes("baked_in_v3 0.80 ⚠️ file changed since")', 'the replaced file is flagged');
      await press('Escape');

      // A file that's gone: the notice offers the version you have.
      await js(`fetch('/api/workflows/${id}', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ loras: { tweaks: { 20: { on: true, strength: 0.8, name: 'krea2/baked_in_v9.safetensors' } }, added: ${JSON.stringify(before.added)} } }) })`);
      await goto(`${APP}/#create`);
      await openPanel('create-render-adv');
      await waitFor('!!document.querySelector("#wfpModels [data-act=mm-swap]")', 'the missing LoRA offers another version', 10000);
      eq(await text('#wfpModels [data-act=mm-swap]'), 'Use v3', 'the newest one you have');
      await click('#wfpModels [data-act=mm-swap]');
      await waitFor('document.querySelector("#wfpModels").hidden', 'nothing missing any more', 10000);
      eq((await flowOf()).tweaks['20'].name, 'krea2/baked_in_v3.safetensors', 'swapped');

      // The assistant swaps versions too.
      await click(lora('[data-key="20"] .lr-reset'));
      await waitFor(`!!document.querySelector('${lora('[data-key="20"] .lr-newer')}')`, 'back to the workflow\'s file');
      await click('#askBtn');
      await type('#asInput', 'use the newest baked_in');
      await press('Enter');
      await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
      const said = await js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""');
      assert(said.includes('baked_in_v3 in place of baked_in'), `the assistant swaps it: ${said}`);
      eq((await flowOf()).tweaks['20'].name, 'krea2/baked_in_v3.safetensors', 'saved');
      await click('#asClear');
      await click('#asClear');
      await click('#asClose');

      // ↺ goes back to the workflow's own file; ✕ keeps it for good.
      await click(lora('[data-key="20"] .lr-reset'));
      await waitFor(`!!document.querySelector('${lora('[data-key="20"] .lr-newer')}')`, 'offered again');
      await click(lora('[data-key="20"] .lr-newer-skip'));
      assert(!(await js(`document.querySelector('${lora('[data-key="20"] .lr-newer')}')`)), 'not offered after ✕');
      await goto(`${APP}/#create`);
      await openPanel('create-render-adv');
      await waitFor(`document.querySelectorAll('${lora('.lora-row')}').length === 2`, 'reloaded');
      await sleep(500);
      assert(!(await js(`document.querySelector('${lora('[data-key="20"] .lr-newer')}')`)), 'still not offered after a reload');
    } finally {
      loras.splice(loras.indexOf('krea2/baked_in_v2.safetensors'), 3);
      await fs.rm(path.join(comfyRoot, 'models/loras/krea2/baked_in_v3.safetensors'), { force: true });
      await js(`fetch('/api/workflows/${id}', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ loras: ${JSON.stringify({ tweaks: before.tweaks, added: before.added })} }) })`);
      await goto(`${APP}/#create`);
    }
  });

  await test('LoRAs: ⬇ Get more lists Civitai\'s for the model and puts them in its folder; a newer version offers Replace mine or Keep both', async () => {
    const lora = sel => `#wfpLoras ${sel}`;
    const dir = path.join(comfyRoot, 'models/loras/krea2');
    const names = () => js('[...document.querySelectorAll("#loraDlg .ld-card .ld-name")].map(b => b.textContent).join(",")');
    const act = version => `#loraDlg .ld-act[data-version="${version}"]`;
    const mine = file => `#loraDlg [data-ld-act="mine"][data-file="krea2/${file}"]`;
    const same = async (file, version) => (await fs.readFile(path.join(dir, file)).catch(() => Buffer.alloc(0))).equals(civitaiBytes(version));
    const id = await value('#wfpSelect');
    const before = await js(`fetch('/api/workflows').then(r => r.json()).then(l => l.find(w => w.id === ${q(id)}).loras)`);
    try {
      await goto(`${APP}/#create`);
      await openPanel('create-render-adv');
      await click(lora('[data-act="lora-get"]'));
      await waitFor('document.querySelector("#loraDlg").open && document.querySelectorAll("#loraDlg .ld-card").length > 0', 'Civitai\'s LoRAs');
      assert((await text('#loraDlgTitle')).includes('Krea 2 RAW'), 'the dialog names the model');
      eq(await names(), 'Film Grain Pro,Members Only Look,After Dark', 'only the ones made for this model (Krea 2 and Krea 2 Turbo), not LTX\'s');
      // A click on one opens it inside the app: what its maker wrote, as plain text, and its versions.
      await js('document.querySelector("#loraDlg .ld-card .ld-thumb").click()');
      await waitFor('document.querySelector("#loraDlg .ld-d-head h3")?.textContent === "Film Grain Pro"', 'its own screen, in the dialog');
      const about = await text('#loraDlg .ld-detail');
      assert(about.includes('Adds fine film grain & soft halation.') && about.includes('• Works best at strength 0.6') && !about.includes('pwned') && !(await js('window.pwned')), `its maker's words, as text: ${about}`);
      eq(await js('document.querySelectorAll("#loraDlg .ld-version option").length'), 2, 'both versions to pick from');
      assert(await js('Boolean(document.querySelector("#loraDlg .ld-detail [data-act=\'ld-get\']"))'), 'and ⬇ Get right there');
      await click('#loraDlg [data-act="ld-back"]');
      await waitFor('document.querySelectorAll("#loraDlg .ld-card").length === 3', 'back to the list');
      await waitFor('document.querySelector("#loraDlg .ld-card img")?.naturalWidth > 0', 'a preview, loaded through Prompt Maker');
      assert((await js('document.querySelector("#loraDlg .ld-card img").getAttribute("src")')).startsWith('/api/loras/image?'), 'the page loads nothing from elsewhere');
      assert((await text('#loraDlg .ld-card')).includes('by grainmaker') && (await text('#loraDlg .ld-card')).includes('v2.0') && (await text('#loraDlg .ld-card')).includes('Its words: grainy film'), `maker, version and its words: ${await text('#loraDlg .ld-card')}`);
      assert((await text(act(1012))).includes('⬇ Get'), 'one click to get it');
      await shot('42b-lora-get-more');

      await click('#loraDlg .ld-more summary');
      assert((await text('#loraDlg .ld-more-body')).includes('models/loras/krea2') && (await text('#loraDlg .ld-base')).includes('Krea 2, Krea 2 Turbo (chosen for you)'), 'the ⚙ says what was matched and where they go');
      await click('#loraDlg .ld-adult');
      await waitFor('document.querySelectorAll("#loraDlg .ld-card").length === 2', 'adult LoRAs hidden on request');
      await click('#loraDlg .ld-adult');
      await waitFor('document.querySelectorAll("#loraDlg .ld-card").length === 3', 'and shown again (the default)');
      await click('#loraDlg .ld-more summary');
      await type('#loraDlg .ld-q', 'members');
      await waitFor('document.querySelectorAll("#loraDlg .ld-card").length === 1', 'search narrows it');

      // Its maker asks for an account: the key goes in once, then it downloads like the rest.
      assert((await text('#ldCivitai')).includes('Many makers let only signed-in Civitai accounts download'), 'not connected: a short note up front');
      await click(`${act(1021)} [data-act="ld-get"]`);
      await waitFor(`document.querySelector('${act(1021)} .mm-none')?.textContent.includes('only signed-in accounts') && document.querySelector('${act(1021)} [data-act="ld-key-on"]')`, 'it says an account is needed, with Connect Civitai on the card');
      await waitFor('document.querySelector("#ldCivitai").textContent.includes("Connect your free account once")', 'and the note at the top says so too');
      await click(`${act(1021)} [data-act="ld-key-on"]`);
      await type('#ldKey', 'not_the_right_key_at_all');
      await click('#ldCivitai [data-act="ld-key-save"]');
      await waitFor('document.querySelector("#ldCivitai .ld-key-err")?.textContent.includes("didn\'t accept")', 'a wrong key is refused');
      await type('#ldKey', CIVITAI_KEY);
      await click('#ldCivitai [data-act="ld-key-save"]');
      await waitFor('document.querySelector("#ldCivitai").textContent.includes("connected as tester")', 'connected');
      // One sold for Buzz: it says so, links its page on Civitai to unlock it, and says so again when Civitai refuses.
      await type('#loraDlg .ld-q', 'after');
      await waitFor(`document.querySelector('${act(1031)}')?.textContent.includes('asks for Buzz')`, 'a paid LoRA says it asks for Buzz', 10000);
      assert(await js(`Boolean(document.querySelector('${act(1031)} a[href*="/models/103"][target="_blank"]'))`), 'with 💎 Unlock on Civitai, to its page');
      await click(`${act(1031)} [data-act="ld-get"]`);
      await waitFor(`document.querySelector('${act(1031)}')?.textContent.includes("hasn't unlocked this one yet")`, 'not unlocked: it says so', 10000);
      await type('#loraDlg .ld-q', 'members');
      await waitFor('document.querySelectorAll("#loraDlg .ld-card").length === 1', 'back to the members-only one');
      await waitFor(`document.querySelector('${act(1021)} .mm-ok')?.textContent.includes('Here')`, 'the refused one is fetched again on its own, and downloaded', 10000);
      assert(await same('Members Only _Look_ e.safetensors', 1021), 'in the model\'s folder, under a name ComfyUI can load');
      await click(`${act(1021)} [data-act="ld-use"]`);
      await waitFor(`fetch('/api/workflows').then(r => r.json()).then(l => l.find(w => w.id === ${q(id)}).loras.added.some(a => a.name === 'krea2/Members Only _Look_ e.safetensors' && a.strength === 1))`, '＋ Use it adds it to the workflow at strength 1');
      assert((await text(act(1021))).includes('In this workflow'), 'and says so');

      // A LoRA added by hand (an older version of Film Grain Pro) is recognised by what's in it, and its newer version offered.
      await fs.writeFile(path.join(dir, 'hand_added.safetensors'), civitaiBytes(1011));
      await click('#loraDlg [data-ld-tab="mine"]');
      await click('#loraDlg [data-act="ld-check"]');
      await waitFor(`document.querySelector('${mine('hand_added.safetensors')} .ld-new')?.textContent.includes('v2.0 is out')`, 'the newer version is offered');
      assert((await text('#ldList')).includes('Film Grain Pro') && (await text('#ldList')).includes('v1.0'), 'it says what the file is');
      assert((await text(mine('Members Only _Look_ e.safetensors'))).includes('Newest'), 'the one just downloaded is the newest');
      await waitFor(`document.querySelector('${lora('.lora-updates')}')?.textContent.includes('1 update')`, 'Fine-tune → Rendering says an update is out');
      await click(`${mine('hand_added.safetensors')} [data-act="ld-both"]`);
      await waitFor(`document.querySelector('${mine('hand_added.safetensors')}')?.textContent.includes('Keeping yours')`, 'Keep both: the old one stays and stops offering it');
      assert(await same('film_grain_pro.safetensors', 1012) && await same('hand_added.safetensors', 1011), 'the new version sits next to the old one');
      await click(`${mine('hand_added.safetensors')} [data-act="ld-skip"]`);
      await waitFor(`!!document.querySelector('${mine('hand_added.safetensors')} [data-act="ld-replace"]')`, 'offered again on request');
      await click(`${mine('hand_added.safetensors')} [data-act="ld-replace"]`);
      await waitFor(`document.querySelector('${mine('hand_added.safetensors')}')?.textContent.includes('Newest')`, 'Replace mine: it is the newest now');
      assert(await same('hand_added.safetensors', 1012), 'the new version took the old file\'s place, under its name');
      assert(!(await js(`!!document.querySelector('${lora('.lora-updates')}')`)), 'no update left to offer');
      await shot('42c-lora-yours');

      // 🗑 on one of yours takes the file off the disk, after the same question as for a model file.
      const spare = path.join(comfyRoot, 'models', 'loras', 'krea2', 'spare_look.safetensors');
      await fs.writeFile(spare, Buffer.alloc(1_500_000, 3));
      await click('#loraDlg [data-act="ld-check"]');
      await waitFor(`!!document.querySelector('${mine('spare_look.safetensors')}')?.parentElement.querySelector('[data-act="ld-del"]')`, 'the new file is listed, with 🗑', 10000);
      assert(await js(`document.querySelector('${mine('spare_look.safetensors')}').parentElement.querySelector(".mf-size").textContent.includes("MB")`), 'and what it takes on the disk');
      assert(/in models\/loras\/krea2 · \d/.test(await text('#loraDlg .ld-mine-sum')), `the folder's total too: ${await text('#loraDlg .ld-mine-sum')}`);
      await js(`document.querySelector('${mine('spare_look.safetensors')}').parentElement.querySelector('[data-act="ld-del"]').click()`);
      await waitFor('document.querySelector("#modelDeleteDlg").open', 'it asks first');
      assert((await text('#mdList')).includes('spare_look') && (await text('#mdList')).includes("you'd have to find it yourself"), `what goes, and that nothing here can bring it back: ${await text('#mdList')}`);
      await click('#mdGo');
      await toastText('Deleted spare_look.safetensors');
      assert(!(await fileExists(spare)), 'gone from the LoRA folder');
      await waitFor(`!document.querySelector('${mine('spare_look.safetensors')}')`, 'and from the list', 10000);
      assert(await same('hand_added.safetensors', 1012), 'the others are untouched');

      await click('#loraDlg [data-ld-tab="find"]');
      await type('#loraDlg .ld-q', 'grain');
      await waitFor(`document.querySelector('${act(1012)} .mm-ok')?.textContent.includes('Here')`, 'Find more marks the ones already here');
      await click('#ldClose');
      await click(lora('[data-act="lora-add"]'));
      await waitFor(`[...document.querySelectorAll('${lora('.lp-list button')}')].some(b => b.dataset.lora === 'krea2/film_grain_pro.safetensors')`, '＋ Add LoRA lists what was downloaded');
      await click(lora('[data-act="lora-add"]'));
    } finally {
      for (const f of ['Members Only _Look_ e.safetensors', 'hand_added.safetensors', 'film_grain_pro.safetensors']) await fs.rm(path.join(dir, f), { force: true });
      await js(`fetch('/api/loras/civitai', { method: 'DELETE' })`);
      await js(`fetch('/api/workflows/${id}', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ loras: ${JSON.stringify({ tweaks: before.tweaks, added: before.added })} }) })`);
      await goto(`${APP}/#create`);
    }
  });

  await test('queue: line up Generates while one cooks; each keeps its setup; Stop, ✕, hold and carry on', async () => {
    const lora = sel => `#wfpLoras ${sel}`;
    const setGrain = async v => { await type(lora('[data-key="+0"] .lr-num'), v); await press('Enter'); };
    const comfyCount = async (n, label) => {
      for (const t = Date.now(); comfy.prompts.length < n;) {
        if (Date.now() - t > 15000) throw new Error(`Timed out waiting for ${label}`);
        await sleep(50);
      }
    };
    await openPanel('create-render');
    await openPanel('create-render-adv');
    await click('#varSeg button[data-value="1"]');
    if (!(await js('document.querySelector("#wfpAuto").checked'))) await click('#wfpAutoRow');
    assert(await js('document.querySelector("#wfpAuto").checked'), 'auto-render on');

    await setGrain('0.3');
    await type('#theme', 'SLOWTEST first in line');
    const before = comfy.prompts.length;
    await click('#generateBtn');
    await waitFor('document.querySelector("#generateBtn").classList.contains("cooking")', 'cooking');
    assert(!(await js('document.querySelector("#generateBtn").disabled')), 'the button stays live while it cooks');
    eq(await text('#genLabel'), 'Line up another', 'and says it lines the next one up');
    assert(!(await visible('#lineBox')), 'nothing in line yet');

    // Queued with its own setup: a different LoRA strength and theme.
    await setGrain('0.9');
    await type('#theme', 'a queued harbor');
    await click('#generateBtn');
    await toastText('In line');
    assert((await text('#genCost')).includes('1 waiting'), 'the button counts the line');
    eq(await count('#lineList li'), 1, 'one waiting');
    assert((await text('#lineList li')).includes('a queued harbor'), 'listed by its theme');
    assert((await text('#lineList li')).includes('Krea 2 RAW'), 'and what it is');

    // Ctrl+Enter queues too; pressing it twice on the same form queues it once.
    await type('#theme', 'FAILTEST queued');
    await press('Enter', { ctrl: true });
    await press('Enter', { ctrl: true });
    await waitFor('document.querySelectorAll("#lineList li").length === 2', 'the second in line');
    await sleep(300);
    eq(await count('#lineList li'), 2, 'a double press queues it once');
    await type('#theme', 'a queued lighthouse');
    await press('Enter', { ctrl: true });
    await waitFor('document.querySelectorAll("#lineList li").length === 3', 'the third in line');

    // ✕ takes one out; ↶ Undo puts it back where it was.
    await click('#lineList li:nth-child(2) .ln-del');
    eq(await count('#lineList li'), 2, 'taken out');
    await click('#toast .toast-act');
    await waitFor('document.querySelectorAll("#lineList li").length === 3', 'put back');
    assert((await text('#lineList li:nth-child(2)')).includes('FAILTEST'), 'in its old place');

    await click('#queueClear');
    await click('#queueClear');
    assert(await js('document.querySelector("#lineBox").hidden'), 'Clear hides the emptied queue');
    assert(!(await text('#genCost')).includes('waiting'), 'no queued work remains');
    await click('#toast .toast-act');
    await waitFor('document.querySelectorAll("#lineList li").length === 3', 'undo restores the whole queue');

    // Setting up the next one doesn't touch those waiting.
    await setGrain('0.1');
    await type('#theme', 'typed after queueing');
    await shot('queue');

    // ■ Stop stops only the one cooking; the line carries on.
    await click('#stopBtn');
    await toastText('3 more in line');
    await comfyCount(before + 1, 'the harbor render');
    let p = comfy.prompts.at(-1).prompt;
    assert(p['6'].inputs.text.includes('a queued harbor'), 'the queued theme was written and rendered');
    eq(p.pm_lora_1?.inputs.strength_model, 0.9, 'with the LoRA strength it was queued with, not today\'s');

    // A failure puts the line on hold, so the rest don't fail the same way.
    await waitFor('document.querySelector("#lineBox").classList.contains("held")', 'on hold after the failure', 15000);
    assert((await text('#lineHead')).includes('On hold'), 'says so');
    eq(await count('#lineList li'), 1, 'the last one still waiting');
    assert((await text('#stageError')).length > 0, 'the reason is on the stage');
    await click('#lineGo');
    await waitFor('document.querySelector("#lineBox").hidden', 'line empty', 15000);
    await genDone();
    await comfyCount(before + 2, 'the lighthouse render');
    p = comfy.prompts.at(-1).prompt;
    assert(p['6'].inputs.text.includes('a queued lighthouse'), 'the last one ran');
    eq(p.pm_lora_1?.inputs.strength_model, 0.9, 'also as it was queued');
    eq(await value('#theme'), 'typed after queueing', 'the form is as you left it');
    const themes = JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8')).slice(0, 2).map(e => e.theme).join('|');
    eq(themes, 'a queued lighthouse|a queued harbor', 'each its own History entry, in order');
    await waitFor('!document.querySelector(".take .rtile.running")', 'renders done', 10000);
    assert(!(await js('document.querySelector("#generateBtn").classList.contains("cooking")')) && (await text('#genLabel')) !== 'Line up another', 'the button is itself again when nothing is cooking');

    await setGrain('-0.5');
    await click('#wfpAutoRow');
  });

  await test('queue: each prompt in line keeps the Brain picked at its click and the picture on the form, however fast they follow', async () => {
    const brain0 = await value('#llmSelect');
    const history = async () => JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8'));
    await js('document.querySelector(\'.model-card[data-id="krea2-raw"]\').click()');
    if (await visible('#imageClear')) await click('#imageClear');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'SLOWTEST holds the line');
    await click('#generateBtn');
    await waitFor('document.querySelector("#generateBtn").classList.contains("cooking")', 'cooking');
    // As fast as a script can: pick a Brain and line up, three times in one go, a picture pasted in between, with
    // no wait for the server to save a pick or for the picture to be read.
    await js(`(async () => {
      const c = document.createElement('canvas'); c.width = 96; c.height = 64; c.getContext('2d').fillRect(0, 0, 96, 64);
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      const dt = new DataTransfer(); dt.items.add(new File([blob], 'quick.png', { type: 'image/png' }));
      const pick = id => { const s = document.querySelector('#llmSelect'); s.value = id; s.dispatchEvent(new Event('change', { bubbles: true })); };
      const go = theme => { const t = document.querySelector('#theme'); t.value = theme; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#generateBtn').click(); };
      pick('mock/fresh'); go('lined up for the fresh brain');
      pick('mock/fable'); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt })); go('lined up for fable with a picture');
      pick('mock/vision-8b'); go('lined up for vision with the picture');
      pick('mock/thinker');
    })()`);
    await waitFor('document.querySelectorAll("#lineList li").length === 3', 'three in line');
    assert((await text('#lineList li:nth-child(1)')).includes('🧠 Mock Fresh 3B'), `each one in line names its Brain: ${await text('#lineList li:nth-child(1)')}`);
    assert((await text('#lineList li:nth-child(2)')).includes('🧠 Mock Fable 27B') && (await text('#lineList li:nth-child(2)')).includes('🖼 image'), 'and says it has a picture');
    assert(!(await text('#lineList li:nth-child(1)')).includes('🖼 image'), 'the one lined up before the picture has none');
    eq(await value('#llmSelect'), 'mock/thinker', 'the top bar is on the last Brain picked');
    await waitFor(`fetch('/api/settings').then(r => r.json()).then(s => s.llmModel === 'mock/thinker')`, 'and so is the server: the picks were saved in order');
    // Setting up the next one (another Brain, no picture) doesn't touch those waiting.
    await click('#imageClear');
    await click('#stopBtn');
    await waitFor('document.querySelector("#lineBox").hidden', 'the line runs dry', 40000);
    await genDone();
    const made = (await history()).slice(0, 3).reverse();
    eq(made.map(e => e.theme).join('|'), 'lined up for the fresh brain|lined up for fable with a picture|lined up for vision with the picture', 'all three ran, in order');
    eq(made.map(e => e.llmModel).join('|'), 'mock/fresh|mock/fable|mock/vision-8b', 'each written by the Brain picked at its click, not the one picked last');
    eq(made.map(e => Boolean(e.imageFile)).join('|'), 'false|true|true', 'the picture pasted a moment before the click went with it, and with the next one');
    eq(made[1].imageFile, made[2].imageFile, 'the same picture for both');
    eq(await value('#llmSelect'), 'mock/thinker', 'the top bar still shows the Brain you picked last');
    await choose('#llmSelect', brain0);
    await waitFor(`fetch('/api/settings').then(r => r.json()).then(s => s.llmModel === ${JSON.stringify(brain0)})`, 'the Brain is back');
    await type('#theme', '');
  });

  await test('ready-made tests: every Brain writes one idea; your exact prompt goes to the models you tick, or to every one', async () => {
    const history = async () => JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8'));
    const tick = (kind, id, on) => js(`(() => { const i = document.querySelector('#testList input[data-kind="${kind}"][data-id="${id}"]'); if (i.checked !== ${on}) i.click(); })()`);
    await js('document.querySelector(\'.model-card[data-id="krea2-raw"]\').click()');
    await click('.tabs [data-view="batches"]');
    eq(await count('#testList li'), 3, 'three tests come with the app');
    assert((await text('#testsNote')).includes('Krea 2 RAW'), 'the page says which model Create is on');
    // The Brain test: every Brain is in until you untick it. Two stay in here.
    await click('#testList li[data-test="brains"] summary');
    const brains = await js('[...document.querySelectorAll(\'#testList input[data-kind="brain"]\')].map(i => i.dataset.id)');
    assert(brains.length > 2 && brains.includes('mock/vision-8b') && brains.includes('mock/text-only'), `every Brain is listed: ${brains}`);
    assert(!brains.includes('mock/embed'), 'not what isn\'t a Brain');
    for (const id of brains) await tick('brain', id, ['mock/vision-8b', 'mock/text-only'].includes(id));
    await waitFor(`document.querySelector('#testList li[data-test="brains"] summary').textContent === 'Brains in the test · 2 of ${brains.length}'`, 'the fold counts the Brains that are in');
    assert(await js('document.querySelector(\'#testList li[data-test="brains"] details\').open'), 'the list stays open while you tick');
    await shot('ready-made-tests');
    await click('#testList li[data-test="brains"] .t-use');
    await toastText('Picked');
    eq(await text('#testList li[data-test="brains"] .t-use'), '✓ Picked on Create', 'the card says it is picked');
    await click('.tabs [data-view="create"]');
    eq(await value('#batchPick'), 'test:brains', 'the batch menu has it too');
    await click('#varSeg button[data-value="1"]');
    eq(await text('#genLabel'), 'Test 2 Brains', 'the main button says what it will do');
    assert((await text('#outcomeHint')).includes('2 Brains each write your idea'), `and the line above it explains: ${await text('#outcomeHint')}`);
    await type('#theme', 'a red kite over the dunes');
    let before = comfy.prompts.length;
    await click('#generateBtn');
    await waitFor('/Brain 1\\/2/.test(document.querySelector("#outcomeHint").textContent)', 'progress names the Brain it is on');
    await toastText('Brain test done', 40000);
    await genDone();
    let sent = comfy.prompts.slice(before);
    eq(sent.length, 2, 'one render for each Brain');
    eq(new Set(sent.map(p => p.prompt['3'].inputs.seed)).size, 1, 'on the same seed, so they differ by the words alone');
    let made = (await history()).slice(0, 2).reverse();
    eq(made.map(e => e.llmModel).sort().join('|'), 'mock/text-only|mock/vision-8b', 'each Brain wrote its own');
    eq(made.map(e => e.batch).join('|'), 'Brain test|Brain test', 'tagged, to find them again in Saved prompts');
    eq(made.map(e => e.theme).join('|'), 'a red kite over the dunes|a red kite over the dunes', 'from the same idea');
    eq(await value('#llmSelect'), 'mock/vision-8b', 'the Brain in the top bar is still yours');
    await click('#tabRenders');
    assert((await js('[...document.querySelectorAll("#reel .rt-under span")].slice(0, 2).map(s => s.textContent).join("|")')).includes('🧠 Mock'), 'under each picture: the Brain that wrote it');
    await click('#tabTakes');
    // With your own prompt on, a Brain test has nothing to compare.
    await click('.manual-row .switch');
    await click('#generateBtn');
    assert((await text('#stageError')).includes('Switch off'), 'your own prompt and a Brain test don\'t go together, and it says so');
    await click('.manual-row .switch');

    // Your exact prompt, to the models you tick.
    await choose('#batchPick', 'test:picked');
    assert((await text('#outcomeHint')).includes('No model ticked yet'), 'nothing ticked: it says where to tick');
    await click('.tabs [data-view="batches"]');
    await tick('model', 'krea2-raw', true);
    await tick('model', 'moss-image', true);
    await waitFor(`document.querySelector('#testList li[data-test="picked"] .t-runs').textContent.includes('Runs on 1: Krea 2 RAW')`, 'it runs on the one that can render');
    assert((await text('#testList li[data-test="picked"] .t-runs')).includes('Left out, no workflow yet: MOSS Image'), 'and says why the other is left out');
    await click('.tabs [data-view="create"]');
    eq(await text('#genLabel'), 'Test 1 model', 'the button counts the models');
    await type('#theme', '(red kite:1.3), dunes, golden hour');
    before = comfy.prompts.length;
    const asked = mockCalls();
    await click('#generateBtn');
    await toastText('Model test done', 40000);
    await genDone();
    sent = comfy.prompts.slice(before);
    eq(sent.length, 1, 'rendered once');
    eq(sent[0].prompt['6'].inputs.text, '(red kite:1.3), dunes, golden hour', 'your words, exactly as typed');
    eq(mockCalls(), asked, 'no Brain was asked');
    made = (await history())[0];
    eq(`${made.manual}|${made.batch}|${made.modelId}`, 'true|Model test|krea2-raw', 'kept as your own prompt, tagged with the test');
    assert(!(await js('document.querySelector("#manualMode").checked')), 'the switch on the form stays as you had it');

    // A model with two workflows: tick both under its name, and each makes its own picture.
    const second = await js(`(async () => {
      const own = (await (await fetch('/api/workflows')).json()).find(f => f.modelId === 'krea2-raw');
      const full = await (await fetch('/api/workflows/' + own.id)).json();
      const r = await fetch('/api/workflows', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modelId: 'krea2-raw', name: 'Krea 2 RAW · V2 8-bit: text to image', prompt: full.prompt, mapping: full.mapping, source: 'upload' }) });
      const made = await r.json(); return [own.id, made.id, r.status, made.error || ''];
    })()`);
    assert(second[1], `a second workflow for the model: ${second}`);
    await reloadPage();
    await click('.tabs [data-view="batches"]');
    const flowBox = (card, id) => `#testList li[data-test="${card}"] input[data-kind="flow"][data-id="${id}"]`;
    await waitFor(`!!document.querySelector('${flowBox('picked', second[1])}')`, 'its workflows are listed under it');
    eq(await js(`document.querySelector('${flowBox('picked', second[1])}').closest('label').textContent.trim()`), 'V2 8-bit', 'by what sets them apart');
    const ticked = () => js('[...document.querySelectorAll(\'#testList li[data-test="picked"] input[data-kind="flow"][data-model="krea2-raw"]\')].filter(i => i.checked).map(i => i.dataset.id)');
    eq((await ticked()).join(), await value('#wfpSelect'), 'the one picked on Create is ticked, to start with');
    for (const id of second.slice(0, 2)) if (!(await ticked()).includes(id)) { await click(flowBox('picked', id)); await waitFor(`document.querySelector('${flowBox('picked', id)}').checked`, 'ticked'); }
    await waitFor(`document.querySelector('#testList li[data-test="picked"] .t-runs').textContent.includes('Runs on 2')`, 'both run');
    await shot('ready-made-tests-workflows');
    await click('.tabs [data-view="create"]');
    eq(await text('#genLabel'), 'Test 2 workflows', 'the button counts workflows');
    assert((await text('#outcomeHint')).includes('go to 1 model, with 2 workflows between them'), `and the line above it says so: ${await text('#outcomeHint')}`);
    assert(await visible('#manualTestHint'), 'Use my own prompt: no need to switch it on');
    before = comfy.prompts.length;
    await click('#generateBtn');
    await toastText('Model test done', 40000);
    await genDone();
    eq(comfy.prompts.length - before, 2, 'one picture per workflow');
    eq((await history()).slice(0, 2).map(e => e.variations[0].renders?.[0]?.workflowId).sort().join('|'), [...second.slice(0, 2)].sort().join('|'), 'each with its own workflow');
    // The same models, written by a Brain, then by two.
    await click('.tabs [data-view="batches"]');
    const by = '#testList li[data-test="picked"] input[data-kind="writer"]';
    assert(await js(`document.querySelector('${by}[data-id="me"]').checked`), 'your exact words, unless you choose otherwise');
    await click(`${by}[data-id="brains"]`);
    const writes = id => `#testList li[data-test="picked"] input[data-kind="writer-brain"][data-id="${id}"]`;
    await waitFor(`document.querySelector('${writes('mock/vision-8b')}')?.checked`, 'the Brain in the top bar is ticked to start with');
    await waitFor(`document.querySelector('#testList li[data-test="picked"] .t-runs').textContent.includes('Written by')`, 'the card says who writes');
    const theme = 'a green kite over the harbor';
    await click('.tabs [data-view="create"]');
    await type('#theme', theme);
    eq(await text('#genLabel'), 'Test 2 workflows', 'one Brain: the button counts what it writes for');
    assert(!(await visible('#manualTestHint')), 'nothing about sending your exact words');
    before = comfy.prompts.length;
    await click('#generateBtn');
    await toastText('Model test done', 40000);
    await genDone();
    sent = comfy.prompts.slice(before);
    eq(sent.length, 2, 'one picture for each');
    assert(sent.every(p => p.prompt['6'].inputs.text !== theme && p.prompt['6'].inputs.text), 'with the prompt the Brain wrote');
    eq(new Set(sent.map(p => p.prompt['3'].inputs.seed)).size, 1, 'on one seed');
    made = (await history()).slice(0, 2);
    eq(made.map(e => `${e.theme}|${e.llmModel}|${Boolean(e.manual)}|${e.batch}`).join(), Array(2).fill(`${theme}|mock/vision-8b|false|Model test`).join(), 'from your idea, by that Brain');
    await click('.tabs [data-view="batches"]');
    await click(writes('mock/text-only'));
    await waitFor(`document.querySelector('#testList li[data-test="picked"] .t-runs').textContent.includes('4 prompts')`, 'two Brains, two workflows');
    await shot('ready-made-tests-written-by-brains');
    await click('.tabs [data-view="create"]');
    eq(await text('#genLabel'), 'Test 2 workflows × 2 Brains', 'the button says both');
    before = comfy.prompts.length;
    await click('#generateBtn');
    await toastText('Model test done', 40000);
    await genDone();
    sent = comfy.prompts.slice(before);
    eq(sent.length, 4, 'every Brain for every workflow');
    eq(new Set(sent.map(p => p.prompt['3'].inputs.seed)).size, 1, 'still one seed');
    eq((await history()).slice(0, 4).map(e => `${e.llmModel} ${e.variations[0].renders?.[0]?.workflowId}`).sort().join('|'),
      ['mock/text-only', 'mock/vision-8b'].flatMap(b => second.slice(0, 2).map(w => `${b} ${w}`)).sort().join('|'), 'each pair once');
    // Your own prompt on: it says what to do, and sends nothing.
    before = comfy.prompts.length;
    await click('.manual-row .switch');
    await click('#generateBtn');
    assert((await text('#stageError')).includes('switch off'), 'your own prompt and Brains writing don\'t go together');
    eq(comfy.prompts.length, before, 'nothing was sent');
    await click('.manual-row .switch');
    await reloadPage();
    await click('.tabs [data-view="batches"]');
    assert(await js(`document.querySelector('${writes('mock/text-only')}').checked`), 'the choice is remembered');
    await click(`${by}[data-id="me"]`);
    await waitFor(`!document.querySelector('${writes('mock/text-only')}')`, 'back to your exact words');
    // The card for every model has the same ticks, with one for the whole model.
    await click('.tabs [data-view="batches"]');
    await click('#testList li[data-test="models"] summary');
    const whole = '#testList li[data-test="models"] input[data-kind="every"][data-id="krea2-raw"]';
    assert(await js(`document.querySelector('${whole}').indeterminate`), 'some of its workflows: the model is half ticked');
    await click(whole);
    await waitFor(`document.querySelector('${whole}').checked && document.querySelector('${flowBox('models', second[1])}').checked`, 'one tick takes them all');
    await click(whole);
    await waitFor(`!document.querySelector('${whole}').checked && !document.querySelector('${whole}').indeterminate && !document.querySelector('${flowBox('models', second[0])}').checked`, 'and one leaves the model out');
    await click(flowBox('models', second[0]));
    await waitFor(`document.querySelector('${whole}').indeterminate`, 'back to the usual one');
    await js(`fetch('/api/workflows/${second[1]}', { method: 'DELETE' })`);
    await reloadPage();
    await click('.tabs [data-view="create"]');

    // Every model: the same, with no ticking.
    await choose('#batchPick', 'test:models');
    assert(/^Test \d+ models?$/.test(await text('#genLabel')), `every image model that can render is in: ${await text('#genLabel')}`);
    await reloadPage();
    eq(await value('#batchPick'), 'test:models', 'the pick is remembered');
    await click('.tabs [data-view="batches"]');
    assert(await js('document.querySelector(\'#testList input[data-kind="model"][data-id="krea2-raw"]\').checked') && !(await js('document.querySelector(\'#testList input[data-kind="brain"][data-id="mock/fable"]\').checked')), 'and so are the ticks');
    for (const id of brains) await tick('brain', id, true);
    await click('.tabs [data-view="create"]');
    await choose('#batchPick', '');
    eq(await text('#genLabel'), 'Write prompt', 'no test picked: the button is itself again');
    await type('#theme', '');
  });

  await test('assistant: sets up a shot, generates, adds a LoRA, explains; failures are safe', async () => {
    const bot = () => js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""');
    const acts = () => js('[...document.querySelectorAll("#asLog .as-act")].map(a => a.textContent).join(" | ")');
    const idle = () => waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    await click('#askBtn');
    await waitFor('!document.querySelector("#assistant").hidden && document.activeElement === document.querySelector("#asInput")', 'panel open, ready to type');
    assert(await visible('.as-hello'), 'a hello with starters');
    await type('#asInput', 'Set up a 9:16 shot of a surfer at golden hour, 2 takes');
    await press('Enter');
    await idle();
    assert((await bot()).includes('All set'), 'it says what it did');
    eq(await js('document.querySelector(".model-card.active")?.dataset.id'), 'krea2-raw', 'model set');
    eq(await value('#theme'), 'a surfer at golden hour', 'theme written');
    eq(await value('#aspect'), '9:16', 'aspect set');
    eq(await js('document.querySelector("#varSeg .active")?.dataset.value'), '2', 'takes set');
    const a = await acts();
    assert(a.includes('Model → Krea 2 RAW') && a.includes('Theme → “a surfer at golden hour”') && a.includes('aspect 9:16'), `each step shows: ${a}`);
    assert(lastCall().messages[0].content.includes('"theme": "a surfer at golden hour"') && lastCall().tools.length > 20, 'the brain sees the app and its tools');
    await shot('43-assistant');

    await type('#asInput', 'go');
    await press('Enter');
    await idle();
    eq(await count('#resultsList .take'), 2, 'two takes written');
    assert((await bot()).includes('ready'), 'and it says so');

    await type('#asInput', 'add the detail lora at 0.6');
    await press('Enter');
    await idle();
    assert((await acts()).includes('Added LoRA detail_slider at 0.60'), 'found the LoRA by part of its name');
    assert((await text('#wfpLoras')).includes('detail_slider'), 'it\'s in step 5');

    // Paste a picture into the message box: it goes with the message, and the Brain sees it.
    await js(`(async () => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#f0a'; g.fillRect(0, 0, 64, 64);
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      const dt = new DataTransfer(); dt.items.add(new File([blob], 'pasted.png', { type: 'image/png' }));
      document.querySelector('#asInput').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    })()`);
    await waitFor('document.querySelectorAll("#asAttach img").length === 1', 'the pasted picture shows above the box');
    assert(await js('document.querySelector("#dropzone .dz-preview").hidden'), 'and not in step 3');
    await type('#asInput', 'what do you think of this picture?');
    await press('Enter');
    await idle();
    assert(await js('!!document.querySelector("#asLog .as-msg.me .as-pics img")'), 'the picture is in your message');
    const sent = lastCall().messages.findLast(m => m.role === 'user' && Array.isArray(m.content));
    assert(sent && sent.content.some(p => p.type === 'image_url' && p.image_url.url.startsWith('data:image/jpeg')), 'the Brain got it, as a JPEG');
    assert(!(await visible('#asAttach')), 'the strip is empty again');
    eq(await count('#asLog .as-msg.bot'), await count('#asLog .as-msg.bot .as-copy'), 'every reply has a copy button');
    await js('[...document.querySelectorAll("#asLog .as-msg.bot .as-copy")].at(-1).click()');
    await waitFor('[...document.querySelectorAll("#asLog .as-msg.bot .as-copy")].at(-1).textContent.includes("Copied")', 'copied feedback');

    await type('#asInput', 'how do I add a LoRA?');
    await press('Enter');
    await idle();
    assert((await bot()).includes('Add LoRA'), 'answers from the guide');

    await type('#asInput', 'switch to the bogus model');
    await press('Enter');
    await idle();
    assert((await acts()).includes('There\'s no model called “nonexistent”'), 'a failing tool is shown, nothing breaks');
    assert((await bot()).includes('no model by that name'), 'and it tells you');

    await type('#asInput', 'switch to ltx then krea');
    await press('Enter');
    await idle();
    const amb = await acts();
    assert(amb.includes('could be Krea 2') && amb.includes('Krea 2 RAW Edit'), `a name that fits two models is an error, not a guess: ${amb}`);
    assert(amb.includes('Not run: set_model failed'), `the rest of that step is not run: ${amb}`);
    assert((await value('#theme')) !== 'after a failure', 'the theme was left alone');
    assert((await bot()).includes('which?'), 'and it asks');

    await type('#asInput', 'make three ltx videos');
    await press('Enter');
    await waitFor('!!document.querySelector("#asLog .as-confirm")', 'more than a couple of videos in one turn are asked on screen');
    assert((await text('#asLog .as-confirm')).includes('3 videos'), 'it says how many');
    await click('#asLog [data-confirm="no"]');
    await idle();
    assert((await acts()).includes('said no to 3'), 'the Brain is told you said no');
    assert((await bot()).includes('no videos'), 'and it stops there');
    assert(JSON.parse(await fs.readFile(path.join(dataDir, 'assistant.json'), 'utf8')).messages.some(m => m.role === 'tool' && m.content.includes('said no to 3')), 'the chat was saved as it went');

    await type('#asInput', 'tag fallback please');
    await press('Enter');
    await idle();
    eq(await value('#theme'), 'from a tag', 'tool calls written as text work too');

    await type('#asInput', 'broken template please');
    await press('Enter');
    await idle();
    eq(await value('#theme'), 'from the written tools', 'a Brain whose chat template breaks on tools gets them in writing');
    assert((await acts()).includes('Theme → “from the written tools”'), 'the step shows');
    const log = await text('#asLog');
    assert((await bot()).includes('long way round') && log.includes('On it.') && !log.includes('Done, it is set') && !log.includes('tool_call'), `only what it said before the call and after it ran shows: ${log.slice(-200)}`);
    const written = lastCall();
    assert(!written.tools && written.messages[0].content.includes('- set_theme:') && written.messages.every(m => m.role !== 'tool'), 'it was asked again with the tools described, calls and results as text');
    // That is remembered for this Brain: the next turn goes in writing straight away instead of failing first.
    const brainsFile = path.join(dataDir, 'brains.json');
    const noted = JSON.parse(await fs.readFile(brainsFile, 'utf8'));
    assert(Object.values(noted).some(b => b.toolsInWriting), 'the Brain is noted as one that takes its tools in writing');
    const callsBefore = mockCalls();
    await type('#asInput', 'broken template please');
    await press('Enter');
    await idle();
    assert(mock.log.slice(callsBefore).every(c => !c.tools), 'no request with tools was tried first this time');
    for (const b of Object.values(noted)) delete b.toolsInWriting; // (the tests after this one script a Brain that takes tools)
    await fs.writeFile(brainsFile, JSON.stringify(noted));

    // Written calls that come out a little off are still read; one cut off mid-way is left out, not shown as text.
    const { fallbackToolCalls, cleanMessages } = await import(path.join(ROOT, 'lib', 'assistant.js'));
    const read = t => fallbackToolCalls(t).toolCalls.map(c => `${c.name} ${c.arguments}`).join(' | ');
    eq(read('<tool_call>\n```json\n{"name":"generate","arguments":{}}\n```\n</tool_call>'), 'generate {}', 'in a code fence');
    eq(read('<tool_call>{"name":"set_theme","arguments":"{\\"text\\":\\"x\\"}"}</tool_call>'), 'set_theme {"text":"x"}', 'arguments written as a text');
    eq(read('<tool_call>[{"name":"set_model","arguments":{"name":"krea"}},{"name":"generate","arguments":{}}]</tool_call>'), 'set_model {"name":"krea"} | generate {}', 'several in one tag');
    eq(read('<|tool_call>call:set_theme{text:<|"|>a "quoted" cat\nwith: a colon<|"|>,takes:2}<tool_call|>'), 'set_theme {"text":"a \\"quoted\\" cat\\nwith: a colon","takes":2}', 'Gemma\'s own form, with quotes and a line break in the text');
    eq(read('<tool_call>{"name":"write_file","arguments":{"path":"~/a.txt","text":"use </tool_call> to end"}}</tool_call>'), 'write_file {"path":"~/a.txt","text":"use </tool_call> to end"}', 'a closing tag inside the text');
    eq(read('<tool_call>{"name":"list_folder","arguments":{"folder":"C:\\Users\\vince\\Pictures"}}</tool_call>'), 'list_folder {"folder":"C:\\\\Users\\\\vince\\\\Pictures"}', 'a Windows path with single backslashes');
    const cut = fallbackToolCalls('Let me do it.\n<tool_call>{"name":"set_theme","arguments":{"text":"a very long');
    assert(cut.cutOff && cut.text === 'Let me do it.' && !cut.toolCalls.length, 'cut off mid-call: only the words before it are kept');
    eq(fallbackToolCalls('To call a tool I write <tool_call> and then JSON.').toolCalls.length, 0, 'a mention of the tag in a sentence is not a call');
    // A long tool result keeps its end too.
    const long = `${'a'.repeat(20000)} THE-END`;
    const kept = cleanMessages([{ role: 'user', content: 'x' }, { role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'read_file', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'c1', content: long }]).at(-1).content;
    assert(kept.length < 8200 && kept.endsWith('THE-END') && kept.includes('characters left out here'), 'start and end kept, and it says what was left out');

    await type('#asInput', 'fewer steps please');
    await press('Enter');
    await idle();
    assert((await bot()).includes('Steps set to 12') && (await text('#wfpSettings')).includes('12 steps'), `sampler steps changed, and step 5 shows it: ${await text('#wfpSettings')}`);
    const flowId = await value('#wfpSelect');
    const tweaked = await (await fetch(`${APP}/api/workflows/${flowId}`)).json();
    const steps = Object.entries(tweaked.overrides).filter(([k]) => k.endsWith('|steps'));
    eq(JSON.stringify(steps.map(([, v]) => v)), '[12]', 'saved with the workflow');
    await fetch(`${APP}/api/workflows/${flowId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ overridePatch: Object.fromEntries(steps.map(([k]) => [k, null])) }) });

    const topP = (await (await fetch(`${APP}/api/settings`)).json()).topP;
    await type('#asInput', 'use the screen to set top p to 0.77');
    await press('Enter');
    await idle();
    assert((await acts()).includes('Pressed “Save settings”') && (await bot()).includes('0.77'), `it found the box and the button on screen: ${await acts()}`);
    eq((await (await fetch(`${APP}/api/settings`)).json()).topP, 0.77, 'and the setting is saved');
    await fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topP }) });

    await goto(`${APP}/#create`);
    await waitFor('!document.querySelector("#assistant").hidden', 'left open, it opens again with the app');
    await waitFor('document.querySelectorAll("#asLog .as-msg.me").length === 13', 'the conversation is still there after a reload');
    await viewport(390, 844, true);
    await sleep(200);
    eq(await js('document.documentElement.scrollWidth - innerWidth'), 0, 'no sideways scroll on a phone');
    eq(await js('Math.round(document.querySelector("#assistant").getBoundingClientRect().width)'), 390, 'full width on a phone');
    await shot('44-assistant-phone');
    await viewport(1440, 900);
    await click('#asClear');
    await click('#asClear');

    // 💻 Using this computer: off until you switch it on; deleting asks first.
    const ask = async words => { await type('#asInput', words); await press('Enter'); await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000); };
    await ask('make it a noir look');
    eq(await js('document.querySelector("#lookRow .active")?.dataset.value'), 'noir', `the assistant sets the look: ${await bot()}`);
    await ask('use no look');
    eq(await js('document.querySelector("#lookRow .active")?.dataset.value'), 'none', `the assistant sets No look: ${await bot()}`);
    await click('#lookRow button[data-value=""]');
    eq(await js('fetch("/api/computer/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{\\"command\\":\\"echo hi\\"}" }).then(r => r.status)'), 403, 'commands are refused while it\'s off');
    await ask('run: echo hello-there');
    assert((await bot()).includes('Settings'), `it says where to allow it: ${await bot()}`);
    await click('.tabs button[data-view="settings"]');
    await js('document.querySelector("#sComputer").click()');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    await ask('run: echo hello-there');
    assert((await bot()).includes('hello-there'), `it runs a command: ${await bot()}`);
    const victim = path.join(tmp, 'keep-me.txt');
    await fs.writeFile(victim, 'x');
    await type('#asInput', `run: rm ${victim}`);
    await press('Enter');
    await waitFor('!!document.querySelector("#asLog .as-confirm")', 'deleting asks on screen first');
    await click('#asLog [data-confirm="no"]');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    assert(await fs.access(victim).then(() => true, () => false), 'and nothing goes when you say no');
    // However the command is dressed up, and for what replaces a file too.
    for (const cmd of [`/bin/rm ${victim}`, `bash -c "rm ${victim}"`, `cp /etc/hostname ${victim}`, `mv ${victim} ${victim}.gone`, `echo gone > ${victim}`, `curl -X DELETE ${APP}/api/history/x`]) {
      await type('#asInput', `run: ${cmd}`);
      await press('Enter');
      await waitFor('!!document.querySelector("#asLog .as-confirm")', `asks first: ${cmd}`);
      await click('#asLog [data-confirm="no"]');
      await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    }
    eq(await fs.readFile(victim, 'utf8'), 'x', 'the file is as it was');
    await js('document.querySelector("#sComputer").click()');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    await click('#asClear');
    await click('#asClear');
    await click('.tabs button[data-view="create"]');
    assert(await visible('.as-hello'), 'cleared');
    // It can write a playbook for you, and undo it.
    const before = await (await fetch(`${APP}/api/models/krea2-raw`)).json();
    await type('#asInput', 'fix the playbook for krea');
    await press('Enter');
    await idle();
    assert((await acts()).includes('Saved the Krea 2 RAW'), 'saved, and says what changed');
    let after = await (await fetch(`${APP}/api/models/krea2-raw`)).json();
    eq(after.description, 'Edited by the assistant', 'the playbook changed');
    eq(after.instructions.trim(), before.instructions.trim(), 'fields it was not given stay');
    // It can't throw your edited playbook away by pressing ↺ Reset twice: the "Sure?" is yours to answer.
    await click('.tabs button[data-view="models"]');
    await click('#modelList button[data-id="krea2-raw"]');
    await waitFor('!document.querySelector("#resetModelBtn").hidden', 'the edited playbook can be reset');
    await type('#asInput', 'reset the playbook yourself');
    await press('Enter');
    await waitFor('!!document.querySelector("#asLog .as-confirm")', 'the second press asks you first');
    assert((await text('#asLog .as-confirm')).includes('Reset to built-in'), `it says which button: ${await text('#asLog .as-confirm')}`);
    await click('#asLog [data-confirm="no"]');
    await idle();
    assert((await bot()).includes('left your playbook alone'), `nothing was reset: ${await bot()}`);
    eq((await (await fetch(`${APP}/api/models/krea2-raw`)).json()).description, 'Edited by the assistant', 'your edit is still there');
    await type('#asInput', 'undo that');
    await press('Enter');
    await idle();
    after = await (await fetch(`${APP}/api/models/krea2-raw`)).json();
    eq(after.description, before.description, 'undo puts it back');
    eq(JSON.stringify(after.resolutions), JSON.stringify(before.resolutions), 'all of it');
    await press('Escape');
    assert(await js('document.querySelector("#assistant").hidden && document.activeElement === document.querySelector("#askBtn")'), 'Esc closes it');
  });

  await test('assistant: going in circles stops after the third identical answer, with a word; waiting may repeat', async () => {
    const idle = () => waitFor('document.querySelector("#asStop").hidden', 'assistant done', 30000);
    const bot = () => js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""');
    const bad = () => js('[...document.querySelectorAll("#asLog .as-act.bad")].at(-1)?.textContent || ""');
    await click('.tabs button[data-view="create"]');
    if (await js('document.querySelector("#assistant").hidden')) await click('#askBtn');
    await waitFor('!document.querySelector("#assistant").hidden', 'panel open');
    // The Brain says "let me click it" and looks at the screen again instead, round after round (a real Brain did, 35
    // times, on 2026-10-14): the second time the answer tells it, the third time the turn stops and the chat says so.
    const calls = mockCalls();
    await type('#asInput', 'circles: switch my own prompt off');
    await press('Enter');
    await idle();
    eq(mockCalls(), calls + 3, 'three rounds, not sixty');
    const turn = mock.log.at(-1).messages;
    const results = turn.slice(turn.findLastIndex(m => m.role === 'user' && typeof m.content === 'string' && m.content.startsWith('circles'))).filter(m => m.role === 'tool').map(m => m.content);
    assert(results.length === 2 && !results[0].includes('exact call') && results[1].includes('You made this exact call before and got the same answer'), `the second answer told it: ${results[1].slice(-200)}`);
    assert((await bad()).startsWith('⚠️ Stopped: the assistant asked the app the same thing three times (see_screen)'), `the chat says why it stopped: ${await bad()}`);
    eq(await js('document.querySelectorAll("#asLog .as-act.bad").length'), 1, 'said once');
    // Waiting is meant to be repeated (a render takes its time): four identical waits go through.
    const before = mockCalls();
    await type('#asInput', 'patience: wait for the render');
    await press('Enter');
    await idle();
    eq(mockCalls(), before + 5, 'four waits and the answer');
    assert((await bot()).startsWith('Done waiting.'), `it finished on its own: ${await bot()}`);
    eq(await js('document.querySelectorAll("#asLog .as-act.bad").length'), 1, 'no new stop');
  });

  await test('assistant: a long task gets a plan it ticks off; a long chat folds into a note; an overflow folds and retries', async () => {
    const bot = () => js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""');
    const idle = () => waitFor('document.querySelector("#asStop").hidden', 'assistant done', 40000);
    const textOf = c => (typeof c === 'string' ? c : c.filter(p => p.type === 'text').map(p => p.text).join('\n'));
    if (await js('document.querySelector("#assistant").hidden')) await click('#askBtn');
    await click('#asClear');
    await click('#asClear');
    await choose('#llmSelect', 'mock/small-room');
    await type('#asInput', 'long task please');
    await press('Enter');
    await waitFor('!document.querySelector("#asPlan").hidden && document.querySelectorAll("#asPlan li").length === 5', 'the plan card shows its 5 steps', 20000);
    await waitFor('document.querySelectorAll("#asPlan li.done").length >= 2', 'steps get ticked in place', 30000);
    await idle();
    assert((await bot()).includes('All five steps are done'), `it reports the end: ${await bot()}`);
    assert(await js('document.querySelector("#asPlan").hidden'), 'the card goes away once cleared');
    eq(await value('#theme'), 'a surfer at golden hour', 'the steps ran');
    assert((await text('#asLog')).includes('folded into a short note'), 'earlier steps were folded');
    const fold = mock.log.find(c => !c.tools && /Write the progress note now\.$/.test(textOf(c.messages.at(-1).content)));
    assert(fold && !JSON.stringify(fold.messages).includes('image_url') && fold.messages[1].content.includes('# Your plan'), 'the fold call is text-only and carries the plan');
    assert(!mock.log.filter(c => c.tools).at(-1).messages[0].content.includes('# Your plan'), 'the plan is gone from the instructions after clear');
    assert(mock.log.filter(c => c.tools && /# Your plan/.test(c.messages[0].content)).length >= 4, 'the plan was pinned every turn');
    const saved = await (await fetch(`${APP}/api/assistant/chat`)).json();
    assert(saved.messages.some(m => m.fold && m.content.includes('Earlier in this conversation') && m.content.includes('The user asked: "long task please"')) && saved.messages.length < 14, `the saved chat shrank and keeps the request: ${saved.messages.length}`);
    const folded = saved.messages.find(m => m.fold);
    assert(/What the tools reported[\s\S]*\n✓ /.test(folded.content), `the note carries the app's own record of what the tools reported: ${folded.content.slice(-300)}`);
    eq(saved.plan, null, 'no plan is saved once cleared');
    // The Brain says the chat doesn't fit: it's folded and asked again, no error shown.
    const before = mock.log.length;
    await type('#asInput', 'long task, overflow once');
    await press('Enter');
    await idle();
    assert(!(await text('#asLog')).includes('greater than the context length') && (await bot()).includes('All five steps are done'), `no error: it folded and went on (${await bot()})`);
    assert(mock.log.slice(before).some(c => !c.tools && /progress note/.test(textOf(c.messages.at(-1).content))), 'a fold call was made');
    await click('#asClear');
    await click('#asClear');
    await choose('#llmSelect', 'mock/vision-8b');
  });

  await test('denoise: shown for image-to-image workflows, saved on the workflow; never on a video model', async () => {
    await openPanel('create-render-adv');
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    assert(!(await visible('#wfpDenoise')), 'no denoise for a text-to-image workflow');
    await click('.model-card[data-id="ltx-2-3"]');
    await sleep(300);
    assert(await js('document.querySelector("#wfpDenoise").hidden && document.querySelector("#pictureOptions").hidden'), 'not on a video model: the picture is its first frame, and 0 would render a grey clip');
    // The same image-taking workflow on an image model (picture to picture): there the slider is right.
    const i2v = (await fetch(`${APP}/api/workflows`).then(r => r.json())).find(w => w.modelId === 'ltx-2-3' && w.denoise?.length);
    const full = await fetch(`${APP}/api/workflows/${i2v.id}`).then(r => r.json());
    const made = await fetch(`${APP}/api/workflows`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modelId: 'krea-2-raw-i2i', name: 'Mock I2I', prompt: full.prompt, mapping: full.mapping }) }).then(r => r.json());
    await goto(`${APP}/#create`);
    await waitFor('document.documentElement.dataset.ready === "1"', 'reloaded with it');
    await openPanel('create-render-adv');
    await click('.model-card[data-id="krea-2-raw-i2i"]');
    await waitFor('!document.querySelector("#wfpDenoise").hidden', 'denoise for a workflow that takes an image');
    eq(await js('document.querySelector("#wfpDenoise .dn-range").min'), '0.05', 'it can\'t go to 0 (that renders nothing)');
    eq(await text('#wfpDenoise .dn-val'), '1.00', 'at the workflow\'s value');
    await js('const r = document.querySelector("#wfpDenoise .dn-range"); r.value = "0.55"; r.dispatchEvent(new Event("input", { bubbles: true })); r.dispatchEvent(new Event("change", { bubbles: true }))');
    eq(await text('#wfpDenoise .dn-val'), '0.55', 'shows the new value');
    assert((await text('#wfpDenoise .dn-hint')).includes('keeps the layout'), 'says what it means');
    const id = await value('#wfpSelect');
    await waitFor(`fetch('/api/workflows').then(r => r.json()).then(l => l.find(w => w.id === ${q(id)})?.denoise[0].value === 0.55)`, 'saved on the workflow');
    await waitFor('document.querySelector("#wfpSettings").textContent.includes("denoise 0.55")', 'and in the settings chips');
    await click('#wfpEdit');
    await waitFor('document.querySelector("#wfDialog").open', 'setup open');
    eq(await value('#samplerCtl .sp-field[data-key="3|denoise"] input'), '0.55', 'the setup dialog shows it too');
    await click('#wfClose');
    await click('#wfpDenoise .dn-reset');
    await waitFor(`fetch('/api/workflows').then(r => r.json()).then(l => l.find(w => w.id === ${q(id)})?.denoise[0].value === 1)`, '↺ puts it back');
    // A 0 saved before (by an older version, or by hand) renders with the workflow's own value instead of nothing.
    await fetch(`${APP}/api/workflows/${i2v.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ overridePatch: { [i2v.denoise[0].key]: 0 } }) });
    const built = wfLib.buildPrompt(await fetch(`${APP}/api/workflows/${i2v.id}`).then(r => r.json()), { text: 'x', imageName: 'a.png' }).prompt; // (the workflow as the server has it, built here)
    const [node, input] = i2v.denoise[0].key.split('|');
    eq(built[node].inputs[input], 1, 'a saved denoise of 0 renders at the workflow\'s own value');
    await fetch(`${APP}/api/workflows/${i2v.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ overridePatch: { [i2v.denoise[0].key]: null } }) });
    await fetch(`${APP}/api/workflows/${made.id}`, { method: 'DELETE' });
    await goto(`${APP}/#create`);
    await waitFor('document.documentElement.dataset.ready === "1"', 'reloaded without it');
    await click('.model-card[data-id="krea2-raw"]');
  });

  await test('cleanup: a copied render is deleted from ComfyUI\'s output folder and gets its own name', async () => {
    await click('.tabs button[data-view="settings"]');
    await click('[data-settings-tab="rendering"]');
    assert(await visible('#sComfyDirField'), 'the folder field shows in Rendering even with cleanup off (deleting from History uses it too)');
    assert(/^Prompt Maker \d+\.\d+\.\d+/.test(await text('#sVersion')), 'Settings shows the version, for bug reports');
    await click('#sComfyCleanup');
    await waitFor(`document.querySelector('#sComfyDir').placeholder.includes(${q(path.join(comfyRoot, 'output'))})`, 'the output folder is found on its own');
    await click('#settingsForm button[type="submit"]');
    await waitFor('document.querySelector("#settingsDirty").hidden', 'saved'); // (another toast can cover "Settings saved")
    await click('.tabs button[data-view="create"]');
    await type('#theme', 'a red fox in fresh snow');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered', 10000);
    const made = comfy.prompts.at(-1).id.slice(0, 6);
    assert(!(await fileExists(path.join(comfyRoot, 'output', `mock_${made}.png`))), 'gone from ComfyUI\'s output folder');
    const entry = (await (await fetch(`${APP}/api/history`)).json()).find(e => e.theme === 'a red fox in fresh snow');
    const f = entry.variations[0].renders[0].files[0];
    assert(await fileExists(path.join(dataDir, 'renders', f.file)), 'the copy is in the data folder');
    assert(/^krea-2-raw_a-red-fox-in-fresh-snow_\d+_[0-9a-f]{6}\.png$/.test(f.name), `the copy has its own name: ${f.name}`);
    const kept = await fs.readFile(path.join(dataDir, 'renders', f.file));
    assert(kept.includes('MOCK JOB WORDS'), 'the copy keeps ComfyUI\'s job (its recipe), as ComfyUI saved it');
    assert(f.original?.sha1, 'ComfyUI\'s checksum is noted');
    await fs.writeFile(path.join(comfyRoot, 'output', 'not-ours.png'), 'keep me');
    await click('.tabs button[data-view="settings"]');
    await click('#sComfyCleanup');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    await click('.tabs button[data-view="create"]');
    await click('.take .rb-go');
    await waitFor('document.querySelectorAll(".take .rtile img").length === 2 && !document.querySelector(".take .rtile.running")', 'rendered again', 10000);
    assert(await fileExists(path.join(comfyRoot, 'output', `mock_${comfy.prompts.at(-1).id.slice(0, 6)}.png`)), 'with cleanup off, ComfyUI keeps its file');
    assert(await fileExists(path.join(comfyRoot, 'output', 'not-ours.png')), 'other files are never touched');
  });

  await test('cleanup: ComfyUI started with --output-directory has its copy deleted from there', async () => {
    const ramOut = path.join(tmp, 'comfy-other-output');
    await fs.mkdir(ramOut, { recursive: true });
    const settingsFile = path.join(dataDir, 'settings.json');
    const was = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
    await fs.writeFile(settingsFile, JSON.stringify({ ...was, comfyCleanup: true, comfyOutputDir: '', comfyLaunch: { dir: comfyRoot, python: 'python', pre: [], args: ['--output-directory', ramOut] } }));
    comfy.setOutputDir(ramOut);
    await fs.writeFile(path.join(ramOut, 'not-ours.png'), 'keep me');
    try {
      await click('.tabs button[data-view="create"]');
      await click('.model-card[data-id="krea2-raw"]');
      await type('#theme', 'a heron in the reeds');
      await click('#generateBtn');
      await genDone();
      await click('.take .rb-go');
      await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered', 10000);
      const made = `mock_${comfy.prompts.at(-1).id.slice(0, 6)}.png`;
      assert(!(await fileExists(path.join(ramOut, made))), 'gone from the folder ComfyUI was started with');
      assert(!(await fileExists(path.join(comfyRoot, 'output', made))), '(it was never in the install folder\'s)');
      assert(await fileExists(path.join(ramOut, 'not-ours.png')), 'other files there are never touched');
      const entry = (await (await fetch(`${APP}/api/history`)).json()).find(e => e.theme === 'a heron in the reeds');
      assert(await fileExists(path.join(dataDir, 'renders', entry.variations[0].renders[0].files[0].file)), 'the copy is in the data folder');
    } finally {
      comfy.setOutputDir(null);
      await fs.writeFile(settingsFile, JSON.stringify(was));
    }
  });

  await test('delete: a render or a run leaves Your renders and the disk at once', async () => {
    const history = async () => (await fetch(`${APP}/api/history`)).json();
    await click('.tabs button[data-view="create"]');
    if (await visible('.dz-preview')) await click('#imageClear');
    await click('.model-card[data-id="krea2-raw"]');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'a tin robot waving hello');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-go'); // (auto-render may have started one already)
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered', 10000);
    if ((await count('.take .rtile img')) < 2) await click('.take .rb-go');
    await waitFor('document.querySelectorAll(".take .rtile img").length >= 2 && !document.querySelector(".take .rtile.running")', 'rendered twice', 10000);
    // A new run takes the stage; this one's renders stay in Your renders.
    const owner = (await history()).find(e => e.theme === 'a tin robot waving hello');
    const all = owner.variations.flatMap(v => v.renders || []);
    assert(all.length >= 2, `the run has renders to delete (${all.length})`);
    const files = all.map(r => r.files[0].file);
    const tiles = `[...document.querySelectorAll("#reel .rtile img")].filter(i => ${q(files)}.includes(decodeURIComponent(i.getAttribute("src").split("/").pop())))`;
    await type('#theme', 'a tin robot fast asleep');
    await click('#generateBtn');
    await genDone();
    await waitFor(`${tiles}.length === ${all.length}`, 'Your renders keeps the renders of the run that left the stage');
    await reloadPage();
    await waitFor(`${tiles}.length === ${all.length}`, 'Your renders survives a reload');
    const originalOf = r => path.join(comfyRoot, 'output', `mock_${r.promptId.slice(0, 6)}.png`);

    await js(`${tiles}[0].closest(".rtile").classList.add("pick-me")`);
    await click('#reel .rtile.pick-me');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    await click('[data-lb="delete"]');
    await click('[data-lb="delete"]');
    await toastText('Render deleted', UNDO_WAIT);
    if (await visible('#lightbox')) await press('Escape');
    const left = (await history()).find(e => e.id === owner.id).variations.flatMap(v => v.renders || []);
    eq(left.length, all.length - 1, 'one render fewer');
    const gone = all.find(r => !left.some(x => x.id === r.id));
    eq(await js(`${tiles}.length`), all.length - 1, 'Your renders shows one fewer, right away');
    // It waits in Recently deleted, whole, and comes back where it was.
    const put = path.join(dataDir, 'renders', gone.files[0].file), inList = kind => `document.querySelectorAll('#recentlyDeleted .earlier-card[data-kind="${kind}"]').length`;
    await emptyDeletedBut(1);
    assert(await fileExists(put), 'its file waits');
    await click('#reelDeleted');
    await waitFor(`document.querySelector("#recentlyDeleted").open && ${inList('render')} === 1`, 'in Recently deleted');
    await waitFor('document.querySelector("#recentlyDeleted img")?.naturalWidth > 0', 'with its picture');
    await shot('recently-deleted');
    await click('#recentlyDeleted .earlier-card .primary');
    await waitFor(`${tiles}.length === ${all.length}`, 'back in the Library');
    eq((await history()).find(e => e.id === owner.id).variations.flatMap(v => v.renders || []).map(r => r.id).join(), all.map(r => r.id).join(), 'in its own place');
    await waitFor('document.querySelector("#recentlyDeleted .earlier-card.is-back .primary")?.textContent === "Show me"', 'a way straight to it');
    await click('#recentlyDeleted .is-back .primary');
    await waitFor(`!document.querySelector("#recentlyDeleted").open && !document.querySelector("#lightbox").hidden && document.querySelector("#lbStage img")?.getAttribute("src").includes(${q(gone.files[0].file)})`, 'and there it is');
    await press('Escape');
    await fetch(`${APP}/api/history/${owner.id}/renders/${gone.id}`, { method: 'DELETE', headers: { Origin: APP } });
    await reloadPage();
    await click('#reelDeleted');
    await waitFor(`${inList('render')} === 1`, 'deleted once more');
    await click('#recentlyDeleted .earlier-card .btn:not(.primary)');
    await click('#recentlyDeleted .earlier-card .btn:not(.primary)');
    await waitFor('document.querySelector("#recentlyDeleted .earlier-list").textContent.startsWith("Nothing here")', 'deleted for good');
    await click('#recentlyDeleted .icon-btn');
    assert(!(await fileExists(put)), 'the deleted one is gone from the data folder');
    if (gone.promptId) assert(!(await fileExists(originalOf(gone))) && !comfy.history[gone.promptId], 'and ComfyUI\'s file and job');

    await click('.tabs button[data-view="history"]');
    await waitFor(`!!document.querySelector('.hcard[data-id=${q(owner.id)}]')`, 'the card');
    const n = await js(`[...document.querySelectorAll(".hcard")].findIndex(c => c.dataset.id === ${q(owner.id)}) + 1`);
    await js('localStorage.setItem("pm.deleteWarned", "true")'); // the dialog is covered by the delete test
    await click(`.hcard:nth-of-type(${n}) [data-act="delete"]`);
    await click(`.hcard:nth-of-type(${n}) [data-act="delete"]`);
    await toastText('Deleted', UNDO_WAIT);
    await click('.tabs button[data-view="create"]');
    eq(await js(`${tiles}.length`), 0, 'Your renders lets go of the deleted run');
  });

  await test('delete: a History card leaves nothing behind, here or in ComfyUI', async () => {
    const history = async () => (await fetch(`${APP}/api/history`)).json();
    let byHand = null; // a job you queued yourself in ComfyUI: never Prompt Maker's to remove
    const comfyHas = text => Object.entries(comfy.history).some(([id, job]) => id !== byHand && JSON.stringify(job.prompt).includes(JSON.stringify(text).slice(1, -1)));
    const outputOf = n => path.join(comfyRoot, 'output', `mock_${comfy.prompts.at(n).id.slice(0, 6)}.png`);
    // A still, rendered (ComfyUI keeps its own file: cleanup is off), then animated: the video take uploads the still.
    await click('.tabs button[data-view="create"]');
    if (await visible('.dz-preview')) await click('#imageClear');
    await click('.model-card[data-id="krea2-raw"]');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'a paper boat on a rainy puddle');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rcell .rt-next") && !document.querySelector(".take .rtile.running")', 'still rendered', 10000);
    const still = (await history()).find(e => e.theme === 'a paper boat on a rainy puddle');
    const stillText = still.variations[0].versions[0].text;
    const stillFile = still.variations[0].renders[0].files[0].file;
    const stillOriginal = outputOf(-1);
    assert(await fileExists(stillOriginal), 'ComfyUI has its own file of the still');
    await click('.take .rcell .rt-next');
    await waitFor('document.querySelector(".model-card.active")?.dataset.id === "ltx-2-3" && !document.querySelector(".dz-preview").hidden', 'still loaded as the first frame');
    await type('#theme', 'the paper boat drifts into the gutter');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'video rendered', 10000);
    const video = (await history()).find(e => e.theme === 'the paper boat drifts into the gutter');
    const videoText = video.variations[0].versions[0].text;
    const videoOriginal = outputOf(-1);
    const upload = path.join(comfyRoot, 'input', `prompt-maker_${stillFile}`);
    assert(await fileExists(upload), 'the still went to ComfyUI\'s input folder');
    assert(comfyHas(stillText) && comfyHas(videoText), 'ComfyUI\'s history has both jobs, prompts and all');
    eq((await fetch(`${APP}/renders/${stillFile}`)).headers.get('cache-control'), 'no-store', 'renders aren\'t kept in the browser\'s cache');
    // The assistant once quoted the still's prompt.
    await fs.writeFile(path.join(dataDir, 'assistant.json'), JSON.stringify({ messages: [{ role: 'user', content: `Make this moodier: ${stillText}` }, { role: 'assistant', content: 'Sure.' }] }));

    // You also rendered the still's prompt yourself, in ComfyUI's own editor.
    byHand = (await (await fetch(`http://127.0.0.1:${COMFY_PORT}/prompt`, { method: 'POST', body: JSON.stringify({ prompt: comfy.history[still.variations[0].renders[0].promptId].prompt[2], client_id: 'comfyui-editor' }) })).json()).prompt_id;
    for (let i = 0; i < 50 && !comfy.history[byHand]; i++) await sleep(100);
    const handOriginal = path.join(comfyRoot, 'output', `mock_${byHand.slice(0, 6)}.png`);
    assert(await fileExists(handOriginal), 'your own render of the same prompt is in ComfyUI\'s output folder');

    const deleteCard = async theme => {
      await click('.tabs button[data-view="history"]');
      await waitFor(`[...document.querySelectorAll(".hcard")].some(c => c.textContent.includes(${q(theme)}))`, 'the card');
      const n = await js(`[...document.querySelectorAll(".hcard")].findIndex(c => c.textContent.includes(${q(theme)})) + 1`);
      await js('localStorage.setItem("pm.deleteWarned", "true")'); // the dialog is covered by the delete test
      await click(`.hcard:nth-of-type(${n}) [data-act="delete"]`);
      await click(`.hcard:nth-of-type(${n}) [data-act="delete"]`);
      await waitFor(`![...document.querySelectorAll(".hcard")].some(c => c.textContent.includes(${q(theme)}))`, 'card gone', UNDO_WAIT);
    };

    await deleteCard('a paper boat on a rainy puddle');
    await toastText('Deleted');
    assert(!(await history()).some(e => e.id === still.id), 'the entry is gone');
    assert(await fileExists(path.join(dataDir, 'renders', stillFile)) && await fileExists(stillOriginal), 'its files wait in Recently deleted');
    await emptyDeleted();
    assert(!(await fileExists(path.join(dataDir, 'renders', stillFile))), 'its render is gone from the data folder');
    assert(!(await fileExists(stillOriginal)), 'and ComfyUI\'s own file of it');
    assert(!(await fileExists(upload)), 'and the copy uploaded to ComfyUI\'s input folder');
    assert(!comfyHas(stillText), 'and its job in ComfyUI\'s history');
    assert(comfy.history[byHand] && await fileExists(handOriginal), 'the render you made yourself in ComfyUI, same prompt, is not touched');
    assert(!(await fs.readFile(path.join(dataDir, 'assistant.json'), 'utf8')).includes(stillText.slice(0, 60)), 'the assistant conversation no longer quotes it');
    const kept = (await history()).find(e => e.id === video.id);
    assert(kept && !kept.source, 'the video made from it stays, without its prompt or a link back');
    assert(await fileExists(path.join(dataDir, 'images', kept.imageFile)), 'the video keeps its own first frame');
    assert(await fileExists(videoOriginal) && comfyHas(videoText), 'the video\'s files and job aren\'t touched');
    assert(!JSON.stringify(await history()).includes(stillText), 'the still\'s prompt is nowhere in History');

    // The form still holds the video's theme and image: they go with it. (Every mock render is the same picture, so
    // an earlier animation has this very first frame: a file another entry uses stays.)
    await deleteCard('the paper boat drifts into the gutter');
    assert((await history()).some(e => e.imageFile === video.imageFile), 'another entry has the same first frame');
    await emptyDeleted();
    assert(await fileExists(path.join(dataDir, 'images', video.imageFile)), 'so that file stays');
    assert(!(await fileExists(path.join(dataDir, 'renders', video.variations[0].renders[0].files[0].file))), 'its render is gone');
    assert(!(await fileExists(videoOriginal)) && !comfyHas(videoText), 'and ComfyUI\'s file and job');
    await click('.tabs button[data-view="create"]');
    eq(await value('#theme'), '', 'the Create form lets go of its theme');
    assert(!(await visible('.dz-preview')), 'and its image');
    await reloadPage();
    eq(await value('#theme'), '', 'still empty after a reload');
    assert(!(await visible('.dz-preview')), 'no image after a reload');

    // An image of your own, used once, goes with its entry.
    const mine = path.join(tmp, 'only-once.png');
    await fs.writeFile(mine, makePng(300, 200));
    await setFiles('#imageInput', [mine]);
    await waitFor('!document.querySelector(".dz-preview").hidden', 'image added');
    await type('#theme', 'a kite over the salt flats');
    await click('#generateBtn');
    await genDone();
    const kite = (await history()).find(e => e.theme === 'a kite over the salt flats');
    assert(kite.imageFile && (await fileExists(path.join(dataDir, 'images', kite.imageFile))), 'the image is stored');
    await deleteCard('a kite over the salt flats');
    await emptyDeleted();
    assert(!(await fileExists(path.join(dataDir, 'images', kite.imageFile))), 'its input image is gone');
    await click('.tabs button[data-view="create"]');
    assert(!(await visible('.dz-preview')) && (await value('#theme')) === '', 'and the form let go of both');
  });

  await test('step 3 is off on a model that works from words alone; it sits under Make a video', async () => {
    await click('.tabs button[data-view="create"]');
    const before = await js('document.querySelector(".model-card.active")?.dataset.id');
    await click('.model-card[data-id="ltx-2-3-t2v"]');
    await waitFor('document.querySelector("#dropzone").classList.contains("is-off")', 'the dropzone is greyed out');
    eq(await text('#imageStepTitle'), 'No image', 'step 3 says so');
    assert(await js('document.querySelector("#dzGallery").disabled'), 'no Library picking either');
    eq(await js('document.querySelector(".task-choice[aria-pressed=true]")?.dataset.task'), 'video', 'it is a Make a video model');
    await click('.model-card[data-id="minimax-h3-t2v"]');
    await waitFor('document.querySelector("#dropzone").classList.contains("is-off") && document.querySelector("#imageStepOpt").textContent.includes("words")', 'the MiniMax one too');
    await click('.model-card[data-id="ltx-2-3"]');
    await waitFor('!document.querySelector("#dropzone").classList.contains("is-off")', 'the picture model takes one again');
    eq(await js('document.querySelector(".task-choice[aria-pressed=true]")?.dataset.task'), 'animate', 'and animates a picture');
    if (before) await click(`.model-card[data-id="${before}"]`);
  });

  await test('takes: ＋ Add a take writes one more for the set; 🗑 deletes a take and its renders, the last one the card', async () => {
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    await openPanel('create-render');
    if (await js('document.querySelector("#wfpAuto")?.checked')) await click('#wfpAutoRow');
    await click('#varSeg button[data-value="2"]');
    await type('#theme', 'a lighthouse for take tests');
    await click('#generateBtn');
    await genDone();
    eq(await count('#resultsList .take'), 2, 'two takes');
    await click('#addTakeBtn');
    await waitFor('document.querySelectorAll("#resultsList .take").length === 3 && !document.querySelector("#generateBtn").classList.contains("cooking")', 'a third take written');
    eq(await text('#resultsList .take:nth-child(3) .take-title'), 'Take 3', 'numbered on');
    eq(await text('#resultsList .take:nth-child(1) .take-title'), 'Take 1', 'the first is Take 1');
    let entry = JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8'))[0];
    eq(entry.variations.length, 3, 'saved on the same card');
    eq(entry.theme, 'a lighthouse for take tests', 'the same set');
    assert((await text('#addTakeBtn')).includes('Add a take'), 'the button is back');
    // Tweak all takes: typed once, every take gets it as a new version.
    await type('#refineAllForm input', 'make it golden hour');
    await shot('46-refine-all');
    await js('document.querySelector("#refineAllForm").requestSubmit()');
    await waitFor('[...document.querySelectorAll("#resultsList .take .change")].every(c => c.textContent.includes("golden hour")) && !document.querySelector("#generateBtn").classList.contains("cooking")', 'all three refined');
    entry = JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8'))[0];
    assert(entry.variations.every(v => v.versions.length === 2 && v.versions[1].instruction === 'make it golden hour'), 'each take has the change as its own version');
    eq(await value('#refineAllForm input'), '', 'the box is emptied');
    // Delete the middle take: the others keep their order, the card stays.
    await js('localStorage.setItem("pm.deleteWarned", "true")');
    await click('#resultsList .take:nth-child(2) .take-del');
    assert((await text('#resultsList .take:nth-child(2) .take-del')).includes('Sure?'), 'asks once');
    await click('#resultsList .take:nth-child(2) .take-del');
    await waitFor('document.querySelectorAll("#resultsList .take").length === 2', 'two left');
    entry = JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8'))[0];
    eq(entry.variations.length, 2, 'the card has two takes');
    eq(await text('#resultsList .take:nth-child(2) .take-title'), 'Take 2', 'renumbered');
    // The last take takes the card with it.
    await click('#resultsList .take:nth-child(1) .take-del');
    await click('#resultsList .take:nth-child(1) .take-del');
    await waitFor('document.querySelectorAll("#resultsList .take").length === 1', 'one take left');
    await click('#resultsList .take:nth-child(1) .take-del');
    await click('#resultsList .take:nth-child(1) .take-del');
    await toastText('Deleted');
    await waitFor('document.querySelectorAll("#resultsList .take").length === 0', 'the stage is empty');
    const themes = JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8')).map(e => e.theme);
    assert(!themes.includes('a lighthouse for take tests'), 'the card is gone from Saved prompts');
    // A tweak typed while a set is still being written lines up and runs as soon as the writing is done.
    await type('#theme', 'a harbour SLOWSECOND');
    await click('#generateBtn');
    await waitFor('document.querySelectorAll("#resultsList .take").length === 2 && document.querySelector("#generateBtn").classList.contains("cooking")', 'a new set is cooking');
    await type('#resultsList .take:nth-child(2) .refine input', 'add a red boat');
    await js('document.querySelector("#resultsList .take:nth-child(2) .refine").requestSubmit()');
    assert(await js('document.querySelector("#resultsList .take:nth-child(2) .refine").classList.contains("lined-up")'), 'the tweak is lined up while the take is written');
    await waitFor('document.querySelector("#resultsList .take:nth-child(2) .change").textContent.includes("red boat") && !document.querySelector("#generateBtn").classList.contains("cooking")', 'then it runs on its own', 30000);
    const harbour = JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8')).find(e => e.theme === 'a harbour SLOWSECOND');
    eq(harbour.variations[1].versions.at(-1).instruction, 'add a red boat', 'the take got it');
    eq(harbour.variations[0].versions.length, 1, 'the other take did not');
    for (const n of [2, 1]) {
      await click(`#resultsList .take:nth-child(${n}) .take-del`);
      await click(`#resultsList .take:nth-child(${n}) .take-del`);
      await waitFor(`document.querySelectorAll("#resultsList .take").length === ${n - 1}`, 'take deleted');
    }
    await js('localStorage.removeItem("pm.deleteWarned")');
    await click('#varSeg button[data-value="1"]');
  });

  await test('step 3: pick any image from the Library', async () => {
    await click('.tabs button[data-view="create"]');
    if (await visible('.dz-preview')) await click('#imageClear');
    await click('#dzGallery');
    await waitFor('document.querySelector("#imgPick").open && document.querySelectorAll("#imgPickGrid .ip-tile").length > 0', 'the picker shows your image renders');
    const all = await count('#imgPickGrid .ip-tile');
    // Each rated picture shows its stars, skull or diamond.
    const ratedPics = (await (await fetch(`${APP}/api/history`)).json()).flatMap(e => e.variations.flatMap(v => (v.renders || []).flatMap(r => (r.files || []).filter(f => f.kind === 'image' && (r.rating != null || r.favorite)).map(() => ['💀', '★', '★★', '★★★', '💎'][r.rating ?? 3])))).sort();
    if ((await count('#imgPickModels button')) <= 1 || (await js(`document.querySelector(${q('#imgPickModels button[data-id=""]')})?.getAttribute("aria-pressed")`)) === 'true') {
      eq(JSON.stringify((await js('[...document.querySelectorAll("#imgPickGrid .ip-stars")].map(s => s.textContent).sort()'))), JSON.stringify(ratedPics), 'the stars of every rated picture show on its tile');
    }
    if ((await count('#imgPickModels button')) > 1) {
      await click('#imgPickModels button[data-id="ltx-2-3"]');
      assert((await count('#imgPickGrid .ip-tile')) < all, 'filter by model');
      await click('#imgPickModels button[data-id=""]');
    }
    await shot('45-image-picker');
    // Bigger thumbnails, remembered; 🔍 opens one full screen, and it can be used from there.
    const tileW = () => js('Math.round(document.querySelector("#imgPickGrid .ip-tile").getBoundingClientRect().width)');
    const small = await tileW();
    await js('{ const r = document.querySelector("#imgPickSize"); r.value = 400; r.dispatchEvent(new Event("input")); }');
    assert((await tileW()) > small * 1.8, 'the slider makes the thumbnails bigger');
    eq(await js('localStorage.getItem("imgPickSize")'), '400', 'and the size is remembered');
    await click('#imgPickGrid .ip-zoom');
    await waitFor('document.querySelector("#imgView").open && document.querySelector("#ivImg").naturalWidth > 0 && !document.querySelector("#ivUse").hidden', 'a closer look, with Use this image');
    await click('#ivImg');
    assert(await js('document.querySelector("#ivStage").classList.contains("actual")'), 'a click shows it at actual size');
    await click('#ivClose');
    assert(await js('document.querySelector("#imgPick").open && !document.querySelector("#imgView").open'), 'closing the viewer goes back to the picker');
    await js('{ const r = document.querySelector("#imgPickSize"); r.value = 140; r.dispatchEvent(new Event("input")); }');
    await click('#imgPickGrid .ip-tile');
    await waitFor('!document.querySelector(".dz-preview").hidden && !document.querySelector("#dzSource").hidden', 'attached, linked to its render');
    await toastText('Image added');
    assert(!(await js('document.querySelector("#imgPick").open')), 'the picker closed');
    assert((await text('#dzSource')).startsWith('🔗 From '), 'it says where it came from');
    assert(await visible('#imageGallery'), 'and another can be picked from the Library');
    await click('#imageZoom');
    await waitFor('document.querySelector("#imgView").open && document.querySelector("#ivUse").hidden', 'step 3\'s image opens full screen');
    await press('Escape');
    await waitFor('!document.querySelector("#imgView").open', 'Esc closes it');
    await click('#imageClear');
  });

  await test('step 3: a tiny or very wide picture still gets a full-size box, its buttons whole', async () => {
    await click('.tabs button[data-view="create"]');
    if (await visible('.dz-preview')) await click('#imageClear');
    for (const [name, w, h] of [['tiny', 40, 42], ['wide', 1500, 60], ['tall', 60, 1500], ['usual', 640, 400]]) {
      const file = path.join(tmp, `box-${name}.png`);
      await fs.writeFile(file, makePng(w, h));
      await setFiles('#imageInput', [file]);
      await waitFor(`!document.querySelector(".dz-preview").hidden && document.querySelector("#imagePreview").naturalWidth === ${w}`, `${name} picture in`);
      await js('document.querySelector("#dropzone").scrollIntoView({ block: "center" })');
      await shot(`45b-picture-${name}`);
      const box = await js(`(() => {
        const r = s => document.querySelector(s).getBoundingClientRect();
        const zone = r('#dropzone'), img = r('#imagePreview');
        const inside = b => b.top >= zone.top && b.bottom <= zone.bottom && b.left >= zone.left && b.right <= zone.right;
        return { height: zone.height, img: inside(img), buttons: ['#imageGallery', '#imageReplace', '#imageClear'].every(s => inside(r(s))) };
      })()`);
      assert(box.height >= 160 && box.height <= 290, `${name}: the box is ${box.height}px high`);
      assert(box.img, `${name}: the whole picture is inside the box`);
      assert(box.buttons, `${name}: no button is cut off`);
      await click('#imageClear');
    }
  });

  await test('Wan Animate 2: a character performs a motion video; ComfyUI\'s template is fixed and the prompt split', async () => {
    const history = async () => (await fetch(`${APP}/api/history`)).json();
    const textOf = c => (typeof c === 'string' ? c : c.filter(p => p.type === 'text').map(p => p.text).join('\n'));
    await click('.tabs button[data-view="create"]');
    if (await visible('.dz-preview')) await click('#imageClear');
    await click('.model-card[data-id="wan-animate-2"]');
    await waitFor('!document.querySelector("#motionBlock").hidden && !document.querySelector("#charLabel").hidden', 'step 3 asks for a character and a motion video');
    eq(await text('#imageStepTitle'), 'Character & motion', 'step 3 is about both');
    assert((await js('document.querySelector("#theme").placeholder')).startsWith('Where are they'), 'the theme says where and from what angle');

    // ComfyUI's own template, offered first: read from ComfyUI, its empty pose window fixed, everything mapped.
    await click((await visible('#wfpAddFirst')) ? '#wfpAddFirst' : '#wfpAdd');
    await waitFor('!document.querySelector("#wfTemplates").hidden && document.querySelectorAll("#wfTplList button").length === 2', 'ComfyUI\'s templates for the model come first');
    await click('#wfTplList button[data-template="video_wan_animate2"]');
    await waitFor('!document.querySelector("#wfSetup").hidden', 'the setup');
    assert((await text('#wfWarnings')).includes('pose window ended where it started'), 'the template\'s empty pose window is fixed, and it says so');
    eq(await value('#mapMotion'), '10:103|text', 'the Motion line goes to the pose prompt');
    eq(await value('#mapVideo'), '2|file', 'the motion video goes to Load Video');
    eq(await js('[...document.querySelectorAll("#mapPrompt select")].map(s => s.value).join()'), '10:102|text', 'the rest to the prompt');
    eq(await value('#samplerCtl .sp-field[data-kind="poseEnd"] input'), '1', 'pose end is 1 now');
    assert(await visible('#samplerCtl .sp-field[data-kind="pose"]') && await visible('#samplerCtl .sp-field[data-kind="identity"]'), 'pose and character strength can be tuned');
    await shot('46-wan-template-setup');
    await click('#wfSave');
    await toastText('is ready');

    // Render without a motion video: a clear message, no ComfyUI job.
    await setFiles('#imageInput', [portrait]);
    await waitFor('!document.querySelector(".dz-preview").hidden && document.querySelector("#roleBlock").hidden', 'the character is in (one way to use it: no role to pick)');
    assert((await text('#roleHint')).includes('performs the motion video'), 'the hint says what happens');
    assert((await text('#wfpWarn')).includes('needs a motion video'), 'step 5 says the workflow needs a motion video');

    // A motion video recorded in the browser: a WebM with no duration in its header, like many recorders make.
    await js(`(async () => {
      const c = document.createElement('canvas'); c.width = 180; c.height = 320; c.style.cssText = 'position:fixed;left:-999px'; document.body.append(c); // frames are only recorded from a canvas on the page
      const ctx = c.getContext('2d');
      const rec = new MediaRecorder(c.captureStream(15), { mimeType: 'video/webm' });
      const chunks = [];
      rec.ondataavailable = e => chunks.push(e.data);
      rec.start();
      for (let i = 0; i < 20; i++) { ctx.fillStyle = 'hsl(' + i * 18 + ' 80% 50%)'; ctx.fillRect(0, 0, 180, 320); ctx.fillStyle = '#fff'; ctx.fillRect(20 + i * 6, 100, 40, 120); await new Promise(r => setTimeout(r, 70)); }
      rec.stop();
      await new Promise(r => { rec.onstop = r; });
      c.remove();
      const dt = new DataTransfer();
      dt.items.add(new File(chunks, 'dance.webm', { type: 'video/webm' }));
      const input = document.querySelector('#videoInput');
      input.files = dt.files;
      input.dispatchEvent(new Event('change'));
    })()`);
    await waitFor('document.querySelector("#mzInfo").textContent.startsWith("🕺")', 'the motion video is stored', 15000);
    await toastText('Motion video added');
    eq(await value('#aspect'), '4:7', 'the clip takes the character\'s shape, as in Wan-AI\'s own code (the video is cropped to it)');
    assert(!(await text('#motionHint')).includes('📐'), 'the shapes are close: nothing to warn about');
    assert(!(await visible('#wfpWarn')), 'nothing missing anymore');
    await shot('47-wan-step3');

    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'on a rooftop at dusk');
    await click('#generateBtn');
    await genDone();
    const ask = mock.log.at(-1).messages.find(m => m.role === 'user');
    eq(ask.content.filter(p => p.type === 'image_url').length, 2, 'the Brain sees the character and a contact sheet of the motion');
    assert(textOf(ask.content).includes('MOTION VIDEO') && textOf(ask.content).includes('role = "character"'), 'and is told which is which');
    const entry = (await history()).find(e => e.theme === 'on a rooftop at dusk');
    assert(entry.video?.file?.endsWith('.webm') && entry.video.sheet && entry.video.seconds > 0.5, 'the take keeps its motion video, its frames and its length');
    eq(entry.imageRole, 'character', 'and the image is the character');
    assert(await fileExists(path.join(dataDir, 'videos', entry.video.file)), 'the video is in the data folder');

    const before = comfy.prompts.length;
    await click('.take .rb-go');
    for (let i = 0; i < 100 && comfy.prompts.length === before; i++) await sleep(50);
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered', 10000);
    const sent = comfy.prompts.at(-1).prompt;
    const main = sent['10:102'].inputs.text;
    assert(main.startsWith('Character appearance description:') && main.includes('Background description:') && !/Motion:/.test(main), 'the look and setting go to the prompt');
    assert(sent['10:103'].inputs.text.startsWith('A woman doing'), 'the Motion line goes to the pose prompt');
    eq(sent['2'].inputs.file, `prompt-maker_${entry.video.file}`, 'the motion video goes to ComfyUI');
    assert(comfy.uploads.includes(`prompt-maker_${entry.video.file}`) && await fileExists(path.join(comfyRoot, 'input', `prompt-maker_${entry.video.file}`)), 'uploaded to its input folder');
    eq(sent['10:106'].inputs.pose_end_percent, 1, 'the pose window is fixed in what is sent');
    eq(`${sent['10:106'].inputs.width}×${sent['10:106'].inputs.height}`, '480×848', '480p in the character\'s shape');
    await click('.take .rtile img');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    assert(await visible('[data-lb="character"]'), 'a still can become a character for Wan Animate 2');
    await press('Escape');

    // New clears the motion video too, and History puts it back.
    await click('#newBtn');
    await waitFor('document.querySelector("#motionBlock .mz-preview").hidden', 'cleared');
    await click('.tabs button[data-view="history"]');
    await waitFor('[...document.querySelectorAll(".hcard")].some(c => c.textContent.includes("on a rooftop at dusk"))', 'the card');
    const n = await js('[...document.querySelectorAll(".hcard")].findIndex(c => c.textContent.includes("on a rooftop at dusk")) + 1');
    await click(`.hcard:nth-of-type(${n}) button.open`);
    await waitFor('document.querySelector(".model-card.active")?.dataset.id === "wan-animate-2" && document.querySelector("#mzInfo").textContent.startsWith("🕺")', 'the motion video is back with the card');

    // Deleting the card takes the video with it, here and in ComfyUI.
    await click('.tabs button[data-view="history"]');
    await js('localStorage.setItem("pm.deleteWarned", "true")'); // the dialog is covered by the delete test
    await click(`.hcard:nth-of-type(${n}) [data-act="delete"]`);
    await click(`.hcard:nth-of-type(${n}) [data-act="delete"]`);
    await waitFor('![...document.querySelectorAll(".hcard")].some(c => c.textContent.includes("on a rooftop at dusk"))', 'card gone', UNDO_WAIT);
    await toastText('Deleted');
    await emptyDeleted();
    assert(!(await fileExists(path.join(dataDir, 'videos', entry.video.file))), 'the motion video is gone from the data folder');
    assert(!(await fileExists(path.join(comfyRoot, 'input', `prompt-maker_${entry.video.file}`))), 'and from ComfyUI\'s input folder');
    assert(!(await fileExists(path.join(dataDir, 'images', entry.video.sheet))), 'and its frames');
    await click('.tabs button[data-view="create"]');
    if (await visible('#videoClear')) await click('#videoClear');
    if (await visible('.dz-preview')) await click('#imageClear');
    await click('.model-card[data-id="krea2-raw"]');
    assert(await js('document.querySelector("#motionBlock").hidden'), 'other models don\'t ask for a motion video');
  });

  await test('comfy: each job tags its end nodes, so ComfyUI saves again a render it has just done (no 404 after Clean up)', async () => {
    const g = { 1: { class_type: 'KSampler', inputs: { seed: 5, model: ['2', 0] } }, 2: { class_type: 'Loader', inputs: {} }, 9: { class_type: 'SaveImage', inputs: { images: ['1', 0], filename_prefix: 'x' } } };
    const a = comfyLib.tagRun(g), b = comfyLib.tagRun(g);
    assert(a[9].inputs.pm_run && a[9].inputs.pm_run !== b[9].inputs.pm_run, 'the Save node gets a new tag each job');
    eq(`${a[1].inputs.pm_run}|${a[2].inputs.pm_run}|${a[9].inputs.filename_prefix}`, 'undefined|undefined|x', 'the rest is untouched, so ComfyUI still remembers it');
    eq(g[9].inputs.pm_run, undefined, 'the workflow itself is left as it was');
  });
  await test('workflows: a size picked goes past a node that only takes a shape (Krea Dual Resolution Selector) into what it fed', async () => {
    const w = {
      prompt: {
        1: { class_type: 'KreaDualResolutionSelector', inputs: { aspect_ratio: '2:3', base_megapixels: 2, final_megapixels: 3, multiple: 16 } },
        2: { class_type: 'EmptyLatentImage', inputs: { batch_size: 1, width: ['1', 0], height: ['1', 1] } },
        3: { class_type: 'KreaTwoStageSampler', inputs: { seed: 0, latent_image: ['2', 0], final_width: ['1', 2], final_height: ['1', 3] } },
        4: { class_type: 'CLIPTextEncode', inputs: { text: '' } },
      },
      mapping: { prompt: [{ node: '4', input: 'text' }], motion: [], image: null, images: [], video: null, audio: null, width: null, height: null, aspect: { node: '1', input: 'aspect_ratio' }, frames: null, seconds: null, fps: null, seed: [{ node: '3', input: 'seed' }] },
      options: { snap: 16, frameRule: 'exact', fps: 24 },
    };
    const { prompt, applied } = wfLib.buildPrompt(w, { text: 'a robot', resolution: '832×1216', aspectRatio: '13:19', seed: 5 });
    eq(`${prompt['2'].inputs.width}×${prompt['2'].inputs.height}`, '832×1216', 'the latent gets the size');
    eq(`${prompt['3'].inputs.final_width}×${prompt['3'].inputs.final_height}`, '832×1216', 'and the sampler\'s final size');
    eq(applied.size, '832×1216', 'and it says so');
    const plain = wfLib.buildPrompt(w, { text: 'a robot', resolution: '720p', aspectRatio: '16:9', seed: 5 }).prompt;
    eq(JSON.stringify(plain['2'].inputs.width), '["1",0]', 'a size that is no width × height leaves the node to do it');
  });

  await test('workflows: a video made in pieces gets the same prompt and size in each; extra saves are left out; a model in a subfolder is found', async () => {
    // Two copies of one part (a long video in pieces), each with its own prompt and size inputs, joined by a Batch node.
    const piece = n => ({
      [`${n}:1`]: { class_type: 'CLIPTextEncode', inputs: { text: 'a dancer', clip: ['9', 1] }, _meta: { title: 'CLIP Text Encode (Prompt)' } },
      [`${n}:2`]: { class_type: 'CLIPTextEncode', inputs: { text: 'blurry', clip: ['9', 1] }, _meta: { title: 'CLIP Text Encode (Negative Prompt)' } },
      [`${n}:3`]: { class_type: 'PrimitiveInt', inputs: { value: 896 }, _meta: { title: 'Int (Width)' } },
      [`${n}:4`]: { class_type: 'PrimitiveInt', inputs: { value: 512 }, _meta: { title: 'Int (Height)' } },
      [`${n}:5`]: { class_type: 'WanAnimate2ToVideo', inputs: { positive: [`${n}:1`, 0], negative: [`${n}:2`, 0], reference_image: ['7', 0], pose_video: ['8', 0], width: [`${n}:3`, 0], height: [`${n}:4`, 0] } },
      [`${n}:6`]: { class_type: 'KSampler', inputs: { seed: 1, positive: [`${n}:5`, 0], negative: [`${n}:5`, 1], model: [`${n}:7`, 0] } },
      [`${n}:7`]: { class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'speed.safetensors', strength_model: 0.8, model: ['9', 0] }, _meta: { title: 'Load LoRA' } },
    });
    const prompt = {
      ...piece(10), ...piece(20),
      7: { class_type: 'LoadImage', inputs: { image: 'x.png' } },
      8: { class_type: 'LoadVideo', inputs: { file: 'y.mp4' } },
      9: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'sam3.1.safetensors' } },
      30: { class_type: 'CreateVideo', inputs: { images: ['10:6', 0] } },
      31: { class_type: 'SaveVideo', inputs: { video: ['30', 0] }, _meta: { title: 'Save Video (First piece)' } },
      32: { class_type: 'BatchImagesNode', inputs: { 'images.image0': ['10:6', 0], 'images.image1': ['20:6', 0] } },
      33: { class_type: 'CreateVideo', inputs: { images: ['32', 0] } },
      34: { class_type: 'SaveVideo', inputs: { video: ['33', 0] }, _meta: { title: 'Save Video (Final)' } },
      40: { class_type: 'ImageStitch', inputs: { image1: ['32', 0], image2: ['8', 0] } },
      41: { class_type: 'SaveVideo', inputs: { video: ['40', 0] }, _meta: { title: 'Side by side' } },
    };
    // The second piece carries on from the first (SCAIL 2's "Extend"): 81 frames each, 5 repeated, its number in a primitive.
    for (const n of [10, 20]) prompt[`${n}:5`].inputs.length = 81;
    Object.assign(prompt['20:5'].inputs, { previous_frames: ['10:6', 0], previous_frame_count: 5, pose_video: ['20:9', 0] });
    prompt['20:8'] = { class_type: 'PrimitiveInt', inputs: { value: 2 }, _meta: { title: 'Int' } };
    prompt['20:9'] = { class_type: 'ImageFromBatch', inputs: { image: ['8', 0], batch_index: ['20:8', 0], length: 81 } };
    const notes = wfLib.repair(prompt);
    assert(!prompt['41'] && !prompt['31'] && prompt['34'], `only the full render is saved (${Object.keys(prompt).filter(k => /^3|^4/.test(k)).join()})`);
    eq(notes.length, 2, 'and both are said');
    const { mapping, warnings } = wfLib.analyze(prompt);
    eq(mapping.prompt.length, 1, 'one prompt slot');
    assert(warnings.some(w => w.includes('renders in 2 pieces')), 'the setup says it renders in pieces');
    const w = { prompt, mapping: { ...mapping, width: { node: '10:3', input: 'value' }, height: { node: '10:4', input: 'value' } }, options: { snap: 16, fps: 24, frameRule: 'exact' }, overrides: {}, loras: {} };
    const built = wfLib.buildPrompt(w, { text: 'a robot', imageName: 'c.png', aspectRatio: '16:9', resolution: '480p', seed: 3 }).prompt;
    eq(`${built['10:1'].inputs.text}|${built['20:1'].inputs.text}`, 'a robot|a robot', 'every piece gets the prompt');
    eq(`${built['20:3'].inputs.value}×${built['20:4'].inputs.value}`, '848×480', 'and the size');
    eq(built['20:2'].inputs.text, 'blurry', 'never the negative');
    // A longer video gets more pieces like the last, each carrying on from the one before, all joined.
    eq(wfLib.clipFrames(prompt), 'all', 'it covers any length');
    const long = wfLib.buildPrompt(w, { text: 'a robot', videoFrames: 400 });
    eq(long.applied.pieces, 6, '81 + 5 × 76 frames cover 400');
    eq(JSON.stringify(long.prompt['pm2:5'].inputs.previous_frames), '["pm1:6",0]', 'a new piece carries on from the one before');
    eq(long.prompt['pm3:8'].inputs.value, 5, 'and knows which piece it is');
    eq(JSON.stringify(long.prompt['pm3:5'].inputs.positive), '["20:1",0]', 'with the same prompt (shared, not copied)');
    eq(JSON.stringify(long.prompt['32'].inputs['images.image5']), '["pm4:6",0]', 'all joined into one video');
    assert(!long.prompt['pm1:7'], 'the LoRA stays shared, not copied');
    eq(wfLib.buildPrompt(w, { text: 'a robot', videoFrames: 120 }).applied.pieces, 2, 'a short video keeps its two');
    // With ffmpeg, each piece is saved on its own and Prompt Maker joins them: ComfyUI never holds the whole video twice.
    prompt['33'].inputs.audio = ['8', 1];
    const split = wfLib.buildPrompt(w, { text: 'a robot', videoFrames: 400, joinInApp: true });
    assert(!split.prompt['32'] && !split.prompt['33'] && !split.prompt['34'], 'no Batch node gluing the pieces in ComfyUI');
    eq(split.parts.saves.join(), 'pmsave001,pmsave002,pmsave003,pmsave004,pmsave005,pmsave006', 'a Save Video per piece, in order');
    eq(['pmvideo001', 'pmvideo002', 'pmvideo006'].map(id => split.prompt[id].inputs.images[0]).join(), '10:6,20:6,pm4:6', 'each makes a video of its own piece');
    assert(!('audio' in split.prompt.pmvideo002.inputs) && split.parts.audio, 'the sound is left for the joined video');
    eq(split.prompt.pmsave003.inputs.filename_prefix, 'video/ComfyUI_piece003', 'each piece has its own file name');
    eq(JSON.stringify(split.prompt.pmsave003.inputs.video), '["pmvideo003",0]', 'and saves its own video');
    assert(!wfLib.buildPrompt(w, { text: 'a robot', videoFrames: 400 }).parts, 'without ffmpeg, ComfyUI joins them as before');
    delete prompt['33'].inputs.audio;
    // ComfyUI's Distilled template is one piece of 81 frames: a second one carrying on from it is made, then as many as
    // the video needs, the last only as long as what's left.
    const distilled = JSON.parse(await fs.readFile(new URL('../workflows/wan-animate-2/motion-transfer.json', import.meta.url), 'utf8'));
    eq(wfLib.clipFrames(distilled.prompt), 'all', 'the Distilled template covers any length');
    const dw = { ...distilled, id: 'd', overrides: {}, loras: [] };
    const lengths = vf => Object.values(wfLib.buildPrompt(dw, { text: 'a robot', videoFrames: vf }).prompt).filter(n => n.class_type === 'WanAnimate2ToVideo').map(n => n.inputs.length).join();
    eq(lengths(42), '41', 'a short video: one piece, no longer than it');
    eq(lengths(150), '81,69', 'two pieces, the second as long as what\'s left');
    eq(lengths(402), '81,81,81,81,81', '400 frames: five');
    const chained = wfLib.buildPrompt(dw, { text: 'a robot', videoFrames: 402, joinInApp: true });
    eq(JSON.stringify([chained.prompt['pm1:247'].inputs.continue_motion, chained.prompt['pm1:247'].inputs.video_frame_offset]), '[["pmnext:299",0],["pmnext:247",5]]', 'each carries on from the one before, where it stopped in the video');
    eq(chained.parts.saves.length, 5, 'saved piece by piece, for Prompt Maker to join');
    eq(JSON.stringify(chained.prompt.pmvideo002.inputs.images), '["pmnext:trim",0]', 'without the frame it repeats');
    // Each piece loads the same LoRA: one row, and a change reaches every piece.
    const { leads } = wfLib.loraGroups(prompt);
    eq(leads.map(l => `${l.key}×${l.pieces}`).join(), '10:7×2', 'the LoRA shows once, for both pieces');
    const tuned = wfLib.buildPrompt({ ...w, loras: { tweaks: { '10:7': { on: true, strength: 0.5 } }, added: [] } }, { text: 'a robot' });
    eq(`${tuned.prompt['10:7'].inputs.strength_model}|${tuned.prompt['20:7'].inputs.strength_model}`, '0.5|0.5', 'its strength goes to both');
    eq(tuned.applied.loras.length, 1, 'and the render lists it once');
    const off = wfLib.buildPrompt({ ...w, loras: { tweaks: { '10:7': { on: false, strength: 0.8 } }, added: [] } }, { text: 'a robot' }).prompt;
    assert(!off['10:7'] && !off['20:7'], 'switched off, it leaves both pieces');
    const zero = wfLib.buildPrompt({ ...w, loras: { tweaks: { '10:7': { on: true, strength: 0 } }, added: [{ name: 'detail.safetensors', strength: 0, on: true }] } }, { text: 'a robot' });
    eq(`${zero.prompt['10:7']?.inputs.strength_model}|${zero.prompt['20:7']?.inputs.strength_model}`, '0|0', 'left on at 0, it still goes in at 0: some LoRAs change the render even there');
    assert(Object.values(zero.prompt).some(n => n.inputs?.lora_name === 'detail.safetensors' && n.inputs.strength_model === 0), 'so does an added one');
    eq(zero.applied.loras.length, 2, 'and the render lists both');
    const info = { CheckpointLoaderSimple: { input: { required: { ckpt_name: [['other.safetensors', 'wan-2.1/sam3.1.safetensors']] } } }, CLIPVisionLoader: { input: { required: { clip_name: [[]] } } } };
    built[11] = { class_type: 'CLIPVisionLoader', inputs: { clip_name: 'clip_vision_h.safetensors' }, _meta: { title: 'Load CLIP Vision' } };
    const check = modelsLib.checkModels(built, info, [{ name: 'clip_vision_h.safetensors', url: 'https://huggingface.co/x/clip_vision_h.safetensors', directory: 'clip_vision' }]);
    eq(JSON.stringify(check.fixes.map(f => f.to)), '["wan-2.1/sam3.1.safetensors"]', 'a model kept in a subfolder is found there');
    eq(check.missing.map(m => `${m.file}→${m.folder}`).join(), 'clip_vision_h.safetensors→clip_vision', 'a missing one is named, with where it goes');
    assert(check.missing[0].url.startsWith('https://huggingface.co/') && check.missing[0].download, 'and its download link, one Prompt Maker may use');
    assert(!modelsLib.checkModels(built, info, [{ name: 'clip_vision_h.safetensors', url: 'https://example.com/clip_vision_h.safetensors', directory: 'clip_vision' }]).missing[0].download, 'a link elsewhere is shown, not downloaded');
  });

  await test('a long video\'s pieces are joined into one, with the motion video\'s sound', async () => {
    if (!(await videotools.hasFfmpeg())) return console.log('    (skipped: no ffmpeg)');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-join-'));
    const ff = args => new Promise((resolve, reject) => spawn('ffmpeg', ['-y', '-v', 'error', ...args]).on('close', c => (c ? reject(new Error(`ffmpeg ${c}`)) : resolve())));
    const pieces = [];
    for (const [k, frames] of [24, 20, 10].entries()) {
      const file = path.join(dir, `p${k}.mp4`);
      await ff(['-f', 'lavfi', '-i', `testsrc=size=320x176:rate=24`, '-frames:v', String(frames), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
      pieces.push(file);
    }
    const sound = path.join(dir, 'motion.mp4');
    await ff(['-f', 'lavfi', '-i', 'testsrc=size=320x176:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', sound]);
    const out = path.join(dir, 'joined.mp4');
    await videotools.join(pieces, out, { audioFrom: sound });
    const count = await new Promise(resolve => { let o = ''; spawn('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', out]).stdout.on('data', d => { o += d; }).on('close', () => resolve(Number(o.trim()))); });
    eq(count, 54, 'every frame of every piece, in one video');
    const streams = await new Promise(resolve => { let o = ''; spawn('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', out]).stdout.on('data', d => { o += d; }).on('close', () => resolve(JSON.parse(o))); });
    assert(streams.streams.some(st => st.codec_type === 'audio'), 'with the motion video\'s sound');
    assert(Number(streams.format.duration) < 2.6, `cut to the video's 2.25 s, not the sound's 6 (${streams.format.duration})`);
    const silent = path.join(dir, 'silent.mp4');
    await videotools.join(pieces, silent, { audioFrom: pieces[0] }); // a motion video without sound
    const quiet = await videotools.probe(silent);
    assert(quiet && quiet.width === 320, 'a motion video without sound still gives the joined video');
    await fs.rm(dir, { recursive: true, force: true });
  });

  await test('character animation: SCAIL 2 keeps the picture\'s background or the video\'s, as picked', async () => {
    // A character-replacement workflow: replacement_mode from one boolean per piece, wired to its mask and its sampler.
    const prompt = {
      7: { class_type: 'LoadImage', inputs: { image: 'x.png' } },
      8: { class_type: 'LoadVideo', inputs: { file: 'y.mp4' } },
    };
    for (const n of [10, 20]) Object.assign(prompt, {
      [`${n}:1`]: { class_type: 'CLIPTextEncode', inputs: { text: 'a dancer' } },
      [`${n}:2`]: { class_type: 'PrimitiveBoolean', inputs: { value: true } },
      [`${n}:3`]: { class_type: 'SCAIL2ColoredMask', inputs: { sort_by: 'left_to_right', replacement_mode: [`${n}:2`, 0] } },
      [`${n}:4`]: { class_type: 'WanSCAILToVideo', inputs: { positive: [`${n}:1`, 0], reference_image: ['7', 0], pose_video: ['8', 0], pose_video_mask: [`${n}:3`, 0], replacement_mode: [`${n}:2`, 0] } },
    });
    const w = { id: 'w', prompt, mapping: { prompt: [{ node: '10:1', input: 'text' }], seed: [] }, options: { snap: 16, fps: 24, frameRule: 'exact' }, overrides: {}, loras: {} };
    const bg = wfLib.summary(w).background;
    eq(`${bg.value}|${bg.original}|${bg.keys.join()}`, 'video|video|10:2|value,20:2|value', 'it keeps the video\'s, as the workflow has it, set in each piece');
    const picked = { ...w, overrides: { '10:2|value': false, '20:2|value': false } };
    eq(wfLib.summary(picked).background.value, 'picture', 'picking the picture shows');
    const sent = wfLib.buildPrompt(picked, { text: 'a robot' }).prompt;
    eq(`${sent['10:2'].inputs.value}|${sent['20:2'].inputs.value}`, 'false|false', 'and every piece animates the picture');
    eq(wfLib.summary({ ...w, prompt: { 1: { class_type: 'WanAnimate2ToVideo', inputs: { reference_image: ['7', 0], pose_video: ['8', 0] } } } }).background, null, 'Wan Animate 2 has no such choice');
    // Written on the node itself, without a primitive.
    const direct = { 1: { class_type: 'WanSCAILToVideo', inputs: { replacement_mode: false } } };
    eq(wfLib.summary({ ...w, prompt: direct }).background.keys.join(), '1|replacement_mode', 'a switch on the node itself is found too');
  });

  await test('models: a workflow needing a model ComfyUI lacks: step 5 says so, ⬇ Download puts it in ComfyUI, then it renders', async () => {
    await click('.tabs button[data-view="create"]');
    if (await visible('.dz-preview')) await click('#imageClear');
    await click('.model-card[data-id="krea2-raw"]');
    await click((await visible('#wfpAddFirst')) ? '#wfpAddFirst' : '#wfpAdd');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    await click('.wf-tabs button[data-value="upload"]');
    await setFiles('#wfFile', [bigModelWorkflowFile]);
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    const setup = await text('#wfWarnings');
    assert(setup.includes('isn\'t in ComfyUI yet') && setup.includes('big_model.safetensors'), `the setup says which model is missing: ${setup}`);
    await type('#wfName', 'Needs a big model');
    await click('#wfSave');
    await toastText('is ready');
    await waitFor('!document.querySelector("#wfpModels").hidden', 'step 5 says a model is missing');
    const notice = await text('#wfpModels');
    assert(notice.includes('big_model.safetensors') && notice.includes('models/checkpoints'), `which, and where it goes: ${notice}`);
    await shot('48-missing-model');

    // Rendering before it's there: a clear message, nothing sent to ComfyUI.
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'a quiet harbor at dawn');
    await click('#generateBtn');
    await genDone();
    const before = comfy.prompts.length;
    await click('.take .rb-go');
    await waitFor('(document.querySelector("#stageError")?.textContent || "").includes("isn\'t in ComfyUI yet")', 'the render says what is missing');
    eq(comfy.prompts.length, before, 'nothing was sent to ComfyUI');
    const said = await text('#stageError');
    assert(said.includes('A file to get first') && said.includes('(the model)') && !said.includes('big_model') && said.includes('Fine-tune → Rendering'), `in plain words, no file names: ${said}`);
    await shot('48b-files-to-get');
    await click('#stageError .e-files');
    await waitFor('document.querySelector("#modelFilesDlg").open && document.querySelector("#mfList .mf-model.focus h3")?.textContent.includes("Krea 2 RAW")', 'its ⬇ Get the files opens ⬇ Model files with this model first', 10000);
    await click('#mfClose');
    await click('#stageError .x');

    await click('#wfpModels [data-act="mm-get"]');
    await toastText('is in ComfyUI now');
    await waitFor('document.querySelector("#wfpModels").hidden', 'once it\'s there, the notice goes', 10000);
    const got = path.join(comfyRoot, 'models', 'checkpoints', 'big_model.safetensors');
    eq((await fs.stat(got)).size, MODEL_BYTES.length, 'the whole file is in ComfyUI\'s checkpoints folder');
    assert(!(await fileExists(`${got}.part`)), 'and nothing half-done next to it');
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered', 10000);
    eq(comfy.prompts.at(-1).prompt['4'].inputs.ckpt_name, 'big_model.safetensors', 'with that model');
    const refused = await js(`fetch("/api/comfy/downloads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "x.safetensors", folder: "checkpoints", url: "https://example.com/x.safetensors" }) }).then(async r => [r.status, (await r.json()).error])`);
    assert(refused[0] === 400 && refused[1].includes('only downloads models from Hugging Face'), `other sites are refused: ${refused[1]}`);
  });

  await test('⬇ Model files: every model\'s files in one list, ✓ for the ones here, size and ⬇ Get for the rest', async () => {
    const got = path.join(comfyRoot, 'models', 'checkpoints', 'big_model.safetensors');
    try {
    await click('.tabs button[data-view="models"]');
    await click('#catalogFiles');
    await waitFor('document.querySelector("#modelFilesDlg").open && document.querySelectorAll("#mfList .mf-model").length > 0', 'the list, one section per model');
    const section = `[...document.querySelectorAll("#mfList .mf-model")].find(s => s.querySelector("h3").textContent.includes("Krea 2 RAW"))`;
    assert(await js(`${section}.textContent.includes("big_model.safetensors")`), 'the file the workflow loads');
    assert(await js(`${section}.textContent.includes("✓ Here")`), 'is here (downloaded in the test before)');
    assert(await js(`${section}.textContent.includes("The model")`), 'with what it is, in plain words');
    assert(await js(`${section}.querySelector(".mf-sum").textContent.includes("All")`), `and the model says all its files are here: ${await js(`${section}.querySelector(".mf-sum").textContent`)}`);
    await shot('49-model-files');
    await click('#mfClose');

    // Gone again: the list says so, with the size, and gets it back.
    await fs.rm(got, { force: true });
    await click('.tabs button[data-view="settings"]');
    await waitFor('!document.querySelector(\'[data-act="model-files"]\').hidden', 'Services offers the list too');
    await click('[data-act="model-files"]');
    await waitFor(`document.querySelector("#modelFilesDlg").open && ${section} && ${section}.querySelector('[data-act="mf-get"]')`, 'now with ⬇ Get', 10000);
    const row = `${section}.querySelector('[data-act="mf-get"]').closest("li")`;
    assert(await js(`${row}.querySelector(".mf-size").textContent.length > 0`), `with its size: ${await js(`${row}.textContent`)}`);
    assert(/^1 of \d+ files to get/.test(await js(`${section}.querySelector(".mf-sum").textContent`)), `the model counts it: ${await js(`${section}.querySelector(".mf-sum").textContent`)}`);
    await js(`${section}.querySelector('[data-act="mf-get"]').click()`);
    await toastText('is in ComfyUI now');
    await waitFor(`${section}.textContent.includes("✓ Here")`, 'here again', 10000);
    eq((await fs.stat(got)).size, MODEL_BYTES.length, 'the whole file is back in ComfyUI\'s checkpoints folder');
    await click('#mfClose');
    } finally {
      await js('document.querySelector("#modelFilesDlg").close(); 1'); // (a failure above would leave it over every test after this one)
    }
    await click('.tabs button[data-view="create"]');
  });

  await test('⬇ Model files: 🗑 Delete takes files you no longer need off the disk: one file no workflow loads, then a model\'s own', async () => {
    const got = path.join(comfyRoot, 'models', 'checkpoints', 'big_model.safetensors');
    const left = path.join(comfyRoot, 'models', 'checkpoints', 'old', 'left_over.safetensors'); // from a model you stopped using
    await fs.mkdir(path.dirname(left), { recursive: true });
    await fs.writeFile(left, Buffer.alloc(3_000_000));
    const section = `[...document.querySelectorAll("#mfList .mf-model")].find(s => s.querySelector("h3").textContent.includes("Krea 2 RAW"))`;
    const row = `[...${section}.querySelectorAll("li")].find(li => li.textContent.includes("big_model.safetensors"))`;
    const dlg = 'document.querySelector("#modelDeleteDlg")';
    try {
    await click('.tabs button[data-view="models"]');
    if (!(await visible('#catalogFiles'))) await click('#backToModels');
    await click('#catalogFiles');
    await waitFor(`document.querySelector("#modelFilesDlg").open && ${section} && ${row} && ${row}.querySelector('[data-act="mf-del"]')`, 'the file that is here has 🗑', 10000);
    assert(/MB|GB/.test(await js(`${row}.querySelector(".mf-size").textContent`)), `and says what it takes on the disk: ${await js(`${row}.textContent`)}`);
    assert((await text('#mfTotal')).includes('The model files listed here take'), `the bottom line adds it up: ${await text('#mfTotal')}`);

    // A file no workflow loads is listed on its own, and goes with one 🗑 and a yes.
    await waitFor('document.querySelector("#mfList .mf-others")', 'the files no workflow loads');
    assert(await js('document.querySelector("#mfList .mf-others").textContent.includes("left_over.safetensors") && document.querySelector("#mfList .mf-others .mf-sum").textContent.includes("3 MB")'), `with its size: ${await js('document.querySelector("#mfList .mf-others").textContent')}`);
    assert(!(await js('document.querySelector("#mfList .mf-others").textContent.includes("big_model")')), 'not the files a workflow loads');
    await js('document.querySelector("#mfList .mf-others [data-act=\\"mf-del\\"]").click()');
    await waitFor(`${dlg}.open`, 'it asks first');
    eq(await text('#mdTitle'), '🗑 Delete this file?', 'the question');
    assert(await js(`${dlg}.textContent.includes("left_over.safetensors") && ${dlg}.textContent.includes("There is no undo")`), `what goes, and that it is for good: ${await text('#mdAfter')}`);
    assert(await js('document.querySelector("#mdWipeRow").hidden'), 'nothing about the DoD wipe while it is off');
    await shot('49b-model-delete');
    await click('#mdKeep');
    assert(await fileExists(left), 'Keep it: nothing is deleted');
    await js('document.querySelector("#mfList .mf-others [data-act=\\"mf-del\\"]").click()');
    await waitFor(`${dlg}.open`, 'asked again');
    await click('#mdGo');
    await toastText('Deleted left_over.safetensors');
    assert((await toastText('free again')).includes('3 MB'), 'the toast says how much room came back');
    assert(!(await fileExists(left)) && !(await fileExists(path.dirname(left))), 'the file is gone from the disk, and the folder it was alone in');
    await waitFor(`${section} && ${row} && !document.querySelector("#mfList .mf-others")`, 'and from the list', 10000); // (the list is drawn again)
    assert(await fileExists(got), 'the model a workflow loads is untouched');

    // A model: its own files are ticked, the button says how much goes; afterwards the model has ⬇ Get again.
    await js(`${section}.querySelector('[data-act="mf-del-model"]').click()`);
    await waitFor(`${dlg}.open`, 'the model\'s list');
    assert((await text('#mdTitle')).includes('Krea 2 RAW'), `named after the model: ${await text('#mdTitle')}`);
    assert(await js('[...document.querySelectorAll("#mdList li")].some(li => li.textContent.includes("big_model.safetensors") && li.querySelector("input").checked)'), 'its file, ticked');
    assert((await text('#mdAfter')).includes("Krea 2 RAW can't render until you get"), `who can't render then: ${await text('#mdAfter')}`);
    const label = await text('#mdGo');
    await js('document.querySelector("#mdList input").click()');
    assert(await js('document.querySelector("#mdGo").disabled'), 'nothing ticked: nothing to delete');
    await js('document.querySelector("#mdList input").click()');
    eq(await text('#mdGo'), label, 'ticked again');
    await click('#mdGo');
    await toastText('Deleted big_model.safetensors');
    assert(!(await fileExists(got)), 'gone from ComfyUI\'s checkpoints folder');
    await waitFor(`${section} && ${row} && ${row}.querySelector('[data-act="mf-get"]') && !${row}.querySelector('[data-act="mf-del"]')`, 'the row offers ⬇ Get again', 10000);
    assert(/^1 of \d+ files to get/.test(await js(`${section}.querySelector(".mf-sum").textContent`)), 'and the model counts it as missing');

    // Only model files in ComfyUI's model folders, whatever the page asks for.
    const refused = await js(`fetch("/api/models/files/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paths: [${q(path.join(tmp, 'settings.json'))}] }) }).then(async r => [r.status, (await r.json()).error])`);
    assert(refused[0] === 400 && refused[1].includes('leaves it alone'), `anything else is refused: ${refused[1]}`);

    // Back, for the tests that follow.
    await js(`${row}.querySelector('[data-act="mf-get"]').click()`);
    await toastText('is in ComfyUI now');
    await waitFor(`${section} && ${row} && ${row}.textContent.includes("✓ Here")`, 'here again', 10000);

    // Start directly in Models with seven passes already saved. Settings need never be opened.
    await fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dodWipe: true, dodPasses: 7 }) });
    await goto(`${APP}/#models`);
    await click('#catalogFiles');
    await waitFor('document.querySelector("#modelFilesDlg").open', 'model list after reload');
    for (const [name, wipe] of [['wiped_one.safetensors', true], ['plain_one.safetensors', false]]) {
      const file = path.join(comfyRoot, 'models', 'checkpoints', name);
      await fs.writeFile(file, Buffer.alloc(wipe ? 300_000_000 : 2_000_000, 1)); // (the wiped one big enough to see its progress bar move)
      await click('#mfClose');
      await click('#catalogFiles');
      await waitFor(`document.querySelector("#modelFilesDlg").open && document.querySelector("#mfList .mf-others")?.textContent.includes(${q(name)})`, `${name} is listed`, 10000);
      await js('document.querySelector("#mfList .mf-others [data-act=\\"mf-del\\"]").click()');
      await waitFor(`${dlg}.open && !document.querySelector("#mdWipeRow").hidden && document.querySelector("#mdWipe").checked`, 'the dialog says the wipe is on, ticked');
      assert((await text('#mdWipeWord')).includes('seven times'), 'the saved pass count is shown for model files');
      assert((await text('#mdWipeHint')).includes('ordinary delete'), `and that an ordinary delete will do for these: ${await text('#mdWipeHint')}`);
      if (wipe) await shot('49c-model-delete-wipe');
      else await click('#mdWipe');
      // 🛡 The progress bar: everything it says while the delete goes, and where it sits.
      await js(`(() => {
        const bar = document.querySelector('#wipeBar');
        window.wipeSeen = [];
        const look = () => { if (!bar.hidden) window.wipeSeen.push([bar.closest('dialog')?.id || 'page', bar.querySelector('#wipeBarTitle').textContent, bar.querySelector('#wipeBarPct').textContent, bar.querySelector('#wipeBarNow').textContent, bar.querySelector('#wipeBarNote').textContent].join(' | ')); };
        window.wipeLook?.disconnect();
        window.wipeLook = new MutationObserver(look);
        window.wipeLook.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'value'] });
      })()`);
      await click('#mdGo');
      if (wipe) {
        await waitFor('!document.querySelector("#wipeBar").hidden && document.querySelector("#wipeBar").closest("#modelDeleteDlg") && /pass \\d of 7/.test(document.querySelector("#wipeBarNow").textContent)', 'the progress bar, in the dialog, says which pass', 20000);
        assert(await visible('#wipeBar progress'), 'a bar');
        assert(await js('document.querySelector("#mdResult").hidden'), 'instead of the one line of text');
        await shot('49d-model-delete-wipe-bar');
      }
      await toastText(`Deleted ${name}`, 60000);
      assert(!(await fileExists(file)), `${name} is gone, ${wipe ? 'written over first' : 'the ordinary way'}`);
      const said = await js('window.wipeSeen');
      if (wipe) {
        assert(said.some(x => x.startsWith('modelDeleteDlg | 🛡 DoD wipe in progress') && /Writing over wiped_one\.safetensors · pass \d of 7/.test(x)), `it named the file and the pass: ${said.slice(0, 6).join(' // ')}`);
        assert(said.some(x => x.includes('written over seven times, checked, then deleted. Leave your computer on')), 'with what happens to each file, in plain words');
        const pcts = said.map(x => parseInt(x.split(' | ')[2], 10)).filter(Number.isFinite);
        assert(pcts.length && pcts.every((n, i) => !i || n >= pcts[i - 1]) && pcts.at(-1) <= 100, `the percentage only goes up: ${[...new Set(pcts)].join(' ')}`);
        await waitFor('!document.querySelector("#wipeBar").hidden && document.querySelector("#wipeBar").classList.contains("done") && document.querySelector("#wipeBar").closest("#modelFilesDlg")', 'it ends in the list it was started from');
        eq(`${await text('#wipeBarTitle')} | ${await text('#wipeBarNow')}`, '✓ DoD wipe done | 1 file written over seven times, checked and deleted.', 'and says how it ended');
        eq(await js('document.querySelector("#wipeBarMeter").value'), 1, 'the bar full');
        await shot('49e-model-delete-wipe-done');
        await waitFor('document.querySelector("#wipeBar").hidden', 'then it goes by itself', 9000);
      } else eq(said.length, 0, 'an ordinary delete shows no DoD progress bar');
      const job = await (await fetch(`${APP}/api/models/files/delete`)).json();
      eq(job.wipe, wipe, 'as the dialog was left');
      eq(job.passes, wipe ? 7 : 0, 'the job uses the chosen count or skips the wipe');
    }
    await click('#mfClose');
    } finally {
      await fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dodWipe: false, dodPasses: 3 }) });
      await goto(APP + '/#models');
      await fs.rm(path.dirname(left), { recursive: true, force: true });
      for (const name of ['wiped_one.safetensors', 'plain_one.safetensors']) await fs.rm(path.join(comfyRoot, 'models', 'checkpoints', name), { force: true });
    }
    await click('.tabs button[data-view="create"]');
  });

  await test('models: deleting one takes its files and the LoRAs in its folder nothing uses, once you say so', async () => {
    const lora = path.join(comfyRoot, 'models', 'loras', 'zz-gone', 'left_behind.safetensors');
    await fs.mkdir(path.dirname(lora), { recursive: true });
    await fs.writeFile(lora, Buffer.alloc(2_000_000));
    try {
      await click('#newModelBtn');
      await type('#mName', 'ZZ Gone');
      await click('#saveModelBtn');
      await toastText('Saved');
      await js(`fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ loraFolders: { 'zz-gone': 'zz-gone' } }) })`);
      await reloadPage();
      await goto(`${APP}/#models`);
      await click('#modelList button[data-id="zz-gone"]');
      await click('#deleteModelBtn');
      await waitFor('document.querySelector("#modelDeleteDlg").open', 'it asks first', 10000);
      eq(await text('#mdTitle'), '🗑 Delete ZZ Gone?', 'named after the model');
      eq(await js('[...document.querySelectorAll("#mdList li")].map(li => li.querySelector("input").checked + " " + li.querySelector("code").textContent).join(", ")'), 'true left_behind.safetensors', 'the LoRA nothing uses, ticked');
      await shot('model-delete-loras');
      await click('#mdKeep');
      assert(await fileExists(lora) && await js('!!document.querySelector(\'#modelList button[data-id="zz-gone"]\')'), 'Keep it: nothing is deleted');
      await click('#deleteModelBtn');
      await waitFor('document.querySelector("#modelDeleteDlg").open', 'asked again', 10000);
      await click('#mdGo');
      await waitFor('!document.querySelector(\'#modelList button[data-id="zz-gone"]\')', 'the model is gone from the list', 10000);
      await waitFor('!document.querySelector("#modelDeleteDlg").open', 'done', 10000);
      assert(!(await fileExists(path.dirname(lora))), 'and the LoRA and its folder from the disk');
    } finally { await js('document.querySelector("#modelDeleteDlg").close(); 1'); await click('#backToModels').catch(() => {}); await fs.rm(path.dirname(lora), { recursive: true, force: true }); }
  });

  await test('🗑 in the Brain menu and on the Brains page: delete a Brain and the file that lets it see', async () => {
    const dir = path.join(lmsHome, 'models', 'example', 'Spare-GGUF'); // LM Studio's models folder (no settings.json: its own)
    const file = path.join(dir, 'Spare-Q4_K_M.gguf');
    const seer = path.join(dir, 'mmproj-Spare-f16.gguf');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(file, Buffer.alloc(2_000_000));
    await fs.writeFile(seer, Buffer.alloc(500_000));
    await fs.writeFile(path.join(dir, 'config.json'), '{}'); // goes with the folder
    await fs.writeFile(lmsListed, JSON.stringify([{ type: 'llm', modelKey: 'mock/spare', path: 'example/Spare-GGUF/Spare-Q4_K_M.gguf' }]));
    addModel({ key: 'mock/spare', display_name: 'Mock Spare 4B', publisher: 'Example Studio', type: 'llm', size_bytes: 2_500_000, capabilities: { vision: true }, loaded_instances: [], file });
    const row = 'document.querySelector(\'#llmList [data-id="mock/spare"]\')';
    const card = '#brainList .brain[data-id="mock/spare"]';
    const dlg = 'document.querySelector("#modelDeleteDlg")';
    const search = async () => {
      if (await js('document.querySelector("#llmMenu").hidden')) await click('#llmPick');
      await js('(() => { const s = document.querySelector("#llmSearch"); s.value = "Spare"; s.dispatchEvent(new Event("input")); })()');
    };
    try {
      await click('.tabs button[data-view="create"]');
      await click('#llmRefresh');
      await toastText('models found in LM Studio');
      await search();
      await waitFor(`${row}?.querySelector("button[data-del]")`, 'the Brain\'s row has 🗑', 10000);
      assert((await js(`${row}.querySelector("button[data-del]").title`)).includes('Delete from this computer'), 'it says what it does');
      await js(`${row}.querySelector("button[data-del]").click()`);
      await waitFor(`${dlg}.open`, 'it asks first');
      assert(await js('document.querySelector("#llmMenu").hidden'), 'the menu makes way for the question');
      eq(await text('#mdTitle'), '🗑 Delete Mock Spare 4B?', 'named after the Brain');
      eq(await js('[...document.querySelectorAll("#mdList li")].map(li => li.querySelector("input").checked + " " + li.querySelector("code").textContent).join(", ")'), 'true Spare-Q4_K_M.gguf, true mmproj-Spare-f16.gguf, true config.json', 'its file and the one that lets it see, both ticked (no other Brain in that folder)');
      assert((await text('#mdAfter')).includes('download it again in LM Studio'), `how to have it again: ${await text('#mdAfter')}`);
      await click('#mdKeep');
      assert(await fileExists(file), 'Keep it: nothing is deleted');

      // Only that Brain's files, whatever the page asks for.
      const refused = await js(`fetch("/api/brains/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "mock/spare", paths: [${q(path.join(tmp, 'settings.json'))}] }) }).then(async r => [r.status, (await r.json()).error])`);
      assert(refused[0] === 400 && refused[1].includes('leaves them alone'), `anything else is refused: ${refused[1]}`);

      await click('.tabs button[data-view="brains"]');
      await type('#brainSearch', 'Spare');
      await click(`${card} button[data-act="delete"]`);
      await waitFor(`${dlg}.open`, 'the Brains page opens the same confirmation');
      eq(await text('#mdTitle'), '🗑 Delete Mock Spare 4B?', 'the card opens the dialog for its Brain');
      await click('#mdGo');
      assert((await toastText('Deleted Mock Spare 4B')).includes('free again'), 'the toast says how much room came back');
      assert(!(await fileExists(file)) && !(await fileExists(seer)) && !(await fileExists(path.join(lmsHome, 'models', 'example'))), 'its files are gone, and the folders they were alone in');
      assert(await fileExists(path.join(lmsHome, 'models')), 'LM Studio\'s models folder stays');
      await waitFor(`!document.querySelector(${q(card)})`, 'the deleted Brain disappears from the page');
      await type('#brainSearch', '');
      await click('.tabs button[data-view="create"]');
      await search();
      await waitFor(`!${row}`, 'and it is gone from the menu', 10000);
    } finally {
      await fs.rm(lmsListed, { force: true });
      await fs.rm(path.join(lmsHome, 'models', 'example'), { recursive: true, force: true });
      await js('(() => { document.querySelector("#modelDeleteDlg").close(); const s = document.querySelector("#llmSearch"); s.value = ""; s.dispatchEvent(new Event("input")); })(); 1');
      if (!(await js('document.querySelector("#llmMenu").hidden'))) await click('#llmPick');
    }
  });

  await test('⬇ Model files: a newer version of a file that is here: 🆕, then Keep both or Replace mine', async () => {
    const dir = path.join(comfyRoot, 'models', 'checkpoints');
    const got = path.join(dir, 'big_model.safetensors');
    const section = `[...document.querySelectorAll("#mfList .mf-model")].find(s => s.querySelector("h3").textContent.includes("Krea 2 RAW"))`;
    const row = `[...${section}.querySelectorAll("li")].find(li => li.textContent.includes("big_model.safetensors"))`;
    const putOut = () => fetch(`http://127.0.0.1:${COMFY_PORT}/hf/newer`, { method: 'POST' });
    try {
    await click('.tabs button[data-view="models"]');
    await click('#catalogFiles');
    await waitFor('document.querySelector("#mfTotal").textContent.includes("No newer versions")', 'up to date: it says so', 10000);
    assert(await js(`${row}.textContent.includes("✓ Here") && !${row}.querySelector('[data-act="mf-replace"]')`), 'and the file is just here');

    // Its maker puts out another one (same size): ↻ Check for updates reads yours and finds it isn't the same.
    await putOut();
    await click('#mfCheck');
    await waitFor(`${row}.querySelector('[data-act="mf-replace"]') && ${row}.querySelector('[data-act="mf-keep"]')`, 'Replace mine and Keep both', 10000);
    assert(await js(`${row}.textContent.includes("A newer one is out")`), `in plain words: ${await js(`${row}.textContent`)}`);
    assert(await js(`${section}.querySelector(".mf-sum").textContent.includes("1 newer")`), 'the model counts it');
    eq(await js('document.querySelector("#catalogFiles").dataset.new'), '1', 'and the ⬇ Model files button shows 🆕 1');

    // Not now: it stops offering this version, until asked to show it again.
    await js(`${row}.querySelector('[data-act="mf-skip"]').click()`);
    await waitFor(`${row}.querySelector('[data-act="mf-unskip"]') && !${row}.querySelector('[data-act="mf-replace"]')`, 'not offered any more', 10000);
    eq(await js('document.querySelector("#catalogFiles").dataset.new') || '', '', 'the 🆕 is gone from the button');
    await js(`${row}.querySelector('[data-act="mf-unskip"]').click()`);
    await waitFor(`${row}.querySelector('[data-act="mf-keep"]')`, 'offered again', 10000);

    // Keep both: the new one takes the name, the old one stays next to it.
    await js(`${row}.querySelector('[data-act="mf-keep"]').click()`);
    await toastText('is in ComfyUI now');
    await waitFor(`${row}.textContent.includes("✓ Here") && !${row}.querySelector('[data-act="mf-replace"]')`, 'here, nothing newer', 10000);
    assert((await fs.readFile(got)).equals(modelBytesNow()), 'the file is the new one');
    const kept = (await fs.readdir(dir)).filter(n => n.startsWith('big_model (before '));
    eq(kept.length, 1, `the old one is kept under a name that says since when: ${kept}`);
    assert((await fs.readFile(path.join(dir, kept[0]))).equals(MODEL_BYTES), 'and it is the old file');
    await fs.rm(path.join(dir, kept[0]));

    // Another one: Replace mine leaves one file.
    await putOut();
    await click('#mfCheck');
    await waitFor(`${row}.querySelector('[data-act="mf-replace"]')`, 'offered', 10000);
    await js(`${row}.querySelector('[data-act="mf-replace"]').click()`);
    await toastText('is in ComfyUI now');
    await waitFor(`${row}.textContent.includes("✓ Here") && !${row}.querySelector('[data-act="mf-replace"]')`, 'here, nothing newer', 10000);
    assert((await fs.readFile(got)).equals(modelBytesNow()), 'the file is the newest one');
    eq((await fs.readdir(dir)).filter(n => n.startsWith('big_model')).length, 1, 'and it is the only one');
    await click('#mfClose');
    } finally {
      await js('document.querySelector("#modelFilesDlg").close(); 1');
    }
    await click('.tabs button[data-view="create"]');
  });

  await test('⬇ Model files: a file behind a Hugging Face account: connect once (a token, checked), Agree on the page when asked, then ⬇ Get', async () => {
    await click('.tabs button[data-view="create"]');
    if (await visible('.dz-preview')) await click('#imageClear');
    await click('.model-card[data-id="krea2-raw"]');
    const was = (await visible('#wfpAddFirst')) ? '' : await value('#wfpSelect');
    await click(was ? '#wfpAdd' : '#wfpAddFirst');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    await click('.wf-tabs button[data-value="upload"]');
    await setFiles('#wfFile', [gatedWorkflowFile]);
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    await type('#wfName', 'Behind an account');
    await click('#wfSave');
    await toastText('is ready');
    const got = path.join(comfyRoot, 'models', 'checkpoints', 'locked_model.safetensors');
    const section = `[...document.querySelectorAll("#mfList .mf-model")].find(s => s.querySelector("h3").textContent.includes("Krea 2 RAW"))`;
    const row = `[...${section}.querySelectorAll("li")].find(li => li.textContent.includes("locked_model"))`;
    try {
      await click('.tabs button[data-view="models"]');
      await click('#catalogFiles');
      await waitFor(`document.querySelector("#modelFilesDlg").open && ${row} && ${row}.textContent.includes("Needs a free Hugging Face account")`, 'the file says it needs an account', 10000);
      assert(!(await js(`${row}.querySelector('[data-act="mf-get"]')`)), 'no ⬇ Get for it yet');
      assert(!(await js('document.querySelector("#mfHf").hidden')) && (await text('#mfHf')).includes('Connect Hugging Face'), `and the dialog offers to connect: ${await text('#mfHf')}`);
      await click('#mfHf [data-act="mf-hf-on"]');
      await waitFor('document.querySelector("#mfHfToken")', 'the token field, with two steps');
      assert((await text('#mfHf')).includes('Make a free Hugging Face account') && (await text('#mfHf')).includes('Agree and access repository') && (await js('document.querySelector("#mfHf a[href*=\'/hf/gated\']")?.textContent') || '').includes('gated') && (await text('#mfHf')).includes('Get a Read token') && (await text('#mfHf')).includes('starts with hf_') && (await text('#mfHf')).includes("Saved only in Prompt Maker's data folder"), `the three steps with the model's own page, what to paste, and where it stays: ${await text('#mfHf')}`);
      await sleep(150); // let the modal finish painting before the documentation capture
      await shot('49b-connect-hugging-face');
      await type('#mfHfToken', 'hf_wrong_token_00');
      await click('#mfHf [data-act="mf-hf-show"]'); // redraws the form, as the list's background checks do
      eq(await js('document.querySelector("#mfHfToken").type'), 'text', 'Show makes it possible to check the pasted token');
      eq(await value('#mfHfToken'), 'hf_wrong_token_00', 'a pasted token survives the form redraw');
      await click('#mfHf [data-act="mf-hf-show"]');
      await click('#mfHf [data-act="mf-hf-save"]');
      await waitFor('(document.querySelector("#mfHf .mm-err")?.textContent || "").includes("didn\'t accept that token")', 'a wrong token is refused, in words');
      assert(await js('document.activeElement === document.querySelector("#mfHfToken") && document.querySelector("#mfHfToken").selectionStart === 0 && document.querySelector("#mfHfToken").selectionEnd === document.querySelector("#mfHfToken").value.length'), 'the rejected token stays selected for the next paste');
      await cdp.send('Input.insertText', { text: 'hf_test_scoped' }); // paste over the selected rejected token, without clicking again
      eq(await value('#mfHfToken'), 'hf_test_scoped', 'a second paste replaces the rejected token');
      assert(!(await js('document.querySelector("#mfHf .mm-err")')), 'the old error leaves when a replacement is pasted');
      await click('#mfHf [data-act="mf-hf-save"]');
      await waitFor('(document.querySelector("#mfHf .mm-err")?.textContent || "").includes("fine-grained")', 'a fine-grained token without gated access is refused, with what to make instead');
      eq(await js('document.querySelector("#mfHf .mm-err a")?.href'), 'https://huggingface.co/settings/tokens', 'the Hugging Face page in it is a link');
      assert(!(await fileExists(path.join(dataDir, 'huggingface.json'))), 'and not kept');
      // An account that hasn't clicked Agree on the model's page: connected, but the file says what to do.
      await type('#mfHfToken', 'hf_test_terms');
      await click('#mfHf [data-act="mf-hf-save"]');
      await toastText('Hugging Face connected as tester');
      await waitFor(`${row} && ${row}.textContent.includes("Accept its terms first") && document.querySelector('#mfHf [data-act="mf-recheck"]')`, 'the file asks for Agree on its page, and the box has ↻ Check again', 10000);
      assert((await text('#mfHf')).includes('connected as tester'), `the box says who: ${await text('#mfHf')}`);
      const status = await js('fetch("/api/huggingface").then(r => r.json())');
      assert(status.connected && status.user === 'tester' && !JSON.stringify(status).includes('hf_test'), `the page never sees the token: ${JSON.stringify(status)}`);
      eq((await fs.stat(path.join(dataDir, 'huggingface.json'))).mode & 0o777, 0o600, 'the token file is readable by its owner only');
      assert((await text('#mfHf')).includes('One step left') && (await text('#mfHf')).includes('Agree and access repository') && (await js('document.querySelector("#mfHf a[href*=\'/hf/gated\']")?.textContent') || '').includes('gated'), `the box names the one step left, the account and the repo to agree on: ${await text('#mfHf')}`);
      // Agree clicked on the model's page since: ↻ Check again asks Hugging Face again instead of repeating its first answer.
      await fetch(`http://127.0.0.1:${COMFY_PORT}/hf/agree`, { method: 'POST' });
      await click('#mfHf [data-act="mf-recheck"]');
      await waitFor(`${row} && ${row}.querySelector('[data-act="mf-get"]')`, '↻ Check again sees the Agree and offers ⬇ Get', 10000);
      await click('#mfHf [data-act="mf-hf-off"]');
      await waitFor(`${row} && ${row}.textContent.includes("Needs a free Hugging Face account") && (document.querySelector("#mfHf")?.textContent || "").includes("Connect Hugging Face")`, 'Disconnect forgets it', 10000);
      assert(!(await fileExists(path.join(dataDir, 'huggingface.json'))), 'and the file is gone');
      // The right account: the file downloads like any other, with the token sent along.
      await click('#mfHf [data-act="mf-hf-on"]');
      await type('#mfHfToken', 'hf_test_ok');
      await click('#mfHf [data-act="mf-hf-save"]');
      await toastText('Hugging Face connected as tester');
      await waitFor(`${row} && ${row}.querySelector('[data-act="mf-get"]')`, 'now with ⬇ Get and its size', 10000);
      assert((await js(`${row}.querySelector(".mf-size").textContent`)).length > 0, `with its size: ${await js(`${row}.textContent`)}`);
      await js(`${row}.querySelector('[data-act="mf-get"]').click()`);
      await toastText('is in ComfyUI now');
      await waitFor(`${row}.textContent.includes("✓ Here")`, 'here', 10000);
      eq((await fs.stat(got)).size, MODEL_BYTES.length, 'the whole file is in ComfyUI\'s checkpoints folder');
      await click('#mfClose');
    } finally {
      await js('document.querySelector("#modelFilesDlg").close(); 1');
      await js('fetch("/api/huggingface", { method: "DELETE" })');
      await fs.rm(got, { force: true });
    }
    // The workflow goes again, so the tests after this one see Krea 2 RAW as before.
    await click('.tabs button[data-view="create"]');
    await click('#wfpEdit');
    await waitFor('document.querySelector("#wfDialog").open && !document.querySelector("#wfSetup").hidden', 'editing it');
    await click('#wfDelete');
    await click('#wfDelete');
    await toastText('Workflow removed');
    if (was) await choose('#wfpSelect', was);
  });

  await test('⬇ Model files: a model that lives on Civitai: connect the account once, then ⬇ Get, checked against the file Civitai lists', async () => {
    await click('.tabs button[data-view="create"]');
    if (await visible('.dz-preview')) await click('#imageClear');
    await click('.model-card[data-id="krea2-raw"]');
    const was = (await visible('#wfpAddFirst')) ? '' : await value('#wfpSelect');
    await click(was ? '#wfpAdd' : '#wfpAddFirst');
    await waitFor('document.querySelector("#wfDialog").open', 'dialog open');
    await click('.wf-tabs button[data-value="upload"]');
    await setFiles('#wfFile', [civitaiWorkflowFile]);
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    await type('#wfName', 'From Civitai');
    await click('#wfSave');
    await toastText('is ready');
    const got = path.join(comfyRoot, 'models', 'checkpoints', 'members_model.safetensors');
    const section = `[...document.querySelectorAll("#mfList .mf-model")].find(s => s.querySelector("h3").textContent.includes("Krea 2 RAW"))`;
    const row = `[...${section}.querySelectorAll("li")].find(li => li.textContent.includes("members_model"))`;
    try {
      await click('.tabs button[data-view="models"]');
      if (!(await visible('#catalogFiles'))) await click('#backToModels'); // (a model was open: back to the list, where ⬇ Model files is)
      await click('#catalogFiles');
      await waitFor(`document.querySelector("#modelFilesDlg").open && ${row} && ${row}.textContent.includes("Needs a free Civitai account")`, 'the file says it needs a Civitai account', 10000);
      assert(!(await js(`${row}.querySelector('[data-act="mf-get"]')`)), 'no ⬇ Get for it yet');
      assert((await js(`${row}.querySelector(".mf-size").textContent`)).length > 0, `with the size Civitai lists: ${await js(`${row}.textContent`)}`);
      assert(await js('document.querySelector("#mfHf").hidden'), 'nothing about Hugging Face: this one is Civitai\'s');
      assert(!(await js('document.querySelector("#mfCivitai").hidden')) && (await text('#mfCivitai')).includes('Krea 2 RAW') && (await text('#mfCivitai')).includes('Connect Civitai'), `the dialog says which model waits and offers to connect: ${await text('#mfCivitai')}`);
      await click('#mfCivitai [data-act="mf-cv-on"]');
      await waitFor('document.querySelector("#mfCvKey")', 'the key field, with two steps');
      assert((await text('#mfCivitai')).includes('Sign in to Civitai') && (await text('#mfCivitai')).includes('API Keys') && (await text('#mfCivitai')).includes("Saved only in Prompt Maker's data folder"), `the steps, and where the key stays: ${await text('#mfCivitai')}`);
      await type('#mfCvKey', 'civitai_wrong_key_0000000');
      await click('#mfCivitai [data-act="mf-cv-save"]');
      await waitFor('(document.querySelector("#mfCivitai .mm-err")?.textContent || "").includes("didn\'t accept that key")', 'a wrong key is refused, in words');
      assert(!(await fileExists(path.join(dataDir, 'civitai.json'))), 'and not kept');
      await type('#mfCvKey', CIVITAI_KEY);
      await click('#mfCivitai [data-act="mf-cv-save"]');
      await toastText('Civitai connected as tester');
      await waitFor(`${row} && ${row}.querySelector('[data-act="mf-get"]')`, 'now with ⬇ Get', 10000);
      assert((await text('#mfCivitai')).includes('connected as tester'), `the box says who: ${await text('#mfCivitai')}`);
      eq((await fs.stat(path.join(dataDir, 'civitai.json'))).mode & 0o777, 0o600, 'the key file is readable by its owner only');
      await js(`${row}.querySelector('[data-act="mf-get"]').click()`);
      await toastText('is in ComfyUI now');
      await waitFor(`${row}.textContent.includes("✓ Here")`, 'here', 10000);
      assert((await fs.readFile(got)).equals(civitaiBytes(1021)), 'the file Civitai lists is in ComfyUI\'s checkpoints folder, whole');
      // Disconnected, a file that isn't here asks for the account again; nothing is fetched without it.
      await fs.rm(got, { force: true });
      await click('#mfCivitai [data-act="mf-cv-off"]');
      await waitFor(`${row} && ${row}.textContent.includes("Needs a free Civitai account")`, 'Disconnect forgets it', 10000);
      assert(!(await fileExists(path.join(dataDir, 'civitai.json'))), 'and the key file is gone');
      const refused = await fetch(`${APP}/api/comfy/downloads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: APP }, body: JSON.stringify({ name: 'members_model.safetensors', folder: 'checkpoints', url: `http://127.0.0.1:${COMFY_PORT}/api/download/models/1021?fileId=10210` }) }).then(r => r.json());
      await waitFor(`fetch("/api/comfy/downloads").then(r => r.json()).then(l => l.find(d => d.id === ${JSON.stringify(refused.id)})?.state === "error")`, 'asked for anyway, it is refused', 8000);
      const why = (await fetch(`${APP}/api/comfy/downloads`).then(r => r.json())).find(d => d.id === refused.id);
      assert(why.needs === 'civitai' && why.error.includes('only to a signed-in account') && why.error.includes('⬇ Model files'), `and says why, and where to connect: ${why.error}`);
      assert(!(await fileExists(got)), 'nothing was saved');
      await click('#mfClose');
    } finally {
      await js('document.querySelector("#modelFilesDlg").close(); 1');
      await js('fetch("/api/loras/civitai", { method: "DELETE" })');
      await fs.rm(got, { force: true });
    }
    await click('.tabs button[data-view="create"]');
    await click('#wfpEdit');
    await waitFor('document.querySelector("#wfDialog").open && !document.querySelector("#wfSetup").hidden', 'editing it');
    await click('#wfDelete');
    await click('#wfDelete');
    await toastText('Workflow removed');
    if (was) await choose('#wfpSelect', was);
  });

  await test('render: ComfyUI skipping part of a workflow stops the render, with its reasons', async () => {
    await type('#theme', 'SKIPOUT a red kite over the dunes');
    await click('#generateBtn');
    await genDone();
    await click('.take .rb-go');
    await waitFor('(document.querySelector("#stageError")?.textContent || "").includes("would skip part of this workflow")', 'the render stops with ComfyUI\'s reasons');
    const msg = await text('#stageError');
    assert(msg.includes('#9 SaveImage') && msg.includes("'gone.safetensors' isn't in ComfyUI") && !msg.includes('mock_model'), `in short: ${msg}`);
    await sleep(600);
    eq(await count('.take .rtile img'), 0, 'and no half render is kept');
    await click('#stageError .x');
  });

  await test('nodes: a node pack that didn\'t load in ComfyUI: step 5 names the pack and why, the check at start lists it, the render stops', async () => {
    // ComfyUI's log says the pack failed to import, and the pack's source names the node.
    const pack = path.join(comfyRoot, 'custom_nodes', 'mock-saver');
    await fs.mkdir(pack, { recursive: true });
    await fs.writeFile(path.join(pack, 'nodes.py'), 'NODE_CLASS_MAPPINGS = {"SaveImage": MockSaver}\n');
    await fs.mkdir(path.join(comfyRoot, 'user'), { recursive: true });
    await fs.writeFile(path.join(comfyRoot, 'user', 'comfyui.log'), `\x1b[33m[WARNING]\x1b[0m Cannot import ${comfyRoot}/custom_nodes/mock-saver module for custom nodes: cannot import name 'Thing' from 'threadpoolctl' (${comfyRoot}/venv/threadpoolctl.py)\n`);
    const savedType = OBJECT_INFO.SaveImage;
    delete OBJECT_INFO.SaveImage;
    try {
      const health = await js(`fetch('/api/comfy/health?fresh=1').then(r => r.json())`);
      const bad = health.problems.find(p => p.nodes.some(n => n.type === 'SaveImage'));
      assert(bad, `the check over every workflow lists one that uses the node: ${JSON.stringify(health).slice(0, 300)}`);
      const node = bad.nodes.find(n => n.type === 'SaveImage');
      assert(node.pack === 'mock-saver' && node.reason.includes("cannot import name 'Thing'") && !node.reason.includes(comfyRoot), `with the pack and why, no paths: ${JSON.stringify(node)}`);
      assert(node.nodes[0].startsWith('#'), `and which node: ${node.nodes[0]}`);

      await click('.tabs button[data-view="settings"]');
      await click('#sComfyRecheck');
      await waitFor('(document.querySelector("#sComfyHealth p")?.textContent || "").includes("can\'t render right now")', 'Settings → ComfyUI lists it');
      assert((await text('#sComfyHealth')).includes('mock-saver'), `with the pack: ${await text('#sComfyHealth')}`);

      await click('.tabs button[data-view="create"]');
      await click('.model-card[data-id="krea2-raw"]');
      await waitFor('!document.querySelector("#wfpModels").hidden && document.querySelector("#wfpModels").textContent.includes("mock-saver")', 'step 5 names the pack');
      const notice = await text('#wfpModels');
      assert(notice.includes('SaveImage') && notice.includes("didn't load when ComfyUI started") && notice.includes("cannot import name 'Thing'") && notice.includes('Restart ComfyUI'), `which node, which pack, why, and a restart: ${notice}`);
      assert((await js('document.querySelector("#wfpSelect").selectedOptions[0].textContent')).startsWith('⚠ '), 'the workflow is marked in the list');

      // Rendering anyway: the same words, nothing sent to ComfyUI.
      const before = comfy.prompts.length;
      await click('.take .rb-go');
      await waitFor('(document.querySelector("#stageError")?.textContent || "").includes("doesn\'t have right now")', 'the render says what is missing');
      const msg = await text('#stageError');
      assert(msg.includes('mock-saver') && msg.includes('restart ComfyUI'), `with the pack and the fix: ${msg}`);
      eq(comfy.prompts.length, before, 'nothing was sent to ComfyUI');
      await click('#stageError .x');
    } finally {
      OBJECT_INFO.SaveImage = savedType;
      await fs.rm(path.join(comfyRoot, 'user', 'comfyui.log'), { force: true });
      await fs.rm(pack, { recursive: true, force: true });
    }
    // The pack fixed and ComfyUI restarted (here: the node is back): Check again clears it everywhere.
    await click('#wfpModels [data-act="mm-recheck"]');
    await toastText('it can render now');
    await waitFor('document.querySelector("#wfpModels").hidden', 'the notice goes');
    assert(!(await js('document.querySelector("#wfpSelect").selectedOptions[0].textContent')).startsWith('⚠'), 'and the mark');
    eq((await js(`fetch('/api/comfy/health').then(r => r.json())`)).problems.length, 0, 'and the check over every workflow is clean');
  });

  await test('gallery: a render moved out of the renders folder leaves every view, and comes back with its file', async () => {
    const all = await (await fetch(`${APP}/api/history`)).json();
    const entry = all.find(e => e.variations.some(v => v.renders?.length));
    const render = entry.variations.flatMap(v => v.renders || []).at(-1);
    const file = render.files[0].file;
    const away = path.join(tmp, `moved-${file}`);
    await fs.rename(path.join(dataDir, 'renders', file), away);
    // A video whose file is gone too: its tile only loads the file when hovered, so it would stay a blank box.
    const histFile = path.join(dataDir, 'history.json');
    const raw = JSON.parse(await fs.readFile(histFile, 'utf8'));
    raw.unshift({ id: 'moved-video', createdAt: new Date().toISOString(), favorite: false, modelId: 'ltx-2-3', modelName: 'LTX 2.3', modelKind: 'video', theme: 'a moved video', variations: [{ versions: [{ text: 'a moved video', createdAt: new Date().toISOString() }], renders: [{ id: 'moved-r', versionIndex: 0, text: 'a moved video', workflowName: 'Mock', files: [{ file: 'moved-video_0.mp4', kind: 'video', name: 'moved.mp4' }], createdAt: new Date().toISOString() }] }] });
    await fs.writeFile(histFile, JSON.stringify(raw));
    const shown = await (await fetch(`${APP}/api/history`)).json();
    const files = shown.flatMap(e => e.variations.flatMap(v => (v.renders || []).flatMap(r => r.files.map(f => f.file))));
    assert(!files.includes(file) && !files.includes('moved-video_0.mp4'), 'the page isn\'t sent renders whose file is gone');
    assert(shown.find(e => e.id === 'moved-video').variations[0].versions.length === 1, 'their takes stay');
    await click('.tabs button[data-view="gallery"]');
    await waitFor('document.querySelectorAll("#reelGrid .reel-cell").length > 0', 'gallery');
    eq(await count(`#reelGrid [src*="${file}"], #reelGrid [src*="moved-video_0"]`), 0, 'no tile for them, not even a blank one');
    // (The grid draws a page of tiles at a time, so the count is checked against the renders that are still there.)
    eq(await text('#galleryCount'), String(await js('fetch("/api/history").then(r => r.json()).then(l => l.reduce((n, e) => n + e.variations.reduce((m, v) => m + (v.renders || []).reduce((k, r) => k + r.files.length, 0), 0), 0))')), 'and the count agrees');
    await click('.tabs button[data-view="history"]');
    await waitFor('document.querySelectorAll(".hcard").length > 0', 'history');
    eq(await count(`.hcard [src*="${file}"], .hcard [src*="moved-video_0"]`), 0, 'no History card shows them');
    // Put back, it shows again.
    await fs.rename(away, path.join(dataDir, 'renders', file));
    await fs.writeFile(histFile, JSON.stringify(raw.slice(1)));
    await click('.tabs button[data-view="gallery"]');
    await waitFor(`!!document.querySelector('#reelGrid [src*="${file}"]')`, 'back in the Library with its file');
    // Gone while it's on screen: the tile leaves too.
    await fs.rename(path.join(dataDir, 'renders', file), away);
    await js(`(() => { const el = document.querySelector('#reelGrid [src*="${file}"]'); el.src = el.src + '?again'; })()`);
    await waitFor(`!document.querySelector('#reelGrid [src*="${file}"]') || document.querySelector('#reelGrid [src*="${file}"]').closest('.reel-cell').hidden`, 'the tile leaves while you look');
    for (let n = problems.length - 1; n >= 0; n--) if (problems[n].includes(file)) problems.splice(n, 1); // the browser logs the 404 it was meant to hit
    await fs.rename(away, path.join(dataDir, 'renders', file));
    await click('.tabs button[data-view="create"]');
  });

  await test('motion video: black bars are cropped with one click; a workflow that animates less says so; ✂️ Trim picks the part', async () => {
    const clip = path.join(tmp, 'webcam-bars.mp4');
    const made = await new Promise(resolve => {
      const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x240:rate=12', '-t', '10', '-vf', 'pad=480:240:160:0:black', '-pix_fmt', 'yuv420p', clip], { stdio: 'ignore' });
      p.on('error', () => resolve(false));
      p.on('exit', code => resolve(code === 0));
    });
    if (!made) return console.log('      (skipped: ffmpeg not installed)');
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="wan-animate-2"]');
    if (await visible('.dz-preview')) await click('#imageClear');
    await setFiles('#videoInput', [clip]);
    await waitFor('document.querySelector("#mzInfo").textContent.includes("480×240")', 'the motion video is in', 15000);
    await waitFor('!!document.querySelector("#videoCrop")', 'it offers to crop the bars');
    assert((await text('#motionHint')).includes('160×240 inside a 480×240 frame'), 'and says where the picture is');
    await click('#videoCrop');
    await toastText('without its black bars');
    await waitFor('document.querySelector("#mzInfo").textContent.includes("160×240")', 'now the picture alone');
    assert(!(await js('!!document.querySelector("#videoCrop")')), 'nothing left to crop');
    eq(await value('#aspect'), '2:3', 'the aspect follows the cropped video (no character yet)');

    // The picked workflow (the mock template) animates 81 frames; this video has 120.
    await setFiles('#imageInput', [portrait]);
    await waitFor('(document.querySelector("#wfpWarn")?.textContent || "").includes("animates 81 frames")', 'step 5 says the workflow animates only part of it');
    assert((await text('#wfpWarn')).includes('the first 6.8s of your 10s motion video'), `and how much: ${await text('#wfpWarn')}`);
    await click('#videoTrim');
    await waitFor('document.querySelector("#trimDlg").open', 'the trim window');
    eq(await value('#trimEnd'), '6.75', 'it starts as long as the workflow animates (81 frames)');
    assert((await text('#trimNow')).includes('frame 1 of 120'), `the playhead is on the first frame: ${await text('#trimNow')}`);
    await waitFor('document.querySelectorAll(".trim-thumbs canvas").length >= 8', 'the timeline shows the video\'s frames');
    // Frame by frame to where it should start (a button, then the arrow key), and start there.
    await click('#trimFwd');
    await press('ArrowRight');
    await press('ArrowRight');
    assert((await text('#trimNow')).includes('frame 4 of 120'), `one frame per step: ${await text('#trimNow')}`);
    await click('#trimSetStart');
    eq(await value('#trimStart'), '0.25', 'it starts at that frame');
    // Drag along the timeline to 6 s and end there, then drag the start handle to 2 s: real mouse drags.
    await js('document.querySelector("#trimLine").scrollIntoView({ block: "center" })');
    const line = await js('(() => { const r = document.querySelector("#trimLine").getBoundingClientRect(); return { l: r.left, w: r.width, y: r.top + r.height / 2 }; })()');
    const xOf = f => line.l + ((f + 0.5) / 120) * line.w;
    const drag = async (x0, x1) => {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: line.y, button: 'left', buttons: 1, clickCount: 1 });
      for (let k = 1; k <= 6; k++) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * k) / 6, y: line.y, button: 'left', buttons: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: line.y, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(150);
    };
    await drag(xOf(40), xOf(71));
    assert((await text('#trimNow')).startsWith('0:05.92 · frame 72'), `the playhead shows the frame it's on: ${await text('#trimNow')}`);
    await click('#trimSetEnd');
    eq(await value('#trimEnd'), '6.00', 'and the part ends with it');
    await drag(line.l + (3 / 120) * line.w, xOf(24));
    eq(await value('#trimStart'), '2.00', 'the start handle drags to 2 s');
    assert((await text('#trimNow')).includes('frame 25'), 'and the frame it lands on shows');
    assert((await text('#trimNote')).includes('Frames 25–72 · 48 frames'), `it says what you picked: ${await text('#trimNote')}`);
    await shot('49-trim');
    await click('#trimGo');
    await toastText('of your motion video, from 2s');
    await waitFor('/🕺 4(\\.\\d)?s ·/.test(document.querySelector("#mzInfo").textContent) && !document.querySelector("#trimDlg").open', 'now that part alone (48 frames at 12 fps)');
    await waitFor('!(document.querySelector("#wfpWarn")?.textContent || "").includes("animates")', 'and the workflow does all of it');
    await click('#videoClear');
    await click('#imageClear');
    await click('.model-card[data-id="krea2-raw"]');
  });

  await test('motion video: one that skips renders at the rate it keeps up, and ✨ Smooth it fills the gaps and takes out a black flash', async () => {
    // 30 fps with every 4th frame missing (it keeps up 15 fps all through) and a black flash at 0.67 s, as a phone
    // or screen recorder that can't keep up makes them.
    const clip = path.join(tmp, 'screen-skips.mp4');
    const made = await new Promise(resolve => {
      const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x240:rate=30', '-t', '4', '-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='eq(n,20)',select='not(eq(mod(n,4),3))'", '-fps_mode', 'vfr', '-pix_fmt', 'yuv420p', clip], { stdio: 'ignore' });
      p.on('error', () => resolve(false));
      p.on('exit', code => resolve(code === 0));
    });
    if (!made) return console.log('      (skipped: ffmpeg not installed)');
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="wan-animate-2"]');
    if (await visible('.dz-preview')) await click('#imageClear');
    await setFiles('#videoInput', [clip]);
    await waitFor('document.querySelector("#mzInfo").textContent.includes("23 fps")', 'the motion video is in, at its average rate', 15000);
    await waitFor('!!document.querySelector("#videoSmooth")', 'it offers to smooth it');
    const hint = await text('#motionHint');
    assert(hint.includes('frame rate changes as it plays') && hint.includes('steady 15 fps copy'), `its notes say renders use the rate it keeps up: ${hint}`);
    assert(hint.includes('29 frames are missing and it flashes black at 0.7s'), `and what skips: ${hint}`);
    await setFiles('#imageInput', [portrait]);
    await waitFor('!document.querySelector(".dz-preview").hidden', 'the character is in');

    // Rendered as it is: ComfyUI gets a steady copy at 15 fps (a faster one would show frames twice, then jump).
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'uneven pace check');
    await click('#generateBtn');
    await genDone();
    const entry = (await (await fetch(`${APP}/api/history`)).json()).find(e => e.theme === 'uneven pace check');
    const before = comfy.prompts.length;
    await click('.take .rb-go');
    for (let i = 0; i < 100 && comfy.prompts.length === before; i++) await sleep(50);
    await waitFor('!document.querySelector(".take .rtile.running")', 'rendered', 10000);
    eq(comfy.uploads.at(-1), `prompt-maker_${entry.video.file.replace(/\.\w+$/, '.15fps.mp4')}`, 'ComfyUI got the 15 fps copy');
    assert(!(await fs.readdir(path.join(dataDir, 'videos'))).some(f => f.includes('retime-')), 'the copy is removed after the render');

    // ✨ Smooth it: a steady 24 fps copy, its gaps filled and the flash gone, and nothing more to fix.
    await click('#videoSmooth');
    await toastText('smooth copy of your motion video', 60000);
    await waitFor('document.querySelector("#mzInfo").textContent.includes("24 fps") && !document.querySelector("#videoSmooth")', 'now a smooth 24 fps video');
    const after = await text('#motionHint');
    assert(!after.includes('skips') && !after.includes('changes as it plays'), `nothing left to warn about: ${after}`);
    await click('#videoClear');
    await click('#imageClear');
    await click('.model-card[data-id="krea2-raw"]');
  });

  await test('jobs: the assistant works through a folder, skips what fails and logs it; a reload stops it safely', async () => {
    const pics = path.join(tmp, 'Pics');
    await fs.mkdir(pics, { recursive: true });
    await fs.writeFile(path.join(pics, 'a.png'), makePng(320, 200));
    await fs.writeFile(path.join(pics, 'b10.png'), makePng(200, 320));
    await fs.writeFile(path.join(pics, 'b2.png'), makePng(256, 256));
    await fs.writeFile(path.join(pics, 'broken.png'), 'not really a picture');
    await fs.writeFile(path.join(pics, 'notes.txt'), 'not a picture at all');
    const listed = await js(`fetch("/api/folder?path=" + encodeURIComponent(${q(pics)})).then(r => r.json())`);
    eq(JSON.stringify(listed.images.map(i => i.name)), JSON.stringify(['a.png', 'b2.png', 'b10.png', 'broken.png']), 'a folder lists its pictures in natural order');
    const missing = await js('fetch("/api/folder?path=NoSuchFolderAnywhere").then(async r => [r.status, (await r.json()).error])');
    assert(missing[0] === 404 && missing[1].includes('home folder'), `a missing folder says where it looked: ${missing[1]}`);
    await fs.mkdir(path.join(tmp, 'Work', 'Client A', 'Renders'), { recursive: true });
    const found = await js(`fetch("/api/find?kind=folder&q=renderings&in=" + encodeURIComponent(${q(path.join(tmp, "Work"))})).then(r => r.json())`);
    assert(found.found[0]?.path === path.join(tmp, 'Work', 'Client A', 'Renders'), `a folder is found by a name close to it, deep down: ${JSON.stringify(found.found[0])}`);
    const file = await js(`fetch("/api/find?kind=file&q=notes&in=" + encodeURIComponent(${q(tmp)})).then(r => r.json())`);
    assert(file.found.some(x => x.path === path.join(pics, 'notes.txt')), 'and a file by part of its name');
    if (await js('document.querySelector("#assistant").hidden')) await click('#askBtn');
    await type('#asInput', `show me the pictures in ${pics}`);
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    const saw = await js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""');
    assert(saw.includes('I see them') && saw.includes('2 files'), `the assistant looks at pictures in a folder: ${saw} | what the app answered: ${await js('[...document.querySelectorAll("#asLog .as-act")].slice(-3).map(a => a.textContent).join(" | ")')}`);
    await click('#asClear');
    await click('#asClear');
    eq(await js(`fetch("/api/folder/image?path=" + encodeURIComponent(${q(path.join(pics, 'notes.txt'))})).then(r => r.status)`), 400, 'only pictures are handed out');

    const before = (await js('fetch("/api/history").then(r => r.json())')).length;
    await click('.tabs button[data-view="gallery"]');
    if (await js('document.querySelector("#assistant").hidden')) await click('#askBtn');
    await type('#asInput', `job: use the pictures in ${pics}, low then high temperature, skip problems`);
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    const acts = await js('[...document.querySelectorAll("#asLog .as-act")].map(a => a.textContent).join(" | ")');
    assert(acts.includes('4 pictures in') && acts.includes('Started the job “Pics, low and high”: 8 items'), `it looked, then started the job: ${acts}`);
    assert(await visible('#jobsBtn'), 'the 🗂 Job pill shows');
    // Your own click on the Create tab goes through while a job step runs (its tools can't pull you there, you can go).
    await waitFor('!!document.querySelector(".job-strip, #jobStrip") || document.querySelector("#jobsCount").textContent !== "✓"', 'the job is running');
    await click('.tabs button[data-view="create"]');
    assert(await js('document.querySelector(".tabs button[data-view=\'create\']").classList.contains("active")'), 'the Create tab answers your click while a job runs');
    await click('.tabs button[data-view="gallery"]');
    await waitFor('document.querySelector("#jobsCount").textContent === "✓"', 'the job finishes', 90000);
    assert(await js('document.querySelector(".tabs button[data-view=\'gallery\']").classList.contains("active")'), 'it ran without pulling you off the page you were on');
    eq((await js('fetch("/api/history").then(r => r.json())')).length, before + 6, 'six prompts written: two for each good picture');

    await click('#jobsBtn');
    await waitFor('document.querySelector("#view-jobs").classList.contains("active") && document.querySelectorAll(".job .ju").length === 8', 'the Jobs window with the log');
    eq(await count('.job .ju.s-done'), 6, 'six done');
    eq(await count('.job .ju.s-skipped'), 2, 'the broken picture is skipped, both runs');
    assert((await text('.job .ju.s-skipped')).includes('broken.png'), 'and the log says why');
    assert((await text('.job .job-chip')).includes('done'), 'the job is done');
    assert((await text('.job .job-req')).includes('skip problems'), 'it shows what you asked');
    await shot('46-jobs');
    await click('.job .ju.s-done .ju-thumb');
    await waitFor('document.querySelector("#imgView").open', 'a picture from the log opens full screen');
    await click('#ivClose');
    await click('.job [data-job="only"]');
    eq(await count('.job .ju'), 2, 'Only the skipped ones');
    await waitFor('document.querySelector(".job .ju.s-skipped .ju-thumb")?.classList.contains("broken")', 'a picture that won\'t open shows ⚠ instead', 3000);
    await click('.tabs [data-view="create"]');
    assert(await js('document.querySelector("#jobsBtn").hidden'), 'once seen, the pill goes away');
    assert(!(await js('document.querySelector("#asJobs").hidden')), 'the log stays a click away in the assistant panel');
    const saved = JSON.parse(await fs.readFile(path.join(dataDir, 'jobs.json'), 'utf8')).jobs[0];
    eq(saved.status, 'done', 'the job and its log are saved');

    // A job that was running when the page went away: it stops at that item, marked to check, and offers Resume.
    const half = { ...saved, id: 'reloaded-job', title: 'Half done', status: 'running', beat: Date.now() - 600e3, seen: false, units: saved.units.map((u, i) => ({ ...u, status: i < 2 ? 'done' : i === 2 ? 'running' : 'pending' })) };
    await js(`fetch("/api/jobs/reloaded-job", { method: "PUT", headers: { "Content-Type": "application/json" }, body: ${q(JSON.stringify(half))} }).then(r => r.ok)`);
    await goto(`${APP}/#gallery`);
    await toastText('was interrupted');
    const after = JSON.parse(await fs.readFile(path.join(dataDir, 'jobs.json'), 'utf8')).jobs.find(j => j.id === 'reloaded-job');
    eq(after.status, 'paused', 'it is paused');
    assert(after.units[2].status === 'skipped' && after.units[2].error.includes('Interrupted'), 'the item it was on is marked to check');
    await click('#jobsBtn');
    await waitFor('document.querySelector(".job[data-id=\'reloaded-job\'] [data-job=\'remove\']")', 'a paused job can be removed');
    await click('.job[data-id="reloaded-job"] [data-job="remove"]');
    await click('.job[data-id="reloaded-job"] [data-job="remove"]');
    await waitFor('!document.querySelector(".job[data-id=\'reloaded-job\']")', 'removed');
    await click('.tabs [data-view="create"]');
  });

  await test('jobs: the sheet must say how many takes each generate writes and is shown in plain words; a shot list is checked, shown as a form and run from it', async () => {
    if (await js('document.querySelector("#assistant").hidden')) await click('#askBtn');
    await js('document.querySelector("#toast").hidden = true'); // the job test before left its "interrupted · Resume" toast over the input
    await click('#asClear');
    await click('#asClear');
    const acts = () => js('[...document.querySelectorAll("#asLog .as-act")].map(a => a.textContent).join(" | ")');
    // Auto-render on for the model: Generate renders the takes itself, and the sheet's render step must count those
    // instead of failing with "already rendering" (which skipped the run and starved the pick that followed).
    await js('localStorage.setItem("pm.autoRender.krea2-raw", "true")');
    await type('#asInput', 'sheet: stills of a lighthouse');
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    assert((await acts()).includes('doesn\'t say how many takes'), `a generate without takes is sent back: ${await acts()}`);
    assert((await acts()).includes('Started the job “Sheet”: 1 item. The sheet: 1. stills: model Krea 2 RAW · theme “a lighthouse at dusk” · write 2 takes · render ×1'), `the sheet is shown in plain words when the job starts: ${await acts()}`);
    await waitFor('document.querySelector("#jobsCount").textContent === "✓"', 'the job finishes', 90000);
    await js('localStorage.setItem("pm.autoRender.krea2-raw", "false")');
    eq((await (await fetch(`${APP}/api/history`)).json())[0].variations.length, 2, 'it wrote the 2 takes the sheet says');
    const sheetJob = (await (await fetch(`${APP}/api/jobs`)).json()).find(j => j.title === 'Sheet');
    eq(sheetJob.units[0].status, 'done', `the run went through with auto-render on: ${JSON.stringify(sheetJob.units[0].log)}`);
    assert(sheetJob.units[0].log.some(l => /Rendered 2 files \(auto-render made them/.test(l.text || '')), `the render step counted auto-render's renders: ${JSON.stringify(sheetJob.units[0].log)}`);
    eq((await (await fetch(`${APP}/api/history`)).json())[0].variations.flatMap(v => v.renders).length, 2, 'one render per take, not two');
    // A numbered request whose sheet stops after the first run is sent back: the whole sheet goes in one start_job.
    await js('document.querySelector("#toast").hidden = true');
    await type('#asInput', 'numbered:\n1. set the theme\n2. one take\n3. set it again');
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    assert((await acts()).includes('The request has 3 numbered steps and this sheet covers only one run'), `a sheet short of the numbered steps is sent back: ${await acts()}`);
    assert((await acts()).includes('Started the job “Numbered”: 3 items'), `the whole sheet is taken: ${await acts()}`);
    await waitFor('document.querySelector("#jobsCount").textContent === "✓"', 'the job finishes', 60000);
    // A video step must say how long the clip is: the Brain judges it from the action, the sheet shows it, the take gets it.
    await js('document.querySelector("#toast").hidden = true');
    await type('#asInput', 'timed: she sips her coffee');
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 30000);
    assert((await acts()).includes('doesn\'t say how long the video should be'), `a video generate without seconds is sent back: ${await acts()}`);
    assert((await acts()).includes('The sheet: 1. sip: model LTX 2.3 · theme “she sips her coffee and goes back to typ…” · write 1 take · 8 s'), `the sheet shows the length: ${await acts()}`);
    await waitFor('document.querySelector("#jobsCount").textContent === "✓"', 'the job finishes', 60000);
    const timed = (await (await fetch(`${APP}/api/history`)).json())[0];
    eq(`${timed.modelName} ${timed.duration}`, 'LTX 2.3 8s', 'the clip is written for the length the sheet says');
    // The shot list: scenes handed to start_job are refused; a video without its length and a line on a model that
    // can't speak are sent back; the complete list waits in 🗂 Jobs as a form the user checks, changes and runs.
    await js('document.querySelector("#toast").hidden = true');
    // Krea 2 Character comes with two workflows: "into your picture" (a place and a person) and "same person, new
    // picture" (the person alone). A scene that gives the person alone has to render on the second, whichever is picked.
    OBJECT_INFO.LoraLoaderModelOnly.input.required.lora_name[0].push('krea2_identity_edit_v1_2.safetensors'); // the LoRA both workflows need, "in" the mock ComfyUI
    for (const starter of ['krea-2-character/into-your-picture.json', 'krea-2-character/identity-edit.json']) {
      const prep = await (await fetch(`${APP}/api/workflows/prepare`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ starter }) })).json();
      assert(prep.prompt, `${starter} prepares: ${JSON.stringify(prep).slice(0, 200)}`);
      await fetch(`${APP}/api/workflows`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modelId: 'krea-2-character', name: prep.name, source: prep.source, prompt: prep.prompt, mapping: prep.mapping, options: prep.options, models: prep.models }) });
    }
    const intoYourPicture = (await (await fetch(`${APP}/api/workflows`)).json()).find(w => w.name === 'Krea 2 Character: into your picture').id;
    await js(`localStorage.setItem("pm.wf.krea-2-character", ${JSON.stringify(JSON.stringify(intoYourPicture))})`); // the two-picture one is the picked one
    await goto(`${APP}/#create`);
    if (await js('document.querySelector("#assistant").hidden')) await click('#askBtn');
    await js('document.querySelector("#toast").hidden = true');
    const shotsAsk = 'shots: scene 1 on Krea 2 RAW: a woman typing in a cabin, 2 takes, the best animated on LTX 2.3; scene 2 on Krea 2 Character with her as the person: she looks up, then LTX 2.3 again; join them';
    await type('#asInput', shotsAsk);
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 40000);
    assert((await acts()).includes('go on a shot list (shot_list)'), `a scene sheet handed to start_job is refused: ${await acts()}`);
    assert((await acts()).includes('Scene 1 (Scene 1: at the desk): the video doesn\'t say how long it is'), `a video without its length is sent back: ${await acts()}`);
    assert((await acts()).includes('LTX 2.3 can\'t say a line'), `a line on a model that can't speak is sent back: ${await acts()}`);
    assert((await acts()).includes('is in 🗂 Jobs, waiting for the user to check it'), `the complete list waits for the user: ${await acts()}`);
    const draft = (await (await fetch(`${APP}/api/jobs`)).json()).find(j => j.title === 'Shots');
    eq(draft.status, 'draft', 'the list is saved as a draft');
    eq(draft.runs.map(r => r.steps.map(st => st.tool).join(' ')).join(' | '), 'set_model pick_workflow clear_image set_theme generate render pick_still pick_workflow set_line set_theme generate render | set_model pick_workflow use_scene_still set_theme generate render pick_still pick_workflow set_line set_theme generate render | use_scene_video_end pick_workflow set_line set_theme generate render | join_videos', 'the app wrote the steps itself');
    eq(draft.shot.scenes[1].still.workflow, 'Krea 2 Character: same person, new picture', 'scene 2 renders on the workflow that takes the person alone, not the picked two-picture one');
    await click('#jobsBtn');
    await waitFor('document.querySelector(".job.s-draft form[data-shot]")', 'the form is shown', 5000);
    const field = (n, name) => js(`document.querySelector('.shot-scene[data-scene="${n}"] [name="${name}"]').value`);
    eq(await field(1, 'still.model'), 'Krea 2 RAW', 'scene 1\'s still model is filled in');
    eq(await field(1, 'still.takes'), '2', 'and its takes');
    eq(await field(1, 'video.seconds'), '5', 'and the video\'s seconds');
    eq(await field(2, 'still.person'), '1', 'scene 2 keeps scene 1\'s person');
    eq(await field(3, 'video.from'), 'end:2', 'scene 3 carries on from where scene 2\'s video ends');
    eq(await js('document.querySelector(\'.shot-form [name="voice.name"]\').value'), '', 'no voice on the form: the list made none');
    const timeLine = () => js('document.querySelector(".shot-form .shot-time").textContent');
    assert(/^(About .+|Under a minute) of rendering on this computer, going by your last renders/.test(await timeLine()), `the form says about how long it renders, from the renders made here so far: ${await timeLine()}`);
    assert((await acts()).includes(' of rendering on this computer'), `the Brain is told the time too: ${await acts()}`);
    // Change a slot, add a scene and take it off again, then run: the job is made from the form as it stands.
    await js('document.querySelector(\'.shot-scene[data-scene="1"] [name="still.takes"]\').value = "1"');
    await js('document.querySelector(\'.shot-scene[data-scene="1"] [name="still.takes"]\').dispatchEvent(new Event("input", { bubbles: true }))');
    assert(/^(About .+|Under a minute) of rendering on this computer/.test(await timeLine()), `the time line follows the change: ${await timeLine()}`);
    await click('.shot-form [data-shot="add"]');
    eq(await count('.shot-scene'), 4, 'a scene added');
    await click('.shot-scene[data-scene="4"] [data-shot="remove"]');
    eq(await count('.shot-scene'), 3, 'and taken off again');
    eq(await field(1, 'still.takes'), '1', 'the change stayed through the redraw');
    await click('.shot-form [data-job="run"]');
    await waitFor('document.querySelector("#jobsCount").textContent === "✓"', 'the job finishes', 180000);
    const shots = (await (await fetch(`${APP}/api/jobs`)).json()).find(j => j.title === 'Shots');
    const shotsHistory = await (await fetch(`${APP}/api/history`)).json();
    const shotsMade = shots.units.map(u => ({ startedAt: u.startedAt, entries: u.entries.map(id => { const e = shotsHistory.find(x => x.id === id); return e ? { model: e.modelName, theme: e.theme, renders: e.variations.flatMap(v => (v.renders || []).map(r => ({ at: r.createdAt, files: r.files.map(f => f.kind) }))) } : id; }) }));
    eq(shots.units.map(u => u.status).join(' '), 'done done done done', `every run went through: ${JSON.stringify(shots.units.map(u => u.error || u.log.map(l => l.text || l.error)))} | made: ${JSON.stringify(shotsMade)}`);
    eq(shotsMade[0].entries[0]?.theme, 'a woman in a cozy cabin at a desk, typing', `the still was written for the scene's prompt, though Create was hidden behind the Jobs page while the job ran: ${JSON.stringify(shotsMade[0])}`);
    assert(shots.units[0].log.some(l => /^Scene 1's still: /.test(l.text || '')), `one take: the only still is the still, nothing to judge: ${JSON.stringify(shots.units[0].log)}`);
    assert(shots.units[1].log.some(l => l.text === 'Workflow → Krea 2 Character: same person, new picture') && shots.units[1].log.some(l => /^Scene 1's still → step 3 as character on Krea 2 Character/.test(l.text || '')), `scene 2 kept scene 1's person on the one-picture workflow: ${JSON.stringify(shots.units[1].log)}`);
    assert(shots.units[2].log.some(l => /^Where scene 2's video ends → step 3 as first frame on LTX 2.3/.test(l.text || '')), `scene 3 carried on from the end of scene 2's clip: ${JSON.stringify(shots.units[2].log)}`);
    assert(shots.units[3].log.some(l => /Joined 3 videos/.test(l.text || '')), `the three videos were joined: ${JSON.stringify(shots.units[3].log)}`);
    // With the check switched off, the list starts at once.
    await click('#jobsAsk');
    eq(await js('localStorage.getItem("pm.jobsAsk")'), 'false', 'the check is off');
    await js('document.querySelector("#toast").hidden = true');
    await type('#asInput', shotsAsk);
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 40000);
    assert((await acts()).includes('Started the shot list “Shots”: 3 scenes'), `with the check off the list starts at once: ${await acts()}`);
    await waitFor('document.querySelector("#jobsCount").textContent === "✓"', 'the job finishes', 180000);
    await click('#jobsAsk');
    // In the chat too: generate {takes: 1} writes one take, whatever the dial was set to a step before.
    await js('document.querySelector("#toast").hidden = true'); // "Job done · See the log" sits over the input
    await type('#asInput', 'one take only');
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    assert((await js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""')).includes('One take, as asked'), `generate took its own number: ${await acts()}`);
    eq(await count('.take'), 1, 'one take on screen');
    eq(await js('document.querySelector("#varSeg button.active, #varSeg [aria-pressed=true]")?.dataset.value'), '1', 'and the dial says 1 now');
  });

  await test('FLUX edit: choose it, write from two pictures and render with the Base files', async () => {
    // The suite normally suppresses starters; let this model install as it does for a real update.
    const addedFile = path.join(dataDir, 'starters.json');
    const added = JSON.parse(await fs.readFile(addedFile, 'utf8'));
    delete added['flux-3-klein-base-edit'];
    await fs.writeFile(addedFile, JSON.stringify(added));
    const flows = (await fetch(`${APP}/api/workflows`).then(r => r.json())).filter(f => f.modelId === 'flux-3-klein-base-edit');
    eq(flows.length, 3, 'all precision choices arrive automatically');
    await goto(`${APP}/#create`);
    await click('#taskChoices [data-task="edit"]');
    if (!(await visible('#targetSelect'))) await click('#quickModelChoice summary');
    await choose('#targetSelect', 'flux-3-klein-base-edit');
    await waitFor('document.querySelectorAll("#extraSlots .xslot").length === 1', 'first optional reference');
    eq(await text('#chosenModel'), 'FLUX 3 Klein Base Edit', 'selected model');
    await setFiles('#imageInput', [fixture]);
    await waitFor('!document.querySelector(".dz-preview").hidden', 'main picture');
    await toastText('Image added');
    assert(!(await visible('#roleBlock')), 'editing needs no Reference/Recreate choice');
    assert((await text('#roleHint')).includes('Say what should change'), 'the picture has editing guidance');
    await setFiles('#extraSlots .xslot input[type="file"]', [fixture]);
    await waitFor('document.querySelector("#extraSlots .xslot.filled")', 'second picture');
    await toastText('Another picture added');
    eq(await count('#extraSlots .xslot'), 2, 'another optional slot appears when needed');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'bring the color from the second picture into the jacket');
    await click('#generateBtn');
    await genDone();
    const sent = lastCall().messages.findLast(m => m.role === 'user' && Array.isArray(m.content));
    eq(sent.content.filter(p => p.type === 'image_url').length, 2, 'both pictures reach the Brain');
    assert(sent.content.find(p => p.type === 'text').text.includes('generator WILL receive this picture'), 'the Brain knows it is editing');
    const before = comfy.prompts.length;
    await click('.take .rb-go');
    await waitFor('!document.querySelector(".take .rtile.running") && !!document.querySelector(".take .rtile img")', 'FLUX edit rendered', 15000);
    assert(comfy.prompts.length > before, 'render was queued');
    const p = comfy.prompts.at(-1).prompt;
    eq(p['1'].inputs.unet_name, 'flux3-image-klein-base-int8-convrot.safetensors', 'INT8 is the default');
    eq(p['7'].inputs.cfg, 3.5, 'Base guidance');
    eq(p['7'].inputs.steps, 50, 'Base steps');
    assert(p['10'].inputs.image.startsWith('prompt-maker_') && p['11'].inputs.image.startsWith('prompt-maker_'), 'both inputs uploaded');
    assert(!p['12'] && !p['13'].inputs['images.image2'], 'empty reference omitted');
    assert(p['13'].inputs['images.image0'][0] === '10' && p['13'].inputs['images.image1'][0] === '11', 'references feed the edit conditioning');
    await click('#extraSlots .xslot [data-act="clear"]');
    await click('#imageClear');
    await click('#taskChoices [data-task="picture"]');
    for (const flow of flows) await fetch(`${APP}/api/workflows/${flow.id}`, { method: 'DELETE', headers: { Origin: APP } });
    await goto(`${APP}/#create`);
  });

  await test('re-render: all six Make tasks in individual and shared menus, with video settings and missing inputs', async () => {
    const before = await fetch(`${APP}/api/workflows`).then(r => r.json());
    await fs.writeFile(path.join(dataDir, 'starters.json'), '{}');
    const flows = await fetch(`${APP}/api/workflows`).then(r => r.json());
    const flowFor = id => flows.find(f => f.modelId === id);
    const base = flowFor('flux-3-klein-base');
    const edit = flowFor('flux-3-klein-base-edit');
    // Use the real video graph with the mock's installed file names, so this test needs no downloads.
    const videoFixture = JSON.parse(await fs.readFile(path.join(ROOT, 'workflows/ltx-2-3-t2v/text-to-video.json'), 'utf8'));
    for (const n of Object.values(videoFixture.prompt)) {
      if (n.inputs.ckpt_name) n.inputs.ckpt_name = 'mock_model.safetensors';
      if (n.inputs.lora_name) n.inputs.lora_name = 'LTX_2.3/motion_boost.safetensors';
    }
    const video = await fetch(`${APP}/api/workflows`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...videoFixture, modelId: 'ltx-2-3-t2v', name: 'Example video workflow' }) }).then(r => r.json());
    flows.push(video);
    const turbo = flowFor('z-image-turbo');
    await goto(`${APP}/#create`);
    await click('#taskChoices [data-task="picture"]');
    await choose('#targetSelect', 'flux-3-klein-base');
    await click('#varSeg [data-value="2"]');
    await type('#theme', 'MP4TEST a sunlit mountain lake');
    await click('#generateBtn');
    await genDone();
    const groups = sel => js(`[...document.querySelector(${JSON.stringify(sel)}).querySelectorAll('optgroup')].map(g => g.label)`);
    const labels = await groups('.take .rb-wf');
    for (const task of ['Picture', 'Edit', 'Person', 'Animate', 'Movement', 'Video']) assert(labels.some(g => g.startsWith(task + ' · ')), `${task} is listed`);
    const option = id => js(`(() => { const o = document.querySelector('.take .rb-wf option[value="${id}"]'); return { disabled: o.disabled, text: o.textContent }; })()`);
    assert((await option(edit.id)).disabled && (await option(edit.id)).text.includes('needs a picture'), 'edit is visible but needs an input picture');
    assert(!(await option(video.id)).disabled, 'text-to-video is available for a picture prompt');
    await click('.take .rb-tune');
    await waitFor('!!document.querySelector(".take .rb-panel .rb-params")', 'the original workflow settings open');
    await js('document.querySelector(".take .rb-wf").focus()');
    await press('ArrowDown');
    assert(await value('.take .rb-wf') !== base.id, 'the native picker accepts a keyboard selection');
    eq(await value('#wfpSelect'), base.id, 'switching variants leaves the Create default alone');
    await choose('.take .rb-wf', turbo.id);
    await waitFor(`document.querySelector(".take .rb-panel").textContent.includes(${q(turbo.name)})`, 'open settings follow the selected workflow');
    await click('.take .rb-tune');
    eq(await value('.take .rb-wf'), turbo.id, 'an unrelated picture model can be chosen');
    eq(await value('.take:nth-of-type(2) .rb-wf'), base.id, 'the second take keeps its workflow');
    await click('.take [data-workflow-help]');
    eq(await text('#workflowHelpTitle'), turbo.name, 'take help follows the re-render workflow');
    await press('Escape');
    eq(await value('#wfpSelect'), base.id, 'the Create workflow stays on the original model');
    await click('.shared-toggle');
    assert(JSON.stringify(await groups('#sharedRender .rb-wf')) === JSON.stringify(labels), 'shared menu lists the same task/model groups');
    await choose('#sharedRender .rb-wf', video.id);
    await click('#sharedRender [data-workflow-help]');
    eq(await text('#workflowHelpTitle'), video.name, 'shared help follows the selected workflow');
    await press('Escape');
    await waitFor('!!document.querySelector("#sharedRender .rb-duration")', 'video duration for the image prompt');
    const target = JSON.parse(await fs.readFile(path.join(ROOT, 'playbooks', 'ltx-2-3-t2v.json'), 'utf8'));
    eq(Number(await value('#sharedRender .rb-duration')), Number.parseFloat(target.defaults.duration), 'duration starts from the video model');
    await type('#sharedRender .rb-duration', '3');
    await js('document.querySelector("#sharedRender .rb-duration").dispatchEvent(new Event("change", { bubbles: true }))');
    const queued = comfy.prompts.length;
    await click('#sharedRender .rb-go');
    await waitFor('document.querySelectorAll(".take .rtile video").length === 2 && !document.querySelector(".take .rtile.running")', 'both picture prompts rendered as video', 20000);
    eq(comfy.prompts.length, queued + 2, 'both selected takes use the new workflow');
    await waitFor('document.querySelector("#creationProgress").textContent.includes("2 videos saved")', 'completion names the actual output kind');
    const entry = JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8'))[0];
    assert(entry.variations.every(v => v.renders.at(-1).modelId === video.modelId && v.renders.at(-1).workflowId === video.id && v.renders.at(-1).duration === '3s'), 'chosen workflow and duration reach rendering and history');
    // The documentation screenshot contains no prompts, personal files or random seeds.
    await js(`document.querySelectorAll('.prompt-text, #theme').forEach(e => e.value = ''); document.querySelectorAll('.rb-seedval').forEach(e => e.value = '0'); document.querySelectorAll('.renders').forEach(e => e.hidden = true); document.querySelector('#theme').placeholder = 'Describe your idea…'; document.querySelector('#toast').hidden = true;`);
    await viewport(1760, 1100);
    await shot('shared-render');
    await viewport(1440, 900);
    // Opening this saved set remembers the other model used for the render.
    await click('.tabs [data-view="history"]');
    await waitFor(`!!document.querySelector('.hcard[data-id="${entry.id}"]')`, 'saved set');
    await click(`.hcard[data-id="${entry.id}"] [data-act="open"]`);
    eq(await value('.take .rb-wf'), video.id, 'the last re-render model is restored');
    // A fixed-prompt model still needs its trained words when chosen from a different model's take.
    await click('#taskChoices [data-task="edit"]');
    await choose('#targetSelect', 'flux-3-klein-base-edit');
    await setFiles('#imageInput', [fixture]);
    await toastText('Image added');
    await click('#varSeg [data-value="1"]');
    await type('#theme', 'make the jacket blue');
    await click('#generateBtn');
    await genDone();
    const original = await value('.take .prompt-text');
    const orbit = flowFor('minimax-h3-orbit');
    await choose('.take .rb-wf', orbit.id);
    assert((await option(orbit.id)).text.includes('uses its own prompt'), 'the fixed-prompt exception is visible');
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'orbit from an edit take', 15000);
    const fixed = JSON.parse(await fs.readFile(path.join(ROOT, 'playbooks/minimax-h3-orbit.json'), 'utf8')).fixedPrompt;
    eq(comfy.prompts.at(-1).prompt['8'].inputs.prompt, fixed, 'the renderer gets the orbit model’s required prompt');
    eq(await value('.take .prompt-text'), original, 'the original prompt stays available');
    await click('.take .rtile');
    eq(await text('.lb-facts dt:first-child + dd'), 'MiniMax H3 360 Orbit', 'the render names the model that made it');
    await press('Escape');
    await click('#imageClear');
    for (const flow of flows.filter(f => !before.some(b => b.id === f.id))) await fetch(`${APP}/api/workflows/${flow.id}`, { method: 'DELETE', headers: { Origin: APP } });
    await goto(`${APP}/#create`);
  });

  await test('workflows: the ones that come with the app are offered first, set themselves up, and carry nobody\'s prompts', async () => {
    // Every workflow that ships: Prompt Maker's own format, no prompt text, no seed, no picture of anyone's.
    const dir = path.join(ROOT, 'workflows');
    let shippedCount = 0;
    for (const model of await fs.readdir(dir)) {
      for (const f of await fs.readdir(path.join(dir, model))) {
        const w = JSON.parse(await fs.readFile(path.join(dir, model, f), 'utf8'));
        shippedCount++;
        eq(w.format, wfLib.EXPORT_FORMAT, `${model}/${f} is in the export format`);
        for (const [id, node] of Object.entries(w.prompt)) {
          for (const [input, v] of Object.entries(node.inputs)) {
            if (/^(text|prompt|string|value)$/i.test(input) && typeof v === 'string') eq(v, '', `${model}/${f} node ${id} ${input} is empty`);
            if (/seed/i.test(input) && typeof v === 'number') eq(v, 0, `${model}/${f} node ${id} seed is 0`);
          }
          if (node.class_type === 'LoadImage') eq(node.inputs.image, 'example.png', `${model}/${f} loads no one's picture`);
        }
        assert(w.models.every(m => /^https:\/\/huggingface\.co\//.test(m.url) || /^https:\/\/civitai\.com\/api\/download\/models\/\d+\?fileId=\d+$/.test(m.url)), `${model}/${f}: every model file has a Hugging Face link (or Civitai's, for a model that lives there only)`);
      }
    }
    assert(shippedCount > 0, 'a workflow ships');
    const refused = await fetch(`${APP}/api/workflows/prepare`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: APP }, body: JSON.stringify({ starter: '../../package.json' }) });
    eq(refused.status, 404, 'only files in workflows/ are read');

    await click('.tabs button[data-view="models"]');
    await click('#modelList button[data-id="krea-2-raw-i2i"]');
    await click('#addWorkflowBtn');
    await waitFor('!document.querySelector("#wfStarters").hidden && document.querySelectorAll("#wfStList button").length === 1', 'the starter workflow is offered');
    await click('#wfStList button');
    await waitFor('!document.querySelector("#wfSetup").hidden', 'setup step');
    eq(await value('#wfName'), 'Krea 2 RAW: image to image', 'named');
    await click('#wfSave');
    await waitFor('!document.querySelector("#wfDialog").open', 'saved');
    const flow = (await fetch(`${APP}/api/workflows`).then(r => r.json())).find(f => f.modelId === 'krea-2-raw-i2i');
    eq(flow?.source, 'starter:krea-2-raw-i2i/image-to-image.json', 'remembers where it came from');
    await click('#addWorkflowBtn');
    await waitFor('document.querySelector("#wfStList button")?.textContent.includes("added already")', 'marked as added');
    await click('#wfClose');
    await fetch(`${APP}/api/workflows/${flow.id}`, { method: 'DELETE', headers: { Origin: APP } });

    // Every built-in model comes with its workflows, each added by itself, next to the ones you have.
    for (const id of ['flux-3-klein-base', 'flux-3-klein-base-edit', 'krea-2-raw-i2i', 'krea2-raw', 'ltx-2-3', 'ltx-2-3-t2v', 'minimax-h3', 'minimax-h3-t2v', 'minimax-h3-ref', 'minimax-h3-image', 'minimax-h3-image-edit', 'minimax-h3-orbit', 'wan-animate-2', 'krea-2-character', 'z-image-turbo', 'qwen-image-edit', 'nemotron-image', 'moss-image', 'moss-image-pose', 'dirty-moss']) {
      assert((await fs.readdir(path.join(dir, id)).catch(() => [])).length, `${id} ships with a workflow`);
    }
    const startersFile = path.join(dataDir, 'starters.json');
    const before = await fetch(`${APP}/api/workflows`).then(r => r.json());
    const mine = new Set(before.map(f => f.modelId));
    await fs.writeFile(startersFile, '{}');
    const after = await fetch(`${APP}/api/workflows`).then(r => r.json());
    for (const id of await fs.readdir(dir)) {
      const flows = after.filter(f => f.modelId === id);
      const had = before.filter(f => f.modelId === id).map(f => f.id);
      assert(had.every(x => flows.some(f => f.id === x)), `${id} keeps the workflows it had`);
      for (const file of await fs.readdir(path.join(dir, id))) eq(flows.filter(f => f.source === `starter:${id}/${file}`).length, 1, `${id} has the starter ${file} once (every starter ships, next to your own workflows)`);
      if (mine.has(id)) eq(flows.length - had.length, flows.filter(f => f.source.startsWith('starter:') && !had.includes(f.id)).length, `${id} got nothing but its starters`);
    }
    const added = after.filter(f => !before.some(b => b.id === f.id));
    assert(added.length > 0, 'some starters were added');
    for (const f of added) await fetch(`${APP}/api/workflows/${f.id}`, { method: 'DELETE', headers: { Origin: APP } });
    const gone = await fetch(`${APP}/api/workflows`).then(r => r.json());
    eq(gone.length, before.length, 'a starter you deleted stays deleted');
    await goto(APP);
  });

  await test('workflows: one that needs a newer ComfyUI or a node pack says which, with ⬆ Update ComfyUI or ⬇ Install, and never touches a ComfyUI Prompt Maker didn\'t set up', async () => {
    const add = async (starter, modelId) => {
      const prep = await (await fetch(`${APP}/api/workflows/prepare`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ starter }) })).json();
      assert(prep.prompt, `${starter} prepares`);
      const saved = await (await fetch(`${APP}/api/workflows`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modelId, name: prep.name, source: prep.source, prompt: prep.prompt, mapping: prep.mapping, options: prep.options, models: prep.models }) })).json();
      return saved.id || saved.workflow?.id;
    };
    const stream = async (url, body) => (await (await fetch(`${APP}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', Origin: APP }, body: JSON.stringify(body) })).text()).trim().split('\n').map(l => JSON.parse(l));
    const image = await add('minimax-h3-image/text-to-image.json', 'minimax-h3-image');
    const krea = await add('krea-2-character/identity-edit.json', 'krea-2-character');
    // The mock ComfyUI has every node the shipped workflows use: these three are taken out for this test.
    const away = Object.fromEntries(['MiniMaxH3ImageConditioning', 'Krea2EditModelPatch', 'Krea2EditGroundedEncode'].map(t => [t, OBJECT_INFO[t]]));
    for (const t of Object.keys(away)) delete OBJECT_INFO[t];
    try {
      // The mock ComfyUI is 0.38: MiniMax H3 Image's node came with 0.45, so it's an update, not a node pack.
      const im = await (await fetch(`${APP}/api/workflows/${image}/models?fresh=1`)).json();
      const node = im.nodes.find(n => n.type === 'MiniMaxH3ImageConditioning');
      assert(node && node.needs === '0.45.0' && node.have === '0.38.0-mock' && !node.install, `the node comes with ComfyUI 0.45.0: ${JSON.stringify(im.nodes)}`);
      const said = modelsLib.describeMissingNodes(im.nodes);
      assert(said.includes('needs a newer ComfyUI') && said.includes('0.45.0') && !said.includes('Install Missing Custom Nodes'), `says update, not a node pack: ${said}`);
      // Krea 2 Character names its node pack: one click installs it.
      const kr = await (await fetch(`${APP}/api/workflows/${krea}/models?fresh=1`)).json();
      assert(kr.nodes.length === 2 && kr.nodes.every(n => n.install?.name === 'comfyui-krea2edit' && n.install.repo === 'https://github.com/lbouaraba/comfyui-krea2edit'), `the pack it names: ${JSON.stringify(kr.nodes)}`);
      assert(modelsLib.describeMissingNodes(kr.nodes).includes('Click ⬇ Install comfyui-krea2edit'), 'and the message says so');
      eq(modelsLib.olderThan('0.42.0', '0.45.0'), true, '0.42 is older than 0.45');
      eq(modelsLib.olderThan('0.45.1', '0.45.0'), false, '0.45.1 is not');
      // Only packs Prompt Maker's own workflows name, and only into a ComfyUI it set up (the mock's isn't).
      const evil = await stream('/api/comfy/nodes/install', { name: 'some-other-pack' });
      assert(evil.at(-1).type === 'error' && evil.at(-1).message.includes('only installs the node packs its own workflows name'), `an unknown pack is refused: ${JSON.stringify(evil)}`);
      const notOurs = await stream('/api/comfy/nodes/install', { name: 'comfyui-krea2edit' });
      assert(notOurs.at(-1).type === 'error' && notOurs.at(-1).message.includes("wasn't set up by Prompt Maker"), `a ComfyUI Prompt Maker didn't set up is left alone: ${JSON.stringify(notOurs)}`);
      const update = await stream('/api/comfy/update', {});
      assert(update.at(-1).type === 'error' && update.at(-1).message.includes("wasn't set up by Prompt Maker"), `and isn't updated either: ${JSON.stringify(update)}`);
      assert(await (await fetch(`http://127.0.0.1:${COMFY_PORT}/system_stats`)).ok, 'ComfyUI was never stopped for it');
      // On Create, the notice under the workflow says it, with the button.
      await js(`localStorage.setItem("pm.wf.minimax-h3-image", ${JSON.stringify(JSON.stringify(image))})`);
      await goto(`${APP}/#create`);
      await click('.model-card[data-id="minimax-h3-image"]');
      await waitFor('(document.querySelector("#wfpModels")?.textContent || "").includes("needs a newer ComfyUI") && !!document.querySelector("#wfpModels [data-act=mm-update]")', 'the notice offers ⬆ Update ComfyUI', 10000);
      assert(!(await text('#wfpModels')).includes('Install Missing Custom Nodes'), 'and no node pack to look for');
      await js(`localStorage.setItem("pm.wf.krea-2-character", ${JSON.stringify(JSON.stringify(krea))})`);
      await click('.model-card[data-id="krea-2-character"]');
      await waitFor('!!document.querySelector("#wfpModels [data-act=mm-pack][data-pack=comfyui-krea2edit]")', 'the Krea 2 notice offers ⬇ Install comfyui-krea2edit', 10000);
    } finally {
      Object.assign(OBJECT_INFO, away);
      for (const id of [image, krea]) {
        await fetch(`${APP}/api/workflows/${id}/models?fresh=1`); // the server's node list and check over every workflow see them back
        await fetch(`${APP}/api/workflows/${id}`, { method: 'DELETE', headers: { Origin: APP } });
      }
      await fetch(`${APP}/api/comfy/health?fresh=1`);
    }
  });

  await test('settings: ⬆ Updates says which version this is and checks on click; ↻ Restart is offered', async () => {
    await click('.tabs button[data-view="settings"]');
    await waitFor('/You have Prompt Maker \\d/.test(document.querySelector("#updNow").textContent)', 'the version and how it was installed');
    assert((await text('#updNow')).includes('git'), 'a repo copy says so');
    await click('[data-settings-tab="services"]');
    assert(await visible('[data-act="app-restart"]'), '↻ Restart on the Prompt Maker row');
    await click('[data-settings-tab="updates"]');
    assert(!(await visible('#updGo')), 'nothing to update before a check');
    await click('#updCheck');
    await waitFor('!document.querySelector("#updNote").hidden && document.querySelector("#updNote").textContent.length > 5', 'the check answers', 15000);
    assert((await text('#updNote')).includes('⚠️'), 'with the fake git it says the check failed, plainly');
    eq(await text('#updCheck'), 'Check again', 'and offers to check again');
    const st = await fetch(`${APP}/api/update`).then(r => r.json());
    eq(st.how, 'git', 'the server knows the kind of copy');
    eq(st.running, st.current, 'the running version is the one on disk');
    eq(st.stale, false, 'so nothing is stale');
    // Updated while this window was open: it says so, and reloads on a click.
    assert(!(await visible('#newVersion')) && !(await visible('#updReload')), 'nothing to reload for');
    await js(`(() => { const real = window.fetch; window.fetch = async (...a) => { const r = await real(...a); if (String(a[0]).startsWith('/api/')) Object.defineProperty(r, 'headers', { value: new Headers({ 'X-Prompt-Maker': '99.1.0 (abcdef0)' }) }); return r; }; window.stillOld = true; window.dispatchEvent(new Event('focus')); })()`);
    await waitFor('!document.querySelector("#newVersion").hidden', 'a newer one runs');
    assert((await text('#newVersion')).includes('Prompt Maker 99.1.0 is in'), await text('#newVersion'));
    assert((await text('#updNow')).includes('this window still shows') && await visible('#updReload'), `Updates says so too: ${await text('#updNow')}`);
    await shot('new-version');
    await click('#newVersionLater');
    assert(!(await visible('#newVersion')) && (await text('#studioVersion')).includes('reload for 99.1.0'), 'later: it stays by the version');
    await js('document.querySelector("#studioVersion button").click()');
    await waitFor('!window.stillOld && document.readyState === "complete" && !!document.querySelector("#studioVersion").textContent', 'the page is loaded again', 15000);
    assert(!(await visible('#newVersion')), 'and is the new one');
    await click('.tabs button[data-view="create"]');
  });

  await test('voices: one-click setup, describe a voice and hear it, keep it by name, say a line, rename, delete', async () => {
    await click('.tabs button[data-view="voices"]');
    await waitFor('document.querySelector("#view-voices").classList.contains("active") && !document.querySelector("#voiceSetup").hidden', 'the Voices page, not set up yet');
    assert((await text('#voiceSetup')).includes('GB'), 'says how much it downloads');
    assert(await js('document.querySelector("#voiceNew").hidden') && await visible('#voiceEmpty'), 'nothing to make voices with yet');
    await shot('voices-setup');
    await click('#voiceInstall');
    await waitFor('!document.querySelector("#voiceProgress").hidden || document.querySelector("#voiceSetup").hidden', 'a progress bar (or already done)');
    await toastText('Voices are ready', 15000);
    await waitFor('document.querySelector("#voiceSetup").hidden && !document.querySelector("#voiceNew").hidden', 'ready: the setup card goes, the voice form shows');
    assert(await fileExists(path.join(dataDir, 'voice', 'site', 'qwen_tts', '__init__.py')), 'the packages went into the data folder');
    const r = await (await fetch(`${APP}/api/voice`)).json();
    assert(r.installed && r.packages && r.models, `the server agrees: ${JSON.stringify(r).slice(0, 200)}`);
    await goto(`${APP}/#voices`);
    await waitFor('document.querySelector("#voiceSetup").hidden && !document.querySelector("#voiceNew").hidden', 'still installed after a reload');

    await js(`window.__voicePlays = []; window.__sawVoiceProgress = false;
      const original = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function(...args) { window.__voicePlays.push(this.currentSrc || this.src); return original.apply(this,args); };
      new MutationObserver(() => { if (!document.querySelector('#vHearProgress').hidden) window.__sawVoiceProgress = true; }).observe(document.querySelector('#vHearProgress'), {attributes:true});`);
    // Describe → hear → keep.
    await click('#vHear');
    await toastText('Describe the voice first');
    await type('#vDesc', 'A woman in her late twenties, warm light alto, soft Midwestern lilt');
    await click('#vHear');
    await waitFor('!document.querySelector("#vHeard").hidden && document.querySelector("#vPlay").src.includes("/voice/")', 'a clip to hear', 10000);
    assert(/\/voice\/[a-f0-9]{16}\.wav$/.test(await js('document.querySelector("#vPlay").src')), 'served from the voice folder');
    eq((await fetch(await js('document.querySelector("#vPlay").src'))).status, 200, 'the clip plays');
    eq(await js('document.activeElement.id'), 'vName', 'ready to be named');
    await click('#vKeep');
    await toastText('Give the voice a name');
    await type('#vName', 'Jess');
    await press('Enter');
    await toastText('Kept the voice “Jess”');
    eq(await count('#voiceList li'), 1, 'listed');
    eq(await js('window.__voicePlays.length'), 1, 'keeping a voice does not play a saved voice');
    assert(await js('window.__sawVoiceProgress && document.querySelector("#vHearProgress").hidden'), 'Hear it shows progress and clears it on completion');
    assert((await text('#voiceList li')).includes('Jess') && (await text('#voiceList li')).includes('Midwestern'), 'with its name and description');
    assert(await js('document.querySelector("#vHeard").hidden'), 'the form is ready for the next one');
    await type('#vDesc', 'please fail');
    await click('#vHear');
    await toastText('mock refuses');
    await type('#vDesc', 'A deep calm narrator');
    await click('#vHear');
    await waitFor('!document.querySelector("#vHeard").hidden', 'heard', 10000);
    await type('#vName', 'jess');
    await click('#vKeep');
    await toastText('already a voice called');
    await type('#vName', 'Narrator');
    await click('#vKeep');
    await toastText('Kept the voice “Narrator”');
    eq(await count('#voiceList li'), 2, 'two voices');

    // Use it: Speech opens with that voice. What it says is kept under Your sounds.
    await click('#voiceList li [data-act="say"]');
    await waitFor('!document.querySelector("#sndSpeech").hidden && document.querySelector("#spVoice").selectedOptions[0].text === "Jess"', 'Speech, with this voice');
    assert((await text('#sndSpeech [data-cost]')).includes('Free'), 'it says that it is free');
    await click('#sndSpeech [type=submit]');
    await toastText('Write what it should say first');
    await type('#spText', 'Every frame, generated. Nothing ever left my computer.');
    await click('#sndSpeech [type=submit]');
    await waitFor('document.querySelectorAll("#sndGroups .snd-take").length === 1', 'the line is among Your sounds', 10000);
    assert((await text('#sndGroups .snd-name')).includes('Every frame') && (await text('#sndGroups .snd-name')).includes('Jess') && (await text('#sndGroups .snd-name')).includes('made here'), 'with its words, its voice and where it was made');
    await click('[data-snd="voices"]');
    await click('#voiceList li [data-act="sample"]');
    assert((await text('#voiceList li .vl-said')).includes('out near the lake'), 'the sample of the voice');
    await shot('voices');

    const played = await js('window.__voicePlays.length');
    await click('#voiceList li:nth-child(2) [data-act="sample"]');
    await click('#voiceList li [data-act="sample"]');
    eq(await js('window.__voicePlays.length'), played + 2, 'each Sample click plays exactly one voice');
    assert(await js('[...document.querySelectorAll("#voiceList audio")].filter(a=>!a.paused).length <= 1'), 'at most one saved voice plays');
    const beforeDelete = await js('window.__voicePlays.length');
    // Rename, delete (asks once).
    await click('#voiceList li [data-act="rename"]');
    await type('#voiceList li .vl-name input', 'Jess from Ohio');
    await press('Enter');
    await waitFor('document.querySelector("#voiceList li .vl-name").textContent.includes("Jess from Ohio")', 'renamed');
    eq((await (await fetch(`${APP}/api/voice`)).json()).voices[0].name, 'Jess from Ohio', 'saved');
    await click('#voiceList li [data-act="delete"]');
    eq(await count('#voiceList li'), 2, 'one click asks');
    assert((await text('#voiceList li [data-act="delete"]')).includes('Sure?'), 'and says so');
    await click('#voiceList li [data-act="delete"]');
    await toastText('Deleted the voice');
    eq(await count('#voiceList li'), 1, 'gone; the Narrator stays');
    eq(await js('window.__voicePlays.length'), beforeDelete, 'rename and delete do not replay old voices');
    await click('.tabs button[data-view="create"]');
  });

  await test('voices and sound: ElevenLabs connected, a voice found, takes made and compared, effects, music, nothing paid by surprise', async () => {
    const asked = path => eleven.asked.filter(x => x.path.startsWith(path)), takes = () => count('#sndGroups .snd-take');
    await click('.tabs button[data-view="voices"]');
    await click('[data-snd="music"]');
    await waitFor('!document.querySelector("#sndConnect").hidden', 'music asks for ElevenLabs');
    eq(eleven.asked.length, 0, 'nothing went to ElevenLabs before a key was given');
    await click('#sndConnect [data-el="connect"]');
    await type('#elKey', 'wrong-key-000');
    assert(await js('!!document.querySelector("dialog.el-connect[data-not-assistant]:modal")'), 'the assistant is kept out of the key dialog');
    await click('.el-connect [type=submit]');
    await waitFor('!document.querySelector(".el-connect [role=alert]").hidden', 'a wrong key is refused, in the dialog');
    await type('#elKey', 'good-key-1234');
    await press('Enter');
    await toastText('ElevenLabs is connected');
    assert((await text('#elStatus')).includes('98,800 credits left'), `the credits left are shown: ${await text('#elStatus')}`);
    assert(!(await js('document.documentElement.outerHTML.includes("good-key") || JSON.stringify(localStorage).includes("good-key")')), 'the key is not on the page');

    // Find a voice, hear it, add it.
    await click('[data-snd="voices"]');
    await click('[data-el="find"]');
    await waitFor('document.querySelectorAll(".el-voice").length === 3', 'voices to pick from');
    await type('.el-filters [name=search]', 'storyteller');
    await waitFor('document.querySelectorAll(".el-voice").length === 1 && document.querySelector(".el-voice").textContent.includes("George")', 'found by how it sounds');
    assert((await text('.el-voice')).includes('Costs 2× the credits'), 'a voice that costs more says so');
    await click('.el-voice [data-hear]');
    await waitFor('document.querySelector(".el-voice [data-hear]").textContent.includes("Stop")', 'its sample plays');
    await click('.el-voice [data-take]');
    await toastText('“George” is one of your voices now');
    await click('.el-finder .icon-btn');
    const voicesHere = await count('#voiceList li');
    assert((await text('#voiceList li:last-child')).includes('George'), 'listed with the ones made here');
    assert((await text('#voiceList li:last-child')).includes('ElevenLabs') && voicesHere >= 1, 'marked as ElevenLabs');

    // Speech: the cost first, then two takes; the best gets a star.
    await js('document.querySelector("#voiceList li:last-child [data-act=say]").click()');
    await type('#spText', 'The harbor is quiet.');
    await click('#spTags button');
    eq(await value('#spText'), 'The harbor is quiet. [whispers] ', 'a direction goes where the cursor is');
    await type('#spText', 'The harbor is quiet.');
    await click('#spTakes [data-v="2"]');
    eq(await text('#sndSpeech [data-cost]'), 'About 40 ElevenLabs credits a take, 80 in all. It takes about 1 second to say.', 'twenty characters at double the price');
    const had = await takes();
    assert(!(await visible('#spSpeed')), 'the most natural way has no speed, so none is offered');
    await js('document.querySelector("#sndSpeech").requestSubmit()');
    await sleep(350); // (a slow double click: the order is in already)
    await js('document.querySelector("#sndSpeech").requestSubmit()');
    await waitFor(`document.querySelectorAll("#sndGroups .snd-take").length === ${had + 2}`, 'two takes', 10000);
    eq(asked('/v1/text-to-speech/').length, 2, 'and not four');
    eq(await js('document.querySelector("#sndGroups .snd-group:first-child .snd-take:nth-of-type(2) [data-play]").getAttribute("aria-label")'), 'Play The harbor is quiet., take 2', 'each take has a name of its own to a screen reader');
    await click('#sndGroups .snd-group:first-child .snd-take:nth-of-type(2) [data-star]');
    await waitFor('document.querySelector("#sndGroups .snd-group:first-child .snd-take:nth-of-type(2) [data-star]").getAttribute("aria-pressed") === "true"', 'a star');
    await click('#sndStars');
    eq(await takes(), 1, 'only the best');
    await click('#sndStars');
    await click('#sndGroups .snd-group:first-child .snd-take [data-play]');
    await waitFor('document.querySelector("#sndGroups .snd-take.playing")', 'it plays');
    await shot('sounds');

    // An effect, and music: refused words come back with others to use.
    await click('[data-snd="effect"]');
    await click('#sndEffect .chip-btn');
    await click('#sndEffect [type=submit]');
    await waitFor(`document.querySelectorAll("#sndGroups .snd-take").length === ${had + 3}`, 'the effect', 10000);
    await click('[data-snd="music"]');
    await type('#muText', 'Something like the Beatles');
    await click('#sndMusic [type=submit]');
    await waitFor('!!document.querySelector("[data-suggest]")', 'music that names a band is refused, with other words', 10000);
    await click('[data-suggest]');
    eq(await value('#muText'), 'Warm sixties guitar pop with close harmonies', 'they are put in the box');
    // Leaving the page or reloading while one is made loses nothing.
    await type('#muText', 'slow piano');
    await click('#sndMusic [type=submit]');
    await waitFor('!!document.querySelector(".snd-job.making")', 'it is being made');
    await goto(`${APP}/#voices`);
    eq(await value('#muText'), 'slow piano', 'the words are still there');
    await waitFor(`document.querySelectorAll("#sndGroups .snd-take").length === ${had + 4}`, 'and the music arrives', 10000);
    eq(asked('/v1/music').length, 2, 'ordered once');

    // ■ Stop: what is on its way was paid for, so it is waited for and kept. The rest isn't made.
    await type('#muText', 'slow strings');
    await click('#muTakes [data-v="2"]');
    await waitFor('!document.querySelector("#sndMusic [type=submit]").disabled', 'ready for the next');
    await click('#sndMusic [type=submit]');
    await waitFor('!!document.querySelector(".snd-job.making [data-stop]")', 'two are being made');
    await js('document.querySelector(".snd-job [data-stop]").focus()');
    await waitFor('document.querySelector(".snd-job small").textContent.startsWith("1 of 2")', 'which of how many');
    await sleep(1200);
    eq(await js('document.activeElement.hasAttribute("data-stop")'), true, 'the button keeps the focus while the row changes');
    // A restart asks first: it might lose what this costs.
    eq((await fetch(`${APP}/api/services/app/restart`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 409, 'no restart meanwhile without asking');
    await press('Enter');
    await waitFor('document.querySelector(".snd-job small")?.textContent.includes("finished and kept")', 'it says what Stop does');
    await waitFor(`document.querySelectorAll("#sndGroups .snd-take").length === ${had + 5} && !document.querySelector(".snd-job")`, 'the first one is kept', 10000);
    eq(asked('/v1/music').length, 3, 'the second was never ordered');
    await click('#muTakes [data-v="1"]');

    // A voice from a description: three to choose from, still there after a reload.
    await click('[data-snd="voices"]');
    await click('[data-el="design"]');
    await type('.el-designer textarea', 'A tired old sailor, slow and warm, who has seen it all');
    await click('.el-designer [type=submit]');
    await waitFor('document.querySelectorAll(".el-design .el-voice").length === 3', 'three voices', 10000);
    await goto(`${APP}/#voices`);
    await click('[data-el="design"]');
    await waitFor('document.querySelectorAll(".el-design .el-voice").length === 3', 'still there after a reload');
    await type('.el-design .el-voice input', 'Sailor');
    await click('.el-design [data-take]');
    await toastText('“Sailor” is one of your voices now');
    await click('.el-designer .icon-btn');
    eq(asked('/v1/text-to-voice/design').length, 1, 'paid for once');

    // The assistant asks before it presses a button that costs credits.
    await click('[data-snd="speech"]');
    const sailor = (await (await fetch(`${APP}/api/voice`)).json()).voices.find(v => v.name === 'Sailor');
    await choose('#spVoice', sailor.id);
    await type('#spText', 'Low tide at five.');
    await click('#spTakes [data-v="1"]');
    const spoke = asked('/v1/text-to-speech/').length;
    if (!(await visible('#assistant'))) await click('#askBtn');
    for (const [answer, reply] of [['no', 'nothing was made'], ['yes', 'It is being made']]) {
      await type('#asInput', 'say it on the sound page');
      await press('Enter');
      await waitFor('!!document.querySelector("#asLog .as-confirm")', 'it asks you first', 15000);
      assert((await text('#asLog .as-confirm')).includes('17 ElevenLabs credits'), `and says what it costs: ${await text('#asLog .as-confirm')}`);
      eq(asked('/v1/text-to-speech/').length, spoke, 'nothing was ordered yet');
      await click(`#asLog .as-confirm [data-confirm="${answer}"]`);
      await waitFor(`document.querySelector("#asStop").hidden && [...document.querySelectorAll("#asLog .as-msg.bot")].at(-1).textContent.includes(${q(reply)})`, reply, 20000);
    }
    await waitFor(`document.querySelector("#sndGroups .snd-name")?.textContent.includes("Low tide")`, 'made after your yes', 10000);
    eq(asked('/v1/text-to-speech/').length, spoke + 1, 'once');
    await click('#asClear'); await click('#asClear'); await click('#asClose');
    await fetch(`${APP}/api/voice/voices/${sailor.id}`, { method: 'DELETE' });

    // Search, rename, change and make again, delete and bring back.
    await type('#sndFind', 'harbor');
    eq(await takes(), 2, 'found by the words');
    await click('#sndGroups header .snd-menu summary');
    await click('#sndGroups [data-rename]');
    await type('#sndGroups .snd-name input', 'Opening line');
    await press('Enter');
    await waitFor('document.querySelector("#sndGroups .snd-name").textContent.includes("Opening line")', 'renamed');
    await click('#sndGroups [data-again]');
    await waitFor('!document.querySelector("#sndSpeech").hidden', 'Edit and make again: back in the form');
    eq(await value('#spText'), 'The harbor is quiet.', 'with its words');
    await click('#sndGroups .snd-take .snd-menu summary');
    await click('#sndGroups .snd-take [data-delete]');
    await toastText('You can bring it back');
    eq(await takes(), 1, 'gone');
    await click('#sndDeleted');
    await waitFor('document.querySelector("#recentlyDeleted").open && !!document.querySelector("#recentlyDeleted .earlier-card[data-kind=sound] audio")', 'in Recently deleted, to listen to');
    await click('#recentlyDeleted .earlier-card[data-kind=sound] .btn.primary');
    await waitFor('document.querySelectorAll("#sndGroups .snd-take").length === 2', 'and back');
    await js('[...document.querySelectorAll("#recentlyDeleted .earlier-card[data-kind=sound] button")].find(b => b.textContent === "Show me").click()');
    await waitFor('!document.querySelector("#recentlyDeleted").open && document.activeElement.matches("#sndGroups [data-play]") && document.querySelector("#sndFind").value === ""', 'Show me goes to it');

    // A line for a video: the assistant asks before a paid voice says it, and a line said before costs nothing.
    await h3WithSound();
    await goto(`${APP}/#create`);
    await click('.model-card[data-id="minimax-h3"]');
    await waitFor('!document.querySelector("#lineBlock").hidden', 'a video model that takes a line');
    await type('#theme', 'a door opens');
    if (!(await visible('#assistant'))) await click('#askBtn');
    const before = asked('/v1/text-to-speech/').length;
    for (const [answer, reply] of [['no', 'stays silent'], ['yes', 'George says it.'], [null, 'George says it.']]) {
      await type('#asInput', 'george says it');
      await press('Enter');
      if (answer) {
        await waitFor('!!document.querySelector("#asLog .as-confirm")', 'it asks you first', 15000);
        assert((await text('#asLog .as-confirm')).includes('Come in, please.') && (await text('#asLog .as-confirm')).includes('ElevenLabs credits'), `the line and its cost: ${await text('#asLog .as-confirm')}`);
        await click(`#asLog .as-confirm [data-confirm="${answer}"]`);
      }
      await waitFor(`document.querySelector("#asStop").hidden && [...document.querySelectorAll("#asLog .as-msg.bot")].at(-1).textContent.includes(${q(reply)})`, reply, 30000);
      eq(asked('/v1/text-to-speech/').length, before + Number(answer !== 'no'), answer ? `ordered after “${answer}”` : 'the same line again is free');
    }
    await waitFor('document.querySelector("#lineHint").textContent.includes("it costs nothing")', 'Create says so too');
    await openPanel('create-line');
    await type('#lineText', 'Something else entirely.');
    assert(/About \d+ ElevenLabs credits/.test(await text('#lineHint')), `and what a new line costs: ${await text('#lineHint')}`);
    // A job with lines asks before it starts, once, and then goes on by itself.
    for (const [answer, reply] of [['no', 'No job then.'], ['yes', 'The job is on.']]) {
      await type('#asInput', 'two lines for george');
      await press('Enter');
      await waitFor('!!document.querySelector("#asLog .as-confirm")', 'it asks before the job starts', 15000).catch(async err => { throw new Error(`${err.message}: ${(await text('#asLog')).slice(-900)}`); });
      assert((await text('#asLog .as-confirm')).includes('Go ahead for the whole job?'), await text('#asLog .as-confirm'));
      await click(`#asLog .as-confirm [data-confirm="${answer}"]`);
      await waitFor(`[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1).textContent.includes(${q(reply)})`, reply, 30000);
      if (answer === 'no') eq((await (await fetch(`${APP}/api/jobs`)).json()).filter(j => j.title === 'Two lines').length, 0, 'no job was made');
    }
    const job = async () => (await (await fetch(`${APP}/api/jobs`)).json()).find(j => j.title === 'Two lines');
    for (let i = 0; i < 150 && (await job())?.status !== 'done'; i++) await sleep(200);
    eq(`${(await job()).status} ${(await job()).units.map(u => u.status + (u.error ? ` (${u.error})` : ''))}`, 'done done,done', 'it ran to its end');
    eq(asked('/v1/text-to-speech/').length, before + 2, 'the line is paid for once, without another question');
    await fetch(`${APP}/api/jobs/${(await job()).id}`, { method: 'DELETE' });
    await click('#asClear'); await click('#asClear'); await click('#asClose');
    await js('document.querySelector("#lineClear").click()');
    await click('.model-card[data-id="krea2-raw"]');
    for (const e of (await (await fetch(`${APP}/api/history`)).json()).filter(x => x.theme === 'a door opens')) await fetch(`${APP}/api/history/${e.id}`, { method: 'DELETE' });
    await click('.tabs button[data-view="voices"]');

    // On Create a voice that costs credits says so, and is never picked by itself. Then all is put back.
    const list = (await (await fetch(`${APP}/api/voice`)).json()).voices, george = list.find(v => v.name === 'George');
    await fetch(`${APP}/api/voice/voices/${george.id}`, { method: 'DELETE' });
    for (const s of (await (await fetch(`${APP}/api/sounds`)).json()).sounds) await fetch(`${APP}/api/sounds/${s.id}`, { method: 'DELETE' });
    await emptyDeleted();
    await click('#elStatus summary');
    await click('#elStatus [data-el="disconnect"]');
    await click('#elStatus [data-el="disconnect"]');
    await toastText('Disconnected');
    assert(!(await fileExists(path.join(dataDir, 'elevenlabs.json'))), 'the key is gone');
    await js('localStorage.removeItem("pm.sound")');
    await goto(`${APP}/#create`);
  });

  await test('🎙 a line in step 3: said in a kept voice at Generate, the video\'s soundtrack at Render, saved and put back', async () => {
    const narrator = (await (await fetch(`${APP}/api/voice`)).json()).voices.find(v => v.name === 'Narrator');
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea2-raw"]');
    assert(await js('document.querySelector("#lineBlock").hidden'), 'no line on an image model');
    await h3WithSound();
    await click('.model-card[data-id="minimax-h3"]');
    const h3 = (await (await fetch(`${APP}/api/workflows`)).json()).find(f => f.modelId === 'minimax-h3' && f.maps.audio);
    await choose('#wfpSelect', h3.id);
    await waitFor('!document.querySelector("#lineBlock").hidden && !document.querySelector("#lineForm").hidden', 'the line form on MiniMax H3 (its workflow takes a sound file)');
    await openPanel('create-line');
    eq(await js('[...document.querySelectorAll("#lineVoice option")].map(o => o.textContent).join("|")'), 'No line|🎙 Narrator', 'your voices to pick from');
    // A typed size of another shape gives way to the picture's shape: MiniMax has named sizes (768p, 2K), so no W×H
    // of the new shape can replace it, and it used to stick (Square from the picture, 832×1248 rendered).
    await choose('#resolution', '__custom');
    await type('#resW', '832'); await type('#resH', '1248');
    await click('#resUse');
    eq(await value('#resolution'), '832×1248', 'your own size on MiniMax');
    eq(await value('#aspect'), '2:3', 'with its shape');
    await setFiles('#imageInput', [square]);
    await waitFor('document.querySelector("#aspect").value === "1:1"', 'a square picture: Shape from image is 1:1');
    assert(await js('document.querySelector("#resolution").value !== "832×1248"'), 'the typed 2:3 size gives way');
    eq(await value('#resolution'), '768p', 'to the model\'s usual size');
    await setFiles('#imageInput', [fixture]);
    await waitFor('!document.querySelector("#dropzone .dz-preview").hidden', 'image in');
    await choose('#lineVoice', narrator.id);
    await type('#lineText', 'Every frame, generated. Nothing ever left my computer.');
    await press('Tab');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'MP4TEST she looks up from her coffee and speaks');
    await type('#duration', '1');
    assert(await js('document.querySelector("#durationNote").hidden'), 'no duration note before the line is said');
    await click('#generateBtn');
    await genDone();
    const entry = (await (await fetch(`${APP}/api/history`)).json())[0];
    assert(/^[a-f0-9]{16}\.wav$/.test(entry.line?.file || '') && entry.line.seconds > 0 && entry.line.voice?.name === 'Narrator' && entry.line.text.startsWith('Every frame'), `the line was said and saved with the prompt: ${JSON.stringify(entry.line)}`);
    // The dial says 1 s, the line is longer: Duration says what the video will be, so the length is no surprise.
    const least = Math.ceil((entry.line.seconds + 1) * 10) / 10;
    assert(!(await js('document.querySelector("#durationNote").hidden')), `the duration note shows once the line is said (dial ${await value('#duration')}, line ${JSON.stringify(entry.line.text)} vs ${JSON.stringify(await value('#lineText'))}, note ${JSON.stringify(await text('#durationNote'))})`);
    eq(await text('#durationNote'), `→ ${least} s, as long as the line`, 'with the length the line sets (the line plus a second)');
    await type('#duration', '20');
    assert(await js('document.querySelector("#durationNote").hidden'), 'and goes when the dial is longer than the line');
    await type('#duration', '1');
    assert(await fileExists(path.join(dataDir, 'voice', 'clips', entry.line.file)), 'its clip is in the data folder');
    const asked = JSON.stringify(mock.log.at(-1).messages);
    assert(asked.includes('SPOKEN LINE') && asked.includes('Every frame, generated. Nothing ever left my computer.'), 'the Brain is told the exact words');
    await click('.take .rb-count button[data-value="1"]');
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img, .take .rtile video") && !document.querySelector(".take .rtile.running")', 'rendered', 15000);
    let p = comfy.prompts.at(-1).prompt;
    eq(p['200']?.inputs.audio, `prompt-maker_${entry.line.file}`, 'the clip went to ComfyUI as the soundtrack');
    eq(JSON.stringify(p['105:16'].inputs.conditioning), '["201",0]', 'through the Add Guide node');
    assert(Number(p['105:111'].inputs.value) >= entry.line.seconds + 1, `the clip is at least as long as the line: ${p['105:111'].inputs.value}s for ${entry.line.seconds}s`);
    await click('.take .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'lightbox');
    assert((await text('#lbInfo')).includes('Says') && (await text('#lbInfo')).includes('Every frame') && (await text('#lbInfo')).includes('Narrator'), 'the full-screen view shows what is said, and by which voice');
    // 🎙 The clip is cut to the line: the mock's video is 5 s and the line shorter, so what came after the words is gone.
    const lined = (await (await fetch(`${APP}/api/history`)).json()).find(e => e.id === entry.id).variations[0].renders.at(-1);
    assert(lined.cut && Math.abs(lined.cut.to - (entry.line.seconds + 0.35)) < 0.02 && lined.cut.from >= 4.9, `the render was cut to the line: ${JSON.stringify(lined.cut)} for a ${entry.line.seconds}s line`);
    const probed = await new Promise(r => { let s = ''; const p = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(dataDir, 'renders', lined.files[0].file)]); p.stdout.on('data', d => { s += d; }); p.on('close', () => r(Number.parseFloat(s))); p.on('error', () => r(null)); });
    assert(probed != null && Math.abs(probed - lined.cut.to) < 0.2, `and the file is that long: ${probed}s for ${lined.cut.to}s`);
    assert((await text('#lbInfo')).includes('Cut to the line'), 'the full-screen view says it was cut to the line');
    await press('Escape');

    // No line: the sound nodes are left out.
    await click('#lineClear');
    await waitFor('document.querySelector("#lineText").value === ""', 'cleared');
    await type('#theme', 'she sips her coffee');
    await click('#generateBtn');
    await genDone();
    assert(!(await (await fetch(`${APP}/api/history`)).json())[0].line, 'no line this time');
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img, .take .rtile video") && !document.querySelector(".take .rtile.running")', 'rendered', 15000);
    p = comfy.prompts.at(-1).prompt;
    assert(!p['200'] && !p['201'] && JSON.stringify(p['105:16'].inputs.conditioning) === '["105:104",0]', 'Load Audio and Add Guide are gone, the rest wired as before');

    // A workflow that takes no line: step 3 offers the one that does, and the assistant switches by itself.
    const plain = await (await fetch(`${APP}/api/workflows`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modelId: 'minimax-h3', name: 'H3 without sound', source: 'upload', prompt: JSON.parse(await fs.readFile(apiWorkflowFile, 'utf8')), mapping: { prompt: [{ node: '6', input: 'text' }], image: null, video: null, seed: [] } }) })).json();
    await goto(`${APP}/#create`);
    await choose('#wfpSelect', plain.id);
    await waitFor('!document.querySelector("#lineBlock").hidden && !document.querySelector("#lineSwitch").hidden && document.querySelector("#lineForm").hidden', 'the line block offers the workflow that takes a line');
    await click('#lineSwitchBtn');
    await waitFor(`document.querySelector("#wfpSelect").selectedOptions[0]?.textContent === ${q(h3.name)} && !document.querySelector("#lineForm").hidden`, 'one click picks it').catch(async e => { throw new Error(`${e.message} | picked: ${await js('document.querySelector("#wfpSelect").selectedOptions[0]?.textContent')} | form hidden: ${await js('document.querySelector("#lineForm").hidden')} | switch hidden: ${await js('document.querySelector("#lineSwitch").hidden')} | toast: ${await text('#toast')}`); });
    await choose('#wfpSelect', plain.id);
    await waitFor('document.querySelector("#lineForm").hidden', 'back on the plain one');

    // The assistant sets a line and makes voices too (switching the workflow by itself).
    if (!(await visible('#assistant'))) await click('#askBtn');
    await type('#asInput', 'make her say "Hello there, and welcome."');
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    const said = await js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""');
    assert(said.includes('Narrator says “Hello there, and welcome.”'), `the assistant set the line: ${said}`);
    eq(await value('#lineText'), 'Hello there, and welcome.', 'on the Spoken line step');
    eq(await js('document.querySelector("#wfpSelect").selectedOptions[0]?.textContent'), h3.name, 'on the workflow that takes the line');
    await fetch(`${APP}/api/workflows/${plain.id}`, { method: 'DELETE', headers: { Origin: APP } });
    await type('#asInput', 'make a new voice called Sam');
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    assert((await js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""')).includes('kept the voice “Sam”'), 'and made a voice');
    await type('#asInput', 'make a new voice called Sam');
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    assert((await js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""')).includes('“Sam” is already there'), 'the same name again just uses it (a job run twice keeps going)');
    eq(await js('[...document.querySelectorAll("#lineVoice option")].map(o => o.textContent).join("|")'), 'No line|🎙 Narrator|🎙 Sam', 'which step 3 offers right away');
    await type('#asInput', 'remake the voice called Sam');
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 20000);
    assert((await js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""')).includes('Remade the voice “Sam”'), `a new description remakes the voice under its name: ${await js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""')}`);
    const sams = (await (await fetch(`${APP}/api/voice`)).json()).voices.filter(v => v.name === 'Sam');
    eq(sams.map(v => v.description).join('|'), 'a bright young narrator, quick and warm', 'one Sam, the new one (the old one is gone, its name was free again)');
    await click('#asClear');
    await click('#asClear');
    await click('#asClose');

    // History puts the line back.
    await click('.tabs button[data-view="history"]');
    await waitFor('[...document.querySelectorAll(".hcard")].some(c => c.textContent.includes("looks up from her coffee"))', 'the card');
    const n = await js('[...document.querySelectorAll(".hcard")].findIndex(c => c.textContent.includes("looks up from her coffee")) + 1');
    await click(`.hcard:nth-of-type(${n}) [data-act="open"]`);
    await waitFor('document.querySelector("#lineText").value.startsWith("Every frame")', 'the line is back');
    eq(await value('#lineVoice'), narrator.id, 'in its voice');
    await click('#lineClear');
    await js('document.querySelector("#imageClear").click()');
    await click('.model-card[data-id="krea2-raw"]');

    // Deleting the entry takes the clip too, in the data folder and in ComfyUI's input folder, and the words of the line.
    assert(await fileExists(path.join(comfyRoot, 'input', `prompt-maker_${entry.line.file}`)), "ComfyUI's input folder has the clip before");
    await fetch(`${APP}/api/history/${entry.id}`, { method: 'DELETE' });
    assert(await fileExists(path.join(dataDir, 'voice', 'clips', entry.line.file)), 'as long as it can come back, its clip stays');
    await emptyDeleted();
    assert(!(await fileExists(path.join(dataDir, 'voice', 'clips', entry.line.file))), 'its clip is gone from the data folder');
    assert(!(await fileExists(path.join(comfyRoot, 'input', `prompt-maker_${entry.line.file}`))), "and ComfyUI's copy of it");
    assert(!(await fs.readFile(path.join(dataDir, 'history.json.bak'), 'utf8').catch(() => '')).includes('Nothing ever left my computer'), 'no copy of History from before the delete still has the line');
  });

  await test('video editor: choose clips, reorder, trim, preview and save without changing originals', async () => {
    if (!(await clip)) return console.log('    (skipped: no ffmpeg)');
    const specs = [{ title: 'Red scene', color: 'red', size: '160x90', length: 3, audio: true }, { title: 'Blue scene', color: 'blue', size: '90x160', length: 4 }, { title: 'Unused scene', color: 'green', size: '160x90', length: 2 }];
    const fixtures = [];
    for (const spec of specs) {
      const id = crypto.randomUUID(), renderId = crypto.randomUUID(), file = `${renderId}_0.mp4`, createdAt = new Date().toISOString();
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=${spec.color}:s=${spec.size}:r=24:d=${spec.length}`, ...(spec.audio ? ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1'] : []), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', ...(spec.audio ? ['-c:a', 'aac'] : []), path.join(dataDir, 'renders', file)]);
      fixtures.push({ id, theme: spec.title, modelId: 'joined', modelName: 'Sample video', modelKind: 'video', createdAt, variations: [{ versions: [{ text: '', createdAt }], renders: [{ id: renderId, seed: 0, createdAt, files: [{ file, kind: 'video', name: file }] }] }] });
    }
    const history = await (await fetch(`${APP}/api/history`)).json();
    await fs.writeFile(path.join(dataDir, 'history.json'), JSON.stringify([...fixtures, ...history]));
    await goto(`${APP}/#video-editor`);
    await waitFor('document.querySelectorAll("#veLibrary [data-add]").length >= 3', 'video picker');
    assert(await js('document.querySelector("#veSave").disabled'), 'empty film cannot be exported');
    const red = fixtures[0].variations[0].renders[0], blue = fixtures[1].variations[0].renders[0];
    const add = r => `#veLibrary [data-add="${r.id}/${r.files[0].file}"]`;
    await click(add(red)); await click(add(blue));
    await waitFor('!document.querySelector("#veSave").disabled', 'metadata loaded');
    eq(await count('#veTimeline > li'), 2, 'only the chosen two videos');
    const dragClip = async (nth, destination, capture = false) => {
      const start = await locate(`#veTimeline li:nth-child(${nth}) .ve-drag-handle`);
      assert(!start.err, 'drag grip is reachable');
      const target = await js(`(() => { const wrap = document.querySelector('#veTimelineWrap').getBoundingClientRect(); const first = document.querySelector('#veTimeline li').getBoundingClientRect(); return { x: ${destination === 'first' ? 'first.left + 5' : 'wrap.right - 15'}, y: first.top + 65 }; })()`);
      const intercepted = new Promise(resolve => cdp.on('Input.dragIntercepted', resolve));
      await cdp.send('Input.setInterceptDrags', { enabled: true });
      try {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x, y: start.y });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: start.x, y: start.y, button: 'left', buttons: 1, clickCount: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x + 16, y: start.y + 3, button: 'left', buttons: 1 });
        const event = await Promise.race([intercepted, sleep(4000).then(() => { throw new Error('Native drag did not start'); })]);
        for (const type of ['dragEnter', 'dragOver']) await cdp.send('Input.dispatchDragEvent', { type, x: target.x, y: target.y, data: event.data });
        await waitFor('!document.querySelector("#veDropMarker").hidden && document.querySelector("#veTimeline .dragging")', 'drag destination and moving card visible');
        assert((await text('#veDropMarker')).includes(destination === 'first' ? 'clip 1' : 'clip 2'), 'destination number shown');
        if (capture) await shot('video-editor-rearrange');
        await cdp.send('Input.dispatchDragEvent', { type: 'drop', x: target.x, y: target.y, data: event.data });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y, button: 'left', clickCount: 1 });
      } finally { await cdp.send('Input.setInterceptDrags', { enabled: false }); }
      await waitFor('document.querySelector("#veDropMarker").hidden && !document.querySelector("#veTimeline .dragging")', 'drag decorations clear after drop');
    };
    await dragClip(2, 'first', true);
    assert((await js('document.querySelector("#veTimeline li").dataset.video')).startsWith(blue.id), 'native drag moves blue before red');
    await dragClip(1, 'last');
    assert((await js('document.querySelector("#veTimeline li:last-child").dataset.video')).startsWith(blue.id), 'drop in empty space appends blue');
    await click('#veTimeline li:nth-child(2) [data-action="earlier"]');
    assert((await js('document.querySelector("#veTimeline li").dataset.video')).startsWith(blue.id), 'blue moved first');
    await click('#veTimeline li:first-child [data-action="select"]');
    await type('#veStart', '0.5'); await press('Tab');
    await type('#veEnd', '2'); await press('Tab');
    await click('#veTimeline li:nth-child(2) [data-action="select"]');
    await type('#veStart', '0.25'); await press('Tab');
    await type('#veEnd', '1.5'); await press('Tab');
    await click('#veTimeline li:nth-child(2) .ve-drag-handle');
    await press('ArrowLeft');
    assert((await js('document.querySelector("#veTimeline li").dataset.video')).startsWith(red.id), 'keyboard moves the focused clip');
    eq(await value('#veStart'), '0.25', 'trim follows reordered clip');
    await press('End');
    assert((await js('document.querySelector("#veTimeline li:last-child").dataset.video')).startsWith(red.id), 'End moves the clip to the end');
    await type('#veTitle', 'Two scenes');
    await click('#vePlay');
    await waitFor('document.querySelector("#veClipNumber").textContent.includes("Clip 2")', 'preview advances at trimmed end', 10000);
    await waitFor('document.querySelector("#vePlay").textContent.includes("Preview film")', 'preview finishes', 10000);
    await click('.tabs [data-view="gallery"]'); await click('.tabs [data-view="video-editor"]');
    eq(await value('#veStart'), '0.25', 'edits survive switching tabs');
    await viewport(390, 900, true);
    assert(await js('document.documentElement.scrollWidth <= innerWidth + 1'), 'editor fits a phone');
    await shot('video-editor-mobile');
    await viewport(1440, 1100);
    await shot('video-editor');
    const originals = await Promise.all([red, blue].map(r => fs.readFile(path.join(dataDir, 'renders', r.files[0].file))));
    await click('#veSave');
    await waitFor('!document.querySelector("#veResult").hidden', 'saved film', 60000);
    const made = (await (await fetch(`${APP}/api/history`)).json())[0], output = made.variations[0].renders[0];
    eq(made.theme, 'Two scenes', 'film name saved');
    eq(output.joined.map(c => c.renderId).join(','), `${blue.id},${red.id}`, 'saved in chosen order, unused clip excluded');
    eq(output.joined[0].start, 0.5, 'blue starts at trim'); eq(output.joined[0].end, 2, 'blue ends at trim');
    const out = path.join(dataDir, 'renders', output.files[0].file), info = await videotools.probe(out);
    assert(Math.abs(info.seconds - 2.75) < 0.15, `trimmed durations add up: ${info.seconds}`);
    eq(info.width, 90, 'first clip sets width'); eq(info.height, 160, 'first clip sets height');
    const pixel = at => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', out, '-vf', 'crop=2:2:44:78', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    const first = pixel(0.5), second = pixel(2);
    assert(first[2] > first[0] + 100 && second[0] > second[2] + 100, 'actual film plays blue then red');
    assert(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', out], { encoding: 'utf8' }).includes('aac'), 'silent and short-audio sources export with sound track');
    const loudness = at => {
      const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', out, '-t', '0.15', '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
      let sum = 0; for (let i = 0; i < pcm.length; i += 2) sum += Math.abs(pcm.readInt16LE(i));
      return sum / (pcm.length / 2);
    };
    assert(loudness(0.5) < 10 && loudness(1.8) > 100 && loudness(2.6) < 10, 'sound follows trims, with silence for the silent clip and after the short audio');
    for (const [i, r] of [red, blue].entries()) assert(originals[i].equals(await fs.readFile(path.join(dataDir, 'renders', r.files[0].file))), 'source bytes unchanged');
    const request = body => fetch(`${APP}/api/renders/join`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: APP }, body: JSON.stringify(body) });
    for (const bad of [{ start: -1, end: 2 }, { start: 2, end: 1 }, { start: 0, end: 99 }, { start: '0', end: 1 }, { start: 0, end: 0.01 }]) {
      eq((await request({ clips: [{ id: red.id, ...bad }] })).status, 400, 'invalid trim rejected');
    }
    eq((await request({ clips: [{ id: red.id, file: blue.files[0].file, start: 0, end: 1 }] })).status, 400, 'file must belong to the render');
    eq((await request({ clips: Array.from({ length: 61 }, () => ({ id: red.id })) })).status, 400, 'clip limit enforced');
    const single = await request({ clips: [{ id: red.id, start: 0.25, end: 1 }], title: 'One moment' });
    eq(single.status, 200, 'one trimmed clip can be saved');
    const singleResult = await single.json();
    // A joined video goes into the folder it was asked for with; one deleted meanwhile doesn't stop it.
    const reel = await fetch(`${APP}/api/library-folders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Reel' }) }).then(r => r.json());
    const inReel = await request({ clips: [{ id: red.id, start: 0.25, end: 1 }], title: 'In a folder', folder: reel.id }).then(r => r.json());
    eq(inReel.folder, reel.id, 'the joined video says its folder');
    eq((await fetch(`${APP}/api/library-folders`).then(r => r.json())).items[inReel.render.id], reel.id, 'and is in it');
    await fetch(`${APP}/api/library-folders/${reel.id}`, { method: 'DELETE' });
    const noReel = await request({ clips: [{ id: red.id, start: 0.25, end: 1 }], title: 'In no folder', folder: reel.id }).then(r => r.json());
    eq(noReel.folder, null, 'a deleted folder does not stop a join');
    for (const x of [inReel, noReel]) await fetch(`${APP}/api/history/${x.entry.id}`, { method: 'DELETE' });
    await click('#veViewResult');
    await waitFor('!document.querySelector("#lightbox").hidden', 'saved film can be watched');
    await press('Escape');
    await click('#veOpenLibrary');
    await click('#reelKinds [data-kind="video"]');
    await click('#reelSelect');
    await click(`#reelGrid [data-key="${red.id}/${red.files[0].file}"]`);
    assert((await text('#reelJoin')).includes('1 selected video'), 'renders join button reflects selected videos');
    await click('#reelJoin');
    eq(await count('#veTimeline > li'), 1, 'only selected video opens in the editor');
    assert((await js('document.querySelector("#veTimeline li").dataset.video')).startsWith(red.id), 'selected source is used');
    // The film is still there after a reload, with its trims, its name and Undo.
    const film = async () => { const b = await (await fetch(`${APP}/api/films`)).json(); return { all: b.pages.length, ...b.pages[b.current] }; };
    const kept = () => waitFor('document.querySelector("#veKept").textContent === "Saved"', 'film kept');
    const order = () => js('[...document.querySelectorAll("#veTimeline > li")].map(li => li.dataset.video.split("/")[0]).join()');
    const again = async () => {
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await sleep(200);
      await goto(`${APP}/#video-editor`);
      await waitFor('document.querySelectorAll("#veLibrary [data-add]").length >= 3 && document.querySelector("#veTimeline > li")', 'the film is open again', 15000);
    };
    await choose('#veFilm', '0'); // (the first one is still there beside the new one)
    await kept();
    await sleep(900);
    await again();
    await waitFor('!document.querySelector("#veSave").disabled', 'ready to save again', 15000);
    eq(await order(), `${blue.id},${red.id}`, 'the same clips in the same order');
    eq(await value('#veTitle'), 'Two scenes', 'its name');
    await click('#veTimeline li:nth-child(2) [data-action="select"]');
    eq(await value('#veStart'), '0.25', 'its trims');
    assert(!(await js('document.querySelector("#veUndo").disabled')), 'Undo goes on');
    await click('#veTimeline li:nth-child(1) [data-action="remove"]');
    await kept();
    eq(await order(), red.id, 'a clip is out');
    await click('#veUndo');
    await kept();
    eq(await order(), `${blue.id},${red.id}`, 'and back in its place');
    eq((await film()).clips[0].start, 0.5, 'with its trim');
    // Deleted, and back.
    await click('#veNew');
    await kept();
    eq((await film()).all, 3, 'a film more');
    await choose('#veFilm', '0');
    await click('#veDelete');
    await kept();
    eq((await film()).all, 2, 'the others are left');
    await click('#veEarlier');
    await waitFor('document.querySelectorAll(".earlier[open] [data-list=\'deleted\'] .earlier-card").length > 0', 'the deleted film');
    await sleep(1500);
    await shot('earlier-films');
    await click('.earlier[open] [data-list="deleted"] .earlier-card .primary');
    await waitFor('document.querySelectorAll("#veTimeline > li").length === 2', 'its clips');
    await kept();
    eq(await order(), `${blue.id},${red.id}`, 'the deleted film is back');
    // From the finished film in the Library, with an unfinished one open.
    await type('#veTitle', 'Changed since');
    await press('Tab');
    await kept();
    await click('.tabs [data-view="gallery"]');
    const cell = `[...document.querySelectorAll('#reelGrid .reel-cell')].find(c => c.dataset.file === '${output.files[0].file}')`;
    await waitFor(cell, 'the finished film in the Library');
    await js(`${cell}.querySelector('.rtile').click()`);
    await waitFor(`document.querySelector('#lbInfo [data-lb="film"]')`, 'Edit this film');
    await click('#lbInfo [data-lb="film"]');
    await waitFor('document.querySelector("#veTitle").value === "Two scenes"', 'its clips are open');
    await kept();
    const opened = await film();
    eq(opened.clips.map(c => `${c.render} ${c.start} ${c.end}`).join(), `${blue.id} 0.5 2,${red.id} 0.25 1.5`, 'in order, with their trims');
    eq(opened.all, 4, 'beside the unfinished ones');
    // One of its videos goes from the Library: the film says so, and keeps the rest.
    await fetch(`${APP}/api/history/${fixtures[0].id}`, { method: 'DELETE' });
    await again();
    await waitFor('document.querySelector("#veTimeline li:nth-child(2)").textContent.includes("This video was deleted")', 'the missing clip');
    assert(await js('document.querySelector("#veSave").disabled'), 'not without it');
    await click('#veTimeline li:nth-child(2) [data-action="remove"]');
    await waitFor('!document.querySelector("#veSave").disabled', 'the rest can be saved');
    for (const e of [...fixtures.slice(1), made, singleResult.entry]) await fetch(`${APP}/api/history/${e.id}`, { method: 'DELETE', headers: { Origin: APP } });
    await viewport(1440, 900);
    await goto(`${APP}/#create`);
  });

  await test('🎬 join videos: the ones shown in Your renders, in their order, become one video; the assistant joins too', async () => {
    if (!(await clip)) return console.log('    (skipped: no ffmpeg)');
    if (!(await (await fetch(`${APP}/api/workflows`)).json()).some(f => f.modelId === 'minimax-h3')) {
      const prep = await (await fetch(`${APP}/api/workflows/prepare`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ starter: 'minimax-h3/image-to-video.json' }) })).json();
      await fetch(`${APP}/api/workflows`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modelId: 'minimax-h3', name: prep.name, source: prep.source, prompt: prep.prompt, mapping: prep.mapping, options: prep.options, models: prep.models }) });
      await goto(`${APP}/#create`);
    }
    await goto(`${APP}/#create`); // afresh: the line test deleted its entry behind the page's back, and 🎞 Your renders would still show its clip
    await click('.model-card[data-id="minimax-h3"]');
    await js('document.querySelector("#lineClear")?.click()');
    await setFiles('#imageInput', [fixture]);
    await waitFor('!document.querySelector("#dropzone .dz-preview").hidden', 'image in');
    await click('#varSeg button[data-value="1"]');
    const before = (await (await fetch(`${APP}/api/history`)).json()).length;
    for (const theme of ['MP4TEST clip one, a sunrise', 'MP4TEST clip two, a sunset']) {
      await type('#theme', theme);
      await click('#generateBtn');
      await genDone();
      await click('.take .rb-count button[data-value="1"]');
      await click('.take .rb-go');
      await waitFor('!!document.querySelector(".take .rtile video, .take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered', 15000).catch(async e => { throw new Error(`${e.message} | stage: ${await text('#stageError')} | tile: ${await js('document.querySelector(".take .rtile")?.outerHTML.slice(0, 400)')}`); });
    }
    const made = (await (await fetch(`${APP}/api/history`)).json()).slice(0, 2);
    assert(made.every(e => e.variations[0].renders?.[0]?.files[0].kind === 'video'), `two little videos: ${JSON.stringify(made.map(e => e.variations[0].renders?.[0]?.files))}`);
    await js('if (document.querySelector("#reelToggle").getAttribute("aria-expanded") !== "true") document.querySelector("#reelToggle").click()');
    await click('#reelKinds [data-kind="video"]');
    await waitFor('!document.querySelector("#reelJoin").hidden', 'the Join button shows with two or more videos');
    const n = Number((await text('#reelJoin')).match(/\d+/)[0]);
    assert(n >= 2, `counts them: ${await text('#reelJoin')}`);
    await click('#reelJoin');
    await waitFor('!document.querySelector("#veSave").disabled', 'editor clips are ready');
    await click('#veSave');
    await toastText('Joined', 60000).catch(async err => {
      const shown = await js('[...document.querySelectorAll("#reelGrid .reel-cell")].map(c => c.dataset.file).join(" ")');
      const have = (await (await fetch(`${APP}/api/history`)).json()).flatMap(e => e.variations.flatMap(v => (v.renders || []).flatMap(r => r.files.map(f => f.file)))).join(' ');
      throw new Error(`${err.message} | shown: ${shown} | in history: ${have}`);
    });
    const all = await (await fetch(`${APP}/api/history`)).json();
    const joined = all[0];
    eq(joined.modelName, 'Joined video', 'a new render of its own');
    const r = joined.variations[0].renders[0];
    eq(r.joined.length, n, 'from those videos, in order');
    assert(/\.mp4$/.test(r.files[0].file) && await fileExists(path.join(dataDir, 'renders', r.files[0].file)), 'one file in the data folder');
    const probe = await videotools.probe(path.join(dataDir, 'renders', r.files[0].file));
    const partSecs = (await Promise.all(r.joined.map(async j => { // the parts' lengths (a lined clip was cut to its line)
      const f = all.find(e => e.id === j.entryId)?.variations.flatMap(v => v.renders || []).find(x => x.id === j.renderId)?.files.find(x => x.kind === 'video');
      return f ? (await videotools.probe(path.join(dataDir, 'renders', f.file)).catch(() => null))?.seconds || 0 : 0;
    }))).reduce((a, b) => a + b, 0);
    assert(probe && partSecs > 0 && probe.seconds >= partSecs * 0.9 && probe.seconds <= partSecs * 1.1 + 0.5, `as long as all of them together: ${probe?.seconds}s for ${n} clips of ${partSecs}s`);
    eq(await count('#reelGrid .reel-card, #reelGrid .rcard, #reelGrid > *') > 0, true, 'it lands in the grid');
    await click('#veOpenLibrary');
    await click('#reelKinds [data-kind=""]');
    await waitFor('document.querySelector("#toast").hidden', 'the toast goes', 12000);

    if (!(await visible('#assistant'))) await click('#askBtn');
    await type('#asInput', 'join the videos shown');
    await press('Enter');
    await waitFor('document.querySelector("#asStop").hidden', 'assistant done', 60000);
    const said = await js('[...document.querySelectorAll("#asLog .as-msg.bot")].at(-1)?.textContent || ""');
    assert(said.includes('Joined') && said.includes('videos into'), `the assistant joins the shown videos: ${said}`);
    await click('#asClear');
    await click('#asClear');
    await click('#asClose');
    const now = await (await fetch(`${APP}/api/history`)).json();
    eq(now.length, before + 4, 'two clips, two joins');
    for (const e of now.slice(0, 4)) await fetch(`${APP}/api/history/${e.id}`, { method: 'DELETE', headers: { Origin: APP } }); // tidy: the tests after this open the newest card
    await goto(`${APP}/#create`);
    await click('.model-card[data-id="krea2-raw"]');
  });

  await test('security: other websites can\'t use the local API', async () => {
    const res = await fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{"llmModel":"x"}' });
    eq(res.status, 403, 'cross-site write blocked');
    // fetch() won't send a custom Host header, so use a raw request.
    const rebind = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: APP_PORT, path: '/api/history', headers: { Host: `evil.example:${APP_PORT}` } }, r => { r.resume(); resolve(r.statusCode); }).on('error', reject);
    });
    eq(rebind, 403, 'DNS-rebinding host blocked');
    const ok = await fetch(`${APP}/api/models`);
    eq(ok.status, 200, 'local tools still work');
  });

  await test('routing: deep link + back button', async () => {
    await goto(`${APP}/#history`);
    assert(await js('document.querySelector("#view-history").classList.contains("active")'), 'deep link to history');
    await click('.tabs button[data-view="models"]');
    await js('history.back()');
    await waitFor('document.querySelector("#view-history").classList.contains("active")', 'back to history');
  });

  await test('responsive: no sideways scroll, screenshots', async () => {
    await goto(`${APP}/#create`);
    await click('.tabs button[data-view="history"]');
    await waitFor('document.querySelectorAll(".hcard").length > 0', 'cards');
    await click('.hcard:nth-of-type(1) button.open');
    await setFiles('#imageInput', [fixture]);
    await waitFor('!document.querySelector(".dz-preview").hidden', 'image attached');
    await click('.model-card[data-id="ltx-2-3"]');
    const sizes = [[360, 740, true], [390, 844, true], [820, 1180, true], [1024, 768, false], [1280, 800, false], [1920, 1080, false]];
    for (const [w, h, mobile] of sizes) {
      await viewport(w, h, mobile);
      for (const view of ['create', 'history', 'gallery', 'models', 'brains', 'settings']) {
        if (view === 'brains') await js(`document.querySelector('.tabs button[data-view="brains"]').click()`);
        else await js(`document.querySelector('.tabs button[data-view="${view}"]').click()`);
        await sleep(250);
        const overflow = await js('document.documentElement.scrollWidth - innerWidth');
        const culprit = overflow > 1 ? await js(`[...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && e.offsetParent).slice(-4).map(e => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/).join('.') : '') + ' r=' + Math.round(e.getBoundingClientRect().right)).join(' | ')`) : '';
        assert(overflow <= 1, `${view} at ${w}px scrolls sideways by ${overflow}px: ${culprit}`);
        await shot(`r-${w}-${view}`, { full: view === 'create' || view === 'models' });
        if (view === 'brains') await js(`document.querySelector('.tabs button[data-view="models"]').click()`);
      }
    }
    await viewport(1440, 900);
  });

  await test('storage: an old ./data folder moves out of the app folder', async () => {
    const app2 = path.join(tmp, 'old-install');
    for (const d of ['lib', 'public', 'playbooks', 'chains']) await fs.cp(path.join(ROOT, d), path.join(app2, d), { recursive: true });
    for (const f of ['server.js', 'package.json']) await fs.copyFile(path.join(ROOT, f), path.join(app2, f));
    const old = path.join(app2, 'data');
    for (const d of ['models', 'images', 'renders', 'workflows']) await fs.mkdir(path.join(old, d), { recursive: true });
    await fs.writeFile(path.join(old, 'settings.json'), JSON.stringify({ comfyUrl: 'http://127.0.0.1:9999' }));
    await fs.writeFile(path.join(old, 'history.json'), JSON.stringify([{ id: 'old-1', createdAt: '2026-09-01T00:00:00.000Z', theme: 'an old theme', modelId: 'krea2-raw', imageFile: 'a.jpg', variations: [{ versions: [{ text: 'an old prompt' }], renders: [{ id: 'r1', files: [{ file: 'r.png', kind: 'image' }] }] }] }]));
    await fs.writeFile(path.join(old, 'images', 'a.jpg'), 'jpg');
    await fs.writeFile(path.join(old, 'renders', 'r.png'), 'png');
    await fs.writeFile(path.join(old, 'renders', 'orphan.png'), 'left by a delete in an older version');
    await fs.writeFile(path.join(old, 'workflows', 'w1.json'), JSON.stringify({ id: 'w1', modelId: 'krea2-raw', name: 'Old flow', prompt: {}, mapping: {} }));
    await fs.copyFile(path.join(ROOT, 'playbooks', 'krea2-raw.json'), path.join(old, 'models', 'krea2-raw.json')); // an untouched built-in
    await fs.writeFile(path.join(old, 'models', 'my-model.json'), JSON.stringify({ id: 'my-model', name: 'My Model', kind: 'image', instructions: '## Mine' }));
    const home = path.join(tmp, 'home');
    const env = { ...process.env, PORT: String(APP_PORT + 1), HOME: home, XDG_DATA_HOME: path.join(home, 'xdg'), XDG_CONFIG_HOME: path.join(home, 'xdg-config'), SYSTEMCTL_BIN: fakeSystemctl, SYSTEMD_RUN_BIN: fakeSystemdRun, APPDATA: path.join(home, 'appdata'), PM_NVIDIA_SMI_BIN: fakeNvidiaSmi, PM_LSPCI_BIN: '/bin/true', PM_UV_BIN: 'none' };
    delete env.PROMPT_MAKER_DATA;
    const srv = spawn(process.execPath, ['server.js'], { cwd: app2, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    srv.stdout.on('data', d => { log += d; });
    srv.stderr.on('data', d => { log += d; });
    try {
      for (let i = 0; i < 50 && !log.includes('running at'); i++) await sleep(100);
      assert(log.includes('running at'), `the old install starts:\n${log}`);
      assert(log.includes('Moved your data out of the app folder'), 'it says what it moved');
      const base = `http://127.0.0.1:${APP_PORT + 1}`;
      const get = p => fetch(`${base}${p}`).then(r => r.json());
      const settings = await get('/api/settings');
      const dir = settings.dataDir;
      assert(dir.startsWith(home) && !dir.startsWith(app2), `per-user data folder outside the app: ${dir}`);
      eq(await fileExists(old), false, 'the old data folder is gone');
      eq(settings.comfyUrl, 'http://127.0.0.1:9999', 'settings moved');
      eq((await get('/api/history'))[0]?.theme, 'an old theme', 'history moved');
      eq((await get('/api/workflows'))[0]?.name, 'Old flow', 'workflows moved');
      for (const f of ['images/a.jpg', 'renders/r.png', 'models/my-model.json']) assert(await fileExists(path.join(dir, f)), `${f} moved`);
      assert(!(await fileExists(path.join(dir, 'renders', 'orphan.png'))), 'a render no History entry uses is removed at start-up');
      assert(!(await fileExists(path.join(dir, 'models', 'krea2-raw.json'))), 'an untouched copy of a built-in is dropped');
      const models = await get('/api/models');
      assert(models.some(m => m.id === 'my-model' && !m.builtin), 'your own model is there');
      assert(models.some(m => m.id === 'krea2-raw' && m.builtin && !m.edited), 'built-ins come from the app');
    } finally {
      srv.kill();
    }
  });

  await test('delete: a picture that a prompt in line needs, or one being written from, stays', async () => {
    const send = (p, body, method = 'POST') => fetch(`${APP}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const img = (await (await send('/api/images', { image: `data:image/png;base64,${makePng(37, 41).toString('base64')}` })).json()).file;
    const file = path.join(dataDir, 'images', img);
    const gen = async theme => {
      const out = await (await send('/api/generate', { modelId: 'krea2-raw', variations: 1, theme, imageFile: img, imageRole: 'reference' })).text();
      return JSON.parse(out.split('\n').find(l => l.includes('"saved"')).replace(/^data: /, '')).entry;
    };
    const holds = line => send('/api/holds', { client: 'test-browser-1', form: [], line }, 'PUT');
    // A prompt waiting in line uses the same picture as the card being deleted.
    const first = await gen('a held picture, one');
    await holds([img]);
    await fetch(`${APP}/api/history/${first.id}`, { method: 'DELETE' });
    await emptyDeleted();
    assert(await fileExists(file), 'the picture stays for the prompt in line');
    await holds([]);
    // A prompt is being written from it while the only card with it is deleted.
    const second = await gen('a held picture, two');
    const third = gen('SLOWTEST a held picture, three');
    await sleep(300);
    await fetch(`${APP}/api/history/${second.id}`, { method: 'DELETE' });
    await emptyDeleted();
    assert(await fileExists(file), 'the picture stays while a prompt is written from it');
    const saved = await third;
    eq(saved.imageFile, img, 'and the new card has it');
    // Nothing needs it anymore: it goes with its last card.
    await fetch(`${APP}/api/history/${saved.id}`, { method: 'DELETE' });
    await emptyDeleted();
    assert(!(await fileExists(file)), 'deleted with the last card that used it');
  });

  await test('files are sent piece by piece: a part of a video or picture on request, not the whole file each time', async () => {
    const one = (await fs.readdir(path.join(dataDir, 'renders')))[0];
    const whole = await fs.readFile(path.join(dataDir, 'renders', one));
    const part = await fetch(`${APP}/renders/${one}`, { headers: { Range: 'bytes=10-19' } });
    eq(part.status, 206, 'a part is a part');
    eq(part.headers.get('content-range'), `bytes 10-19/${whole.length}`, 'it says which');
    eq(Buffer.from(await part.arrayBuffer()).equals(whole.subarray(10, 20)), true, 'the right bytes');
    const tail = await fetch(`${APP}/renders/${one}`, { headers: { Range: 'bytes=-5' } });
    eq(Buffer.from(await tail.arrayBuffer()).equals(whole.subarray(whole.length - 5)), true, 'the last bytes');
    eq((await fetch(`${APP}/renders/${one}`, { headers: { Range: `bytes=${whole.length}-` } })).status, 416, 'past the end is refused');
    eq(Buffer.from(await (await fetch(`${APP}/renders/${one}`)).arrayBuffer()).equals(whole), true, 'and the whole file is the whole file');
  });

  await test('a damaged settings or history file does not stop the app: the copy from before the last save is used', async () => {
    const settings = await (await fetch(`${APP}/api/settings`)).json();
    const put = body => fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    await put({ topP: settings.topP }); // two saves, so the copy from before the last one is as good as the file
    await put({ topP: settings.topP });
    await fs.writeFile(path.join(dataDir, 'settings.json'), ''); // what a power cut could leave
    const after = await fetch(`${APP}/api/settings`);
    eq(after.status, 200, 'settings still load');
    eq((await after.json()).llmModel, settings.llmModel, 'with what you had set');
    assert((await fs.readdir(dataDir)).some(f => f.startsWith('settings.json.damaged-')), 'the damaged file is set aside, not thrown away');
    eq(JSON.parse(await fs.readFile(path.join(dataDir, 'settings.json'), 'utf8')).llmModel, settings.llmModel, 'and the file is whole again');
    // History the same way: its entries (and so their renders) are not lost.
    const history = await (await fetch(`${APP}/api/history`)).json();
    const fav = history[0].favorite;
    const patch = favorite => fetch(`${APP}/api/history/${history[0].id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ favorite }) });
    await patch(fav);
    await patch(fav);
    await fs.writeFile(path.join(dataDir, 'history.json'), '{"cut off');
    eq((await (await fetch(`${APP}/api/history`)).json()).length, history.length, 'every entry is still there');
  });

  await test('the built-in instructions are not frozen into your settings; a bypassed subgraph passes its input on', async () => {
    const put = body => fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const s = await (await fetch(`${APP}/api/settings`)).json();
    await put({ masterPrompt: s.defaultMasterPrompt });
    let file = JSON.parse(await fs.readFile(path.join(dataDir, 'settings.json'), 'utf8'));
    assert(!('masterPrompt' in file), 'the built-in text is not written out, so a newer version\'s reaches you');
    eq((await (await fetch(`${APP}/api/settings`)).json()).masterPrompt, s.defaultMasterPrompt, 'and it is still what is used');
    await put({ masterPrompt: 'My own rules.' });
    file = JSON.parse(await fs.readFile(path.join(dataDir, 'settings.json'), 'utf8'));
    eq(file.masterPrompt, 'My own rules.', 'your own edit is kept');
    await put({ masterPrompt: s.masterPrompt });

    const info = OBJECT_INFO;
    const sub = { id: 'sg-1', name: 'Extra', inputNode: { id: -10 }, outputNode: { id: -20 }, inputs: [{ name: 'image', type: 'IMAGE', linkIds: [1] }], outputs: [{ name: 'IMAGE', type: 'IMAGE', linkIds: [2] }],
      nodes: [{ id: 5, type: 'LoadImage', mode: 0, inputs: [], outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [2] }], widgets_values: ['inner.png', 'image'] }],
      links: [{ id: 2, origin_id: 5, origin_slot: 0, target_id: -20, target_slot: 0, type: 'IMAGE' }] };
    const ui = mode => ({
      nodes: [
        { id: 1, type: 'LoadImage', mode: 0, inputs: [], outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [10] }], widgets_values: ['a.png', 'image'] },
        { id: 2, type: 'sg-1', mode, inputs: [{ name: 'image', type: 'IMAGE', link: 10 }], outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [11] }] },
        { id: 3, type: 'SaveImage', mode: 0, inputs: [{ name: 'images', type: 'IMAGE', link: 11 }], outputs: [], widgets_values: ['ComfyUI'] },
      ],
      links: [[10, 1, 0, 2, 0, 'IMAGE'], [11, 2, 0, 3, 0, 'IMAGE']],
      definitions: { subgraphs: [sub] },
    });
    eq(JSON.stringify(convertUiWorkflow(ui(0), info)['3'].inputs.images), '["2:5",0]', 'an active subgraph: its inner node feeds the save');
    const bypassed = convertUiWorkflow(ui(4), info);
    eq(JSON.stringify(bypassed['3'].inputs.images), '["1",0]', 'bypassed: what went in goes straight on');
    assert(!Object.keys(bypassed).some(id => id.startsWith('2:')), 'and none of its inner nodes are sent');
  });

  await test('the assistant panel never lies over the page; the top bar\'s menus open over the panel; the Library fits the window', async () => {
    const open = async want => { if ((await js('!document.querySelector("#assistant").hidden')) !== want) await click('#askBtn'); await sleep(350); };
    const edges = () => js('(() => { const s = document.querySelector(".stage").getBoundingClientRect(); const a = document.querySelector("#assistant").getBoundingClientRect(); return { stageRight: Math.round(s.right), stageWidth: Math.round(s.width), panelLeft: Math.round(a.left) }; })()');
    await click('.tabs button[data-view="create"]');
    await viewport(1600, 1000);
    await open(true);
    let e = await edges();
    assert(e.stageRight <= e.panelLeft, `nothing of the results is under the panel: ${JSON.stringify(e)}`);
    const available = await js('(() => { const box = document.querySelector(".create"); return box.clientWidth - document.querySelector(".director").getBoundingClientRect().width - parseFloat(getComputedStyle(box).columnGap); })()');
    assert(e.stageWidth >= 350 && Math.abs(e.stageWidth - available) <= 1 && !(await js('document.body.classList.contains("narrow")')), `results fill the space beside the studio form and sidebar: ${JSON.stringify(e)}`);
    await click('#llmPick');
    assert(await js('(() => { const b = document.querySelector("#llmMenu").getBoundingClientRect(); const a = document.querySelector("#assistant").getBoundingClientRect(); return b.right > a.left && !!document.elementFromPoint(b.right - 20, b.top + 60)?.closest("#llmMenu"); })()'), 'the Brain menu opens over the panel');
    await press('Escape');
    await viewport(1100, 800);
    await sleep(200);
    e = await edges();
    assert(await js('document.body.classList.contains("narrow")'), 'beside the panel on a smaller window, the page lays itself out in one column');
    assert(e.stageRight <= e.panelLeft, `so still nothing is under the panel: ${JSON.stringify(e)}`);
    eq(await js('document.documentElement.scrollWidth <= innerWidth'), true, 'and nothing scrolls sideways');
    eq(await js('Math.round(document.querySelector(".as-title").getBoundingClientRect().height) < 30'), true, 'the panel\'s title stays on one line');
    await open(false);
    assert(!(await js('document.body.classList.contains("narrow")')), 'closed: two columns again');
    await viewport(1440, 900);
    await click('.tabs button[data-view="gallery"]');
    await sleep(400);
    eq(await js('document.documentElement.scrollHeight - innerHeight'), 0, 'the Library fills the window exactly: only its grid scrolls');
    await click('.tabs button[data-view="create"]');
  });

  await test('the assistant panel stretches: drag its edge, ⤢ fills the window and goes back; the message box grows and can be dragged taller', async () => {
    const drag = async (sel, dx, dy) => {
      const g = await js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: g.x, y: g.y, button: 'left', buttons: 1, clickCount: 1 });
      for (let k = 1; k <= 6; k++) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: g.x + (dx * k) / 6, y: g.y + (dy * k) / 6, button: 'left', buttons: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: g.x + dx, y: g.y + dy, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(150);
    };
    const width = () => js('Math.round(document.querySelector("#assistant").getBoundingClientRect().width)');
    const edges = () => js('(() => { const s = document.querySelector(".stage").getBoundingClientRect(); const a = document.querySelector("#assistant").getBoundingClientRect(); return { stageRight: Math.round(s.right), panelLeft: Math.round(a.left) }; })()');
    await click('.tabs button[data-view="create"]');
    await viewport(1600, 1000);
    if (await js('document.querySelector("#assistant").hidden')) await click('#askBtn');
    await sleep(350);
    eq(await width(), 420, 'it starts 420 wide');
    await drag('#asGrip', -280, 0);
    eq(await width(), 700, 'dragging its left edge makes it wider');
    const e = await edges();
    assert(e.stageRight <= e.panelLeft, `and the page makes room: ${JSON.stringify(e)}`);
    await click('#asWide');
    eq(await width(), 1600, '⤢ fills the window');
    eq(await js('document.documentElement.scrollWidth <= innerWidth'), true, 'nothing scrolls sideways');
    await viewport(1300, 900);
    await sleep(200);
    eq(await width(), 1300, 'and keeps filling it when the window changes');
    await click('#asWide');
    eq(await width(), 700, 'again: back to the width it had');
    await reloadPage();
    await sleep(350);
    eq(await width(), 700, 'the width is remembered');
    await js('document.querySelector("#asGrip").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))');
    eq(await width(), 420, 'a double click on the edge: back to normal');
    const height = () => js('Math.round(document.querySelector("#asInput").getBoundingClientRect().height)');
    const h0 = await height();
    await js('(() => { const t = document.querySelector("#asInput"); t.value = "line\\n".repeat(5); t.dispatchEvent(new Event("input", { bubbles: true })); })()');
    assert(await height() > h0 && await height() <= 160, `the message box grows with what is written: ${h0} → ${await height()}`);
    await drag('#asInputGrip', 0, -300);
    assert(await height() >= 400, `and dragging the edge above it makes it as tall as you like: ${await height()}`);
    await js('document.querySelector("#asInputGrip").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))');
    await js('(() => { const t = document.querySelector("#asInput"); t.value = ""; t.dispatchEvent(new Event("input", { bubbles: true })); })()');
    eq(await height(), h0, 'a double click on that edge: back to normal');
    await click('#asClose');
    await viewport(1440, 900);
  });

  await test('viewer: stars precede the resizable prompt box; ⇆ Compare puts two renders side by side, each with its stars', async () => {
    await click('.tabs button[data-view="gallery"]');
    await waitFor('document.querySelectorAll("#reelGrid .reel-cell").length >= 2', 'at least two renders in the Library');
    eq(await js('[...document.querySelectorAll("#reelGrid .reel-cell .rate-bar")][0].querySelector("button").dataset.rate'), '0', 'the rating controls start with the skull');
    assert(await js('document.querySelector("#reelGrid .rate-bar button").getBoundingClientRect().width >= 28'), 'and big enough to hit');
    await click('#reelGrid .reel-cell .rtile');
    await waitFor('!document.querySelector("#lightbox").hidden', 'viewer open');
    eq(await js('[...document.querySelector("#lbInfo").children].map(e => e.className.split(" ")[0] || e.tagName).slice(0, 3).join(" ")'), 'lb-idea lb-rate lb-prompt-box', 'the idea (folded), then the stars, then the resizable prompt box');
    assert(!(await text('#lbInfo .lb-facts')).includes('—'), 'facts with nothing to say are left out');
    await click('#lbInfo [data-lb="compare"]');
    await waitFor('document.querySelector("#lbStage").classList.contains("pair") && document.querySelectorAll("#lbStage .lb-pane").length === 2', 'two side by side');
    const names = () => js('[...document.querySelectorAll("#lbStage .lb-pane img, #lbStage .lb-pane video")].map(m => m.getAttribute("src")).join(" | ")');
    const [left, right] = (await names()).split(' | ');
    assert(left && right && left !== right, `two different renders: ${await names()}`);
    await click('#lbStage [data-side="left"] [data-rate="0"]');
    await waitFor(`document.querySelector('#lbStage [data-side="left"] [data-rate="0"].on')`, 'pinned render gets the skull');
    await click('#lbStage [data-side="left"] [data-rate="0"]');
    await waitFor(`!document.querySelector('#lbStage [data-side="left"] .on')`, 'pinned skull cleared');
    await click('#lbStage .lb-pane[data-side="right"] [data-rate="2"]');
    await waitFor('document.querySelectorAll("#lbStage .lb-pane[data-side=right] .rate-bar button.on").length === 2', 'the right one is rated where it stands');
    eq(await count('#lbStage .lb-pane[data-side="left"] .rate-bar button.on') < 3, true, 'the left one keeps its own rating');
    await click('#lbStage .lb-pane[data-side="right"] [data-rate="2"]');
    await waitFor('document.querySelectorAll("#lbStage .lb-pane[data-side=right] .rate-bar button.on").length === 0', 'and the rating comes off again');
    await click('#lbStage [data-pane="keep"]');
    await waitFor(`(document.querySelector('#lbStage .lb-pane[data-side="left"] img, #lbStage .lb-pane[data-side="left"] video')?.getAttribute("src")) === ${q(right)}`, '📌 Keep this one moves it to the left');
    await click('#lbInfo [data-lb="compare"]');
    await waitFor('!document.querySelector("#lbStage").classList.contains("pair")', 'back to one at a time');
    await press('Escape');
    await waitFor('document.querySelector("#lightbox").hidden', 'closed');
    await click('.tabs button[data-view="create"]');
  });

  await test('small things: odd addresses are answered properly; renders are private to this app', async () => {
    eq((await fetch(`${APP}/renders/%E0%A4%A`)).status, 404, 'an address that can\'t be read is "not found", not a server error');
    eq((await fetch(`${APP}/renders/x.png`, { headers: { Origin: 'https://example.com', 'Sec-Fetch-Site': 'cross-site' } })).status, 403, 'another website can\'t fetch your renders');
    const entry = (await (await fetch(`${APP}/api/history`)).json())[0];
    const odd = await fetch(`${APP}/api/render`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ historyId: entry.id, index: 'length', workflowId: 'x' }) });
    eq(odd.status, 400, 'a take number that isn\'t a number is refused politely');
  });

  await test('the app folder is never written to', async () => {
    eq(JSON.stringify((await fs.readdir(path.join(ROOT, 'playbooks'))).sort()), JSON.stringify(Object.keys(shipped).sort()), 'no files added to or removed from playbooks/');
    for (const [f, before] of Object.entries(shipped)) eq(await fs.readFile(path.join(ROOT, 'playbooks', f), 'utf8'), before, `playbooks/${f} unchanged`);
    eq(await fileExists(path.join(ROOT, 'data')), hadLegacyData, 'no data folder appears in the app folder');
    eq(JSON.stringify((await fs.readdir(path.join(ROOT, 'chains'))).sort()), JSON.stringify(Object.keys(shippedChains).sort()), 'no files added to or removed from chains/');
    for (const [f, before] of Object.entries(shippedChains)) eq(await fs.readFile(path.join(ROOT, 'chains', f), 'utf8'), before, `chains/${f} unchanged`);
  });

  await test('character sheet: written from the picture first, every trait in every take, your edits kept', async () => {
    const send = (p, body) => fetch(`${APP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const events = async body => (await (await send('/api/generate', body)).text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
    const img = (await (await send('/api/images', { image: `data:image/png;base64,${makePng(30, 40).toString('base64')}` })).json()).file;
    const before = mockCalls();
    let ev = await events({ modelId: 'krea-2-character', variations: 2, theme: 'at a night market', imageFile: img });
    eq(ev.find(e => e.type === 'sheet')?.text, 'Age: woman in her late twenties\nEyes: light green, almond-shaped\nHair: copper-red, shoulder-length, loose waves\nBuild: slim, narrow shoulders\nMarks: none', 'the sheet, without chatter or unseen traits');
    eq(mockCalls() - before, 3, 'one call for the sheet, one per take');
    const sheetCall = mock.log.at(-3);
    assert(JSON.stringify(sheetCall.messages).includes('image_url'), 'the Brain looks at the picture for the sheet');
    assert(JSON.stringify(mock.log.at(-1).messages).includes('CHARACTER SHEET'), 'each take is given the sheet');
    const takes = ev.filter(e => e.type === 'done').map(e => e.text);
    eq(takes.length, 2, 'two takes');
    for (const t of takes) assert(['late twenties', 'light green, almond-shaped', 'copper-red', 'narrow shoulders'].every(w => t.includes(w)), `every trait in the take: ${t}`);
    const entry = ev.find(e => e.type === 'saved').entry;
    assert(entry.characterSheet.includes('copper-red'), 'saved with the prompt');
    // The sheet you edited is used as it is: no new one is written.
    const calls = mockCalls();
    ev = await events({ modelId: 'krea-2-character', variations: 1, theme: 'on a beach', imageFile: img, characterSheet: 'Eyes: violet, round\nHair: platinum pixie cut' });
    assert(!ev.some(e => e.type === 'sheet'), 'no new sheet');
    eq(mockCalls() - calls, 1, 'only the take is written');
    const t = ev.find(e => e.type === 'done').text;
    assert(t.includes('violet, round') && t.includes('platinum pixie cut') && !t.includes('copper'), 'your traits, not the old ones');
    const person = (await (await send('/api/images', { image: `data:image/png;base64,${makePng(40, 30).toString('base64')}` })).json()).file;
    const pair = { modelId: 'krea-2-character', imageFile: img, images: [person], imageSlots: [{ label: 'Place' }, { label: 'Person' }] };
    ev = await events({ ...pair, variations: 2 });
    const places = mock.log.at(-1).messages;
    const request = places[1].content;
    assert(places[0].content.includes('Two-picture workflow') && request.at(-1).text.includes('Match picture 1') && !request.at(-1).text.includes('pick a setting'), 'both takes use the photographed place');
    eq(request.filter(x => x.type === 'image_url').length, 2, 'the Brain sees both pictures');
    eq(mock.log.at(-3).messages[1].content[0].image_url.url, request[1].image_url.url, 'the person supplies the sheet');
    eq((await send('/api/generate', { ...pair, images: [] })).status, 400, 'missing Person is reported');
    // 🪞 Recreate: the same picture again, the person kept (the generator still gets the picture).
    ev = await events({ modelId: 'krea-2-character', variations: 1, theme: '', imageFile: img, imageRole: 'recreate', characterSheet: 'Eyes: violet, round' });
    const ask = JSON.stringify(mock.log.at(-1).messages);
    assert(ask.includes('role = \\"recreate\\"') && ask.includes('as the person to keep') && !ask.includes('will NOT receive'), 'the Brain recreates the picture, knowing the generator keeps the person');
    eq(ev.find(e => e.type === 'saved').entry.imageRole, 'recreate', 'saved as a recreate');
    // MiniMax H3 Reference puts the traits in the person's line.
    ev = await events({ modelId: 'minimax-h3-ref', variations: 1, theme: 'running for a tram', imageFile: img, characterSheet: 'Eyes: violet, round' });
    assert(ev.find(e => e.type === 'done').text.includes('violet, round'), 'the trait reaches the video prompt');
    // Without a picture there's no person to keep: no sheet.
    ev = await events({ modelId: 'krea-2-character', variations: 1, theme: 'a lighthouse' });
    assert(!ev.some(e => e.type === 'sheet') && !ev.find(e => e.type === 'saved').entry.characterSheet, 'no picture, no sheet');
    // On the page: return from the viewer before using Create's model chooser.
    if (await visible('#lightbox')) await press('Escape');
    await click('.tabs button[data-view="create"]');
    await click('.model-card[data-id="krea-2-character"]');
    await js(`const picker = document.querySelector('#wfpSelect'); const single = [...picker.options].find(o => o.text.includes('same person, new picture')); if (single) { picker.value = single.value; picker.dispatchEvent(new Event('change')); } 1`);
    await setFiles('#imageInput', [fixture]);
    await waitFor('!document.querySelector(".dz-preview").hidden', 'image preview');
    assert(await visible('#sheetBlock'), 'the sheet box shows');
    eq(await js('[...document.querySelectorAll("#roleBlock .role")].filter(b => !b.hidden).map(b => b.querySelector("b").textContent).join("|")'), 'New scene|Recreate', 'the person goes somewhere new, or this picture is made again');
    eq(await js('document.querySelector("#roleBlock .role.active")?.dataset.value'), 'character', 'somewhere new by default');
    eq(await value('#sheetText'), '', 'empty until Generate');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'reading in a library');
    await click('#generateBtn');
    await genDone();
    assert((await value('#sheetText')).includes('Eyes: light green'), 'filled in from the picture');
    await click('#sheetRedo');
    eq(await value('#sheetText'), '', '↻ clears it for a fresh one');
    await click('.model-card[data-id="krea2-raw"]');
    assert(!(await visible('#sheetBlock')), 'other models have no sheet');
    await click('#imageClear');
  });

  await test('recipe: a picture or video that keeps how it was made puts its model, workflow, LoRAs, seed, settings, prompt and size back', async () => {
    if (await visible('#lightbox')) await press('Escape');
    await click('.tabs button[data-view="create"]');
    if (await js('document.querySelector("#manualMode").checked')) await click('.manual-row .switch');
    // (Set up the way Add workflow does it: read the file, then save it on Krea 2 RAW.)
    await js(`(async () => {
      const prep = await fetch('/api/workflows/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ json: ${JSON.stringify(recipeFlow)}, name: 'Recipe flow' }) }).then(r => r.json());
      await fetch('/api/workflows', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...prep, modelId: 'krea2-raw' }) });
    })()`);
    await reloadPage();
    await click('.model-card[data-id="ltx-2-3"]'); // somewhere else: the recipe brings you back

    // A ComfyUI picture, picked with browse: it comes in as a picture, with "Recipe inside" on it.
    await setFiles('#imageInput', [recipePng]);
    await waitFor('!document.querySelector("#dzRecipe").hidden', 'Recipe inside');
    await js('document.querySelector("#dropzone").scrollIntoView({ block: "center" })');
    await shot('recipe-inside');
    await click('#dzRecipe');
    await waitFor('document.querySelector("#recipeDlg").open', 'How this was made');
    const said = await text('#recipeList');
    for (const part of ['Krea 2 RAW', 'Recipe flow', 'the one it was made with', 'baked_in ×0.3', 'film_grain ×0.6', 'gone ×1 (not in your ComfyUI: left out)', '4242', '640×960', '33 steps', '6 words']) assert(said.includes(part), `the dialog says "${part}": ${said}`);
    assert(!(await visible('#recipeMotion')), 'a picture is never offered as a motion video');
    await shot('recipe-dialog');
    await click('#recipeUse');
    await toastText('Recipe in');
    eq(await js('document.querySelector("#wfpSelect").selectedOptions[0]?.textContent'), 'Recipe flow', 'its model and workflow are picked');
    eq(await count('#wfpLoras .lora-row'), 2, 'its own LoRA and the added one, not the missing one');
    eq(await value('#wfpLoras [data-key="21"] .lr-num'), '0.30', 'the workflow\'s LoRA at the recipe\'s strength');
    assert((await text('#wfpLoras [data-key="+0"]')).includes('film_grain'), 'the added LoRA is film_grain');
    eq(await value('#wfpLoras [data-key="+0"] .lr-num'), '0.60', 'at its strength');
    const flow = await js('fetch("/api/workflows").then(r => r.json()).then(l => l.find(w => w.name === "Recipe flow"))');
    eq(`${flow.seed.mode}|${flow.seed.value}`, 'fixed|4242', 'its seed, kept fixed');
    eq(flow.overrides['3|steps'], 33, 'its steps');
    assert(await js('document.querySelector("#manualMode").checked'), 'its prompt goes in word for word');
    eq(await value('#theme'), 'a lighthouse at dusk, recipe test', 'its prompt');
    eq(await value('#resolution'), '640×960', 'its size');
    assert(!(await visible('.dz-preview')), 'the picture only carried the recipe: it is taken out');

    // A1111's JPEG, dropped on the page: no workflow of yours loads its model, so only the prompt and size come in.
    await click('.manual-row .switch');
    await js(`(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 64, height: 96 });
      c.getContext('2d').fillRect(0, 0, 64, 96);
      const jpg = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg'))).arrayBuffer());
      const app1 = Uint8Array.from(atob(${q(app1.toString('base64'))}), ch => ch.charCodeAt(0));
      const file = new File([jpg.subarray(0, 2), app1, jpg.subarray(2)], 'kite.jpg', { type: 'image/jpeg' });
      const dt = new DataTransfer();
      dt.items.add(file);
      document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    })()`);
    await waitFor('!document.querySelector("#dzRecipe").hidden', 'Recipe inside the JPEG');
    await click('#dzRecipe');
    await waitFor('document.querySelector("#recipeDlg").open', 'its dialog');
    const kite = await text('#recipeList');
    assert(kite.includes('sd_xl_base_1.0 isn\'t loaded by any of your workflows'), `says its model isn't yours: ${kite}`);
    assert(kite.includes('832×1216') && kite.includes('6 words'), `its size and prompt: ${kite}`);
    assert((await text('#recipeIntro')).includes('A1111'), 'says what made it');
    await click('#recipeUse');
    await toastText('Recipe in');
    eq(await value('#theme'), 'a red kite over the dunes', 'its prompt, the LoRA tag taken out');
    eq(await value('#resolution'), '832×1216', 'its size');
    eq(await js('document.querySelector("#wfpSelect").selectedOptions[0]?.textContent'), 'Recipe flow', 'the workflow stays');
    eq(await count('#wfpLoras .lora-row'), 2, 'its LoRA isn\'t put on a model it wasn\'t made for');

    // A video with its recipe, dropped alone: you choose, nothing switches to the motion-video model by itself.
    if (recipeClip) {
      await js(`(() => {
        const file = new File([Uint8Array.from(atob(${q(recipeClip.toString('base64'))}), ch => ch.charCodeAt(0))], 'waves.mp4', { type: 'video/mp4' });
        const dt = new DataTransfer();
        dt.items.add(file);
        document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      })()`);
      await waitFor('document.querySelector("#recipeDlg").open', 'the video\'s recipe');
      assert((await text('#recipeIntro')).includes('This video'), 'says it is a video');
      assert(await visible('#recipeMotion'), 'or use it as a motion video');
      assert((await text('#recipeList')).includes('5 words'), 'its prompt');
      await click('#recipeDlg button[value="no"]');
      await waitFor('!document.querySelector("#recipeDlg").open', 'closed');
      eq(await js('document.querySelector(".model-card.active")?.dataset.id'), 'krea2-raw', 'still on Krea 2 RAW');
      // Browsed for in Add an image (the picture box's own file dialog), the same: it's a recipe, not a picture.
      await js(`(() => {
        const file = new File([Uint8Array.from(atob(${q(recipeClip.toString('base64'))}), ch => ch.charCodeAt(0))], 'waves.mp4', { type: 'video/mp4' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = document.querySelector('#imageInput');
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitFor('document.querySelector("#recipeDlg").open', 'the browsed video\'s recipe');
      assert((await text('#recipeIntro')).includes('This video'), 'browsed: says it is a video');
      await click('#recipeDlg button[value="no"]');
      await waitFor('!document.querySelector("#recipeDlg").open', 'closed again');
      assert(!(await text('body')).includes('isn\'t an image'), 'a browsed video is never "not an image"');
    }

    // It began from a picture of yours still in the data folder: that picture comes back; another one's name doesn't.
    const back = await js(`(async () => {
      const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
      const c = Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
      const { file } = await post('/api/images', { image: c.toDataURL('image/png') });
      const graph = name => ({ ...${JSON.stringify(recipeGraph)}, 11: { class_type: 'LoadImage', inputs: { image: name }, _meta: { title: 'First frame' } } });
      const mine = await post('/api/recipe', { prompt: graph('prompt-maker_' + file) });
      const theirs = await post('/api/recipe', { prompt: graph('prompt-maker_../settings.json') });
      // A render that names only its model (how Prompt Maker's own renders leave): no recipe.
      const named = await fetch('/api/recipe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: { 4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'mock_model.safetensors' } } } }) });
      return [mine.picture === file, mine.takesPicture, String(theirs.picture), named.status].join();
    })()`);
    eq(back, 'true,true,null,422', 'its own picture back, nothing from outside the images folder; a model\'s name alone isn\'t a recipe');
    await click('.manual-row .switch');
  });

  await test('UI themes: every palette fits desktop and phone without moving the workspace', async () => {
    if (await visible('#lightbox')) await press('Escape');
    await goto(`${APP}/#create`);
    if (await visible('#assistant')) await click('#asClose');
    await click('#tabRenders');
    const themes = ['sage', 'sand', 'ocean', 'midnight'];
    const geometry = () => js(`JSON.stringify([...document.querySelectorAll('button,input,select,textarea,details,#studioSidebar,#createForm,#stage,.topbar')].map(e => { const r = e.getBoundingClientRect(); return [e.id,e.className,r.x,r.y,r.width,r.height]; }).filter(r => r[4] > 0 && r[5] > 0))`);
    for (const [width, height] of [[1440,1000],[1280,800],[390,844]]) {
      await viewport(width, height);
      await click('#uiThemeButton');
      await waitFor('document.querySelector("#uiThemeDialog").open', 'theme picker');
      await click('#uiThemeDialog [data-ui-theme-choice="sage"]');
      const selectedPane = await js('document.querySelector(".stage-tabs [aria-selected=true]").id');
      await press('Enter', { ctrl: true });
      eq(await js('document.querySelector(".stage-tabs [aria-selected=true]").id'), selectedPane, 'theme dialog shields Create from its generation shortcut');
      const before = await geometry();
      const draft = await value('#theme');
      for (const theme of themes) {
        await click(`#uiThemeDialog [data-ui-theme-choice="${theme}"]`);
        eq(await js('document.documentElement.dataset.uiTheme'), theme, 'palette applied');
        eq(await geometry(), before, 'only colors change, no controls move');
        const lowContrast = await js(`(() => {
          const css = getComputedStyle(document.documentElement);
          const lum = token => { const hex = css.getPropertyValue('--'+token).trim(); const c = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)/255).map(v => v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4); return c[0]*.2126+c[1]*.7152+c[2]*.0722; };
          const pairs = ['text','text-2','muted','hot','danger','warn','ok'].flatMap(fg => ['panel','panel-2','panel-3'].map(bg => [fg,bg]));
          pairs.push(['on-hot','hot'], ['on-danger','danger'], ['on-ok','ok'], ['on-media','media-bg']);
          return pairs.filter(([fg,bg]) => { const a=lum(fg), b=lum(bg); return !Number.isFinite(a+b) || (Math.max(a,b)+.05)/(Math.min(a,b)+.05)<4.5; });
        })()`);
        eq(lowContrast.length, 0, 'text and action colors stay readable: '+JSON.stringify(lowContrast));
        assert(await js(`(() => {
          const canvas=document.createElement('canvas'); canvas.width=canvas.height=1; const ctx=canvas.getContext('2d');
          const lum=color=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);const c=[...ctx.getImageData(0,0,1,1).data].slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return c[0]*.2126+c[1]*.7152+c[2]*.0722;};
          const contrast=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
          return [...document.querySelectorAll('.model-card')].every(card=>{
            const kind=card.querySelector('.mc-kind');
            if(!kind) return true;
            const label=contrast(lum(getComputedStyle(kind).color),lum(getComputedStyle(card).backgroundColor));
            const check=getComputedStyle(card,'::after');
            return label>=4.5 && (!card.classList.contains('active') || contrast(lum(check.color),lum(check.backgroundColor))>=4.5);
          });
        })()`), 'model identity colors never reduce label or selection contrast');
        eq(await value('#theme'), draft, 'the idea draft is untouched');
        eq(await js('getComputedStyle(document.documentElement).colorScheme'), theme === 'midnight' ? 'dark' : 'light', 'native controls follow the theme');
        eq(await js('document.querySelector(\'meta[name="color-scheme"]\').content'), theme === 'midnight' ? 'dark' : 'light', 'browser color scheme follows');
        eq(await js('document.querySelector(\'meta[name="theme-color"]\').content'), {sage:'#f8f8f4',sand:'#faf5ef',ocean:'#f2f7fa',midnight:'#151824'}[theme], 'browser chrome follows');
        assert(await js(`(() => { const r = document.querySelector('#uiThemeDialog').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`), 'picker fits viewport');
        assert(await js(`(() => { const a = document.querySelectorAll('#uiThemeDialog .ui-theme-option'); return a[0].getBoundingClientRect().top === a[1].getBoundingClientRect().top; })()`), 'palette previews stay in two columns');
        await shot(`theme-picker-${theme}-${width}x${height}`);
      }
      await press('Escape');
      eq(await js('document.activeElement.id'), 'uiThemeButton', 'Escape returns focus to the trigger');
    }
    await viewport(1440,1000);
    await click('.tabs [data-view="settings"]');
    await click('[data-settings-tab="appearance"]');
    assert(await visible('#appearanceCard'), 'Appearance is reachable in Settings');
    const dirty = await js('document.querySelector("#settingsDirty").hidden');
    await click('#appearanceCard [data-ui-theme-choice="ocean"]');
    eq(await js('document.querySelector("#settingsDirty").hidden'), dirty, 'browser appearance does not dirty server settings');
    await goto(`${APP}/#settings`);
    eq(await js('document.documentElement.dataset.uiTheme'), 'ocean', 'choice survives a reload');
    eq(await js('document.querySelector(\'#appearanceCard [aria-pressed="true"]\').dataset.uiThemeChoice'), 'ocean', 'Settings reflects the saved choice');
  });

  await test('UI themes: system changes follow live and explicit choices stay fixed', async () => {
    const scheme = async value => cdp.send('Emulation.setEmulatedMedia', { features: [{ name:'prefers-color-scheme', value }, {name:'prefers-reduced-motion',value:'reduce'}] });
    try {
      await scheme('light');
      await click('#uiThemeButton');
      await click('#uiThemeDialog [data-ui-theme-choice="system"]');
      eq(await js('document.documentElement.dataset.uiTheme'), 'sage', 'light system uses Sage');
      await scheme('dark');
      await waitFor('document.documentElement.dataset.uiTheme === "midnight"', 'live dark system');
      await scheme('light');
      await waitFor('document.documentElement.dataset.uiTheme === "sage"', 'live light system');
      await scheme('dark');
      await press('Escape');
      await goto(`${APP}/#settings`);
      eq(await js('document.documentElement.dataset.uiTheme'), 'midnight', 'system preference restores on reload');
      await click('#appearanceCard [data-ui-theme-choice="sand"]');
      await scheme('light');
      await sleep(100);
      eq(await js('document.documentElement.dataset.uiTheme'), 'sand', 'explicit selection ignores OS changes');
    } finally { await scheme('light'); }
  });

  await test('UI themes: missing, old and malformed choices fall back; blocked storage still works', async () => {
    for (const raw of [null, '"old-dark"', '{broken', '42', '{"theme":"midnight"}']) {
      await js(raw === null ? "localStorage.removeItem('pm.uiTheme')" : `localStorage.setItem('pm.uiTheme', ${q(raw)})`);
      await goto(`${APP}/#settings`);
      eq(await js('document.documentElement.dataset.uiTheme'), 'sage', 'invalid or missing preference is Sage');
    }
    // Install after the harness setup script so only application code sees blocked storage.
    const block = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('Blocked for test', 'SecurityError'); } });` });
    try {
      await goto(`${APP}/#create`);
      eq(await js('document.documentElement.dataset.uiTheme'), 'sage', 'boot works with blocked storage');
      await click('#uiThemeButton');
      await click('#uiThemeDialog [data-ui-theme-choice="midnight"]');
      eq(await js('document.documentElement.dataset.uiTheme'), 'midnight', 'switching works in memory');
      await press('Escape');
      await click('.tabs [data-view="models"]');
      assert(await visible('#view-models'), 'app navigation still works');
    } finally {
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: block.identifier });
      await goto(`${APP}/#create`);
      await js("localStorage.removeItem('pm.uiTheme')");
      await goto(`${APP}/#create`);
    }
  });

  // Last: it empties the test app's work.
  await test('🛡 DoD wipe: deleting a render, or a few at once, shows a progress bar in the corner that ends by saying the files were written over', async () => {
    const file = path.join(dataDir, 'history.json');
    const all = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '[]')); // (run alone, there is no work yet)
    await fs.mkdir(path.join(dataDir, 'renders'), { recursive: true });
    const when = new Date().toISOString(); // (the newest, so they're on the Library's first page)
    const names = ['bar-one', 'bar-two', 'bar-three'];
    for (const n of names) await fs.writeFile(path.join(dataDir, 'renders', `${n}.png`), makePng(48, 48));
    all.push({ id: 'bar-test', createdAt: when, favorite: false, modelId: 'krea2-raw', modelName: 'Krea 2 RAW', modelKind: 'image', theme: 'a bar of soap', aspectRatio: '1:1',
      variations: [{ versions: [{ text: 'a bar of soap', createdAt: when }], renders: names.map(n => ({ id: `${n}-r`, versionIndex: 0, text: 'a bar of soap', workflowName: 'Mock', files: [{ file: `${n}.png`, kind: 'image', name: `${n}.png` }], createdAt: when })) }] });
    await fs.writeFile(file, JSON.stringify(all));
    const put = body => fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await put({ dodWipe: true, dodPasses: 3 });
    try {
      await goto(APP);
      await click('.tabs button[data-view="gallery"]');
      if (await visible('#reelFilterClear')) await click('#reelFilterClear');
      const cell = n => `#reelGrid .reel-cell[data-file="${n}.png"]`;
      await waitFor(`!!document.querySelector('${cell('bar-one')} .rtile')`, 'the renders are in the Library');
      await sleep(2500); // (the page looked once for a wipe already going, and found none)
      assert(await js('document.querySelector("#wipeBar").hidden'), 'no bar while nothing is wiped');
      // One render, from the viewer.
      await click(`${cell('bar-one')} .rtile`);
      await waitFor('!document.querySelector("#lightbox").hidden', 'viewer');
      await click('[data-lb="delete"]');
      await click('[data-lb="delete"]');
      await waitFor('!document.querySelector("#wipeBar").hidden && document.querySelector("#wipeBar").classList.contains("done")', 'the bar, once the seconds to undo are over', 15000);
      eq(await text('#wipeBarTitle'), '✓ DoD wipe done', 'it says the wipe is done');
      assert(/^\d+ files? written over three times, checked and deleted(, backup copies and previews included)?\.$/.test(await text('#wipeBarNow')), `and what was done to the files: ${await text('#wipeBarNow')}`);
      eq(await js('document.querySelector("#wipeBar").parentElement === document.body && document.querySelector("#wipeBarMeter").value'), 1, 'in the corner of the page, the bar full');
      const box = await js('(() => { const r = document.querySelector("#wipeBar").getBoundingClientRect(); const top = document.elementFromPoint(r.left + 20, r.top + 20); return { in: r.left >= 0 && r.bottom <= innerHeight && r.width > 300, top: Boolean(top?.closest("#wipeBar")) }; })()');
      assert(box.in && box.top, 'in sight, over the page');
      await shot('79a-wipe-bar-done');
      assert(!(await fileExists(path.join(dataDir, 'renders', 'bar-one.png'))), 'the file is gone');
      await waitFor('document.querySelector("#wipeBar").hidden', 'then it goes by itself', 9000);
      // Two at once: one bar for both.
      if (!(await js('document.querySelector("#lightbox").hidden'))) await press('Escape');
      await click('#reelSelect');
      await click(`${cell('bar-two')} .rtile`);
      await click(`${cell('bar-three')} .rtile`);
      eq(await text('#reelSelCount'), '2 selected', 'two picked');
      await click('#reelSelDelete');
      await click('#reelSelDelete');
      await waitFor('!document.querySelector("#wipeBar").hidden && document.querySelector("#wipeBar").classList.contains("done")', 'the bar for the two', 15000);
      eq(`${await text('#wipeBarTitle')} | ${await text('#wipeBarNow')}`, '✓ DoD wipe done | Every file was written over three times, checked and deleted.', 'one end for both');
      assert(!(await fileExists(path.join(dataDir, 'renders', 'bar-two.png'))) && !(await fileExists(path.join(dataDir, 'renders', 'bar-three.png'))), 'both files are gone');
      if (await js('document.querySelector("#reelSelect").getAttribute("aria-pressed") === "true"')) await click('#reelSelect');
    } finally {
      await put({ dodWipe: false, dodPasses: 3 });
      const now = JSON.parse(await fs.readFile(file, 'utf8'));
      if (now.some(e => e.id === 'bar-test')) await fs.writeFile(file, JSON.stringify(now.filter(e => e.id !== 'bar-test')));
      for (const n of names) await fs.rm(path.join(dataDir, 'renders', `${n}.png`), { force: true });
      await goto(APP);
    }
  });

  await test('settings: 🗑 Delete everything leaves no trace of the work (backups, LM Studio\'s log, the window\'s storage), with the 🛡 DoD wipe; the setup stays', async () => {
    const no = await fetch(`${APP}/api/history`, { method: 'DELETE' });
    eq(no.status, 400, 'a delete without { confirm: "everything" } is refused');
    const work = async () => (await (await fetch(`${APP}/api/history`)).json()).length;
    if (!(await work())) { // (run alone, there is no work yet)
      const when = new Date().toISOString();
      await fs.mkdir(path.join(dataDir, 'renders'), { recursive: true });
      await fs.writeFile(path.join(dataDir, 'renders', 'alone.png'), makePng(48, 48));
      await fs.writeFile(path.join(dataDir, 'history.json'), JSON.stringify([{ id: 'alone-test', createdAt: when, favorite: false, modelId: 'krea2-raw', modelName: 'Krea 2 RAW', modelKind: 'image', theme: 'a bar of soap', aspectRatio: '1:1',
        variations: [{ versions: [{ text: 'a bar of soap', createdAt: when }], renders: [{ id: 'alone-r', versionIndex: 0, text: 'a bar of soap', workflowName: 'Mock', files: [{ file: 'alone.png', kind: 'image', name: 'alone.png' }], createdAt: when }] }] }]));
    }
    const before = await work();
    assert(before > 0, 'there is work to delete');
    const models = (await (await fetch(`${APP}/api/models`)).json()).length;
    await fetch(`${APP}/api/jobs/wipe-test`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'a test job', log: [] }) });
    // What other programs keep of the work: LM Studio's log of every request, and the window's own browser profile.
    const lmsLog = path.join(lmsHome, 'server-logs', '2026-10', '2026-10-01.1.log');
    await fs.writeFile(lmsLog, 'Received request: POST /v1/chat/completions {"messages":[{"content":"an idea typed in Create"}]}\n');
    const profile = path.join(dataDir, 'browser', 'Default');
    for (const d of ['Sessions', 'Sessions_Encrypted', 'Local Storage/leveldb']) await fs.mkdir(path.join(profile, d), { recursive: true });
    await fs.writeFile(path.join(profile, 'Sessions_Encrypted', 'Tabs_1'), 'an idea typed in Create');
    await fs.writeFile(path.join(profile, 'Sessions', 'Apps_1'), Buffer.from('an idea typed in Create', 'utf16le'));
    await fs.writeFile(path.join(profile, 'Local Storage/leveldb', '000003.log'), 'pm.theme "an idea typed in Create"');
    await fs.writeFile(path.join(profile, 'Preferences'), '{}');
    // Copies of the saved prompts the app itself leaves about: the one from before the last save, and one set aside as unreadable.
    if (!(await fileExists(path.join(dataDir, 'history.json.bak')))) await fs.writeFile(path.join(dataDir, 'history.json.bak'), '[{"theme":"as it was before the last save"}]');
    await fs.writeFile(path.join(dataDir, 'history.json.damaged-1700000000000'), '[{"theme":"set aside after a power cut"');

    // Copies of the renders beside the app's own folders, a folder inside renders, and what its own ComfyUI made by itself.
    const extras = ['renders-by-rating/5 stars/best.png', 'renders-by-rating.zip', 'renders/kept/one.png', 'ComfyUI/output/unknown_00001_.png', 'ComfyUI/temp/preview.png'];
    for (const f of extras) { await fs.mkdir(path.dirname(path.join(dataDir, f)), { recursive: true }); await fs.writeFile(path.join(dataDir, f), makePng(32, 32)); }
    await fs.mkdir(path.join(dataDir, 'ComfyUI', 'models'), { recursive: true });
    await fs.writeFile(path.join(dataDir, 'ComfyUI', 'models', 'stays.safetensors'), 'a model');

    // The 🛡 DoD wipe: one switch, in plain sight, saved when flipped, and shown again where you confirm.
    await goto(`${APP}/#settings`);
    await js("localStorage.setItem('pm.theme', JSON.stringify('an idea typed in Create')); localStorage.setItem('pm.chain', JSON.stringify({ steps: [{ theme: 'a chain being made' }] })); localStorage.setItem('pm.reelSort', JSON.stringify('rating'))");
    eq(`${await text('#dodState')}|${await js('document.querySelector("#sDodWipe").checked')}`, 'Off|false', 'the DoD wipe starts off, and says so');
    await click('#dodBox .switch');
    await waitFor(`fetch('/api/settings').then(r => r.json()).then(s => s.dodWipe === true)`, 'flipping it saves it at once');
    eq(`${await text('#dodState')}|${await js('document.querySelector("#dodBox").classList.contains("on")')}`, 'On|true', 'it says On');
    await toastText('DoD wipe is on');
    const choosePasses = async (box, n) => {
      await click(`${box} [data-passes="${n}"]`);
      await waitFor(`!document.querySelector("#wipeBtn").disabled && fetch('/api/settings').then(r => r.json()).then(s => s.dodPasses === ${n})`, 'pass count saved');
      eq(await js(`document.querySelectorAll('.dod-passes [data-passes="${n}"][aria-pressed="true"]').length`), 2, 'the two controls agree');
    };
    eq(await text('#dodBox .dod-passes .active'), '3 passes', 'defaults to three passes');
    await choosePasses('#dodBox', 7);

    // A backup that cannot be wiped must stop the delete and leave a usable retry button.
    const backup = path.join(dataDir, 'history.json.bak');
    await fs.rename(backup, backup + '.saved');
    await fs.mkdir(backup);
    try {
      await click('#wipeBtn');
      await waitFor('document.querySelector("#wipeDlg").open', 'delete confirmation');
      eq(await text('#wipeDodBox .dod-passes .active'), '7 passes', 'dialog reads the saved setting');
      await choosePasses('#wipeDodBox', 3);
      await click('#wipeSure');
      await click('#wipeGo');
      const failure = await toastText("Couldn't delete everything", 60000);
      assert(failure.includes('history.json.bak'), 'the warning identifies the failed file');
      assert(!(await js('document.querySelector("#wipeBtn").disabled')), 'the delete can be retried');
      assert((await fs.stat(backup)).isDirectory(), 'the failed target stays in place');
      await sleep(700); // (longer than a look at how far the wipe is)
      assert(await js('document.querySelector("#wipeBar").hidden'), 'the message says it: the progress bar does not come back in the corner');
    } finally {
      await fs.rmdir(backup);
      await fs.rename(backup + '.saved', backup);
    }

    // One file big enough to be seen while it is written over (the bar looks every 0.3 s; the test's pictures take less).
    await fs.writeFile(path.join(dataDir, 'renders', 'wipe-big.mp4'), Buffer.alloc(96 << 20, 7));
    await click('#wipeBtn');
    await waitFor('document.querySelector("#wipeDlg").open', 'the "Delete everything?" dialog');
    assert((await text('#wipeWhat')).includes(`${before} saved prompt`), 'it says how many saved prompts go');
    assert((await text('#wipeDlg')).includes('LM Studio\'s log'), 'and what else on the computer goes');
    assert(/renders-by-rating \(1 file\).*renders-by-rating\.zip \(1 file\)|renders-by-rating\.zip \(1 file\).*renders-by-rating \(1 file\)/.test(await text('#wipeOthers')), `it names what else is in the data folder: ${await text('#wipeOthers')}`);
    await shot('80-wipe-everything-dialog');
    eq(`${await text('#wipeDodState')}|${(await text('#wipeDodHint')).includes('written over three times')}`, 'On|true', 'the dialog shows the DoD wipe is on');
    await choosePasses('#wipeDodBox', 7);
    assert((await text('#wipeDodHint')).includes('written over seven times'), 'confirmation reflects seven passes');
    assert(await js('document.querySelector("#wipeGo").disabled'), 'the button waits for the tick');
    await click('#wipeSure');
    // 🛡 While it goes: a dialog with the progress bar (what it said is kept in window.name, which a reload keeps).
    await js(`(() => {
      const bar = document.querySelector('#wipeBar');
      const seen = [];
      new MutationObserver(() => {
        if (bar.hidden) return;
        seen.push([bar.closest('dialog[open]')?.id || 'page', bar.querySelector('#wipeBarTitle').textContent, bar.querySelector('#wipeBarNow').textContent].join(' | '));
        window.name = JSON.stringify(seen.slice(0, 400));
      }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'value', 'open'] });
    })()`);
    await click('#wipeGo');
    await shot('80a-wipe-everything-bar');
    const done = await toastText('Deleted everything', 60000);
    const said = JSON.parse(await js('window.name') || '[]');
    const end = await (await fetch(`${APP}/api/wipe`)).json();
    eq(`${end.state}|${end.passes}|${end.failed}|${end.files === end.filesDone}`, 'done|7|0|true', 'the retry wrote over every file: none failed, none left out');
    await js('window.name = ""');
    assert(said.length && said.every(x => x.startsWith('wipeRunDlg | 🛡 DoD wipe in progress')), `the bar was up in its own dialog all along: ${said.slice(0, 4).join(' // ')}`);
    assert(said.some(x => / \| Writing over .+ · pass \d of 7$/.test(x)), `and said which file and pass: ${[...new Set(said)].slice(0, 6).join(' // ')}`);
    assert(!(await js('document.querySelector("#wipeRunDlg").open')) && await js('document.querySelector("#wipeBar").hidden'), 'both gone once it is done');
    assert(done.includes('written over seven times'), `the toast says the files were written over: ${done}`);
    eq((await (await fetch(`${APP}/api/history`)).json()).length, 0, 'Saved prompts is empty');
    const left = d => fs.readdir(path.join(dataDir, d)).then(names => names.filter(n => !n.endsWith('.tmp')), () => []);
    eq(`${(await left('renders')).length}|${(await left('images')).length}|${(await left('videos')).length}`, '0|0|0', 'no render, picture or motion video is left');
    eq((await (await fetch(`${APP}/api/assistant/chat`)).json()).messages.length, 0, 'the assistant chat is empty');
    eq((await (await fetch(`${APP}/api/jobs`)).json()).length, 0, 'and the jobs');
    eq(await js("localStorage.getItem('pm.theme')"), null, 'the idea the form remembered goes too');
    eq(await js("localStorage.getItem('pm.chain')"), null, 'and the chain it was making');
    eq(await js("localStorage.getItem('pm.reelSort')"), '"rating"', 'the page\'s own settings stay');
    // (The page, open again, says afresh what it holds, so holds.json may have a copy from before that: an empty one.)
    const copies = (await fs.readdir(dataDir)).filter(n => /^(history|assistant|jobs|render-order|rendering|holds)\.json\./.test(n) && n !== 'holds.json.bak');
    eq(copies.join(', '), '', 'no copy of the work from before a save is left in the data folder');
    eq((await fs.readFile(path.join(dataDir, 'holds.json.bak'), 'utf8').catch(() => '{}')).replace(/\s/g, ''), '{}', 'and what the page held before is in no copy either');
    for (const f of [...extras, 'renders-by-rating', 'renders/kept']) assert(!(await fileExists(path.join(dataDir, f))), `${f} is gone too`);
    assert(await fileExists(path.join(dataDir, 'ComfyUI', 'models', 'stays.safetensors')), 'ComfyUI\'s models stay');
    await fs.rm(path.join(dataDir, 'ComfyUI'), { recursive: true, force: true });
    assert(!(await fileExists(path.join(profile, 'Sessions_Encrypted'))), 'the window\'s session, under Chrome\'s newer name');
    assert(!(await fileExists(lmsLog)), 'LM Studio\'s log of what the Brain was asked is gone');
    eq(`${await fileExists(path.join(profile, 'Sessions'))}|${await fileExists(path.join(profile, 'Local Storage'))}|${await fileExists(path.join(profile, 'Preferences'))}`, 'false|false|true', 'what the (closed) window remembered is gone, the rest of its profile stays');
    const kept = await (await fetch(`${APP}/api/window-prefs`)).json();
    eq(`${kept.prefs?.['pm.reelSort']}|${'pm.theme' in (kept.prefs || {})}`, '"rating"|false', 'the page\'s settings are kept for the window, without the idea');
    eq((await (await fetch(`${APP}/api/models`)).json()).length, models, 'the setup stays');
    eq((await (await fetch(`${APP}/api/settings`)).json()).dodWipe, true, 'and the DoD wipe stays on');
    eq(await text('#dodBox .dod-passes .active'), '7 passes', 'the setting survives reload');
    await fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dodWipe: false, dodPasses: 3 }) });
    await fetch(`${APP}/api/window-prefs`, { method: 'DELETE' });
  });

  let updatesFlow;
  await test('updates: Brain rating, thinking, take LoRA off, viewer Brain controls, navigation and draft sizing', async () => {
    const put = (url, body, method = 'PUT') => fetch(`${APP}${url}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    const prep = await put('/api/workflows/prepare', { json: withLora, name: 'Updates regression' }, 'POST');
    updatesFlow = await put('/api/workflows', { ...prep, modelId: 'krea2-raw', name: 'Updates regression' }, 'POST');
    assert(updatesFlow.id, `workflow created: ${JSON.stringify(updatesFlow).slice(0,200)}`);
    await put('/api/settings', { thinking: 'medium' });
    await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('pm.wf.krea2-raw', ${q(JSON.stringify(updatesFlow.id))});`);
    await goto(`${APP}/#brains`);
    await choose('.brain[data-id="mock/thinker"] [data-act="rating"]', '3');
    await waitFor(`fetch('/api/llms').then(r=>r.json()).then(r=>r.models.find(m=>m.id==='mock/thinker').rating===3)`, 'rating saved');
    await click('.brain-sort [data-sort="rating"]');
    eq(await js('document.querySelector("#brainList .brain")?.dataset.id'), 'mock/thinker', 'highest rating first');
    eq(await text('.brain-sort [data-sort="rating"]'), 'Rating 🤩–😞 ↓', 'rating direction is clear');
    await click('.brain-sort [data-sort="rating"]');
    eq(await js('document.querySelector("#brainList .brain")?.dataset.id'), 'mock/thinker', 'rated Brains remain ahead of unrated Brains when ascending');
    eq(await text('.brain-sort [data-sort="rating"]'), 'Rating 😞–🤩 ↑', 'rating reverses from poor to wow');
    await goto(`${APP}/#create`);
    await click('.model-card[data-id="krea2-raw"]');
    await choose('#llmSelect', 'mock/thinker');
    await click('#llmPick');
    await choose('#llmSort', 'rating');
    eq(await text('#llmSortDirection'), '↓ Highest first', 'the picker shows its rating direction');
    eq(await js('[...document.querySelectorAll("#llmList .grp")].map(g=>g.textContent).join("|")'), '🤩 Wow|No rating yet', 'the picker groups each rating separately');
    await click('#llmFilters [data-trait="thinking"]');
    assert(await js(`!!document.querySelector('#llmList [data-id="mock/thinker"]') && !document.querySelector('#llmList [data-id="mock/vision-8b"]')`), 'Thinking filter excludes ordinary Brains');
    await click('#llmFilters [data-all]');
    await press('Escape');
    await click('#varSeg button[data-value="2"]');
    await type('#theme', 'A harbor in soft morning light');
    await click('#generateBtn'); await genDone();
    eq(await count('.take'), 2, 'two takes');
    assert(await js('!document.querySelector(".take-thinking").hidden && !document.querySelector(".take-thinking").open'), 'thinking is available, collapsed');
    assert((await text('.thinking-text')).includes('framing'), 'actual reasoning retained');
    await click('.take .rb-tune');
    await waitFor('!!document.querySelector(".take .rb-loras .lr-on")', 'LoRA toggle');
    await click('.take .rb-loras .switch');
    assert(await js('!document.querySelector(".take .rb-loras .lr-on").checked'), 'LoRA stays off after click');
    await click('.take .rb-tune'); await click('.take .rb-tune');
    await waitFor('!!document.querySelector(".take .rb-loras .lr-on")', 'settings reopened');
    assert(await js('!document.querySelector(".take .rb-loras .lr-on").checked'), 'LoRA stays off after reopening');
    await click('.take .rb-go');
    await waitFor('!!document.querySelector(".take .rtile img") && !document.querySelector(".take .rtile.running")', 'rendered without LoRA', 15000);
    assert(!comfy.prompts.at(-1).prompt['20'], 'disabled LoRA omitted from actual Comfy graph');
    await click('.take:nth-child(2) .rb-go');
    await waitFor('!!document.querySelector(".take:nth-child(2) .rtile img") && !document.querySelector(".take:nth-child(2) .rtile.running")', 'second take rendered', 15000);
    assert(!!comfy.prompts.at(-1).prompt['20'], 'other take keeps its LoRA');
    const draft = 'My unsaved editing survives the viewer. '.repeat(12);
    await type('.take .prompt-text', draft);
    const beforeHeight = await js('document.querySelector(".take .prompt-text").getBoundingClientRect().height');
    await click('.take .rtile');
    assert((await text('#lbInfo')).includes('Mock Thinker'), 'viewer identifies Brain');
    eq(await value('#lbInfo [data-lb-brain-rating]'), '3', 'viewer shows the Brain rating');
    await choose('#lbInfo [data-lb-brain-rating]', '2');
    await waitFor(`fetch('/api/llms').then(r=>r.json()).then(r=>r.models.find(m=>m.id==='mock/thinker').rating===2)`, 'viewer saves the changed Brain rating');
    eq(await value('#lbInfo [data-lb-brain-rating]'), '2', 'changed Brain rating stays in the viewer');
    assert((await text('#lbInfo [data-lb-brain-keep]')).startsWith('📌 Keep for '), 'the viewer offers to keep this Brain for the model');
    await click('#lbInfo [data-lb-brain-keep]');
    await waitFor(`fetch('/api/llms').then(r=>r.json()).then(r=>r.models.find(m=>m.id==='mock/thinker').keptFor.length===1)`, 'the viewer saves the pick');
    await waitFor('document.querySelector("#lbInfo [data-lb-brain-keep]")?.getAttribute("aria-pressed") === "true" && document.querySelector("#lbInfo [data-lb-brain-keep]").textContent.startsWith("📌 Your pick for ")', 'and shows it');
    await click('#lbInfo [data-lb-brain-keep]');
    await waitFor(`fetch('/api/llms').then(r=>r.json()).then(r=>r.models.find(m=>m.id==='mock/thinker').keptFor.length===0)`, 'the same button lets it go');
    const first = await js('document.querySelector("#lbStage img").src');
    await click('#lbNext');
    assert(await js(`document.querySelector('#lbStage img').src !== ${q(first)}`), 'next reaches the other take');
    await press('ArrowLeft');
    eq(await js('document.querySelector("#lbStage img").src'), first, 'keyboard goes back');
    await click('#lbInfo [data-lb-brain]');
    await waitFor('document.querySelector("#view-brains").classList.contains("active") && !!document.querySelector(".brain[data-id=\\"mock/thinker\\"]")', 'Brain link opens its card');
    eq(await value('.brain[data-id="mock/thinker"] [data-act="rating"]'), '2', 'Brains card has the rating changed in the viewer');
    eq(await value('#brainSearch'), 'Mock Thinker 9B', 'the linked Brain is isolated by name');
    await click('.tabs button[data-view="create"]');
    eq(await value('.take .prompt-text'), draft, 'unsaved words survive');
    assert(Math.abs(await js('document.querySelector(".take .prompt-text").getBoundingClientRect().height') - beforeHeight) < 3, 'textarea height stays stable');
    await goto(`${APP}/#settings`);
    assert(!mock.loadedKeys().length, 'rendering released the Brain');
    await put('/api/settings', { llmModel: '' });
    const resumed = await fetch(`${APP}/api/generate`, { method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({modelId:'krea2-raw',theme:'A harbor',variations:1}) });
    const events = await resumed.text();
    assert(events.includes('"type":"saved"'), `Auto reloads its released Brain: ${events.slice(-300)}`);
    eq(mock.log.at(-1).model, 'mock/thinker', 'the same Brain comes back');

  });

  await test('updates: deterministic parameter and LoRA batches, dates and select none', async () => {
    assert(updatesFlow?.id, 'run the updates group together');
    const sweep = { workflowId: updatesFlow.id, mode: 'combinations', axes: [{ target: 'param', key: '3|steps', label: 'Steps', values: [4, 6] }, { target: 'loraOn', key: '20', label: 'LoRA use', values: [false, true] }] };
    await fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batches: [{ id: 'updates-cycle', name: 'Settings cycle', count: 4, mode: 'same', sweep }] }) });
    await goto(`${APP}/#create`);
    await click('.model-card[data-id="krea2-raw"]');
    if (!(await js('document.querySelector("#manualMode").checked'))) await click('label:has(#manualMode)');
    await type('#theme', 'An unchanging caption');
    await choose('#batchPick', 'updates-cycle');
    await goto(`${APP}/#batches`);
    await click('#batchList [data-id="updates-cycle"] .b-cycle');
    assert((await text('.cycle-preview summary')).includes('4 renders'), 'cycle preview counts combinations');
    await click('.cycle-save');
    await goto(`${APP}/#create`);
    await choose('#batchPick', 'updates-cycle');
    const before = comfy.prompts.length, calls = mock.log.length;
    await click('#generateBtn');
    await waitFor('!document.querySelector("#generateBtn").classList.contains("cooking") && document.querySelector("#stopBtn").hidden && document.querySelectorAll(".take .rtile img").length === 4', 'four cycle renders', 25000);
    const sent = comfy.prompts.slice(before).map(x => x.prompt);
    eq(sent.length, 4, 'all combinations rendered');
    eq(sent.map(p => `${p['3'].inputs.steps}:${!!p['20']}`).join(), '4:false,6:false,4:true,6:true', 'each graph has its requested steps and LoRA switch');
    assert(sent.every(p => p['6'].inputs.text === 'An unchanging caption'), 'caption stays literal');
    eq(mock.log.length, calls, 'cycling calls no Brain');
    await goto(`${APP}/#gallery`);
    await choose('#reelSort', 'oldest');
    const oldest = await js('document.querySelector("#reelGrid .reel-cell").dataset.file');
    await choose('#reelSort', 'newest');
    assert(await js(`document.querySelector('#reelGrid .reel-cell').dataset.file !== ${q(oldest)}`), 'date sort reverses order');
    for (const [by, key] of [['model', '.rt-model'], ['workflow', '.rt-model']]) {
      await choose('#reelSort', by);
      const names = await js(`[...document.querySelectorAll('#reelGrid .reel-cell ${key}')].map(s => s.textContent)`);
      assert(names.length > 1 && names.every((n, i) => names.indexOf(n) === i || names[i - 1] === n), `By ${by}: the same ones stand together: ${[...new Set(names)]}`);
    }
    await choose('#reelSort', 'newest');
    // Best rated first: 💎 down to 💀, then the ones not rated yet, newest first within each.
    const marks = [4, 0, 2];
    const toRate = await js(`[...document.querySelectorAll('#reelGrid .reel-cell[data-rating="unrated"]')].slice(-3).map((c, i) => (c.querySelector('.rate-bar [data-rate="' + ${JSON.stringify(marks)}[i] + '"]').click(), c.dataset.key))`);
    eq(toRate.length, 3, 'three renders to rate');
    const ratingsAre = (want, why) => waitFor(`${JSON.stringify(toRate)}.every((k, i) => document.querySelector(\`#reelGrid .reel-cell[data-key="\${k}"]\`)?.dataset.rating === ${JSON.stringify(want)}[i])`, why);
    await ratingsAre(marks.map(String), 'three rated');
    eq(await text('#reelSort option[value="rating"]'), 'Best rated first', 'the order menu offers it in plain words');
    await choose('#reelSort', 'rating');
    const rated = await js(`[...document.querySelectorAll('#reelGrid .reel-cell')].map(c => c.dataset.rating === 'unrated' ? -1 : Number(c.dataset.rating))`);
    assert(rated.every((r, i) => !i || rated[i - 1] >= r), `best first, not rated yet last: ${rated}`);
    for (const m of marks) assert(rated.includes(m), `the ${m} is in the grid`);
    eq(rated.at(-1), -1, 'the ones not rated yet come last');
    eq(await js("JSON.parse(localStorage.getItem('pm.reelSort'))"), 'rating', 'the order is remembered');
    await click('.tabs [data-view="create"]');
    await click('#tabRenders');
    eq(await value('#reelSort'), 'rating', 'Your renders on Create has the same order');
    await click('.tabs [data-view="gallery"]');
    await choose('#reelSort', 'newest');
    await js(`${JSON.stringify(toRate)}.forEach((k, i) => document.querySelector(\`#reelGrid .reel-cell[data-key="\${k}"] .rate-bar [data-rate="\${${JSON.stringify(marks)}[i]}"]\`).click())`);
    await ratingsAre(['unrated', 'unrated', 'unrated'], 'ratings taken off again');
    await click('#reelSelectAll');
    assert(await visible('#reelSelectNone'), 'select none offered');
    await click('#reelSelectNone');
    eq(await count('#reelGrid .picked'), 0, 'selection cleared');
    await goto(`${APP}/#history`);
    await choose('#historySort', 'oldest');
    await click('#historySelectAll');
    assert(await count('.hcard.picked') > 0, 'history cards selected');
    await click('#historySelectNone');
    eq(await count('.hcard.picked'), 0, 'history selection cleared');
    // A deleted LoRA in a saved cycle must explain the problem and leave the app usable.
    const stale = { ...sweep, mode: 'cycle', axes: [{ target: 'loraOn', key: '+removed.safetensors', label: 'Removed LoRA', values: [false,true] }] };
    await fetch(`${APP}/api/settings`, { method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({batches:[{id:'stale-cycle',name:'Stale cycle',count:2,mode:'same',sweep:stale}]}) });
    await goto(`${APP}/#create`);
    await choose('#batchPick','stale-cycle');
    await click('#generateBtn');
    await waitFor('document.querySelector("#stageError").textContent.includes("no longer") && document.querySelector("#stopBtn").hidden', 'stale cycle stops cleanly');
    await fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batches: [], thinking: 'off' }) });
  });

  await test('prompt sets: create, combine, remember, edit, remove and validate', async () => {
    await fetch(`${APP}/api/settings`, { method: 'PUT', headers: {'content-type':'application/json'}, body: JSON.stringify({promptSets:[],batches:[],llmModel:'mock/vision-8b',checkTheme:false}) });
    await js('localStorage.clear(); sessionStorage.clear()');
    await goto(`${APP}/#create`);
    await js("document.querySelector('#managePromptSets').closest('details').open = true");
    await click('#managePromptSets');
    assert(await visible('#addPromptSet'), 'manager opens directly');
    await click('#addPromptSet');
    await type('[data-set-name]', 'ABC Branding Language');
    await type('[data-set-examples]', 'A cobalt package on a clean white table.\n\nA teal storefront in morning light.');
    await click('#addPromptSet');
    await type('.prompt-set-editor:nth-child(2) [data-set-name]', '<Studio & Co>');
    await type('.prompt-set-editor:nth-child(2) [data-set-examples]', 'A paper sculpture beside a window.');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    await goto(`${APP}/#create`);
    await js("document.querySelector('#managePromptSets').closest('details').open = true");
    eq(await count('#promptSetChoices [data-prompt-set]'), 2, 'all sets get checkboxes');
    eq(await count('#promptSetChoices [data-prompt-set]:checked'), 0, 'new sets are off');
    assert((await text('#promptSetChoices')).includes('<Studio & Co>'), 'names are text, never markup');
    await click('#promptSetChoices label:nth-child(1)');
    await waitFor('!document.querySelector("[data-prompt-set]").disabled', 'first selection saved');
    await click('#promptSetChoices label:nth-child(2)');
    await waitFor('!document.querySelector("[data-prompt-set]").disabled', 'second selection saved');
    await reloadPage();
    eq(await count('#promptSetChoices [data-prompt-set]:checked'), 2, 'selections survive reload');
    // The same list in Fine-tune → Writing: a change there shows under Prompt options too.
    await click('#openCreateOptions');
    await click('#tuneWriting');
    eq(await count('#tunePromptSetChoices [data-prompt-set]:checked'), 2, 'Fine-tune → Writing lists the same sets, checked');
    await click('#tunePromptSetChoices label:nth-child(2)');
    await waitFor('!document.querySelector("#tunePromptSetChoices [data-prompt-set]").disabled && document.querySelectorAll("#promptSetChoices [data-prompt-set]:checked").length === 1', 'unchecked there, and the Create panel follows');
    await click('#tunePromptSetChoices label:nth-child(2)');
    await waitFor('document.querySelectorAll("#promptSetChoices [data-prompt-set]:checked").length === 2', 'checked again');
    await click('#doneCreateOptions');
    await type('#theme', 'a product launch');
    await click('#generateBtn');
    await genDone();
    let sent = JSON.stringify(lastCall().messages);
    assert(sent.includes('A cobalt package') && sent.includes('A paper sculpture'), 'both selected sets reach the Brain');
    await js("document.querySelector('#managePromptSets').closest('details').open = true");
    await click('#promptSetChoices label:nth-child(2)');
    await waitFor('!document.querySelector("[data-prompt-set]").disabled', 'deselection saved');
    await click('#generateBtn');
    await genDone();
    sent = JSON.stringify(lastCall().messages);
    assert(sent.includes('A cobalt package') && !sent.includes('A paper sculpture'), 'unchecked sets stay out');
    await click('#managePromptSets');
    await type('[data-set-name]', 'Updated brand');
    await type('[data-set-examples]', 'A yellow storefront beside a park.');
    await click('.prompt-set-editor:nth-child(2) [data-remove-set]');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    let settings = await (await fetch(`${APP}/api/settings`)).json();
    eq(settings.promptSets.length, 1, 'removed set is gone');
    eq(settings.promptSets[0].name, 'Updated brand', 'rename saved');
    assert(settings.promptSets[0].enabled, 'editing preserves selection');
    const bad = await fetch(`${APP}/api/settings`, { method: 'PUT', headers: {'content-type':'application/json'}, body: JSON.stringify({promptSets:[{name:'',examples:[]}]}) });
    eq(bad.status, 400, 'invalid sets are rejected');
    await click('[data-remove-set]');
    await click('#settingsForm button[type="submit"]');
    await toastText('Settings saved');
    await goto(`${APP}/#create`);
    eq(await count('[data-prompt-set]'), 0, 'deleting all sets clears Creator choices');
  });

  await test('⚙ More under How the Brain thinks: Top K, Min P, Repeat penalty and Seed go to LM Studio when set, and nothing when empty', async () => {
    const fields = { '#sTopK': '30', '#sMinP': '0.07', '#sRepeat': '1.1', '#sSeed': '42' };
    const history = () => fetch(`${APP}/api/history`).then(r => r.json()).then(l => l.map(e => e.id));
    const before = new Set(await history());
    try {
      await click('.tabs button[data-view="settings"]');
      await js('document.querySelector("#sBrainMore").open = true; 1');
      for (const id of Object.keys(fields)) eq(await js(`document.querySelector(${q(id)}).value`), '', `${id} starts empty (LM Studio's own)`);
      for (const [id, v] of Object.entries(fields)) await js(`(el => { el.value = ${q(v)}; el.dispatchEvent(new Event('input', { bubbles: true })); })(document.querySelector(${q(id)})); 1`);
      await click('#settingsForm button[type="submit"]');
      await waitFor(`fetch('/api/settings').then(r => r.json()).then(s => s.brainSampling?.topK === 30)`, 'saved');
      eq(JSON.stringify((await (await fetch(`${APP}/api/settings`)).json()).brainSampling), JSON.stringify({ topK: 30, minP: 0.07, repeatPenalty: 1.1, seed: 42 }), 'all four, as numbers');
      await click('.tabs button[data-view="create"]');
      await type('#theme', 'a lighthouse keeper making tea');
      await click('#generateBtn');
      await genDone();
      const sent = lastCall();
      eq([sent.top_k, sent.min_p, sent.repeat_penalty, sent.seed].join(), '30,0.07,1.1,42', 'LM Studio gets them');
    } finally {
      await fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brainSampling: { topK: '', minP: '', repeatPenalty: '', seed: '' } }) });
      await reloadPage();
    }
    await type('#theme', 'a lighthouse keeper making tea');
    await click('#generateBtn');
    await genDone();
    eq([lastCall().top_k, lastCall().min_p, lastCall().repeat_penalty, lastCall().seed].join(), ',,,', 'emptied: none of them is sent');
    for (const id of (await history()).filter(id => !before.has(id))) await fetch(`${APP}/api/history/${id}`, { method: 'DELETE' }); // (leaves History as it was)
  });

  await test('Surprise me uses the Place and Person photos together', async () => {
    const post = (url, body) => fetch(APP + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    const prepared = await post('/api/workflows/prepare', { starter: 'krea-2-character/into-your-picture.json' });
    const flow = await post('/api/workflows', { ...prepared, modelId: 'krea-2-character' });
    await goto(`${APP}/#create`);
    assert(flow.id, 'the two-photo workflow is installed');
    await click('#taskChoices [data-task=person]');
    await choose('#targetSelect', 'krea-2-character');
    await choose('#wfpSelect', flow.id);
    await setFiles('#imageInput', [fixture]);
    await toastText('Image added');
    await setFiles('#extraSlots input', [portrait]);
    await waitFor('JSON.parse(localStorage.getItem("pm.extras"))?.[0] && document.querySelector("#extraSlots img")?.src.startsWith("data:")', 'both inputs loaded');
    const expected = await js('[document.querySelector("#imagePreview").src, document.querySelector("#extraSlots img").src]');
    await click('#surpriseBtn');
    await waitFor('document.querySelector("#theme").value === "she spins and laughs as the camera floats around her"', 'the suggestion arrives');
    const content = lastCall().messages.at(-1).content;
    const pictures = content.filter(x => x.type === 'image_url').map(x => x.image_url.url);
    assert(expected[0] !== expected[1] && JSON.stringify(pictures) === JSON.stringify(expected), 'the Brain receives the place first and the person second');
    assert(content.at(-1).text.includes('Picture 2 shows the Person') && !content.at(-1).text.includes('suggest a new scene'), 'the idea uses the person in the photographed place');
  });

  await test('workflow help follows the selected workflow and lists each mapped input', async () => {
    const post = (url, body) => fetch(APP + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    const installed = [];
    for (const [modelId, starters] of Object.entries(starterKeys)) {
      for (const starter of starters) {
        const prep = await post('/api/workflows/prepare', { starter });
        const flow = await post('/api/workflows', { ...prep, modelId });
        assert(flow.id, `installed ${starter}`);
        installed.push(flow);
      }
    }
    const custom = await post('/api/workflows/prepare', { starter: 'qwen-image-edit/image-edit.json' });
    custom.mapping.images[1].label = 'Fabric swatch';
    custom.mapping.images[1].hint = 'Use the pattern on this fabric.';
    installed.push(await post('/api/workflows', { ...custom, name: 'Custom wardrobe edit', source: 'upload', modelId: 'qwen-image-edit' }));
    await goto(`${APP}/#create`);
    for (const flow of installed) {
      await js(`(() => { document.querySelector('.model-card[data-id="${flow.modelId}"]').click(); const select = document.querySelector('#wfpSelect'); select.value = ${q(flow.id)}; select.dispatchEvent(new Event('change')); document.querySelector('#createWorkflowHelp').click(); })()`);
      eq(await text('#workflowHelpTitle'), flow.name, 'guide is for the exact workflow');
      assert(await visible('#workflowHelp[open]') && await count('#workflowHelpBody ol li') >= 3, 'the guide has actionable steps');
      const body = await text('#workflowHelpBody');
      if (flow.modelId === 'minimax-h3-image') {
        assert(body.includes('6 steps and CFG 1'), 'the guide gives a quality baseline');
        assert(body.includes('16 megapixels'), 'the guide says small sizes are drawn big and shrunk');
        assert(!(await text('#resolution')).includes('Small preview'), 'a small size is not called a preview: it is drawn big and shrunk');
      }
      if (flow.modelId === 'moss-image-pose') {
        assert(body.includes('Picture 1 · Pose') && body.includes('size of the pose picture'), 'the pose sets the size');
        assert(await js('["aspectField", "resolutionField", "pictureOptions"].every(id => document.getElementById(id).hidden)'), 'no size or repaint controls on a pose');
      }
      if (flow.source === 'upload') assert(body.includes('Fabric swatch') && body.includes('Use the pattern on this fabric.'), 'custom labels and instructions are preserved');
      if (flow.source.includes('into-your-picture')) assert(body.includes('Picture 1 · Place') && body.includes('Picture 2 · Person') && body.includes('Surprise me'), 'the place and the person have distinct instructions');
      if (flow.source.includes('identity-edit.json')) assert(body.includes('Choose New scene') && !body.includes('Picture 2'), 'the single-person workflow explains Recreate');
      if (flow.maps.audio) assert(body.includes('Spoken line') && body.includes('Says a line'), 'voice instructions match a sound input');
      if (flow.maps.video) assert(body.includes('Motion video') && body.includes('Trim'), 'motion clip instructions');
      if (flow.source.includes('minimax-h3-image-edit')) assert(body.includes('2–16'), 'all optional edit pictures are covered');
      await js(`document.querySelector('#workflowHelp button').click(); 1`);
    }
    await click('#openCreateOptions');
    await click('#wfpBox [data-workflow-help]');
    await press('Escape');
    assert(await visible('#createOptions[open]') && !(await visible('#workflowHelp')), 'Escape returns to Rendering');
    await click('#closeCreateOptions');
  });

  await test('runaway writing stops mid-stream at the model target, independently for each take and revision', async () => {
    const request = async (route, data) => {
      const res = await fetch(APP + route, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ llmModel: 'mock/vision-8b', ...data }), signal: AbortSignal.timeout(10000) });
      const events = (await res.text()).trim().split('\n').map(line => JSON.parse(line));
      assert(!events.some(e => e.type === 'error'), JSON.stringify(events.find(e => e.type === 'error')));
      assert(events.every(e => e.type !== 'delta' || e.text.trim().split(/\s+/).length <= 450), 'no oversized delta');
      return events.find(e => e.type === 'saved').entry;
    };
    const entry = await request('/api/generate', { modelId: 'dirty-moss', theme: 'RUNAWAYTEST', length: 'long', variations: 2 });
    eq(entry.variations.length, 2, 'the second take still runs');
    for (const v of entry.variations) {
      eq(v.versions[0].text, 'light '.repeat(399) + 'falls.', 'keeps the last complete sentence in range');
      assert(v.versions[0].reasoning.includes('thinking'), 'reasoning is separate from the limit');
    }
    const edit = await request('/api/refine', { historyId: entry.id, index: 0, instruction: 'Change the lighting.' });
    eq(edit.variations[0].versions[1].text.split(/\s+/).length, 400, 'revision stopped too');
    const own = 'word '.repeat(600).trim();
    const manual = await request('/api/generate', { modelId: 'dirty-moss', theme: own, manual: true });
    eq(manual.variations[0].versions[0].text, own, 'a pasted prompt stays intact');
    for (const e of [entry, manual]) await fetch(APP + '/api/history/' + e.id, { method: 'DELETE' });
  });

  await test('system prompts follow the selected model and Brain', async () => {
    const brainId = 'mock/vision-8b';
    const targetId = 'krea2-raw';
    const brainText = 'Brain instruction fixture.';
    const modelText = 'Model instruction fixture.';
    const edit = async text => {
      await type('#systemPromptText', text);
      await click('#systemPromptSave');
      await waitFor('!document.querySelector("#systemPromptDialog").open', 'prompt saved');
    };
    await goto(`${APP}/#create`);
    await choose('#llmSelect', brainId);
    await click(`.model-card[data-id="${targetId}"]`);
    await js('document.querySelector("#quickModelChoice").open = true');
    await click('#modelSystemPrompt');
    assert((await text('#systemPromptTitle')).includes('Krea 2 RAW'), 'names the target model');
    await edit(modelText);
    await click('#llmPick');
    await click('#brainSystemPrompt');
    assert((await text('#systemPromptTitle')).includes('Mock Vision 8B'), 'names the selected Brain');
    await edit(brainText);

    await goto(`${APP}/#brains`);
    const card = `.brain[data-id="${brainId}"] [data-act="system-prompt"]`;
    await click(card);
    eq(await value('#systemPromptText'), brainText, 'both Brain entry points share a saved prompt');
    await click('#systemPromptCancel');
    const generate = async (modelId, llmModel) => {
      const before = mockCalls();
      const response = await fetch(`${APP}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId, llmModel, theme: 'A test picture', variations: 1 }) });
      const stream = await response.text();
      assert(response.ok && mockCalls() > before, `Brain wrote a take: ${stream.slice(-200)}`);
      return mock.log[before].messages[0].content;
    };
    const both = await generate(targetId, brainId);
    assert(both.includes(modelText) && both.includes(brainText) && both.includes('# TARGET MODEL'), 'both custom instructions reach the system message alongside the playbook');
    const [entry] = await fetch(`${APP}/api/history`).then(r => r.json());
    const beforeRefine = mockCalls();
    const refine = await fetch(`${APP}/api/refine`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ historyId: entry.id, index: 0, llmModel: brainId, instruction: 'Shorten it.' }) });
    const refined = await refine.text();
    assert(refine.ok && refined.includes('"type":"saved"'), 'the refinement was saved');
    const refineSystem = mock.log[beforeRefine].messages[0].content;
    assert(refineSystem.includes(modelText) && refineSystem.includes(brainText), 'both instructions also guide refinement');
    const otherModel = await generate('ltx-2-3', brainId);
    assert(!otherModel.includes(modelText) && otherModel.includes(brainText), 'switching the target changes only its instructions');
    const otherBrain = await generate(targetId, 'mock/fable');
    assert(otherBrain.includes(modelText) && !otherBrain.includes(brainText), 'switching the Brain changes only its instructions');
    await click(card);
    await edit('');
    await goto(`${APP}/#create`);
    await js('document.querySelector("#quickModelChoice").open = true');
    await click('#modelSystemPrompt');
    eq(await value('#systemPromptText'), modelText, 'the target prompt persisted');
    await edit('');
    const cleared = await generate(targetId, brainId);
    assert(!cleared.includes(modelText) && !cleared.includes(brainText), 'clearing both restores defaults');
  });

  await test('Library creation: writing progress, staying to browse, and returning to Create', async () => {
    await js('localStorage.clear()');
    await goto(`${APP}/#create`);
    await click('.model-card[data-id="krea2-raw"]');
    await click('#varSeg button[data-value="2"]');
    await type('#theme', 'SLOWSECOND lighthouse');
    await click('.tabs [data-view="gallery"]');
    assert((await text('#galleryIdea')).includes('SLOWSECOND lighthouse'), 'Library shows the idea loaded in Create');
    await choose('#galleryModel', 'dirty-moss');
    eq(await value('#targetSelect'), 'dirty-moss', 'the model choice is shared with Create');
    await click('#galleryCreate');
    await waitFor('!document.querySelector("#writingBtn").hidden', 'Writing appears');
    eq(await text('#writingCount'), '1/2', 'first take');
    eq(await js('location.hash'), '#gallery', 'stays in Library by default');
    await waitFor('document.querySelector("#writingCount").textContent === "2/2"', 'writing the second take');
    await shot('library-writing');
    await click('#writingBtn');
    assert(await visible('#takesPane') && await visible('#stopBtn'), 'Writing opens live takes');
    await click('#stopBtn');
    await genDone();
    assert(!(await visible('#writingBtn')), 'writing indicator clears after Stop');
    const entry = (await fetch(APP + '/api/history').then(r => r.json())).find(e => e.theme === 'SLOWSECOND lighthouse');
    eq(entry?.modelId, 'dirty-moss', 'the selected model wrote the loaded idea');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'A forest');
    await click('.tabs [data-view="gallery"]');
    await click('#galleryReturn');
    await click('#galleryCreate');
    await waitFor('location.hash === "#create" && !document.querySelector("#writingBtn").hidden', 'returns as writing starts');
    await genDone();
    assert(!(await visible('#writingBtn')), 'writing indicator clears after completion');
    await goto(`${APP}/#gallery`);
    assert(await js('document.querySelector("#galleryReturn").checked'), 'return preference survives reload');
    await click('#galleryIdea');
    await type('#theme', '');
    await click('.tabs [data-view="gallery"]');
    await click('#galleryCreate');
    await toastText('type a theme');
    eq(await js('location.hash'), '#gallery', 'no return when validation fails');
  });

  await test('Library creation: a direct render uses the loaded prompt and keeps priority over Writing', async () => {
    const post = (url, body) => fetch(APP + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    const prep = await post('/api/workflows/prepare', { json: withLora, name: 'Library example' });
    const flow = await post('/api/workflows', { ...prep, modelId: 'krea2-raw', name: 'Library example' });
    await js(`localStorage.clear(); localStorage.setItem('pm.wf.krea2-raw', ${q(JSON.stringify(flow.id))})`);
    await goto(`${APP}/#create`);
    await click('.model-card[data-id="dirty-moss"]');
    await click('label:has(#manualMode)');
    await type('#theme', 'SLOWRENDER harbor');
    await click('.tabs [data-view="gallery"]');
    await choose('#galleryModel', 'krea2-raw');
    const before = comfy.prompts.length;
    await click('#galleryCreate');
    await waitFor('!document.querySelector("#rendersBtn").hidden', 'Library starts rendering');
    eq(await js('location.hash'), '#gallery', 'stays in Library while rendering');
    eq(comfy.prompts[before]['prompt']['6'].inputs.text, 'SLOWRENDER harbor', 'exact prompt goes to the workflow');
    await click('#galleryIdea');
    await click('label:has(#manualMode)');
    await type('#theme', 'SLOWTEST waves');
    await click('.tabs [data-view="gallery"]');
    await click('#galleryCreate');
    await waitFor('!document.querySelector("#stopBtn").hidden', 'writing while rendering');
    assert(await visible('#rendersBtn') && !(await visible('#writingBtn')), 'renders keep priority');
    await waitFor('!document.querySelector("#writingBtn").hidden', 'writing appears when rendering ends', 12000);
    await click('#writingBtn');
    await click('#stopBtn');
    await genDone();
  });

  await test('library folders: drag, select, move, undo and manage', async () => {
    const names = ['folder-one', 'folder-two', 'folder-three'];
    const when = new Date().toISOString();
    const history = path.join(dataDir, 'history.json');
    const old = JSON.parse(await fs.readFile(history, 'utf8').catch(() => '[]'));
    for (const n of names) await fs.writeFile(path.join(dataDir, 'renders', `${n}.png`), makePng(48, 48));
    old.push({ id: 'folder-test', createdAt: when, modelId: 'krea2-raw', modelName: 'Example', theme: 'Example', aspectRatio: '1:1', variations: [{ versions: [{ text: 'Example', createdAt: when }], renders: names.map(n => ({ id: n, versionIndex: 0, files: [{ file: `${n}.png`, kind: 'image', name: `${n}.png` }], createdAt: when })) }] });
    await fs.writeFile(history, JSON.stringify(old));
    await goto(`${APP}/#gallery`);
    await waitFor('!!document.querySelector("#reelGrid .reel-cell")', 'folder test pictures');
    await click('[data-new-folder]'); await type('.folder-editor input', 'Portraits'); await click('.folder-editor [type=submit]');
    await waitFor('[...document.querySelectorAll("#reelFolders [data-folder]")].some(b => b.textContent.includes("Portraits"))', 'folder made');
    const id = await js('[...document.querySelectorAll("#reelFolders [data-folder]")].find(b => b.textContent.includes("Portraits")).dataset.folder');
    const chip = `#reelFolders [data-folder="${id}"]`;
    const drag = async (name, target) => {
      const pos = sel => js(`(() => { const r = document.querySelector(${q(sel)}).getBoundingClientRect(); return {x:r.left+r.width*.5,y:r.top+r.height*.4}; })()`);
      // (The grid scrolls in its own box: bring the card into view before taking hold of it.)
      await js(`document.querySelector('#reelGrid [data-file="${name}.png"] .rtile').scrollIntoView({ block: 'center' })`);
      await sleep(150);
      const a = await pos(`#reelGrid [data-file="${name}.png"] .rtile`), b = await pos(target);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x:a.x, y:a.y, button:'left', buttons:1, clickCount:1 });
      for (let k=1; k<=15; k++) await cdp.send('Input.dispatchMouseEvent', { type:'mouseMoved', x:a.x+(b.x-a.x)*k/15, y:a.y+(b.y-a.y)*k/15, button:'left', buttons:1 });
      await cdp.send('Input.dispatchMouseEvent', { type:'mouseReleased', x:b.x, y:b.y, button:'left', buttons:0, clickCount:1 });
    };
    const inFolder = n => `(async () => (await (await fetch('/api/library-folders')).json()).items[${q(n)}] === ${q(id)})()`;
    await drag(names[0], chip); await waitFor(inFolder(names[0]), 'first drag');
    await click(chip); await waitFor('document.querySelectorAll("#reelGrid .reel-cell").length === 1', 'folder opened');
    await click('[data-folder="all"]'); await click('#reelSelect');
    await click(`#reelGrid [data-file="${names[1]}.png"] .rtile`); await click(`#reelGrid [data-file="${names[2]}.png"] .rtile`);
    await drag(names[1], chip); await waitFor(`${inFolder(names[1])} && ${inFolder(names[2])}`, 'picked pictures dragged');
    assert(await js('!document.querySelector("#reelGrid .picked")') && (await text('#toast')).includes('Open folder'), 'nothing stays selected, and the folder is one click away');
    await click('#reelSelect');
    await click(`#reelGrid [data-file="${names[1]}.png"] .rtile`); await click(`#reelGrid [data-file="${names[2]}.png"] .rtile`);
    await js(`(() => { const m=document.querySelector('#reelSelMove'); m.value='none'; m.dispatchEvent(new Event('change')); })()`);
    await waitFor(`(async () => !(await (await fetch('/api/library-folders')).json()).items[${q(names[1])}])()`, 'move menu');
    await click('#toast .toast-act'); await waitFor(inFolder(names[1]), 'move undone');
    await click('#reelSelect'); await click(`#reelGrid [data-file="${names[1]}.png"] .rtile`);
    // Every button of the selection bar is inside the bar, in the window (the Move menu once took a row of its own
    // and pushed the rest under the window's edge).
    assert(await js(`(() => { const bar = document.querySelector('#reelSel').getBoundingClientRect(); return [...document.querySelectorAll('#reelSel > :not([hidden])')].every(el => { const r = el.getBoundingClientRect(); return r.top >= bar.top - 1 && r.bottom <= bar.bottom + 1 && r.bottom <= innerHeight; }); })()`), 'the whole selection bar is on screen');
    await shot('library-folders');
    await click('#reelSelClear');
    if (await js("document.querySelector('#reelSelect').getAttribute('aria-pressed') === 'true'")) await click('#reelSelect');
    await drag(names[0], '[data-folder="none"]');
    await waitFor(`(async () => !(await (await fetch('/api/library-folders')).json()).items[${q(names[0])}])()`, 'drag to No folder');
    await click('#toast .toast-act'); await waitFor(inFolder(names[0]), 'drag undone');
    await click(chip); await click('[data-rename]'); await type('.folder-editor input', 'People'); await click('.folder-editor [type=submit]');
    await waitFor('document.querySelector("#reelFolders").textContent.includes("People")', 'renamed');
    await reloadPage(); await waitFor('document.querySelector("#reelFolders").textContent.includes("People")', 'folder kept on reload');
    assert(await js(`document.querySelector(${q(chip)}).getAttribute('aria-pressed') === 'true'`), 'open folder remembered');
    await click('[data-delete]'); await click('[data-delete]');
    await waitFor('!document.querySelector("#reelFolders").textContent.includes("People")', 'folder deleted');
    assert((await toastText('pictures are still in the Library')).includes('can bring it back'), 'delete explains pictures stay');
    await click('#reelDeleted');
    await waitFor('document.querySelector("#recentlyDeleted .earlier-card[data-kind=folder] b")?.textContent === "People"', 'the folder can come back');
    await click('#recentlyDeleted .earlier-card[data-kind=folder] .primary');
    await waitFor('document.querySelector("#reelFolders").textContent.includes("People")', 'and it does');
    eq(await js(inFolder(names[0])), true, 'with its pictures in it');
    await click('#recentlyDeleted .icon-btn');
    await js(`fetch('/api/library-folders/' + ${q(id)}, { method: 'DELETE' }).then(r => r.json())`);
    await reloadPage();
    await reloadPage(); await waitFor('!document.querySelector("#reelFolders").textContent.includes("People")', 'deletion kept');
  });

  await test('Library and Your renders: model shortcut and last viewed file follow the viewer', async () => {
    const file = path.join(dataDir, 'history.json');
    const all = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '[]'));
    const when = '2026-02-01T10:00:00.000Z';
    const renders = [];
    for (const [name, brain, kind] of [['example-z', 'C', 'image'], ['example-b', 'A', 'video'], ['example-a', 'B', 'image']]) {
      const file = name + (kind === 'image' ? '.png' : '.mp4');
      const dest = path.join(dataDir, 'renders', file);
      if (kind === 'image') await fs.writeFile(dest, makePng(128, 128));
      else await fs.copyFile(clipFile, dest);
      const createdAt = new Date(Date.parse(when) - renders.length * 1000).toISOString();
      renders.push({ id: name, modelName: name, brain, files: [{ file, kind }], createdAt });
    }
    all.push({ id: 'viewer-test', createdAt: when, modelId: 'krea2-raw', modelName: 'Krea 2 RAW', modelKind: 'image', theme: 'Example viewer', variations: [{ versions: [{ text: '', createdAt: when }], renders }] });
    await fs.writeFile(file, JSON.stringify(all));
    await js('localStorage.clear()');
    await goto(`${APP}/#gallery`);
    await waitFor(`!!document.querySelector('.reel-cell[data-file="example-a.png"]')`, 'sample renders');
    await type('#reelFind', 'Example viewer');
    await choose('#reelSort', 'newest');
    await click('#reelSortModel');
    eq(await value('#reelSort'), 'model', 'shortcut selects model ordering');
    eq(await js('[...document.querySelectorAll("#reelGrid .rt-model")].map(t => t.textContent).join()'), 'example-a,example-b,example-z', 'uses render model, even when all prompts share one model');
    await click('#reelGrid .rtile');
    await press('ArrowRight');
    await press('Escape');
    const seen = '#reelGrid .seen .rtile';
    eq(await js(`document.querySelector('${seen}').closest('.reel-cell').dataset.file`), 'example-b.mp4', 'marks the last browsed video');
    eq(await js(`getComputedStyle(document.querySelector('${seen}'), '::before').content`), '"Last viewed"', 'label on the tile');
    await click('#reelSortModel');
    eq(await value('#reelSort'), 'newest', 'second click restores the previous order');
    await click('.tabs [data-view="create"]');
    await click('#tabRenders');
    assert(await visible(seen), 'still marked on Create');
    await choose('#reelSort', 'brain');
    eq(await js('document.querySelector("#reelGrid .rt-model").textContent'), 'example-b', 'can group by the writing model too');
    await click('#reelGrid .reel-cell:nth-child(2) .rtile');
    await press('Escape');
    eq(await count(seen), 1, 'only the last image retains the marker');
    await viewport(390, 844, true);
    await click('.tabs [data-view="gallery"]');
    assert(await js('document.documentElement.scrollWidth <= innerWidth + 1'), 'Library fits a phone');
    await shot('library-mobile');
    await viewport(1440, 900);
    // Go backwards from the first result to the last one before its page of thumbnails exists.
    for (let i = 0; i < 65; i++) renders.push({ ...renders[0], id: 'more-' + i });
    await fs.writeFile(file, JSON.stringify(all));
    await goto(`${APP}/#gallery`);
    await type('#reelFind', 'Example viewer');
    eq(await count('#reelGrid .reel-cell'), 60, 'only the first page has been drawn');
    await click('#reelGrid .rtile');
    await press('ArrowLeft');
    await press('Escape');
    eq(await count('#reelGrid .reel-cell:last-child.seen'), 1, 'the viewer brings in the last page');
    assert(await js('document.activeElement.matches(".seen .rtile") && document.activeElement.getBoundingClientRect().bottom <= innerHeight'), 'the last viewed file is in sight and focused');
  });

  await test('add an image: drop a file or a dragged picture on the box itself, anywhere on Create, or on a folded step 3', async () => {
    await goto(`${APP}/#create`);
    await js('document.querySelector(\'.model-card[data-id="krea2-raw"]\').click()');
    if (await visible('#imageClear')) await click('#imageClear');
    await openPanel('create-image');
    const file = path.join(tmp, 'dropped.png');
    await fs.writeFile(file, makePng(96, 64));
    // Like a hand: it holds the picture over the place until the page shows it (the browser keeps saying where it is),
    // finding the place again if the page moved, then lets go.
    const at = sel => js(`(() => { const el = document.querySelector(${q(sel)}); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const drag = (type, p, data) => cdp.send('Input.dispatchDragEvent', { type, x: p.x, y: p.y, data: { items: [], dragOperationsMask: 1, ...data } });
    const hold = async (sel, data, expr, label) => {
      await drag('dragEnter', await at(sel), data);
      for (let i = 0; ; i++) {
        if (i && i % 15 === 0) await drag('dragEnter', await at(sel), data); // (an enter right after the last drop can get lost)
        await drag('dragOver', await at(sel), data);
        if (await js(expr)) return;
        if (i > 60) throw new Error(`held over ${sel}: ${label}`);
        await sleep(50);
      }
    };
    const letGo = async (sel, data) => { const p = await at(sel); await drag('dragOver', p, data); await drag('drop', p, data); };
    const lit = 'document.querySelector("#dropzone").classList.contains("drag") && document.querySelector("#dropOverlay").hidden';
    // Over the box: the box lights up and nothing covers it. Beside it: the big sign.
    const files = { files: [file] };
    await hold('#dropzone', files, lit, 'the box says it takes it');
    await shot('drop-on-box');
    await letGo('#dropzone', files);
    await waitFor('!document.querySelector("#dropzone .dz-preview").hidden', 'the picture is in the box');
    assert(!(await js('document.querySelector("#dropzone").classList.contains("drag")')), 'and the light is off');
    await click('#imageClear');
    await hold('#theme', files, '!document.querySelector("#dropOverlay").hidden', 'elsewhere on Create the big sign shows');
    await letGo('#theme', files);
    await waitFor('!document.querySelector("#dropzone .dz-preview").hidden && document.querySelector("#dropOverlay").hidden', 'dropped elsewhere: same box');
    await click('#imageClear');
    // A folded step opens as the picture comes over it.
    await js('(() => { const el = document.querySelector(\'[data-panel="create-image"]\'); if (!el.classList.contains("collapsed")) el._btn.click(); })()');
    await hold('[data-panel="create-image"] .panel-toggle', files, '!document.querySelector(\'[data-panel="create-image"]\').classList.contains("collapsed")', 'step 3 opens');
    await letGo('[data-panel="create-image"] .panel-toggle', files);
    await waitFor('!document.querySelector("#dropzone .dz-preview").hidden', 'and took it');
    await click('#imageClear');
    // A picture dragged from another Prompt Maker window comes as its address; one from a website can't be fetched.
    await fs.writeFile(path.join(dataDir, 'renders', 'drag-me.png'), makePng(128, 128));
    const link = url => ({ items: [{ mimeType: 'text/uri-list', data: url }] });
    await hold('#dropzone', link(`${APP}/renders/drag-me.png`), lit, 'a picture by its address');
    await letGo('#dropzone', link(`${APP}/renders/drag-me.png`));
    await waitFor('!document.querySelector("#dropzone .dz-preview").hidden', 'a render dragged by its address lands in the box');
    await click('#imageClear');
    await hold('#dropzone', link('https://example.com/cat.png'), lit, 'a website\'s picture');
    await letGo('#dropzone', link('https://example.com/cat.png'));
    await toastText('Copy image');
    assert(await js('document.querySelector("#dropzone .dz-preview").hidden'), 'a website\'s picture isn\'t fetched');
  });

  await test('Library: pick one or more models to show', async () => {
    const file = path.join(dataDir, 'history.json');
    const all = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '[]'));
    const when = '2026-02-02T10:00:00.000Z';
    for (const [modelId, modelName] of [['krea2-raw', 'Krea 2 RAW'], ['ltx-2-3', 'LTX 2.3'], ['z-image-turbo', 'Z-Image Turbo']]) {
      await fs.writeFile(path.join(dataDir, 'renders', `pick-${modelId}.png`), makePng(96, 96));
      all.push({ id: `pick-${modelId}`, createdAt: when, modelId, modelName, modelKind: 'image', theme: 'Example picking', variations: [{ versions: [{ text: '', createdAt: when }], renders: [{ id: `pick-${modelId}`, modelId, modelName, files: [{ file: `pick-${modelId}.png`, kind: 'image' }], createdAt: when }] }] });
    }
    await fs.writeFile(file, JSON.stringify(all));
    await goto(`${APP}/#gallery`);
    await type('#reelFind', 'Example picking');
    await choose('#reelSort', 'newest');
    const shown = () => js('[...document.querySelectorAll("#reelGrid .reel-cell")].map(c => c.dataset.file.slice(5, -4)).sort().join()');
    const chip = id => `#reelModels button[data-model="${id}"]`;
    await waitFor('document.querySelectorAll("#reelGrid .reel-cell").length === 3', 'three models\' renders');
    assert(!(await visible('#reelModels')), 'no row of models until it is asked for');
    await click('#reelSortModel');
    assert(await visible(chip('ltx-2-3')), 'Sort by model brings the models');
    eq(await js(`document.querySelector('${chip('')}').getAttribute('aria-pressed')`), 'true', 'all of them at first');
    await click(chip('ltx-2-3'));
    eq(await shown(), 'ltx-2-3', 'one model');
    await click(chip('krea2-raw'));
    eq(await shown(), 'krea2-raw,ltx-2-3', 'and a second one');
    await shot('library-models');
    await click(chip('ltx-2-3'));
    eq(await shown(), 'krea2-raw', 'each is its own switch');
    await click(chip('z-image-turbo'));
    await click('#reelSortModel');
    assert(await visible(chip('z-image-turbo')), 'the row stays while a model is picked');
    eq(await shown(), 'krea2-raw,z-image-turbo', 'in any order');
    await click(chip(''));
    eq(await shown(), 'krea2-raw,ltx-2-3,z-image-turbo', 'All models lets go');
  });

  await test('Create: a batch is turned off beside the Create button, and back on', async () => {
    await fetch(`${APP}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batches: [{ id: 'off-test', name: 'Off test', count: 4, mode: 'same' }] }) });
    const post = (url, body) => fetch(APP + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    const prep = await post('/api/workflows/prepare', { json: withLora, name: 'Batch example' });
    const flow = await post('/api/workflows', { ...prep, modelId: 'krea2-raw', name: 'Batch example' });
    await js(`localStorage.setItem('pm.wf.krea2-raw', ${q(JSON.stringify(flow.id))})`);
    await goto(`${APP}/#create`);
    await js('document.querySelector(\'.model-card[data-id="krea2-raw"]\').click()');
    await waitFor('!document.querySelector("#batchBox").hidden && !!document.querySelector(\'#batchPick option[value="off-test"]\')', 'the workflow and the batch are there');
    await choose('#batchPick', 'off-test');
    await waitFor('!document.querySelector("#batchOff").hidden', 'the batch is on');
    const label = await text('#genLabel');
    eq(await text('#batchOff'), '✕ Turn off the batch', 'the way out is by the button');
    await shot('batch-off');
    await click('#batchOff');
    eq(await value('#batchPick'), '', 'no batch any more');
    assert(!(await visible('#batchOff')) && (await text('#genLabel')) !== label, 'the button makes the takes again');
    await click('#toast button');
    eq(await value('#batchPick'), 'off-test', 'the toast turns it back on');
    await click('#batchOff');
    eq((await (await fetch(`${APP}/api/settings`)).json()).batches.length, 1, 'the batch stays saved');
  });

  await test('the model you used last is there next time, also in a window that forgot everything', async () => {
    await js('document.querySelector(\'.model-card[data-id="ltx-2-3"]\').click()');
    await waitFor('fetch("/api/settings").then(r => r.json()).then(s => s.lastModel?.modelId === "ltx-2-3")', 'kept in the data folder');
    await js('localStorage.clear(); sessionStorage.clear()');
    await goto(`${APP}/#create`);
    eq(await js('document.querySelector(".model-card.active")?.dataset.id'), 'ltx-2-3', 'the same model after the window lost its storage');
    // Storage put back from before the last pick (🗑 Delete everything does that) doesn't bring the older model back.
    await js('localStorage.setItem("pm.modelId", JSON.stringify("krea2-raw")); localStorage.setItem("pm.lastModel", JSON.stringify({ modelId: "krea2-raw", workflowId: "", at: 1 }))');
    await goto(`${APP}/#create`);
    eq(await js('document.querySelector(".model-card.active")?.dataset.id'), 'ltx-2-3', 'the newer pick wins');
    await js('document.querySelector(\'.model-card[data-id="krea2-raw"]\').click()');
    await waitFor('fetch("/api/settings").then(r => r.json()).then(s => s.lastModel?.modelId === "krea2-raw")', 'a new pick is kept');
  });

  await test('queue: a tweak and a prompt in line keep their Brain and prompt sets, whatever is picked meanwhile', async () => {
    const history = async () => JSON.parse(await fs.readFile(path.join(dataDir, 'history.json'), 'utf8'));
    const put = body => js(`fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: ${q(JSON.stringify(body))} }).then(r => r.json())`);
    const set = { id: 'kept-set', name: 'Kept set', examples: ['KEPTEXAMPLE a blue box.'] };
    await put({ promptSets: [{ ...set, enabled: true }], llmModel: 'mock/vision-8b' });
    await goto(`${APP}/#create`);
    await js('document.querySelector(\'.model-card[data-id="krea2-raw"]\').click()');
    if (await visible('#batchOff')) await click('#batchOff');
    await click('#varSeg button[data-value="1"]');
    await type('#theme', 'a first take to tweak');
    await click('#generateBtn');
    await genDone();
    await type('#theme', 'SLOWTEST keeps it busy');
    await click('#generateBtn');
    await waitFor('document.querySelector("#generateBtn").classList.contains("cooking")', 'cooking');
    await choose('#llmSelect', 'mock/fresh');
    await type('#theme', 'lined up with the set');
    await click('#generateBtn');
    await waitFor('document.querySelectorAll("#lineList li").length === 1', 'in line');
    // Then the set goes and another Brain comes, for whatever is made next.
    await put({ promptSets: [{ ...set, enabled: false }] });
    await choose('#llmSelect', 'mock/fable');
    await waitFor('document.querySelector("#lineBox").hidden', 'the line runs dry', 60000);
    await genDone();
    const asked = mock.log.filter(c => JSON.stringify(c.messages).includes('lined up with the set'));
    assert(asked.length && asked.every(c => c.model === 'mock/fresh'), `the Brain at the click wrote it: ${asked.map(c => c.model)}`);
    assert(JSON.stringify(asked[0].messages).includes('KEPTEXAMPLE'), 'with the prompt set ticked at the click');
    // A tweak lined up under one Brain is written by it, though another is picked before it runs.
    await choose('#llmSelect', 'mock/vision-8b');
    await type('#theme', 'SLOWTEST once more');
    await click('#generateBtn');
    await waitFor('document.querySelector("#generateBtn").classList.contains("cooking") && !!document.querySelector("#resultsList .take .refine input")', 'cooking again');
    await choose('#llmSelect', 'mock/fresh');
    await js(`(() => { const f = document.querySelector('#resultsList .take .refine'); f.querySelector('input').value = 'QUEUEDTWEAK warmer light'; f.requestSubmit(); })()`);
    await toastText('Mock Fresh 3B');
    await choose('#llmSelect', 'mock/fable');
    await waitFor('!document.querySelector("#resultsList .lined-up")', 'the tweak runs', 60000);
    await genDone();
    const tweak = mock.log.filter(c => JSON.stringify(c.messages).includes('QUEUEDTWEAK'));
    assert(tweak.length && tweak.every(c => c.model === 'mock/fresh'), `the tweak kept its Brain: ${tweak.map(c => c.model)}`);
    assert((await history())[0].theme === 'SLOWTEST once more', 'on its own take');
    await put({ promptSets: [] });
    await choose('#llmSelect', 'mock/vision-8b');
  });

  await test('assistant: loads the picked Brain with enough room, says why when it can\'t, and goes on after a picture', async () => {
    const idle = () => waitFor('document.querySelector("#asStop").hidden', 'assistant done', 40000);
    const last = () => js('[...document.querySelectorAll("#asLog .as-msg, #asLog .as-act")].at(-1)?.textContent || ""');
    const ask = async words => { await type('#asInput', words); await press('Enter'); await idle(); };
    if (await js('document.querySelector("#assistant").hidden')) await click('#askBtn');
    await click('#asClear');
    await click('#asClear');
    // Another Brain is in memory, and the picked one was loaded with too little before.
    await fetch(`${APP}/api/lmstudio/room`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'mock/tiny-room', contextLength: 7000 }) });
    await fetch(`${APP}/api/brains`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'mock/tiny-room', contextLength: null }) });
    await choose('#llmSelect', 'mock/tiny-room');
    await ask('hello there');
    eq(mock.log.at(-1).model, 'mock/tiny-room', 'the picked Brain answers');
    eq(mock.loadedKeys().join(), 'mock/tiny-room', 'alone in memory');
    assert(mock.roomOf('mock/tiny-room') >= 32768, `with room for the assistant: ${mock.roomOf('mock/tiny-room')}`);
    // It doesn't load: no silence, and no answer from the Brain that was there.
    mock.failLoad('mock/fresh');
    await choose('#llmSelect', 'mock/fresh');
    const calls = mock.log.length;
    await ask('are you there?');
    assert((await last()).includes("couldn't load Mock Fresh 3B"), `the chat says so: ${await last()}`);
    eq(mock.log.length, calls, 'and nothing else answered');
    mock.failLoad('mock/fresh', false);
    // A picture earlier in the chat doesn't stop a Brain that can't see.
    await choose('#llmSelect', 'mock/vision-8b');
    await js(`(async () => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64; c.getContext('2d').fillRect(0, 0, 64, 64);
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      const dt = new DataTransfer(); dt.items.add(new File([blob], 'pasted.png', { type: 'image/png' }));
      document.querySelector('#asInput').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    })()`);
    await waitFor('document.querySelectorAll("#asAttach img").length === 1', 'the picture is attached');
    await ask('what is this?');
    await choose('#llmSelect', 'mock/fresh');
    await ask('and now?');
    eq(mock.log.at(-1).model, 'mock/fresh', 'the text-only Brain answers');
    assert(!JSON.stringify(mock.log.at(-1).messages).includes('image_url'), 'without being sent the picture');
    await click('#asClear');
    await click('#asClear');
    await click('#asClose').catch(() => {});
    await choose('#llmSelect', 'mock/vision-8b');
  });

  await test('save to: two renders, a new folder and another copy of each', async () => {
    assert(appEnv.HOME.startsWith(tmp + path.sep), 'the chooser uses only the temporary home');
    const pictures = path.join(appEnv.HOME, 'Pictures');
    const dir = path.join(pictures, 'Clients');
    await fs.mkdir(pictures, { recursive: true });
    const inputs = [
      { file: 'save-a_0.png', name: 'Blue sky.png', bytes: makePng(68, 84) },
      clip ? { file: 'save-b_0.mp4', name: 'Lake.mp4', bytes: clip } : { file: 'save-b_0.png', name: 'Lake.png', bytes: makePng(105, 64) },
    ];
    const createdAt = new Date().toISOString();
    const renders = inputs.map(({ file, name }) => ({ id: file.split('_')[0], createdAt, files: [{ file, name, kind: file.endsWith('.mp4') ? 'video' : 'image' }] }));
    for (const f of inputs) await fs.writeFile(path.join(dataDir, 'renders', f.file), f.bytes);
    const history = path.join(dataDir, 'history.json');
    const before = await fs.readFile(history, 'utf8').catch(() => '[]');
    const seedGallery = items => fs.writeFile(history, JSON.stringify([{ id: 'save-test', createdAt, modelId: 'krea2-raw', modelName: 'Krea 2 RAW', modelKind: 'image', theme: 'Landscapes',
      variations: [{ versions: [{ text: '', createdAt }], renders: items }] }]));
    await seedGallery(renders);
    try {
      await js('localStorage.clear()');
      await goto(APP + '/#gallery');
      await waitFor('document.querySelectorAll("#reelGrid .reel-cell").length === 2', 'both sample renders');
      await click('#reelSelect');
      for (const f of inputs) await click(`#reelGrid [data-file="${f.file}"] .rtile`);
      const here = name => waitFor(`document.querySelector("#saveToDestination").textContent === ${q(name)} && !document.querySelector("#saveToHere").disabled`, name);
      const clients = path.join('~', 'Pictures', 'Clients');
      await click('#reelSelSave');
      await here(path.join('~', 'Pictures'));
      eq(await text('#saveToHere'), 'Save 2 here', 'number of files');
      await click('#saveToNew');
      await viewport(390, 844, true);
      assert(await js('document.querySelector("#saveToDialog").scrollWidth <= document.querySelector("#saveToDialog").clientWidth'), 'folder form fits a narrow screen');
      await viewport(1440, 900);
      await type('#saveToName', 'Clients');
      await press('Enter');
      await here(clients);
      await click('#saveToHere');
      await toastText('2 saved to ' + clients);
      // ComfyUI's own output folder is refused (a delete in the Library clears its copies there); the chooser says why.
      const comfyOwn = await js(`fetch('/api/save-to/list', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dir: ${q(path.join(comfyRoot, 'output'))} }) }).then(async r => r.status + ' ' + (await r.json()).error)`);
      assert(comfyOwn.startsWith('403 ') && comfyOwn.includes('ComfyUI keeps its own pictures'), `ComfyUI's output folder is not offered: ${comfyOwn}`);
      assert(!(await visible('#saveToDialog')), 'closed after copying');
      eq((await fs.readdir(dir)).length, 2, 'two separate files');
      for (const f of inputs) {
        const file = path.join(dir, f.name);
        assert((await fs.readFile(file)).equals(f.bytes), 'same bytes under ' + f.name);
        await fs.writeFile(file, 'edits to keep');
      }
      await click('#reelSelSave');
      await here(clients);
      await click('#saveToPath button:nth-last-child(2)');
      await here(path.join('~', 'Pictures'));
      await press('ArrowDown');
      await press('Enter');
      await here(clients);
      await click('#saveToHere');
      await waitFor('!document.querySelector("#saveToDialog").open', 'second save finished');
      eq((await fs.readdir(dir)).length, 4, 'both pairs kept');
      for (const f of inputs) {
        eq(await fs.readFile(path.join(dir, f.name), 'utf8'), 'edits to keep', 'never overwrites');
        assert((await fs.readFile(path.join(dir, path.parse(f.name).name + ' (2)' + path.extname(f.name)))).equals(f.bytes), 'numbered copy');
      }
      // Hold a progress stream open so even a fast drive leaves time to cancel.
      // The last file finishes after Cancel; its result must still be counted.
      for (const escape of [false, true]) {
        await click('#reelSelSave');
        await here(clients);
        await js(`(() => {
          const original = window.fetch;
          let send, finish;
          window.fetch = async (url, init) => {
            if (url === '/api/save-to' && init?.method === 'POST') {
              return new Response(new ReadableStream({ start(c) {
                send = event => c.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\\n'));
                finish = () => c.close();
                send({type: 'start', runId: 'slow-copy'});
              }}));
            }
            if (url === '/api/runs/slow-copy/cancel' && init?.method === 'POST') {
              window.fetch = original;
              send({index: 0, name: 'saved.png'});
              send({done: true, saved: 1, target: {shown: ${q(clients)}}});
              finish();
              return Response.json({ok: true});
            }
            return original(url, init);
          };
        })()`);
        await click('#saveToHere');
        if (escape) await press('Escape');
        else await click('#saveToClose');
        await waitFor('!document.querySelector("#saveToDialog").open', 'cancel finished');
        await toastText('Saved 1 of 2 to ' + clients);
      }
      await click('#reelSelSave');
      await here(clients);
      const original = path.join(dataDir, 'renders', inputs[0].file);
      await fs.unlink(original);
      await click('#saveToHere');
      assert((await toastText('1 saved to ' + clients)).includes(inputs[0].name), 'the toast names the missing file');
      await fs.writeFile(original, inputs[0].bytes);
      // Remove the destination after selection so the real POST returns a 404 before streaming.
      await click('#reelSelSave');
      await here(clients);
      await fs.rename(dir, dir + '-away');
      await click('#saveToHere');
      const refused = await toastText('Couldn’t save 2 files');
      assert(refused.includes('folder is gone') && inputs.every(f => refused.includes(f.name)), 'refusal accounts for both files');
      await click('#reelSelSave');
      await here(path.join('~', 'Pictures'));
      assert(!(await text('#saveToPlaces')).includes('Last folder'), 'unavailable folder hidden');
      await press('Escape');
      await fs.rename(dir + '-away', dir);
      await click('#reelSelect');
      await click('#reelGrid [data-file="save-a_0.png"] .rtile');
      await click('[data-lb="save"]');
      await here(clients);
      await press('Escape');
      assert(!(await visible('#saveToDialog')) && await visible('#lightbox'), 'Escape returns to the viewer');
      await press('Escape');
      if (clip) {
        await goto(APP + '/#video-editor');
        await waitFor('!!document.querySelector("#veLibrary [data-add]")', 'video ready');
        await click('#veLibrary [data-add]');
        await waitFor('!document.querySelector("#veSave").disabled', 'can make a film');
        await click('#veSave');
        await waitFor('!document.querySelector("#veResult").hidden', 'film made', 30000);
        const film = await js('document.querySelector("#veDownload").download');
        await click('#veSaveTo');
        await here(clients);
        await click('#saveToHere');
        await waitFor('!document.querySelector("#saveToDialog").open', 'film copied');
        const made = (await (await fetch(APP + '/api/history')).json())[0].variations[0].renders[0].files[0];
        const output = path.join(dataDir, 'renders', made.file);
        assert((await fs.readFile(path.join(dir, film))).equals(await fs.readFile(output)), 'finished video copied under the download name');
        console.log('    (checked a picture, video and finished film)');
      } else console.log('    (no ffmpeg, checked two pictures)');
      // Simulate a full drive without filling the test machine's disk.
      const batch = Array.from({ length: 50 }, (_, i) => ({ file: `batch_${i}.png`, name: `Frame ${i}.png`, kind: 'image' }));
      inputs.push(...batch);
      for (const f of batch) await fs.copyFile(original, path.join(dataDir, 'renders', f.file));
      await seedGallery([{ id: 'batch', createdAt, files: batch }]);
      await goto(APP + '/#gallery');
      await waitFor('document.querySelectorAll("#reelGrid .reel-cell").length === 50', 'full batch');
      await click('#reelSelectAll');
      await click('#reelSelSave');
      await here(clients);
      eq(await text('#saveToHere'), 'Save 50 here', 'full selection');
      await js(`(() => {
        const original = window.fetch;
        window.fetch = async (url, init) => {
          if (url !== '/api/save-to' || init?.method !== 'POST') return original(url, init);
          window.fetch = original;
          const events = JSON.parse(init.body).files.map((_, index) => ({index, error: 'No space left.'}));
          events.push({done: true, saved: 0});
          return new Response(events.map(e => JSON.stringify(e) + '\\n').join(''));
        };
      })()`);
      await click('#saveToHere');
      const full = await toastText('Couldn’t save 50 files');
      eq(full.match(/Frame \d+\.png/g)?.length, 3, 'only three names');
      assert(full.includes('Frame 0.png, Frame 1.png, Frame 2.png'), 'first failures shown');
      eq(full.split('No space left.').length, 2, 'reason appears once');
      await goto(APP + '/#settings');
      await click('[data-settings-tab="updates"]');
      eq(await text('#saveToLast'), clients, 'remembered after reload');
      assert(!('saveToFolder' in await (await fetch(APP + '/api/settings')).json()), 'general settings never reveal the path');
      await fs.rename(dir, dir + '-away');
      await reloadPage();
      const offline = await text('#saveToLast');
      assert(offline.includes('unavailable') && !offline.includes(clients), 'Forget remains available without showing the missing path');
      await click('#saveToForget');
      await waitFor('document.querySelector("#saveToSetting").hidden', 'forgotten');
      await fs.rename(dir + '-away', dir);
      eq((await (await fetch(APP + '/api/save-to')).json()).last, null, 'forgotten on disk too');

      // Simulate the local-only route refusing a different device.
      const remote = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
        const realFetch = window.fetch;
        window.fetch = (url, init) => url === '/api/save-to'
          ? Promise.resolve(Response.json({ error: 'Only on this computer.' }, { status: 403 }))
          : realFetch(url, init);
      ` });
      try {
        await goto(APP + '/#gallery');
        await waitFor('!!document.querySelector("#reelGrid .rtile")', 'Library on another device');
        await click('#reelSelect');
        await click('#reelGrid .rtile');
        assert(await visible('#reelSelDownload') && !(await visible('#reelSelSave')), 'only Download on another device');
        assert(await js('document.querySelector("#veSaveTo").hidden'), 'hidden in the editor too');
        await click('#reelSelect');
        await click('#reelGrid .rtile');
        assert(await visible('#lightbox') && !(await visible('[data-lb="save"]')), 'hidden in the viewer too');
      } finally { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', remote); }
    } finally {
      await fs.writeFile(history, before);
      for (const f of inputs) await fs.rm(path.join(dataDir, 'renders', f.file), { force: true });
    }
  });

  await test('Sketch tab draws, saves and sends the same bounded PNG to Create and another picture slot', async () => {
    const before = problems.length;
    const post = (url, body) => fetch(APP + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    const prep = await post('/api/workflows/prepare', { json: JSON.parse(await fs.readFile(twoPicFile, 'utf8')), name: 'Sketch inputs' });
    const flow = await post('/api/workflows', { ...prep, modelId: 'krea2-raw' });
    assert(flow.id, 'two picture slots ready');
    await goto(`${APP}/#create`);
    await click('.model-card[data-id="krea2-raw"]');
    await waitFor(`document.querySelector('#wfpSelect option[value="${flow.id}"]')`, 'workflow loaded');
    await choose('#wfpSelect', flow.id);
    await waitFor('document.querySelector("#extraSlots .xslot")', 'extra slot ready');
    const open = async () => {
      await click('.tabs [data-view="sketch"]');
      await waitFor('document.querySelector("#skCanvas").offsetWidth', 'paper ready');
    };
    const saved = async () => {
      await waitFor('document.querySelector("#skStatus").textContent === "Saved"', 'sketch saved');
      const book = await fetch(APP + '/api/sketches').then(r => r.json());
      return book.pages[book.current].items;
    };
    const paper = (x, y) => js(`(() => {
      const c = document.querySelector('#skCanvas'), r = c.getBoundingClientRect();
      return { x: r.left + r.width * ${x} / c.width, y: r.top + r.height * ${y} / c.height };
    })()`);
    const drag = async (from, to) => {
      for (const [type, pos] of [['mousePressed', from], ['mouseMoved', to], ['mouseReleased', to]]) {
        await cdp.send('Input.dispatchMouseEvent', { type, ...pos, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
      }
      await sleep(50);
    };
    await open();
    await choose('#skFrame', 'landscape');
    await js('document.querySelector("#skCanvas").focus()');
    await press('r'); // the rectangle, without adding one
    await click('#view-sketch [data-fill="true"]');
    const start = await locate('#view-sketch [data-tool="rectangle"]');
    await drag(start, await paper(300, 240));
    let marks = await saved();
    eq(marks.length, 1, 'drag makes just one rectangle');
    eq(marks[0].kind, 'rectangle', 'shape dropped');
    await drag(await paper(300, 240), await paper(400, 300));
    await drag(await paper(520, 382), await paper(610, 440));
    marks = await saved();
    assert(marks[0].w > 315 && marks[0].x > 270, 'moved and stretched the rectangle');
    await click('#skEdit');
    await type('#skWords', 'Window');
    await click('#skOK');
    eq((await saved())[0].label, 'Window', 'label attached');
    await click('#view-sketch [data-tool="pen"]');
    await drag(await paper(220, 610), await paper(810, 610));
    await click('#view-sketch [data-tool="text"]');
    await drag(await paper(780, 145), await paper(780, 145));
    await type('#skWords', 'Sky');
    await press('Enter');
    eq((await saved()).map(m => m.kind).join(), 'rectangle,pen,text', 'freehand and text');
    await click('#view-sketch [data-tool="arrow"]');
    await press('ArrowUp');
    assert((await saved()).at(-1).y < 384, 'click to place and keyboard to move');
    await press('Delete');
    eq((await saved()).length, 3, 'keyboard delete');
    await click('#skUndo');
    eq((await saved()).length, 4, 'undo');
    await click('#skRedo');
    await click('#skCopy');
    await click('#skClear');
    await click('#skCancel');
    eq((await saved()).length, 3, 'cancel keeps the drawing');
    await click('#skClear');
    await click('#skOK');
    eq((await saved()).length, 0, 'clear the copy');
    await click('#skRemove');
    await click('#skOK');
    eq((await saved()).length, 3, 'original intact');
    await restartApp();
    await goto(`${APP}/#sketch`);
    await waitFor('document.querySelector("#skCanvas").offsetWidth', 'drawing restored');
    eq(await value('#skFrame'), 'landscape', 'frame survived restart');
    assert(await visible('#skSlot'), 'slots follow the workflow loaded after Sketch');
    eq(await value('#skSlot'), '0', 'first picture by default');
    // Settings → Downloads: another folder, and no asking. The download then goes straight there.
    const downloads = path.join(appEnv.HOME, 'Sketch downloads');
    await fs.mkdir(downloads);
    await goto(APP + '/#settings');
    await click('[data-settings-tab="updates"]');
    await waitFor('!document.querySelector("#downloadsCard").hidden', 'the Downloads settings');
    assert(await js('document.querySelector("#downloadAsk").checked'), 'asks unless told not to');
    await click('#downloadChange');
    await waitFor('document.querySelector("#saveToFolders button")', 'folders');
    eq(await text('#saveToHere'), 'Use this folder', 'picks a folder, saves nothing');
    await js('[...document.querySelectorAll("#saveToPlaces button")].find(b => b.textContent.includes("Home")).click()');
    await waitFor('[...document.querySelectorAll("#saveToFolders button")].some(b => b.textContent.includes("Sketch downloads"))', 'the home folder');
    await js('[...document.querySelectorAll("#saveToFolders button")].find(b => b.textContent.includes("Sketch downloads")).click()');
    await waitFor(`document.querySelector("#saveToDestination").textContent.endsWith("Sketch downloads") && !document.querySelector("#saveToHere").disabled`, 'in it');
    await click('#saveToHere');
    await waitFor('document.querySelector("#downloadFolder").textContent.endsWith("Sketch downloads")', 'the new folder');
    await click('#downloadAsk');
    await toastText('Downloads go straight to');
    await goto(`${APP}/#sketch`);
    await waitFor('document.querySelector("#skCanvas").offsetWidth', 'Sketch again');
    await click('#skDownload');
    await toastText('1 saved to ' + path.join('~', 'Sketch downloads'));
    assert(!(await visible('#saveToDialog')), 'no asking');
    assert(await fileExists(path.join(downloads, 'sketch-1.png')), 'the PNG is there');
    await fetch(APP + '/api/save-to/downloads', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"ask":true,"dir":null}' });
    await click('#skUse');
    await waitFor('document.querySelector("#view-create.active #imagePreview")?.naturalWidth === 1024', 'Create has the sketch');
    assert(await visible('#imagePreview'), 'picture is visible on Create');
    const src = await js('document.querySelector("#imagePreview").src');
    assert(src.endsWith('.png'), 'stored as PNG');
    const downloaded = await fs.readFile(path.join(downloads, 'sketch-1.png'));
    assert(downloaded.equals(Buffer.from(await (await fetch(src)).arrayBuffer())), 'Download and Create have identical bytes');
    const png = await js(`(async () => {
      const bitmap = await createImageBitmap(await (await fetch(${q(src)})).blob());
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const pixel = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].join();
      return [bitmap.width, bitmap.height, pixel(0, 0), pixel(315, 260), pixel(440, 610)];
    })()`);
    eq(png.join(), '1024,768,255,255,255,255,32,39,49,255,32,39,49,255', 'PNG size, white corner, filled rectangle and pen stroke');
    await choose('#wfpSelect', flow.id);
    await open();
    assert(await visible('#skSlot'), 'slot chooser for multiple inputs');
    await choose('#skSlot', '1');
    await click('#view-sketch [data-tool="ellipse"]');
    await click('#skUse');
    await waitFor('document.querySelector("#view-create.active #extraSlots img")?.naturalWidth === 1024', 'extra slot received the sketch');
    eq(await js('document.querySelector("#imagePreview").src'), src, 'first picture kept');
    assert(await js('document.querySelector("#extraSlots img").src !== document.querySelector("#imagePreview").src'), 'second picture is different');
    await viewport(390, 844, true);
    await open();
    assert(await js('document.documentElement.scrollWidth <= innerWidth && document.querySelector("#skCanvas").offsetWidth >= 240'), 'paper fits a phone');
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    try {
      await click('#skNew');
      await choose('#skFrame', 'portrait');
      await locate('#skCanvas');
      const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      await touch('touchStart', await paper(100, 200));
      await touch('touchMove', await paper(400, 500));
      await touch('touchEnd');
      await waitFor('!document.querySelector("#skUse").disabled', 'finger stroke');
      eq((await saved())[0].kind, 'pen', 'touch draws on the paper');
      await click('#view-sketch [data-tool="select"]');
      await press('Tab');
      await press('Delete');
      eq((await saved()).length, 0, 'a stroke can be selected and deleted');
      await js('document.querySelector("#skCanvas").scrollIntoView({ block: "start" })');
      const triangle = await js(`(() => {
        const button = document.querySelector('#view-sketch [data-tool="triangle"]');
        button.closest('.sk-strip').scrollLeft = 200; // (the tools go on to the right)
        const r = button.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      await touch('touchStart', triangle);
      await touch('touchMove', { ...triangle, y: triangle.y - 60 });
      await touch('touchMove', await paper(30, 700));
      await touch('touchEnd');
      await waitFor('!document.querySelector("#skUse").disabled', 'touch drop');
      const [mark] = await saved();
      assert(mark.kind === 'triangle' && mark.x < 0, 'touch can place a shape across the paper edge');
      await click('#skPages button:first-child');
      eq((await saved()).length, 4, 'open the earlier drawing from its thumbnail');
    } finally {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await viewport(1440, 900);
    }
    assert(problems.length === before, problems.slice(before).join(' / '));
  });

  // The Sketch page with these sketches in it, and the hands to draw on it.
  async function sketching(pages) {
    await goto(APP + '/#help');
    await js('localStorage.removeItem("pm.sketch")');
    const { revision } = await fetch(APP + '/api/sketches').then(r => r.json());
    const put = await fetch(APP + '/api/sketches', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, current: 0, pages }) });
    assert(put.ok, `the sketches are taken: ${put.ok || await put.text()}`);
    await goto(APP + '/#sketch');
    await waitFor('document.querySelector("#skCanvas")?.offsetWidth', 'paper ready');
    const paper = (x, y) => js(`(() => {
      const c = document.querySelector('#skCanvas'), r = c.getBoundingClientRect();
      return { x: r.left + r.width * ${x} / c.width, y: r.top + r.height * ${y} / c.height };
    })()`);
    const mouse = async (type, [x, y, force], more = {}) => cdp.send('Input.dispatchMouseEvent', { type, ...await paper(x, y), button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...(force === undefined ? {} : { pointerType: 'pen', force }), ...more });
    return {
      paper, mouse,
      draw: async (points, more) => {
        await mouse('mousePressed', points[0], more);
        for (const p of points.slice(1)) await mouse('mouseMoved', p, more);
        await mouse('mouseReleased', points.at(-1), more);
        await sleep(40);
      },
      tool: kind => click(`#view-sketch [data-tool="${kind}"]`),
      saved: async () => {
        await waitFor('document.querySelector("#skStatus").textContent.match(/^(Saved|Saves automatically)$/)', 'sketch saved');
        const book = await fetch(APP + '/api/sketches').then(r => r.json());
        return book.pages[book.current];
      },
      pixel: (x, y) => js(`[...document.querySelector('#skCanvas').getContext('2d').getImageData(${x}, ${y}, 1, 1).data].slice(0, 3).join()`),
      // Is what is on the page the same as the same sketch painted in one go?
      exact: () => js(`(async () => {
        const { paint } = await import('/sketch-paint.js'), { pages, current } = await fetch('/api/sketches').then(r => r.json()), shown = document.querySelector('#skCanvas');
        const fresh = paint(document.createElement('canvas'), pages[current], 1), [a, b] = [shown, fresh].map(c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
        let off = 0;
        for (let i = 0; i < a.length; i++) off = Math.max(off, Math.abs(a[i] - b[i]));
        return off;
      })()`),
    };
  }

  await test('Sketch tools: a sketch from before looks exactly the same', async () => {
    const box = { x: 60.5, y: 80, w: 240, h: 164, ink: '#245aca', weight: 9, fill: false, label: '' };
    const limbs = [[.3, .1, .3, .1, .12], [.5, .2, .5, .6, .2], [.5, .6, .3, 1, .08], [.5, .6, .7, 1, .08]];
    const items = [
      { ...box, kind: 'pen', points: [0, 0, .2, .9, .5, .1, .8, 1, 1, .3] }, { ...box, kind: 'pen', x: 20, y: 20, w: 1, h: 1, points: [0, 0] },
      ...['rectangle', 'ellipse', 'triangle'].flatMap((kind, i) => [{ ...box, kind, x: 330 + i * 60, y: 60 + i * 210, label: 'Window' }, { ...box, kind, x: 640, y: 40 + i * 230, fill: true, ink: i ? '#f3b63e' : '#bf3241', label: 'Door', weight: 4 }]),
      { ...box, kind: 'line', y: 300, h: -90 }, { ...box, kind: 'arrow', y: 420, w: -40, x: 200, weight: 18 }, { ...box, kind: 'text', y: 520, h: 80, label: 'Sky' },
      { ...box, kind: 'person', y: 620, w: 160, h: 300, limbs, label: 'Ann' }, { ...box, kind: 'person', x: 300, y: 660, w: 160, h: 300, limbs, fill: true, weight: 4 },
    ];
    const pages = [{ frame: 'square', items }, { frame: 'square', items, view: [2.5, 200.25, 60] }, { frame: 'portrait2', items, view: [.6, -80, -40] }];
    const { exact } = await sketching(pages);
    const old = await fs.readFile(new URL('./sketch-old-paint.js', import.meta.url), 'utf8');
    const off = await js(`(async () => {
      const then = (() => { ${old.replace('export function', 'function')}; return { paint }; })(), now = await import('/sketch-paint.js'), pages = ${JSON.stringify(pages)}, out = [];
      for (const page of pages) for (const scale of [1, 1 / 8]) {
        const [a, b] = [then, now].map(by => { const c = document.createElement('canvas'); by.paint(c, page, scale); return c.getContext('2d').getImageData(0, 0, c.width, c.height); });
        out.push(a.width === b.width && a.height === b.height && a.data.some(n => n < 200) ? a.data.reduce((n, v, i) => Math.max(n, Math.abs(v - b.data[i])), 0) : 'size');
      }
      return out.join();
    })()`);
    eq(off, '0,0,0,0,0,0', 'the biggest difference in any pixel, whole and small, plain and zoomed');
    eq(await exact(), 0, 'and on the page');
  });

  await test('Sketch tools: brushes with pressure, straight lines, the eraser, 120 steps of Undo and Escape', async () => {
    const before = problems.length, { draw, mouse, tool, saved, pixel, exact } = await sketching([{ frame: 'square', items: [] }]);
    const wave = (y, n = 40) => Array.from({ length: n }, (_, i) => [100 + i * 20, y + 40 * Math.sin(i / 5)]);
    for (const [i, kind] of ['pen', 'pencil', 'marker', 'soft'].entries()) { await tool(kind); await draw(wave(150 + i * 200)); }
    let page = await saved();
    eq(page.items.map(o => o.brush).join(), 'pen,pencil,marker,soft', 'four brushes');
    assert(page.items.every(o => typeof o.path === 'string' && o.path.length < 500 && !o.points), 'kept small');
    eq(await exact(), 0, 'what was drawn live is what is kept');
    // The eraser rubs part of them away, on the picked layer only.
    await tool('eraser');
    await draw([[500, 60], [500, 400], [505, 900]]);
    page = await saved();
    eq(page.items.filter(o => o.rubs).length, 4, 'the eraser went over all four');
    eq(await pixel(502, 550), '255,255,255', 'rubbed out');
    assert((await pixel(300, 550 + Math.round(40 * Math.sin(2)))) !== '255,255,255', 'the rest is still there');
    assert(await exact() <= 1, 'the rubbed marks are kept as they look');
    await click('#skUndo');
    eq((await saved()).items.filter(o => o.rubs).length, 0, 'one Undo');
    await click('#view-sketch [data-whole="true"]');
    await draw([[300, 60], [300, 300], [300, 470]]);
    eq((await saved()).items.map(o => o.brush).join(), 'marker,soft', 'whole marks');
    eq(await exact(), 0, 'only they are gone from the picture');
    // Pressure, and Shift for a straight line.
    await tool('pen');
    await draw(Array.from({ length: 30 }, (_, i) => [100 + i * 20, 80, (i + 1) / 30]));
    page = await saved();
    assert(page.items.at(-1).force, 'a pen presses');
    await draw([[100, 960], [400, 975], [800, 985]], { modifiers: 8 });
    page = await saved();
    assert(page.items.at(-1).h <= 1 && !page.items.at(-1).force, 'Shift draws straight, a mouse does not press');
    await press('[');
    assert(await js('Number(document.querySelector("#skWidth input[type=number]").value) < 9'), '[ makes it smaller');
    // Escape in the middle of a line.
    const had = JSON.stringify(page);
    await mouse('mousePressed', [100, 500]);
    await mouse('mouseMoved', [600, 700]);
    await press('Escape');
    await mouse('mouseReleased', [600, 700]);
    eq(JSON.stringify(await saved()), had, 'Escape draws nothing');
    eq(await exact(), 0, 'and leaves nothing on the paper');
    const { length } = page.items;
    for (let i = 0; i < 120; i++) await draw([[20 + i * 8, 20], [24 + i * 8, 24]]);
    eq((await saved()).items.length, length + 120, '120 lines');
    for (let i = 0; i < 120; i++) await press('z', { ctrl: true });
    eq(JSON.stringify((await saved()).items), JSON.stringify(page.items), '120 steps back');
    assert(problems.length === before, problems.slice(before).join(' / '));
  });

  await test('Sketch tools: a soft eraser leaves what it showed, also with a mark between that it never touched', async () => {
    const box = (x, y, ink) => ({ kind: 'rectangle', x, y, w: 300, h: 160, ink, weight: 6, fill: true, label: '' });
    const { draw, tool, saved, exact, pixel } = await sketching([{ frame: 'square', items: [box(100, 100, '#245aca'), box(600, 80, '#bf3241'), box(140, 130, '#245aca')] }]);
    await tool('eraser');
    await js(`(() => { const e = document.querySelector('#skSoft input'); e.value = 80; for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); })()`);
    await draw([[60, 60], [250, 200], [900, 700]]);
    const page = await saved();
    eq(page.items.map(o => (o.rubs ? 1 : 0)).join(), '1,0,1', 'only what it touched');
    assert(await exact() <= 1, `painted as it looked, off by ${await exact()}`);
    eq(await pixel(750, 160), '191,50,65', 'the other mark is whole');
  });

  await test('Sketch tools: fast with thousands of marks', async () => {
    const pen = i => ({ kind: 'pen', ink: '#245aca', weight: 4, fill: false, label: '', x: 20 + (i % 60) * 16, y: 20 + Math.floor(i / 60) * 12, w: 14, h: 10, points: Array.from({ length: 12 }, (_, k) => [k / 11, (k % 3) / 2]).flat() });
    const { draw, tool, saved } = await sketching([{ frame: 'square', items: Array.from({ length: 4800 }, (_, i) => pen(i)) }]);
    await js(`window.__moves = []; const root = document.querySelector('#view-sketch'), was = root.onpointermove; root.onpointermove = e => { const s = performance.now(); was(e); __moves.push(performance.now() - s); }; 1`);
    for (const kind of ['pen', 'soft', 'eraser']) {
      if (kind === 'eraser') eq((await saved()).items.length, 4802, 'two lines more');
      await js('__moves.length = 0');
      await tool(kind);
      await draw(Array.from({ length: 150 }, (_, i) => [100 + i * 5, 500 + 300 * Math.sin(i / 20)]));
      const middle = await js('__moves.toSorted((a, b) => a - b)[__moves.length >> 1]');
      assert(middle < 8, `${kind}: ${middle.toFixed(1)} ms for one move`); // (painting all of them takes hundreds)
    }
    assert((await saved()).items.length < 4802, 'marks with nothing left of them are gone');
  });

  await test('Sketch tools: any colour, the bucket, layers, picking several, groups and turning', async () => {
    const before = problems.length, { draw, tool, saved, pixel, exact } = await sketching([{ frame: 'square', items: [] }]);
    const fields = o => js(`(() => { const [sel, v] = ${JSON.stringify(o)}, e = document.querySelector(sel); e.value = v; for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); })()`);
    await js('document.querySelector("#skCanvas").focus()');
    await press('o');
    await draw([[200, 200], [300, 300], [500, 420]]);
    await fields(['#skColour .sk-code input', '#12ab34']);
    eq((await saved()).items[0].ink, '#12ab34', 'a typed colour goes to the picked mark');
    eq(await count('#skColour .sk-used button'), 1, 'and is offered again');
    await fields(['#skColour .sk-code input', '#ff8800']);
    await click('#skUndo');
    await tool('pour');
    await draw([[350, 300], [350, 300]]);
    let page = await saved();
    eq(page.items.map(o => o.kind).join(), 'fill,ellipse', 'filled, under the line round it');
    eq(await pixel(350, 300), '255,136,0', 'inside');
    eq(await pixel(150, 150), '255,255,255', 'not outside');
    await click('#skColour [data-ink="#245aca"]');
    await draw([[350, 300], [350, 300]]);
    eq((await saved()).items.length, 2, 'filled again: another colour, not another mark');
    eq(await pixel(350, 300), '36,90,202', 'the new colour');
    await tool('dropper');
    await draw([[200, 310], [200, 310]]);
    eq(await js('document.querySelector("#skColour .sk-code input").value.toLowerCase()'), '#12ab34', 'a colour from the paper');
    // A box round both, one group, turned a quarter: one step of Undo each.
    await tool('select');
    await draw([[100, 100], [300, 300], [600, 600]]);
    assert((await text('#skTip')).startsWith('2 marks'), 'both picked');
    await press('g', { ctrl: true });
    const [x, y] = await js(`(() => { const d = document.querySelector('#skSelection i.turn').getBoundingClientRect(), c = document.querySelector('#skCanvas'), r = c.getBoundingClientRect(); return [(d.left + d.width / 2 - r.left) * c.width / r.width, (d.top + d.height / 2 - r.top) * c.height / r.height]; })()`);
    await draw([[x, y], [500, 200], [650, 310]]);
    page = await saved();
    assert(page.items.every(o => o.turn === 90 && o.group === page.items[0].group), 'turned as a group');
    assert(await exact() <= 1, 'painted where they are');
    await press('d', { ctrl: true });
    page = await saved();
    assert(page.items.length === 4 && page.items[2].group === page.items[3].group && page.items[2].group !== page.items[0].group, 'a copy is a group of its own');
    await press('Delete');
    await click('#skUndo');
    await click('#skUndo');
    await click('#skUndo');
    assert((await saved()).items.every(o => !o.turn), 'turned back in one step');
    // Layers.
    await click('#skAddLayer');
    await tool('pen');
    await draw([[100, 800], [500, 850], [900, 800]]);
    page = await saved();
    eq(page.items.at(-1).layer, page.layers[1].id, 'drawn on the new layer');
    await fields(['#skLayerOpacity input', '40']);
    eq((await saved()).layers[1].opacity, .4, 'see-through');
    await click('#skLayers .sk-layer.picked .sk-eye');
    eq(await pixel(500, 837), '255,255,255', 'hidden');
    await draw([[100, 900], [900, 900]]);
    eq((await saved()).items.length, page.items.length, 'nothing is drawn on a hidden layer');
    await click('#skLayers .sk-layer.picked .sk-eye');
    const [grip, low] = await js(`['.sk-layer:first-child .sk-grip', '.sk-layer:last-child'].map(s => { const r = document.querySelector('#skLayers ' + s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * .8 }; })`);
    for (const [type, at] of [['mousePressed', grip], ['mouseMoved', { ...grip, y: grip.y + 20 }], ['mouseMoved', { ...grip, y: low.y }], ['mouseReleased', { ...grip, y: low.y }]]) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    eq((await saved()).layers.map(l => l.name).join(), `${page.layers[1].name},${page.layers[0].name}`, 'dragged under the other');
    await click('#skUndo');
    await click('#skMerge');
    assert(!((await saved()).layers?.length > 1), 'merged');
    assert(await exact() <= 1, 'the page shows what is kept');
    // The grid is for you, not for the picture.
    const png = () => js('document.querySelector("#skCanvas").toDataURL()'), plain = await png();
    await click('#skShowGrid');
    assert(await visible('#skGrid'), 'a grid');
    eq(await png(), plain, 'not in the picture');
    await viewport(390, 844, true);
    assert(await js('document.documentElement.scrollWidth <= innerWidth'), 'fits a phone');
    await viewport(1440, 900);
    assert(problems.length === before, problems.slice(before).join(' / '));
  });

  await test('Sketch tools: a photo as a picture or as lines, dropped once, gone with one Undo', async () => {
    const before = problems.length, { draw, tool, saved, exact } = await sketching([{ frame: 'square', items: [] }]);
    const drop = () => js(`(async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 400;
      const g = c.getContext('2d'); g.fillStyle = '#dde8f0'; g.fillRect(0, 0, 640, 400); g.fillStyle = '#883322'; g.fillRect(120, 90, 260, 220); g.fillStyle = '#225588'; g.beginPath(); g.arc(480, 200, 90, 0, 7); g.fill();
      const file = new File([await new Promise(r => c.toBlob(r, 'image/png'))], 'photo.png', { type: 'image/png' }), data = new DataTransfer();
      data.items.add(file);
      for (const type of ['dragenter', 'dragover', 'drop']) document.querySelector('#skCanvas').dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
    })()`);
    const files = () => fs.readdir(path.join(appEnv.PROMPT_MAKER_DATA, 'sketch-pictures'));
    const waitUntil = async (ready, what) => { for (let i = 0; i < 100; i++) { if (await ready()) return; await sleep(50); } throw new Error(`Timed out waiting: ${what}`); };
    await drop();
    await waitFor('document.querySelector("#skPhoto").open', 'two choices');
    await click('#skAsPicture');
    await waitFor('document.querySelectorAll("#skLayers .sk-layer").length === 2', 'a layer of its own');
    let page = await saved();
    eq(page.items.length, 1, 'it arrives once');
    eq(page.items[0].kind, 'picture', 'as a picture');
    assert(Math.abs(page.items[0].w / page.items[0].h - 1.6) < .01, 'in its own shape');
    eq((await files()).join(), page.items[0].file, 'one file beside the sketches');
    assert(!JSON.stringify(page).includes('base64'), 'not in the sketchbook');
    eq((await fetch(`${APP}/sketch-pictures/${page.items[0].file}`, { headers: { Origin: 'https://elsewhere.example' } })).status, 403, 'only for this app');
    await press('Delete');
    await saved();
    eq((await files()).length, 1, 'its file stays a while: the sketch can be brought back');
    await click('#skUndo');
    eq((await saved()).items.length, 1, 'and Undo brings it back');
    await click('#skUndo');
    assert(!(await saved()).layers, 'gone in one step');
    // Lines.
    await drop();
    await waitFor('document.querySelector("#skPhoto").open', 'two choices again');
    await click('#skTrace');
    await click('#skAsLines');
    await waitFor('document.querySelectorAll("#skLayers .sk-layer").length === 3', 'the photo and its lines', 20000);
    page = await saved();
    const lines = page.items.filter(o => o.kind === 'pen');
    assert(lines.length > 1 && lines.every(o => o.layer === page.layers[2].id), 'pen lines on a layer of their own');
    assert(page.layers[1].opacity < .5 && page.items.find(o => o.kind === 'picture').layer === page.layers[1].id, 'the photo faintly under them');
    assert(await visible('#skDetail'), 'less or more detail');
    await js(`(() => { const e = document.querySelector('#skDetail input'); e.value = 100; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await waitFor('document.querySelector("#skWorking").hidden', 'drawn again', 20000);
    await saved();
    await tool('pen');
    await draw([[60, 60], [200, 80]]);
    assert(!(await visible('#skDetail')), 'yours to change from here');
    await saved();
    await click('#skUndo');
    await click('#skUndo');
    page = await saved();
    assert(!page.items.length && !page.layers, 'one Undo for the photo and all its lines');
    eq(await exact(), 0, 'white paper');
    assert(problems.length === before, problems.slice(before).join(' / '));
  });

  await test('Sketch tools: nothing changes a mark on a locked or hidden layer', async () => {
    const box = (x, y, more) => ({ kind: 'rectangle', x, y, w: 120, h: 80, ink: '#245aca', weight: 6, fill: true, label: '', group: 'g', ...more });
    for (const kept of ['locked', 'hidden']) {
      const start = { frame: 'square', layers: [{ id: '1', name: 'Layer 1' }, { id: '2', name: 'Kept', [kept]: true }],
        items: [box(100, 100), box(400, 100, { layer: '2' }), box(100, 400), box(400, 400, { layer: '2', group: 'h' }), box(700, 700, { group: 'h' })] };
      const { draw, tool, saved } = await sketching([start]);
      const theirs = JSON.stringify(start.items.filter(o => o.layer === '2'));
      const set = (sel, v) => js(`(() => { const e = document.querySelector(${q(sel)}); e.value = ${q(v)}; for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); })()`);
      // Each way to change what is picked, from the same start. grab: what is picked by a click on the free mark.
      const ways = {
        drag: () => draw([[160, 140], [200, 200], [260, 260]]),
        nudge: () => press('ArrowRight'),
        recolour: () => set('#skColour .sk-code input', '#12ab34'),
        opacity: () => set('#skOpacity input', '40'),
        'line width': () => press(']'),
        outline: () => click('#view-sketch [data-fill="false"]'),
        'flip and line up': async () => { await click('#skArrange summary'); for (const b of ['#skFlipAcross', '#skFlipOver', '[data-align="bottom"]', '[data-align="right"]', '#skFront', '#skBack', '[data-order="forward"]']) await js(`document.querySelector('#skArrange ' + ${q(b)}).click()`); },
        group: () => press('g', { ctrl: true }),
        copy: () => press('d', { ctrl: true }),
        frame: null, // (the paper itself: everything on it keeps its place)
        'delete': () => press('Delete'),
      };
      for (const [name, act] of Object.entries(ways)) {
        if (!act) continue;
        await tool('select');
        await draw([[160, 140], [160, 140]]);
        const before = JSON.stringify((await saved()).items);
        await act();
        const now = (await saved()).items;
        eq(JSON.stringify(now.filter(o => o.layer === '2')), theirs, `${kept}: ${name} leaves the marks of that layer alone`);
        if (name !== 'group') assert(JSON.stringify(now) !== before, `${kept}: ${name} did change the free marks`);
        while (JSON.stringify((await saved()).items) !== JSON.stringify(start.items) && !(await js('document.querySelector("#skUndo").disabled'))) await click('#skUndo');
        eq(JSON.stringify((await saved()).items), JSON.stringify(start.items), `${kept}: back to the start after ${name}`);
      }
      // A box round all of it, and Ctrl+A.
      for (const all of [() => draw([[20, 20], [500, 500], [1000, 1000]]), () => press('a', { ctrl: true })]) {
        await tool('select');
        await js('document.querySelector("#skCanvas").focus()');
        await all();
        assert((await text('#skTip')).startsWith('3 marks'), `${kept}: only the free marks are picked`);
        await press('Delete');
        eq(JSON.stringify((await saved()).items), theirs, `${kept}: only those are deleted`);
        await click('#skUndo');
      }
      // The eraser on the free layer, on that layer, and Clear.
      await tool('eraser');
      await click('#view-sketch [data-whole="true"]');
      await draw([[60, 140], [300, 140], [560, 140]]);
      eq(JSON.stringify((await saved()).items.filter(o => o.layer === '2')), theirs, `${kept}: whole marks`);
      await click('#skUndo');
      await click('#view-sketch [data-whole="false"]');
      await click('#skLayers .sk-layer:first-child .sk-name');
      await draw([[60, 440], [560, 440]]);
      eq(JSON.stringify((await saved()).items), JSON.stringify(start.items), `${kept}: the eraser on it does nothing`);
      assert(await js('document.querySelector("#skMerge").disabled'), `${kept}: no Merge down from it`);
      await click('#skClear');
      await click('#skOK');
      eq(JSON.stringify((await saved()).items), theirs, `${kept}: Clear leaves that layer`);
    }
  });

  await test('Sketch tools: Undo brings a picture back after its own file is gone, and a picture that is lost is not "Saved"', async () => {
    const { saved } = await sketching([{ frame: 'square', items: [] }]);
    const files = () => fs.readdir(path.join(appEnv.PROMPT_MAKER_DATA, 'sketch-pictures'));
    const until = async (ready, what) => { for (let i = 0; i < 100; i++) { if (await ready()) return; await sleep(50); } throw new Error(`Timed out waiting: ${what}; the page says ${await text('#skStatus')}`); };
    const own = path.join(tmp, 'sketch-photo.webp');
    await fs.copyFile(path.join(ROOT, 'docs', 'renders', 'lighthouse-storm.webp'), own);
    await click('#view-sketch [data-tool="picture"]');
    const { root } = await cdp.send('DOM.getDocument'), { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#view-sketch input[type=file]' });
    await cdp.send('DOM.setFileInputFiles', { nodeId, files: [own] });
    await waitFor('document.querySelector("#skPhoto").open', 'two choices');
    await click('#skAsPicture');
    await waitFor('document.querySelectorAll("#skLayers .sk-layer").length === 2', 'the picture');
    const { file } = (await saved()).items[0];
    await fs.unlink(own); // moved away
    await press('Delete');
    await saved();
    await fs.unlink(path.join(appEnv.PROMPT_MAKER_DATA, 'sketch-pictures', file));
    await click('#skUndo');
    await until(async () => (await files()).includes(file), 'Undo brings it back');
    eq((await saved()).items[0].file, file, 'saved with it');
    await goto(APP + '/#help');
    await goto(APP + '/#sketch');
    await waitFor('document.querySelector("#skCanvas")?.offsetWidth', 'paper ready');
    await waitFor(`(() => { const c = document.querySelector('#skCanvas'); return c.getContext('2d').getImageData(512, 512, 1, 1).data.slice(0, 3).join() !== '255,255,255'; })()`, 'seen again after a reload');
    // Taken out before it had even come in: Undo still has it.
    const page = await saved();
    const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `const get = window.fetch; window.fetch = async (...a) => { if (String(a[0]).startsWith('/sketch-pictures/')) await new Promise(r => setTimeout(r, 1500)); return get(...a); };` });
    const slow = await sketching([page]);
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await js('document.querySelector("#skCanvas").focus()');
    await press('a', { ctrl: true });
    await press('Delete');
    eq((await slow.saved()).items.length, 0, 'deleted');
    await fs.unlink(path.join(appEnv.PROMPT_MAKER_DATA, 'sketch-pictures', file));
    await click('#skUndo');
    await until(async () => (await files()).includes(file), 'back with Undo');
    await slow.saved();
    // Really lost: the page has never seen it, and its file is not there.
    const sofar = problems.length;
    await fs.unlink(path.join(appEnv.PROMPT_MAKER_DATA, 'sketch-pictures', file));
    const { draw, tool } = await sketching([page]);
    await until(async () => /gone/.test(await text('#skStatus')), 'said as soon as it is opened');
    await tool('pen');
    await draw([[60, 60], [200, 80]]);
    await sleep(300);
    await until(async () => /gone/.test(await text('#skStatus')), 'the page says so');
    await sleep(300);
    assert((await text('#skStatus')) !== 'Saved', 'and never Saved');
    for (let n = problems.length - 1; n >= sofar; n--) if (problems[n].includes('404') && problems[n].includes(`/sketch-pictures/${file}`)) problems.splice(n, 1); // the browser logs the 404 it was meant to hit
  });

  await test('Sketch tools: Merge down with a layer at 0%, and "Saved" only when it is', async () => {
    const line = (y, layer) => ({ kind: 'line', x: 100, y, w: 600, h: 0, ink: '#245aca', weight: 20, fill: false, label: '', ...(layer ? { layer } : {}) });
    const { draw, tool, saved, pixel, exact } = await sketching([{ frame: 'square', layers: [{ id: '1', name: 'Layer 1' }, { id: '2', name: 'Ink', opacity: 0 }], items: [line(200), line(600, '2')] }]);
    await click('#skLayers .sk-layer:first-child .sk-name');
    await click('#skMerge');
    const page = await saved();
    assert(!(page.layers?.length > 1), 'one layer');
    eq(page.items.length, 1, 'what could not be seen is not left behind');
    eq(await pixel(400, 200), '36,90,202', 'the other is still there');
    eq(await pixel(400, 600), '255,255,255', 'and it looks the same');
    eq(await exact(), 0, 'painted as it is kept');
    // One saved like that before still opens.
    const old = await sketching([{ frame: 'square', items: [{ ...line(200), rubs: [['f']] }, line(500)], rubs: { f: { fade: 0 } } }]);
    eq(await old.pixel(400, 500), '36,90,202', 'it opens');
    eq(await old.pixel(400, 200), '255,255,255', 'the faded one unseen');
    // Something goes wrong while the page is painted: what was drawn is saved all the same, or it says it isn't.
    await old.tool('rectangle');
    await old.saved();
    const had = (await old.saved()).items.length;
    await js(`(() => { const put = CanvasRenderingContext2D.prototype.stroke; CanvasRenderingContext2D.prototype.stroke = function () { throw new Error('painting failed on purpose'); }; window.__mend = () => { CanvasRenderingContext2D.prototype.stroke = put; }; })()`);
    const before = problems.length;
    await press('ArrowDown');
    const said = await text('#skStatus');
    await js('__mend()');
    await sleep(400);
    problems.splice(before);
    const kept = (await fetch(APP + '/api/sketches').then(r => r.json())).pages[0].items;
    eq(kept.length, had, 'the same marks');
    assert(said !== 'Saved' || kept.at(-1).y !== page.items[0].y, 'not called saved too early');
    const shown = await text('#skStatus');
    const moved = kept.at(-1).y;
    await press('ArrowDown');
    eq(Math.round((await old.saved()).items.at(-1).y - moved), 8, `the change that failed to paint was saved (the page said ${said}, then ${shown})`);
    await tool('pen');
    await draw([[100, 800], [300, 800]]);
    eq((await saved()).items.length, had + 1, 'and drawing goes on');
  });

  await test('Sketch tools: a photo without lines leaves nothing on disk', async () => {
    const { saved } = await sketching([{ frame: 'square', items: [] }]);
    const files = () => fs.readdir(path.join(appEnv.PROMPT_MAKER_DATA, 'sketch-pictures')), had = (await files()).join();
    await js(`(async () => {
      const c = document.createElement('canvas'); c.width = 400; c.height = 300;
      const g = c.getContext('2d'); g.fillStyle = '#99aabb'; g.fillRect(0, 0, 400, 300);
      const data = new DataTransfer();
      data.items.add(new File([await new Promise(r => c.toBlob(r, 'image/png'))], 'wall.png', { type: 'image/png' }));
      for (const type of ['dragenter', 'dragover', 'drop']) document.querySelector('#skCanvas').dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
    })()`);
    await waitFor('document.querySelector("#skPhoto").open', 'two choices');
    if (!(await js('document.querySelector("#skTrace").checked'))) await click('#skTrace');
    await click('#skAsLines');
    await toastText('no clear lines');
    await waitFor('document.querySelector("#skWorking").hidden', 'done');
    await sleep(300);
    eq((await files()).join(), had, 'no file of it left');
    eq((await fetch(APP + '/api/sketches').then(r => r.json())).pages[0].items.length, 0, 'no marks');
    await click('#view-sketch [data-tool="rectangle"]');
    eq((await saved()).items.length, 1, 'and drawing goes on');
  });

  await test('MOSS Image Pose picker: all ten models, phone, missing files and Library re-render', async () => {
    const post = (url, body) => fetch(APP + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    const prep = await post('/api/workflows/prepare', { starter: 'moss-image-pose/pose.json' });
    const flow = await post('/api/workflows', { ...prep, modelId: 'moss-image-pose' });
    const { key, choices } = flow.posePicker;
    const loader = OBJECT_INFO.UNETLoader.input.required;
    const old = loader.unet_name;
    const loras = OBJECT_INFO.LoraLoaderModelOnly.input.required.lora_name[0];
    const poseLora = 'moss_image_sft_pose_control_lora.safetensors';
    loras.push(poseLora);
    // Only the smaller V3 is missing, and no real files are downloaded.
    loader.unet_name = [choices.filter(c => c !== choices[4]).map(c => c.file)];
    const button = i => `#poseModels input[value="${choices[i].file}"] + span`;
    const saved = i => waitFor(`fetch('/api/workflows/${flow.id}').then(r => r.json()).then(w => w.prompt[1].inputs.unet_name === ${q(choices[i].file)})`, 'saved ' + choices[i].file);
    try {
      await js(`localStorage.clear(); localStorage.setItem('pm.wf.moss-image-pose', ${q(JSON.stringify(flow.id))})`);
      await goto(APP + '/#pose');
      await waitFor('document.querySelector("#poEditor")?.offsetWidth', 'pose figure');
      if (await js('document.querySelector("#poSay").checked')) await click('label:has(#poSay)');
      await click('#poUse');
      await waitFor('document.querySelector("#view-create.active #imagePreview")?.naturalWidth', 'pose on Create');
      if (!await js('document.querySelector("#manualMode").checked')) await click('label:has(#manualMode)');
      await click('#openCreateOptions');
      if (await value('#wfpSelect') !== flow.id) await choose('#wfpSelect', flow.id);
      eq(await count('#poseModels input'), 10, 'ten choices');
      eq(await value('#poseModels input:checked'), choices[0].file, 'default SFT 8-bit');
      await waitFor('document.querySelectorAll("#poseModels .needs-file").length === 1', 'one missing model');
      eq(await value('#poseModels .needs-file input'), choices[4].file, 'missing V3 8-bit');
      await js('document.querySelector("#poseModels input:checked").focus()');
      await press('ArrowDown');
      await saved(1);
      eq(await js('document.activeElement.value'), choices[1].file, 'keyboard focus kept');
      await viewport(390, 844, true);
      await click(button(4));
      await waitFor('document.querySelector("#wfpModels").innerText.includes("Civitai")', 'Civitai help for V3');
      eq(await count('#wfpModels [data-act=mm-get]'), 1, 'just the missing V3 file offered');
      assert(await js('document.querySelector("#poseModels").scrollWidth <= document.querySelector("#poseModels").clientWidth'), 'pairs fit on a phone');
      await shot('moss-pose-phone');
      await viewport(1440, 900);
      await click('#wfpModels [data-act=mm-files]');
      await waitFor('document.querySelector("#modelFilesDlg").open && document.querySelector("#mfList .mf-model.focus")?.textContent.includes("Dirty-MossV3-CONVROT8.safetensors")', 'Model files focuses the selected Pose download');
      await click('#mfClose');
      eq(await value('#poseModels input:checked'), choices[4].file, 'coming back keeps the choice');
      for (const i of [2, 3, 6, 7, 8, 9, 0, 5]) {
        await click(button(i));
        await saved(i);
        eq(await value('#poseModels input:checked'), choices[i].file, 'chosen ' + choices[i].file);
      }
      assert(!await visible('#wfpModels'), 'other choices do not need V3 8-bit');
      assert((await text('#poseModelHint')).includes('Best with MOSS SFT'), 'explains pose matching for Dirty-Moss');
      await shot('moss-pose-v3');
      await click('#wfpEdit');
      await click('#wfSave');
      await waitFor('!document.querySelector("#wfDialog").open', 'workflow saved');
      await saved(5);
      await click('#doneCreateOptions');
      await type('#theme', 'A dancer on stage');
      const before = comfy.prompts.length;
      await click('#generateBtn');
      await waitFor('document.querySelector(".take .rtile img")?.naturalWidth', 'pose render', 20000);
      const prompt = comfy.prompts[before].prompt;
      eq(prompt[1].inputs.unet_name, choices[5].file, 'V3 Full reached ComfyUI');
      eq(prompt[2].inputs.clip_name, 'qwen3.5_9b_bf16.safetensors', 'full encoder');
      eq(prompt[7].inputs.lora_name, poseLora, 'pose control still in the graph');
      assert(prompt[4].inputs.image && prompt[8].inputs.prompt === 'A dancer on stage', 'guide and prompt supplied');
      const history = () => fetch(APP + '/api/history').then(r => r.json());
      const poseRenders = e => e.variations.flatMap(v => v.renders || []).filter(r => r.workflowId === flow.id);
      const entry = (await history()).find(e => poseRenders(e).length);
      const [render] = poseRenders(entry);
      eq(render.overrides[key], choices[5].file, 'model saved on the render');
      assert(render.workflowName.includes('Dirty-Moss V3 Full'), 'version visible on the render');
      await reloadPage();
      await click('#openCreateOptions');
      eq(await value('#poseModels input:checked'), choices[5].file, 'selection survived reload');
      await click(button(0));
      await saved(0);
      await click('#doneCreateOptions');
      await click('.tabs [data-view="gallery"]');
      if (await visible('#reelFilterClear')) await click('#reelFilterClear');
      await click('#reelSelect');
      await click(`#reelGrid .reel-cell[data-file="${render.files[0].file}"] .rtile`);
      await click('#reelSelAgain');
      await waitFor('document.querySelector("#againDialog").open && document.querySelector("#againBody .rb-params")', 'render settings');
      // The grid draws only one page of thumbnails until you scroll. Count saved files instead.
      const total = Number(await text('#galleryCount'));
      await click('#againBody .rb-go');
      await waitFor(`Number(document.querySelector("#galleryCount").textContent) > ${total} && !document.querySelector("#reelGrid .reel-job")`, 'second pose render', 20000);
      eq(comfy.prompts[before + 1].prompt[1].inputs.unet_name, choices[5].file, 'Library used V3 Full after Create switched back to SFT');
      const again = poseRenders((await history()).find(e => e.id === entry.id)).find(r => r.id !== render.id);
      eq(again.overrides[key], choices[5].file, 'the second picture kept V3 Full');
      await saved(0);
      // Switch quickly, ending on the missing option, then reopen the saved picture.
      await click('.tabs [data-view="create"]');
      await click('#openCreateOptions');
      await js(`for (const i of [1, 0, 8, 6, 4]) document.querySelectorAll('#poseModels input')[i].click(); 1`);
      await saved(4);
      await waitFor('!document.querySelector("#wfpModels").hidden', 'needs a download');
      await click('#doneCreateOptions');
      await click('.tabs [data-view="history"]');
      await click(`.hcard[data-id="${entry.id}"] button.open`);
      await saved(5);
      await click('#openCreateOptions');
      await waitFor('document.querySelector("#wfpModels").hidden', 'old download warning cleared');
      eq(await value('#poseModels input:checked'), choices[5].file, 'reopening the prompt restores the model');
      await click('#doneCreateOptions');
      await click('.model-card[data-id="krea2-raw"]');
      await click('#openCreateOptions');
      assert(!await visible('#wfpPose'), 'no picker on other models');
      await click('#doneCreateOptions');
    } finally {
      if (old === undefined) delete loader.unet_name; else loader.unet_name = old;
      loras.pop();
      await viewport(1440, 900);
    }
  });

  await test('Pose tab poses people by dragging, saves them, sends what is on screen to Create on the pose model, and people to Sketch', async () => {
    const before = problems.length;
    await goto(`${APP}/#create`);
    await click('.model-card[data-id="krea2-raw"]');
    await js('document.querySelector("#theme").value = ""; document.querySelector("#theme").dispatchEvent(new Event("input", { bubbles: true })); 1');
    await click('.tabs [data-view="pose"]');
    await waitFor('document.querySelector("#poCanvas").offsetWidth && !document.querySelector("#poEditor").hidden', 'figure ready');
    const saved = async () => {
      await waitFor('document.querySelector("#poStatus").textContent === "Saved"', 'pose saved');
      const book = await fetch(APP + '/api/poses').then(r => r.json());
      return book.pages[book.current];
    };
    // Where a body part's dot is on screen, in the big picture or the side view, for one of the people.
    const dot = (part, side = false, who = 0) => js(`(async () => {
      const m = await import('/pose-figure.js');
      const book = await (await fetch('/api/poses')).json(), p = book.pages[book.current], one = p.people[${who}];
      const cam = m.camera(p, ${side} ? { size: [520, 700], view: m.fitted({ ...p, view: [p.view[0] + 90, 0, 1, 0, 0] }, [520, 700], [one]).view } : undefined);
      const at = m.onPicture(cam, m.putter(one.place)(m.PARTS[${q(part)}].at(m.solve(one.body))));
      const r = document.querySelector(${side} ? '#poSideCanvas' : '#poCanvas').getBoundingClientRect();
      return { x: r.left + at[0] * r.width / cam.W, y: r.top + at[1] * r.height / cam.H };
    })()`);
    const body = (pose, who = 0) => pose.people[who].body;
    const drag = async (from, by) => {
      const to = { x: from.x + by[0], y: from.y + by[1] };
      const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      for (const [type, pos] of [['mouseMoved', from], ['mousePressed', from], ['mouseMoved', mid], ['mouseMoved', to], ['mouseReleased', to]]) {
        await cdp.send('Input.dispatchMouseEvent', { type, ...pos, button: type === 'mouseMoved' && pos === from ? 'none' : 'left', buttons: type === 'mouseReleased' || (type === 'mouseMoved' && pos === from) ? 0 : 1, clickCount: 1 });
      }
    };
    // A press on a part that is not picked only picks it: moving it takes a press of its own.
    const tap = at => drag(at, [0, 0]);
    const pull = async (part, by, side = false) => { await tap(await dot(part)); await drag(await dot(part, side), by); };
    const part = () => js('document.querySelector("#poPick").value');
    const rows = () => js('document.querySelectorAll("#poProps .insp-row").length');
    const size = () => js('(r => [Math.round(r.width), Math.round(r.height)].join())(document.querySelector("#poCanvas").getBoundingClientRect())');

    await click('#view-pose [data-preset="standing"]');
    const standing = body(await saved());
    const view = (await saved()).view;
    eq(await text('#poWords'), 'standing, facing the camera', 'the pose in words');
    assert(await js('document.querySelector("#poUndo").disabled === false'), 'a starting pose can be undone');
    const shown = await size();

    // A hand: the elbow follows, and the picture keeps its size when the sliders appear.
    await drag(await dot('lWrist'), [40, -220]);
    let pose = body(await saved());
    eq(await part(), 'lWrist', 'a press picks the part');
    eq(JSON.stringify(pose), JSON.stringify(standing), 'and moves nothing');
    await drag(await dot('lWrist'), [40, -220]);
    pose = body(await saved());
    assert(pose.turn.lElbow[0] < -20 && JSON.stringify(pose.turn.lShoulder) !== JSON.stringify(standing.turn.lShoulder), `the arm bent to follow (${pose.turn.lElbow})`);
    assert((await text('#poWords')).includes('left arm raised'), 'the words follow the pose');
    // The hips: the figure crouches and both feet stay.
    await pull('hips', [0, 70]);
    pose = body(await saved());
    assert(pose.at[1] < standing.at[1] - .08 && pose.turn.lKnee[0] > 20 && pose.turn.rKnee[0] > 20, `crouched (${pose.at[1]})`);
    eq(await size(), shown, 'the picture did not change size under the drag');
    eq(await rows(), 7, 'the hips have three turns and their height, and the person a position, facing and height');
    // The forearm: a click on it picks it, and it swings alone, with the upper arm still.
    const joints = one => js(`import('/pose-figure.js').then(m => m.solve(${JSON.stringify(one)}).at)`);
    const [elbow, wrist] = [await dot('rElbow'), await dot('rWrist')], forearm = { x: elbow.x * .45 + wrist.x * .55, y: elbow.y * .45 + wrist.y * .55 };
    let was = await joints(body(await saved()));
    await tap(forearm);
    eq(await part(), 'rElbow', 'a click on the forearm picks it, not the background');
    await drag(forearm, [-60, -30]);
    let now = await joints(body(await saved()));
    const off = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));
    assert(off(was.rWrist, now.rWrist) > .05 && off(was.rElbow, now.rElbow) < .003 && off(was.lWrist, now.lWrist) < .001, 'only the forearm moved');
    // Kept in place: the hand stays while the upper body bends. Escape takes a drag back.
    await click('#poPins [data-pin="rWrist"]');
    was = now;
    await pull('chest', [-14, 0]);
    pose = body(await saved());
    now = await joints(pose);
    assert(pose.pins.join() === 'rWrist' && off(was.rWrist, now.rWrist) < .01 && off(was.lWrist, now.lWrist) > .02, 'the hand that is kept stays, the other goes along');
    const still = await dot('chest');
    for (const [type, dx] of [['mousePressed', 0], ['mouseMoved', 30], ['mouseMoved', 60]]) await cdp.send('Input.dispatchMouseEvent', { type, x: still.x + dx, y: still.y, button: 'left', buttons: 1, clickCount: 1 });
    await press('Escape');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: still.x + 60, y: still.y, button: 'left', buttons: 0, clickCount: 1 });
    eq(JSON.stringify(body(await saved())), JSON.stringify(pose), 'Escape takes back a drag');
    // Properties: a sum, a name dragged sideways, one Undo for it.
    const enter = async (name, words) => { await js(`(i => { i.focus(); i.value = ${q(words)}; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })(document.querySelector('#poProps [aria-label="${name}"]')); 1`); return body(await saved()); };
    eq((await enter('Nod', '5+5')).turn.chest[0], 10, 'a sum in a number box');
    const nod = await js(`(r => ({ x: r.left + 12, y: r.top + r.height / 2 }))([...document.querySelectorAll('#poProps .insp-label')].find(l => l.textContent === 'Nod').getBoundingClientRect())`);
    await drag(nod, [40, 0]);
    eq(body(await saved()).turn.chest[0], 30, 'a name dragged sideways changes its number');
    await js('document.querySelector("#poCanvas").focus(); 1');
    await press('z', { ctrl: true });
    eq(body(await saved()).turn.chest[0], 10, 'and is one Undo');
    await click('#poPins [data-pin="rWrist"]');
    // The side view moves a hand nearer.
    const z = (await js(`(async () => { const m = await import('/pose-figure.js'); const b = await (await fetch('/api/poses')).json(); return m.solve(b.pages[b.current].people[0].body).at.rWrist[2]; })()`));
    await pull('rWrist', [-28, 0], true);
    await saved();
    const z2 = (await js(`(async () => { const m = await import('/pose-figure.js'); const b = await (await fetch('/api/poses')).json(); return m.solve(b.pages[b.current].people[0].body).at.rWrist[2]; })()`));
    assert(Math.abs(z2 - z) > .05, `the side view moved the hand nearer or farther (${z} to ${z2})`);
    // A part by the keyboard, and a number.
    await js(`(() => { for (let i = 0; i < 20 && document.querySelector('#poPick').value !== 'head'; i++) { document.querySelector('#poCanvas').focus(); document.querySelector('#poCanvas').dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true })); } })()`);
    eq(await part(), 'head', '] steps through the body parts');
    eq((await enter('Nod', '20')).turn.head[0], 20, 'the Nod number turned the head');
    for (const name of await js('[...document.querySelector("#poPick").options].map(o => o.value)')) { // every part has its numbers
      await js(`(s => { s.value = ${q(name)}; s.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('#poPick')); 1`);
      assert(await js('[...document.querySelectorAll("#poProps input")].every(i => i.value !== "")'), `numbers for ${name || 'the person'}`);
    }
    // Turning the view is not an edit: Undo skips it and keeps it.
    const box = await js('(r => ({ x: r.left + 24, y: r.top + 30 }))(document.querySelector("#poCanvas").getBoundingClientRect())');
    await drag(box, [90, 0]);
    assert((await saved()).view[0] !== view[0], 'dragging the background turns the view');
    await js('document.querySelector("#poCanvas").focus(); 1');
    await press('z', { ctrl: true });
    pose = await saved();
    assert(body(pose).turn.head[0] === 0 && pose.view[0] !== view[0], 'Undo takes back the number and keeps the view');
    await click('#view-pose [data-view="0"]');
    // The floor handle slides the person along the floor, and their pose stays.
    const stood = await saved();
    await pull('base', [60, 0]);
    pose = await saved();
    assert(pose.people[0].place.at[0] > stood.people[0].place.at[0] + .05 && pose.people[0].place.at[1] === 0, `moved along the floor (${pose.people[0].place.at})`);
    eq(JSON.stringify(body(pose)), JSON.stringify(body(stood)), 'the pose itself is unchanged');
    eq(await rows(), 3, 'a person has a position, facing and height');
    await press('z', { ctrl: true });

    // A second person: they stand beside the first, take their own starting pose, and a click on a body picks it.
    await click('#poAdd');
    pose = await saved();
    eq(pose.people.length, 2, 'two people');
    const beside = JSON.stringify(pose.people[1].place);
    eq(await js('[...document.querySelectorAll("#poPeople button")].map(b => b.textContent + b.getAttribute("aria-pressed")).join()'), 'Person 1false,Person 2true', 'the new person is picked');
    await click('#view-pose [data-preset="kneeling"]');
    pose = await saved();
    assert(body(pose, 1).at[1] < .7 && body(pose, 0).at[1] === body(stood).at[1], 'the starting pose went to person 2 only');
    eq(JSON.stringify(pose.people[1].place), beside, 'and they stayed where they stood');
    assert(/^two people: on the left, .*; on the right, kneeling/.test(await text('#poWords')), `words for two (${await text('#poWords')})`);
    await shot('pose-two-people');
    const chest = await dot('chest', false, 0);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: chest.x + 14, y: chest.y + 30, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: chest.x + 14, y: chest.y + 30, button: 'left', buttons: 0, clickCount: 1 });
    await waitFor('document.querySelector("#poPeople button[aria-pressed=true]")?.textContent === "Person 1"', 'a click on the other body picks that person');
    // People go to Sketch as marks, in a sketch of the pose picture's shape. A pose from the palette swaps theirs.
    await click('#poSketch');
    await waitFor('document.querySelector("#view-sketch.active") && document.querySelector("#skStatus").textContent === "Saved"', 'the people are in Sketch');
    let drawing = await fetch(APP + '/api/sketches').then(r => r.json());
    let paper = drawing.pages[drawing.current];
    eq([paper.frame, paper.items.map(o => o.kind).join()].join(), 'portrait2,person,person', 'a sketch the shape of the pose picture, with both people');
    eq(await js('[document.querySelector("#skCanvas").width, document.querySelector("#skCanvas").height].join()'), '832,1248', 'at the pose picture’s size');
    assert(await js('document.querySelectorAll("#skPeople button").length') >= 10, 'the palette has the starting poses and your poses');
    await click('#view-sketch [data-tool="select"]');
    const mark = paper.items[0];
    const onPaper = await js(`(r => ({ x: r.left + ${mark.x + mark.w / 2} * r.width / 832, y: r.top + ${mark.y + mark.h * .3} * r.height / 1248 }))(document.querySelector('#skCanvas').getBoundingClientRect())`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...onPaper, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...onPaper, button: 'left', buttons: 0, clickCount: 1 });
    await waitFor('!document.querySelector("#skSelection").hidden', 'a person is selected like any mark');
    const sketched = async () => {
      await waitFor('document.querySelector("#skStatus").textContent === "Saved"', 'sketch saved');
      const book = await fetch(APP + '/api/sketches').then(r => r.json());
      return book.pages[book.current];
    };
    const widest = o => Math.max(...o.limbs.map(l => l[4])) * o.h;
    assert(await js('!document.querySelector("#skPose").hidden && !document.querySelector("#skFront").disabled && document.querySelector("#skBack").disabled'), 'a person has Change pose; the first mark is at the back');
    await click('#skPose');
    eq(await text('#skTip'), 'Click a pose under People.');
    await click('#skPeople button:nth-child(8)');
    paper = await sketched();
    assert(JSON.stringify(paper.items[0].limbs) !== JSON.stringify(mark.limbs) && paper.items.length === 2, 'the selected person took the new pose');
    assert(Math.abs(widest(paper.items[0]) / widest(mark) - 1) < .02 && Math.abs(paper.items[0].y + paper.items[0].h - mark.y - mark.h) < 2, `and kept their size and their feet (${widest(paper.items[0])} from ${widest(mark)})`);
    // A click on a pose always adds a person, whatever is selected, and people are one size in every pose.
    await click('#skPeople button:nth-child(1)');
    await click('#skPeople button:nth-child(2)');
    paper = await sketched();
    eq(paper.items.length, 4, 'two clicks add two people');
    const [standing2, sitting2] = paper.items.slice(2);
    assert(Math.abs(widest(sitting2) / widest(standing2) - 1) < .03 && sitting2.h < standing2.h * .9, `someone sitting is drawn shorter than someone standing (${sitting2.h}, ${standing2.h})`);
    // A wall drawn after the people covers them until it is sent to the back.
    await click('#view-sketch [data-fill="true"]');
    await click('#view-sketch [data-tool="rectangle"]');
    paper = await sketched();
    eq(paper.items.at(-1).kind, 'rectangle');
    await click('#skBack');
    paper = await sketched();
    eq(paper.items.map(o => o.kind).join(), 'rectangle,person,person,person,person', 'Send to back puts the wall behind the people');
    assert(await js('document.querySelector("#skBack").disabled && !document.querySelector("#skFront").disabled'), 'it stays selected, now at the back');
    await press('z', { ctrl: true });
    await press('z', { ctrl: true });
    // Another shape and back: people come back the size they were, and the pose picture's shape stays on offer.
    const sizes = (await sketched()).items.map(o => [Math.round(o.w), Math.round(o.h)]).join();
    await js(`(s => { s.value = 'wide'; s.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('#skFrame')); 1`);
    await sketched();
    assert(await js('[...document.querySelector("#skFrame").options].some(o => o.value === "portrait2")'), 'Portrait 2:3 is still offered on a sketch with people');
    await js(`(s => { s.value = 'portrait2'; s.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('#skFrame')); 1`);
    eq((await sketched()).items.map(o => [Math.round(o.w), Math.round(o.h)]).join(), sizes, 'the people are the size they were');
    await shot('sketch-people');
    // Back in Pose, the second person is removed again.
    await click('.tabs [data-view="pose"]');
    await click('#poPeople button:nth-child(2)');
    await click('#poDrop');
    pose = await saved();
    eq(pose.people.length, 1, 'one person again');
    assert(await js('document.querySelector("#poDrop").disabled && !document.querySelector("#poAdd").disabled'), 'the last person stays');
    // Fit, then Undo: the person who comes back is whole in the picture.
    await click('#view-pose [data-preset="sitting"]');
    await click('#poZoom [data-zoom-fit]');
    await js('document.querySelector("#poCanvas").focus(); 1');
    await press('z', { ctrl: true });
    eq(await text('#poTip'), 'Click a body part to pick it, then drag it. Nothing else is picked by accident. Drag the background to turn your view.', 'nobody is cut off after Undo');
    assert(!(await text('#poWords')).includes('from the'), `whole after Undo (${await text('#poWords')})`);
    // The seat is a guide: it is not in the picture.
    const plain = await js('document.querySelector("#poCanvas").toDataURL()');
    await click('#view-pose [data-guide="seat"]');
    assert(body(await saved()).seat === true, 'the seat is remembered');
    eq(await js('document.querySelector("#poCanvas").toDataURL()'), plain, 'the seat is not in the picture that is sent');
    // Another pose, a copy, and a restart.
    await click('#poCopy');
    await click('#view-pose [data-preset="crossed"]');
    assert((await text('#poWords')).startsWith('sitting with legs crossed'), `the copy becomes another pose (${await text('#poWords')})`);
    await saved();
    eq(await js('document.querySelectorAll("#poPages button").length'), 2, 'two poses');
    await restartApp();
    await goto(`${APP}/#pose`);
    await waitFor('document.querySelectorAll("#poPages button").length === 2', 'poses survived a restart');
    assert((await text('#poWords')).startsWith('sitting with legs crossed'), 'the last pose opens');
    // Zoomed in, what is on screen is what is sent: a close-up, not the whole body.
    const whole = await js('document.querySelector("#poCanvas").toDataURL()');
    await click('#poZoom [data-zoom-step="1"]');
    assert((await saved()).view[2] > pose.view[2], 'the ＋ button zooms in');
    // Ctrl + wheel zooms where the pointer is: on the head, the head stays put and the legs leave the picture.
    const face = await dot('head');
    await js(`document.querySelector('#poCanvas').dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -420, clientX: ${face.x}, clientY: ${face.y}, bubbles: true, cancelable: true })); 1`);
    await waitFor(`fetch('/api/poses').then(r => r.json()).then(b => b.pages[b.current].view[2] > 2.6)`, 'zoomed with the wheel');
    pose = await saved();
    assert(pose.view[2] > 2.6, `zoomed past where the old limit was (${pose.view[2]})`);
    const face2 = await dot('head');
    assert(Math.hypot(face2.x - face.x, face2.y - face.y) < 8, `the head stayed under the pointer (${JSON.stringify([face, face2])})`);
    assert(/(from the (waist|hips) up|head and shoulders|close-up of the face)$/.test(await text('#poWords')), `the words say the framing (${await text('#poWords')})`);
    assert((await text('#poTip')).includes('won’t be sent'), 'a plain note says the rest is not sent');
    assert(!/legs|sitting with/.test(await text('#poWords')), `the words leave out what the picture leaves out (${await text('#poWords')})`);
    // A close-up goes to Sketch as the close-up, and is saved there. One more person opens the picture up again.
    await click('#poSketch');
    await waitFor('document.querySelector("#view-sketch.active") && document.querySelector("#skStatus").textContent === "Saved"', 'the close-up is in Sketch');
    const closeUp = await fetch(APP + '/api/sketches').then(r => r.json()).then(b => b.pages[b.current]);
    assert(closeUp.items.length === 1 && closeUp.items[0].x >= 0 && closeUp.items[0].x + closeUp.items[0].w <= 832 && closeUp.items[0].limbs.some(l => l[3] > 1.5), `the mark is the part on the paper, of a body that reaches off it (${JSON.stringify([closeUp.items[0].x, closeUp.items[0].y, closeUp.items[0].w, closeUp.items[0].h])})`);
    await shot('sketch-close-up');
    // Changed to someone standing, the close-up person is as big as can be saved, no bigger (found by Astra).
    const near = closeUp.items[0];
    await click('#view-sketch [data-tool="select"]');
    const onNear = await js(`(r => ({ x: r.left + ${near.x + near.w / 2} * r.width / 832, y: r.top + ${near.y + near.h / 2} * r.height / 1248 }))(document.querySelector('#skCanvas').getBoundingClientRect())`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...onNear, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...onNear, button: 'left', buttons: 0, clickCount: 1 });
    await waitFor('!document.querySelector("#skSelection").hidden && !document.querySelector("#skPose").hidden', 'the close-up person is selected');
    await click('#skPose');
    await click('#skPeople button:nth-child(1)');
    const upright = (await sketched()).items[0];
    assert(JSON.stringify(upright.limbs) !== JSON.stringify(near.limbs) && upright.h > 1248 && upright.h <= 2048 && upright.w <= 2048, `standing, cropped by the paper, and saved (${upright.w} × ${upright.h})`);
    await click('.tabs [data-view="pose"]');
    await click('#poAdd');
    pose = await saved();
    assert(pose.people.length === 2 && pose.view[2] <= 2.6 && !(await text('#poTip')).includes('won’t be sent'), 'adding a person to a close-up shows everyone');
    await js('document.querySelector("#poCanvas").focus(); 1');
    await press('z', { ctrl: true });
    pose = await saved();
    assert(pose.people.length === 1 && pose.view[2] <= 2.6, 'Undo takes the person away');
    const face3 = await dot('head');
    await js(`document.querySelector('#poCanvas').dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -420, clientX: ${face3.x}, clientY: ${face3.y}, bubbles: true, cancelable: true })); 1`);
    await waitFor(`fetch('/api/poses').then(r => r.json()).then(b => b.pages[b.current].view[2] > 2.6)`, 'zoomed in again');
    // Use on Create: the pose model is picked, the exact PNG arrives, the words go into Your idea.
    const sent = await js('document.querySelector("#poCanvas").toDataURL()');
    assert(sent !== whole, 'the picture is the close-up');
    await shot('pose-close-up');
    const told = await text('#poWords');
    assert(told && !/legs/.test(told), `the words are of the close-up (${told})`);
    await click('#poUse');
    await waitFor('document.querySelector("#view-create.active #imagePreview")?.naturalWidth === 832', 'Create has the pose');
    eq(await js('document.querySelector("#imagePreview").naturalHeight'), 1248, 'at the pose picture’s size');
    eq(await value('#targetSelect'), 'moss-image-pose', 'Create switched to the model that follows poses');
    eq(await text('#imageStepTitle'), 'Pose', 'the picture is the pose');
    eq(await value('#theme'), told, 'the pose words are in Your idea');
    const src = await js('document.querySelector("#imagePreview").src');
    assert(src.endsWith('.png'), 'stored as PNG');
    eq(Buffer.from(await (await fetch(src)).arrayBuffer()).toString('base64'), sent.split(',')[1], 'Create has the very picture Pose drew');
    assert(!(await text('#roleHint')).includes('isn’t a stick figure'), 'a stick figure, close up: nothing to say');
    // Any other picture works there, and the page says stick figures do better.
    await js(`(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 832, height: 1248 }); const g = c.getContext('2d'); g.fillStyle = '#b9a58c'; g.fillRect(0, 0, 832, 1248);
      const dt = new DataTransfer(); dt.items.add(new File([await new Promise(r => c.toBlob(r))], 'room.png', { type: 'image/png' }));
      const input = document.querySelector('#imageInput'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor('document.querySelector("#roleHint").textContent.includes("isn’t a stick figure")', 'says stick figures do better');
    // A second pose replaces the first one's words instead of piling up.
    await js('document.querySelector("#theme").value += ", a dancer in a green dress"; document.querySelector("#theme").dispatchEvent(new Event("input", { bubbles: true })); 1');
    await click('.tabs [data-view="pose"]');
    await click('#view-pose [data-preset="waving"]');
    await click('#poZoom [data-zoom-fit]'); // (a close-up chosen on purpose stays one until Fit)
    await saved();
    await click('#poUse');
    await waitFor('document.querySelector("#view-create.active") && document.querySelector("#theme").value.includes("right arm raised")', 'the new words arrived');
    const idea = await value('#theme');
    assert(!idea.includes('close-up') && !idea.includes('legs crossed') && idea.includes('a dancer in a green dress'), `the old pose words went, the rest stayed (${idea})`);
    // Delete asks first.
    await click('.tabs [data-view="pose"]');
    await click('#poRemove');
    await click('#poCancel');
    eq(await js('document.querySelectorAll("#poPages button").length'), 2, 'Cancel keeps the pose');
    await click('#poRemove');
    await click('#poDialog button[value="ok"]');
    await waitFor('document.querySelectorAll("#poPages button").length === 1', 'the pose is deleted');
    assert(await js('document.querySelector("#poRemove").disabled'), 'the last pose stays');
    // Zoomed in on the gap between two limbs the picture shows nobody: it is not sent, Pose says what to do.
    await waitFor('document.querySelector("#poStatus").textContent.startsWith("Save")', 'saved');
    await click('.tabs [data-view="create"]');
    eq(await js(`(async () => {
      const m = await import('/pose-figure.js'), book = await (await fetch('/api/poses')).json();
      const r = await fetch('/api/poses', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: book.revision, current: 0, pages: [{ ...m.newPose(), view: [0, 4, 10.068, 0, .015, .006] }] }) });
      return r.status;
    })()`), 200, 'a view between the legs is saved');
    await click('.tabs [data-view="pose"]');
    await waitFor(`fetch('/api/poses').then(r => r.json()).then(b => b.pages[0].view[2] > 10) && document.querySelector("#view-pose.active #poCanvas")?.offsetWidth > 0`, 'Pose shows it');
    await sleep(400);
    await click('#poUse');
    await toastText('Nobody is in the picture');
    assert(await js('Boolean(document.querySelector("#view-pose.active"))'), 'nothing was sent to Create');
    await click('#poZoom [data-zoom-fit]');
    assert((await saved()).view[2] < 2, 'Fit brings them back');
    assert(problems.length === before, problems.slice(before).join(' / '));
  });

  await test('pages come back: saves that fail or overlap, a window that closes, and pages deleted for good', async () => {
    await goto(`${APP}/#help`);
    const seen = await js(`(async () => {
      // A small book on a pretend server, and windows on it. (Every window but the one that asks counts as closed.)
      const real = navigator.locks.query.bind(navigator.locks);
      navigator.locks.query = async () => ({ held: [] });
      const page = (id, ...items) => ({ id, items }), wait = ms => new Promise(r => setTimeout(r, ms)), out = {};
      let n = 0, server, answer;
      const reset = (...pages) => { server = { versions: true, epoch: 'e' + ++n, revision: 1, pages, current: 0 }; answer = 'yes'; notes = []; };
      let notes = [];
      const read = async () => structuredClone(server);
      const open = async () => {
        const { pageKeeper } = await import('/page-keeper.js?window=' + ++n), w = { said: [] };
        const keeper = pageKeeper({ kind: 'sketch', what: 'Sketch', toast: t => w.said.push(t), read, get: () => w.book, set: book => { w.book = { ...w.book, ...book }; },
          api: async (url, { body }) => { if (answer === 'no') throw new Error('off'); notes.push(body.page); } });
        w.keeper = keeper;
        w.book = await keeper.opened(await read());
        w.edit = pages => { w.book.pages = pages; keeper.changed(); };
        w.save = () => keeper.save(async () => {
          const sent = structuredClone(w.book.pages), { revision } = w.book;
          await wait(30);
          if (answer === 'no') throw new TypeError('Failed to fetch');
          if (revision !== server.revision) throw Object.assign(new Error('changed'), { status: 409 });
          server = { ...server, pages: sent, revision: server.revision + 1 };
          if (answer === 'lost') throw new TypeError('Failed to fetch');
          return { revision: server.revision };
        }).then(r => { w.book.revision = r.revision; return true; }, () => false);
        return w;
      };
      const words = pages => pages.map(p => p.id + ':' + p.items.join('+')).join(' ');
      const later = async () => { await wait(450); const w = await open(); await w.save(); return words(server.pages); };

      reset(page('a', 1, 2));
      let w = await open();
      answer = 'no';
      w.edit([page('a', 1)]); await w.save();
      w.edit([page('a', 1, 2)]); await w.save();
      answer = 'yes';
      out.undone = await later();

      reset(page('a', 1, 2)); // (the save went through, and only its answer got lost)
      w = await open();
      answer = 'lost';
      w.edit([page('a', 1)]); await w.save();
      w.edit([page('a', 1, 2)]);
      await wait(450);
      answer = 'yes';
      out.undoneLost = await later();

      reset(page('a', 1));
      w = await open();
      answer = 'no';
      w.edit([page('new')]); await w.save();
      answer = 'yes';
      out.onlyOne = await later();

      reset(page('a', 1), page('b', 2));
      w = await open();
      w.edit([page('a', 1, 'last'), page('b', 2)]);
      w.keeper.leaving(w.book.pages[0]);
      w.edit([page('b', 2)]); await w.save();
      out.left = words(notes) + ' | ' + words(server.pages);

      reset(page('a', 1), page('b', 2));
      w = await open();
      answer = 'no';
      w.edit([page('a', 1, 'mine'), page('b', 2, 'mine')]); await w.save();
      await wait(100);
      new BroadcastChannel('prompt-maker-pages').postMessage({ kind: 'sketch', gone: ['a'] });
      await wait(100);
      w.keeper.changed();
      server = { ...server, pages: [page('b', 2)], revision: 2 };
      answer = 'yes';
      out.forGood = await later();

      reset(page('a', 1)); // Everything is deleted in another window, whose cleaning up ends late.
      w = await open();
      w.edit([page('a', 1, 'made since')]);
      await wait(400);
      new BroadcastChannel('prompt-maker-pages').postMessage({ epoch: server.epoch });
      await (await import('/page-keeper.js?window=wipe')).forgetPages(server.epoch);
      out.since = await later();
      navigator.locks.query = real;
      await (await import('/page-keeper.js?window=wipe')).forgetPages();
      return out;
    })()`);
    eq(seen.undone, 'a:1+2', 'an edit that was undone stays undone');
    eq(seen.undoneLost, 'a:1+2', 'also when the server had it after all');
    eq(seen.onlyOne, 'new:', 'the only page, deleted while the app was off, stays deleted');
    eq(seen.left, 'a:1+last | b:2', 'a deleted page is kept as it was at the very end');
    eq(seen.forGood, 'b:2+mine', 'a page deleted for good does not come back from another window');
    eq(seen.since, 'a:1+made since', 'what was made after everything was deleted stays');
  });

  await test('pages come back: Undo after a reload, deleted and earlier ones, two windows, and an edit that was never saved', async () => {
    const before = problems.length;
    const get = kind => fetch(`${APP}/api/${kind}`).then(r => r.json());
    const put = async (kind, book) => { const r = await fetch(`${APP}/api/${kind}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(book) }); assert(r.ok, `${kind}: ${r.status} ${await r.clone().text()}`); return r.json(); };
    const books = {};
    for (const kind of ['poses', 'sketches', 'scenes']) books[kind] = await get(kind);
    const box = (label, x) => ({ kind: 'rectangle', x, y: 200, w: 200, h: 160, ink: '#264533', weight: 8, fill: true, label });
    const sheet = (id, ...labels) => ({ id, frame: 'square', items: labels.map((l, i) => box(l, 60 + i * 240)) });
    const away = async () => { await cdp.send('Page.navigate', { url: 'about:blank' }); await sleep(200); };
    const labels = async () => (await get('sketches')).pages.map(p => p.items.map(o => o.label).join('+') || '-').join(' ');
    await away();
    await put('sketches', { ...(await get('sketches')), current: 0, pages: [sheet('uitest00001', 'a', 'b', 'c'), sheet('uitest00002', 'x')] });
    const open = async () => { await away(); await goto(`${APP}/#sketch`); await waitFor('document.querySelector("#skCanvas")?.offsetWidth', 'paper'); };
    const pickLast = () => js(`(() => { const c = document.querySelector('#skCanvas'); c.focus(); })()`);
    const saved = () => waitFor('document.querySelector("#skStatus").textContent === "Saved"', 'saved');
    const key = async (k, ctrl) => { await pickLast(); await press(k, { ctrl }); };
    const removeAll = async () => { await key('a', true); await click('#skDelete'); };
    // Undo goes on after a reload, and after another sketch was open.
    await open();
    await removeAll();
    await saved();
    eq(await labels(), '- x', 'everything on it is gone');
    await sleep(900); // (its steps are written a moment after)
    await open();
    await waitFor('!document.querySelector("#skUndo").disabled', 'Undo still knows');
    await click('#skPages button:nth-child(2)');
    assert(await js('document.querySelector("#skUndo").disabled'), 'the other sketch has steps of its own');
    await click('#skPages button:nth-child(1)');
    await waitFor('!document.querySelector("#skUndo").disabled', 'and these are still here');
    await click('#skUndo');
    await saved();
    eq(await labels(), 'a+b+c x', 'back after the reload');
    // Only looked at closer: Undo still knows after a reload.
    await key('+');
    await saved();
    assert((await get('sketches')).pages[0].view, 'zoomed in');
    await sleep(900);
    await open();
    await waitFor('!document.querySelector("#skRedo").disabled', 'Redo still knows, after a zoom');
    // Left and opened again: as it was, with what another window did meanwhile.
    const other = await get('sketches');
    await put('sketches', { ...other, pages: [other.pages[0], sheet('uitest00002', 'x', 'y')] });
    await click('.tabs [data-view="pose"]');
    await click('.tabs [data-view="sketch"]');
    await js('new Promise(r => setTimeout(r, 400))');
    await click('#skPages button:nth-child(2)');
    await saved();
    eq(await labels(), 'a+b+c x+y', 'the other window\'s mark is there');
    const back = await get('sketches');
    await put('sketches', { ...back, current: 0, pages: [sheet('uitest00001', 'a', 'b', 'c'), sheet('uitest00002', 'x')] });
    await open();
    // An earlier version: how it was before it was emptied, although Undo is not asked.
    await removeAll();
    await saved();
    await click('#skEarlier');
    await waitFor('document.querySelectorAll(".earlier[open] [data-list=\'this\'] .earlier-card").length > 0', 'earlier versions');
    await click('.earlier[open] [data-list="this"] .earlier-card .primary');
    await waitFor('!document.querySelector(".earlier[open]")', 'it closes');
    await saved();
    eq(await labels(), 'a+b+c x', 'the earlier version is back');
    // Deleted, and back.
    await click('#skRemove');
    await js('[...document.querySelectorAll("dialog[open] button")].find(b => /delete|ok|yes/i.test(b.textContent + b.value))?.click()');
    await waitFor('document.querySelectorAll("#skPages button").length === 1', 'deleted');
    await saved();
    await click('#skEarlier');
    await waitFor('document.querySelectorAll(".earlier[open] [data-list=\'deleted\'] .earlier-card canvas").length > 0', 'the deleted ones');
    await sleep(500);
    await shot('earlier-versions');
    await click('.earlier[open] [data-list="deleted"] .earlier-card .primary');
    await waitFor('document.querySelectorAll("#skPages button").length === 2', 'back');
    await saved();
    eq(await labels(), 'x a+b+c', 'the deleted sketch is back');
    // Another window saves while this one is open: a different sketch, then the same one.
    let theirs = await get('sketches');
    theirs.pages[0] = sheet('uitest00002', 'x', 'theirs');
    await put('sketches', theirs);
    await removeAll();
    await saved();
    eq(await labels(), 'x+theirs -', 'both windows\' work is there');
    theirs = await get('sketches');
    theirs.pages[1] = { ...theirs.pages[1], items: [box('same page', 60)] };
    await put('sketches', theirs);
    await click('#skUndo');
    await saved();
    eq(await labels(), 'x+theirs same+page a+b+c'.replace('same+page', 'same page'), 'a sketch both changed is kept twice');
    // An edit that never reached the server: the app was off, then the browser closed.
    await js(`(() => { const real = window.fetch; window.fetch = (url, o) => (String(url).includes('/api/sketches') && o?.method === 'PUT' ? Promise.reject(new TypeError('Failed to fetch')) : real(url, o)); })()`);
    await removeAll();
    await waitFor('document.querySelector("#skStatus").textContent.startsWith("Not saved")', 'it says so');
    eq(await labels(), 'x+theirs same page a+b+c', 'not on the server');
    await open();
    await toasted('They are back');
    await saved();
    eq(await labels(), 'x+theirs same page -', 'and now it is');
    // Pose and 3D scene the same way.
    for (const [kind, view, canvas, undo, status, button, edit] of [
      ['poses', 'pose', '#poCanvas', '#poUndo', '#poStatus', '#poEarlier', () => click('#view-pose [data-preset="sitting"]')],
      ['scenes', 'studio3d', '#scCanvas', '#scUndo', '#scStatus', '#scEarlier', () => js(`(() => { const t = document.querySelector('#scTitle'); t.value = 'Renamed'; t.dispatchEvent(new Event('change', { bubbles: true })); })()`)],
    ]) {
      await away();
      const was = await get(kind), first = { ...was.pages[0], ...(kind === 'poses' ? { floor: !was.pages[0].floor } : { name: 'Mine' }) }; // (not an untouched new one: that is not kept)
      await put(kind, { ...was, current: 0, pages: [first] });
      await goto(`${APP}/#${view}`);
      await waitFor(`document.querySelector('${canvas}')?.offsetWidth && !document.querySelector('${status}').textContent.startsWith('Opening')`, `${kind} open`, 15000);
      await sleep(500);
      await edit();
      await waitFor(`document.querySelector('${status}').textContent === 'Saved'`, `${kind} saved`);
      assert(JSON.stringify((await get(kind)).pages[0]) !== JSON.stringify(first), `${kind} changed`);
      await sleep(900);
      await away();
      await goto(`${APP}/#${view}`);
      await waitFor(`document.querySelector('${canvas}')?.offsetWidth && !document.querySelector('${undo}').disabled`, `${kind}: Undo after a reload`, 15000);
      await click(button);
      await waitFor('document.querySelectorAll(".earlier[open] [data-list=\'this\'] .earlier-card").length > 0', `${kind}: earlier versions`);
      await sleep(700);
      await shot(`earlier-${kind}`);
      await click('.earlier[open] .icon-btn');
      await click(undo);
      await waitFor(`document.querySelector('${status}').textContent === 'Saved'`, `${kind} saved again`);
      eq(JSON.stringify((await get(kind)).pages[0]), JSON.stringify(first), `${kind}: as it was`);
    }
    // 3D scene: a model whose save failed comes back with its file, and Undo has it after another scene was open.
    await away();
    const name = '3d-recovery.glb', file = path.join(tmp, name), shape = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
    const json = JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }], bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36 }] });
    const text3d = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4)), words = (...values) => Buffer.from(new Uint32Array(values).buffer);
    await fs.writeFile(file, Buffer.concat([words(0x46546c67, 2, 28 + text3d.length + 36, text3d.length, 0x4e4f534a), text3d, words(36, 0x004e4942), shape]));
    const scenes = await get('scenes');
    await put('scenes', { ...scenes, current: 0, pages: [{ ...scenes.pages[0], id: 'uiscene0001', name: 'One', items: [] }, { ...scenes.pages[0], id: 'uiscene0002', name: 'Two' }] });
    const openScene = async () => {
      await away();
      await goto(`${APP}/#studio3d`);
      await waitFor('document.querySelector("#scCanvas")?.offsetWidth && !document.querySelector("#scStatus").textContent.startsWith("Opening")', '3D scene open', 15000);
    };
    const kept = () => waitFor('document.querySelector("#scStatus").textContent === "Saved"', 'scene saved', 15000);
    await openScene();
    await js(`(() => { const real = window.fetch; window.fetch = (url, o) => (String(url).includes('/api/scene') && ['PUT', 'POST'].includes(o?.method) ? Promise.reject(new TypeError('Failed to fetch')) : real(url, o)); })()`);
    await setFiles('#scFile', [file]);
    await waitFor('document.querySelector("#scName").value === "3d-recovery"', 'the model is in');
    await waitFor('document.querySelector("#scStatus").textContent.startsWith("Not saved")', 'and not saved', 15000);
    await click('#scName'); // (someone is there: the browser asks before leaving)
    await sleep(500);
    await openScene();
    await toasted('They are back');
    await kept();
    let now = (await get('scenes')).pages[0];
    eq(now.items.length, 1, 'the model is back');
    eq((await fetch(`${APP}/api/scene-models/${now.items[0].model}`, { headers: { 'X-Scene-Model': '1' } })).status, 200, 'with its file');
    await js('document.querySelector("#scList [data-item]").click()');
    await click('#scDelete');
    await kept();
    await choose('#scPages', '1');
    await kept();
    await choose('#scPages', '0');
    await kept();
    await click('#scUndo');
    await kept();
    now = (await get('scenes')).pages[0];
    eq(now.items.length, 1, 'Undo has the model after another scene was open');
    await away();
    for (const [kind, { pages, current }] of Object.entries(books)) {
      await put(kind, { pages, current, revision: (await get(kind)).revision });
      await fetch(`${APP}/api/page-versions/${{ poses: 'pose', sketches: 'sketch', scenes: 'scene' }[kind]}`, { method: 'DELETE' });
    }
    await goto(`${APP}/#create`);
    assert(problems.length === before, problems.slice(before).join(' / '));
  });
  await test('new pictures go into the Library folder that is open, the one it was when they were asked for', async () => {
    const before = problems.length;
    const send = (url, method, body) => fetch(APP + url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => { const out = await r.text(); assert(r.ok, `${url}: ${out.slice(0, 200)}`); return JSON.parse(out); });
    const flowFile = JSON.parse(await fs.readFile(twoPicFile, 'utf8'));
    for (const id of ['11', '12', '13']) delete flowFile[id];
    const ready = await send('/api/workflows/prepare', 'POST', { json: flowFile });
    const flow = await send('/api/workflows', 'POST', { modelId: 'krea2-raw', name: 'Mock folders', prompt: ready.prompt, mapping: ready.mapping });
    const into = id => js(`(() => { const s = document.querySelector('#intoFolder'); s.value = ${q('ID')}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`.replace('"ID"', JSON.stringify(id)));
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(200);
    await goto(`${APP}/#create`);
    await waitFor('document.querySelector("#intoFolder").offsetWidth > 0', 'Create says where they go');
    eq(await value('#intoFolder'), '', 'in no folder yet');
    // A folder made right there: new work goes into it at once.
    const asked = (await (await fetch(APP + '/api/history')).json()).length;
    await into('new');
    await waitFor('document.activeElement?.id === "intoName"', 'the name box is ready to type in');
    await press('Escape');
    assert(!(await visible('#intoNew')) && await visible('#intoFolder'), 'Esc: no folder after all');
    await into('new');
    await type('#intoName', 'Film');
    await shot('new-folder-on-create');
    await press('Enter');
    await toastText('New work goes into Film');
    const film = (await (await fetch(APP + '/api/library-folders')).json()).folders.find(f => f.name === 'Film');
    eq(await value('#intoFolder'), film.id, 'it is the one chosen');
    eq((await (await fetch(APP + '/api/history')).json()).length, asked, 'Enter saved the name and started nothing');
    const shop = await send('/api/library-folders', 'POST', { name: 'Shop' });
    await reloadPage();
    await into(film.id);
    await click('.model-card[data-id="krea2-raw"]');
    await js(`(() => { const s = document.querySelector('#wfpSelect'); s.value = ${q(flow.id)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const items = () => fetch(APP + '/api/library-folders').then(r => r.json()).then(d => d.items);
    const newest = theme => fetch(APP + '/api/history').then(r => r.json()).then(h => h.find(e => e.theme === theme)?.variations[0].renders?.[0]?.id);
    const made = async theme => { for (const t = Date.now(); Date.now() - t < 20000; await sleep(100)) { const id = await newest(theme); if (id && (await items())[id] !== undefined) return (await items())[id]; } return (await items())[await newest(theme)] ?? null; };
    // Your own prompt renders at once.
    if (!(await js('document.querySelector("#manualMode").checked'))) await js('document.querySelector("#manualMode").click()');
    await js('document.querySelector("#createOptions").open && document.querySelector("#closeCreateOptions").click()');
    await sleep(300);
    await shot('new-pictures-into-folder');
    await type('#theme', 'a boat for the film');
    await click('#generateBtn');
    await waitFor('document.querySelector(".take .rtile")', 'it renders');
    // Another folder is chosen while it is still being made: the first stays where it was asked for.
    await into(shop.id);
    eq(await made('a boat for the film'), film.id, 'in the folder that was open');
    await waitFor('!document.querySelector(".take .rtile.running")', 'done');
    await type('#theme', 'a lamp for the shop');
    await click('#generateBtn');
    eq(await made('a lamp for the shop'), shop.id, 'and the next in the one chosen since');
    await waitFor('!document.querySelector(".take .rtile.running")', 'done');
    await click('.tabs [data-view="gallery"]');
    await waitFor(`document.querySelector('#reelFolders [data-folder="${shop.id}"]').classList.contains('active') && document.querySelectorAll('#reelGrid .reel-cell').length === 1`, 'the Library shows the same folder, with the picture in it');
    assert((await text('#reelFolders')).includes('New work goes into this folder'), 'the open folder says so');
    await shot('library-into-folder');
    await click(`#reelFolders [data-folder="${film.id}"]`);
    // No folder: as before.
    await click('.tabs [data-view="create"]');
    eq(await value('#intoFolder'), film.id, 'the folder opened in the Library is the one on Create');
    await into('');
    await type('#theme', 'a cloud for nobody');
    await click('#generateBtn');
    for (const t = Date.now(); !(await newest('a cloud for nobody')) && Date.now() - t < 20000;) await sleep(100);
    await sleep(300);
    eq((await items())[await newest('a cloud for nobody')], undefined, 'in no folder');
    // Two in line: each lands in the folder that was open at its own click.
    await waitFor('!document.querySelector(".take .rtile.running")', 'done');
    await into(film.id);
    await type('#theme', 'first in line');
    await click('#generateBtn');
    await into(shop.id);
    await type('#theme', 'second in line');
    await click('#generateBtn');
    await into('');
    eq(await made('first in line'), film.id, 'the first of two in line');
    eq(await made('second in line'), shop.id, 'the second of two in line');
    // A folder deleted meanwhile, in another window: the picture is still made, in no folder.
    const gone = await fetch(`${APP}/api/history`).then(r => r.json()).then(h => h.find(e => e.theme === 'a cloud for nobody'));
    const again = await fetch(`${APP}/api/render`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ historyId: gone.id, index: 0, versionIndex: 0, workflowId: flow.id, count: 1, folder: 'deleted-meanwhile' }) });
    assert(again.ok, `a deleted folder doesn't stop a render: ${again.status}`);
    await again.text();
    for (const t = Date.now(); Date.now() - t < 20000; await sleep(100)) if ((await fetch(`${APP}/api/history`).then(r => r.json())).find(e => e.id === gone.id).variations[0].renders.length === 2) break;
    const two = (await fetch(`${APP}/api/history`).then(r => r.json())).find(e => e.id === gone.id).variations[0].renders;
    eq(two.length, 2, 'made all the same');
    const placed = await items();
    assert(two.every(r => placed[r.id] === undefined), 'and in no folder');
    // Render again, from the picture on Create: beside the one it is made again from, whatever is open.
    await waitFor('!document.querySelector(".take .rtile.running")', 'done');
    await into(film.id);
    await click('.take .rtile img');
    await waitFor('!!document.querySelector(\'#lbInfo [data-lb="again"]\')', 'the picture is open');
    const from = await newest('second in line');
    await click('#lbInfo [data-lb="again"]');
    let pair = [];
    for (const t = Date.now(); pair.length < 2 && Date.now() - t < 20000; await sleep(100)) pair = (await fetch(`${APP}/api/history`).then(r => r.json())).find(e => e.theme === 'second in line').variations[0].renders;
    eq(pair.length, 2, 'made again');
    await sleep(300);
    eq((await items())[pair.find(r => r.id !== from).id], shop.id, 'in the folder of the first');
    await waitFor('!document.querySelector(".take .rtile.running")', 'done');
    // A job keeps the folder it was made with, to its end.
    const units = ['a job, one', 'a job, two'].map((label, run) => ({ label, image: null, run, status: 'pending', log: [], entries: [] }));
    await send('/api/jobs/folder-job', 'PUT', { id: 'folder-job', title: 'Folder job', request: '', createdAt: new Date().toISOString(), status: 'paused', why: 'Paused by you.', folder: null, into: film.id, seen: true, units,
      runs: units.map(u => ({ label: u.label, steps: [{ tool: 'set_theme', args: { text: u.label } }, { tool: 'generate', args: {} }] })) });
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(200);
    await goto(`${APP}/#jobs`);
    await waitFor('!!document.querySelector(".job[data-id=\'folder-job\'] [data-job=\'resume\']")', 'the job can be resumed');
    await into(shop.id);
    await click('.job[data-id="folder-job"] [data-job="resume"]');
    eq(await made('a job, one'), film.id, 'the job keeps its own folder');
    eq(await made('a job, two'), film.id, 'for every step');
    await waitFor('document.querySelector(".job[data-id=\'folder-job\'] .job-chip").textContent.includes("done")', 'the job is done', 30000);
    await send('/api/jobs/folder-job', 'DELETE');
    await click('.tabs [data-view="create"]');
    await waitFor('!document.querySelector(".take .rtile.running")', 'done');
    await js('document.querySelector("#manualMode").click()');
    for (const f of [film, shop]) await fetch(`${APP}/api/library-folders/${f.id}`, { method: 'DELETE' });
    await fetch(`${APP}/api/workflows/${flow.id}`, { method: 'DELETE' });
    assert(problems.length === before, problems.slice(before).join(' / '));
  });
  await test('the pose, sketch or scene behind a finished picture opens again, and makes a new picture beside the old one', async () => {
    const before = problems.length;
    const post = (url, body) => fetch(APP + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => { const out = await r.text(); assert(r.ok, `${url}: ${out.slice(0, 200)}`); return out; });
    const history = () => fetch(APP + '/api/history').then(r => r.json());
    const m = await import('../public/pose-figure.js');
    const page = m.newPose(), words = 'standing at ease, seen from the front';
    const books = {};
    for (const name of ['poses', 'sketches', 'scenes']) books[name] = await fetch(`${APP}/api/${name}`).then(r => r.json());
    const sketchPage = { frame: 'square', items: [{ kind: 'rectangle', x: 200, y: 200, w: 300, h: 300, ink: '#123abc', weight: 4, fill: true, label: '' }] };
    const dot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const { file: posed, kept } = JSON.parse(await post('/api/images', { image: dot, source: { kind: 'pose', page, words } }));
    assert(kept, 'the page is kept with the picture');
    const { file: drawn } = JSON.parse(await post('/api/images', { image: dot, source: { kind: 'sketch', page: sketchPage } }));
    const flowFile = JSON.parse(await fs.readFile(twoPicFile, 'utf8'));
    const ready = JSON.parse(await post('/api/workflows/prepare', { json: flowFile }));
    const flow = JSON.parse(await post('/api/workflows', { modelId: 'krea2-raw', name: 'Mock change', prompt: ready.prompt, mapping: ready.mapping }));
    await post('/api/generate', { modelId: 'krea2-raw', manual: true, theme: `a dancer in a green dress, ${words}`, imageFile: posed, images: [drawn], imageSlots: [{ label: 'Pose' }, { label: 'Room', optional: true }], variations: 1, aspectRatio: '1:1' });
    const old = (await history())[0];
    eq(old.imageFile, posed, 'a take with the pose');
    await post('/api/render', { historyId: old.id, index: 0, workflowId: flow.id, count: 1, seed: { mode: 'fixed', value: 4242 } });
    let first;
    for (const t = Date.now(); !first && Date.now() - t < 15000; await sleep(100)) first = (await history()).find(e => e.id === old.id).variations[0].renders?.[0];
    eq(first?.seed, 4242, 'rendered');
    const folder = JSON.parse(await post('/api/library-folders', { name: 'Change test' }));
    await post('/api/library-folders/move', { renderIds: [first.id], folderId: folder.id });
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(200);
    await goto(`${APP}/#gallery`);
    const tile = `#reelGrid .reel-cell[data-file="${first.files[0].file}"] .rtile`;
    await waitFor(`!!document.querySelector(${q(tile)})`, 'it is in the Library');
    await click(tile);
    await waitFor('document.querySelectorAll("[data-lb-change]").length === 2', 'both pictures it was made from can be changed');
    eq(await js('[...document.querySelectorAll("[data-lb-change]")].map(b => b.textContent).join("|")'), 'Change the pose in Picture 1|Change the sketch in Picture 2', 'named');
    // There and back.
    await click('[data-lb-change="0"]');
    await waitFor('document.querySelector("#view-pose.active .change-line")?.hidden === false', 'Pose opens, ready to change it');
    await click('#view-pose .change-line button');
    await waitFor('!document.querySelector("#lightbox").hidden', 'Back to the picture');
    eq(await text('#poUse'), 'Use on Create →', 'Pose is itself again');
    await click('[data-lb-change="0"]');
    await waitFor('document.querySelector("#view-pose.active .change-line")?.hidden === false', 'open once more');
    eq(await text('#poUse'), 'Make the new picture →', 'its button says what it does');
    // Leaving the page ends it: coming back, Pose is for a new pose again.
    await click('.tabs [data-view="create"]');
    await click('.tabs [data-view="pose"]');
    eq(await text('#poUse'), 'Use on Create →', 'left, so no change is going on');
    await click('.tabs [data-view="gallery"]');
    await click(tile);
    await click('[data-lb-change="0"]');
    await waitFor('document.querySelector("#view-pose.active .change-line")?.hidden === false', 'and begun again');
    // A render that can't start says so, and leaves no empty take behind.
    const takes = (await history()).length;
    await js(`window.realFetch = fetch; window.fetch = (url, o) => (url === '/api/render' ? Promise.resolve(new Response('{"error":"ComfyUI said no"}', { status: 400 })) : realFetch(url, o)); 1`);
    await click('#poUse');
    await toastText('ComfyUI said no');
    await js('window.fetch = realFetch; 1');
    eq((await history()).length, takes, 'nothing is left of it');
    eq(await text('#poUse'), 'Make the new picture →', 'and it can be tried again');
    await shot('change-pose');
    const book = () => fetch(APP + '/api/poses').then(r => r.json());
    const now = await book();
    const { id: own, ...same } = now.pages[now.current]; // (every page has an id of its own, for its earlier versions)
    assert(own, 'a page of its own');
    eq(JSON.stringify(same), JSON.stringify(page), 'the very pose of that picture');
    await click('#view-pose [data-preset="waving"]');
    await js(`(() => { const s = document.querySelector('#poFrame'); s.value = 'landscape'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await waitFor(`fetch('/api/poses').then(r => r.json()).then(b => JSON.stringify({ ...b.pages[b.current], id: undefined }) !== ${q(JSON.stringify(page))})`, 'posed another way');
    if (!(await js('document.querySelector("#poSay").checked'))) await click('#poSay');
    const uploads = comfy.uploads.length;
    await click('#poUse');
    await waitFor('document.querySelector("#view-gallery.active") && !document.querySelector("#lightbox").hidden', 'the new one comes up', 30000);
    const all = await history(), fresh = all[0], after = all.find(e => e.id === old.id), made = fresh.variations[0].renders[0];
    assert(fresh.id !== old.id && fresh.changedFrom.renderId === first.id, 'a take of its own');
    eq(JSON.stringify(after.variations), JSON.stringify(old.variations.map(v => ({ ...v, renders: [first] }))), 'the old one is as it was');
    eq(after.imageFile, posed, 'with its own pose');
    assert(fresh.imageFile !== posed && fresh.images[0] === drawn, 'only the pose is swapped');
    eq(made.seed, 4242, 'the same seed');
    const [wide, high] = made.asked.resolution.split(/[×x]/).map(Number);
    assert(wide > high && fresh.resolution === made.asked.resolution, `the pose is landscape now, and so is the picture (${made.asked.resolution})`);
    assert(made.text.startsWith('a dancer in a green dress') && !made.text.includes(words) && made.text.includes('arm raised'), `the old pose words made way for the new ones (${made.text})`);
    eq(comfy.uploads[uploads], `prompt-maker_${fresh.imageFile}`, 'ComfyUI got the new pose');
    assert(await js(`document.querySelectorAll('#lbStage img').length === 2`), 'side by side');
    await shot('change-side-by-side');
    const items = (await fetch(APP + '/api/library-folders').then(r => r.json())).items;
    eq(items[made.id], folder.id, 'in the same folder');
    eq(JSON.stringify((await fetch(`${APP}/api/image-sources/${posed}`).then(r => r.json())).page), JSON.stringify(page), 'the old pose is still behind the old picture');
    // The sketch of the new one, in the second slot.
    await click('[data-lb-change="1"]');
    await waitFor('document.querySelector("#view-sketch.active .change-line")?.hidden === false', 'Sketch opens');
    eq(await text('#skUse'), 'Make the new picture →', 'ready to make it');
    // Typing in the words is typing: it draws nothing and deletes nothing.
    await js('document.querySelector("#skCanvas").focus(); 1');
    await press('a', { ctrl: true });
    await js(`document.querySelector('#view-sketch .change-line details').open = true; document.querySelector('#view-sketch .change-line textarea').focus(); 1`);
    await press('Backspace');
    await press('z', { ctrl: true });
    await sleep(300);
    eq(await js(`fetch('/api/sketches').then(r => r.json()).then(b => b.pages[b.current].items.length)`), 1, 'the drawing is whole');
    await click('#skUse');
    await waitFor(`fetch('/api/history').then(r => r.json()).then(h => h[0].changedFrom?.renderId === ${q(made.id)} && h[0].variations[0].renders?.length === 1)`, 'made with the sketch', 30000);
    const third = (await history())[0];
    eq(third.imageFile, fresh.imageFile, 'the pose stays');
    assert((await fetch(`${APP}/api/image-sources/${third.images[0]}`).then(r => r.json())).kind === 'sketch', 'with a sketch of its own');
    // A 3D scene, sent as only its people's poses: it opens as that very scene, and goes out the same way.
    const { STARTERS } = await import('../public/studio3d-starters.js');
    const scene = STARTERS.find(x => x.page.items.some(i => i.kind === 'person')).page;
    const { file: staged, kept: keptScene } = JSON.parse(await post('/api/images', { image: dot, source: { kind: 'scene', page: scene, as: 'pose' } }));
    assert(keptScene, 'a scene is kept with its picture');
    await post('/api/generate', { modelId: 'krea2-raw', manual: true, theme: 'a quiet room', imageFile: staged, variations: 1, aspectRatio: '1:1' });
    const [roomTake] = await history();
    await post('/api/render', { historyId: roomTake.id, index: 0, workflowId: flow.id, count: 1, seed: { mode: 'fixed', value: 7 } });
    let roomRender;
    for (const t = Date.now(); !roomRender && Date.now() - t < 15000; await sleep(100)) roomRender = (await history()).find(e => e.id === roomTake.id).variations[0].renders?.[0];
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(200);
    await goto(`${APP}/#gallery`);
    await waitFor(`!!document.querySelector('#reelGrid .reel-cell[data-file="${roomRender.files[0].file}"] .rtile')`, 'the room is in the Library');
    await click(`#reelGrid .reel-cell[data-file="${roomRender.files[0].file}"] .rtile`);
    await waitFor('document.querySelectorAll("[data-lb-change]").length === 1', 'one button');
    eq(await text('[data-lb-change]'), 'Change the scene', 'for the scene');
    await click('[data-lb-change]');
    await waitFor('document.querySelector("#view-studio3d.active .change-line")?.hidden === false', '3D scene opens', 20000);
    const scenes = () => fetch(APP + '/api/scenes').then(r => r.json());
    await waitFor(`fetch('/api/scenes').then(r => r.json()).then(b => JSON.stringify({ ...b.pages[b.current], id: undefined }) === ${q(JSON.stringify(scene))})`, 'the very scene');
    eq(await value('#scKindOut'), 'pose', 'sent the way it was');
    await shot('change-scene');
    await click('#scUse');
    await waitFor(`fetch('/api/history').then(r => r.json()).then(h => h[0].changedFrom?.renderId === ${q(roomRender.id)} && h[0].variations[0].renders?.length === 1)`, 'made with the scene', 30000);
    eq((await fetch(`${APP}/api/image-sources/${(await history())[0].imageFile}`).then(r => r.json())).as, 'pose', 'and remembers it for the next change');
    assert((await scenes()).pages.length <= 3, 'no pile of copies');
    await waitFor('!document.querySelector("#lightbox").hidden', 'shown', 30000);
    await click('#lbClose');
    await waitFor(`!!document.querySelector('#reelGrid .reel-cell[data-file="${third.variations[0].renders[0].files[0].file}"] .rtile')`, 'back in the Library');
    await click(`#reelGrid .reel-cell[data-file="${third.variations[0].renders[0].files[0].file}"] .rtile`);
    // On Create: opening the take offers the pose there too, and Use on Create is as always.
    await waitFor('!document.querySelector("#lightbox").hidden', 'shown', 30000);
    await click('#lbInfo [data-lb="open"]');
    await waitFor('document.querySelector("#view-create.active") && !document.querySelector("#imageChange").hidden', 'Create offers it');
    eq(await text('#imageChange'), 'Change the pose', 'by name');
    eq(await text('#extraSlots [data-act="change"]'), 'Change the sketch', 'and the sketch');
    await js('document.querySelector("#imageChange").click()');
    await waitFor('Boolean(document.querySelector("#view-pose.active"))', 'Pose opens');
    eq(await text('#poUse'), 'Use on Create →', 'as always');
    // The poses, sketches and scenes as they were, for the tests after this one.
    await waitFor('document.querySelector("#poStatus").textContent.startsWith("Save")', 'saved');
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(200);
    for (const [name, { pages, current }] of Object.entries(books)) {
      const { revision } = await fetch(`${APP}/api/${name}`).then(r => r.json());
      const r = await fetch(`${APP}/api/${name}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pages, current, revision }) });
      assert(r.ok, `${name} are back: ${r.status}`);
    }
    await goto(`${APP}/#create`);
    // Deleting a take takes its page along.
    await js(`fetch('/api/history/${old.id}', { method: 'DELETE' }).then(r => r.json())`);
    await fetch(`${APP}/api/library-folders/${folder.id}`, { method: 'DELETE' });
    await fetch(`${APP}/api/workflows/${flow.id}`, { method: 'DELETE' });
    assert(problems.length === before, problems.slice(before).join(' / '));
  });
  await test('a photo dropped on Pose becomes a pose of the people in it', async () => {
    const before = problems.length;
    // Someone with an arm out to the side, as the photo model writes it.
    const m = await import('../public/pose-figure.js');
    const one = m.newPose('portrait').people[0].body, at = m.solve({ ...one, turn: { ...one.turn, lShoulder: [0, 0, 90] } }).at;
    const points = Array.from({ length: 70 }, () => [0, 0, 0]);
    for (const [i, name] of Object.entries({ 5: 'lShoulder', 6: 'rShoulder', 7: 'lElbow', 8: 'rElbow', 9: 'lHip', 10: 'rHip', 11: 'lKnee', 12: 'rKnee', 13: 'lAnkle', 14: 'rAnkle', 41: 'rWrist', 62: 'lWrist', 0: 'head', 3: 'head', 4: 'head' })) points[i] = [at[name][0] + (i === '3' ? .08 : i === '4' ? -.08 : 0), -at[name][1] - .18, -at[name][2] - (i === '0' ? .1 : 0)];
    const flat = points.map(([x, y, z]) => [48 + 110 * x / (z + 4), 48 + 110 * (y + 1) / (z + 4)]);
    const array = list => `array([${list.map(p => `[${p.map(n => n.toFixed(6)).join(', ')}]`).join(',\n       ')}], dtype=float32)`;
    comfy.setPhoto({ ready: false, things: JSON.stringify([[{ x: 10, y: 5, width: 60, height: 80, label: 'person', score: .9 }]]), people: `{'frames': [[{'pred_keypoints_3d': ${array(points)}, 'pred_keypoints_2d': ${array(flat)}, 'pred_cam_t': array([0., 1., 4.], dtype=float32)}]]}` });
    const drop = () => js(`(async () => {
      const c = document.createElement('canvas'); c.width = c.height = 96; const blob = await new Promise(r => c.toBlob(r));
      const data = new DataTransfer(); data.items.add(new File([blob], 'photo.png', { type: 'image/png' }));
      for (const type of ['dragover', 'drop']) document.querySelector('#view-pose').dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
    })()`);
    const book = () => fetch(APP + '/api/poses').then(r => r.json());
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(200);
    await goto(`${APP}/#pose`);
    await waitFor('document.querySelector("#poCanvas").offsetWidth', 'Pose is open');
    const had = (await book()).pages.length;
    // The first time, it says what it needs, and "Not now" changes nothing.
    await drop();
    await waitFor('document.querySelector(".photo-setup")?.open', 'what a photo needs');
    assert(/3 free files \(3\.6 GB\)/.test(await text('.photo-setup')), `says how much (${await text('.photo-setup')})`);
    await click('.photo-setup [data-no]');
    await waitFor('document.querySelector("#poPhoto").textContent === "From a photo"', 'ready again');
    eq((await book()).pages.length, had, 'nothing was made');
    // With the files there, the photo becomes a new pose, and ComfyUI keeps nothing of it.
    comfy.setPhoto({ ready: true, things: JSON.stringify([[{ x: 10, y: 5, width: 60, height: 80, label: 'person', score: .9 }]]), people: `{'frames': [[{'pred_keypoints_3d': ${array(points)}, 'pred_keypoints_2d': ${array(flat)}, 'pred_cam_t': array([0., 1., 4.], dtype=float32)}]]}` });
    await drop();
    await toastText('The pose from your photo');
    await waitFor('document.querySelector("#poStatus").textContent === "Saved"', 'saved');
    const now = await book(), made = now.pages[now.current];
    eq(now.pages.length, had + 1, 'a new pose');
    const arm = m.solve(made.people[0].body).at;
    assert(Math.abs(arm.lWrist[1] - arm.lShoulder[1]) < .05 && arm.lWrist[0] - arm.lShoulder[0] > .5, `the arm is out to the side (${arm.lWrist})`);
    assert(await js('!document.querySelector("#poTraceBox").hidden'), 'the photo can be shown behind it');
    assert(!Object.values(comfy.history).some(h => JSON.stringify(h.prompt).includes('prompt-maker_photo')), 'nothing of the photo stays in ComfyUI');
    // A drag that is still going when the photo has been read belongs to the pose it began on.
    comfy.setPhoto({ ready: true, wait: 700, things: JSON.stringify([[{ x: 10, y: 5, width: 60, height: 80, label: 'person', score: .9 }]]), people: `{'frames': [[{'pred_keypoints_3d': ${array(points)}, 'pred_keypoints_2d': ${array(flat)}, 'pred_cam_t': array([0., 1., 4.], dtype=float32)}]]}` });
    await click('#poNew');
    await waitFor('document.querySelector("#poStatus").textContent === "Saved"', 'the new pose is saved');
    const mine = await book(), [bx, by, bw, bh] = await js('(e => { e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })(document.querySelector("#poCanvas"))');
    const press = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x: bx + bw * x, y: by + bh * y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await drop();
    await press('mousePressed', .05, .05);
    await press('mouseMoved', .12, .05);
    await sleep(2500);
    eq(await js('document.querySelectorAll("#poPages button").length'), mine.pages.length, 'waits for the drag');
    await press('mouseMoved', .2, .05);
    await press('mouseReleased', .2, .05);
    await waitFor(`document.querySelectorAll("#poPages button").length === ${mine.pages.length + 1}`, 'the photo’s pose arrives after the drag');
    await waitFor('document.querySelector("#poStatus").textContent === "Saved"', 'saved');
    const both = await book(), came = m.solve(both.pages.at(-1).people[0].body).at;
    assert(Math.abs(came.lWrist[1] - came.lShoulder[1]) < .05, 'the new pose is the photo’s');
    eq(JSON.stringify(both.pages[mine.current].people), JSON.stringify(mine.pages[mine.current].people), 'and the old one kept its figure');
    for (let i = 0; i < 2; i++) { await click('#poRemove'); await click('#poDialog [value=ok]'); await sleep(150); }
    // Nobody in it: says so.
    comfy.setPhoto({ ready: true, things: '[[]]', people: '' });
    await drop();
    await toastText('No people were found');
    eq((await book()).pages.length, had + 1, 'no empty pose');
    comfy.setPhoto(null);
    await click('#poRemove');
    await click('#poDialog [value=ok]');
    eq(problems.slice(before).join(' / '), '', 'no errors');
  });

  await test('Pose reaches Create with ComfyUI off, and a scene that takes its place takes its words out', async () => {
    const before = problems.length, theme = await value('#theme');
    // With its workflow set up, Create shows the choice of pose models too, and nobody knows which of them are here.
    const post = async (url, body) => (await fetch(APP + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
    const flow = await post('/api/workflows', { ...await post('/api/workflows/prepare', { starter: 'moss-image-pose/pose.json' }), modelId: 'moss-image-pose' });
    assert(flow.id, `the pose workflow is there (${JSON.stringify(flow).slice(0, 200)})`);
    await comfy.stop();
    try {
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await sleep(200);
      await goto(`${APP}/#create`);
      await js(`{ localStorage.removeItem('pm.poseWords'); const t = document.querySelector('#theme'); t.value = 'a red coat'; t.dispatchEvent(new Event('input', { bubbles: true })); } 1`);
      await choose('#targetSelect', 'krea2-raw');
      await sleep(1500); // Create has heard that ComfyUI is off
      await click('.tabs [data-view="pose"]');
      await waitFor('document.querySelector("#poCanvas").offsetWidth && document.querySelector("#poWords").textContent', 'Pose is open');
      const words = await text('#poWords');
      await click('#poUse');
      await toastText('Pose added to Create');
      eq(await value('#targetSelect'), 'moss-image-pose', 'it switched models without ComfyUI');
      eq(await value('#theme'), `a red coat, ${words}`, 'with the pose’s words');
      await click('.tabs [data-view="studio3d"]');
      await waitFor('document.querySelector("#scCanvas")?.offsetWidth && !document.querySelector("#scUse").disabled', '3D scene is open', 15000);
      await click('#scUse');
      await toastText('added to Create');
      await waitFor('document.querySelector("#view-create.active")', 'on Create');
      eq(await value('#theme'), 'a red coat', 'the old pose’s words are gone, yours stay');
      eq(problems.slice(before).filter(p => !/ComfyUI|502|Failed to load resource/.test(p)).join(' / '), '', 'no errors');
    } finally {
      await comfy.start();
      await fetch(`${APP}/api/workflows/${flow.id}`, { method: 'DELETE' });
      await js(`{ const t = document.querySelector('#theme'); t.value = ${q(theme)}; t.dispatchEvent(new Event('input', { bubbles: true })); } 1`);
    }
  });

  await test('3D scene drops and moves things, saves the camera and sends both pictures to Create', async () => {
    const before = problems.length;
    await goto(`${APP}/#create`);
    await click('.model-card[data-id="krea2-raw"]');
    const ready = () => waitFor('document.querySelector("#scCanvas")?.offsetWidth && !document.querySelector("#scUse").disabled', '3D picture ready', 15000);
    await click('.tabs [data-view="studio3d"]');
    await ready();
    const saved = async () => {
      await waitFor('document.querySelector("#scStatus").textContent === "Saved"', 'scene saved');
      const book = await fetch(APP + '/api/scenes').then(r => r.json());
      return book.pages[book.current];
    };
    const point = (x, y) => js(`(() => {
      const r = document.querySelector('#scCanvas').getBoundingClientRect();
      return { x: r.left + r.width * ${x}, y: r.top + r.height * ${y} };
    })()`);
    const drag = async (from, to, options = {}) => {
      assert(!from.err, from.err);
      for (const [type, pos] of [['mousePressed', from], ['mouseMoved', { x: from.x + 12, y: from.y }],
        ['mouseMoved', to], ['mouseMoved', to], ['mouseReleased', to]]) {
        await cdp.send('Input.dispatchMouseEvent', { type, ...pos, ...options, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
        await sleep(45);
      }
    };
    eq(await js('document.querySelectorAll("#scLibrary button").length'), 101, 'a person and 100 objects');
    eq(await js('document.querySelectorAll("#scStarters button").length'), 3, 'three ready scenes');
    const percent = '#scZoom [type=number]';
    const setZoom = async n => {
      await type(percent, String(n));
      await press('Enter');
      return saved();
    };
    eq(await value(percent), '100', 'old camera opens at 100%');
    const poses = await fetch(APP + '/api/poses').then(r => r.json());
    const people = poses.pages.flatMap(p => p.people);
    await waitFor(`document.querySelectorAll('#scPose option[value^="saved-"]').length === ${people.length}`, 'each saved person is available');
    await js('document.querySelector("#scCanvas").focus()');
    for (let i = 0; i < 3; i++) await press('ArrowDown');
    const low = await saved();
    assert(low.camera.from[1] < low.camera.target[1], 'looking up at the person');
    await drag(await point(.5, .45), await point(.58, .55));
    const slid = await saved();
    assert(slid.items[0].position[0] > .05, 'low drag moved the person sideways');
    eq(slid.items[0].position[1], 0, 'low drag kept the person on the floor');
    await click('#scUndo');
    await click('#scUndo');
    await saved();
    const zoomToFace = async y => {
      const face = await point(.5, y);
      await js(`(() => {
        const canvas = document.querySelector('#scCanvas');
        for (let i = 0; i < 10; i++) canvas.dispatchEvent(new WheelEvent('wheel', {
          clientX: ${face.x}, clientY: ${face.y}, deltaY: -900, cancelable: true
        }));
      })()`);
      const { camera } = await saved();
      assert(camera.from[1] > 1.6, 'zoom travels toward the face under the pointer');
      await click('#scUndo');
      const restored = await saved();
      eq(restored.camera.from.join(), '0,1.4,4', 'one undo reverses the wheel burst');
      eq(restored.camera.target.join(), '0,0.9,0', 'undo restores the original turning point');
      return camera.from[2];
    };
    const near = await zoomToFace(.128);
    assert(near > .14 && near < .22, 'stopped just outside the face');
    const number = async (selector, text) => {
      await type(selector, text);
      await press('Enter');
      await saved();
    };
    await number('#scAxes [aria-label="Position Z"]', '-6/2');
    const back = await zoomToFace(.188);
    assert(Math.abs(back + 3 - near) < .03, 'just as close to the face three metres farther back');
    await click('#scUndo');
    await saved();
    await click('#scStarters button:first-child');
    const cafe = await saved();
    assert(!('zoom' in cafe.camera), 'an old scene keeps its original camera');
    const close = await setZoom(200);
    eq(close.camera.zoom, 2, 'typed exactly 200%');
    eq(JSON.stringify(close.camera), JSON.stringify({ ...cafe.camera, zoom: 2 }), 'only the lens changed');
    await shot('3d-zoom');
    await viewport(390, 844, true);
    await js('document.querySelector("#view-studio3d .sk-board").scrollIntoView({block:"center"})');
    await shot('3d-zoom-phone');
    assert(await js(`document.documentElement.scrollWidth <= 390 &&
      [...document.querySelectorAll('.sc-tools button, #scZoom input')].every(el => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.left >= 0 && r.right <= 390;
      })`), 'all picture tools fit on the phone');
    await viewport(1440, 900);
    await js('scrollTo(0, 0)');
    // The left person's head at (.265, .315) is now close to the left edge.
    await click('[data-sc-tool="rotate"]');
    const zoomHead = await point(.03, .13);
    await drag(zoomHead, { x: zoomHead.x + 35, y: zoomHead.y });
    eq((await saved()).items[0].rotation[1], 111, 'picked the person under the pointer at 200%');
    await click('#scUndo');
    await saved();
    await click('#scZoom [data-zoom-slide]');
    eq(await js('document.querySelector("#scCanvas").dataset.tool'), 'slide', 'Slide replaces the handles');
    await drag(zoomHead, { x: zoomHead.x + 50, y: zoomHead.y + 12 });
    const pan = await saved();
    eq(JSON.stringify(pan.items), JSON.stringify(cafe.items), 'Slide cannot move the person');
    // Follow the actual point on the head through the two saved cameras.
    const T = await import('../public/vendor/three/three.module.min.js');
    const { buildItem, release } = await import('../public/studio3d-models.js');
    const lens = ({ from, target, zoom = 1, fov }) => {
      const camera = new T.PerspectiveCamera(fov, 1248 / 832);
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
      camera.position.fromArray(from);
      camera.lookAt(...target);
      camera.updateMatrixWorld();
      return camera;
    };
    const ray = new T.Raycaster(), seated = buildItem(cafe.items[0]);
    ray.setFromCamera({ x: -.94, y: .74 }, lens(close.camera));
    const grabbed = ray.intersectObject(seated)[0].point.project(lens(pan.camera));
    release(seated);
    const after = await point((1 + grabbed.x) / 2, (1 - grabbed.y) / 2);
    assert(Math.hypot(after.x - zoomHead.x - 50, after.y - zoomHead.y - 12) < 1, 'the head stayed under the pointer');
    await press('Escape');
    eq(await js('document.querySelector("#scCanvas").dataset.tool'), '', 'Escape leaves Slide');
    await click('#scZoom [data-zoom-fit]');
    const fit = await saved();
    eq(await value(percent), '100', 'Fit resets the lens');
    const fitted = lens(fit.camera);
    for (const item of fit.items) {
      const model = buildItem(item), box = new T.Box3().setFromObject(model, true);
      release(model);
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        const p = new T.Vector3(x, y, z).project(fitted);
        assert(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) < 1, item.name + ' fits entirely');
      }
    }
    await click('#scUndo');
    eq(JSON.stringify((await saved()).camera), JSON.stringify(pan.camera), 'one undo restores the crop');
    await click('#scUndo');
    await click('#scUndo');
    eq(JSON.stringify((await saved()).camera), JSON.stringify(cafe.camera), 'original view restored');
    const head = await point(.265, .315);
    await click('[data-sc-tool="view"]');
    await drag(head, { x: head.x + 38, y: head.y + 8 });
    const turnedView = await saved();
    assert(Math.abs(turnedView.camera.from[0] - cafe.camera.from[0]) > 1, 'turned the view over a person');
    eq(JSON.stringify(turnedView.items), JSON.stringify(cafe.items), 'no one moved with the camera');
    await click('#scUndo');
    eq((await saved()).camera.from.join(), cafe.camera.from.join(), 'undo restores the view');
    await js('document.querySelector("#scCanvas").focus()');
    await press('e');
    await drag(head, { x: head.x - 60, y: head.y + 40 });
    const person = (await saved()).items[0];
    eq(person.rotation.join(), '0,16,0', 'horizontal drag turns the seated person without tilting');
    eq(person.position.join(), cafe.items[0].position.join(), 'still seated in the same spot');
    await click('#scRight');
    eq((await saved()).items[0].rotation[1], 106, 'quarter turn');
    await click('#scUndo');
    await click('#scUndo');
    eq((await saved()).items[0].rotation[1], 76, 'one undo per turn');
    // Near the green and red crossing at the person's feet.
    const green = await point(.25, .9);
    await drag(green, { x: green.x + 25, y: green.y }, { pointerType: 'pen', modifiers: 8 });
    const ring = (await saved()).items[0];
    assert(Math.abs(ring.rotation[1] - 76) > 10 && Math.abs(ring.rotation[0]) + Math.abs(ring.rotation[2]) < .001, 'green ring wins');
    assert(Math.abs(Math.sin((ring.rotation[1] - 76) * Math.PI / 15)) < .001, 'Shift snaps the pen drag');
    eq(ring.position.join(), person.position.join(), 'ring kept the person in place');
    await click('#scUndo');
    await saved();
    const pot = await point(.134, .65);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    try {
      const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      await touch('touchStart', pot);
      await touch('touchMove', { x: pot.x + 50, y: pot.y + 12 });
      await touch('touchEnd');
    } finally { await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }); }
    const plant = scene => scene.items.find(i => i.prop === 'house-plant');
    const turnedPlant = plant(await saved());
    assert(Math.abs(turnedPlant.rotation[1] - 80) < .01, 'finger turns another object directly');
    eq(turnedPlant.position.join(), plant(cafe).position.join(), 'plant stayed put');
    await click('#scUndo');
    await saved();
    await click('[data-sc-tool="rotate"]');
    // Aim at the side of the left cup, just below its rim.
    await setZoom(200);
    await drag(await locate('#scLibrary [data-add="cup-and-saucer"]'), await point(.382, .598));
    const served = await saved();
    eq(served.items.length, cafe.items.length + 1, 'another cup landed');
    const cup = served.items.at(-1);
    eq(cup.prop, 'cup-and-saucer', 'dropped a cup');
    assert(Math.abs(cup.position[1] - .74) < .001, 'cup beside the first cup rests on the table');
    await choose('#scPages', '0');
    await choose('#scFrame', 'landscape');
    eq((await saved()).frame, 'landscape', 'scene shape saved before adding items');
    await drag(await locate('#scLibrary [data-add="person"]'), await point(.27, .9));
    await drag(await locate('#scLibrary [data-add="dining-chair"]'), await point(.75, .9));
    const placed = await saved();
    eq(placed.items.map(i => i.prop || i.kind).join(), 'person,person,dining-chair', 'both drops landed');
    assert(placed.items[1].position[0] < 0 && placed.items[2].position[0] > 0, 'landed on opposite sides');
    await drag(await point(.5, .45), await point(.56, .45));
    const moved = await saved();
    assert(moved.items[0].position[0] > .05, 'dragging the person moved them');
    const zoomed = await setZoom(200);
    eq(zoomed.camera.zoom, 2, 'exact zoom saved');
    await reloadPage();
    await ready();
    eq(await value('#scFrame'), 'landscape', 'the shape reopened');
    eq(await value(percent), '200', 'the zoom reopened');
    eq(await js('document.querySelectorAll("#scList [data-item]").length'), 3, 'the people and object reopened');
    eq(await value('#scAxes [aria-label="Position X"]'), String(Number(moved.items[0].position[0].toFixed(4))), 'move survived reload');
    await click('#scDelete');
    eq((await saved()).items.length, 2, 'deleted the picked person');
    await press('z', { ctrl: true });
    eq((await saved()).items.length, 3, 'Ctrl+Z after clicking Delete restores the person');
    eq(await value('#scAxes [aria-label="Size Y"]'), '100', 'normal height');
    await js('document.querySelector(\'#scAxes [aria-label="Size Y"]\').select()');
    await cdp.send('Input.insertText', { text: '120' });
    const background = await point(.32, .04); // At 200% the second person fills the left corner.
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp.send('Input.dispatchMouseEvent', { type, ...background, button: 'left', clickCount: 1 });
    }
    eq((await saved()).items[0].scale.join(), '1.2,1.2,1.2', 'height keeps the same scale on all axes');
    await number('#scAxes [aria-label="Size Y"]', '100');
    await choose('#scPose', 'saved-' + (people.length - 1));
    const copied = (await saved()).items[0].body;
    eq(JSON.stringify(copied.turn), JSON.stringify(people.at(-1).body.turn), 'copied only the body');
    assert(!('seat' in copied) && !('place' in copied), 'the seat and placement stay in Pose');
    await choose('#scPose', 'waving');
    await choose('#view-studio3d [data-sc-hand="1"]', 'point');
    eq((await saved()).items[0].body.hands[1], 'point', 'the hand choice is saved');
    await click('#scPosing');
    assert(await visible('#scGuides'), 'pose dots are visible while editing');
    const check = async pose => {
      // Read WebGL in the frame it draws, before the browser clears the buffer.
      await js(`new Promise(resolve => {
        document.querySelector('${pose ? '#scShowPoses' : '#scShowScene'}').click();
        requestAnimationFrame(() => {
          const canvas = document.querySelector('${pose ? '#scPreview' : '#scCanvas'}');
          const ctx = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d');
          ctx.drawImage(canvas, 0, 0);
          window.scenePixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          resolve();
        });
      })`);
      const old = await js('document.querySelector("#imagePreview").src');
      await click('#scUse');
      await waitFor(`document.querySelector("#view-create.active #imagePreview")?.naturalWidth === 1248 && document.querySelector("#imagePreview").src !== ${q(old)}`, 'Create has the new PNG', 15000);
      const info = await js(`(async () => {
        const img = document.querySelector('#imagePreview');
        await img.decode();
        const ctx = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext('2d');
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, img.naturalWidth, img.naturalHeight).data;
        let ink = 0, black = 0;
        for (let i = 0; i < data.length; i += 16) {
          if (data[i] + data[i+1] + data[i+2] < 12) black++;
          if (Math.max(data[i], data[i+1], data[i+2]) - Math.min(data[i], data[i+1], data[i+2]) > 45) ink++;
        }
        const same = data.every((v, i) => v === window.scenePixels[i]);
        delete window.scenePixels;
        return { width: img.naturalWidth, height: img.naturalHeight, png: img.src.endsWith('.png'), ink, black, same };
      })()`);
      eq(info.width, 1248, 'camera width');
      eq(info.height, 832, 'camera height');
      assert(info.same, 'every exported pixel matches the zoomed ' + (pose ? 'stick figures' : 'scene'));
      assert(info.png && info.ink > 250, 'a nonblank PNG');
      eq(info.black > 180000, pose, 'only the pose picture has a black background');
    };
    await check(false);
    await click('.tabs [data-view="studio3d"]');
    await ready();
    await choose('#scKindOut', 'pose');
    await waitFor('document.querySelector("#scPreview").width === 1248', 'pose preview has the camera shape');
    assert(await js(`['width', 'height', 'x', 'y'].every(k =>
      document.querySelector('#scPreview').getBoundingClientRect()[k] === document.querySelector('#scCanvas').getBoundingClientRect()[k])`), 'stick figures fill the picture');
    await click('#scShowScene');
    assert(!(await visible('#scPreview')), 'back to the scene');
    await click('#scShowPoses');
    assert(await visible('#scPreview'), 'back to the pose picture');
    await drag(await locate('#scLibrary [data-add="person"]'), await point(.85, .85));
    eq((await saved()).items.length, 4, 'library drop while viewing stick figures');
    assert(!(await visible('#scPreview')), 'dropping opens the scene for arranging');
    eq(await value('#scKindOut'), 'pose', 'looking at the scene keeps the export choice');
    await check(true);
    eq(await text('#imageStepTitle'), 'Pose', 'Create uses the guide as a pose');
    assert(problems.length === before, problems.slice(before).join(' / '));
  });

  await test('3D scene Properties edit, scrub, reset and paste in a single undo step', async () => {
    await goto(APP + '/#studio3d');
    await waitFor('document.querySelector("#scCanvas")?.offsetWidth', 'scene visible', 15000);
    await click('#scNew');
    const saved = async () => {
      await waitFor('document.querySelector("#scStatus").textContent === "Saved"', 'saved');
      const book = await fetch(APP + '/api/scenes').then(r => r.json());
      return book.pages[book.current].items[0];
    };
    const y = '#scAxes [aria-label="Turn Y"]';
    await type(y, '45+15');
    await press('Enter');
    eq((await saved()).rotation[1], 60, 'sum');
    await click('#scAxes [data-insp-copy]');
    await click('#scAxes [aria-label="Reset Turn"]');
    eq((await saved()).rotation[1], 0, 'reset');
    await click('#scAxes [data-insp-paste]');
    eq((await saved()).rotation[1], 60, 'paste');
    const handle = await locate('#scAxes .insp-box:has([aria-label="Turn Y"]) b');
    const mouse = (type, dx) => cdp.send('Input.dispatchMouseEvent', { type, x: handle.x + dx, y: handle.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1 });
    for (const abort of [true, false]) {
      await mouse('mousePressed', 0);
      await mouse('mouseMoved', 10);
      await mouse('mouseMoved', 30);
      eq(await value(y), '75', 'scrub uses total travel');
      if (abort) await press('Escape');
      await mouse('mouseReleased', 30);
      eq((await saved()).rotation[1], abort ? 60 : 75, 'release or cancel');
    }
    await click('#scUndo');
    eq((await saved()).rotation[1], 60, 'one undo');
    await shot('3d-properties');
    await click('#scPosing');
    await choose('#scPart', 'lKnee');
    await type('#scSliders input', '180');
    await press('Enter');
    eq((await saved()).body.turn.lKnee[0], 160, 'joint limit');
    await click('#scUndo');
    eq((await saved()).body.turn.lKnee[0], 0, 'joint undo');
  });

  async function freshScene() {
    await goto(APP + '/#studio3d');
    await waitFor('document.querySelector("#scCanvas")?.offsetWidth', 'scene visible', 15000);
    await click('#scNew');
    const saved = async () => {
      await waitFor('document.querySelector("#scStatus").textContent === "Saved"', 'saved');
      const book = await fetch(APP + '/api/scenes').then(r => r.json());
      return book.pages[book.current];
    };
    const point = (x, y) => js(`(() => {
      const r = document.querySelector('#scCanvas').getBoundingClientRect();
      return { x: r.left + r.width * ${x}, y: r.top + r.height * ${y} };
    })()`);
    const mouse = (type, pos, modifiers = 0) => cdp.send('Input.dispatchMouseEvent', {
      type, ...pos, modifiers, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
    });
    const drag = async (a, b, modifiers, cancel = false) => {
      await mouse('mousePressed', a, modifiers);
      await mouse('mouseMoved', b, modifiers);
      if (cancel) await press('Escape');
      await mouse('mouseReleased', b, modifiers);
      await sleep(60);
    };
    return { saved, point, drag };
  }

  await test('3D scene multi', async () => {
    const { saved, point, drag } = await freshScene();
    await click('#scCopy');
    const start = (await saved()).items;
    const picked = () => count('#scList [data-item][aria-pressed=true]');
    const a = await point(.5, .4), b = { x: a.x + 35, y: a.y };
    await drag(a, a, 8);
    eq(await picked(), 2, 'Shift adds');
    await drag(a, a, 2);
    eq(await picked(), 1, 'Ctrl removes');
    await press('a', { ctrl: true });
    eq(await picked(), 2, 'Ctrl A');
    const x = '#scAxes [aria-label="Position X"]';
    eq(await value(x), '–', 'mixed');
    await type(x, '+=1');
    await press('Enter');
    eq((await saved()).items.map(i => i.position[0]).join(), '1,1.35', 'relative edit');
    await click('#scUndo');
    await click('[data-sc-tool=select]');
    await drag(await point(.02, .02), await point(.14, .08));
    eq(await picked(), 0, 'empty box');
    await drag(await point(.02, .02), await point(.96, .97));
    eq(await picked(), 2, 'box picks both');
    await click('[data-sc-tool=translate]');
    await drag(a, b, 0, true);
    eq(JSON.stringify((await saved()).items), JSON.stringify(start), 'Escape restores both');
    await drag(a, b);
    const moved = (await saved()).items;
    assert(moved[0].position[0] > .05 && Math.abs(moved[1].position[0] - moved[0].position[0] - .35) < 1e-6, 'moved together');
    await click('#scUndo');
    await click('[data-sc-tool=rotate]');
    await drag(a, b);
    eq((await saved()).items.map(i => i.rotation[1]).join(), '35,35', 'turned together');
    await click('#scUndo');
    await click('[data-sc-tool=scale]');
    await drag(a, b);
    assert((await saved()).items.every(i => i.scale[0] > 1.1), 'sized together');
    await click('#scCopy');
    eq((await saved()).items.length, 4, 'copied both');
    await click('#scDelete');
    eq((await saved()).items.length, 2, 'deleted both');
    await click('#scUndo');
    eq((await saved()).items.length, 4, 'undo restored both');
  });

  await test('3D scene hierarchy', async () => {
    const { saved, point, drag } = await freshScene();
    await click('#scGroup');
    await click('#scRename');
    await type('#scList input', 'Guests');
    await press('Enter');
    // Read the scene in the frame it draws and the pose preview at the same lens.
    // The export test above checks each preview against what arrives on Create.
    const pictures = () => js(`(async () => {
      const pictures = [];
      for (const kind of ['pose', 'picture']) {
        const format = document.querySelector('#scKindOut');
        format.value = kind;
        format.dispatchEvent(new Event('change'));
        await new Promise(requestAnimationFrame);
        pictures.push(document.querySelector(kind === 'pose' ? '#scPreview' : '#scCanvas').toDataURL());
      }
      return pictures;
    })()`);
    const original = await pictures();
    const group = (await saved()).items.find(i => i.kind === 'group');
    eq(group.name, 'Guests', 'inline name');
    const action = label => click('#scList [aria-label="' + label + '"]');
    await click('#scLibrary [data-add="person"]');
    const second = (await saved()).items.at(-1);
    assert((await pictures()).every((p, i) => p !== original[i]), 'both pictures show the second person');
    await action('Hide ' + second.name);
    assert((await pictures()).every((p, i) => p === original[i]), 'both pictures leave out hidden people and their shadows');
    await action('Show ' + second.name);
    await drag(await locate('#scList [data-row="' + second.id + '"] .sc-grip'), await locate('#scList [data-item="' + group.id + '"]'));
    eq((await saved()).items.find(i => i.id === second.id).parent, group.id, 'drag into group');
    await action('Fold Guests');
    eq(await count('#scList [data-row]:not([hidden])'), 1, 'folded');
    await action('Lock Guests');
    const a = await point(.5, .4);
    await drag(a, { x: a.x + 30, y: a.y });
    eq((await saved()).items.find(i => i.id === 'p1').position.join(), '0,0,0', 'lock keeps items fixed');
    await click('#scUndo');
    await action('Unlock Guests');
    await action('Hide Guests');
    assert(await js('document.querySelector("#scKindOut").options[1].disabled'), 'no hidden poses to send');
    await saved();
    await reloadPage();
    await waitFor('document.querySelector("#scCanvas")?.offsetWidth', 'scene reopened');
    await action('Show Guests');
    await action('Open Guests');
    await click('#scList [data-item="' + group.id + '"]');
    await shot('3d-hierarchy');
    await click('#scRight');
    assert((await saved()).items.filter(i => i.body).every(i => i.rotation[1] === 90), 'group turned');
    await click('#scUngroup');
    assert((await saved()).items.every(i => i.body && !i.parent), 'ungrouped');
  });

  await test('3D scene snap', async () => {
    const { saved, point, drag } = await freshScene();
    await click('#scSnap');
    await choose('#scSpace', 'local');
    await click('[data-sc-tool=rotate]');
    const a = await point(.5, .4), b = { x: a.x + 37, y: a.y };
    await drag(a, b);
    eq((await saved()).items[0].rotation[1], 30, '15 degree turn');
    await drag(a, b, 2);
    eq((await saved()).items[0].rotation[1], 67, 'Ctrl temporarily unsnaps');
    await click('[data-sc-tool=translate]');
    await drag(a, b);
    const pos = (await saved()).items[0].position;
    assert(pos[0] > 0 && pos.every(n => Number.isInteger(n * 4)), '25 cm steps');
    await click('#scUndo');
    await type('#scAxes [aria-label="Position Y"]', '2');
    await press('Enter');
    await click('#scLibrary [data-add="dining-table"]');
    await type('#scAxes [aria-label="Position X"]', '0');
    await press('Enter');
    await click('#scList [data-item="p1"]');
    await click('#scUnder');
    const y = (await saved()).items[0].position[1];
    await click('#scFloor');
    assert(Math.abs(y - (await saved()).items[0].position[1] - .75) < 1e-5, 'placed on the table and back on the floor');
  });

  await test('3D scene joints', async () => {
    const { saved, point, drag } = await freshScene();
    await click('#scPosing');
    const body = async () => (await saved()).items[0].body;
    const start = await body();
    const head = await point(.5, .128);
    const hover = async pos => {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pos });
      await sleep(60);
      return text('#scHover');
    };
    eq(await hover(head), 'Head', 'names the dot under the pointer');
    await drag(head, { x: head.x + 25, y: head.y + 25 });
    eq(await value('#scPart'), 'head', 'first press only picks');
    await drag(head, { x: head.x + 3, y: head.y });
    eq(JSON.stringify(await body()), JSON.stringify(start), 'no pose change before four pixels');
    const ring = { x: head.x + 27, y: head.y + 27 };
    eq(await hover(ring), 'Head · Lean', 'names the ring under the pointer');
    await shot('3d-rings');
    await drag(ring, { x: ring.x - 22, y: ring.y + 22 }, 0, true);
    eq(JSON.stringify(await body()), JSON.stringify(start), 'Escape cancels turn');
    await drag(ring, { x: ring.x - 22, y: ring.y + 22 });
    const changed = await body();
    assert(Math.abs(changed.turn.head[2]) > 5, 'blue ring turns Z');
    changed.turn.head[2] = start.turn.head[2];
    eq(JSON.stringify(changed), JSON.stringify(start), 'only one turn changed');
    await click('#scUndo');
    assert(await visible('#scGuides'), 'undo keeps posing open');
    const hand = await point(.317, .484);
    await drag(hand, hand);
    await drag(hand, { x: hand.x - 30, y: hand.y - 30 });
    const reached = await body();
    assert(reached.turn.rElbow.join() !== start.turn.rElbow.join(), 'hand reaches');
    eq(reached.turn.lElbow.join(), start.turn.lElbow.join(), 'other arm still');
    await js('document.querySelector(\'[data-ui-theme-choice="midnight"]\').click()');
    try {
      await viewport(390, 844, true);
      await js('document.querySelector("#view-studio3d .sk-board").scrollIntoView({block:"center"})');
      await shot('3d-pose-phone');
      await js('document.querySelector("#scSliders").scrollIntoView({block:"center"})');
      await shot('3d-properties-phone');
      assert(await js('document.documentElement.scrollWidth <= 390'), 'phone fits');
    } finally {
      await viewport(1440, 900);
      await js('document.querySelector(\'[data-ui-theme-choice="sage"]\').click()');
    }
  });

  await test('3D scene photo', async () => {
    const { saved } = await freshScene();
    const previous = await saved();
    const file = path.join(tmp, 'scene.png');
    await fs.writeFile(file, makePng(800, 600));
    await js(`(() => {
      const original = window.fetch;
      window.fetch = (path, opts) => path !== '/api/photo' ? original(path, opts) :
        Promise.resolve(Response.json(opts.method === 'GET' ? { missing: [] } :
          { people: [], things: [{name:'diningtable', box:[200, 315, 400, 150]}, {name:'cat', box:[1,2,3,4]}], fov: 48 }));
      window.restorePhoto = () => { window.fetch = original; };
    })()`);
    try {
      await setFiles('#view-studio3d input[accept="image/*"]', [file]);
      await waitFor('document.querySelector("#scTrace")?.offsetWidth', 'tracing photo');
      const scene = await saved();
      eq(scene.photoSize.join(), '800,600', 'shape preserved');
      eq(scene.camera.fov, 48, 'photo lens');
      eq(scene.items[0].prop, 'dining-table', 'table');
      assert(!JSON.stringify(scene).includes('data:'), 'no photo on disk');
      assert((await text('#toast')).includes('cat'), 'names omissions');
      await shot('3d-photo');
      await click('#scOverlay');
      assert(!(await visible('#scTrace')), 'compare without the photo');
      await click('#scOverlay');
      await js('document.querySelector("#scCanvas").focus()');
      await press('ArrowLeft');
      await saved();
      assert(!(await visible('#scTrace')), 'turning hides photo');
      await click('#scUndo');
      await click('#scUndo');
      eq(JSON.stringify(await saved()), JSON.stringify(previous), 'photo page undone');
      await click('#scRedo');
      eq((await saved()).frame, 'photo', 'photo page restored');
    } finally { await js('window.restorePhoto()'); }
  });

  await test('3D scene pins', async () => {
    const { saved, point, drag } = await freshScene();
    await click('[data-sc-pin=rWrist]');
    eq((await saved()).items[0].body.pins.join(), 'rWrist', 'pin saved');
    await reloadPage();
    await waitFor('document.querySelector("[data-sc-pin=rWrist]")?.checked', 'pin opened');
    await click('#scPosing');
    const a = await point(.658, .424), b = { x: a.x + 12, y: a.y - 18 };
    await drag(a, b);
    eq(await value('#scPart'), 'lElbow', 'forearm selects the elbow');
    const start = (await saved()).items[0].body;
    await drag(a, b);
    assert((await saved()).items[0].body.turn.lElbow.join() !== start.turn.lElbow.join(), 'forearm swings');
    await click('#scUndo');
    eq(JSON.stringify((await saved()).items[0].body), JSON.stringify(start), 'one undo');
    await shot('3d-pins');
  });

  await test('3D scene GLB', async () => {
    const { saved, point, drag } = await freshScene();
    await click('#scDelete');
    await saved();
    // A single textured triangle with an offset, in centimetres.
    const texture = makePng(8, 8);
    const coords = Buffer.from(new Float32Array([0,0,0, 100,0,0, 50,100,0, 0,0, 1,0, .5,1]).buffer);
    const bin = Buffer.concat([coords, texture, Buffer.alloc((4 - texture.length % 4) % 4)]);
    const json = JSON.stringify({
      asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, translation: [35, 75, 25] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 }, doubleSided: true }],
      textures: [{ source: 0 }], images: [{ bufferView: 2, mimeType: 'image/png' }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0,0,0], max: [100,100,0] },
        { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' }],
      bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 24 },
        { buffer: 0, byteOffset: 60, byteLength: texture.length }], buffers: [{ byteLength: bin.length }],
    });
    const data = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
    const words = (...values) => Buffer.from(new Uint32Array(values).buffer);
    const glb = Buffer.concat([words(0x46546c67, 2, 28 + data.length + bin.length, data.length, 0x4e4f534a), data, words(bin.length, 0x004e4942), bin]);
    const file = path.join(tmp, 'Triangle.glb');
    await fs.writeFile(file, glb);
    await setFiles('#scFile', [file]);
    await waitFor('document.querySelector("#scName").value === "Triangle"', 'GLB opened');
    const item = (await saved()).items[0];
    eq(item.kind, 'model', 'model in scene');
    eq(item.position[1], 0, 'on floor');
    const url = APP + '/api/scene-models/' + item.model, headers = { 'X-Scene-Model': '1' };
    eq((await fetch(url)).status, 403, 'app header required');
    const get = () => fetch(url, { headers });
    const served = await get();
    eq(served.headers.get('cache-control'), 'no-store', 'private file');
    assert(Buffer.from(await served.arrayBuffer()).equals(glb), 'exact saved model');
    await fs.unlink(file);
    await click('#scDelete');
    await saved();
    await click('#scUndo');
    await saved();
    assert(Buffer.from(await (await get()).arrayBuffer()).equals(glb), 'undo survives loss of original file');
    await reloadPage();
    await waitFor('document.querySelector("#scCanvas")?.offsetWidth', 'model reopened');
    await shot('3d-model');
    await click('#scCopy');
    await saved();
    await click('#scDelete');
    await saved();
    eq((await get()).status, 200, 'original still uses it');
    const a = await point(.5, .55);
    await drag(a, { x: a.x + 24, y: a.y });
    assert((await saved()).items[0].position[0] > 0, 'picture drag moves model');
    await type('#scAxes [aria-label="Size Y"]', '75');
    await press('Enter');
    eq((await saved()).items[0].scale[1], .75, 'size');
    await click('#scList [aria-label="Lock Triangle"]');
    assert(!(await visible('#scProperties')), 'locked model is not picked');
    await click('#scList [aria-label="Unlock Triangle"]');
    await click('#scList [aria-label="Hide Triangle"]');
    assert((await saved()).items[0].hidden, 'model hidden');
    await click('#scList [aria-label="Show Triangle"]');
    await click('#scList [data-item]');
    await click('#scDelete');
    await saved();
    eq((await get()).status, 200, 'the last use is gone, and the scene can still be brought back');
    await click('#scUndo');
    await saved();
    eq((await get()).status, 200, 'undo restores model');
    await click('#scRight');
    eq((await saved()).items[0].rotation[1], 90, 'model turns');
    await click('#scUndo');
    await saved();
    await js(`(async () => {
      const file = new File([await (await fetch('${url}', {headers:{'X-Scene-Model':'1'}})).blob()], 'Dropped.glb');
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      document.querySelector('#view-studio3d').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    })()`);
    await waitFor('document.querySelector("#scName").value === "Dropped"', 'GLB drop');
    eq((await saved()).items.length, 2, 'drop adds a model');
    await viewport(390, 844, true);
    try {
      await js('document.querySelector("#view-studio3d aside").scrollIntoView({block:"center"})');
      await shot('3d-model-phone');
      assert(await js('document.documentElement.scrollWidth <= 390'), 'phone fits');
    } finally { await viewport(1440, 900); }
  });

  await test('zoom: Sketch and Pose show, keep and send exactly the part you choose', async () => {
    const fill = (selector, value) => js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); e.blur(); })()`);
    const book = async (kind, status) => {
      await waitFor(`document.querySelector('${status}').textContent === 'Saved'`, `${kind} saved`);
      const b = await fetch(`${APP}/api/${kind}`).then(r => r.json());
      return b.pages[b.current];
    };
    const spot = (canvas, x, y) => js(`(() => { const c = document.querySelector('${canvas}'); c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return { x: r.left + r.width * ${x}, y: r.top + r.height * ${y} }; })()`);
    const drag = async (from, to) => {
      for (const [type, pos] of [['mousePressed', from], ['mouseMoved', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }], ['mouseMoved', to], ['mouseReleased', to]]) {
        await cdp.send('Input.dispatchMouseEvent', { type, ...pos, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
      }
      await sleep(80);
    };
    const pixel = (canvas, x, y) => js(`(() => { const c = document.querySelector('${canvas}'); return [...c.getContext('2d').getImageData(c.width * ${x}, c.height * ${y}, 1, 1).data].slice(0, 3).join(); })()`);

    const { revision } = await fetch(APP + '/api/sketches').then(r => r.json());
    const box = (x, y, ink) => ({ kind: 'rectangle', x, y, w: 200, h: 200, ink, weight: 4, fill: true, label: '' });
    const kept = await fetch(APP + '/api/sketches', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, current: 0, pages: [{ frame: 'square', items: [box(100, 100, '#bf3241'), box(700, 700, '#245aca')] }] }) });
    eq(kept.status, 200, 'a sketch with a red box and a blue one');
    await goto(`${APP}/#sketch`);
    await waitFor('document.querySelector("#skCanvas").offsetWidth', 'paper ready');
    eq(await value('#skZoom [type=number]'), '100', 'all of the paper');
    // 400% typed is 400%, around the middle: neither box is in the picture.
    await fill('#skZoom [type=number]', '400');
    let page = await book('sketches', '#skStatus');
    eq(page.view.join(), '4,384,384', 'exactly that, around the middle');
    assert((await text('#skView')).startsWith('Only what you see here'), 'says what goes');
    // Slide: drag the paper until the red box is there. The picture keeps its size, the sketch keeps its marks.
    await click('#skZoom [data-zoom-slide]');
    await drag(await spot('#skCanvas', .05, .05), await spot('#skCanvas', .95, .95));
    page = await book('sketches', '#skStatus');
    assert(Math.abs(page.view[1] - 153.6) < 2 && Math.abs(page.view[2] - 153.6) < 2, `the paper followed the pointer (${page.view})`);
    eq(await pixel('#skCanvas', .2, .2), '191,50,65', 'the red box, close up');
    eq(await js('document.querySelector("#skCanvas").width'), 1024, 'as big a picture as ever');
    eq(page.items.length, 2, 'both boxes are kept');
    // Close up, a mark is picked and moved where the pointer is.
    await click('#view-sketch [data-tool="select"]');
    await drag(await spot('#skCanvas', .2, .2), await spot('#skCanvas', .4, .2));
    page = await book('sketches', '#skStatus');
    assert(Math.abs(page.items[0].x - 151.2) < 1.5 && Math.abs(page.items[0].y - 100) < .5, `moved a fifth of what is in view (${page.items[0].x}, ${page.items[0].y})`);
    // Undo brings the mark back and leaves what you look at alone.
    await click('#skUndo');
    page = await book('sketches', '#skStatus');
    eq(page.items[0].x, 100, 'the mark is back');
    eq(page.view[0], 4, 'still close up');
    await shot('sketch-zoom');
    // A mark past the paper's edge moves up and down without jumping back onto the paper, and is saved.
    const off = await fetch(APP + '/api/sketches').then(r => r.json());
    await fetch(APP + '/api/sketches', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: off.revision, current: 0, pages: [{ frame: 'square', items: [box(-160, 300, '#bf3241'), box(5000, 0, '#245aca'), box(700, 700, '#245aca')] }] }) });
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(200);
    await goto(`${APP}/#sketch`);
    await waitFor('document.querySelector("#skCanvas").offsetWidth', 'reopened');
    await click('#view-sketch [data-tool="select"]');
    await drag(await spot('#skCanvas', .02, .4), await spot('#skCanvas', .02, .5));
    page = await book('sketches', '#skStatus');
    assert(Math.abs(page.items[0].x + 160) < 1.5 && page.items[0].y > 390, `only up and down (${page.items[0].x}, ${page.items[0].y})`);
    await fill('#skZoom [type=number]', '400');
    await book('sketches', '#skStatus');
    // What is on the paper is what Create gets.
    const seen = await js('document.querySelector("#skCanvas").toDataURL()');
    await click('#skUse');
    await waitFor('document.querySelector("#view-create.active #imagePreview")?.naturalWidth === 1024', 'Create has it');
    eq(Buffer.from(await (await fetch(await js('document.querySelector("#imagePreview").src'))).arrayBuffer()).toString('base64'), seen.split(',')[1], 'the very part in view');
    await goto(`${APP}/#sketch`);
    await waitFor('document.querySelector("#skCanvas").offsetWidth', 'reopened');
    eq(await value('#skZoom [type=number]'), '400', 'opens as you left it');
    await click('#skZoom [data-zoom-fit]');
    eq((await book('sketches', '#skStatus')).view, undefined, 'Fit: all of it again');
    // Ctrl + wheel zooms where the pointer is.
    const at = await spot('#skCanvas', .78, .78);
    await js(`document.querySelector('#skCanvas').dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -300, clientX: ${at.x}, clientY: ${at.y}, bubbles: true, cancelable: true }))`);
    eq(await pixel('#skCanvas', .78, .78), '36,90,202', 'the blue box stays under the pointer');
    await viewport(390, 844, true);
    assert(await js('document.documentElement.scrollWidth <= innerWidth && document.querySelector("#skZoom").getBoundingClientRect().right <= innerWidth'), 'the controls fit on a phone');
    await shot('sketch-zoom-phone');
    await viewport(1440, 900);

    await goto(`${APP}/#pose`);
    await waitFor('document.querySelector("#poCanvas").offsetWidth', 'Pose ready');
    for (const percent of ['40', '137', '600', '1200']) {
      await fill('#poZoom [type=number]', percent);
      const { view } = await book('poses', '#poStatus');
      assert(Math.abs(view[2] - percent / 100) < .003, `${percent}% is ${percent}% (${view[2]})`);
      eq(await value('#poZoom [type=number]'), percent, 'and says so');
    }
    await fill('#poZoom [type=number]', '200');
    const before = (await book('poses', '#poStatus'));
    await click('#poZoom [data-zoom-slide]');
    await drag(await spot('#poCanvas', .5, .5), await spot('#poCanvas', .7, .5)); // over the body: it slides, nobody is posed
    const after = (await book('poses', '#poStatus'));
    eq(JSON.stringify(after.people), JSON.stringify(before.people), 'nobody moved');
    assert(after.view[3] < before.view[3] - .05 && after.view[2] === before.view[2] && after.view[0] === before.view[0], `the picture slid (${before.view} to ${after.view})`);
    await shot('pose-zoom');
    await viewport(390, 844, true);
    assert(await js('document.documentElement.scrollWidth <= innerWidth && document.querySelector("#poZoom").getBoundingClientRect().right <= innerWidth'), 'the controls fit on a phone');
    await viewport(1440, 900);
    await click('#poZoom [data-zoom-fit]');
    await click('#poZoom [data-zoom-slide]');
  });

  await test('no console errors', async () => {
    assert(!problems.length, `console problems:\n      ${problems.join('\n      ')}`);
  });

  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? `, ${failed.length} failed` : ''}.`);
  if (appLog.includes('Error')) console.log(`\nApp server log:\n${appLog}`);
  const chromeExit = new Promise(r => chrome.once('exit', r));
  chrome.kill();
  installServer.close();
  app.kill();
  await Promise.race([chromeExit, sleep(3000)]);
  await mock.stop();
  await comfy.stop();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(failed.length ? 1 : 0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
