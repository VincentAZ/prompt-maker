// Library groupings belong to renders; their files remain where they are.
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, readJson, writeJson, locked, listHistory, httpError, addDeleted, dodWipeOn } from './store.js';

const file = path.join(DATA_DIR, 'library-folders.json');
// (A file of the wrong shape counts as no folders: it must never stop a render.)
const read = async () => {
  const data = await readJson(file, {});
  const items = data?.items;
  return {
    folders: Array.isArray(data?.folders) ? data.folders.filter(f => f && typeof f.id === 'string' && typeof f.name === 'string') : [],
    items: items && typeof items === 'object' && !Array.isArray(items) ? items : {},
  };
};
export const list = () => locked(read);
const nameOf = name => {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) throw httpError(400, 'Enter a name of 1 to 60 characters.');
  return name.trim();
};
const unique = (data, name, except) => {
  if (data.folders.some(f => f.id !== except && f.name.toLowerCase() === name.toLowerCase())) throw httpError(400, 'A folder already has that name.');
};
export function create(name) { return locked(async () => {
  const data = await read(); name = nameOf(name); unique(data, name);
  if (data.folders.length >= 200) throw httpError(400, 'You can have up to 200 folders.');
  const folder = { id: crypto.randomUUID(), name }; data.folders.push(folder); await writeJson(file, data); return folder;
}); }
export function rename(id, name) { return locked(async () => {
  const data = await read(); const folder = data.folders.find(f => f.id === id);
  if (!folder) throw httpError(404, 'That folder no longer exists.');
  name = nameOf(name); unique(data, name, id); folder.name = name; await writeJson(file, data, { forget: true }); return folder;
}); }
export function remove(id) { return locked(async () => {
  const data = await read(), folder = data.folders.find(f => f.id === id); if (!folder) throw httpError(404, 'That folder no longer exists.');
  if (!dodWipeOn()) await addDeleted({ kind: 'folder', folder, renders: Object.keys(data.items).filter(r => data.items[r] === id) }); // (see store.js, recently deleted)
  data.folders = data.folders.filter(f => f.id !== id);
  for (const [render, folder] of Object.entries(data.items)) if (folder === id) delete data.items[render];
  await writeJson(file, data, { forget: true }); return { ok: true, kept: !dodWipeOn() };
}); }
// Undo of a move: each picture back where it was ({ render id: folder id, or null for No folder }), in one
// write, so it never half-happens. A folder deleted since counts as No folder; a picture deleted since is skipped.
export function restore(places) { return locked(async () => {
  if (!places || typeof places !== 'object' || Array.isArray(places)) throw httpError(400, 'Nothing to undo.');
  const data = await read();
  const ids = new Set((await listHistory()).flatMap(e => e.variations.flatMap(v => (v.renders || []).map(r => r.id))));
  for (const [id, folder] of Object.entries(places).slice(0, 10000)) {
    if (!ids.has(id)) continue;
    if (typeof folder === 'string' && data.folders.some(f => f.id === folder)) data.items[id] = folder; else delete data.items[id];
  }
  await writeJson(file, data, { forget: true }); return data;
}); }
// The folder a page asked for, if it still exists (else null). Never throws: it goes with making something.
export async function existing(id) {
  if (typeof id !== 'string') return null;
  return (await list().catch(() => null))?.folders.find(f => f.id === id)?.id || null;
}
export async function folderOf(renderId) { return (await list()).items[renderId] || null; }
export function move(renderIds, folderId) { return locked(async () => {
  const data = await read();
  if (folderId !== null && !data.folders.some(f => f.id === folderId)) throw httpError(404, 'That folder no longer exists.');
  if (!Array.isArray(renderIds) || !renderIds.length || !renderIds.every(id => typeof id === 'string')) throw httpError(400, 'Choose pictures to move.');
  const history = await listHistory();
  const ids = new Set(history.flatMap(e => e.variations.flatMap(v => (v.renders || []).map(r => r.id))));
  // One deleted meanwhile (in another window) doesn't stop the others from moving.
  const live = [...new Set(renderIds)].filter(id => ids.has(id));
  if (!live.length) throw httpError(404, renderIds.length === 1 ? 'That picture is no longer in the Library.' : 'Those pictures are no longer in the Library.');
  // before: where each one was, as the server knew it at this moment (for Undo: the page's own copy may be old).
  const before = Object.fromEntries(live.map(id => [id, data.items[id] || null]));
  for (const id of live) { if (folderId === null) delete data.items[id]; else data.items[id] = folderId; }
  await writeJson(file, data, { forget: true }); return { ...data, before };
}); }
