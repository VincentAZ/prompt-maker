// People: someone who comes back in picture after picture. A person is a name, their own copies of one or more photos
// (in people/, so deleting the card a photo came from never takes it away), the character sheet a Brain wrote from
// them, and the voice they speak with. Kept in people.json: [{ id, name, photos: [{ file, width, height }], sheet,
// voice: { id, name } | null, createdAt }]. The first photo is the main one: the one models that take one photo get.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from './store.js';

const { httpError, PEOPLE_DIR, PEOPLE_FILE } = store;
export const MOST_PEOPLE = 200;
export const MOST_PHOTOS = 4;
const MOST_BYTES = 40 * 1024 * 1024;
export const PHOTO_FILE = /^[a-f0-9]{20}\.(?:jpg|png|webp)$/;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const at = file => path.join(PEOPLE_DIR, path.basename(String(file)));

export const read = () => store.readJson(PEOPLE_FILE, []).then(list => (Array.isArray(list) ? list.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.photos)) : []));
export const list = () => store.locked(read);
export async function get(id) { return (await list()).find(p => p.id === id) || null; }
export async function photoPath(file) {
  if (!PHOTO_FILE.test(String(file || ''))) return null;
  return fs.access(at(file)).then(() => at(file), () => null);
}

const nameOf = (people, name, but = null) => {
  const s = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!s) throw httpError(400, 'Give this person a name.');
  if (s.length > 60) throw httpError(400, 'That name is too long. Use up to 60 letters.');
  if (people.some(p => p.id !== but && p.name.toLowerCase() === s.toLowerCase())) throw httpError(400, `You already have someone called ${s}. Add something to tell them apart.`);
  return s;
};
const sheetOf = s => String(s ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 4000);
const voiceOf = v => (v && typeof v.id === 'string' && v.id ? { id: v.id.slice(0, 80), name: String(v.name || '').slice(0, 80) } : null);
const side = n => (Number.isInteger(n) && n > 0 && n < 100_000 ? n : null);

// A photo as the page sends it: { dataUrl }, a picture in the Library ({ render }: its file there) or one that Create
// has ({ image }). width and height go with it, for the card.
async function bytesOf(sent) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(sent?.dataUrl || '');
  if (m) return { bytes: Buffer.from(m[2], 'base64'), ext: TYPES[m[1]] };
  const [dir, name] = sent?.render ? [store.RENDERS_DIR, sent.render] : sent?.image ? [store.IMAGES_DIR, sent.image] : [];
  const ext = /\.(jpe?g|png|webp)$/i.exec(name || '')?.[1].toLowerCase().replace('jpeg', 'jpg');
  if (!ext) throw httpError(400, 'Add a photo of this person first: a JPG, PNG or WebP picture.');
  const bytes = await fs.readFile(path.join(dir, path.basename(String(name)))).catch(() => { throw httpError(404, 'That picture is no longer here.'); });
  return { bytes, ext };
}
// Their own copy, whole under its name or not there at all.
async function keepPhoto(sent) {
  const { bytes, ext } = await bytesOf(sent);
  if (!bytes.length || bytes.length > MOST_BYTES) throw httpError(400, 'That photo is too big (over 40 MB).');
  const file = `${crypto.randomBytes(10).toString('hex')}.${ext}`, tmp = `${at(file)}.tmp`;
  await fs.mkdir(PEOPLE_DIR, { recursive: true });
  try {
    await fs.writeFile(tmp, bytes);
    await fs.rename(tmp, at(file));
  } catch (err) {
    await store.removeFile(tmp).catch(() => {});
    throw httpError(507, `The photo couldn't be saved on this computer: ${err.message}`);
  }
  return { file, width: side(sent.width), height: side(sent.height) };
}
// Changes the list with a photo that was just saved: when that fails, the photo goes too. (Delete everything may have
// run while it was being saved: then it isn't kept.)
async function withPhoto(sent, how, since = store.timesErased()) {
  const photo = await keepPhoto(sent);
  try {
    return await store.locked(async () => {
      if (store.timesErased() !== since) throw httpError(410, 'Everything was deleted while this was being saved, so it wasn\'t kept.');
      const people = await read(), person = how(people, photo);
      await store.writeJson(PEOPLE_FILE, people);
      return person;
    });
  } catch (err) {
    await store.removeFile(at(photo.file)).catch(() => {});
    throw err;
  }
}
const one = (people, id) => {
  const p = people.find(x => x.id === id);
  if (!p) throw httpError(404, 'This person is no longer here.');
  return p;
};

export async function create({ name, photo, sheet = '', voice = null } = {}) {
  const since = store.timesErased();
  nameOf(await list(), name); // (before the photo is copied)
  return withPhoto(photo, (people, kept) => {
    if (people.length >= MOST_PEOPLE) throw httpError(400, `You can keep up to ${MOST_PEOPLE} people.`);
    const person = { id: crypto.randomUUID(), name: nameOf(people, name), photos: [kept], sheet: sheetOf(sheet), voice: voiceOf(voice), createdAt: new Date().toISOString() };
    people.unshift(person);
    return person;
  }, since);
}
// What is given changes, the rest stays. main: the photo that leads from now on. wrote: a sheet a Brain just wrote, which
// never takes the place of one that is there (you may have typed it meanwhile). was, photo: the sheet and the main photo
// that a new sheet was written from; when one of them changed since, in another window, the new sheet isn't put there.
export const change = (id, { name, sheet, wrote, voice, main, was, photo } = {}) => store.locked(async () => {
  const people = await read(), p = one(people, id);
  if (was !== undefined && p.sheet !== sheetOf(was)) throw httpError(409, `What ${p.name} looks like was changed in another window meanwhile. That one stays.`);
  if (photo !== undefined && p.photos[0].file !== photo) throw httpError(409, `${p.name} got another main photo meanwhile, so nothing was changed. Write it again from that one.`);
  if (name !== undefined) p.name = nameOf(people, name, id);
  if (sheet !== undefined) p.sheet = sheetOf(sheet);
  if (wrote !== undefined && !p.sheet) p.sheet = sheetOf(wrote);
  if (voice !== undefined) p.voice = voiceOf(voice);
  if (main !== undefined) {
    const photo = p.photos.find(x => x.file === main);
    if (!photo) throw httpError(404, 'That photo is no longer here.');
    p.photos = [photo, ...p.photos.filter(x => x !== photo)];
  }
  await store.writeJson(PEOPLE_FILE, people, { forget: true });
  return p;
});
export const addPhoto = (id, sent) => withPhoto(sent, (people, kept) => {
  const p = one(people, id);
  if (p.photos.length >= MOST_PHOTOS) throw httpError(400, `${p.name} has ${MOST_PHOTOS} photos already. Take one out first.`);
  p.photos.push(kept);
  return p;
});
export const removePhoto = (id, file) => store.locked(async () => {
  const people = await read(), p = one(people, id);
  if (p.photos.length < 2) throw httpError(400, `This is the only photo of ${p.name}. Add another one first.`);
  if (!p.photos.some(x => x.file === file)) return p;
  p.photos = p.photos.filter(x => x.file !== file);
  await store.writeJson(PEOPLE_FILE, people, { forget: true });
  await store.removeFile(at(file));
  return p;
});
// aside: into Recently deleted, for a month. What was made with them stays in the Library, with their name on it.
export const remove = (id, { aside = true } = {}) => store.locked(async () => {
  const people = await read(), p = people.find(x => x.id === id);
  if (!p) return null;
  if (aside) await store.addDeleted({ kind: 'person', person: p });
  await store.writeJson(PEOPLE_FILE, people.filter(x => x !== p), { forget: true });
  if (!aside) for (const x of p.photos) await store.removeFile(at(x.file));
  return p;
});

// When the app starts: what a crash left behind. A photo that nobody has was never shown to anyone, so it can go; when
// the list itself was damaged and set aside, nothing is touched.
export const tidy = () => store.locked(async () => {
  // (Reading a damaged list sets it aside, so both are read first and looked for after.)
  const known = new Set([...await read(), ...(await store.deletedNow()).flatMap(t => (t.person ? [t.person] : []))].flatMap(p => p.photos.map(x => x.file)));
  const aside = [PEOPLE_FILE, store.DELETED_FILE].map(f => `${path.basename(f)}.damaged-`);
  if ((await fs.readdir(store.DATA_DIR)).some(name => aside.some(a => name.startsWith(a)))) return;
  for (const name of await fs.readdir(PEOPLE_DIR).catch(() => [])) if (name.endsWith('.tmp') || (PHOTO_FILE.test(name) && !known.has(name))) await store.removeFile(path.join(PEOPLE_DIR, name));
});
