// A logo or picture that lies over a film: reading its file, and the list you pick it from.
const kept = new Map(), coming = new Map(); // file → { img, box }, or null when it can't be read
const urlOf = file => `/renders/${encodeURIComponent(file)}`;

// The part of a picture that isn't empty: logos often come with a wide see-through edge, and would float away from the corner.
function fullPart(img) {
  const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, 600 / Math.max(w, h)), c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) }), pen = c.getContext('2d', { willReadFrequently: true });
  pen.drawImage(img, 0, 0, c.width, c.height);
  const { data } = pen.getImageData(0, 0, c.width, c.height);
  let l = c.width, t = c.height, r = -1, b = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (data[(y * c.width + x) * 4 + 3] > 6) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
  if (r < 0 || (l <= 1 && t <= 1 && r >= c.width - 2 && b >= c.height - 2)) return [0, 0, w, h];
  const x = Math.max(0, Math.floor((l - 1) / k)), y = Math.max(0, Math.floor((t - 1) / k));
  return [x, y, Math.min(w, Math.ceil((r + 2) / k)) - x, Math.min(h, Math.ceil((b + 2) / k)) - y];
}
async function read(file) {
  const img = new Image();
  img.src = urlOf(file);
  try { await img.decode(); return { img, box: fullPart(img) }; } catch { return null; }
}
export const artNow = file => kept.get(file); // (undefined: nobody asked for it yet, or it is on its way)
export function artwork(file) {
  if (kept.has(file)) return Promise.resolve(kept.get(file));
  if (!coming.has(file)) coming.set(file, read(file).then(art => { kept.set(file, art); coming.delete(file); return art; }));
  return coming.get(file);
}
// there(file): it is in the Library. One that couldn't be read may be back, and one that was deleted may be gone for good.
export const lookAgain = there => { for (const [file, art] of kept) if (!art || !there(file)) kept.delete(file); };

// pictures(): what there is to pick from, newest first: [{ entry, render, file }]. titleOf(it). pick(it). own(): a file from this computer.
export function logoPicker({ esc, pictures, titleOf, pick, own, hush }) {
  const box = document.createElement('dialog');
  let most = 60;
  box.className = 'modal ve-pick ve-logos';
  box.setAttribute('aria-labelledby', 'veLogosTitle');
  box.innerHTML = `<div class="modal-head"><h2 id="veLogosTitle">Add a logo or picture</h2><button type="button" class="icon-btn" aria-label="Close">✕</button></div>
    <div class="el-filters"><input type="search" placeholder="Search your pictures…" aria-label="Search your pictures"></div>
    <div class="ve-logo-list"></div>
    <div class="modal-foot"><p class="hint">It lies over your film. A PNG or SVG with a see-through background looks best.</p><button type="button" class="btn primary" data-own>＋ From your computer</button></div>`;
  document.body.append(box);
  const find = box.querySelector('[type=search]'), list = box.querySelector('.ve-logo-list');
  function draw() {
    const words = find.value.trim().toLowerCase(), all = pictures().filter(it => titleOf(it).toLowerCase().includes(words));
    // (Your own first: a logo is hardly ever something you rendered.)
    const own = all.filter(it => it.render.own), rest = all.filter(it => !it.render.own), some = [...own, ...rest];
    list.innerHTML = some.slice(0, most).map(it => `<button type="button" data-file="${esc(it.file.file)}" title="${esc(titleOf(it))}"><img loading="lazy" alt="" src="${esc(urlOf(it.file.file))}"><span>${esc(titleOf(it))}</span></button>`).join('')
      + (some.length > most ? '<button type="button" class="btn small" data-more>Show more</button>' : '')
      + (some.length ? '' : `<p class="hint">${words ? 'No pictures match that search.' : 'Your pictures appear here. Bring in your logo from your computer.'}</p>`);
  }
  find.addEventListener('input', () => { most = 60; draw(); });
  box.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (e.target === box || b?.matches('.icon-btn')) return box.close();
    if (b?.matches('[data-more]')) { most += 60; draw(); }
    if (b?.matches('[data-own]')) { box.close(); own(); }
    const it = b?.dataset.file && pictures().find(it => it.file.file === b.dataset.file);
    if (it) { box.close(); pick(it); }
  });
  return { open(title = 'Add a logo or picture') { hush(); box.querySelector('h2').textContent = title; find.value = ''; most = 60; draw(); box.showModal(); list.scrollTop = 0; } };
}
