// A fake ComfyUI for UI tests: the HTTP API Prompt Maker uses plus a real WebSocket that streams
// execution progress. Prompt text containing COMFYFAIL fails; SLOWRENDER renders slowly (VERYSLOWRENDER more so). With a root folder,
// uploads land in root/input and renders in root/output, and finished jobs stay in its history until deleted.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decode, encode } from '../lib/png.js';

// A small saved (editor-format) workflow: checkpoint → prompts → sampler → decode → save.
export const SAVED_WORKFLOW = {
  id: 'mock-t2i', revision: 0, last_node_id: 9, last_link_id: 9, version: 0.4,
  nodes: [
    { id: 4, type: 'CheckpointLoaderSimple', mode: 0, inputs: [], outputs: [{ name: 'MODEL', type: 'MODEL', links: [1] }, { name: 'CLIP', type: 'CLIP', links: [3, 5] }, { name: 'VAE', type: 'VAE', links: [8] }], widgets_values: ['mock_model.safetensors'] },
    { id: 6, type: 'CLIPTextEncode', title: 'Positive Prompt', mode: 0, inputs: [{ name: 'clip', type: 'CLIP', link: 3 }], outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [4] }], widgets_values: ['a placeholder prompt'] },
    { id: 7, type: 'CLIPTextEncode', title: 'Negative Prompt', mode: 0, inputs: [{ name: 'clip', type: 'CLIP', link: 5 }], outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [6] }], widgets_values: ['blurry, low quality, watermark'] },
    { id: 5, type: 'EmptyLatentImage', mode: 0, inputs: [], outputs: [{ name: 'LATENT', type: 'LATENT', links: [2] }], widgets_values: [512, 512, 1] },
    { id: 3, type: 'KSampler', mode: 0, inputs: [{ name: 'model', type: 'MODEL', link: 1 }, { name: 'positive', type: 'CONDITIONING', link: 4 }, { name: 'negative', type: 'CONDITIONING', link: 6 }, { name: 'latent_image', type: 'LATENT', link: 2 }], outputs: [{ name: 'LATENT', type: 'LATENT', links: [7] }], widgets_values: [42, 'randomize', 20, 7, 'euler', 'normal', 1] },
    { id: 8, type: 'VAEDecode', mode: 0, inputs: [{ name: 'samples', type: 'LATENT', link: 7 }, { name: 'vae', type: 'VAE', link: 8 }], outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [9] }] },
    { id: 9, type: 'SaveImage', mode: 0, inputs: [{ name: 'images', type: 'IMAGE', link: 9 }], outputs: [], widgets_values: ['ComfyUI'] },
    { id: 10, type: 'Note', mode: 0, inputs: [], outputs: [], widgets_values: ['Just a note'] },
  ],
  links: [[1, 4, 0, 3, 0, 'MODEL'], [2, 5, 0, 3, 3, 'LATENT'], [3, 4, 1, 6, 0, 'CLIP'], [4, 6, 0, 3, 1, 'CONDITIONING'], [5, 4, 1, 7, 0, 'CLIP'], [6, 7, 0, 3, 2, 'CONDITIONING'], [7, 3, 0, 8, 0, 'LATENT'], [8, 4, 2, 8, 1, 'VAE'], [9, 8, 0, 9, 0, 'IMAGE']],
};

export const OBJECT_INFO = {
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [['mock_model.safetensors']] } }, input_order: { required: ['ckpt_name'] }, output: ['MODEL', 'CLIP', 'VAE'], output_node: false, display_name: 'Load Checkpoint' },
  CLIPTextEncode: { input: { required: { text: ['STRING', { multiline: true }], clip: ['CLIP'] } }, input_order: { required: ['text', 'clip'] }, output: ['CONDITIONING'], output_node: false, display_name: 'CLIP Text Encode (Prompt)' },
  EmptyLatentImage: { input: { required: { width: ['INT', { default: 512 }], height: ['INT', { default: 512 }], batch_size: ['INT', { default: 1 }] } }, input_order: { required: ['width', 'height', 'batch_size'] }, output: ['LATENT'], output_node: false, display_name: 'Empty Latent Image' },
  KSampler: { input: { required: { model: ['MODEL'], seed: ['INT', { control_after_generate: true }], steps: ['INT', { default: 20 }], cfg: ['FLOAT', { default: 8 }], sampler_name: [['euler', 'dpmpp_2m']], scheduler: [['normal', 'karras']], positive: ['CONDITIONING'], negative: ['CONDITIONING'], latent_image: ['LATENT'], denoise: ['FLOAT', { default: 1 }] } }, input_order: { required: ['model', 'seed', 'steps', 'cfg', 'sampler_name', 'scheduler', 'positive', 'negative', 'latent_image', 'denoise'] }, output: ['LATENT'], output_node: false, display_name: 'KSampler' },
  VAEDecode: { input: { required: { samples: ['LATENT'], vae: ['VAE'] } }, input_order: { required: ['samples', 'vae'] }, output: ['IMAGE'], output_node: false, display_name: 'VAE Decode' },
  SaveImage: { input: { required: { images: ['IMAGE'], filename_prefix: ['STRING', { default: 'ComfyUI' }] } }, input_order: { required: ['images', 'filename_prefix'] }, output: [], output_node: true, display_name: 'Save Image' },
  LoraLoaderModelOnly: { input: { required: { model: ['MODEL'], lora_name: [['LTX_2.3/motion_boost.safetensors', 'minimax_h3/minimax_h3_flf2v_lora_v1.safetensors', 'krea2/baked_in.safetensors', 'krea2/detail_slider.safetensors', 'krea2/film_grain.safetensors', 'loose_file.safetensors']], strength_model: ['FLOAT', { default: 1, min: -100, max: 100 }] } }, input_order: { required: ['model', 'lora_name', 'strength_model'] }, output: ['MODEL'], output_node: false, display_name: 'LoraLoaderModelOnly' },
  LoadImage: { input: { required: { image: [['example.png'], { image_upload: true }] } }, input_order: { required: ['image'] }, output: ['IMAGE', 'MASK'], output_node: false, display_name: 'Load Image' },
  LoadVideo: { input: { required: { file: ['COMBO', { options: [], video_upload: true }] } }, input_order: { required: ['file'] }, output: ['VIDEO'], output_node: false, display_name: 'Load Video' },
  GetVideoComponents: { input: { required: { video: ['VIDEO'] } }, input_order: { required: ['video'] }, output: ['IMAGE', 'AUDIO', 'FLOAT'], output_node: false, display_name: 'Get Video Components' },
  WanAnimate2ToVideo: {
    input: {
      required: { positive: ['CONDITIONING'], negative: ['CONDITIONING'], vae: ['VAE'], width: ['INT', { default: 832 }], height: ['INT', { default: 480 }], length: ['INT', { default: 81 }], batch_size: ['INT', { default: 1 }], video_frame_offset: ['INT', { default: 0 }], pose_strength: ['FLOAT', { default: 1 }], pose_start_percent: ['FLOAT', { default: 0 }], pose_end_percent: ['FLOAT', { default: 1 }], reference_image_strength: ['FLOAT', { default: 1 }] },
      optional: { reference_image: ['IMAGE'], pose_video: ['IMAGE'], positive_pose: ['CONDITIONING'] },
    },
    input_order: { required: ['positive', 'negative', 'vae', 'width', 'height', 'length', 'batch_size', 'video_frame_offset', 'pose_strength', 'pose_start_percent', 'pose_end_percent', 'reference_image_strength'], optional: ['reference_image', 'pose_video', 'positive_pose'] },
    output: ['CONDITIONING', 'CONDITIONING', 'LATENT', 'INT', 'INT', 'INT'], output_node: false, display_name: 'WanAnimate2ToVideo',
  },
};

// A small stand-in for ComfyUI's "video_wan_animate2" template, with its two quirks: the subgraph node lists only
// some of its widget inputs (values follow the subgraph's input order), and one input (pose_start_percent) feeds
// both ends of the pose window.
export const WAN_TEMPLATE = {
  id: 'mock-wan-animate2', revision: 0, last_node_id: 20, last_link_id: 4, version: 0.4,
  nodes: [
    { id: 1, type: 'LoadImage', title: 'Load Image (Reference Image)', mode: 0, inputs: [], outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [1] }], widgets_values: ['pink_hair_ref.png', 'image'] },
    { id: 2, type: 'LoadVideo', title: 'Load Video (Pose Video)', mode: 0, inputs: [], outputs: [{ name: 'VIDEO', type: 'VIDEO', links: [2] }], widgets_values: ['street_dance_drive.mp4', 'image'] },
    {
      id: 10, type: 'sg-wan', title: 'Motion Transfer (Wan Animate 2)', mode: 0,
      inputs: [
        { name: 'text_1', type: 'STRING', widget: { name: 'text_1' }, link: null },
        { name: 'input', type: 'IMAGE', link: 1 },
        { name: 'video', type: 'VIDEO', link: 2 },
      ],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [3] }],
      widgets_values: ['Character Description: a placeholder\nBackground description: a white room', 'A girl doing street dance, background stationary', 1, 0],
    },
    { id: 20, type: 'SaveImage', mode: 0, inputs: [{ name: 'images', type: 'IMAGE', link: 3 }], outputs: [], widgets_values: ['video/ComfyUI'] },
  ],
  links: [[1, 1, 0, 10, 1, 'IMAGE'], [2, 2, 0, 10, 2, 'VIDEO'], [3, 10, 0, 20, 0, 'IMAGE']],
  definitions: {
    subgraphs: [{
      id: 'sg-wan', name: 'Motion Transfer (Wan Animate 2)',
      inputNode: { id: -10 }, outputNode: { id: -20 },
      inputs: [
        { name: 'text_1', type: 'STRING', linkIds: [11] },
        { name: 'text_2', type: 'STRING', linkIds: [12] },
        { name: 'input', type: 'IMAGE', linkIds: [13] },
        { name: 'video', type: 'VIDEO', linkIds: [14] },
        { name: 'pose_strength', type: 'FLOAT', linkIds: [15] },
        { name: 'pose_start_percent', type: 'FLOAT', linkIds: [16, 17] },
      ],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', linkIds: [30] }],
      nodes: [
        { id: 101, type: 'CheckpointLoaderSimple', mode: 0, inputs: [], outputs: [{ name: 'MODEL', type: 'MODEL', links: [20] }, { name: 'CLIP', type: 'CLIP', links: [21, 22, 23] }, { name: 'VAE', type: 'VAE', links: [24, 29] }], widgets_values: ['mock_model.safetensors'] },
        { id: 102, type: 'CLIPTextEncode', title: 'CLIP Text Encode (Positive Prompt)', mode: 0, inputs: [{ name: 'clip', type: 'CLIP', link: 21 }, { name: 'text', type: 'STRING', widget: { name: 'text' }, link: 11 }], outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [25] }], widgets_values: ['x'] },
        { id: 103, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'clip', type: 'CLIP', link: 22 }, { name: 'text', type: 'STRING', widget: { name: 'text' }, link: 12 }], outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [26] }], widgets_values: ['x'] },
        { id: 104, type: 'CLIPTextEncode', title: 'CLIP Text Encode (Negative Prompt)', mode: 0, inputs: [{ name: 'clip', type: 'CLIP', link: 23 }], outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [27] }], widgets_values: ['blurry, low quality, watermark, worst quality'] },
        { id: 105, type: 'GetVideoComponents', mode: 0, inputs: [{ name: 'video', type: 'VIDEO', link: 14 }], outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [28] }] },
        {
          id: 106, type: 'WanAnimate2ToVideo', mode: 0,
          inputs: [
            { name: 'positive', type: 'CONDITIONING', link: 25 }, { name: 'negative', type: 'CONDITIONING', link: 27 }, { name: 'vae', type: 'VAE', link: 24 },
            { name: 'reference_image', type: 'IMAGE', link: 13 }, { name: 'pose_video', type: 'IMAGE', link: 28 }, { name: 'positive_pose', type: 'CONDITIONING', link: 26 },
            { name: 'width', type: 'INT', widget: { name: 'width' }, link: null }, { name: 'height', type: 'INT', widget: { name: 'height' }, link: null },
            { name: 'length', type: 'INT', widget: { name: 'length' }, link: null }, { name: 'batch_size', type: 'INT', widget: { name: 'batch_size' }, link: null },
            { name: 'video_frame_offset', type: 'INT', widget: { name: 'video_frame_offset' }, link: null },
            { name: 'pose_strength', type: 'FLOAT', widget: { name: 'pose_strength' }, link: 15 }, { name: 'pose_start_percent', type: 'FLOAT', widget: { name: 'pose_start_percent' }, link: 16 },
            { name: 'pose_end_percent', type: 'FLOAT', widget: { name: 'pose_end_percent' }, link: 17 }, { name: 'reference_image_strength', type: 'FLOAT', widget: { name: 'reference_image_strength' }, link: null },
          ],
          outputs: [{ name: 'positive', type: 'CONDITIONING', links: [31] }, { name: 'negative', type: 'CONDITIONING', links: [32] }, { name: 'latent', type: 'LATENT', links: [33] }],
          widgets_values: [832, 480, 81, 1, 0, 1, 0, 1, 1],
        },
        { id: 107, type: 'KSampler', mode: 0, inputs: [{ name: 'model', type: 'MODEL', link: 20 }, { name: 'positive', type: 'CONDITIONING', link: 31 }, { name: 'negative', type: 'CONDITIONING', link: 32 }, { name: 'latent_image', type: 'LATENT', link: 33 }], outputs: [{ name: 'LATENT', type: 'LATENT', links: [34] }], widgets_values: [42, 'randomize', 6, 1, 'euler', 'normal', 1] },
        { id: 108, type: 'VAEDecode', mode: 0, inputs: [{ name: 'samples', type: 'LATENT', link: 34 }, { name: 'vae', type: 'VAE', link: 29 }], outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [30] }] },
      ],
      links: [
        [11, -10, 0, 102, 1, 'STRING'], [12, -10, 1, 103, 1, 'STRING'], [13, -10, 2, 106, 3, 'IMAGE'], [14, -10, 3, 105, 0, 'VIDEO'],
        [15, -10, 4, 106, 11, 'FLOAT'], [16, -10, 5, 106, 12, 'FLOAT'], [17, -10, 5, 106, 13, 'FLOAT'],
        [20, 101, 0, 107, 0, 'MODEL'], [21, 101, 1, 102, 0, 'CLIP'], [22, 101, 1, 103, 0, 'CLIP'], [23, 101, 1, 104, 0, 'CLIP'], [24, 101, 2, 106, 2, 'VAE'], [29, 101, 2, 108, 1, 'VAE'],
        [25, 102, 0, 106, 0, 'CONDITIONING'], [26, 103, 0, 106, 5, 'CONDITIONING'], [27, 104, 0, 106, 1, 'CONDITIONING'], [28, 105, 0, 106, 4, 'IMAGE'],
        [31, 106, 0, 107, 1, 'CONDITIONING'], [32, 106, 1, 107, 2, 'CONDITIONING'], [33, 106, 2, 107, 3, 'LATENT'], [34, 107, 0, 108, 0, 'LATENT'],
        [30, 108, 0, -20, 0, 'IMAGE'],
      ],
    }],
  },
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

function wsFrame(text) {
  const payload = Buffer.from(text);
  const len = payload.length;
  const header = len < 126 ? Buffer.from([0x81, len]) : len < 65536 ? Buffer.from([0x81, 126, len >> 8, len & 255]) : Buffer.concat([Buffer.from([0x81, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(len)); return b; })()]);
  return Buffer.concat([header, payload]);
}

const agreed = new Set(); // accounts that clicked Agree on the gated model's page since the mock started (POST /hf/agree)
// A "model" the fake Hugging Face (/hf/<name>) hands out.
export const MODEL_BYTES = Buffer.alloc(300 * 1024, 7);
// POST /hf/newer: its maker puts out another big_model.safetensors (same size, other bytes), as of now.
const newer = { n: 0, at: 0 };
export const modelBytesNow = () => (newer.n ? Buffer.alloc(MODEL_BYTES.length, 7 + newer.n) : MODEL_BYTES);

// The fake Civitai (PM_CIVITAI_API points here): four LoRAs. Film Grain Pro has two versions (v2 the newer),
// Members Only Look downloads only with the key civitai_test_key_0123456789, After Dark is adult, Motion Boost Plus
// is for another model. Each version's file is 200 KB of one byte, so its SHA-256 tells which it is.
export const CIVITAI_KEY = 'civitai_test_key_0123456789';
export const civitaiBytes = versionId => Buffer.alloc(200 * 1024, versionId % 251);
const civitaiVersion = (id, name, baseModel, publishedAt, file, extra = {}) => ({
  id, name, baseModel, publishedAt, availability: 'Public', trainedWords: extra.words || [],
  files: [{ id: id * 10, name: file, type: 'Model', primary: true, sizeKB: 200, hashes: { SHA256: crypto.createHash('sha256').update(civitaiBytes(id)).digest('hex').toUpperCase() }, downloadUrl: `/api/download/models/${id}` }],
  images: [{ url: `CIVITAI/civitai/img/${id}.png`, type: 'image', nsfwLevel: 1 }],
});
const CIVITAI = [
  { id: 101, name: 'Film Grain Pro', description: '<p>Adds <b>fine film grain</b> &amp; soft halation.</p><ul><li>Works best at strength 0.6</li></ul><script>window.pwned = 1</script>', nsfw: false, creator: { username: 'grainmaker' }, stats: { downloadCount: 15300, thumbsUpCount: 420 }, modelVersions: [civitaiVersion(1012, 'v2.0', 'Krea 2', '2026-06-01T10:00:00.000Z', 'film_grain_pro.safetensors', { words: ['grainy film'] }), civitaiVersion(1011, 'v1.0', 'Krea 2', '2026-01-15T10:00:00.000Z', 'film_grain_pro.safetensors', { words: ['grainy film'] })] },
  { id: 102, name: 'Members Only Look', nsfw: false, gated: true, creator: { username: 'studio_b' }, stats: { downloadCount: 900, thumbsUpCount: 31 }, modelVersions: [civitaiVersion(1021, 'v1.0', 'Krea 2 Turbo', '2026-03-01T10:00:00.000Z', 'Members Only [Look] é.safetensors')] },
  { id: 103, name: 'After Dark', nsfw: true, paid: true, creator: { username: 'nightowl' }, stats: { downloadCount: 700, thumbsUpCount: 12 }, modelVersions: [civitaiVersion(1031, 'v1.0', 'Krea 2', '2026-02-01T10:00:00.000Z', 'after_dark.safetensors')] },
  { id: 104, name: 'Motion Boost Plus', nsfw: false, creator: { username: 'mover' }, stats: { downloadCount: 5000, thumbsUpCount: 88 }, modelVersions: [civitaiVersion(1041, 'v1.0', 'LTXV 2.3', '2026-04-01T10:00:00.000Z', 'motion_boost_plus.safetensors')] },
];

// And one model that lives on Civitai only, the way Dirty-Moss does: two versions, each with an 8-bit and a full
// file (the ids and sizes its shipped workflows link to), handed to a signed-in account only.
const civitaiModelVersion = (id, name, files) => ({
  id, name, baseModel: 'MOSS Image', publishedAt: '2026-11-15T10:00:00.000Z', availability: 'Public', trainedWords: [], images: [],
  files: files.map(([fileId, file, sizeKB], i) => ({ id: fileId, name: file, type: 'Model', primary: i === 1, sizeKB, hashes: { SHA256: crypto.createHash('sha256').update(civitaiBytes(id)).digest('hex').toUpperCase() }, downloadUrl: `/api/download/models/${id}?fileId=${fileId}` })),
});
// Its maker puts a newer version out (tests/model-versions.test.mjs): the newest comes first, as on Civitai.
// Returns what takes it back.
export function releaseVersion(id, name, files, publishedAt) {
  const model = CIVITAI.find(m => m.id === 3015644);
  const version = { ...civitaiModelVersion(id, name, files), publishedAt };
  model.modelVersions.unshift(version);
  return () => { model.modelVersions = model.modelVersions.filter(v => v !== version); };
}
CIVITAI.push({ id: 3015644, name: 'Dirty-Moss', type: 'Checkpoint', nsfw: false, gated: true, creator: { username: 'maker' }, stats: { downloadCount: 1, thumbsUpCount: 1 }, modelVersions: [
  civitaiModelVersion(3473330, 'Dirty-MossV2', [[3378046, 'Dirty-MossV2-CONVROT8.safetensors', 5286831.49], [3378062, 'Dirty-MossV2.safetensors', 9926439.125]]),
  civitaiModelVersion(3423156, 'Dirty-Moss', [[3317587, 'Dirty-Moss-CONVROT8.safetensors', 5286831.49], [3317613, 'Dirty-Moss.safetensors', 9926439.22]]),
] });

// Files in a folder and its subfolders, as ComfyUI lists them ("sub/name.safetensors").
function filesIn(dir, prefix = '') {
  let out = [];
  for (const d of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    if (d.isDirectory()) out = out.concat(filesIn(path.join(dir, d.name), `${prefix}${d.name}/`));
    else if (/\.safetensors$/.test(d.name)) out.push(prefix + d.name);
  }
  return out;
}

// root: a fake ComfyUI install folder; finished renders are saved to root/output like the real thing, and the
// checkpoints in root/models/checkpoints are offered next to mock_model.safetensors.
// The node types the starter workflows that ship with the app use (workflows/*/*.json): a real ComfyUI with their
// packs lists them, so the mock does too, as plain nodes (no model-file choices: nothing to check there).
const REPO = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
for (const dir of fs.readdirSync(path.join(REPO, 'workflows'), { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  for (const file of fs.readdirSync(path.join(REPO, 'workflows', dir.name)).filter(f => f.endsWith('.json'))) {
    const w = JSON.parse(fs.readFileSync(path.join(REPO, 'workflows', dir.name, file), 'utf8'));
    for (const node of Object.values(w.prompt || {})) {
      const type = node?.class_type;
      if (type && !OBJECT_INFO[type]) OBJECT_INFO[type] = { input: { required: {} }, input_order: { required: [] }, output: [], output_node: false, display_name: type };
    }
  }
}

// Like ComfyUI, every PNG it saves holds the job: a tEXt "prompt" chunk (Prompt Maker's copy must not keep it).
export const MOCK_JOB = '{"6": {"class_type": "CLIPTextEncode", "inputs": {"text": "MOCK JOB WORDS"}}, "4": {"class_type": "UNETLoader", "inputs": {"unet_name": "krea2_raw_fp8_scaled.safetensors", "weight_dtype": "default"}, "_meta": {"title": "Load Diffusion Model"}}}';
function withJob(png) {
  if (png.toString('latin1', 1, 4) !== 'PNG') return png;
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const body = Buffer.concat([Buffer.from('tEXtprompt\0', 'latin1'), Buffer.from(MOCK_JOB, 'latin1')]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(body.length - 4, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc(body), body.length + 4);
  const ihdrEnd = 8 + 12 + png.readUInt32BE(8);
  return Buffer.concat([png.subarray(0, ihdrEnd), chunk, png.subarray(ihdrEnd)]);
}

// previews: pictures the fake Civitai shows for its LoRAs ([{ type, body }], in turn), instead of the plain PNG.
// parts: it also says which model, text encoder and VAE files it has (the ones in root/models/diffusion_models,
// text_encoders and vae), so ⬇ Model files can show a model whose files are here (the guide's screenshots).
export function startMockComfy(port, { png: plain, root = null, mp4 = null, previews = [], parts = false }) {
  const png = withJob(plain);
  let healthFailed = false, secondGpu = '';
  let memoryExtension = true; // false: a ComfyUI that started without Prompt Maker's memory extension
  let outputDir = null; // where it saves instead of root/output (as if started with --output-directory)
  const prompts = [];
  const uploads = [];
  const pictures = new Map(); // what was really uploaded, and what "Finish a picture" got back: name → PNG
  const finishing = { enlarger: false, edits: false, strays: 0 }; // edits: has Qwen Image Edit; strays: its next so many answers are misses; enlarger: has SeedVR2 and its files (also: other model files it has; slowView: ms a picture takes to fetch; viewed: how many were)
  // Finish a picture: a repair paints red where the mask is white. One by a model that edits pictures paints red where it
  // is shown a flat colour, and a fifth further to the right, as something new that sticks out (or, when nothing is
  // covered, in the middle). Enlarging gives the same picture, larger.
  const finished = async prompt => {
    const nodes = Object.values(prompt), of = t => nodes.find(n => n.class_type === t), up = nodes.some(n => n.class_type === 'SeedVR2Conditioning');
    const edits = !up && prompt.finish_back && !of('SetLatentNoiseMask'), stray = edits && finishing.strays > 0 && finishing.strays--; // (it made another picture around the spot)
    if (!up && !edits && !of('SetLatentNoiseMask')) return null;
    const from = await decode(pictures.get(of('LoadImage').inputs.image)), mask = up ? null : edits ? edited(from) : await decode(pictures.get(of('LoadImageMask').inputs.image));
    const scales = nodes.filter(n => n.class_type === 'ImageScale'), { width, height } = (up ? scales[0] : prompt.finish_back).inputs, data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (Math.floor(y * from.height / height) * from.width + Math.floor(x * from.width / width)) * 4;
      data.set(mask?.data[i] ? [220, 30, 30, 255] : stray ? [250, 250, 250, 255] : from.data.subarray(i, i + 4), (y * width + x) * 4);
    }
    return encode({ width, height, data, keep: [] });
  };
  function edited({ width, height, data }) {
    const mask = { data: new Uint8ClampedArray(data.length) }, flat = i => ['255,0,200', '0,255,60', '0,60,255'].includes(data.slice(i, i + 3).join()), set = (x, y) => { if (x < width) mask.data[(y * width + x) * 4] = 255; };
    let any = false;
    for (let y = 0; y < height; y++) {
      const row = []; for (let x = 0; x < width; x++) if (flat((y * width + x) * 4)) row.push(x);
      if (row.length) { any = true; for (let x = row[0]; x <= row.at(-1) + row.length / 5; x++) set(x, y); }
    }
    if (!any) for (let y = Math.round(height * .4); y < height * .6; y++) for (let x = Math.round(width * .4); x < width * .6; x++) set(x, y);
    return mask;
  }
  const history = {};
  // The saved "Mock T2I" workflow, as if it lived in ComfyUI's library (editSaved = you changed it in ComfyUI).
  const saved = { json: SAVED_WORKFLOW, modified: Date.now() - 3600e3 };
  const sockets = new Map();
  const allSockets = new Set();
  const interrupted = new Set();
  const pending = []; // queued, not started: { id, prompt }
  const dropped = new Set(); // taken off the queue before they started
  let server;
  let running = null;
  let chain = Promise.resolve();

  const send = (clientId, msg) => {
    const s = sockets.get(clientId);
    if (s && !s.destroyed) s.write(wsFrame(JSON.stringify(msg)));
  };

  async function execute(id, prompt, clientId) {
    const k = pending.findIndex(x => x.id === id);
    if (k >= 0) pending.splice(k, 1);
    if (dropped.has(id)) return;
    running = id;
    const text = JSON.stringify(prompt);
    const slow = text.includes('SLOWRENDER');
    const verySlow = text.includes('VERYSLOWRENDER'); // long enough to restart Prompt Maker while it runs
    send(clientId, { type: 'execution_start', data: { prompt_id: id } });
    for (const node of ['4', '6', '5', '3']) {
      send(clientId, { type: 'executing', data: { node, prompt_id: id } });
      await sleep(40);
    }
    for (let v = 1; v <= 5; v++) {
      if (interrupted.has(id)) {
        send(clientId, { type: 'execution_interrupted', data: { prompt_id: id } });
        history[id] = { prompt: [0, id, prompt, { client_id: clientId }, ['9']], outputs: {}, status: { status_str: 'error', completed: false, messages: [['execution_interrupted', { prompt_id: id }]] } };
        running = null;
        return;
      }
      // COMFYCRASH: like ComfyUI killed mid-render (out of memory) and started again: the job is just gone, with no
      // message, nothing in history and nothing in the queue.
      if (v === 3 && text.includes('COMFYCRASH')) { running = null; return; }
      send(clientId, { type: 'progress', data: { value: v, max: 5, prompt_id: id, node: '3' } });
      await sleep(verySlow ? 1600 : slow ? 700 : 60);
    }
    if (text.includes('COMFYFAIL')) {
      const err = { prompt_id: id, node_id: '3', node_type: 'KSampler', exception_message: 'Mock sampler exploded' };
      send(clientId, { type: 'execution_error', data: err });
      history[id] = { prompt: [0, id, prompt, { client_id: clientId }, ['9']], outputs: {}, status: { status_str: 'error', completed: false, messages: [['execution_error', err]] } };
      running = null;
      return;
    }
    send(clientId, { type: 'executing', data: { node: '9', prompt_id: id } });
    // MP4TEST (with an mp4 to give): the render is a little video, as a video workflow would make.
    // (finishing.mp4: so is everything a workflow saves as a video.)
    const clip = finishing.mp4 && Object.values(prompt).some(n => /SaveVideo|VideoCombine/.test(n.class_type)), video = clip || (mp4 && text.includes('MP4TEST'));
    if (photo && text.includes('RTDETR_detect')) { // reading a photo: its answers are texts
      await sleep(photo.wait || 0);
      history[id] = { prompt: [0, id, prompt, { client_id: clientId }, ['4']], outputs: { 4: { text: [photo.things] }, 8: { text: ['40.5'] }, ...(prompt[12] && { 12: { text: [photo.people] } }) }, status: { status_str: 'success', completed: true, messages: [] } };
      running = null;
      return;
    }
    const piece = await finished(prompt);
    if (piece) {
      const name = `ComfyUI_temp_${id.slice(0, 6)}.png`;
      pictures.set(name, piece);
      history[id] = { prompt: [0, id, prompt, { client_id: clientId }, ['9']], outputs: { 9: { images: [{ filename: name, subfolder: '', type: 'temp' }] } }, status: { status_str: 'success', completed: true, messages: [] } };
      send(clientId, { type: 'executing', data: { node: null, prompt_id: id } });
      send(clientId, { type: 'execution_success', data: { prompt_id: id } });
      running = null;
      return;
    }
    const made = `mock_${id.slice(0, 6)}.${video ? 'mp4' : 'png'}`;
    if (outputDir || root) fs.writeFileSync(path.join(outputDir || path.join(root, 'output'), made), video ? (clip ? finishing.mp4 : mp4) : png);
    history[id] = { prompt: [0, id, prompt, { client_id: clientId }, ['9']], outputs: { 9: { [video ? 'videos' : 'images']: [{ filename: made, subfolder: '', type: 'output' }] } }, status: { status_str: 'success', completed: true, messages: [] } };
    send(clientId, { type: 'executing', data: { node: null, prompt_id: id } });
    send(clientId, { type: 'execution_success', data: { prompt_id: id } });
    running = null;
  }

  // The LoRAs it offers: the fixed ones, plus whatever is in root/models/loras (a LoRA just downloaded).
  const lorasNow = () => [...new Set([...OBJECT_INFO.LoraLoaderModelOnly.input.required.lora_name[0], ...(root ? filesIn(path.join(root, 'models', 'loras')) : [])])];

  // What it holds in memory: the parts of one render model (Z-Image Turbo's files, so Loaded models can name its workflow).
  const resident = [
    { id: 'image', name: 'z_image_turbo_bf16.safetensors', role: 'main', device: 'cuda:0', bytes: 4 * 2 ** 30 },
    { id: 'encoder', name: 'qwen_3_4b.safetensors', role: 'text', device: 'cuda:0', bytes: 2 ** 30 },
  ];
  let photo = null;
  const handler = async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    let raw = Buffer.alloc(0);
    for await (const c of req) raw = Buffer.concat([raw, c]);
    const p = url.pathname;
    if (p.startsWith('/prompt-maker/memory') && !memoryExtension) return json(404, '404: Not Found');
    if (p === '/prompt-maker/memory') return json(200, { models: resident });
    if (p === '/prompt-maker/memory/release' && req.method === 'POST') {
      const index = resident.findIndex(m => m.id === JSON.parse(raw).id);
      if (index < 0) return json(409, 'Model already released');
      resident.splice(index, 1);
      return json(200, { ok: true });
    }
    if (p === '/free' && req.method === 'POST') return json(200, {});
    if (p === '/duo/status' && secondGpu) return json(200, { remote: { name: secondGpu } });
    if (p === '/system_stats' && healthFailed) return json(500, 'Internal Server Error');
    if (p === '/system_stats') return json(200, { system: { comfyui_version: '0.38.0-mock' }, devices: [{ name: 'cuda:0 Mock GPU : cudaMallocAsync', vram_total: 8 * 2 ** 30, vram_free: 6 * 2 ** 30 }] });
    if (p === '/object_info/LoadImage') return json(200, { LoadImage: { input: { required: { image: ['COMBO', { options: root ? filesIn(path.join(root, 'input')) : [] }] } } } });
    if (p === '/object_info') {
      const info = structuredClone(OBJECT_INFO);
      if (root) info.CheckpointLoaderSimple.input.required.ckpt_name[0].push(...filesIn(path.join(root, 'models', 'checkpoints')));
      info.LoraLoaderModelOnly.input.required.lora_name[0] = lorasNow();
      if (root && parts) for (const [type, input, folder] of [['UNETLoader', 'unet_name', 'diffusion_models'], ['CLIPLoader', 'clip_name', 'text_encoders'], ['VAELoader', 'vae_name', 'vae']]) {
        info[type] = { ...info[type], input: { required: { ...info[type]?.input?.required, [input]: [filesIn(path.join(root, 'models', folder))] } } };
      }
      info.LoraLoaderModelOnly.input.required.lora_name[0].push(...finishing.loras || []); // (the LoRAs some workflows can't do without)
      if (finishing.enlarger) {
        for (const node of ['LoadImage', 'ImageScale', 'SeedVR2Preprocess', 'VAEEncode', 'SeedVR2Conditioning', 'KSampler', 'VAEDecode', 'SeedVR2PostProcessing', 'PreviewImage']) info[node] ||= {};
        for (const [node, input, file] of [['UNETLoader', 'unet_name', 'seedvr2_3b_int8_convrot.safetensors'], ['VAELoader', 'vae_name', 'seedvr2_ema_vae_fp16.safetensors']]) info[node] = { ...info[node], input: { required: { ...info[node]?.input?.required, [input]: [[...(info[node]?.input?.required?.[input]?.[0] || []), ...(finishing.also || []), ...(finishing.files === false ? [] : [file])]] } } };
      }
      // (the files and nodes of Qwen Image Edit)
      if (finishing.edits) {
        for (const node of ['LoadImage', 'FluxKontextImageScale', 'ImageScale', 'SaveImageAdvanced', 'CFGNorm', 'TextEncodeQwenImageEditPlus', 'ModelSamplingAuraFlow', 'VAEEncode', 'VAEDecode', 'KSampler', 'PreviewImage']) info[node] ||= {};
        for (const [node, input, file] of [['UNETLoader', 'unet_name', 'qwen_image_edit_2509_fp8_e4m3fn.safetensors'], ['CLIPLoader', 'clip_name', 'qwen_2.5_vl_7b_fp8_scaled.safetensors'], ['VAELoader', 'vae_name', 'qwen_image_vae.safetensors'], ['LoraLoaderModelOnly', 'lora_name', 'Qwen-Image-Edit-2509-Lightning-4steps-V1.0-bf16.safetensors']]) info[node] = { ...info[node], input: { required: { ...info[node]?.input?.required, [input]: [[...(info[node]?.input?.required?.[input]?.[0] || []), file]] } } };
      }
      if (photo) {
        for (const node of ['LoadImage', 'PreviewAny', 'RTDETR_detect', 'SAM3DBody_Predict', 'MoGeInference', 'MoGeGeometryToFOV']) info[node] ||= {};
        info.UNETLoader = { ...info.UNETLoader, input: { required: { ...info.UNETLoader?.input?.required, unet_name: [[...(info.UNETLoader?.input?.required?.unet_name?.[0] || []), ...(photo.ready ? ['rt_detr_v4-x-hgnet_fp16.safetensors'] : [])]] } } };
        for (const [node, input, file] of [['SAM3DBody_Loader', 'model_file', 'sam_3d_body_dinov3_bf16.safetensors'], ['LoadMoGeModel', 'model_name', 'moge_2_vitl_normal_fp16.safetensors']]) info[node] = { input: { required: { [input]: ['COMBO', { options: photo.ready ? [file] : [] }] } } };
      }
      return json(200, info);
    }
    if (p === '/internal/folder_paths') return json(200, root ? { custom_nodes: [path.join(root, 'custom_nodes')], checkpoints: [path.join(root, 'models', 'checkpoints')], loras: [path.join(root, 'models', 'loras')], ...Object.fromEntries(['diffusion_models', 'text_encoders', 'vae'].map(f => [f, [path.join(root, 'models', f)]])) } : {});
    // The fake Hugging Face: /hf/<name> is open; /hf/gated/<name> only for the account hf_test_ok (hf_test_terms is
    // an account that hasn't clicked Agree: 403), and /api/whoami-v2 names the account a token belongs to.
    if (p === '/api/whoami-v2') {
      const auth = req.headers.authorization || '';
      if (auth === 'Bearer hf_test_scoped') return json(200, { name: 'tester', auth: { type: 'access_token', accessToken: { role: 'fineGrained', fineGrained: { global: [], scoped: [] } } } }); // a fine-grained token without gated access
      return ['Bearer hf_test_ok', 'Bearer hf_test_terms'].includes(auth) ? json(200, { name: 'tester', fullname: 'A Tester', auth: { type: 'access_token', accessToken: { role: 'read' } } }) : json(401, { error: 'Invalid credentials in Authorization header' });
    }
    if (p === '/hf/agree' && req.method === 'POST') { agreed.add('Bearer hf_test_terms'); return json(200, {}); } // that account clicks Agree
    if (p === '/hf/newer' && req.method === 'POST') { newer.n++; newer.at = Date.now(); return json(200, {}); }
    // What a repo's files are right now (size, SHA-256, last change): the check for newer versions asks this.
    if (/^\/api\/models\/.+\/paths-info\/[^/]+$/.test(p) && req.method === 'POST') {
      const bytes = modelBytesNow();
      return json(200, (JSON.parse(raw.toString() || '{}').paths || []).map(file => ({ type: 'file', path: file, size: bytes.length, lfs: { oid: crypto.createHash('sha256').update(bytes).digest('hex'), size: bytes.length }, lastCommit: { date: new Date(newer.at || Date.UTC(2025, 0, 1)).toISOString() } })));
    }
    if (p.startsWith('/hf/')) {
      if (p.startsWith('/hf/gated/') && req.headers.authorization !== 'Bearer hf_test_ok' && !agreed.has(req.headers.authorization)) return json(req.headers.authorization === 'Bearer hf_test_terms' ? 403 : 401, { error: 'Access to this model is restricted.' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': MODEL_BYTES.length });
      return res.end(p.endsWith('/big_model.safetensors') ? modelBytesNow() : MODEL_BYTES);
    }
    // The fake Civitai (see CIVITAI above).
    if (p === '/api/v1/enums') return json(200, { ActiveBaseModel: ['Krea 2', 'Krea 2 Turbo', 'LTXV 2.3', 'SDXL 1.0', 'Other'] });
    if (p === '/api/v1/me') return req.headers.authorization === `Bearer ${CIVITAI_KEY}` ? json(200, { id: 7, username: 'tester' }) : json(401, { error: 'Unauthorized' });
    if (p.startsWith('/api/v1/') || p.startsWith('/api/download/models/') || p.startsWith('/civitai/img/')) {
      const here = `http://${req.headers.host}`;
      const out = m => JSON.parse(JSON.stringify(m).replaceAll('CIVITAI', here));
      const versions = CIVITAI.flatMap(m => m.modelVersions.map(v => ({ ...v, modelId: m.id, model: { name: m.name }, gated: m.gated })));
      // (A paid model's versions carry paidAccess, and download for nobody: no account here has unlocked it.)
      for (const m of CIVITAI) if (m.paid) for (const v of m.modelVersions) v.paidAccess = { permanent: true, endsAt: null };
      let hit;
      if (p === '/api/v1/models') {
        const bases = url.searchParams.getAll('baseModels');
        const query = (url.searchParams.get('query') || '').toLowerCase();
        const items = CIVITAI.filter(m => m.modelVersions.some(v => bases.includes(v.baseModel)) && (!query || m.name.toLowerCase().includes(query)) && (url.searchParams.get('nsfw') === 'true' || !m.nsfw));
        if (url.searchParams.get('sort') === 'Newest') items.sort((a, b) => b.modelVersions[0].publishedAt.localeCompare(a.modelVersions[0].publishedAt));
        return json(200, { items: items.map(out), metadata: {} });
      }
      if ((hit = p.match(/^\/api\/v1\/models\/(\d+)$/))) { const m = CIVITAI.find(x => x.id === Number(hit[1])); return m ? json(200, out(m)) : json(404, { error: 'Not found' }); }
      if ((hit = p.match(/^\/api\/v1\/model-versions\/by-hash\/(\w+)$/))) { const v = versions.find(x => x.files[0].hashes.SHA256 === hit[1].toUpperCase()); return v ? json(200, out(v)) : json(404, { error: 'Not found' }); }
      if ((hit = p.match(/^\/api\/v1\/model-versions\/(\d+)$/))) { const v = versions.find(x => x.id === Number(hit[1])); return v ? json(200, out(v)) : json(404, { error: 'Not found' }); }
      if ((hit = p.match(/^\/api\/download\/models\/(\d+)$/))) {
        const v = versions.find(x => x.id === Number(hit[1]));
        if (!v) return json(404, { error: 'Not found' });
        if (v.gated && req.headers.authorization !== `Bearer ${CIVITAI_KEY}`) return json(401, { error: 'Unauthorized' });
        if (v.paidAccess) return json(req.headers.authorization === `Bearer ${CIVITAI_KEY}` ? 403 : 401, { error: 'Unauthorized' });
        const bytes = civitaiBytes(v.id);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length });
        return res.end(bytes);
      }
      if (p.startsWith('/civitai/img/')) {
        const pic = previews.length ? previews[CIVITAI.findIndex(m => m.modelVersions.some(v => p.endsWith(`/${v.id}.png`))) % previews.length] || previews[0] : { type: 'image/png', body: png };
        res.writeHead(200, { 'Content-Type': pic.type, 'Content-Length': pic.body.length });
        return res.end(pic.body);
      }
      return json(404, { error: 'Not found' });
    }
    if (p === '/experiment/models/loras') {
      return json(200, OBJECT_INFO.LoraLoaderModelOnly.input.required.lora_name[0].map(name => {
        const st = root && fs.existsSync(path.join(root, 'models', 'loras', name)) ? fs.statSync(path.join(root, 'models', 'loras', name)) : null;
        return { name, pathIndex: 0, modified: st ? st.mtimeMs / 1000 : 1700000000, created: 1700000000, size: st ? st.size : 1 };
      }));
    }
    if (p === '/models/loras') return json(200, lorasNow());
    if (p === '/api/userdata') return json(200, [{ path: 'Mock T2I.json', size: 2000, modified: saved.modified }, { path: '.index.json', size: 10, modified: 0 }]);
    if (p === `/api/userdata/${encodeURIComponent('workflows/Mock T2I.json')}` || p === '/api/userdata/workflows/Mock T2I.json' || decodeURIComponent(p) === '/api/userdata/workflows/Mock T2I.json') return json(200, saved.json);
    if (p === '/templates/video_wan_animate2.json') return json(200, WAN_TEMPLATE);
    if (p === '/upload/image' && req.method === 'POST') {
      const name = /filename="([^"]+)"/.exec(raw.toString('latin1'))?.[1] || 'upload.png';
      uploads.push(name);
      const start = raw.indexOf('\r\n\r\n', raw.indexOf(`filename="${name}"`)) + 4; // (of a form with the picture first)
      if (name.includes('_finish-')) pictures.set(name, raw.subarray(start, raw.indexOf(raw.subarray(0, raw.indexOf('\r\n')), start) - 2));
      if (root) fs.writeFileSync(path.join(root, 'input', name), png);
      return json(200, { name, subfolder: '', type: 'input' });
    }
    if (p === '/prompt' && req.method === 'POST') {
      const body = JSON.parse(raw.toString());
      const id = crypto.randomUUID();
      prompts.push({ id, ...body });
      pending.push({ id, prompt: body.prompt });
      chain = chain.then(() => execute(id, body.prompt, body.client_id));
      // SKIPOUT: like ComfyUI when one output fails its checks: the rest is queued, the reasons come back.
      const skipped = JSON.stringify(body.prompt).includes('SKIPOUT') ? { 9: { class_type: 'SaveImage', errors: [{ message: 'Value not in list', details: "ckpt_name: 'gone.safetensors' not in ['mock_model.safetensors']" }] } } : {};
      return json(200, { prompt_id: id, number: prompts.length, node_errors: skipped });
    }
    if (p === '/history' && req.method === 'GET') return json(200, history);
    if (p === '/history' && req.method === 'POST') {
      const body = JSON.parse(raw.toString() || '{}');
      for (const id of body.delete || []) delete history[id];
      if (body.clear) for (const id of Object.keys(history)) delete history[id];
      res.writeHead(200);
      return res.end();
    }
    if (p.startsWith('/history/')) {
      const id = decodeURIComponent(p.slice('/history/'.length));
      return json(200, history[id] ? { [id]: history[id] } : {});
    }
    if (p === '/queue' && req.method === 'GET') {
      const job = id => [prompts.findIndex(x => x.id === id), id, prompts.find(x => x.id === id)?.prompt, { client_id: prompts.find(x => x.id === id)?.client_id }, ['9']];
      return json(200, { queue_running: running ? [job(running)] : [], queue_pending: pending.filter(x => !dropped.has(x.id)).map(x => job(x.id)) });
    }
    if (p === '/queue' && req.method === 'POST') {
      const body = raw.length ? JSON.parse(raw.toString()) : {};
      for (const id of body.delete || []) dropped.add(id);
      return json(200, {});
    }
    if (p === '/interrupt') {
      const body = raw.length ? JSON.parse(raw.toString()) : {};
      if (body.prompt_id) interrupted.add(body.prompt_id);
      res.writeHead(200);
      return res.end();
    }
    if (p === '/view' && pictures.has(url.searchParams.get('filename'))) { finishing.viewed = (finishing.viewed || 0) + 1; if (finishing.slowView) await new Promise(r => setTimeout(r, finishing.slowView)); res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(pictures.get(url.searchParams.get('filename'))); }
    if (p === '/view') {
      const video = /\.mp4$/.test(url.searchParams.get('filename') || '') && (finishing.mp4 || mp4);
      res.writeHead(200, { 'Content-Type': video ? 'video/mp4' : 'image/png' });
      return res.end(video || png);
    }
    json(404, { error: 'not found' });
  };

  const listen = () => new Promise(resolve => {
    server = http.createServer(handler);
    server.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      const clientId = new URL(req.url, 'http://x').searchParams.get('clientId');
      sockets.set(clientId, socket);
      allSockets.add(socket);
      socket.on('close', () => allSockets.delete(socket));
      socket.on('data', () => {});
      socket.on('error', () => {});
      socket.write(wsFrame(JSON.stringify({ type: 'status', data: { sid: clientId, status: { exec_info: { queue_remaining: 0 } } } })));
    });
    server.listen(port, '127.0.0.1', resolve);
  });

  return {
    setPhoto(value) { photo = value; }, // { ready: its model files are here, things, people: the texts it answers }
    prompts,
    uploads,
    pictures,
    finishing,
    history,
    setSecondGpu(name) { secondGpu = name; },
    setHealthFailed(value) { healthFailed = value; },
    setMemoryExtension(value) { memoryExtension = value; },
    // What it holds in memory; given a list, it holds that instead.
    memory(list) { if (list) resident.splice(0, resident.length, ...list); return [...resident]; },
    setOutputDir(dir) { outputDir = dir; },
    editSaved(fn) {
      saved.json = fn(structuredClone(saved.json));
      saved.modified = Date.now();
    },
    start: listen,
    stop: () => new Promise(resolve => {
      for (const s of allSockets) s.destroy();
      allSockets.clear();
      sockets.clear();
      server.closeAllConnections();
      server.close(resolve);
    }),
  };
}
