// What ComfyUI is asked to do for "Finish a picture". Pure: a workflow in, a graph out.
//   A repair is best drawn by a model that edits pictures: it gets a piece of the picture and is told what to change.
//   Without one, a workflow that makes pictures from words (the picture's own, with its model and LoRAs) draws on the
//   piece instead of an empty canvas, with a mask that says where. Only what comes with ComfyUI is used.
//   Enlarging is SeedVR2 (Apache 2.0), as in ComfyUI's own template.
// Both end in a Preview, not a Save: ComfyUI's output folder is for finished pictures.

const isLink = v => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && Number.isInteger(v[1]);
const byType = (prompt, re) => Object.entries(prompt).filter(([, n]) => re.test(n.class_type));
const SAVES = /^SaveImage/;
// Text encoders that look at pictures: they would describe or copy the whole old picture into the piece.
const SEES = /ImageEdit|GroundedEncode|Reference|CLIPVision|ControlNet|IPAdapter|StyleModel|ImageConditioning|ImageToVideo/i;

// Models that change a picture they are given and leave the rest of it as it is. First the one that does it best (seen on
// 12 spots each: see docs in tests/finish-graph.test.mjs).
const EDITS = [/^TextEncodeQwenImageEdit/, /^ReferenceMultiLatent$/];
// How large the files of the one we suggest are (they are the ones its workflow names, with their links).
export const EDIT_SIZES = { 'qwen_image_edit_2509_fp8_e4m3fn.safetensors': 20430698424, 'qwen_2.5_vl_7b_fp8_scaled.safetensors': 9384670680, 'Qwen-Image-Edit-2509-Lightning-4steps-V1.0-bf16.safetensors': 849608296, 'qwen_image_vae.safetensors': 253806246 };
// Where its seed is set: [node, input]. However it draws (one round or two), another seed gives another try.
// (A sampler that gets its seed from another step gets ours instead.)
const seeds = prompt => Object.values(prompt).flatMap(n => ['seed', 'noise_seed'].filter(input => typeof n.inputs?.[input] === 'number' || (/Sampler|Noise/.test(n.class_type) && isLink(n.inputs?.[input]))).map(input => [n, input]));
// Is this one of them? { ok, edits: 0 is the best, save } or { ok: false }.
export function editPlan(prompt) {
  const edits = EDITS.findIndex(re => byType(prompt || {}, re).length), saves = byType(prompt || {}, SAVES);
  if (edits < 0 || !seeds(prompt).length || saves.length !== 1 || !isLink(saves[0][1].inputs.images)) return { ok: false };
  return { ok: true, edits, save: saves[0][0] };
}
// prompt: the graph as it would be sent for one picture, the piece. size, box: see repairGraph.
export function editGraph(prompt, { piece, size, box, seed }) {
  const plan = editPlan(prompt), pictures = byType(prompt || {}, /^LoadImage$/);
  if (!plan.ok || pictures.length !== 1) throw new Error('It can’t edit a piece of a picture.');
  const out = structuredClone(prompt), [load] = pictures[0];
  out[load].inputs.image = piece;
  // The piece has its size from us. A step that picks one by itself would cut a little off its sides.
  const from = new Set([load, ...byType(out, /^FluxKontextImageScale$/).filter(([, n]) => n.inputs.image?.[0] === load).map(([id]) => id)]);
  for (const n of Object.values(out)) for (const [input, v] of Object.entries(n.inputs)) if (isLink(v) && from.has(v[0]) && v[1] === 0) n.inputs[input] = ['finish_big', 0];
  for (const id of from) if (id !== load) delete out[id];
  out.finish_big = { class_type: 'ImageScale', inputs: { image: [load, 0], upscale_method: 'lanczos', width: size.width, height: size.height, crop: 'disabled' } };
  for (const [n, input] of seeds(out)) n.inputs[input] = seed;
  const draws = byType(out, /^KSampler$/);
  if (draws.length === 1 && draws[0][1].inputs.steps > 24) draws[0][1].inputs.steps = 24; // (a piece doesn't need more)
  for (const [, n] of byType(out, /^Empty\w*Latent/)) if (typeof n.inputs.width === 'number' && typeof n.inputs.height === 'number') Object.assign(n.inputs, { width: size.width, height: size.height });
  for (const [id] of byType(out, /^PreviewImage$/)) delete out[id]; // (or what it shows along the way would be taken for the answer)
  const made = out[plan.save].inputs.images;
  out.finish_back = { class_type: 'ImageScale', inputs: { image: made, upscale_method: 'lanczos', width: box.width, height: box.height, crop: 'disabled' } };
  out[plan.save] = { class_type: 'PreviewImage', inputs: { images: ['finish_back', 0] } };
  return out;
}

// Can this workflow, which makes pictures from words, repair a spot? { ok, sampler, decode, save, vae, latent } or { ok: false, why }.
export function repairPlan(prompt) {
  const no = why => ({ ok: false, why });
  if (!prompt || typeof prompt !== 'object') return no('It has no steps.');
  const samplers = byType(prompt, /Sampler/).filter(([, n]) => 'latent_image' in n.inputs || 'latent' in n.inputs);
  if (samplers.length !== 1 || samplers[0][1].class_type !== 'KSampler') return no(samplers.length > 1 ? 'It draws in more than one round.' : 'It draws in a way a repair can’t join.');
  const [sampler, k] = samplers[0];
  if (byType(prompt, /^(SaveVideo|CreateVideo|SaveWEBM|VHS_VideoCombine)$/).length) return no('It makes videos.');
  if (Object.values(prompt).some(n => SEES.test(n.class_type))) return no('It works from a picture of its own.');
  const latent = isLink(k.inputs.latent_image) ? k.inputs.latent_image[0] : null, from = prompt[latent]?.class_type || '';
  if (!/^Empty\w*Latent\w*$/.test(from) && from !== 'VAEEncode') return no('It draws in a way a repair can’t join.');
  if (from !== 'VAEEncode' && Object.values(prompt).some(n => n.class_type === 'LoadImage')) return no('It works from a picture of its own.');
  if (typeof k.inputs.denoise !== 'number' || typeof k.inputs.seed !== 'number') return no('Its settings come from other steps.');
  const saves = byType(prompt, SAVES);
  if (saves.length !== 1) return no('It saves more than one picture.');
  const [save, s] = saves[0], decode = isLink(s.inputs.images) ? s.inputs.images[0] : null, d = prompt[decode];
  if (d?.class_type !== 'VAEDecode' || !isLink(d.inputs.samples) || d.inputs.samples[0] !== sampler || !isLink(d.inputs.vae)) return no('It changes the picture after drawing it.');
  return { ok: true, sampler, decode, save, vae: d.inputs.vae, latent };
}

// The file of the model it draws with: a repair by another workflow with the same one looks the same.
export const modelFile = prompt => byType(prompt || {}, /^(UNETLoader|CheckpointLoaderSimple|UnetLoaderGGUF)$/).map(([, n]) => n.inputs.unet_name || n.inputs.ckpt_name)[0] || '';

// prompt: the graph as it would be sent (words, LoRAs, settings in it). piece, mask: names of the uploaded files.
// size: what the model draws at. box: the size the piece has in the picture, which it comes back in.
export function repairGraph(prompt, { piece, mask, size, box, denoise, seed }) {
  const plan = repairPlan(prompt);
  if (!plan.ok) throw new Error(plan.why);
  const out = structuredClone(prompt), at = name => `finish_${name}`;
  const scale = (image, { width, height }) => ({ class_type: 'ImageScale', inputs: { image, upscale_method: 'lanczos', width, height, crop: 'disabled' } });
  out[at('piece')] = { class_type: 'LoadImage', inputs: { image: piece } };
  out[at('big')] = scale([at('piece'), 0], size);
  out[at('latent')] = { class_type: 'VAEEncode', inputs: { pixels: [at('big'), 0], vae: plan.vae } };
  out[at('mask')] = { class_type: 'LoadImageMask', inputs: { image: mask, channel: 'red' } };
  out[at('masked')] = { class_type: 'SetLatentNoiseMask', inputs: { samples: [at('latent'), 0], mask: [at('mask'), 0] } };
  Object.assign(out[plan.sampler].inputs, { latent_image: [at('masked'), 0], denoise, seed });
  out[at('back')] = scale([plan.decode, 0], box);
  out[plan.save] = { class_type: 'PreviewImage', inputs: { images: [at('back'), 0] } };
  // What only the empty canvas needed goes.
  for (let gone = true; gone;) {
    gone = false;
    const used = new Set(Object.values(out).flatMap(n => Object.values(n.inputs).filter(isLink).map(v => v[0])));
    for (const id of Object.keys(out)) if (id !== plan.save && !used.has(id)) { delete out[id]; gone = true; }
  }
  return out;
}

const file = (folder, name, size) => ({ name, folder, size, url: `https://huggingface.co/Comfy-Org/SeedVR2/resolve/main/${folder}/${name}` });
export const ENLARGE_FILES = {
  model: file('diffusion_models', 'seedvr2_3b_int8_convrot.safetensors', 3.5e9),
  vae: file('vae', 'seedvr2_ema_vae_fp16.safetensors', 0.5e9),
};
const ENLARGE_NODES = ['LoadImage', 'ImageScale', 'SeedVR2Preprocess', 'VAELoader', 'VAEEncode', 'UNETLoader', 'SeedVR2Conditioning', 'KSampler', 'VAEDecode', 'SeedVR2PostProcessing', 'PreviewImage'];
const choices = (info, type, input) => { const spec = info?.[type]?.input?.required?.[input], list = Array.isArray(spec?.[0]) ? spec[0] : spec?.[1]?.options; return Array.isArray(list) ? list : []; };
const base = name => String(name).split(/[\\/]/).pop();
const found = (info, key) => choices(info, ...(key === 'vae' ? ['VAELoader', 'vae_name'] : ['UNETLoader', 'unet_name'])).find(name => base(name) === ENLARGE_FILES[key].name);

// What is still needed: { old: ComfyUI lacks the nodes, missing: [files to get] }.
export function enlargeNeeds(info) {
  if (ENLARGE_NODES.some(type => !info?.[type])) return { old: true, missing: [] };
  return { old: false, missing: Object.keys(ENLARGE_FILES).filter(key => !found(info, key)).map(key => ENLARGE_FILES[key]) };
}
export function enlargeGraph(info, { image, size, seed }) {
  return {
    1: { class_type: 'LoadImage', inputs: { image } },
    2: { class_type: 'ImageScale', inputs: { image: ['1', 0], upscale_method: 'lanczos', width: size.width, height: size.height, crop: 'disabled' } },
    3: { class_type: 'SeedVR2Preprocess', inputs: { resized_images: ['2', 0] } },
    4: { class_type: 'VAELoader', inputs: { vae_name: found(info, 'vae') } },
    5: { class_type: 'VAEEncode', inputs: { pixels: ['3', 0], vae: ['4', 0] } },
    6: { class_type: 'UNETLoader', inputs: { unet_name: found(info, 'model'), weight_dtype: 'default' } },
    7: { class_type: 'SeedVR2Conditioning', inputs: { model: ['6', 0], vae_conditioning: ['5', 0] } },
    8: { class_type: 'KSampler', inputs: { model: ['6', 0], positive: ['7', 0], negative: ['7', 1], latent_image: ['5', 0], seed, steps: 1, cfg: 1, sampler_name: 'euler', scheduler: 'simple', denoise: 1 } },
    9: { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['4', 0] } },
    10: { class_type: 'SeedVR2PostProcessing', inputs: { images: ['9', 0], original_resized_images: ['2', 0], color_correction_method: 'lab' } },
    11: { class_type: 'PreviewImage', inputs: { images: ['10', 0] } },
  };
}
