// One pose graph, ten choices. Keep the choice with the render overrides so queued
// jobs and Library re-renders keep their model, even after the next pick on Create.
export const POSE_KEY = '1|unet_name';
const hf = (directory, name) => ({
  name, directory, url: `https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/${directory}/${name}`,
});
const dirty = (name, version, id) => ({
  name, directory: 'diffusion_models', url: `https://civitai.com/api/download/models/${version}?fileId=${id}`,
});
export const poseChoices = [
  ['MOSS SFT', hf('diffusion_models', 'moss_image_sft_int8_convrot.safetensors'), hf('diffusion_models', 'moss_image_sft_bf16.safetensors')],
  ['MOSS Base', hf('diffusion_models', 'moss_image_base_int8_convrot.safetensors'), hf('diffusion_models', 'moss_image_base_bf16.safetensors')],
  ['Dirty-Moss V3', dirty('Dirty-MossV3-CONVROT8.safetensors', 3511181, 3426658), dirty('Dirty-MossV3.safetensors', 3511181, 3426662)],
  ['Dirty-Moss V2', dirty('Dirty-MossV2-CONVROT8.safetensors', 3473330, 3378046), dirty('Dirty-MossV2.safetensors', 3473330, 3378062)],
  ['Dirty-Moss V1', dirty('Dirty-Moss-CONVROT8.safetensors', 3423156, 3317587), dirty('Dirty-Moss.safetensors', 3423156, 3317613)],
].flatMap(([family, small, full]) => [
  { family, size: '8-bit', model: small, encoder: hf('text_encoders', 'qwen3.5_9b_w4a8_gptq.safetensors') },
  { family, size: 'Full', model: full, encoder: hf('text_encoders', 'qwen3.5_9b_bf16.safetensors') },
]);

// Recognize both the starter on disk and its selected model in an API response.
// An uploaded graph, even one named "MOSS Image Pose", owns its own loaders.
export function isMossPose(w) {
  const p = w?.prompt;
  return w?.modelId === 'moss-image-pose' && w.source === 'starter:moss-image-pose/pose.json'
    && p?.[1]?.class_type === 'UNETLoader'
    && p[2]?.class_type === 'CLIPLoader' && p[2].inputs?.type === 'moss_image'
    && p[8]?.class_type === 'TextEncodeMOSSImageEdit'
    && poseChoices.some(c => c.model.name === p[1].inputs?.unet_name && c.encoder.name === p[2].inputs.clip_name);
}

export const posePicker = {
  key: POSE_KEY,
  choices: poseChoices.map(({ family, size, model }) => ({ family, size, file: model.name })),
};

export function poseChoice(w, file = w?.overrides?.[POSE_KEY] ?? poseChoices[0].model.name) {
  return isMossPose(w) ? poseChoices.find(c => c.model.name === file) : null;
}

// Apply the paired loaders and their download links together. Never change the
// saved graph: a run made with the original SFT 8-bit has no override at all.
export function withPoseFiles(w, choice = poseChoice(w)) {
  if (!choice) return w;
  const { model, encoder } = choice;
  const p = w.prompt;
  return {
    ...w,
    prompt: {
      ...p,
      1: { ...p[1], inputs: { ...p[1].inputs, unet_name: model.name } },
      2: { ...p[2], inputs: { ...p[2].inputs, clip_name: encoder.name } },
    },
    models: [model, encoder, ...(w.models || []).filter(m => !['diffusion_models', 'text_encoders'].includes(m.directory))],
  };
}
