// Local copies outside the Library. Treat every path from the chooser as untrusted.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { drives, IMAGE_FILE, VIDEO_FILE } from './folders.js';
import { LOOPBACK_ADDRESS } from './http.js';
import { DATA_DIR, RENDERS_DIR, getSettings, setSaveToFolder, httpError } from './store.js';

const app = path.resolve(import.meta.dirname, '..');
const home = os.homedir();
const illegal = /[<>:"/\\|?*\x00-\x1f\x7f]/g;
const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
const missing = 'That folder is gone. Choose another folder.';
const denied = 'You can’t save here. Choose another folder.';
const full = 'There’s no space left on this drive.';

export function requireLocal(req) {
  if (!LOOPBACK_ADDRESS.test(req.socket.remoteAddress || '')) throw httpError(403, 'Save to… works only on this computer.');
}

function inside(root, dir) {
  const rel = path.relative(root, dir);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function place(dir) {
  return { dir, shown: inside(home, dir) ? path.join('~', path.relative(home, dir)) : dir };
}

function problem(err) {
  if (err.status) return err;
  if (['ENOSPC', 'EDQUOT'].includes(err.code)) return httpError(507, full);
  if (['ENOENT', 'ENOTDIR', 'ENODEV', 'ESTALE', 'ENXIO', 'EIO'].includes(err.code)) return httpError(404, missing);
  return httpError(403, denied);
}

const folderId = stat => String(stat.dev) + ':' + stat.ino;

// Folders where a copy would not be safe: ComfyUI's own output, input and temp folders. When a render is deleted
// in the Library, Prompt Maker also clears ComfyUI's copies of it there, and it finds them by what is in the file:
// a copy saved there would go with the original. The server says which folders those are.
let cleared = async () => [];
const comfyOwn = 'ComfyUI keeps its own pictures in this folder, and deleting a render in the Library clears its copies here too. Choose another folder so your copies stay safe.';
async function looksLikeComfy(root) {
  const [main, nodes] = await Promise.all([fs.stat(path.join(root, 'main.py')).catch(() => null), fs.stat(path.join(root, 'custom_nodes')).catch(() => null)]);
  return Boolean(main?.isFile() && nodes?.isDirectory());
}
export function avoid(folders) { cleared = folders; }

async function folder(dir, writing = false, expected) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || dir.includes('\0')) throw httpError(400, 'Choose a folder.');
  try {
    const [real, dataRoot, appRoot] = await Promise.all([dir, DATA_DIR, app].map(p => fs.realpath(p)));
    if (inside(dataRoot, real) || inside(appRoot, real) || inside(DATA_DIR, dir) || inside(app, dir))
      throw httpError(403, 'Choose a folder outside Prompt Maker and its data folder so your copies stay safe.');
    for (const other of await cleared()) {
      const root = await fs.realpath(other).catch(() => null);
      if (root && inside(root, real)) throw httpError(403, comfyOwn);
    }
    // A ComfyUI the app doesn't know yet (not running, its folder not set): the folder says so itself.
    for (let dir = real; ; dir = path.dirname(dir)) {
      if (['output', 'input', 'temp'].includes(path.basename(dir)) && await looksLikeComfy(path.dirname(dir))) throw httpError(403, comfyOwn);
      if (dir === path.dirname(dir)) break;
    }
    const stat = await fs.stat(real, { bigint: true });
    const id = folderId(stat);
    if (!stat.isDirectory() || (expected && expected !== id)) throw httpError(404, missing);
    if (writing) await fs.access(real, fs.constants.W_OK | fs.constants.X_OK);
    return { ...place(real), id };
  } catch (err) { throw problem(err); }
}

// On Linux, resolve every child (including temporary files and cleanup) through
// the open directory. A replacement at the original path cannot redirect it.
// Node has no portable mkdirat/linkat, so elsewhere check either side of the
// write and never try to undo it through a path we no longer recognise.
async function inFolder(target, write) {
  const check = async () => {
    const current = await folder(target.dir, true, target.id);
    if (current.dir !== target.dir) throw httpError(404, missing);
  };
  let handle;
  try {
    let dir = target.dir;
    if (process.platform === 'linux') {
      handle = await fs.open(dir, fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
      dir = '/proc/self/fd/' + handle.fd;
      if (folderId(await handle.stat({ bigint: true })) !== target.id || await fs.realpath(dir) !== target.dir)
        throw httpError(404, missing);
    }
    await check();
    const result = await write(dir, check);
    await check();
    return result;
  } finally { await handle?.close(); }
}

export async function status(withPlaces = false) {
  const { saveToFolder } = await getSettings();
  // A removable drive may be back next time the chooser opens.
  const last = saveToFolder ? await folder(saveToFolder, true).catch(() => null) : null;
  const info = { available: true, last, lastUnavailable: Boolean(saveToFolder && !last) };
  if (!withPlaces) return info;
  const starts = ['Pictures', 'Desktop', 'Downloads', 'Videos', 'Documents'].map(name => [name, path.join(home, name)]);
  starts.push(['Home', home]);
  for (const drive of await drives()) starts.push([path.basename(drive) || drive, drive]);
  const places = await Promise.all(starts.map(async ([name, dir]) => {
    const target = await folder(dir).catch(() => null);
    return target && { ...target, name };
  }));
  return { ...info, places: places.filter(Boolean) };
}

export async function list(body) {
  const target = await folder(body?.dir);
  const { dir } = target;
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); }
  catch { throw httpError(403, 'Can’t open that folder. Choose another one.'); }
  const folders = entries.filter(e => e.isDirectory() && !e.name.startsWith('.'))
    .map(e => ({ name: e.name, dir: path.join(dir, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const crumbs = [];
  for (let p = dir; ; p = path.dirname(p)) {
    crumbs.unshift({ name: p === home ? '~' : path.basename(p) || p, dir: p });
    if (p === path.dirname(p)) break;
    if (p === home) {
      crumbs.unshift({ name: '↑', dir: path.dirname(p) });
      break;
    }
  }
  return { ...target, folders, crumbs };
}

export async function create(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!name || name.startsWith('.') || name.endsWith('.') || name.match(illegal) || reserved.test(name) || Buffer.byteLength(name) > 255)
    throw httpError(400, 'Use a short folder name without dots at either end, slashes or special characters.');
  const target = await folder(body.dir, true, body.id);
  try { await inFolder(target, dir => fs.mkdir(path.join(dir, name))); }
  catch (err) {
    if (err.code === 'EEXIST') throw httpError(409, 'That name is taken. Try another name.');
    throw problem(err);
  }
  return list({ dir: path.join(target.dir, name) });
}

function filename(item, ext) {
  const name = typeof item.name === 'string' && item.name.trim() ? item.name : item.file;
  const stem = path.parse(name.replace(illegal, '_')).name.replace(/^[. ]+/, '');
  let clean = '';
  for (const ch of stem) {
    if (Buffer.byteLength(clean + ch) > 220) break; // leave room for numbering and extension
    clean += ch;
  }
  clean = clean.replace(/[. ]+$/, '') || 'Render';
  return (reserved.test(clean) ? '_' : '') + clean + ext;
}

async function source(file, within) {
  if (typeof file !== 'string' || file.match(illegal) || file.startsWith('.') ||
      !(IMAGE_FILE.test(file) || VIDEO_FILE.test(file) || /\.(wav|mp3|flac|ogg|m4a|opus)$/i.test(file))) return null;
  const src = within(RENDERS_DIR, file);
  if (!src) return null;
  try {
    // Neither a substituted renders directory nor a link inside it is a render.
    if (!(await fs.lstat(RENDERS_DIR)).isDirectory()) return null;
    const st = await fs.lstat(src);
    if (!st.isFile() || st.nlink !== 1) return null;
    await fs.access(src, fs.constants.R_OK);
    return src;
  } catch { return null; }
}

// Only publish complete copies. A hard link gives the new copy its final name
// without replacing anything, even when two windows pick the same name at once.
async function publish(src, dir, check, name) {
  const tmp = path.join(dir, '.save-' + randomUUID());
  const discard = async () => {
    if (process.platform !== 'linux') await check();
    await fs.unlink(tmp);
  };
  const { name: stem, ext } = path.parse(name);
  const exclusive = fs.constants.COPYFILE_EXCL;
  let staged = false;
  try {
    try { await fs.copyFile(src, tmp, exclusive); }
    catch (err) {
      if (err.code !== 'EEXIST') await discard().catch(() => {});
      throw err;
    }
    staged = true;
    for (let n = 1; ; n++) {
      await check();
      const saved = n === 1 ? name : stem + ' (' + n + ')' + ext;
      const dest = path.join(dir, saved);
      try {
        if (staged) await fs.link(tmp, dest);
        else await fs.copyFile(src, dest, exclusive);
        return saved;
      } catch (err) {
        if (err.code === 'EEXIST') continue;
        // FAT and some shares have no hard links. Release the staging space
        // before the exclusive copy (Node removes the destination on failure).
        if (!staged || !['EPERM', 'ENOTSUP', 'ENOSYS', 'EOPNOTSUPP', 'EISDIR'].includes(err.code)) throw err;
        await discard();
        staged = false;
        n--;
      }
    }
  } finally {
    if (staged) await discard().catch(() => {});
  }
}

// Validate before opening the progress stream so bad destinations get an HTTP error.
export async function prepare(body) {
  if (!Array.isArray(body?.files) || !body.files.length) throw httpError(400, 'Choose pictures or videos to save.');
  const target = await folder(body.dir, true, body.id);
  return { target, files: body.files };
}

export async function copy({ target, files }, within, stream) {
  let saved = 0, stopped;
  stream.send({ type: 'start', runId: stream.runId });
  for (const [index, item] of files.entries()) {
    if (stream.signal.aborted) break;
    let error = stopped, name;
    if (!error) {
      try {
        const src = await source(item?.file, within);
        if (!src) error = 'The original isn’t available.';
        else {
          name = await inFolder(target, (dir, check) => publish(src, dir, check, filename(item, path.extname(src))));
          saved++;
        }
      } catch (err) {
        if (err.code === 'ENOENT' && await fs.stat(target.dir).catch(() => null)) error = 'The original is gone.';
        else if (err.code === 'EFBIG') error = 'This file is too big for this drive.';
        else error = stopped = problem(err).message;
      }
    }
    stream.send({ index, name, error });
  }
  let warning;
  if (saved) {
    try { await setSaveToFolder(target.dir); }
    catch { warning = 'Couldn’t remember this folder.'; }
  }
  stream.send({ done: true, saved, target, warning });
}
