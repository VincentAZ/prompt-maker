// A version identifies the exact weight set and sampler semantics. There are
// deliberately no paths, executables, graph nodes or model URLs in a recipe.
export const preset = {
  format: 'prompt-maker-recipe', version: 1, model: 'z-image-turbo-bf16',
  engine: 'sd.cpp-75c49f8', sampler: 'res_multistep', scheduler: 'simple',
  steps: 8, cfg: 1, shift: 3,
};
export const sizes = ['512x512', '768x512', '512x768', '1024x1024'];
const fields = new Set([...Object.keys(preset), 'prompt', 'seed', 'size']);

export function validateRecipe(value) {
  if (!value || Object.entries(preset).some(([k, v]) => value[k] !== v) || Object.keys(value).some(k => !fields.has(k))) {
    throw new Error('Only the built-in Z-Image Turbo recipe is supported. No other steps can be applied yet.');
  }
  if (!sizes.includes(value.size)) throw new Error('Choose a supported picture size.');
  if (!Number.isInteger(value.seed) || value.seed < 0 || value.seed > 2147483647) throw new Error('Seed must be a whole number from 0 to 2147483647.');
  if (typeof value.prompt !== 'string' || !value.prompt.trim() || value.prompt.length > 4000 || value.prompt.includes('\0')) {
    throw new Error('Use a prompt of 1 to 4,000 characters.');
  }
  if (/<\s*(?:lora|lyco|embedding)\s*:/i.test(value.prompt)) throw new Error('This recipe cannot load extra models.');
  return value;
}
