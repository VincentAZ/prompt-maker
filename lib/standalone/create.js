import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as store from '../store.js';
import { buildGenerateMessages, masterFor, modelFor, fitToRoom, cleanPrompt } from '../prompt.js';
import { looksRefused } from '../brains.js';
import { withBrain, render } from './engines.js';
import { makeRecipe, sizes, validateRecipe } from './recipe.js';

const aspects = { '512x512': '1:1', '768x512': '3:2', '512x768': '2:3', '1024x1024': '1:1' };
const brain = 'Qwen3-VL-2B-Instruct';

async function writePrompt(runtime, model, params, job) {
  const settings = await store.getSettings();
  // The small starter Brain copies unrelated portrait details from the example
  // prompts. Keep the model's guide and use the creator's idea as its only example.
  const { messages, fits } = fitToRoom({ ...modelFor(model, settings), examples: [] }, 8192, m =>
    buildGenerateMessages(masterFor(settings), m, params, null, { index: 0, count: 1, previous: [] }));
  if (!fits) throw new Error('Try a shorter idea so the Brain has room to answer.');
  messages.at(-1).content += '\nDescribe this scene in three short sentences. Keep the same subjects. Add detail only to their color, texture and lighting. Never introduce people, animals, props or text absent from the theme. Omit camera specifications and framing labels.';
  job.send({ type: 'status', text: 'Starting the Brain…' });
  return withBrain(runtime, job, async chat => {
    job.send({ type: 'status', text: 'Writing your prompt…' });
    const answer = await chat({ messages, temperature: 0.15, max_tokens: 512 },
      ({ text }) => job.send({ type: 'delta', text }));
    const prompt = cleanPrompt(answer.text);
    if (!prompt || looksRefused(prompt)) throw new Error('The Brain did not write a prompt. Try rewording your idea.');
    return prompt;
  });
}

export async function createPicture(runtime, body, { send, signal }) {
  const model = await store.getModel('z-image-turbo');
  if (!model) throw new Error('The Z-Image Turbo playbook is missing.');
  const replay = body.recipe !== undefined;
  const keys = replay ? ['recipe'] : ['theme', 'size', 'exact'];
  if (Object.keys(body).some(k => !keys.includes(k))) throw new Error('This recipe contains unsupported settings.');
  const size = replay ? validateRecipe(body.recipe).size : body.size ?? sizes[0];
  if (!sizes.includes(size)) throw new Error('Choose a supported size.');
  const theme = replay ? body.recipe.prompt : (typeof body.theme === 'string' ? body.theme.trim() : '');
  if (!theme || theme.length > 4000) throw new Error('Enter an idea of 1 to 4,000 characters.');
  const params = { theme, resolution: size.replace('x', '×'), aspectRatio: aspects[size], length: 'short' };
  const manual = replay || body.exact === true;
  const llmModel = manual ? null : brain;
  const cwd = await fs.mkdtemp(path.join(store.DATA_DIR, 'making-'));
  const start = Date.now();
  try {
    const text = manual ? theme : await writePrompt(runtime, model, params, { send, signal, cwd });
    const recipe = replay ? body.recipe : makeRecipe(text, size);
    signal.throwIfAborted();
    const t0 = Date.now();
    send({ type: 'prompt', recipe, seconds: (t0 - start) / 1000 });
    send({ type: 'status', text: 'Loading Z-Image Turbo…' });
    const png = await render(runtime, recipe, { cwd, signal, progress: (step, total) => send({ type: 'step', step, total }) });
    signal.throwIfAborted();
    const id = randomUUID();
    const file = id + '.png';
    const destination = path.join(store.RENDERS_DIR, file);
    const createdAt = new Date().toISOString();
    const { seed, sampler, cfg, steps } = recipe;
    const result = {
      id, createdAt, text, recipe, seed, sampler, cfg, steps, versionIndex: 0, count: 1,
      modelId: model.id, modelName: model.name, workflowId: 'native-z-image-turbo', workflowName: 'Z-Image Turbo',
      brain: llmModel, size: params.resolution, aspect: params.aspectRatio, files: [{ file, kind: 'image' }],
      secs: (Date.now() - t0) / 1000,
    };
    await fs.writeFile(path.join(cwd, 'ready.png'), png, { flag: 'wx', mode: 0o600 });
    signal.throwIfAborted();
    await fs.rename(path.join(cwd, 'ready.png'), destination);
    try {
      return await store.addHistory({
        modelId: model.id, modelName: model.name, modelKind: model.kind, ...params, manual, llmModel, llmName: llmModel,
        variations: [{ versions: [{ text, createdAt, instruction: null, llmModel, llmName: llmModel }], renders: [result] }],
      });
    } catch (err) {
      await fs.unlink(destination);
      throw err;
    }
  } finally {
    await fs.rm(cwd, { recursive: true, force: true, maxRetries: 5 }).catch(() =>
      console.warn('A temporary picture folder will be cleared on the next start.'));
  }
}
