// With DoD wipe enabled, a failed overwrite or verification must leave the name in place for retry.
// SSD wear leveling, snapshots and copy-on-write filesystems can still retain older physical copies.
// Shared with the launcher's browser-profile helper. No imports from the rest of the app.
import fs from 'node:fs/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

// Shreder's DoD (E) and (ECE) sequences. Zero active passes means an ordinary delete.
const THREE = [0x00, 0xff, 'random'];
const SEVEN = [...THREE, 'random', ...THREE];
let activePasses = 0;
const deletion = new AsyncLocalStorage();
export const setDodWipe = (on, passes = 3) => { activePasses = on === true ? (passes === 7 ? 7 : 3) : 0; };
export const dodWipePasses = () => deletion.getStore()?.passes ?? activePasses;
export const dodWipeOn = () => dodWipePasses() > 0;

// A long delete keeps the setting it started with. Secondary cleanups (clips, previews, ComfyUI,
// browser storage) may catch errors to continue with other files. Report those to this caller only.
export async function withWipeReport(run) {
  const report = { passes: dodWipePasses(), failures: new Map(), shared: new Set() };
  const result = await withWipeProgress(() => deletion.run(report, run), report.passes);
  const { failures, shared } = report;
  if (!failures.size && !shared.size) return result;
  const [first] = failures.values();
  const more = failures.size - 1;
  const notes = [first];
  if (more > 0) notes.push(`${more} more ${more === 1 ? 'file needs' : 'files need'} attention.`);
  if (shared.size) notes.push(`${shared.size} ${shared.size === 1 ? 'file still has' : 'files still have'} another name on disk. The shared data remains.`);
  const left = [...notes, result.left].filter(Boolean).join(' ');
  return 'ok' in result ? { ...result, ok: false, left } : { ...result, left };
}

// ---------- how far a wipe is ----------
// A delete the user started with the DoD wipe on is followed from start to end, for the page's progress bar
// (wipeProgress, GET /api/wipe). The everyday cleanups (the copy from before a save, a half-made clip) are not.
// Work is counted in bytes: each file's blocks, once per pass and once more for the check.
const watched = new AsyncLocalStorage();
const SHOWN_MS = 15000; // how long a finished wipe still answers, so the page sees how it ended
let runs = [];
// The delete this code runs for, while it is going (something it left running counts for nothing once it's over).
const following = () => { const p = watched.getStore(); return p?.state === 'running' ? p : null; };

export async function withWipeProgress(run, passes = dodWipePasses()) {
  if (!passes || following()) return run();
  const p = { id: crypto.randomUUID().slice(0, 12), state: 'running', passes, files: 0, filesDone: 0, bytes: 0, settled: 0, at: 0, file: '', pass: 0, step: '', known: new Map(), failed: new Set(), startedAt: Date.now(), endedAt: 0 };
  runs = [...runs.filter(r => r.state === 'running' || Date.now() - r.endedAt < SHOWN_MS), p];
  try {
    return await watched.run(p, run);
  } finally {
    Object.assign(p, { state: 'done', file: '', step: '', at: 0, endedAt: Date.now() });
    p.known.clear();
  }
}

const blocksOf = st => (st.isFile() && st.nlink === 1 ? Math.ceil(st.size / (st.blksize || 4096)) * (st.blksize || 4096) : 0);
function expect(p, file, st) {
  const item = { bytes: blocksOf(st), done: false };
  p.known.set(file, item);
  p.files++;
  p.bytes += item.bytes;
  return item;
}

// Files a delete is about to take, said up front so the bar knows how much there is. One named twice counts once;
// one it never heard of is added when its turn comes.
export async function wipeAhead(files) {
  const p = following();
  if (!p) return;
  for (const file of files) {
    if (p.known.has(file)) continue;
    const st = await fs.lstat(file).catch(() => null);
    if (st && !st.isDirectory()) expect(p, file, st);
  }
}

// The wipe that's going (the latest, with two at once), or the one that just ended; { state: 'idle' } with neither.
// total and done are in bytes of work; file is the name being written over, step what is happening to it
// ('write' | 'check' | 'remove'); ms is how long it has taken, ago how long since it ended.
export function wipeProgress() {
  const now = Date.now();
  runs = runs.filter(r => r.state === 'running' || now - r.endedAt < SHOWN_MS);
  const p = runs.findLast(r => r.state === 'running') || runs.at(-1);
  if (!p) return { state: 'idle' };
  const total = p.bytes * (p.passes + 1);
  return { id: p.id, state: p.state, passes: p.passes, files: p.files, filesDone: p.filesDone, failed: p.failed.size, total, done: Math.min(total, p.settled + p.at), file: p.file, pass: p.pass, step: p.step, ms: (p.endedAt || now) - p.startedAt, ago: p.endedAt ? now - p.endedAt : 0 };
}

const CHUNK = 4 << 20;
const { O_RDWR, O_NOFOLLOW = 0, O_DIRECTORY = 0 } = fs.constants;
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
const digest = buf => crypto.createHash('sha256').update(buf).digest();

async function lookup(file, secure = false) {
  try { return await fs.lstat(file); }
  catch (err) {
    if (err.code === 'ENOENT') return null;
    throw secure ? wipeError(file, err) : err;
  }
}

// Node has no posix_fadvise. On Linux, pass the already-open file as stdin to the system Python.
// The hint is optional, just as in Shreder. Always read and check every byte even without it.
async function dropCache(fh) {
  if (process.platform !== 'linux') return;
  await new Promise(resolve => {
    const child = spawn('/usr/bin/python3', ['-I', '-S', '-c',
      'import os; os.posix_fadvise(0, 0, 0, os.POSIX_FADV_DONTNEED)'],
    { stdio: [fh.fd, 'ignore', 'ignore'], timeout: 3000 });
    child.once('error', resolve);
    child.once('close', resolve);
  });
}

async function writeAll(fh, buf, length, position) {
  for (let done = 0; done < length;) {
    const { bytesWritten } = await fh.write(buf, done, length - done, position + done);
    if (!bytesWritten) throw new Error('the disk took no more bytes');
    done += bytesWritten;
  }
}

async function verify(fh, chunk, length, sums, progress = null) {
  await dropCache(fh).catch(() => {});
  for (let at = 0, i = 0; at < length; at += chunk.length, i++) {
    const n = Math.min(chunk.length, length - at);
    for (let got = 0; got < n;) {
      const { bytesRead } = await fh.read(chunk, got, n - got, at + got);
      if (!bytesRead) throw new Error(`verification stopped early at byte ${at + got}`);
      got += bytesRead;
    }
    if (!digest(chunk.subarray(0, n)).equals(sums[i])) throw new Error(`verification failed in the block starting at byte ${at}`);
    if (progress) progress.at += n;
  }
}

// Use the open file's size and block size. Check identity and link count again before any destructive write.
export async function overwrite(file, size, { onPass = null, expected = null, passes = dodWipePasses() } = {}) {
  const flags = O_RDWR | O_NOFOLLOW;
  const fh = await fs.open(file, flags).catch(async err => {
    if (!expected || !['EACCES', 'EPERM'].includes(err.code)) throw err;
    const current = await fs.lstat(file);
    if (!current.isFile() || current.nlink !== 1 || !sameFile(current, expected)) throw err;
    await fs.chmod(file, current.mode | 0o600);
    return fs.open(file, flags);
  });
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.size !== size || (expected && (!sameFile(st, expected) || st.nlink !== 1))) {
      throw new Error('the file changed before the wipe');
    }
    if (!st.size) return;
    const block = st.blksize || 4096;
    const length = Math.ceil(st.size / block) * block;
    const chunk = Buffer.alloc(Math.min(CHUNK, length));
    const sums = [];
    const sequence = passes === 7 ? SEVEN : THREE;
    const progress = following();
    for (const [index, pass] of sequence.entries()) {
      if (progress) Object.assign(progress, { pass: index + 1, step: 'write' });
      if (pass !== 'random') chunk.fill(pass);
      for (let at = 0; at < length; at += chunk.length) {
        const n = Math.min(chunk.length, length - at);
        if (pass === 'random') {
          crypto.randomFillSync(chunk, 0, n);
          if (index === sequence.length - 1) sums.push(digest(chunk.subarray(0, n)));
        }
        await writeAll(fh, chunk, n, at);
        if (progress) progress.at += n;
      }
      await fh.sync();
      await onPass?.(pass);
    }
    if (progress) progress.step = 'check';
    await verify(fh, chunk, length, sums, progress);
    const end = await fh.stat();
    if (end.size !== length || end.nlink !== st.nlink) throw new Error('the file changed during the wipe');
    await fh.truncate(0);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

// Some systems cannot open or sync directories. As in Shreder, sync where supported.
async function syncDir(dir) {
  if (process.platform === 'win32') return;
  const fh = await fs.open(dir, fs.constants.O_RDONLY | O_DIRECTORY).catch(() => null);
  if (!fh) return;
  try { await fh.sync().catch(() => {}); }
  finally { await fh.close(); }
}

async function randomName(dir, length) {
  for (let i = 0; i < 16; i++) {
    const name = crypto.randomBytes(Math.ceil(length / 2)).toString('hex').slice(0, length);
    const candidate = path.join(dir, name);
    if (!(await lookup(candidate))) return candidate;
  }
  throw new Error('could not find an unused name');
}

// Three successively shorter names, even for short filenames. Never recursively remove a folder:
// a missed file or a new arrival must prevent removal. Try to put back the original name on error.
async function removeName(file, st) {
  const dir = path.dirname(file);
  const length = Math.min(255, Math.max(18, Buffer.byteLength(path.basename(file))));
  let current = file;
  const check = async () => {
    const now = await fs.lstat(current);
    if (!sameFile(st, now) || (st.isFile() && (now.nlink !== st.nlink || (st.nlink === 1 && now.size !== 0)))) {
      throw new Error('the file changed during cleanup');
    }
  };
  try {
    for (let i = 0; i < 3; i++) {
      const next = await randomName(dir, length - i);
      await check();
      await fs.rename(current, next);
      current = next;
    }
    await syncDir(dir);
    await check();
    if (st.isDirectory()) await fs.rmdir(current);
    else await fs.unlink(current);
  } catch (err) {
    if (current !== file) {
      try {
        if (await lookup(file) || !sameFile(st, await fs.lstat(current))) throw err;
        await fs.rename(current, file);
      } catch {
        throw new Error(`could not restore the original name, check “${path.basename(current)}”`, { cause: err });
      }
    }
    throw err;
  } finally {
    await syncDir(dir);
  }
}

function wipeError(file, cause) {
  const message = `DoD wipe couldn't finish “${path.basename(file)}” (${cause.code || cause.message}). Check the file and try again.`;
  deletion.getStore()?.failures.set(file, message);
  return Object.assign(new Error(message, { cause }), { code: cause.code, status: 409 });
}

// A hard link or shortcut shares its target with another name. Only remove this name.
async function destroy(file, st, { passes, onPass }) {
  if (!passes) return fs.rm(file, { force: true });
  const progress = following();
  const item = progress && (progress.known.get(file) || expect(progress, file, st));
  if (progress) Object.assign(progress, { file: path.basename(file), pass: 0, step: 'write', at: 0 });
  try {
    if (st.isDirectory()) throw new Error('expected a file');
    if (st.isFile() && st.nlink === 1) {
      await overwrite(file, st.size, { onPass, expected: st, passes });
    }
    if (progress) progress.step = 'remove';
    await removeName(file, st);
    progress?.failed.delete(file);
    const report = deletion.getStore();
    if (report) {
      report.failures.delete(file);
      // Multiple names in this same selection are fine once the last one has been wiped.
      if (st.isFile()) {
        const id = `${st.dev}:${st.ino}`;
        if (st.nlink > 1) report.shared.add(id);
        else report.shared.delete(id);
      }
    }
  } catch (err) {
    progress?.failed.add(file);
    throw wipeError(file, err);
  } finally {
    if (progress) {
      // Its share of the work is over, also when it failed or is tried a second time.
      if (!item.done) {
        item.done = true;
        progress.filesDone++;
        progress.settled += item.bytes * (progress.passes + 1);
      }
      Object.assign(progress, { file: '', step: '', at: 0 });
    }
  }
}

// plain: explicit opt-out for downloadable models. Capture the setting for the entire operation.
export async function removeFile(file, { plain = false, onPass = null, passes = plain ? 0 : dodWipePasses() } = {}) {
  const st = await lookup(file, passes);
  if (!st) return false;
  await destroy(file, st, { passes, onPass });
  if (THUMBED.test(file)) await forgetThumbnails(file, passes).catch(err => {
    if (passes && !deletion.getStore()) throw err;
  });
  return true;
}

export async function removeDir(dir, passes = dodWipePasses()) {
  const st = await lookup(dir, passes);
  if (!st) return false;
  if (!st.isDirectory()) return removeFile(dir, { passes });
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(err => { throw passes ? wipeError(dir, err) : err; });
  for (const d of entries) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) await removeDir(p, passes);
    else await removeFile(p, { passes });
  }
  if (passes) await removeName(dir, st).catch(err => { throw wipeError(dir, err); });
  else await fs.rmdir(dir);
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

async function forgetThumbnails(file, passes) {
  if (process.platform !== 'linux') return;
  const name = `${crypto.createHash('md5').update(fileUri(file)).digest('hex')}.png`;
  for (const size of THUMB_SIZES) {
    const thumb = path.join(thumbsDir(), size, name);
    const st = await lookup(thumb, passes);
    if (st) await destroy(thumb, st, { passes });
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
  const passes = dodWipePasses();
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
      const st = await lookup(thumb, passes);
      if (!st) continue;
      await destroy(thumb, st, { passes });
      removed++;
    }
  }
  return removed;
}
