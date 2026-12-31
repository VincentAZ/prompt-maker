// The pictures brought into sketches. The sketchbook only has their names; the files are in the data folder. The
// page holds the ones it has seen, so taking one out and Undo can put it back even though its file went at once.
const LONGEST = 4096; // a bigger picture is made this size first: no sketch can show more of it
const MOST = 20 * 1024 * 1024;

export function pictureShelf({ onArrive }) {
  const held = new Map(); // name → { img, blob, gone, loading }. blob: its bytes, never a file on disk that can move

  function decode(blob) {
    const url = URL.createObjectURL(blob), img = new Image();
    return new Promise((resolve, reject) => {
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('That file isn’t a picture that can be opened here.'));
      img.src = url;
    }).finally(() => URL.revokeObjectURL(url));
  }
  function load(name) {
    const had = held.get(name);
    if (had) return had.loading;
    const entry = { img: null, blob: null, gone: false };
    held.set(name, entry);
    return entry.loading = (async () => {
      try {
        const res = await fetch(`/sketch-pictures/${name}`);
        if (res.status === 404) entry.gone = true;
        if (!res.ok) throw new Error('missing');
        entry.blob = await res.blob();
        entry.img = await decode(entry.blob);
      } catch {
        if (!entry.gone) held.delete(name); // (the app is off for a moment: tried again next time it is drawn)
      }
      onArrive();
    })();
  }
  // What to draw for a name, or null while it is on its way.
  function get(name) {
    const entry = held.get(name);
    if (!entry) load(name);
    return entry?.img || null;
  }
  const smaller = (img, type) => new Promise((resolve, reject) => {
    const k = Math.min(1, LONGEST / Math.max(img.naturalWidth, img.naturalHeight)), canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('That picture is too big to open here.'))), type, .92);
  });
  async function send(blob) {
    let res;
    try { res = await fetch('/api/sketches/pictures', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob }); }
    catch { throw new Error('Prompt Maker isn’t answering. Try again in a moment.'); }
    const said = await res.json().catch(() => ({}));
    if (res.status === 404) throw new Error('Restart Prompt Maker in Settings → Updates to finish the update, then try again.');
    if (!res.ok) throw new Error(said.error || 'That picture couldn’t be kept.');
    return said.file;
  }
  // Keeps a picture from a file, a drop or the clipboard: { file, w, h }.
  async function add(blob) {
    if (!blob?.type.startsWith('image/')) throw new Error('That file isn’t a picture. Use PNG, JPEG or WebP.');
    // The bytes themselves: a File only points at the disk, and Undo may need them long after that file is gone.
    try { blob = new Blob([await blob.arrayBuffer()], { type: blob.type }); }
    catch { throw new Error('That file can’t be read any more. Choose it again.'); }
    let img = await decode(blob);
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('That picture has no size of its own. Use PNG, JPEG or WebP.');
    const known = ['image/png', 'image/jpeg', 'image/webp'].includes(blob.type);
    if (!known || Math.max(img.naturalWidth, img.naturalHeight) > LONGEST) {
      blob = await smaller(img, blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png');
      img = await decode(blob);
    }
    if (blob.size > MOST) { blob = await smaller(img, 'image/webp'); img = await decode(blob); }
    if (blob.size > MOST) throw new Error('That picture is too big (over 20 MB).');
    const file = await send(blob);
    held.set(file, { img, blob, gone: false, loading: Promise.resolve() });
    return { file, w: img.naturalWidth, h: img.naturalHeight };
  }
  // The server let these go, and a sketch has them again (Undo): sent once more. True when they are all back.
  async function restore(names) {
    let all = true;
    for (const name of names) {
      const { blob } = held.get(name) || {};
      if (!blob || await send(blob) !== name) all = false;
    }
    return all;
  }
  const known = new WeakMap(); // (a page never changes: a change makes a new one)
  function names(page) {
    if (!known.has(page)) known.set(page, [...new Set(page.items.filter(o => o.kind === 'picture').map(o => o.file))]);
    return known.get(page);
  }
  // Before a save lets go of a picture that Undo can still bring back: its bytes have to be here first. (Taken out
  // before it had come in, for one.) A picture that was gone already can't be waited for.
  async function hold(leaving, staying) {
    const kept = new Set(staying.flatMap(names));
    for (const name of new Set(leaving.flatMap(names))) {
      if (kept.has(name)) continue;
      await load(name);
      if (!held.get(name)?.blob && !held.get(name)?.gone) throw new Error('Prompt Maker isn’t answering. Try again in a moment.');
    }
  }
  return {
    get, add, restore, hold,
    // Before a picture leaves the page, everything in it has to be here. Says whether something is missing for good.
    async ready(page) { await Promise.all(names(page).map(load)); return names(page).every(name => held.get(name)?.img); },
    lost: page => names(page).some(name => held.get(name)?.gone),
  };
}
