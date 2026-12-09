// Deleting for good. Every file Prompt Maker deletes goes through removeFile here.
//
// 🛡 DoD wipe (Settings → Delete everything) off: an ordinary delete. The file's name goes, its bytes stay on the
// disk until something else is written there, so a recovery tool can bring it back.
// On: the file is first written over three times, the way DoD 5220.22-M says (every byte to 0, then every byte to
// 1, then random bytes), each pass forced onto the disk and the last one read back and compared. Then it gets a
// random name, is emptied and deleted, so neither what was in it, what it was called nor how big it was is left.
//
// What no program can promise: an SSD may keep the old bytes in cells it has set aside (only the drive's own erase,
// or having the disk encrypted, covers that), and a disk that never writes in place (btrfs, ZFS, snapshots) keeps
// the old copy beside the new one.
//
// No imports from the rest of the app, so the launcher's helper (browser-profile.js) can use it too.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

let dod = false;
export const setDodWipe = on => { dod = on === true; };
export const dodWipeOn = () => dod;

// Files that should have been written over and couldn't be (read-only, in use): they were deleted the ordinary way.
// takeMisses() says how many since it was last asked.
let misses = 0;
export const takeMisses = () => { const n = misses; misses = 0; return n; };

const CHUNK = 4 << 20;
const BLOCK = 4096;

async function writeAll(fh, buf, length, position) {
  for (let done = 0; done < length;) {
    const { bytesWritten } = await fh.write(buf, done, length - done, position + done);
    if (!bytesWritten) throw new Error('the disk took no more bytes');
    done += bytesWritten;
  }
}

// The three passes over a file's bytes, to the end of its last disk block. Throws if the last pass doesn't read back.
// onPass(n): called once each pass is on the disk (the tests look at the file then).
export async function overwrite(file, size, { onPass = null } = {}) {
  const length = Math.ceil(size / BLOCK) * BLOCK;
  const fh = await fs.open(file, 'r+');
  try {
    if (!length) return;
    const chunk = Buffer.alloc(Math.min(CHUNK, length));
    let written = '';
    for (const pass of [0x00, 0xff, 'random']) {
      const sum = pass === 'random' ? crypto.createHash('sha256') : null;
      if (!sum) chunk.fill(pass);
      for (let at = 0; at < length; at += chunk.length) {
        const n = Math.min(chunk.length, length - at);
        if (sum) {
          crypto.randomFillSync(chunk, 0, n);
          sum.update(chunk.subarray(0, n));
        }
        await writeAll(fh, chunk, n, at);
      }
      await fh.sync(); // on the disk, not in the system's memory, before the next pass
      if (sum) written = sum.digest('hex');
      await onPass?.(pass);
    }
    const read = crypto.createHash('sha256');
    for (let at = 0; at < length;) {
      const { bytesRead } = await fh.read(chunk, 0, Math.min(chunk.length, length - at), at);
      if (!bytesRead) break;
      read.update(chunk.subarray(0, bytesRead));
      at += bytesRead;
    }
    if (read.digest('hex') !== written) throw new Error('what was written over it did not read back');
    await fh.truncate(0);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

// One file, gone. A file that has another name too (a hard link) keeps its bytes: the other name still needs them.
// plain: an ordinary delete even with the wipe on (see removeFile).
async function destroy(file, st, { plain = false, onPass = null } = {}) {
  if (dod && !plain && st.isFile() && st.nlink === 1) {
    try {
      if (!(st.mode & 0o200)) await fs.chmod(file, st.mode | 0o200).catch(() => {});
      await overwrite(file, st.size, { onPass });
      const anon = path.join(path.dirname(file), crypto.randomBytes(Math.max(4, Math.ceil(path.basename(file).length / 2))).toString('hex').slice(0, Math.max(8, path.basename(file).length)));
      await fs.rename(file, anon);
      await fs.rm(anon, { force: true });
      return;
    } catch (err) {
      misses++;
      console.warn(`Couldn't write over ${path.basename(file)} before deleting it (${err.message}); it was deleted the ordinary way.`);
    }
  }
  await fs.rm(file, { force: true });
}

// Removes a file, and the small preview of it the desktop may have made. Returns false when there was no such file.
// plain: not written over first, whatever the wipe says (a model file of 60 GB that anyone can download, when
// whoever deletes it said so in ⬇ Model files). onPass(n): each of the three passes, once it's on the disk.
export async function removeFile(file, { plain = false, onPass = null } = {}) {
  const st = await fs.lstat(file).catch(() => null);
  if (!st) return false;
  await destroy(file, st, { plain, onPass });
  if (THUMBED.test(file)) await forgetThumbnails(file).catch(() => {});
  return true;
}

// Removes a folder and all that's in it, file by file (so each one is written over when the wipe is on).
// Returns false when there was no such folder.
export async function removeDir(dir) {
  const st = await fs.lstat(dir).catch(() => null);
  if (!st) return false;
  if (!st.isDirectory()) return removeFile(dir);
  for (const d of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) await removeDir(p);
    else await removeFile(p).catch(() => fs.rm(p, { force: true }).catch(() => {}));
  }
  await fs.rm(dir, { recursive: true, force: true });
  return true;
}

// ---------- the desktop's previews ----------
// A Linux file manager keeps a small copy (a thumbnail) of every picture and video in a folder you opened, in
// ~/.cache/thumbnails, named after the file's address and carrying that address inside. They outlive the file.
// Windows and macOS keep theirs in one database, out of reach from here.

const THUMBED = /\.(png|jpe?g|webp|gif|avif|bmp|mp4|webm|mov|mkv|m4v)$/i;
const THUMB_SIZES = ['normal', 'large', 'x-large', 'xx-large', path.join('fail', 'gnome-thumbnail-factory')];
const thumbsDir = () => path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'thumbnails');
const SAFE = /[A-Za-z0-9\-._~!$&'()*+,;=:@/]/;
// A file's address the way the desktop writes it (GLib's g_filename_to_uri).
export const fileUri = file => `file://${[...Buffer.from(path.resolve(file))].map(b => (SAFE.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`)).join('')}`;

async function forgetThumbnails(file) {
  if (process.platform !== 'linux') return;
  const name = `${crypto.createHash('md5').update(fileUri(file)).digest('hex')}.png`;
  for (const size of THUMB_SIZES) {
    const thumb = path.join(thumbsDir(), size, name);
    const st = await fs.lstat(thumb).catch(() => null);
    if (st) await destroy(thumb, st);
  }
}

// The address a thumbnail was made from (its "Thumb::URI" note, near the start of the file), as a path, or null.
async function thumbnailOf(thumb) {
  const fh = await fs.open(thumb, 'r').catch(() => null);
  if (!fh) return null;
  try {
    const buf = Buffer.alloc(8192);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const at = buf.subarray(0, bytesRead).indexOf('tEXtThumb::URI\0', 0, 'latin1');
    if (at < 4) return null;
    const uri = buf.subarray(at + 15, Math.min(bytesRead, at + 4 + buf.readUInt32BE(at - 4))).toString('latin1');
    return uri.startsWith('file://') ? decodeURIComponent(uri.slice(7)) : null;
  } catch {
    return null;
  } finally {
    await fh.close();
  }
}

// Removes the desktop's previews of files that were in these folders and are gone: the ones deleted before this
// version, or by hand. A preview of a file that's still there stays. Returns how many went.
export async function sweepThumbnails(dirs) {
  if (process.platform !== 'linux') return 0;
  const under = dirs.filter(Boolean).map(d => path.resolve(d) + path.sep);
  let removed = 0;
  for (const size of THUMB_SIZES) {
    const dir = path.join(thumbsDir(), size);
    for (const name of await fs.readdir(dir).catch(() => [])) {
      if (!name.endsWith('.png')) continue;
      const thumb = path.join(dir, name);
      const of = await thumbnailOf(thumb);
      if (!of || !under.some(u => of.startsWith(u)) || (await fs.lstat(of).catch(() => null))) continue;
      const st = await fs.lstat(thumb).catch(() => null);
      if (!st) continue;
      await destroy(thumb, st);
      removed++;
    }
  }
  return removed;
}
