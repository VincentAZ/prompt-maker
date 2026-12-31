// Keep the binary files and scene references together under the scene save
// lock. A rejected upload never leaves an unclaimed file on disk.
import fs from 'node:fs/promises';
import path from 'node:path';
import { checkGLB, MAX_GLB, modelId, modelIds } from '../public/studio3d-glb.js';
import { removeFile, wipeAhead } from './wipe.js';

const error = (status, message) => Object.assign(new Error(message), { status });
const fileFor = (dir, id) => path.join(dir, id + '.glb');
export async function modelFile(dir, id) {
  if (!modelId(id)) return null;
  const file = fileFor(dir, id);
  return (await fs.lstat(file).catch(() => null))?.isFile() ? file : null;
}

export async function upload(req) {
  // Usually one file. Undo of a deletion can restore several at once.
  const limit = 4 * MAX_GLB + 5 * 1024 * 1024;
  const length = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(length) || length < 1 || length > limit) throw error(413, 'This upload is too large.');
  let form, book;
  try {
    form = await new Response(req, { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
    book = JSON.parse(form.get('scenes'));
  } catch { throw error(400, 'Could not read the scene and model.'); }
  const files = new Map();
  for (const [id, file] of form) {
    if (id === 'scenes') continue;
    if (!modelId(id) || files.has(id) || typeof file === 'string') throw error(400, 'Invalid model.');
    if (file.size > MAX_GLB) throw error(413, 'Choose a GLB file up to 60 MB.');
    files.set(id, new Uint8Array(await file.arrayBuffer()));
  }
  return { book, files };
}

export async function saveModels(dir, pages, files, write, read) {
  const used = modelIds(pages), added = [];
  for (const [id, bytes] of files) {
    if (!modelId(id) || !used.has(id)) throw error(400, 'Unused model.');
    try { checkGLB(bytes); } catch (err) { throw error(400, err.message); }
    const there = await modelFile(dir, id);
    if (!there) continue;
    // Still here (a finished picture needs it, or it was deleted not long ago), and now back in a scene.
    if (!Buffer.from(bytes).equals(await fs.readFile(there))) throw error(400, 'That model already exists.');
    files.delete(id);
  }
  for (const id of used) if (!files.has(id) && !await modelFile(dir, id)) throw error(400, 'A model file is missing. Import it again.');
  try {
    for (const [id, bytes] of files) {
      const file = fileFor(dir, id);
      const handle = await fs.open(file, 'wx', 0o600);
      added.push([id, file]);
      try { await handle.writeFile(bytes); await handle.sync(); }
      finally { await handle.close(); }
    }
    await write();
  } catch (err) {
    // The JSON rename may have succeeded before wiping its backup failed.
    // Do not roll back any files that are now part of the saved scene.
    const kept = modelIds((await read()).pages);
    for (const [id, file] of added) if (!kept.has(id)) await removeFile(file);
    throw err;
  }
}

// Models nothing uses. unusedFor: only those that nothing has used for this long (a file's time is when its last use
// went), so a deleted scene can still be brought back. also: models something else than the book still needs.
export async function pruneModels(dir, pages, also = new Set(), unusedFor = 0) {
  const used = new Set([...modelIds(pages), ...also]), files = [];
  for (const n of await fs.readdir(dir)) {
    if (!n.endsWith('.glb') || !modelId(n.slice(0, -4)) || used.has(n.slice(0, -4))) continue;
    const file = path.join(dir, n), st = await fs.stat(file).catch(() => null);
    if (st && (!unusedFor || st.mtimeMs < Date.now() - unusedFor)) files.push(file);
  }
  await wipeAhead(files);
  for (const file of files) await removeFile(file);
}
