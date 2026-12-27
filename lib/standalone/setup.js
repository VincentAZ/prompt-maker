import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { archives, weights } from './catalog.js';

const exec = promisify(execFile);
const size = file => fs.stat(file).then(s => s.isFile() ? s.size : 0, () => 0);
const win = process.platform === 'win32';
const removeTemp = folder => fs.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

export async function hardware() {
  const ram = Math.round(os.totalmem() / 2 ** 30);
  const result = { ram, gpu: null };
  try {
    const { stdout } = await exec('nvidia-smi', ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits', '-i', '0'], { windowsHide: true, timeout: 4000 });
    const [name, total, free] = stdout.trim().split(/,\s*/);
    if (+total > 0) result.gpu = { name, total: Math.floor(total / 1024), free: Math.floor(free / 1024) };
  } catch { /* The CPU build needs no NVIDIA software. */ }
  return result;
}

// This full-weight preview keeps the Brain and renderer out of memory together.
// The 512px CPU probe peaked just under 12 GiB. Allow headroom for larger sizes.
export async function checkMemory(cuda, size) {
  if (cuda) {
    const { gpu } = await hardware();
    if (!gpu || gpu.free < 24) throw new Error('This preview needs 24 GB of free graphics memory. Close other GPU apps or choose CPU in setup.');
    return;
  }
  let bytes = os.freemem();
  if (process.platform === 'linux') {
    const info = await fs.readFile('/proc/meminfo', 'utf8').catch(() => '');
    bytes = Number(info.match(/^MemAvailable:\s+(\d+)/m)?.[1]) * 1024 || bytes;
  }
  const min = size === '1024x1024' ? 20 : 14;
  if (bytes < min * 2 ** 30) throw new Error('Free at least ' + min + ' GB of memory before making this picture.');
}

// The manifest and destination come only from our catalog. Keep interrupted bytes
// private, rehash them before resuming and never install an unchecked response.
export async function download(asset, folder, { signal, progress, request = fetch }) {
  const file = path.join(folder, asset.filename);
  const partial = file + '.part';
  // A verified archive might still be here after a cancelled or failed unpack.
  if (await size(file) === asset.bytes) await fs.rename(file, partial);
  let offset = await size(partial);
  let hash = createHash('sha256');
  if (offset > asset.bytes) { await fs.unlink(partial); offset = 0; }
  if (offset) {
    progress('Checking ' + asset.name, 0);
    for await (const chunk of createReadStream(partial, { signal })) hash.update(chunk);
  }
  if (offset < asset.bytes) {
    const response = await request(asset.url, { signal, headers: offset ? { Range: 'bytes=' + offset + '-' } : {} });
    if (response.status === 200) {
      offset = 0;
      hash = createHash('sha256');
    } else if (response.status !== 206 || response.headers.get('content-range') !== 'bytes ' + offset + '-' + (asset.bytes - 1) + '/' + asset.bytes) {
      await response.body?.cancel();
      throw new Error('Could not download ' + asset.name + ' (HTTP ' + response.status + '). Try again to resume.');
    }
    let last = 0;
    await pipeline(response.body, async function* (source) {
      for await (const chunk of source) {
        offset += chunk.length;
        if (offset > asset.bytes) throw new Error('Download larger than expected. Try setup again.');
        hash.update(chunk);
        if (Date.now() - last > 250) { progress(asset.name, offset / asset.bytes); last = Date.now(); }
        yield chunk;
      }
    }, createWriteStream(partial, { flags: offset ? 'a' : 'w', mode: 0o600 }), { signal });
  }
  signal.throwIfAborted();
  if (offset !== asset.bytes) throw new Error('Download interrupted. Try setup again to resume.');
  if (hash.digest('hex') !== asset.sha256) {
    await fs.unlink(partial);
    throw new Error(asset.name + ' failed its file check. Download it again.');
  }
  await fs.rename(partial, file);
  progress(asset.name, 1);
  return file;
}

function engine(root, name, assets) {
  const folder = path.join(root, name + '-' + assets[0].sha256.slice(0, 12));
  const bin = name === 'brain' ? 'llama-server' : 'sd-cli';
  const sub = !win && name === 'brain' ? 'llama-b13728' : '';
  return { folder, assets, executable: path.join(folder, sub, bin + (win ? '.exe' : '')) };
}

async function unpack(file, folder, signal) {
  const zip = !win && file.endsWith('.zip');
  const command = win ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : zip ? 'unzip' : 'tar';
  try {
    await exec(command, zip ? ['-qo', file, '-d', folder] : ['-xf', file, '-C', folder], { windowsHide: true, signal });
  } catch (err) {
    signal.throwIfAborted();
    throw new Error('Could not unpack the engine. Check that ' + command + ' is installed and there is enough space.');
  }
}

export async function plan(root, cuda) {
  if (process.arch !== 'x64') throw new Error('This preview needs an x64 computer.');
  const builds = archives(process.platform, cuda);
  const brain = engine(root, 'brain', builds.brain);
  const renderer = engine(root, 'renderer', builds.renderer);
  const missing = [];
  for (const e of [brain, renderer]) if (!await size(e.executable)) missing.push(e);
  const files = {};
  for (const [key, asset] of Object.entries(weights)) {
    files[key] = path.join(root, asset.filename);
    if (await size(files[key]) !== asset.bytes) missing.push({ assets: [asset] });
  }
  const assets = missing.flatMap(m => m.assets);
  let bytes = 0;
  for (const a of assets) {
    if (await size(path.join(root, a.filename)) === a.bytes) continue;
    const partial = await size(path.join(root, a.filename + '.part'));
    bytes += partial > a.bytes ? a.bytes : a.bytes - partial;
  }
  const disk = await fs.statfs(root);
  const free = disk.bavail * disk.bsize;
  const needed = missing.length ? bytes + (cuda ? 5 : 1) * 1e9 : 0;
  return { root, missing, runtime: { ...files, cuda, llama: brain.executable, sd: renderer.executable },
    info: { cuda, ready: !missing.length, bytes, needed, free } };
}

export async function install(plan, options) {
  if (plan.info.free < plan.info.needed) throw new Error('Free up space before starting setup.');
  if (plan.info.cuda) await checkMemory(true);
  else if (os.totalmem() < 14 * 2 ** 30) throw new Error('This preview needs at least 14 GB of memory for CPU rendering.');
  for (const item of plan.missing) {
    options.signal.throwIfAborted();
    if (!item.folder) {
      await download(item.assets[0], plan.root, options);
      continue;
    }
    const tmp = await fs.mkdtemp(path.join(plan.root, 'unpack-'));
    try {
      const archives = [];
      for (const asset of item.assets) {
        const archive = await download(asset, plan.root, options);
        archives.push(archive);
        options.progress('Unpacking ' + asset.name, 0);
        await unpack(archive, tmp, options.signal);
      }
      const executable = path.join(tmp, path.relative(item.folder, item.executable));
      if (!await size(executable)) throw new Error('The engine was missing from its download.');
      options.signal.throwIfAborted();
      // Only replace the versioned, app-owned installation after a complete unpack.
      await removeTemp(item.folder);
      await fs.rename(tmp, item.folder);
      for (const archive of archives) await fs.unlink(archive).catch(() => {});
    } finally { await removeTemp(tmp).catch(() => {}); }
  }
}
