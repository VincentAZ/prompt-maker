// Dropping a photo on Sketch, Pose or 3D scene. This part is the same for all three: taking the photo (dropped, pasted
// or chosen), making it a size that reads fast, and, for Pose and 3D scene, the one-time download of what reads it.
const LONGEST = 1536;

// Lets a tab take photos: dropped anywhere on it, pasted while it is open, or chosen with the button.
//   words: what the page says while a photo is over it. onPhoto(file) gets a File or Blob.
export function takesPhotos(view, { button, words, onPhoto, toast }) {
  const cover = document.createElement('div');
  cover.className = 'photo-drop';
  cover.hidden = true;
  cover.innerHTML = '<b></b>';
  cover.firstChild.textContent = words;
  view.append(cover);
  const chooser = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true });
  chooser.setAttribute('aria-label', words);
  view.append(chooser);
  const isPhoto = data => data && ([...data.types].includes('Files') || [...data.types].includes('text/uri-list'));
  const show = on => { cover.hidden = !on; };
  view.addEventListener('dragenter', e => { if (isPhoto(e.dataTransfer)) { e.preventDefault(); show(true); } });
  view.addEventListener('dragover', e => { if (isPhoto(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; show(true); } });
  view.addEventListener('dragleave', e => { if (!view.contains(e.relatedTarget)) show(false); });
  view.addEventListener('drop', async e => {
    show(false);
    if (!isPhoto(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    let photo = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'));
    const link = e.dataTransfer.getData('text/uri-list').split('\n')[0];
    if (!photo && link && new URL(link, location.href).origin === location.origin) photo = await fetch(link).then(r => r.blob()).catch(() => null); // one of your renders
    if (photo?.type.startsWith('image/')) onPhoto(photo);
    else toast('Drop a photo: a JPG, PNG or WebP file.', true);
  });
  document.addEventListener('paste', e => {
    if (!view.classList.contains('active') || e.target.matches?.('input, textarea, [contenteditable]')) return;
    const photo = [...e.clipboardData.files].find(f => f.type.startsWith('image/'));
    if (photo) { e.preventDefault(); onPhoto(photo); }
  });
  if (button) button.onclick = () => chooser.click();
  chooser.onchange = () => { const [photo] = chooser.files; chooser.value = ''; if (photo) onPhoto(photo); };
}

// The photo the right way up, no longer than it needs to be: { canvas, url, size: [W, H] }.
export async function prepared(photo, longest = LONGEST) {
  let bitmap;
  try { bitmap = await createImageBitmap(photo); }
  catch { throw new Error('That picture could not be opened. Use a JPG, PNG or WebP file.'); }
  const k = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * k));
  canvas.height = Math.max(1, Math.round(bitmap.height * k));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // (a see-through picture)
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { canvas, url: canvas.toDataURL('image/jpeg', .92), size: [canvas.width, canvas.height] };
}

const size = bytes => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
// The first photo needs a few free model files: says so, gets them and shows how far it is. True once they are there.
function getReady(api, missing) {
  const box = document.createElement('dialog');
  box.className = 'modal photo-setup';
  box.setAttribute('data-not-assistant', '');
  box.setAttribute('aria-labelledby', 'photoSetup');
  box.innerHTML = `<h2 id="photoSetup">Get photos ready</h2>
    <p>To see people and things in a photo, Prompt Maker needs ${missing.length === 1 ? 'one free file' : `${missing.length} free files`} (${size(missing.reduce((sum, f) => sum + f.size, 0))}). You do this once. Your photos stay on your computer.</p>
    <progress max="1" value="0" hidden></progress><p role="status" hidden></p>
    <div class="sk-row"><button type="button" class="btn" data-no>Not now</button><button type="button" class="btn primary" data-yes>Get them</button></div>`;
  document.body.append(box);
  const [bar, line, yes, no] = ['progress', '[role=status]', '[data-yes]', '[data-no]'].map(s => box.querySelector(s));
  return new Promise(resolve => {
    let open = true;
    const end = ready => { open = false; box.close(); box.remove(); resolve(ready); };
    box.oncancel = e => { e.preventDefault(); end(false); };
    no.onclick = () => end(false); // (a download that began goes on: ⬇ Model files shows it)
    yes.onclick = async () => {
      yes.disabled = true;
      bar.hidden = line.hidden = false;
      no.textContent = 'Hide';
      try {
        const jobs = await Promise.all(missing.map(({ name, folder, url }) => api('/api/comfy/downloads', { method: 'POST', body: { name, folder, url } })));
        while (open) {
          const now = await api('/api/comfy/downloads'), mine = jobs.map(job => now.find(d => d.id === job.id) || job);
          const failed = mine.find(d => d.state === 'error');
          if (failed) throw new Error(failed.error);
          const all = missing.reduce((sum, f) => sum + f.size, 0), got = mine.reduce((sum, d, i) => sum + (d.state === 'done' ? missing[i].size : Math.min(d.received, missing[i].size)), 0);
          bar.value = got / all;
          line.textContent = `${size(got)} of ${size(all)}`;
          if (mine.every(d => d.state === 'done')) return end(true);
          await new Promise(r => setTimeout(r, 700));
        }
      } catch (err) {
        line.textContent = `That did not work. ${err.message}`;
        yes.disabled = false;
        yes.textContent = 'Try again';
      }
    };
    box.showModal();
    yes.focus();
  });
}
// Who and what is in a photo, or null when the person chose not to get the files.
export async function readPhoto(api, { url }) {
  const needs = await api('/api/photo');
  if (needs.old) throw new Error('Your ComfyUI is too old to read photos. Update it in Settings → ComfyUI, then try again.');
  if (needs.missing.length && !(await getReady(api, needs.missing))) return null;
  return api('/api/photo', { method: 'POST', body: { image: url } });
}
// ComfyUI's copy of the photo is removed when it has been read. When that failed, the person is told, and how to help.
export const leftBehind = ({ kept } = {}) => (kept ? ` ComfyUI still has its copy of the photo (${kept}, in its input folder): Prompt Maker could not find that folder. Set ComfyUI’s folder in Settings → ComfyUI, so it can tidy up next time.` : '');
