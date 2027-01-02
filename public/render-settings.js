import { FPS } from './film-sound.js';
import { SHAPES } from './film-words.js';

// The same names in Fine-tune and the viewer. Older renders kept the main sampler and
// changes to the workflow. Never fill in their gaps from today's workflow or Create form.
const PARAM_LABEL = { seed: 'Seed', steps: 'Steps', cfg: 'CFG', sampler: 'Sampler', scheduler: 'Scheduler', denoise: 'Denoise', pose: 'Pose strength', poseStart: 'Pose start', poseEnd: 'Pose end', identity: 'Character strength' };
const upper = s => s && s[0].toUpperCase() + s.slice(1);
export function paramLabel({ input, kind }) {
  const stage = /^(stage\d+|first|second|pass\d+|hires|refiner|base)_/i.exec(input)?.[1];
  const base = input.toLowerCase() === 'guidance' ? 'Guidance' : PARAM_LABEL[kind] || upper(input.replaceAll('_', ' '));
  return stage ? `${base} (${stage})` : base;
}

const legacyNames = { sampler_name: 'sampler', noise_seed: 'seed', pose_strength: 'pose', pose_start_percent: 'poseStart', pose_end_percent: 'poseEnd', reference_image_strength: 'identity' };
function samplerRows(render) {
  const params = render.settings?.params;
  const rows = [];
  if (params?.length) {
    const labels = params.map(paramLabel);
    // Different passes can have the same controls. Identify them by their workflow node.
    params.forEach((p, i) => {
      if (p.kind === 'seed' && p.value === render.seed) return;
      const label = labels[i];
      rows.push([labels.indexOf(label) === labels.lastIndexOf(label) ? label : `${label} · #${p.node}`, p.value]);
    });
  } else {
    for (const kind of ['sampler', 'steps', 'cfg', 'scheduler', 'denoise']) rows.push([PARAM_LABEL[kind], render[kind]]);
    for (const [key, value] of Object.entries(render.overrides || {})) {
      const at = key.lastIndexOf('|'), input = key.slice(at + 1), node = at > 0 ? key.slice(0, at) : '';
      const kind = legacyNames[input] || input;
      if (typeof value === 'boolean') rows.push(['Background', value ? 'From video' : 'From picture']);
      else if (input === 'unet_name') rows.push(['Image model', value]);
      else if (render[kind] !== value) rows.push([paramLabel({ input, kind }) + (node ? ` · #${node}` : ''), value]);
    }
  }
  return rows;
}

const modes = { random: 'Random', fixed: 'Fixed', increment: 'Add 1', decrement: 'Subtract 1' };
const has = v => v != null && v !== '';
const seconds = n => has(n) ? `${n}s` : '';
const fps = n => has(n) ? `${n} fps` : '';
const yesNo = on => on == null ? '' : on ? 'On' : 'Off';

// Values here are plain text. The viewer supplies its existing interactive Brain and workflow controls.
export function renderFacts({ entry, index, render, file }, { model, brain, lookName, person, source, loras }) {
  const settings = render.settings || {}, asked = render.asked || {};
  const versions = entry.variations?.[index]?.versions;
  const version = versions?.[render.versionIndex];
  const writing = version?.writing || {};
  const generated = !entry.joined && !entry.brought;
  const film = Array.isArray(render.joined);
  const wrote = generated && (!entry.manual || version?.llmModel);
  const custom = writing.customLook || { name: entry.lookName, text: entry.lookText, move: entry.lookMove };
  const look = !generated ? '' : !wrote ? 'Not used' : custom.name || lookName(entry.look || '') || entry.look || 'Brain picks';
  const finished = render.finished;
  const video = entry.video;
  const pictures = [entry.imageFile, ...(entry.images || [])].flatMap((file, i) =>
    file ? [{ file, label: entry.imageSlots?.[i]?.label || `Picture ${i + 1}` }] : []);
  const pictureNames = pictures.map(p => p.label).join(', ');
  const videoDetails = video && [video.width && video.height && `${video.width}×${video.height}`, seconds(video.seconds), fps(video.fps)].filter(Boolean).join(' · ');
  const sections = [];
  function group(title, list) {
    const rows = list.filter(row => row && has(row[1]));
    if (rows.length) sections.push({ title, rows });
  }

  group('', [
    !entry.brought && ['Model', model], ['Look', look], ['Who', person],
    !entry.brought && ['Workflow', render.workflowName], generated && ['Brain', brain],
    entry.brought && ['Type', upper(file?.kind || entry.modelKind)],
    file?.file?.includes('.') && ['Format', file.file.split('.').at(-1).toUpperCase()],
    ['Size', render.size], ['Shape', SHAPES[render.shape]?.name || render.aspect || asked.aspectRatio],
    ['Seed', render.seed], ['Frames', render.frames], ['Duration', render.duration],
    ['Frame rate', fps(render.fps ?? settings.fps ?? (film ? FPS : null))],
    render.playSeconds && seconds(render.playSeconds) !== render.duration && ['Playback', seconds(render.playSeconds)],
    render.cut && ['Cut to the line', `${render.cut.from}s to ${render.cut.to}s`],
    finished && ['Finished', [finished.repairs ? `${finished.repairs} ${finished.repairs === 1 ? 'repair' : 'repairs'}` : '', finished.enlarged ? 'made larger' : ''].filter(Boolean).join(', ')],
  ]);
  if (generated) {
    group('Rendering', [
      ['Image model', settings.imageModel],
      ['Seed mode', modes[render.seedMode] || render.seedMode], ['Renders per take', render.count],
      ...samplerRows(render), ['LoRAs', loras],
      ['Negative prompt', settings.negative?.join('\n')],
      ['Requested shape', render.aspect && asked.aspectRatio !== render.aspect ? asked.aspectRatio : ''],
      ['Requested size', asked.resolution],
      settings.renderSize !== render.size && settings.renderSize !== asked.resolution && ['Workflow size', settings.renderSize],
      ['Drawing canvas', settings.canvasSize],
      ['Requested length', asked.duration],
      settings.snap && ['Round size to', `${settings.snap} px`],
      settings.fps && render.fps && settings.fps !== render.fps && ['Workflow rate', fps(settings.fps)],
      ['Frame count rule', upper(settings.frameRule)], ['Video pieces', render.pieces],
    ]);
    group('Inputs', [
      ['From', source], ['Pictures', pictureNames, pictures],
      entry.imageFile && ['Image role', upper(entry.imageRole)],
      settings.pictures && pictures.length && ['Sent to workflow', settings.pictures.join(', ') || 'No pictures'],
      ['Character sheet', entry.characterSheet === '' ? 'Off' : entry.characterSheet],
      video && ['Motion video', videoDetails || 'Attached', video.sheet && [{ file: video.sheet, label: 'Motion video frames' }]],
      video && ['Video used', yesNo(settings.motion)],
      video && settings.videoFps !== video.fps && ['Motion rate sent', fps(settings.videoFps)],
      ['Motion frames', settings.videoFrames],
      settings.background && ['Background', `From ${settings.background}`],
      entry.line?.text && ['Says', `“${entry.line.text}”`], ['Voice', entry.line?.voice?.name],
      ['Spoken length', seconds(entry.line?.seconds)], ['Hold', seconds(entry.line?.hold)],
      entry.line && ['Voice used', yesNo(settings.spoken)],
    ]);
    group('Prompt', [
      ['Take', index + 1], Number.isInteger(render.versionIndex) && ['Version', render.versionIndex + 1],
      ['Takes requested', versions?.[0]?.writing?.takes],
      ['Written for', entry.writtenFor || (render.modelId && render.modelId !== entry.modelId ? entry.modelName : '')],
      asked.aspectRatio !== entry.aspectRatio && ['Prompt shape', entry.aspectRatio],
      asked.resolution !== entry.resolution && ['Prompt size', entry.resolution],
      asked.duration !== entry.duration && ['Prompt duration', entry.duration],
      ['Change', version?.instruction], ['Batch', entry.batch],
      entry.chain && ['Chain step', entry.chain.step + 1], ['Story', entry.story?.what],
    ]);
    if (wrote) group('Writing', [
      ['Camera and light', custom.text], ['Camera movement', custom.move],
      ['Prompt length', upper(entry.length)], ['Writing creativity', writing.temperature ?? entry.temperature],
      ['Thinking', writing.thinking === 'default' ? 'Model default' : upper(writing.thinking)],
      writing.sets && ['Prompt sets', writing.sets.join(', ') || 'None'], ['Check idea', yesNo(writing.checkTheme)],
      entry.imageFile && ['Brain saw pictures', (writing.unseen ?? entry.unseen) ? 'No' : 'Yes'],
      video && writing.sawMotion != null && ['Brain saw motion', writing.sawMotion ? 'Yes' : 'No'],
      ['Top P', writing.top_p], ['Top K', writing.top_k], ['Min P', writing.min_p],
      ['Repeat penalty', writing.repeat_penalty], ['Max tokens', writing.max_tokens], ['Brain seed', writing.seed],
    ]);
    if (settings.models?.length) group('Model files', settings.models.map(m => [m.role, m.file]));
  } else if (film) {
    group('Film', [
      ['Clips', render.joined.length], ['Sounds', render.sounds?.length || 0], ['Titles', render.titles?.length || 0],
      ['Subtitles', yesNo(Boolean(render.captions?.show))], ['Even volume', yesNo(Boolean(render.even))], ['Lower music for speech', yesNo(render.dip !== false)],
    ]);
  }
  group('Result', [
    ['Took', seconds(render.secs)],
    Number.isFinite(Date.parse(render.createdAt)) && ['Made', new Date(render.createdAt).toLocaleString()],
  ]);
  return { look, sections };
}
