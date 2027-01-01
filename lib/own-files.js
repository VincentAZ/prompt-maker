// Pictures and videos from your computer: each becomes a card of its own in the Library (without a prompt, like a joined
// film), so it can go in a film, be finished, or be used on Create like everything you made here. Your file stays where it is.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from './store.js';
import * as videotools from './videotools.js';

const MOST_PICTURE = 100 * 1024 * 1024, MOST_VIDEO = 20 * 1024 ** 3, SPARE = 200 * 1024 * 1024; // bytes
const gigabytes = n => `${(n / 1024 ** 3).toFixed(1)} GB`;
const titleOf = (name, or) => path.basename(String(name || '').replace(/\\/g, '/')).replace(/\.\w+$/, '').replace(/_+/g, ' ').replace(/^\S+$/, n => n.replace(/-+/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 120) || or;

async function card({ id, file, kind, title, since, type, ...more }) {
  const now = new Date().toISOString();
  const render = { id, own: true, text: title, workflowName: 'From your computer', seed: null, count: 1, ...more, files: [{ file, kind, name: `${store.slugify(title).slice(0, 60) || kind}.${type}` }], createdAt: now };
  return store.addHistory({ since, modelId: 'own', modelName: kind === 'video' ? 'Your video' : 'Your picture', modelKind: kind, theme: title, joined: true, brought: true, variations: [{ versions: [{ text: title, instruction: null, createdAt: now }], renders: [render] }] })
    .catch(async err => { await store.removeFile(path.join(store.RENDERS_DIR, file)); throw err; });
}

// What a picture tells besides what you see (where and when it was taken, with what, how it was made) stays out. What says
// how to read its colours stays in.
export function bare(b, type) {
  const keep = [];
  if (type === 'jpg') {
    let p = 2, from = 0, drawing = false;
    const upTo = n => { if (n > from) keep.push(b.subarray(from, n)); };
    while (p + 1 < b.length) {
      if (drawing) { p = b.indexOf(0xff, p); if (p < 0 || p + 1 >= b.length) break; }
      const mark = b[p + 1];
      if (b[p] !== 0xff) { p++; continue; }
      if (mark === 0xff) { p++; continue; }
      if (mark === 0 || mark === 1 || mark >= 0xd0 && mark <= 0xd8) { p += 2; continue; }
      if (mark === 0xd9) { upTo(p + 2); return Buffer.concat(keep); } // (phones hang a second picture or a little film behind it)
      if (p + 4 > b.length) break;
      const end = Math.min(b.length, p + 2 + b.readUInt16BE(p + 2)), says = b.toString('latin1', p + 4, p + 15);
      if (mark === 0xfe || mark >= 0xe1 && mark <= 0xef && mark !== 0xee && !(mark === 0xe2 && says === 'ICC_PROFILE')) { upTo(p); from = end; }
      drawing = mark === 0xda;
      p = end;
    }
    upTo(b.length);
    return Buffer.concat(keep);
  }
  if (type === 'png') {
    keep.push(b.subarray(0, 8));
    for (let p = 8; p + 12 <= b.length;) {
      const end = p + 12 + b.readUInt32BE(p), name = b.toString('latin1', p + 4, p + 8);
      if (end > b.length) { keep.push(b.subarray(p)); break; }
      if (!/^(tEXt|zTXt|iTXt|eXIf|tIME)$/.test(name) && (/^[A-Z]/.test(name) || /^(tRNS|gAMA|cHRM|sRGB|iCCP|cICP|sBIT|bKGD|pHYs|acTL|fcTL|fdAT)$/.test(name))) keep.push(b.subarray(p, end));
      if (name === 'IEND') break;
      p = end;
    }
    return Buffer.concat(keep);
  }
  for (let p = 12; p + 8 <= b.length;) {
    const long = b.readUInt32LE(p + 4), end = Math.min(b.length, p + 8 + long + long % 2), name = b.toString('latin1', p, p + 4);
    if (name === 'VP8X') { const head = Buffer.from(b.subarray(p, end)); head[8] &= ~0x0c; keep.push(head); } else if (!/^(EXIF|XMP )$/.test(name)) keep.push(b.subarray(p, end));
    p = end;
  }
  const all = Buffer.concat([b.subarray(0, 12), ...keep]);
  all.writeUInt32LE(all.length - 8, 4);
  return all;
}

const full = err => err.code === 'ENOSPC' || /no space left/i.test(`${err.message} ${err.all || ''}`);
// What was on its way in when this program stopped.
export async function tidy() {
  for (const f of await fs.readdir(store.RENDERS_DIR).catch(() => [])) if (/^own-.*\.tmp$/.test(f)) await store.removeFile(path.join(store.RENDERS_DIR, f)).catch(() => {});
}

// read(most): the file's bytes. width, height: as the page sees it.
export async function addPicture(read, { name, width, height }) {
  const since = store.timesErased(), bytes = await read(MOST_PICTURE), head = bytes.toString('latin1', 0, 12), type = head.startsWith('\x89PNG') ? 'png' : head.startsWith('\xff\xd8\xff') ? 'jpg' : head.startsWith('RIFF') && head.endsWith('WEBP') ? 'webp' : null;
  if (!type || ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 30_000)) throw store.httpError(400, 'Pick a PNG, JPEG or WebP picture.');
  const id = crypto.randomUUID(), file = `${id}_0.${type}`, made = path.join(store.RENDERS_DIR, `own-${id}.tmp`);
  await fs.mkdir(store.RENDERS_DIR, { recursive: true });
  try {
    await fs.writeFile(made, bare(bytes, type));
    await fs.rename(made, path.join(store.RENDERS_DIR, file));
  } catch (err) {
    await store.removeFile(made).catch(() => {});
    throw full(err) ? store.httpError(507, 'Your disk is full, so the picture could not be added.') : err;
  }
  return card({ id, file, kind: 'image', title: titleOf(name, 'Your picture'), since, type, size: `${width}×${height}` });
}

// stream: the file as it comes in, of so many bytes. job: { share, stop } (see server.js): how far it is once it is here, and
// Stop. Resolves with { entry, note } (note: what you should know about it).
export async function addVideo(stream, { name, bytes, job }) {
  if (!(await videotools.hasFfmpeg())) throw store.httpError(400, 'Your own videos need ffmpeg on this computer. Settings → Services sets it up.');
  if (bytes > MOST_VIDEO) throw store.httpError(413, `That video is too big: ${gigabytes(bytes)}. Up to ${gigabytes(MOST_VIDEO)} goes in.`);
  await fs.mkdir(store.RENDERS_DIR, { recursive: true });
  const disk = await fs.statfs(store.RENDERS_DIR).catch(() => null), room = disk ? disk.bavail * disk.bsize : Infinity, needs = (bytes || 0) * 2 + SPARE; // (it is here twice for a moment)
  if (room < needs) throw store.httpError(507, `There is not enough room on your disk. This video needs ${gigabytes(needs)} for a moment, and ${gigabytes(room)} is free.`);
  const since = store.timesErased(), id = crypto.randomUUID(), from = path.join(store.RENDERS_DIR, `own-${id}.tmp`), made = path.join(store.RENDERS_DIR, `own-${id}.mp4.tmp`), file = `${id}_0.mp4`, title = titleOf(name, 'Your video');
  let entry = null;
  try {
    const out = await fs.open(from, 'w');
    let size = 0;
    try {
      for await (const chunk of stream) {
        if (job.stop.signal.aborted) throw videotools.halt();
        if ((size += chunk.length) > MOST_VIDEO) throw store.httpError(413, 'That video is too big.');
        await out.writeFile(chunk); // (all of it: a single write may stop half way)
      }
    } finally { await out.close(); }
    if (!size || bytes && size < bytes) throw store.httpError(400, 'The file didn’t come in whole. Try again.');
    const info = await videotools.takeIn(from, made, { signal: job.stop.signal, share: n => { job.share = n; } }).catch(err => {
      if (err.status || full(err)) throw err;
      console.warn(`A video of yours could not be read: ${err.message}`);
      throw store.httpError(400, `“${title}” can’t be read as a video. It may be damaged, or made in a way ffmpeg doesn’t know.`);
    });
    if (job.stop.signal.aborted) throw videotools.halt();
    await fs.rename(made, path.join(store.RENDERS_DIR, file));
    entry = await card({ id, file, kind: 'video', title, since, type: 'mp4', size: `${info.width}×${info.height}`, duration: `${Math.round(info.seconds * 10) / 10}s`, ...(info.filmed ? { fps: info.filmed } : {}) });
    return { entry, ...(info.pale ? { note: `The colours of “${title}” may look pale: it is an HDR video, and the ffmpeg on this computer can’t turn that into normal colours. Settings → Services can set up one that does.` } : {}) };
  } catch (err) {
    if (full(err)) throw store.httpError(507, 'Your disk is full, so the video could not be added.');
    throw err;
  } finally {
    // (Written over first when you chose that, which takes a while for a large file: you don't wait for it.)
    const gone = Promise.all([from, made].map(f => store.removeFile(f).catch(() => {})));
    if (!entry || !store.dodWipeOn()) await gone;
  }
}
