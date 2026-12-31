// Reads a photo for Pose and 3D scene, on your ComfyUI: who is in it (70 points each in 3D: SAM 3D Body), how wide the
// camera saw (MoGe) and which things are there (RT-DETR). All three run from nodes that come with ComfyUI. Nothing of
// the photo is kept: the job, its input file and its answer are removed when it has been read.
import * as comfy from './comfy.js';
import crypto from 'node:crypto';
import { httpError, removeFile, wipeAhead } from './store.js';

const file = (repo, folder, name, size) => ({ name, folder, size, url: `https://huggingface.co/Comfy-Org/${repo}/resolve/main/${folder}/${name}` });
export const FILES = {
  body: file('sam-3d-body', 'detection', 'sam_3d_body_dinov3_bf16.safetensors', 2831e6),
  room: file('MoGe', 'geometry_estimation', 'moge_2_vitl_normal_fp16.safetensors', 662e6),
  things: file('RT-DETR', 'diffusion_models', 'rt_detr_v4-x-hgnet_fp16.safetensors', 124e6),
};
const LOADERS = { body: ['SAM3DBody_Loader', 'model_file'], room: ['LoadMoGeModel', 'model_name'], things: ['UNETLoader', 'unet_name'] };
const NODES = ['LoadImage', 'PreviewAny', 'UNETLoader', 'RTDETR_detect', 'SAM3DBody_Loader', 'SAM3DBody_Predict', 'LoadMoGeModel', 'MoGeInference', 'MoGeGeometryToFOV'];
const MOST_PEOPLE = 20;

// A loader's list of files, in either way ComfyUI writes it.
function choices(info, [type, input]) {
  const spec = info?.[type]?.input?.required?.[input];
  const list = Array.isArray(spec?.[0]) ? spec[0] : spec?.[1]?.options;
  return Array.isArray(list) ? list : [];
}
const base = name => String(name).split(/[\\/]/).pop();
// What is still needed: { old: ComfyUI lacks the nodes, missing: [files to get] }.
export function needs(info) {
  if (NODES.some(type => !info?.[type])) return { old: true, missing: [] };
  return { old: false, missing: Object.keys(FILES).filter(key => !choices(info, LOADERS[key]).some(name => base(name) === FILES[key].name)).map(key => FILES[key]) };
}

export function graph(info, image) {
  const pick = key => choices(info, LOADERS[key]).find(name => base(name) === FILES[key].name);
  const show = source => ({ class_type: 'PreviewAny', inputs: { source: [source, 0] } });
  const detect = (threshold, name, most) => ({ class_type: 'RTDETR_detect', inputs: { model: ['2', 0], image: ['1', 0], threshold, class_name: name, max_detections: most } });
  return {
    1: { class_type: 'LoadImage', inputs: { image } },
    2: { class_type: 'UNETLoader', inputs: { unet_name: pick('things'), weight_dtype: 'default' } },
    3: detect(.4, 'all', 60),
    4: show('3'),
    5: { class_type: 'LoadMoGeModel', inputs: { model_name: pick('room') } },
    6: { class_type: 'MoGeInference', inputs: { moge_model: ['5', 0], image: ['1', 0], resolution_level: 9, fov_x_degrees: 0, batch_size: 1, force_projection: true, apply_mask: true, refine_steps: 0 } },
    7: { class_type: 'MoGeGeometryToFOV', inputs: { moge_geometry: ['6', 0], axis: 'vertical', unit: 'degrees' } },
    8: show('7'),
    9: detect(.5, 'person', MOST_PEOPLE),
    10: { class_type: 'SAM3DBody_Loader', inputs: { model_file: pick('body') } },
    11: { class_type: 'SAM3DBody_Predict', inputs: { sam3d_body_model: ['10', 0], image: ['1', 0], run_hand_refinement: true, fov: ['7', 0], batch_size: 8, bboxes: ['9', 0] } },
    12: show('11'),
  };
}
// Only finding things and people's boxes: a photo with nobody in it needs no body model.
export const quick = (info, image) => { const all = graph(info, image); return Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map(id => [id, all[id]])); };

// The answer comes as text, the way Python writes it: 'name': array([[…]], dtype=float32).
export function arrays(text, key) {
  const out = [];
  for (const [, list] of String(text).matchAll(new RegExp(`'${key}': array\\((\\[[-+.\\deE,\\s\\[\\]]*\\])`, 'g'))) {
    try { out.push(JSON.parse(list.replace(/\s+/g, '').replace(/(\d)\.(?=[,\]eE])/g, '$1.0').replace(/([[,])\+/g, '$1'))); } catch { out.push(null); }
  }
  return out;
}
const points = (list, count, wide) => Array.isArray(list) && list.length === count && list.every(p => Array.isArray(p) && p.length === wide && p.every(Number.isFinite));
export function peopleIn(text) {
  const solid = arrays(text, 'pred_keypoints_3d'), flat = arrays(text, 'pred_keypoints_2d'), camera = arrays(text, 'pred_cam_t');
  const tall = p => Math.max(...p.flat.map(at => at[1])) - Math.min(...p.flat.map(at => at[1]));
  return solid.map((list, i) => ({ points: list, flat: flat[i], camera: camera[i] }))
    .filter(p => points(p.points, 70, 3) && points(p.flat, 70, 2) && points([p.camera], 1, 3)).sort((a, b) => tall(b) - tall(a)); // the biggest first
}
export function thingsIn(text) {
  let list;
  try { list = JSON.parse(text); } catch { return []; }
  return (Array.isArray(list?.[0]) ? list[0] : []).filter(b => typeof b?.label === 'string' && [b.x, b.y, b.width, b.height].every(Number.isFinite))
    .map(b => ({ name: b.label, score: Math.round(b.score * 100) / 100, box: [b.x, b.y, b.width, b.height].map(Math.round) }));
}

async function run(url, prompt, { timeout, onId }) {
  const id = await comfy.queuePrompt(url, prompt, comfy.newClientId());
  onId(id);
  for (const from = Date.now(); Date.now() - from < timeout;) {
    const done = await comfy.history(url, id);
    if (done) {
      if (done.status?.status_str === 'error') {
        const why = done.status.messages?.find(([kind]) => kind === 'execution_error')?.[1]?.exception_message || '';
        throw httpError(502, `ComfyUI could not read this photo. ${String(why).slice(0, 200)}`.trim());
      }
      const text = node => [].concat(done.outputs?.[node]?.text ?? []).join('');
      return text;
    }
    await new Promise(r => setTimeout(r, 300));
  }
  await comfy.cancel(url, id);
  throw httpError(504, 'ComfyUI took too long. It may still be busy with a render: try again when that is done.');
}
// Reads a photo. forget(ids) removes what ComfyUI kept of the jobs.
export async function read(url, { buffer, mime }, forget) {
  const info = await comfy.objectInfo(url, { fresh: true });
  const { old, missing } = needs(info);
  if (old) throw httpError(400, 'Your ComfyUI is too old to read photos. Update it in Settings → ComfyUI, then try again.');
  if (missing.length) throw Object.assign(httpError(409, 'Photos need a few free model files first.'), { missingModels: missing });
  const image = await comfy.uploadImage(url, buffer, `prompt-maker_photo-${crypto.randomUUID()}.${mime === 'image/png' ? 'png' : 'jpg'}`, mime);
  const ids = [], opts = { timeout: 5 * 60_000, onId: id => ids.push(id) };
  let seen;
  try {
    const first = await run(url, quick(info, image), opts), things = thingsIn(first('4'));
    const fov = parseFloat(first('8')) || 50;
    const people = things.some(t => t.name === 'person' && t.score >= .5) ? peopleIn((await run(url, graph(info, image), opts))('12')) : [];
    const crowd = things.filter(t => t.name === 'person' && t.score >= .5).length;
    seen = { people, crowd: Math.max(crowd, people.length), things: things.filter(t => t.name !== 'person'), fov: Math.round(fov * 100) / 100 };
  } catch (err) {
    await forget(ids, image);
    if (await comfy.hasInput(url, image).catch(() => false)) err.message += ` ComfyUI still has its copy of the photo (${image}, in its input folder).`;
    throw err;
  }
  await forget(ids, image);
  if (await comfy.hasInput(url, image).catch(() => false)) seen.kept = image; // its folder was not found: say so
  return seen;
}
