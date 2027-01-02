// Takes the guide's screenshots (docs/screenshots): sharp 1760x1100, no prompt text on screen.
// Needs two running copies of the app and Chrome (google-chrome) on this machine:
//   DEMO  (port 5320): an isolated folder with approved sample renders, empty prompts and seed 0.
//         Start it with PORT=5320 PROMPT_MAKER_DATA=<folder> SYSTEMCTL_BIN=/bin/false PROMPT_MAKER_ELEVENLABS=<address of tests/mock-elevenlabs.mjs> node server.js
//   CLEAN (port 5321): an empty data folder, isolated XDG_CONFIG_HOME/XDG_DATA_HOME, and service commands disabled.
//   Override DEMO, CLEAN and CDP_PORT for other local ports, CHROME_DIR for the browser profile. No conversation is generated for the Ask screenshot.
// Then:  node tests/screenshots.mjs create fine-tune shape-menu batch-tests batch-pose loras gallery render-again ratings into-folder recently-deleted sketch story pose change-pose 3d-scene ready-scenes earlier-versions models brain-picker your-picks brains sounds voices comfy-setup lms-setup model-files model-delete hugging-face ask desktop-shortcut optional-collections wipe wipe-progress model-update model-setup help   (pngs go to OUT, default /tmp/promptmaker-demo/shots)
// Look at every picture before it ships: no prompts or personal names. Models shows the chooser, not example prompts.
// shots.mjs: sharp 1760x1100 screenshots of the running demo apps, no prompt text on screen.
// usage: node screenshots.mjs <name>...   (names include create, camera, ratings, gallery and video-editor)
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT = process.env.OUT || '/tmp/promptmaker-demo/shots';
const DEMO = process.env.DEMO || 'http://127.0.0.1:5320'; // scrubbed demonstration data only
const CLEAN = process.env.CLEAN || 'http://127.0.0.1:5321'; // empty data folder
const sleep = ms => new Promise(r => setTimeout(r, ms));
await fs.mkdir(OUT, { recursive: true });

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.on = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && this.pending.has(d.id)) { const { res, rej } = this.pending.get(d.id); this.pending.delete(d.id); d.error ? rej(new Error(d.error.message)) : res(d.result); } };
  }
  static async connect(url) { const ws = new WebSocket(url); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }); return new Cdp(ws); }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => this.pending.set(id, { res, rej })); }
}

const PORT = Number(process.env.CDP_PORT) || 9333;
// Only ever photograph the approved sample. Chrome loops it as a synthetic webcam.
const camera = process.argv.slice(2).includes('camera') && path.resolve(OUT, 'demo-camera.y4m');
if (camera) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-loop', '1', '-i', path.join(import.meta.dirname, '../docs/renders/mountain-lake.webp'), '-pix_fmt', 'yuv420p', '-frames:v', '2', camera]);
const chrome = spawn('google-chrome', ['--headless=new', '--enable-unsafe-swiftshader', `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.env.CHROME_DIR || '/tmp/promptmaker-demo/chrome'}`, '--use-fake-device-for-media-stream', ...(camera ? [`--use-file-for-fake-video-capture=${camera}`] : []), '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-allow-origins=*', '--window-size=1760,1100', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
let target;
for (let i = 0; i < 60 && !target; i++) { await sleep(150); target = await fetch(`http://127.0.0.1:${PORT}/json/list`).then(r => r.json()).then(l => l.find(t => t.type === 'page')).catch(() => null); }
const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
await Promise.all(['Page.enable', 'Runtime.enable'].map(m => cdp.send(m)));
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1760, height: 1100, deviceScaleFactor: 1, mobile: false });
await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
const js = async expr => { const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const shot = async (name, clip) => {
  await js(`if (document.querySelector('#theme')) document.querySelector('#theme').placeholder = 'Describe your idea…';
    document.querySelector('#toast')?.setAttribute('hidden', ''); 1`); // skip transient startup notices from the mock services
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { x: 0, y: 0, width: 1760, height: clip, scale: 1 } } : {}) });
  await fs.writeFile(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
  console.log('saved', name);
};
const open = async (url, assistant = false) => {
  await cdp.send('Page.navigate', { url: 'about:blank' });
  await cdp.send('Page.navigate', { url });
  await sleep(1500);
  await js(`localStorage.setItem('pm.assistantOpen', ${JSON.stringify(String(assistant))}); localStorage.setItem('pm.deleteWarned','true'); localStorage.setItem('pm.uiTheme', JSON.stringify('sage'))`);
  await cdp.send('Page.reload');
  await sleep(3500);
  await js(`document.querySelector('#theme').placeholder = 'Describe your idea…'; 1`);
};

// show only pictures, a bit smaller so more of them fit
const clickBtn = (re) => js(`(() => { const vis = e => e.offsetParent; const b = [...document.querySelectorAll('button')].find(b => ${re}.test(b.textContent) && vis(b)); b?.click(); return !!b; })()`);
const pictures = async size => {
  await clickBtn('/^\\s*(📷\\s*)?Images\\s*$/'); await sleep(500);
  await js(`document.querySelectorAll('#reelRated button[aria-pressed="false"]').forEach(b => b.click()); 1`); await sleep(500); // all five ratings
  await js(`(() => { const r = [...document.querySelectorAll('input[aria-label="Picture size"]')].find(e => e.offsetParent); if (r) { r.value = ${size}; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); } return !!r; })()`);
};

// A song, two takes of rain and three of a line, made by tests/mock-elevenlabs.mjs (made: their ids in that order). clean() takes them away.
async function sampleSounds() {
  const ask = (path, method, body) => js(`fetch(${JSON.stringify(path)}, { method: '${method}', ${body ? `headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))}` : ''} }).then(r => r.json())`);
  await open(`${DEMO}/#voices`);
  if (!(await ask('/api/elevenlabs', 'POST', { key: 'good-key-1234' })).connected) throw new Error('start tests/mock-elevenlabs.mjs first');
  const found = (await ask('/api/elevenlabs/voices', 'GET')).voices[0];
  const voice = await ask('/api/elevenlabs/voices', 'POST', { id: found.id, owner: found.owner, name: 'Narrator', description: found.description });
  const make = async (title, star, body) => {
    const { id } = await ask('/api/sounds', 'POST', { ...body, key: title });
    let mine = [];
    for (let i = 0; i < 80 && mine.length < body.takes; i++) { await sleep(250); mine = (await ask('/api/sounds', 'GET')).sounds.filter(s => s.group === id); }
    for (const s of mine) await ask(`/api/sounds/${s.id}`, 'PATCH', { title, star: s.take === star });
    return mine.sort((a, b) => a.take - b.take).map(s => s.id);
  };
  const made = [...await make('Main theme', 1, { kind: 'music', text: 'theme', seconds: 30, takes: 1, instrumental: true }), ...await make('Rain on the roof', 0, { kind: 'effect', text: 'rain', seconds: 5, takes: 2 }), ...await make('Opening line', 2, { kind: 'speech', text: 'A line for the picture in the guide, about this long.', voice: voice.id, takes: 3 })];
  return { ask, voice, made, async clean() {
    for (const id of made) await ask(`/api/sounds/${id}`, 'DELETE');
    await ask(`/api/voice/voices/${voice.id}`, 'DELETE'); await ask('/api/elevenlabs', 'DELETE');
  } };
}

const steps = {
  // Set CLEAN to a fresh standalone preview and DEMO to a preview with
  // setup complete and an empty Library. Never photograph a working profile.
  async standalone() {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    for (const [url, state] of [[CLEAN, 'setup'], [DEMO, 'create']]) {
      await cdp.send('Page.navigate', { url });
      await sleep(1400);
      if (!await js(`(async () => {
        await document.fonts.ready;
        return !!document.querySelector('#${state}:not([hidden])') && !document.querySelector('#idea').value &&
          (await (await fetch('/api/history')).json()).length === 0;
      })()`)) throw new Error('Use clean standalone profiles for preview screenshots.');
      await shot('standalone-' + state);
    }
  },
  // DEMO points to an isolated preview with one scrubbed Library example.
  async ['standalone-details']() {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1380, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: DEMO + '/#library' });
    await sleep(1300);
    if (!await js(`(async () => {
      await document.fonts.ready;
      const entries = await (await fetch('/api/history')).json(), r = entries[0]?.variations[0].renders[0];
      return entries.length === 1 && !entries[0].theme && !r.text && r.recipe?.prompt === '' && r.recipe.seed === 0;
    })()`)) throw new Error('Use a standalone demo with one example, empty prompt and seed 0.');
    await js("document.querySelector('#grid button').click(); 1");
    await js("document.querySelector('#large').decode()");
    if (!await js(`(() => {
      const panel = document.querySelector('#viewer details');
      if (panel.open) return false;
      panel.querySelector('summary').click();
      const facts = Object.fromEntries([...panel.querySelectorAll('dt')].map(t => [t.textContent, t.nextElementSibling.textContent]));
      return panel.open && facts.Seed === '0' && facts.Sampler === 'res_multistep' && facts.Steps === '8' && facts.Shift === '3' && facts.Scheduler === 'simple';
    })()`)) throw new Error('Expected the saved settings of the example picture.');
    await sleep(300);
    await shot('standalone-details');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 1, mobile: true });
    if (!await js(`(() => {
      const viewer = document.querySelector('#viewer'), panel = viewer.querySelector('details');
      const fits = () => viewer.scrollWidth <= viewer.clientWidth && viewer.offsetWidth <= innerWidth;
      if (!fits()) return false;
      panel.querySelector('summary').click();
      return !panel.open && fits();
    })()`)) throw new Error('Saved settings should fit a phone, open and closed.');
  },
  async create() {
    await open(`${DEMO}/#create`);
    await js(`document.querySelector('.model-card[data-id="dirty-moss"]').click(); const shape = document.querySelector('#aspect'); shape.value = '1:1'; shape.dispatchEvent(new Event('change', { bubbles: true })); 1`);
    if (await js(`document.querySelector('#resolution').selectedOptions[0]?.textContent`) !== '★ Recommended · 1280×1280') throw new Error('Expected the recommended square size.');
    await sleep(1200);
    await js(`document.querySelector('#theme').value=''; document.querySelector('#theme').dispatchEvent(new Event('input',{bubbles:true})); 1`);
    await js("document.querySelector('#tabRenders').click(); 1");
    await pictures(240);
    await js(`document.querySelector('#modelGuide').open = false; document.querySelector('#modelChoice').open = false; document.querySelector('.director-steps').scrollTop = 0; 1`);
    await sleep(1200); await shot('create');
    await js(`document.querySelector('.model-card[data-id="krea2-raw"]').click(); 1`); // the demo workflow used by later shots
  },
  async camera() {
    await open(`${DEMO}/#create`);
    await cdp.send('Browser.grantPermissions', { origin: DEMO, permissions: ['videoCapture'] });
    await js("document.querySelector('#createCamera').click(); 1");
    for (let i = 0; i < 50 && !await js("document.querySelector('#cameraLive')?.videoWidth"); i++) await sleep(100);
    if (!await js("document.querySelector('#cameraLive')?.videoWidth && !document.querySelector('#cameraCapture').disabled")) throw new Error('The sample camera did not start.');
    await js("document.querySelector('#cameraVideo').click(); document.activeElement.blur(); 1");
    await sleep(500);
    await shot('camera');
    await js("document.querySelector('#cameraCancel').click(); 1");
    await cdp.send('Browser.resetPermissions');
    await sleep(300); // let Chrome release the mock camera before navigating
  },
  async ['fine-tune']() {
    await open(`${DEMO}/#create`);
    await js("document.querySelector('#openCreateOptions').click(); 1");
    await sleep(1000); await shot('fine-tune');
  },
  async ['loaded-models']() {
    await open(`${DEMO}/#settings`);
    await js(`document.querySelector('[data-settings-tab="memory"]').click(); document.querySelector('#sDataDir').hidden = true; 1`);
    await sleep(1600);
    if (!await js(`!!document.querySelector('#memoryList .mem-group')`)) throw Error('Expected the demo render model.');
    await shot('loaded-models');
  },
  async ['shared-render']() {
    await open(`${DEMO}/#history`);
    await js(`document.querySelector('.hcard[data-id="demo-takes"] button.open').click(); 1`);
    await sleep(700);
    await js(`document.querySelector('.shared-toggle[aria-expanded="false"]')?.click(); 1`);
    await sleep(900);
    if (!await js(`!!document.querySelector('#sharedRender .rb-params') && !document.querySelector('#theme').value && document.querySelectorAll('.take').length === 2 &&
        [...document.querySelectorAll('.take .prompt-text')].every(t => !t.textContent.trim())`)) throw Error('Expected two empty demo takes.');
    await shot('shared-render');
  },
  async ['live-thinking']() {
    await open(`${DEMO}/#settings`);
    await js(`document.querySelector('#sThinking').value = 'default'; document.querySelector('#settingsForm button[type="submit"]').click(); 1`);
    await sleep(600);
    await js(`document.querySelector('.tabs [data-view="create"]').click();
      document.querySelector('.model-card[data-id="krea2-raw"]').click();
      const brain = document.querySelector('#llmSelect'); brain.value = 'mock/thinker'; brain.dispatchEvent(new Event('change'));
      document.querySelector('#varSeg button[data-value="1"]').click();
      const idea = document.querySelector('#theme'); idea.value = 'Demo'; idea.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#generateBtn').click(); 1`);
    // Only the mock status panel, before any prompt arrives.
    for (let i = 0; i < 240; i++) {
      const clip = await js(`(() => {
        const words = document.querySelector('.take-thinking[open] .thinking-text');
        if (!words?.textContent.includes('framing') || document.querySelector('.take .prompt-text')?.textContent.trim()) return null;
        const r = document.querySelector('#stage').getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: words.getBoundingClientRect().bottom - r.y + 24, scale: 1 };
      })()`);
      if (clip) {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip });
        await fs.writeFile(`${OUT}/live-thinking.png`, Buffer.from(data, 'base64'));
        return;
      }
      await sleep(35);
    }
    throw Error('Expected the mock thinking message.');
  },
  async ['moss-pose']() {
    await open(`${DEMO}/#pose`);
    await js(`document.querySelector('#uiThemeButton').click(); document.querySelector('[data-ui-theme-choice=midnight]').click(); 1`);
    await js(`document.querySelector('#poSay').checked = false; document.querySelector('#poUse').click(); 1`);
    for (let i = 0; i < 80 && !(await js(`document.querySelector('#view-create').classList.contains('active')`)); i++) await sleep(100);
    await js(`if (!document.querySelector('#manualMode').checked) document.querySelector('#manualMode').click(); document.querySelector('#openCreateOptions').click(); 1`);
    await sleep(1200);
    const clip = await js(`(() => {
      if (document.querySelector('#theme').value || document.querySelectorAll('#poseModels input').length !== 10 ||
          !document.querySelector('#wfpPose').offsetWidth || !document.querySelector('#wfpModels').hidden ||
          !document.querySelector('#poseModels input:checked')?.value.includes('_sft_int8')) throw Error('Expected the default Pose picker with an empty idea.');
      const r = document.querySelector('#createOptions').getBoundingClientRect();
      return { x: r.x - 10, y: r.y - 10, width: r.width + 20, height: r.height + 20, scale: 1 };
    })()`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip });
    await fs.writeFile(`${OUT}/moss-pose.png`, Buffer.from(data, 'base64'));
    await js(`document.querySelector('#doneCreateOptions').click(); document.querySelector('#manualMode').click(); document.querySelector('#imageClear').click(); document.querySelector('.model-card[data-id="krea2-raw"]').click(); 1`);
  },
  // ⬇ Get more: the LoRAs made for the model. The DEMO copy asks the mock's made-up Civitai (PM_CIVITAI_API), never the real one.
  async loras() {
    await open(`${DEMO}/#create`);
    await js("document.querySelector('#openCreateOptions').click(); 1");
    await sleep(1000);
    await js(`document.querySelector('#wfpLoras [data-act="lora-get"]').click(); 1`);
    await sleep(3000); await shot('loras');
  },
  async gallery() {
    await open(`${DEMO}/#gallery`);
    await pictures(210);
    await js(`document.querySelector('#reelFilterToggle[aria-expanded="false"]')?.click(); 1`);
    for (const i of [0, 1]) await js(`document.querySelectorAll('#reelModels [data-model]:not([data-model=""])')[${i}].click(); 1`); // two models picked
    await js(`document.querySelectorAll('#reelGrid .rtile')[2].click(); document.querySelector('#lbClose').click(); document.activeElement.blur(); 1`);
    await sleep(1800); await shot('gallery');
  },
  // 🎨 Render again: three pictures picked in the Library, and the box with their settings.
  async ['render-again']() {
    await open(`${DEMO}/#gallery`);
    await pictures(210);
    await js(`document.querySelector('#reelSelect').click(); [...document.querySelectorAll('#reelGrid .reel-cell')].filter(c => /\\.webp$/.test(c.dataset.file || '')).slice(0, 3).forEach(c => c.querySelector('.rtile').click()); 1`);
    await sleep(300);
    await js(`document.querySelector('#reelSelAgain').click(); 1`);
    await sleep(1500);
    if (!await js(`document.querySelector('#againDialog').open && !!document.querySelector('#againBody .rb-params')`)) throw new Error('Expected the Render again box with its settings.');
    await js(`document.querySelectorAll('#againBody .rb-seedval').forEach(e => { e.value = '0'; }); 1`);
    await shot('render-again');
    await js(`document.querySelector('#againClose').click(); document.querySelector('#reelSelClear').click(); 1`);
  },
  // Sketch: a made-up room plan (sample labels, nothing of anyone's), drawn through the app's own save.
  async sketch() {
    await open(`${DEMO}/#sketch`);
    const base = { weight: 9, fill: false, label: '' };
    const items = [
      { ...base, kind: 'rectangle', x: 90, y: 130, w: 300, h: 380, ink: '#245aca', label: 'window' },
      { ...base, kind: 'ellipse', x: 690, y: 140, w: 190, h: 190, ink: '#f3b63e', fill: true, label: 'lamp' },
      { ...base, kind: 'rectangle', x: 420, y: 560, w: 500, h: 240, ink: '#202731', label: 'sofa' },
      { ...base, kind: 'arrow', x: 640, y: 120, w: -230, h: 130, ink: '#bf3241' },
      { ...base, kind: 'text', x: 400, y: 50, w: 260, h: 64, ink: '#8544ac', label: 'evening' },
      { ...base, kind: 'pen', x: 60, y: 850, w: 900, h: 50, ink: '#14734e', points: [0, .5, .2, .1, .4, .8, .6, .2, .8, .7, 1, .4] },
    ];
    // Two people from the starting poses, as the People palette adds them: one on the sofa, one beside the window.
    const saved = await js(`(async () => {
      const m = await import('/pose-figure.js');
      const person = (id, x, y, h, around, more) => { const mark = m.markOf(m.startingBody(id), around); return { kind: 'person', weight: 9, fill: false, label: '', ink: '#202731', x, y, h, w: Math.round(h * mark.w / mark.h), limbs: mark.limbs, ...more }; };
      const items = [...${JSON.stringify(items)}, person('sitting', 770, 410, 400, -25, { label: 'guest' }), person('reaching', 395, 290, 560, 30, { ink: '#14734e' })];
      const book = await (await fetch('/api/sketches')).json();
      const r = await fetch('/api/sketches', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: book.revision, current: 0, pages: [{ frame: 'square', items }] }) });
      return r.status;
    })()`);
    if (saved !== 200) throw new Error(`The sample sketch wasn't saved (${saved}).`);
    await open(`${DEMO}/#sketch`);
    await sleep(800);
    if (!await js(`document.querySelector('#skCanvas').offsetWidth > 0 && document.querySelector('#skPages').children.length === 1`)) throw new Error('Expected the sample sketch on the paper.');
    await js(`document.querySelector('#view-sketch [data-tool="select"]').click(); 1`);
    await sleep(400); await shot('sketch');
  },
  // Pose: the built-in starting poses, saved through the app's own save: two people in the first. Nothing of anyone's.
  async pose() {
    await open(`${DEMO}/#pose`);
    const saved = await js(`(async () => {
      const m = await import('/pose-figure.js');
      const book = await (await fetch('/api/poses')).json();
      const one = id => { const page = m.newPose('portrait'); return m.fitted(m.withPerson(page, 0, m.startFrom(page.people[0], id))); };
      const pages = ['crossed', 'waving', 'walking'].map(one);
      let two = m.addPerson(pages[0]);
      two = m.withPerson(two, 1, m.moved(m.startFrom(two.people[1], 'waving'), { at: [.95, 0, .15], turn: -35 }));
      pages[0] = m.fitted({ ...two, view: [18, 8, 1, 0, 0] });
      const r = await fetch('/api/poses', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: book.revision, current: 0, pages }) });
      return r.status;
    })()`);
    if (saved !== 200) throw new Error(`The sample poses weren't saved (${saved}).`);
    await open(`${DEMO}/#pose`);
    await sleep(800);
    if (!await js(`document.querySelector('#poCanvas').offsetWidth > 0 && document.querySelector('#poPages').children.length === 3`)) throw new Error('Expected the three sample poses.');
    for (let i = 0; i < 20 && await js(`document.querySelector('#poPartName').textContent`) !== 'Left elbow'; i++) {
      await js(`document.querySelector('#poCanvas').focus(); document.querySelector('#poCanvas').dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true })); 1`);
    }
    await js(`document.activeElement.blur(); 1`);
    await sleep(400); await shot('pose');
  },
  // A finished picture's pose, opened to change it. DEMO holds one render whose take came from a pose, with no prompt.
  async ['change-pose']() {
    await open(`${DEMO}/#gallery`);
    await sleep(800);
    await js(`([...document.querySelectorAll('#reelGrid .rtile')].find(t => /surfer/i.test(t.textContent)) || document.querySelector('#reelGrid .rtile')).click(); 1`);
    await sleep(500);
    await js(`document.querySelector('[data-lb-change]').click(); 1`);
    await sleep(1200);
    if (!await js(`document.querySelector('#view-pose.active .change-line')?.hidden === false && !document.querySelector('.change-line details').open`)) throw new Error('Pose did not open with the words folded.');
    await js(`document.activeElement.blur(); 1`);
    await shot('change-pose');
  },
  // 3D scene: the first ready scene, saved through the app's own save, with one person picked. Nothing of anyone's.
  async ['3d-scene']() {
    await open(`${DEMO}/#studio3d`);
    const saved = await js(`(async () => {
      const { STARTERS } = await import('/studio3d-starters.js');
      const book = await (await fetch('/api/scenes')).json();
      const r = await fetch('/api/scenes', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: book.revision, current: 0, pages: [structuredClone(STARTERS[0].page)] }) });
      return r.status;
    })()`);
    if (saved !== 200) throw new Error(`The sample scene wasn't saved (${saved}).`);
    await open(`${DEMO}/#studio3d`);
    await sleep(2500); // the tab loads three.js when it first opens, then draws the tiles
    const ready = await js(`(() => {
      const c = document.querySelector('#scCanvas');
      return !c || !c.offsetWidth || document.querySelector('#scEditor').hidden || document.querySelector('#scList').children.length < 5 ? 'The sample scene is not on screen.' : '';
    })()`);
    if (ready) throw new Error(ready);
    await js(`document.activeElement?.blur(); 1`);
    await sleep(600); await shot('3d-scene');
  },
  // A clean browser shows only ready scenes. Wait for all the tiles in view, including a partial last row.
  async ['ready-scenes']() {
    await open(`${DEMO}/#studio3d`);
    await js("document.querySelector('#scBrowse').click(); 1");
    for (let i = 0; i < 150; i++) {
      if (await js(`(() => {
        const grid = document.querySelector('#scGallery[open] .starter-grid');
        if (!grid || grid.children.length !== 103) return false;
        const bottom = grid.getBoundingClientRect().bottom;
        const shown = [...grid.querySelectorAll('canvas')].filter(c => c.getBoundingClientRect().top < bottom);
        return shown.length >= 8 && shown.every(c => c.hasAttribute('data-ready') && !c.hidden);
      })()`)) {
        await js('document.activeElement?.blur(); 1');
        await shot('ready-scenes');
        return;
      }
      await sleep(150);
    }
    throw new Error('The ready scene previews did not finish.');
  },
  // Earlier versions: three ready scenes, one of them changed and two deleted, through the app's own save.
  async ['earlier-versions']() {
    await open(`${DEMO}/#studio3d`);
    const saved = await js(`(async () => {
      const { STARTERS } = await import('/studio3d-starters.js');
      const put = async pages => {
        const { revision } = await (await fetch('/api/scenes')).json();
        return (await fetch('/api/scenes', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, current: 0, pages }) })).status;
      };
      const [a, b, c] = STARTERS.slice(0, 3).map((s, i) => ({ ...structuredClone(s.page), id: 'shotscene' + i }));
      const all = [await put([a, b, c])];
      await fetch('/api/page-versions/scene', { method: 'DELETE' });
      all.push(await put([a, c]), await put([a]));
      const now = structuredClone(a);
      now.items = now.items.slice(0, 2);
      return [...all, await put([now])].every(x => x === 200);
    })()`);
    if (!saved) throw new Error('The sample scenes were not saved.');
    await open(`${DEMO}/#studio3d`);
    await sleep(2500);
    await js(`document.querySelector('#scEarlier').click(); 1`);
    await sleep(2500);
    if (!await js(`document.querySelectorAll('.earlier[open] .earlier-card canvas:not([hidden])').length === 3`)) throw new Error('Expected one earlier version and two deleted scenes: ' + await js(`document.querySelector('.earlier[open]')?.innerText`));
    await js(`document.activeElement?.blur(); 1`);
    await shot('earlier-versions');
    await js(`document.querySelector('.earlier .icon-btn').click(); 1`);
  },
  // Recently deleted: three pictures, one idea with several and a folder, through the app's own delete; all brought back afterwards.
  async ['recently-deleted']() {
    const call = (path, method = 'GET', body) => fetch(DEMO + path, { method, headers: { 'content-type': 'application/json', Origin: DEMO }, ...(body ? { body: JSON.stringify(body) } : {}) }).then(r => r.json());
    const cards = (await call('/api/history')).filter(e => e.variations.some(v => v.renders?.length)), pick = cards.filter(e => e.variations[0].renders?.length).slice(4, 7);
    try {
      const folder = await call('/api/library-folders', 'POST', { name: 'Perfume ad' });
      await call('/api/library-folders/move', 'POST', { folderId: folder.id, renderIds: cards.slice(8, 12).flatMap(e => e.variations.flatMap(v => (v.renders || []).map(r => r.id))) });
      await call(`/api/library-folders/${folder.id}`, 'DELETE');
      for (const e of pick) await call(`/api/history/${e.id}/renders/${e.variations[0].renders[0].id}`, 'DELETE');
      await open(`${DEMO}/#gallery`);
      await sleep(1500);
      await js(`document.querySelector('#reelDeleted').click(); 1`);
      await sleep(2000);
      await js(`for (const b of document.querySelectorAll('#recentlyDeleted .earlier-card b')) if (b.closest('[data-kind=render]')) { b.textContent = 'Picture'; b.title = ''; } for (const p of document.querySelectorAll('#recentlyDeleted .earlier-card p')) p.remove(); document.activeElement?.blur(); 1`); // (no words of a prompt)
      await shot('recently-deleted');
    } finally {
      for (const t of (await call('/api/deleted')).items) await (t.kind === 'folder' ? call(`/api/deleted/${t.id}`, 'DELETE') : call(`/api/deleted/${t.id}`, 'POST'));
    }
  },
  async ratings() {
    await open(`${DEMO}/#gallery`);
    await pictures(210);
    await js(`document.querySelector('#reelGrid [data-rating="4"] .rtile').click(); 1`);
    await sleep(600);
    if (!await js(`document.querySelector('[data-lb-rate="4"][aria-pressed=true]') && !document.querySelector('#lbInfo .lb-prompt').textContent.trim()`)) throw new Error('Expected an empty prompt and a diamond rating.');
    await js("document.querySelector('#lbSettings').open = true; 1");
    if (!await js("document.querySelector('#lbSettings').textContent.includes('Documentary')")) throw new Error('Expected the sample Look.');
    await sleep(250);
    await shot('ratings');
  },
  // Finish a picture: a hand painted over, nothing typed yet.
  async finish() {
    await open(`${DEMO}/#finish`);
    await sleep(1500);
    const tile = `[...document.querySelectorAll('#fnNewest .fn-tile')].find(t => /hands|dough/i.test(t.textContent)) || document.querySelector('#fnNewest .fn-tile')`;
    await js(`(${tile}).click(); 1`);
    await sleep(2500);
    const { x, y, w, h } = await js(`(() => { const r = document.querySelector('#fnScreen').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    const at = (fx, fy) => ({ x: x + w * fx, y: y + h * fy }), line = [at(0.345, 0.66), at(0.37, 0.66), at(0.4, 0.69), at(0.425, 0.74), at(0.43, 0.78)];
    for (const [i, p] of line.entries()) await cdp.send('Input.dispatchMouseEvent', { type: i ? 'mouseMoved' : 'mousePressed', ...p, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...line.at(-1), button: 'left', buttons: 0, clickCount: 1 });
    await sleep(1500);
    if (await js(`document.querySelector('#fnUndo').disabled || document.querySelector('#fnWords').value !== ''`)) throw new Error('Expected a painted spot and no words.');
    await shot('finish');
    await js(`fetch('/api/finish').then(r => r.json()).then(l => Promise.all(l.map(w => fetch('/api/finish/' + w.id, { method: 'DELETE' }))))`);
  },
  async people() {
    await open(`${DEMO}/#people`);
    await sleep(1500);
    await js(`document.querySelector('#peList [data-person]').click(); 1`);
    await sleep(1500);
    if (await js(`document.querySelector('#peSheet').value !== '' || document.querySelectorAll('#peMade .pe-made').length !== 2`)) throw new Error('Expected a person with two pictures, and no words.');
    await shot('people');
  },
  // A story of five of the sample pictures (docs/renders), told by one voice, with the clips still to make.
  async story() {
    const { ask, voice, made, clean } = await sampleSounds(), pictures = [], lines = ['Forty years he has known this sea.', null, 'He has seen it at its worst.', null, 'And still he goes back.'];
    const put = async pages => { const { revision } = await ask('/api/stories', 'GET'); const r = await ask('/api/stories', 'PUT', { pages, current: 0, revision }); if (r.error) throw new Error(r.error); };
    const id = n => String(n).padStart(12, '0'), none = (await ask('/api/stories', 'GET')).pages[0];
    try {
      for (const name of ['fisherman-dock', 'same-person-harbor-bar', 'same-person-storm', 'lighthouse-storm', 'old-man-dog']) {
        const data = (await fs.readFile(new URL(`../docs/renders/${name}.webp`, import.meta.url))).toString('base64');
        pictures.push(await js(`(async () => {
          const body = new Blob([Uint8Array.from(atob('${data}'), c => c.charCodeAt(0))], { type: 'image/webp' }), pic = await createImageBitmap(body);
          const c = Object.assign(document.createElement('canvas'), { width: pic.width, height: pic.height }); c.getContext('2d').drawImage(pic, 0, 0);
          return (await fetch('/api/own/picture?' + new URLSearchParams({ name: '${name}.png', width: pic.width, height: pic.height }), { method: 'POST', body: await new Promise(done => c.toBlob(done, 'image/png')) })).json();
        })()`));
      }
      for (const text of lines.filter(Boolean)) {
        const { id: group } = await ask('/api/sounds', 'POST', { kind: 'speech', text, voice: voice.id, takes: 1 });
        let one = null;
        for (let i = 0; i < 80 && !one; i++) { await sleep(250); one = (await ask('/api/sounds', 'GET')).sounds.find(x => x.group === group); }
        made.push(one.id);
      }
      const still = i => { const r = pictures[i].entry.variations[0].renders[0]; return { render: r.id, file: r.files[0].file }; };
      await put([{ ...none, title: 'The old fisherman', look: 'Cold dawn light, soft greys', teller: { id: voice.id, name: 'Narrator' }, music: made[0],
        scenes: lines.map((text, i) => ({ id: id(i + 1), see: '', shot: '', moves: '', place: null, who: null, says: text && { text, by: null, over: true }, seconds: 4, still: still(i), clip: null })) }]);
      await open(`${DEMO}/#story`);
      await sleep(2500);
      await js(`document.querySelector('#stTabs [data-tab="film"]').click(); const bar = document.querySelector('#stHead'); bar.value = 1.5; bar.dispatchEvent(new Event('input', { bubbles: true })); 1`);
      await sleep(1500);
      if (await js(`document.querySelectorAll('#stStrip img').length !== 5 || document.querySelector('[data-s="script"]').value !== ''`)) throw new Error('Expected five pictures, and no script.');
      await shot('story');
    } finally { await put([none]); for (const p of pictures) await ask(`/api/history/${p.entry.id}`, 'DELETE'); await clean(); }
  },
  // A film of the sample videos (Ramen cook, Fisherman, Pier), with a logo over it and a voice, an effect and music under it.
  async ['video-editor']() {
    const { ask, made, clean } = await sampleSounds(), [song, rain, , , voice] = made;
    const videos = (await ask('/api/history', 'GET')).flatMap(e => e.variations.flatMap(v => (v.renders || []).flatMap(r => r.files.filter(f => f.kind === 'video').map(f => ({ render: r.id, file: f.file })))));
    if (videos.length < 3) throw new Error('Expected three sample videos.');
    const id = n => String(n).padStart(12, '0'), clips = [[2, 0, 4], [0, 0, 5], [1, 0.5, 4.5], [0, 10, 14]].map(([v, start, end], i) => ({ id: id(i + 1), ...videos[v], start, end, ...(i % 2 ? { join: 'mix' } : {}) }));
    const sound = (n, sound, kind, clip, at, more) => ({ id: id(n), sound, kind, clip, at, from: 0, long: null, gain: 1, fadeIn: 0, fadeOut: 0, ...more });
    const logo = (await js(`(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 760, height: 240 }), pen = c.getContext('2d');
      pen.fillStyle = '#fff'; pen.beginPath(); pen.moveTo(110, 20); pen.lineTo(110, 165); pen.lineTo(20, 165); pen.closePath(); pen.moveTo(126, 50); pen.lineTo(200, 165); pen.lineTo(126, 165); pen.closePath(); pen.fill(); pen.fillRect(20, 184, 180, 16);
      pen.font = '600 104px Inter, Arial, sans-serif'; pen.textBaseline = 'middle'; pen.fillText('Saltway', 240, 122);
      const body = await new Promise(done => c.toBlob(done, 'image/png')), r = await fetch('/api/own/picture?' + new URLSearchParams({ name: 'Saltway logo.png', width: 760, height: 240 }), { method: 'POST', body });
      return r.json();
    })()`)).entry;
    const put = async pages => { const { revision } = await ask('/api/films', 'GET'); const r = await ask('/api/films', 'PUT', { pages, current: 0, revision }); if (r.error) throw new Error(r.error); };
    try {
      await put([{ id: id(9), title: 'By the water', clips: clips.map(c => ({ ...c, fit: 'fill' })), shape: 'wide', even: true, titles: [{ id: id(21), text: 'By the water', style: 'big', clip: clips[1].id, at: 1, seconds: 3, x: 0.5, y: 0.5, size: 1 }, { id: id(22), text: '', style: 'quiet', picture: { render: logo.variations[0].renders[0].id, file: logo.variations[0].renders[0].files[0].file }, corner: 'tr', whole: true, clip: null, at: 0, seconds: 4, x: 0.9, y: 0.1, size: 1 }], captions: { show: true, style: 'plain', lines: { [id(12)]: [{ at: 0, till: 1.4, text: 'The boats came home before dark.' }, { at: 1.4, till: 3.4, text: 'He mended his nets, as he did every night.' }] } }, sounds: [sound(11, song, 'music', null, 0, { gain: 0.4, fadeOut: 2 }), sound(12, voice, 'speech', clips[1].id, 1), sound(13, rain, 'effect', clips[0].id, 1, { gain: 0.8 })] }]);
      await open(`${DEMO}/#video-editor`);
      await sleep(2500);
      await js(`(() => { const s = document.querySelector('#veScrub'); s.value = 6.2; s.dispatchEvent(new Event('input', { bubbles: true })); document.querySelectorAll('.ve-clip button')[1].click(); s.value = 6.2; s.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#veSubs').click(); document.activeElement.blur(); })()`);
      await sleep(2500);
      if (await js(`document.querySelector('#veSave').disabled`)) throw new Error('The film isn’t ready to export.');
      await shot('video-editor');
    } finally { await put([{ title: '', clips: [] }]); await ask(`/api/history/${logo.id}`, 'DELETE'); await clean(); }
  },
  async ask() {
    await open(`${DEMO}/#gallery`, true);
    await pictures(190);
    // Show the optional entry point without saving a conversation or exposing prompts.
    await sleep(800); await shot('ask');
  },
  async wipe() {
    const configure = body => fetch(CLEAN + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const { lmStudioUrl, dodWipe, dodPasses } = await fetch(CLEAN + '/api/settings').then(r => r.json());
    try {
      await configure({ lmStudioUrl: process.env.SHOT_LM_URL || lmStudioUrl, dodWipe: true, dodPasses: 7 });
      await open(`${CLEAN}/#settings`);
      await js("document.querySelector('[data-settings-tab=updates]').click(); document.querySelector('#sDataDir').hidden = true; 1");
      await sleep(700);
      await shot('wipe');
    } finally { await configure({ lmStudioUrl, dodWipe, dodPasses }); }
  },
  async ['prompt-sets']() {
    await open(`${DEMO}/#settings`);
    await js("document.querySelector('[data-settings-tab=instructions]').click(); document.querySelector('#addPromptSet').click(); 1");
    await sleep(700); await shot('prompt-sets');
  },
  async ['optional-collections']() {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1760, height: 1400, deviceScaleFactor: 1, mobile: false });
    await open(`${CLEAN}/#settings`);
    const bounds = await js(`(async () => {
      const find = q => document.querySelector(q);
      find('[data-settings-tab=appearance]').click();
      find('#appearanceCard [data-ui-theme-choice=midnight]').click();
      find('.appearance-more > summary').click();
      find('.appearance-more details > summary').click();
      await document.fonts.ready;
      await new Promise(resolve => setTimeout(resolve, 500));
      const box = find('#sAdultPoses');
      if (box.checked || !box.offsetWidth || find('#poAdult, #scAdult')) return null;
      const nav = find('.settings-nav').getBoundingClientRect(), card = find('#appearanceCard').getBoundingClientRect();
      if (find('#sDataDir').getBoundingClientRect().top < card.bottom + 12) return null;
      return { x: nav.left - 12, y: card.top - 12, width: card.right - nav.left + 24, height: card.height + 24 };
    })()`);
    if (!bounds) throw new Error('Expected the optional collection to be visible and switched off.');
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...bounds, scale: 1 } });
    await fs.writeFile(`${OUT}/optional-collections.png`, Buffer.from(data, 'base64'));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1760, height: 1100, deviceScaleFactor: 1, mobile: false });
    console.log('saved optional-collections');
  },
  async ['desktop-shortcut']() {
    const configure = body => fetch(CLEAN + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const settings = await fetch(CLEAN + '/api/settings').then(r => r.json());
    try {
      if (process.env.SHOT_COMFY_DIR) await configure({ comfyDir: process.env.SHOT_COMFY_DIR, comfyUrl: process.env.SHOT_COMFY_URL, lmStudioUrl: process.env.SHOT_LM_URL });
      await open(`${CLEAN}/#settings`);
      await js("document.querySelector('[data-settings-tab=services]').click(); document.querySelector('#svcComfyHow').hidden = true; document.querySelector('#sDataDir').hidden = true; 1");
      if (!await js("document.querySelector('[data-act=comfy-update]').offsetWidth > 0")) throw new Error('Expected the managed ComfyUI update control.');
      if (process.env.SHOT_COMFY_URL && !await js("document.querySelector('[data-svc=second] .svc-state').textContent.startsWith('Cable connected. Waiting')")) throw new Error('Expected a cable awaiting the second computer.');
      await shot('desktop-shortcut');
    } finally {
      if (process.env.SHOT_COMFY_DIR) await configure({ comfyDir: settings.comfyDir, comfyUrl: settings.comfyUrl, lmStudioUrl: settings.lmStudioUrl });
    }
  },
  async ['system-prompt']() {
    await open(`${DEMO}/#create`);
    await js("document.querySelector('#quickModelChoice').open = true; document.querySelector('#modelSystemPrompt').click(); 1");
    if (!await js("document.querySelector('#systemPromptDialog').open && !document.querySelector('#systemPromptText').value")) throw new Error('Expected an empty system prompt editor.');
    await shot('system-prompt');
  },
  async ['brain-picker']() {
    await open(`${DEMO}/#create`);
    await js("document.querySelector('#llmPick').click(); const sort = document.querySelector('#llmSort'); sort.value = 'creator'; sort.dispatchEvent(new Event('change', { bubbles: true })); 1");
    await js(`document.querySelector('#llmList [data-id="mock/no-room"] [data-hide]').click(); 1`);
    await sleep(500);
    if (!await js(`document.querySelector('#llmHidden').textContent === 'Hidden (1)'`)) throw new Error('Expected one hidden Brain.');
    await js(`document.querySelector('#toast').hidden = true; 1`);
    await shot('brain-picker');
    await js(`document.querySelector('#llmHidden').click(); document.querySelector('#llmList [data-show]').click(); 1`);
    await sleep(500);
  },
  // 📌 Your picks: a Brain kept for the model on Create leads the menu. The pick is let go again afterwards.
  async ['your-picks']() {
    await open(`${DEMO}/#create`);
    await js(`document.querySelector('.model-card[data-id="krea2-raw"]').click(); document.querySelector('#llmPick').click(); const sort = document.querySelector('#llmSort'); sort.value = 'smart'; sort.dispatchEvent(new Event('change', { bubbles: true })); 1`);
    await sleep(300);
    const pin = `document.querySelector('#llmList [data-id="mock/thinker"] [data-keep]')`;
    await js(`${pin}.click(); 1`); await sleep(700);
    if (!await js(`[...document.querySelectorAll('#llmList .grp')].some(g => g.textContent === '📌 Your picks for Krea 2 RAW')`)) throw new Error('Expected the Your picks group.');
    await js(`document.querySelector('#toast').hidden = true; 1`);
    await shot('your-picks');
    await js(`${pin}.click(); 1`); await sleep(500);
  },
  async brains() {
    await open(`${DEMO}/#brains`);
    await js("document.querySelector('.brain-sort button[data-sort=creator]').click(); 1");
    await sleep(500); await shot('brains');
  },
  async models() { await open(`${DEMO}/#models`); await sleep(1500); await shot('models'); },
  // The Shape tiles: every shape of the model, the sample picture cropped to each.
  async ['shape-menu']() {
    await open(`${DEMO}/#create`);
    await js(`document.querySelector('.model-card[data-id="dirty-moss"]').click(); const shape = document.querySelector('#aspect'); shape.value = '1:1'; shape.dispatchEvent(new Event('change', { bubbles: true })); 1`);
    await sleep(800);
    await js(`document.querySelector('#theme').value=''; document.querySelector('#theme').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#tabRenders').click(); 1`);
    await pictures(240);
    await js(`document.querySelector('#modelGuide').open = false; document.querySelector('#modelChoice').open = false; document.querySelector('.director-steps').scrollTop = 0; 1`);
    await js(`(() => { const shape = document.querySelector('#aspect'); shape.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true })); shape.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true })); })(); 1`);
    await sleep(800);
    if (await js(`document.querySelectorAll('#shapeTiles .shape-tile').length`) !== 8) throw new Error('Expected the eight shape tiles.');
    await shot('shape-menu', 920);
    await js(`document.querySelector('#shapeMenu').hidePopover(); document.querySelector('.model-card[data-id="krea2-raw"]').click(); 1`);
  },
  // Batches: the three ready-made tests, with the models and workflows of the second one listed.
  async ['batch-tests']() {
    await open(`${DEMO}/#batches`);
    await js(`document.querySelector('.model-card[data-id="krea2-raw"]').click(); 1`);
    await sleep(800);
    await js(`document.querySelector('#testList li[data-test="models"] details').open = true; document.querySelector('#testList li[data-test="models"] input[data-kind="writer"][data-id="once"]').click(); [...document.querySelectorAll('#testList li[data-test="models"] .t-flows input:not(:checked)')].slice(0, 1).forEach(i => i.click()); document.querySelector('.tests-card').scrollIntoView({ block: 'start' }); 1`);
    await sleep(500);
    if (await js(`document.querySelectorAll('#testList li').length`) !== 3) throw new Error('Expected the three ready-made tests.');
    await shot('batch-tests');
  },
  async ['batch-pose']() {
    await open(`${DEMO}/#pose`);
    await js(`document.querySelector('#poSay').checked = false; document.querySelector('#poUse').click(); 1`);
    await sleep(1500);
    await js(`document.querySelector('.tabs [data-view="batches"]').click(); 1`);
    await sleep(500);
    const card = '#testList li[data-test="picked"]';
    const picks = await js(`(() => {
      const one = selector => document.querySelector('${card} ' + selector);
      one('input[data-kind="writer"][data-id="once"]').click();
      const model = one('input[data-kind="model"][data-id="moss-image-pose"]');
      if (!model.checked) model.click();
      const options = () => [...document.querySelectorAll('${card} input[data-kind="flow"][data-model="moss-image-pose"]')];
      if (options().length !== 10) throw new Error('Expected ten Pose models');
      for (const i of [1, 7]) if (!options()[i].checked) options()[i].click();
      document.querySelector('${card}').scrollIntoView({ block: 'start' });
      return options().filter(box => box.checked).length;
    })()`);
    await sleep(600);
    if (picks !== 3 || !(await js(`document.querySelector('${card} .t-runs').innerText.includes('Runs on 3:')`))) throw new Error('Expected three Pose models ready to compare.');
    await shot('batch-pose');
  },
  async ['workflow-help']() {
    await open(`${CLEAN}/#create`);
    await js(`document.querySelector('#taskChoices [data-task=animate]').click(); const select = document.querySelector('#targetSelect'); select.value = 'minimax-h3-orbit'; select.dispatchEvent(new Event('change')); document.querySelector('#createWorkflowHelp').click(); 1`);
    const clip = await js(`(() => { const dialog = document.querySelector('#workflowHelp'); if (!dialog.open || !dialog.textContent.includes('looping video')) throw Error('Orbit help missing'); const r = dialog.getBoundingClientRect(); return { x: r.x - 8, y: r.y - 8, width: r.width + 16, height: r.height + 16, scale: 1 }; })()`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip });
    await fs.writeFile(`${OUT}/workflow-help.png`, Buffer.from(data, 'base64'));
  },
  async ['place-and-person']() {
    await open(`${CLEAN}/#create`);
    await js("document.querySelector('#taskChoices [data-task=person]').click(); 1");
    await js("const sel = document.querySelector('#wfpSelect'); sel.value = [...sel.options].find(o => o.text.includes('into your picture')).value; sel.dispatchEvent(new Event('change')); document.querySelector('#quickModelChoice').open = true; 1");
    const { root } = await cdp.send('DOM.getDocument');
    for (const [selector, file] of [['#imageInput', 'mountain-lake.webp'], ['#extraSlots input', 'woman-cafe.webp']]) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      await cdp.send('DOM.setFileInputFiles', { nodeId, files: [new URL('../docs/renders/' + file, import.meta.url).pathname] });
      await sleep(500);
    }
    await js("if (document.querySelector('#imageStepTitle').textContent !== 'Place' || !document.querySelector('#roleBlock').hidden || !document.querySelector('#extraSlots img')) throw Error('Place and Person inputs missing'); document.querySelector('#imageStepTitle').closest('.step-head').scrollIntoView({block:'start'}); 1");
    const clip = await js(`(() => { const heading = document.querySelector('#imageStepTitle').closest('.step-head').getBoundingClientRect(), hint = document.querySelector('#roleHint').getBoundingClientRect(); return { x: hint.left - 12, y: heading.top - 6, width: hint.width + 24, height: hint.bottom - heading.top + 18, scale: 1 }; })()`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip });
    await fs.writeFile(`${OUT}/place-and-person.png`, Buffer.from(data, 'base64'));
  },
  async ['flux-edit']() {
    await open(`${DEMO}/#create`);
    await js(`document.querySelector('#taskChoices [data-task="edit"]').click(); document.querySelector('#quickModelChoice').open = true; const model = document.querySelector('#targetSelect'); model.value = 'flux-3-klein-base-edit'; model.dispatchEvent(new Event('change', { bubbles: true })); 1`);
    await sleep(1500);
    await js(`document.querySelector('#theme').value = ''; document.querySelector('#theme').dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#modelGuide').open = false; document.querySelector('.director-steps').scrollTop = 0; 1`);
    const { root } = await cdp.send('DOM.getDocument', { depth: 1 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#imageInput' });
    await cdp.send('DOM.setFileInputFiles', { nodeId, files: [new URL('../docs/renders/woman-cafe.webp', import.meta.url).pathname] });
    await sleep(1000);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1760, height: 1400, deviceScaleFactor: 1, mobile: false });
    await sleep(5000); await shot('flux-edit');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1760, height: 1100, deviceScaleFactor: 1, mobile: false });
  },
  // Needs a stand-in for ElevenLabs (tests/mock-elevenlabs.mjs, PROMPT_MAKER_ELEVENLABS): the real one is never asked. The sounds get plain names, so no words of a prompt show.
  async sounds() {
    const { voice, clean } = await sampleSounds();
    await js(`localStorage.setItem('pm.sound', JSON.stringify({ tab: 'speech', spVoice: ${JSON.stringify(voice.id)}, spTakes: '3' }))`);
    await open(`${DEMO}/#voices`); await sleep(1500); await shot('sounds');
    await clean();
  },
  async voices() { await open(`${DEMO}/#voices`); await js("document.querySelector('[data-snd=voices]').click(); document.querySelector('#vDesc').value = ''; document.querySelector('#vText').value = ''; 1"); await sleep(1500); await shot('voices'); },
  async themes() { await open(`${DEMO}/#create`); await js("document.querySelector('#uiThemeButton').click(); document.querySelector('[data-ui-theme-choice=midnight]').click(); document.querySelector('#uiThemeButton').click(); 1"); await sleep(700); await shot('themes'); },
  async ['comfy-setup']() {
    await open(`${CLEAN}/#settings`);
    await js(`document.querySelector('[data-act="comfy-setup"]')?.click(); 1`);
    await sleep(2500); await shot('comfy-setup');
  },
  // LM Studio not on the computer (the CLEAN copy's LMS_BIN points nowhere): what the set-up offers.
  async ['lms-setup']() {
    await open(`${CLEAN}/#settings`);
    await js(`document.querySelector('[data-act="lms-setup"]')?.click(); 1`);
    await sleep(2500); await shot('lms-setup');
  },
  // Every model's files (the DEMO copy has each model's starter workflows); sizes come from Hugging Face.
  async ['model-files']() {
    await open(`${DEMO}/#models`);
    await js(`document.querySelector('#catalogFiles').click(); 1`);
    await sleep(6000); await shot('model-files');
  },
  // 🗑 Delete on a model whose files are here: the list of what goes, a shared file left unticked.
  async ['model-delete']() {
    await open(`${DEMO}/#models`);
    await js(`document.querySelector('#catalogFiles').click(); 1`);
    await sleep(6000);
    await js(`document.querySelector('#mfList [data-act="mf-del-model"]').click(); 1`);
    await sleep(700); await shot('model-delete');
  },
  // ❓ Help: the first page, with its search and shortcuts. (SHOT_HELP_MORE: a topic and a search too, to look at.)
  async help() {
    await open(`${DEMO}/#help`);
    for (let i = 0; i < 100 && !(await js(`!!document.querySelector('#helpArticle .help-start')`)); i++) await sleep(100);
    await sleep(400); await shot('help');
    if (!process.env.SHOT_HELP_MORE) return;
    await js(`document.querySelector('#helpTopics [data-help="rendering-with-comfyui-optional"]').click(); 1`);
    await sleep(700); await shot('help-topic');
    await js(`(() => { const i = document.querySelector('#helpSearch'); i.value = 'lora strength'; i.dispatchEvent(new Event('input')); return 1; })()`);
    await sleep(600); await shot('help-search');
    await js(`document.querySelector('#helpArticle [data-hit]').click(); 1`);
    await sleep(700); await shot('help-found');
    await js(`document.querySelector('#helpTopics [data-help="troubleshooting"]').click(); 1`);
    await sleep(700); await shot('help-trouble');
  },
  // 🆕 A newer version of a model that lives on Civitai (demo-shots.mjs has its maker put one out for this shot):
  // the notice under the model's name, with ✨ Set it up.
  async ['model-update']() {
    await open(`${DEMO}/#models`);
    await js(`document.querySelector('#catalogFiles').click(); 1`);
    for (let i = 0; i < 150 && !(await js(`!!document.querySelector('#mfList .mf-news')`)); i++) await sleep(100);
    await js(`(() => { const s = document.querySelector('#mfList .mf-news').closest('.mf-model'); document.querySelector('#mfList').prepend(s); s.scrollIntoView({ block: 'start' }); return 1; })()`);
    await sleep(600); await shot('model-update');
  },
  // ✨ Set it up on a model file no workflow loads, one Civitai doesn't know: it asks which model it works like.
  // (The file is read first to recognise it, which takes a while for a big one.)
  async ['model-setup']() {
    await open(`${DEMO}/#models`);
    await js(`document.querySelector('#catalogFiles').click(); 1`);
    for (let i = 0; i < 150 && !(await js(`!!document.querySelector('#mfList .mf-others [data-act="mf-adopt"]')`)); i++) await sleep(100);
    await js(`document.querySelector('#mfList .mf-others [data-act="mf-adopt"]').click(); 1`);
    for (let i = 0; i < 1800 && !(await js(`document.querySelector('#adoptDlg').open`)); i++) await sleep(100);
    await sleep(500); await shot('model-setup');
    if (process.env.SHOT_SETUP_DONE) { // (a look at what comes after, not a picture the guide shows)
      await js(`document.querySelector('#adoptDlg button[value="ok"]').click(); 1`);
      for (let i = 0; i < 300 && !(await js(`!!document.querySelector('#mfList .mf-made')`)); i++) await sleep(100);
      await js(`document.querySelector('#mfList').scrollTop = 0; 1`);
      await sleep(500); await shot('model-setup-done');
    }
  },
  // 🛡 The DoD wipe at work on a model file no workflow loads (demo-shots.mjs makes one for this shot): the
  // progress bar in the delete dialog, part of the way.
  async ['wipe-progress']() {
    const configure = body => fetch(DEMO + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const { dodWipe, dodPasses } = await fetch(DEMO + '/api/settings').then(r => r.json());
    try {
      await configure({ dodWipe: true, dodPasses: 3 });
      await open(`${DEMO}/#models`);
      await js(`document.querySelector('#catalogFiles').click(); 1`);
      await sleep(6000);
      await js(`[...document.querySelectorAll('#mfList .mf-others .mf-row, #mfList .mf-others li')].find(r => r.textContent.includes('old_model_v1'))?.querySelector('[data-act="mf-del"]').click(); 1`);
      await sleep(700);
      await js(`document.querySelector('#mdGo').click(); 1`);
      for (let i = 0; i < 300 && !(await js(`/pass 2 of 3/.test(document.querySelector('#wipeBarNow')?.textContent || '')`)); i++) await sleep(100);
      await shot('wipe-progress');
    } finally { await configure({ dodWipe, dodPasses }); }
  },
  // The Library's folders, each with its newest picture. Needs a demo with sample pictures (docs/renders), no prompts.
  async ['library-folders']() { // (the demo has two folders with pictures in them, and an empty one)
    await open(`${DEMO}/#gallery`);
    await sleep(1200);
    if (await js(`document.querySelectorAll('.folder-chip .folder-face img').length`) !== 2) throw new Error('Expected a cover on both folders.');
    await shot('library-folders', 900);
  },
  // The bottom of Create, with a folder chosen for new pictures.
  async ['into-folder']() {
    const post = (url, body) => fetch(DEMO + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    const made = [];
    for (const name of ['Perfume ad', 'Short film']) made.push(await post('/api/library-folders', { name }));
    try {
      await open(`${DEMO}/#create`);
      await js(`(() => { const s = document.querySelector('#intoFolder'); s.value = ${JSON.stringify(made[0].id)}; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#toast')?.setAttribute('hidden', ''); })()`);
      await sleep(500);
      const r = await js(`(() => { const b = document.querySelector('.generate-bar').getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 2 } });
      await fs.writeFile(`${OUT}/into-folder.png`, Buffer.from(data, 'base64'));
      console.log('saved into-folder');
    } finally {
      for (const f of made) await fetch(`${DEMO}/api/library-folders/${f.id}`, { method: 'DELETE' });
    }
  },
  async ['hugging-face']() {
    await open(`${DEMO}/#models`);
    await js(`document.querySelector('#catalogFiles').click(); 1`);
    await sleep(6000);
    await js(`document.querySelector('#mfHf [data-act="mf-hf-on"]')?.click(); 1`);
    await sleep(700); await shot('hugging-face');
  },
};
try {
  for (const n of process.argv.slice(2)) { if (steps[n]) await steps[n](); else console.log('unknown', n); }
} finally {
  chrome.kill();
  if (camera) await fs.rm(camera, { force: true });
}
process.exit(0);
