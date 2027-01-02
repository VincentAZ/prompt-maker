import { readRecipe } from './recipe.js';
import { sizes, validateRecipe } from './native-recipe.js';

const $ = id => document.getElementById(id);
const nav = document.querySelector('nav');
const meter = document.querySelector('progress');
const gb = n => (n / 1e9).toFixed(1) + ' GB';
const fileUrl = render => '/renders/' + render.files[0].file;
let setup, running = false, runId, current, editing, downloadUrl;
const warn = text => {
  $('notice').hidden = !text;
  $('notice').textContent = text;
  if (text) $('notice').scrollIntoView({ block: 'nearest' });
};

async function json(url, opts) {
  const response = await fetch(url, opts);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'Request failed.');
  return value;
}

function page() {
  const library = location.hash === '#library';
  const configure = !library && (!setup.ready || location.hash === '#setup');
  $('setup').hidden = !configure;
  nav.hidden = !setup.ready && !$('count').textContent;
  $('create').hidden = configure || library;
  $('library').hidden = !library;
  for (const a of nav.children) {
    if (!configure && a.hash === (library ? '#library' : '#create')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  (configure ? $('setup') : library ? $('library') : $('progressMount')).append($('progress'));
  if (configure) requirements();
  if (library) loadLibrary().catch(err => warn(err.message));
}

function requirements() {
  const plan = setup.cuda === $('gpu').checked ? setup : setup.other;
  const enough = plan.free >= plan.needed;
  const same = setup.ready && plan.cuda === setup.cuda;
  const gpuTooSmall = plan.cuda && (!setup.machine.gpu || setup.machine.gpu.total < 24);
  $('install').hidden = same;
  $('requirements').textContent = gb(plan.bytes) + ' to download · ' + gb(plan.needed) + ' space needed · ' + gb(plan.free) + ' free. ' +
    (enough ? 'You can stop and resume setup.' : 'Free up more space first.');
  if (plan.ready) $('requirements').textContent = same ? 'Ready to use offline.' : 'Already downloaded.';
  if (gpuTooSmall) $('requirements').textContent = 'This build needs 24 GB of graphics memory. Choose CPU instead.';
  $('install').disabled = !enough || running || gpuTooSmall;
  $('install').textContent = plan.ready ? 'Use this renderer' : 'Download and set up · ' + gb(plan.bytes);
}

async function refresh() {
  setup = await json('/api/standalone');
  const { gpu, ram } = setup.machine;
  $('hardware').textContent = (gpu ? gpu.name + ' · ' + gpu.total + ' GB graphics memory · ' : '') + ram + ' GB memory. ' +
    (ram < 24 ? 'This preview may run out of memory.' : 'CPU rendering can take several minutes.');
  $('version').textContent = 'Standalone preview · ' + setup.version;
  $('gpuChoice').hidden = !setup.other;
  $('gpu').checked = setup.cuda;
  $('device').textContent = setup.ready ? 'Settings · ' + (setup.cuda ? 'NVIDIA' : 'CPU') : 'Standalone preview';
  await loadLibrary();
  page();
}

function showPicture(render) {
  current = render;
  $('blank').hidden = true;
  $('result').hidden = false;
  $('picture').src = $('save').href = fileUrl(render);
  $('saved').textContent = 'Saved in Library · ' + render.size;
  $('prompt').textContent = render.text;
  $('promptBox').open = false;
  $('promptBox').hidden = false;
  if (matchMedia('(max-width: 760px)').matches) $('result').scrollIntoView({ block: 'center' });
}

async function loadLibrary() {
  const entries = await json('/api/history');
  const items = [];
  for (const entry of entries) {
    const render = entry.variations[0]?.renders?.[0];
    if (!render?.recipe) continue;
    const button = document.createElement('button');
    const img = new Image();
    img.alt = 'Open picture · ' + new Date(entry.createdAt).toLocaleString();
    img.loading = 'lazy';
    img.src = fileUrl(render);
    button.append(img);
    button.onclick = () => view(entry.id, render);
    items.push(button);
  }
  $('count').textContent = items.length || '';
  $('empty').hidden = !!items.length;
  $('grid').replaceChildren(...items);
}

function view(id, render) {
  $('large').src = $('png').href = fileUrl(render);
  const recipe = render.recipe;
  $('details').textContent = render.size + ' · Seed ' + recipe.seed;
  const facts = [
    ['Model', render.modelName || 'Z-Image Turbo'], ['Brain', render.brain || 'No Brain'],
    ['Look', render.brain ? 'Automatic' : 'Not used'], ['Size', render.size], ['Shape', render.aspect], ['Seed', recipe.seed],
    ['Steps', recipe.steps], ['Sampler', recipe.sampler], ['Scheduler', recipe.scheduler], ['CFG', recipe.cfg],
    ['Shift', recipe.shift], ['Model version', recipe.model], ['Engine', recipe.engine], ['Recipe version', recipe.version],
    ['Took', render.secs != null && render.secs + 's'], ['Made', render.createdAt && new Date(render.createdAt).toLocaleString()],
  ];
  $('recipeFacts').replaceChildren(...facts.flatMap(([label, value]) => value == null || value === false || value === '' ? [] : [
    Object.assign(document.createElement('dt'), { textContent: label }),
    Object.assign(document.createElement('dd'), { textContent: value }),
  ]));
  $('words').textContent = render.text;
  downloadUrl = URL.createObjectURL(new Blob([JSON.stringify(render.recipe, null, 2)], { type: 'application/json' }));
  $('export').href = downloadUrl;
  $('replay').onclick = () => replay(render);
  $('change').onclick = () => editRecipe(render.recipe);
  $('remove').onclick = async () => {
    if (!confirm('Delete this picture and its saved recipe from your Library?')) return;
    try {
      await json('/api/history/' + id, { method: 'DELETE' });
      $('viewer').close();
      if (current?.id === render.id) {
        current = null;
        $('result').hidden = $('promptBox').hidden = true;
        $('blank').hidden = false;
        $('picture').removeAttribute('src');
        $('prompt').textContent = '';
      }
      await loadLibrary();
    } catch (err) { $('viewer').close(); warn(err.message); }
  };
  $('viewer').showModal();
  $('viewer').scrollTop = 0;
}

function mode() {
  $('heading').textContent = editing ? 'Edit your recipe' : 'What would you like to see?';
  $('exact').closest('label').hidden = !!editing;
  $('writing').textContent = editing ? 'Change the saved prompt or settings before making a new picture.' :
    $('exact').checked ? 'Your words go straight to Z-Image Turbo.' : 'Prompt Maker will turn your idea into a detailed prompt.';
  $('seedField').hidden = $('seed').disabled = $('startFresh').hidden = !editing;
}

function editRecipe(recipe) {
  $('viewer').close();
  location.hash = '#create';
  page();
  editing = recipe;
  $('idea').value = recipe.prompt;
  $('seed').value = recipe.seed;
  $('size').value = recipe.size;
  mode();
  $('idea').focus();
}

function replay(render) {
  $('viewer').close();
  location.hash = '#create';
  run('/api/create', { recipe: render.recipe });
}

function status(text, fraction) {
  $('status').textContent = text;
  if (fraction == null) meter.removeAttribute('value');
  else meter.value = fraction;
}

async function run(url, body) {
  if (running) { warn('A job is already running. Wait for it to finish or stop it first.'); return; }
  warn('');
  running = true;
  runId = null;
  $('stop').disabled = true;
  $('progress').hidden = false;
  document.querySelector('fieldset').disabled = $('gpu').disabled = $('install').disabled = true;
  status('Starting…');
  if (matchMedia('(max-width: 760px)').matches) $('progress').scrollIntoView({ block: 'center' });
  if (url === '/api/create') {
    $('result').hidden = $('promptBox').hidden = true;
    $('blank').hidden = false;
    $('prompt').textContent = '';
  }
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error((await response.json()).error);
    let buf = '', complete = false;
    for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (buf + part).split('\n');
      buf = lines.pop();
      for (const line of lines) {
        const ev = JSON.parse(line);
        switch (ev.type) {
          case 'start': runId = ev.runId; $('stop').disabled = false; break;
          case 'download': status(ev.name + ' · ' + Math.floor(ev.fraction * 100) + '%', ev.fraction); break;
          case 'status': status(ev.text); break;
          case 'delta':
            $('promptBox').hidden = false;
            $('promptBox').open = true;
            $('prompt').textContent = ev.text;
            break;
          case 'prompt':
            $('promptBox').hidden = false;
            $('prompt').textContent = ev.recipe.prompt;
            break;
          case 'step': status('Drawing · ' + ev.step + ' of ' + ev.total + ' steps', ev.step / ev.total); break;
          case 'saved': showPicture(ev.entry.variations[0].renders[0]); await loadLibrary(); complete = true; break;
          case 'installed': location.hash = '#create'; complete = true; break;
          case 'cancelled': warn(url === '/api/setup' ? 'Setup paused. Resume when you’re ready.' : 'Stopped. No picture was saved.'); complete = true; break;
          case 'error': throw new Error(ev.message);
        }
      }
    }
    if (!complete) throw new Error('Connection interrupted. Check your Library before trying again.');
  } catch (err) { warn(err.message); }
  finally {
    $('progress').hidden = true;
    document.querySelector('fieldset').disabled = $('gpu').disabled = running = false;
    if (url === '/api/setup') await refresh().catch(err => warn(err.message));
  }
}

for (const [i, size] of sizes.entries()) {
  $('size').add(new Option(['Square', 'Landscape', 'Portrait', 'Large square'][i] + ' · ' + size.replace('x', ' × '), size));
}
$('stop').onclick = async () => {
  $('stop').disabled = true;
  status('Stopping…');
  try { await json('/api/runs/' + runId + '/cancel', { method: 'POST' }); }
  catch (err) { warn(err.message); $('stop').disabled = false; }
};
$('install').onclick = () => run('/api/setup', { cuda: $('gpu').checked });
$('gpu').onchange = requirements;
$('exact').onchange = mode;
$('close').onclick = () => $('viewer').close();
$('viewer').onclose = () => URL.revokeObjectURL(downloadUrl);
$('again').onclick = () => replay(current);
$('edit').onclick = () => editRecipe(current.recipe);
$('startFresh').onclick = () => {
  editing = null;
  document.querySelector('form').reset();
  $('seed').value = '';
  warn('');
  mode();
};
$('open').onclick = () => $('import').click();
$('import').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 12000000) throw new Error('Choose a smaller recipe or PNG.');
    const data = /\.json$/i.test(file.name) ? { native: JSON.parse(await file.text()) } : await readRecipe(file);
    if (data?.workflow || data?.prompt || data?.parameters) throw new Error('This preview reads only native Z-Image Turbo recipes. Other workflows are not supported yet.');
    const recipe = data?.native;
    editRecipe(validateRecipe(recipe));
    warn('');
  } catch (err) { warn(err instanceof SyntaxError ? 'Choose a valid recipe file.' : err.message); }
};
document.querySelector('form').onsubmit = e => {
  e.preventDefault();
  const size = $('size').value;
  const theme = $('idea').value;
  run('/api/create', editing ? { recipe: { ...editing, prompt: theme, size, seed: Number($('seed').value) } } :
    { theme, size, exact: $('exact').checked });
};
window.onhashchange = () => { if (setup) page(); };
refresh().catch(err => warn(err.message));
