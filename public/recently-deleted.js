// 🗑 Recently deleted (the Library and Saved prompts): the cards, prompts, pictures, videos, folders and sounds you deleted, for
// 30 days. (Sketches, poses, scenes and films have their own, under Earlier versions: see page-keeper.js.)
import { clock, sure } from './page-keeper.js';

const KIND = { card: 'Everything of one idea', take: 'One prompt', render: 'Picture or video', folder: 'Folder', sound: 'Sound', person: 'Person' };
const several = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const about = t => t.kind === 'person' ? 'Person' : t.kind === 'sound' ? { speech: 'Speech', effect: 'Sound effect', music: 'Music' }[t.sound.kind] || 'Sound'
  : t.kind === 'folder' ? (t.count ? `Folder with ${several(t.count, 'picture')}` : 'Empty folder')
  : t.kind === 'render' ? (t.files[0]?.kind === 'video' ? 'Video' : 'Picture')
    : [t.kind === 'take' ? 'One prompt' : several(t.takes, 'prompt'), t.count ? several(t.count, 'render') : ''].filter(Boolean).join(' · ');

// before(): saves what is being typed, before anything changes place. back(what came back): shows it again everywhere.
// open(it): puts it on screen. gone(t): one that was deleted for good.
export function recentlyDeleted({ buttons, api, toast, friendly, before, back, open, gone }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'modal earlier';
  dialog.id = 'recentlyDeleted';
  dialog.innerHTML = `<div class="modal-head"><div><h2>Recently deleted</h2><p>What you deleted stays here for up to 30 days, then it goes for good.</p></div>
    <button type="button" class="icon-btn" aria-label="Close">✕</button></div>
    <div class="earlier-list"></div>
    <div class="earlier-foot"><button type="button" class="btn small" data-all>Delete all of these for good</button></div>`;
  document.body.append(dialog);
  const list = dialog.querySelector('.earlier-list'), all = dialog.querySelector('[data-all]');
  dialog.querySelector('.icon-btn').onclick = () => dialog.close();
  let shown = [];
  async function show() {
    const { items } = await api('/api/deleted');
    shown = items;
    list.replaceChildren(...items.map(card));
    if (!items.length) list.textContent = 'Nothing here. What you delete in the Library, in Saved prompts, on the People page or from Your sounds comes here first.';
    all.hidden = !items.length;
  }
  function card(t) {
    const el = document.createElement('div');
    el.className = 'earlier-card';
    el.dataset.kind = t.kind;
    el.dataset.id = t.id;
    el.innerHTML = '<div class="deleted-pics"></div><b></b><span></span><button type="button" class="btn small primary">Bring back</button><button type="button" class="btn small">Delete for good</button>';
    const pics = el.querySelector('.deleted-pics');
    pics.dataset.n = Math.min(t.files.length, 4);
    for (const { file, kind } of t.files) {
      const url = `/renders/${encodeURIComponent(file)}`;
      pics.append(kind === 'video' ? Object.assign(document.createElement('video'), { src: `${url}#t=0.1`, muted: true, preload: 'metadata' }) : Object.assign(new Image(), { src: url, alt: '', loading: 'lazy' }));
    }
    if (t.photo) pics.append(Object.assign(new Image(), { src: `/people/${encodeURIComponent(t.photo)}`, alt: '', loading: 'lazy' }));
    else if (t.kind === 'sound') pics.append(Object.assign(new Audio(), { src: `/sounds/${encodeURIComponent(t.sound.file)}`, controls: true, preload: 'none' }));
    else if (!t.files.length) pics.textContent = t.kind === 'folder' ? '📁' : '📝';
    // Several prompts of one idea have the same title: its own words tell them apart.
    const words = t.kind === 'folder' ? '' : t.words, name = t.title || words || KIND[t.kind];
    el.querySelector('b').textContent = name;
    el.querySelector('b').title = name;
    if (t.title && words) el.querySelector('b').after(Object.assign(document.createElement('p'), { textContent: words, title: words }));
    el.querySelector('span').textContent = `${about(t)}. Deleted ${clock(t.at).replace(/^[TY]/, c => c.toLowerCase())}`;
    const [bring, forget] = el.querySelectorAll('button');
    bring.setAttribute('aria-label', `Bring back ${name}`);
    forget.setAttribute('aria-label', `Delete ${name} for good`);
    bring.onclick = async () => {
      bring.disabled = true;
      try {
        await before();
        const it = await api(`/api/deleted/${t.id}`, { method: 'POST' });
        await back(it);
        // (Its card stays, so there is a way straight to it.)
        el.classList.add('is-back');
        el.querySelector('span').textContent = t.kind === 'folder' ? 'The folder is back.' : 'It is back, where it was.';
        el.querySelector('span').setAttribute('role', 'status');
        forget.remove();
        bring.disabled = false;
        bring.textContent = 'Show me';
        bring.setAttribute('aria-label', `Show me ${name}`);
        bring.onclick = () => { dialog.close(); Promise.resolve(open(it)).catch(err => toast(friendly(err), true)); };
        bring.focus();
        // (What it was in may have come back with it.)
        // (Only what is on screen: Delete all never takes one that was deleted since, in another window.)
        const now = new Set((await api('/api/deleted')).items.map(x => x.id));
        shown = shown.filter(x => now.has(x.id));
        for (const other of [...list.children]) if (other !== el && !other.matches('.is-back') && !shown.some(x => x.id === other.dataset.id)) other.remove();
        all.hidden = !shown.length;
      } catch (err) { bring.disabled = false; toast(friendly(err), true); }
    };
    forget.onclick = () => sure(forget, 'Sure?', () => forgetThem([t]));
    return el;
  }
  async function forgetThem(items) {
    dialog.inert = true;
    try {
      for (const t of items) {
        const { left, removed } = await api(`/api/deleted/${t.id}`, { method: 'DELETE' });
        if (removed) gone(t); // (not one that came back meanwhile, in another window)
        if (left) toast(left, true);
      }
    } catch (err) { toast(friendly(err), true); }
    dialog.inert = false;
    await show().catch(err => toast(friendly(err), true));
  }
  all.onclick = () => sure(all, 'Sure? They can’t be brought back', () => forgetThem(shown));
  for (const button of buttons) button.onclick = async () => {
    try { await show(); dialog.showModal(); }
    catch (err) { toast(err.status === 404 ? 'Restart Prompt Maker in Settings → Updates to finish the update, then try again.' : friendly(err), true); }
  };
}
