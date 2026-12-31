// The editable page behind a picture that was sent to Create: the pose, sketch or 3D scene it was drawn from, so it
// can be changed later. One file per picture, under the picture's own name and .json, in a folder that is never served as files.
// The picture's name is made from both (see nameOf), so two pages that look the same never share one, and whatever
// keeps a picture's name (a take, a prompt in line, a batch) keeps its page too, without knowing about it.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { modelIds } from '../public/studio3d-glb.js';
import { validPosebook } from './poses.js';
import { validScenes } from './scenes.js';
import { picturesOf, validSketchbook } from './sketches.js';
import { bare } from './page-versions.js';
import { removeFile } from './wipe.js';

export const KINDS = { pose: validPosebook, sketch: validSketchbook, scene: validScenes };
const book = page => ({ pages: [page], current: 0, revision: '' });
const IMAGE = /^[a-f0-9]{20}\.(?:jpg|png|webp)$/, FILE = /^([a-f0-9]{20}\.(?:jpg|png|webp))\.json$/;
const MOST = 16 * 1024 * 1024;

// What a page may send with its picture: { kind, page, words } (words: what the pose put in Your idea).
// as: for a scene, whether it went as a picture or as its people's poses. Anything else in it is dropped.
export function sourceOf(sent) {
  if (!sent || !Object.hasOwn(KINDS, sent.kind) || !sent.page || !KINDS[sent.kind](book(sent.page))) return null;
  const words = typeof sent.words === 'string' ? sent.words.slice(0, 2000) : '';
  const source = { kind: sent.kind, page: bare(sent.page), ...(words && { words }), ...(sent.kind === 'scene' && { as: sent.as === 'pose' ? 'pose' : 'picture' }) };
  return Buffer.byteLength(JSON.stringify(source)) > MOST ? null : source;
}
export const nameOf = (bytes, source) => crypto.createHash('sha1').update(bytes).update('\0').update(JSON.stringify(source)).digest('hex').slice(0, 20);

export function imageSources(dir) {
  // picture → { kind, pictures, models }: read once, then kept up to date, so a save never reads them all again.
  let known = null;
  const file = image => path.join(dir, `${image}.json`);
  const about = ({ kind, page }) => ({ kind, pictures: kind === 'sketch' ? [...picturesOf(book(page))] : [], models: kind === 'scene' ? [...modelIds([page])] : [] });
  // whole: every page there is could be read. Only then is it known what they need.
  async function look() {
    if (known) return { found: known, whole: true };
    const found = new Map();
    let whole = true;
    const items = await fs.readdir(dir).catch(err => { whole = err.code === 'ENOENT'; return []; });
    for (const item of items) {
      const [, image] = FILE.exec(item) || [];
      if (!image) continue;
      const source = sourceOf(await fs.readFile(file(image), 'utf8').then(JSON.parse).catch(() => null));
      if (source) found.set(image, about(source));
      else whole = false;
    }
    if (whole) known = found;
    return { found, whole };
  }
  return {
    forget() { known = null; },
    async kinds() { return Object.fromEntries([...(await look()).found].map(([image, { kind }]) => [image, kind])); },
    // The pictures and 3D models these pages still need. Throws when a page can't be read: then nothing may be
    // deleted as unused.
    async uses(what) {
      const { found, whole } = await look();
      if (!whole) throw new Error('A page behind a picture couldn’t be read, so nothing it may need is deleted.');
      return new Set([...found.values()].flatMap(one => one[what]));
    },
    async keep(image, source) {
      const tmp = path.join(dir, `${crypto.randomUUID()}.tmp`);
      try {
        await fs.writeFile(tmp, JSON.stringify(source), { mode: 0o600 });
        await fs.rename(tmp, file(image));
      } catch (err) { await removeFile(tmp).catch(() => {}); throw err; }
      known?.set(image, about(source));
    },
    async read(image) {
      return IMAGE.test(image || '') ? sourceOf(await fs.readFile(file(image), 'utf8').then(JSON.parse).catch(() => null)) : null;
    },
    // Goes with its picture, readable or not.
    async remove(image) {
      if (!IMAGE.test(image || '')) return;
      await removeFile(file(image)); // (none there: nothing to do)
      known?.delete(image);
    },
    // Pages whose picture is gone (a delete that was cut short), and unfinished writes. images: every picture there is.
    async leftovers(images) {
      const there = new Set(images), old = Date.now() - 864e5;
      let gone = 0;
      for (const item of await fs.readdir(dir)) {
        const [, image] = FILE.exec(item) || [], st = await fs.stat(path.join(dir, item)).catch(() => null);
        if (!st?.isFile() || st.mtimeMs > old || (image && there.has(image))) continue;
        await removeFile(path.join(dir, item));
        known?.delete(image);
        gone++;
      }
      return gone;
    },
  };
}
