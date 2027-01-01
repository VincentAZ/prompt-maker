// Your own pictures and videos on their way into the Library (lib/own-files.js keeps them there).
const named = (f, kinds) => new RegExp(`\\.(${kinds})$`, 'i').test(f.name || '');
export const isSound = f => /^audio\//.test(f.type) || named(f, 'mp3|wav|m4a|ogg|oga|opus|flac|aiff?|wma');
export const isPicture = f => !isSound(f) && (/^image\//.test(f.type) && f.type !== 'image/gif' || named(f, 'png|jpe?g|webp|svg|avif|bmp|hei[cf]|tiff?'));
const DRAWN = 2400; // a drawing (SVG) has no size of its own: this many pixels across

// How a photo was held: 1 is upright, 2 to 8 are turned or mirrored (its EXIF orientation).
export async function heldAs(file) {
  const d = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
  if (d.byteLength < 12 || d.getUint16(0) !== 0xffd8) return 1;
  for (let at = 2; at + 10 < d.byteLength && d.getUint8(at) === 0xff;) {
    const mark = d.getUint8(at + 1), long = d.getUint16(at + 2);
    if (mark === 0xda) break;
    if (mark === 0xe1 && d.getUint32(at + 4) === 0x45786966) {
      const base = at + 10, little = d.getUint16(base) === 0x4949, ifd = base + d.getUint32(base + 4, little), many = ifd + 2 <= d.byteLength ? d.getUint16(ifd, little) : 0;
      for (let i = 0; i < many && ifd + 14 + i * 12 <= d.byteLength; i++) if (d.getUint16(ifd + 2 + i * 12, little) === 0x0112) { const n = d.getUint16(ifd + 10 + i * 12, little); return n >= 1 && n <= 8 ? n : 1; }
    }
    at += 2 + long;
  }
  return 1;
}

const UNREADABLE = f => `“${f.name}” can’t be read as a picture. Use a PNG, JPEG, WebP, HEIC or SVG.`;
const isHeic = f => /^image\/hei[cf]/.test(f.type) || named(f, 'hei[cf]|hif');

// Whether a picture brings colours of its own (an iPhone's go further than a film's): it is drawn again in the usual ones,
// or the exported film would look paler than the page.
export async function ownColours(file, type) {
  const b = new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer()), text = new TextDecoder('latin1').decode(b), usual = at => /sRGB/i.test(text.slice(at, at + 6000).replace(/\0/g, ''));
  if (type === 'image/jpeg') { const at = text.indexOf('ICC_PROFILE\0'); return at >= 0 && !usual(at); }
  if (type === 'image/webp') { const at = text.indexOf('ICCP'); return at === 30 && !usual(at); }
  const end = text.indexOf('IDAT'), head = text.slice(0, end < 0 ? undefined : end), at = head.indexOf('iCCP');
  return head.includes('cICP') || at >= 0 && !/^iCCPs?RGB/i.test(head.slice(at, at + 12));
}

// A picture the way you see it: { blob, width, height }. PNG, upright JPEG and WebP stay exactly as they are; a turned photo is
// set upright, one with colours of its own gets the usual ones, and everything else (SVG, AVIF, BMP, an iPhone's HEIC) becomes
// a PNG or JPEG.
export async function readyPicture(file) {
  const as = /^image\/(png|jpeg|webp)$/.test(file.type) ? file.type : '', url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url;
    const shown = await img.decode().then(() => true, () => false);
    if (!shown) {
      if (!isHeic(file)) throw new Error(UNREADABLE(file));
      // (Only Apple's own browser shows these: the server makes a JPEG of it.)
      const r = await fetch('/api/own/heic', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      if (!r.ok) throw new Error(`“${file.name}”: ${(await r.json().catch(() => ({}))).error || UNREADABLE(file)}`);
      return await readyPicture(new File([await r.blob()], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }));
    }
    let width = img.naturalWidth, height = img.naturalHeight;
    if (as && (as !== 'image/jpeg' || await heldAs(file).catch(() => 1) === 1) && !await ownColours(file, as).catch(() => false)) return { blob: file, width, height };
    if (!width || !height) { width = height = DRAWN; }
    if (/svg/.test(file.type) || named(file, 'svg')) { const k = DRAWN / Math.max(width, height); width = Math.round(width * k); height = Math.round(height * k); }
    const c = Object.assign(document.createElement('canvas'), { width, height });
    c.getContext('2d').drawImage(img, 0, 0, width, height);
    const blob = await new Promise(done => c.toBlob(done, as || 'image/png', 0.95));
    if (!blob) throw new Error(UNREADABLE(file));
    return { blob, width, height };
  } finally { URL.revokeObjectURL(url); }
}

// Into the Library: resolves with { entry: its card, note: what you should know about it }. said(what, share): 'copy' while it
// comes in, 'make' while it is made ready. signal: stops it. Once all of it is there the server has the last word: a Stop
// that came too late still gives the card. An error with ended: the server stopped it, and not because you asked.
export async function bringFile(file, { job, said = () => {}, signal = null } = {}) {
  const picture = isPicture(file), ready = picture ? await readyPicture(file) : { blob: file };
  const url = picture ? `/api/own/picture?${new URLSearchParams({ name: file.name || '', width: ready.width, height: ready.height })}` : `/api/own/video?${new URLSearchParams({ name: file.name || '', job: job || '' })}`;
  let asking = 0, over = false, sent = false, halt = null;
  const ask = async () => { const r = await fetch(`/api/renders/join/${job}`).then(r => r.json()).catch(() => ({})); if (over) return; if (r.share > 0) said('make', r.share); asking = setTimeout(ask, 500); };
  try {
    return await new Promise((done, no) => {
      const x = new XMLHttpRequest(), fail = text => no(Object.assign(new Error(text), { stopped: Boolean(signal?.aborted), ended: x.status === 409 && !signal?.aborted }));
      x.open('POST', url);
      x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.responseType = 'json';
      x.upload.onprogress = e => { if (e.lengthComputable) said('copy', e.loaded / e.total); };
      x.upload.onload = () => { sent = true; said('make', 0); if (!picture && job) ask(); };
      x.onload = () => (x.status === 200 && x.response?.entry ? done(x.response) : fail(x.response?.error || `“${file.name}” could not be added.`));
      x.onerror = () => fail('Prompt Maker isn’t answering. Is it still running?');
      x.onabort = () => fail('Stopped.');
      halt = () => { if (!sent) x.abort(); else if (!picture) fetch(`/api/renders/join/${job}`, { method: 'DELETE' }).catch(() => {}); };
      signal?.addEventListener('abort', halt, { once: true });
      if (signal?.aborted) return fail('Stopped.');
      x.send(ready.blob);
    });
  } finally { over = true; clearTimeout(asking); signal?.removeEventListener('abort', halt); }
}
