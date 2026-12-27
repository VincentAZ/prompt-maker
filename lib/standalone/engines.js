import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { readCompletion } from '../chat-stream.js';
import { validateRecipe, withRecipe } from './recipe.js';
import { checkMemory } from './setup.js';

const threads = String(Math.min(10, os.availableParallelism()));
const children = new Set();
process.once('exit', () => { for (const child of children) child.kill('SIGKILL'); });

// No shell, provider settings, credentials, Python paths or shared library paths
// from the user's environment. The two builds carry different ggml libraries.
function launch(bin, args, { cwd, signal, onLog, env = {} }) {
  signal.throwIfAborted();
  const windows = process.platform === 'win32';
  const child = spawn(bin, args, {
    cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    env: { HOME: cwd, TMPDIR: cwd, TEMP: cwd, TMP: cwd,
      ...(windows ? { SystemRoot: process.env.SystemRoot, USERPROFILE: cwd, PATH: process.env.SystemRoot + '\\System32' } :
        { PATH: '/usr/bin:/bin', LD_LIBRARY_PATH: path.dirname(bin) }), ...env },
  });
  children.add(child);
  let closed = false, forced, failure = '';
  const stop = () => {
    if (closed || forced) return;
    child.kill();
    forced = setTimeout(() => { if (!closed) child.kill('SIGKILL'); }, 2500);
  };
  signal.addEventListener('abort', stop, { once: true });
  const done = new Promise(resolve => {
    child.on('error', () => { failure = 'The engine could not start. Check the installation.'; });
    for (const pipe of [child.stdout, child.stderr]) {
      pipe.setEncoding('utf8');
      pipe.on('data', text => {
        if (/out of memory|failed to allocate|CUDA.*alloc failed/i.test(text)) failure = 'Not enough memory. Close other apps or try a smaller picture.';
        if (/error while loading shared libraries|version .* not found/i.test(text)) failure = 'This engine build is incompatible with your system libraries.';
        onLog(text);
      });
    }
    child.once('close', code => {
      closed = true;
      children.delete(child);
      clearTimeout(forced);
      signal.removeEventListener('abort', stop);
      resolve({ code, failure });
    });
  });
  return { done, stop, get closed() { return closed; } };
}

export async function withBrain(runtime, { cwd, signal }, work) {
  const key = randomBytes(32).toString('hex');
  let log = '', port;
  const proc = launch(runtime.llama, [
    '--host', '127.0.0.1', '--port', '0', '--no-webui', '--offline', '--jinja',
    '--model', runtime.brain, '--mmproj', runtime.projector, '--alias', 'brain',
    '--ctx-size', '8192', '--parallel', '1', '--threads', threads, '--gpu-layers', '0', '--no-mmproj-offload',
  ], { cwd, signal, env: { LLAMA_API_KEY: key }, onLog(text) {
    log += text;
    port ||= log.match(/listening on http:\/\/(?:localhost|127\.0\.0\.1):(\d+)\s/)?.[1];
    log = log.slice(-2048);
  } });
  try {
    const deadline = Date.now() + 120000;
    while (!port) {
      signal.throwIfAborted();
      if (proc.closed) throw new Error((await proc.done).failure || 'The Brain stopped during startup. Check its model files and available memory.');
      if (Date.now() > deadline) throw new Error('The Brain took too long to start. Try again.');
      await sleep(75, null, { signal });
    }
    const base = 'http://127.0.0.1:' + port;
    const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
    for (;;) {
      const health = await fetch(base + '/health', { headers, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
      if (health.ok && (await health.json()).status === 'ok') break;
      if (health.status !== 503 || proc.closed || Date.now() > deadline) throw new Error('The Brain could not start. Try again.');
      await health.body?.cancel();
      await sleep(200, null, { signal });
    }
    return await work(async (body, onUpdate) => {
      const res = await fetch(base + '/v1/chat/completions', {
        method: 'POST', headers, redirect: 'error', signal,
        body: JSON.stringify({ ...body, model: 'brain', stream: true }),
      });
      if (!res.ok) throw new Error('The Brain could not write this prompt. Try a shorter idea.');
      const result = await readCompletion(res, { signal, onUpdate, name: 'The Brain' });
      if (!result.finishReason || result.finishReason === 'length') throw new Error('The Brain stopped before finishing. Try a shorter idea.');
      return result;
    });
  } finally {
    proc.stop();
    await proc.done;
  }
}

export async function render(runtime, recipe, { cwd, signal, progress }) {
  const { prompt, size, seed, steps, cfg, sampler, scheduler, shift } = validateRecipe(recipe);
  await checkMemory(runtime.cuda, size);
  const [width, height] = size.split('x');
  const file = path.join(cwd, 'prompt.txt');
  const output = path.join(cwd, 'picture.png');
  await fs.writeFile(file, prompt, { flag: 'wx', mode: 0o600 });
  let tail = '', step = 0;
  const proc = launch(runtime.sd, [
    '--diffusion-model', runtime.diffusion, '--llm', runtime.encoder, '--vae', runtime.decoder,
    '--prompt-file', file, '--disable-image-metadata', '--output', output,
    '-W', width, '-H', height, '--seed', String(seed), '--threads', threads,
    '--steps', String(steps), '--cfg-scale', String(cfg), '--flow-shift', String(shift),
    '--sampling-method', sampler, '--scheduler', scheduler,
    ...(runtime.cuda ? ['--backend', 'cuda0'] : ['--backend', 'cpu']),
  ], { cwd, signal, env: { CUDA_DEVICE_ORDER: 'PCI_BUS_ID' }, onLog(text) {
    tail = (tail + text).slice(-1024);
    for (const match of tail.matchAll(/\|\s*(\d+)\/(\d+)\s*-/g)) {
      if (+match[2] === steps && +match[1] > step && +match[1] <= steps) {
        step = +match[1];
        progress(step, steps);
      }
    }
  } });
  const { code, failure } = await proc.done;
  signal.throwIfAborted();
  if (code !== 0) throw new Error(failure || 'The renderer stopped. Check available memory and model files.');
  if ((await fs.stat(output).catch(() => null))?.size > 12 * 1024 * 1024) throw new Error('The picture was larger than expected.');
  return withRecipe(await fs.readFile(output), recipe);
}
