// What keeps the pages of Sketch, Pose and 3D scene, and the films of the Video editor, safe. They share this:
// - every page has a name of its own (id) that stays, however it is changed or moved
// - two windows: what each changed is put together, and a page both changed is kept twice
// - an edit that couldn't be saved (the app was off, the browser closed) is still here the next time
// - Undo goes on where it was after another page was open, or after a reload
// - 🕘 Earlier versions, and the pages that were deleted
// Nothing here ever holds up a save or an edit: a browser without room for it just has less to bring back.

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
export const freshPageId = () => [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('');
export const withoutId = ({ id, ...page }) => page; // eslint-disable-line no-unused-vars

// Gives a page without a name one, and a copy its own. inPlace: the editor changes its pages as they are (3D scene).
export function nameThem(pages, inPlace = false) {
  const taken = new Set();
  pages.forEach((page, i) => {
    let { id } = page;
    if (!id || taken.has(id)) {
      id = freshPageId();
      if (inPlace && !pages.slice(0, i).includes(page)) page.id = id; else pages[i] = { ...page, id };
    }
    taken.add(id);
  });
  return pages;
}

// What was changed, added and deleted since the last save that went through.
export function changesOf(base, pages) {
  const was = new Map(base.map(p => [p.id, p])), now = new Set(pages.map(p => p.id));
  return {
    changed: pages.filter(p => !was.has(p.id) || !same(was.get(p.id), p)).map(page => ({ page, was: was.get(page.id) || null })),
    removed: base.filter(p => !now.has(p.id)).map(p => ({ id: p.id, was: p })),
  };
}
// Those changes, made to the pages as another window left them. Nobody's work is lost: a page that was deleted here
// but changed there stays, one that was changed here but deleted there comes back, one that both changed is there twice.
// full: there was no room for all of it (then nothing may be let go of).
export function putTogether(theirs, { changed, removed }, most = 200, inPlace = false, bytes = 0) {
  const pages = theirs.slice(), both = [], renamed = [];
  let full = false;
  const renames = [];
  for (const { id, was } of removed) {
    const at = pages.findIndex(p => p.id === id);
    if (at >= 0 && same(pages[at], was)) pages.splice(at, 1);
  }
  for (const { page, was, sent } of changed) {
    const at = pages.findIndex(p => p.id === page.id);
    if (at >= 0 && (same(pages[at], page) || (was && same(pages[at], was)) || (sent && same(pages[at], sent)))) pages[at] = page;
    else if (pages.length >= most) full = true;
    else if (at < 0) pages.push(page);
    else {
      const id = freshPageId(), mine = inPlace ? page : { ...page, id };
      renamed.push([page.id, id]);
      renames.push(() => { if (inPlace) page.id = id; });
      pages.splice(at + 1, 0, mine);
      both.push(mine);
    }
  }
  if (!pages.length) pages.push(...theirs.slice(-1)); // (a book is never empty)
  if (bytes && new Blob([JSON.stringify(pages)]).size > bytes) full = true;
  if (!full) for (const rename of renames) rename(); // (with no room for all of it, the pages here stay as they are)
  return { pages, both, renamed, full };
}

// ---------- the browser's own small store ----------
const DB = 'prompt-maker-pages', MONTH = 30 * 864e5;
let opening = null;
function db() {
  return opening ||= new Promise((resolve, reject) => {
    const asked = indexedDB.open(DB, 1);
    asked.onupgradeneeded = () => { asked.result.createObjectStore('unsaved'); asked.result.createObjectStore('steps'); asked.result.createObjectStore('when'); };
    asked.onsuccess = () => { asked.result.onversionchange = () => { asked.result.close(); opening = null; }; resolve(asked.result); };
    asked.onerror = () => reject(asked.error);
    asked.onblocked = () => reject(new Error('blocked'));
  }).catch(err => { opening = null; throw err; });
}
// Delete everything: what was on its way into the store when it was emptied stays out of it.
let round = 0;
const run = async (store, mode, work, mine = round) => {
  const box = await db();
  if (mine !== round && mode === 'readwrite') return undefined;
  return new Promise((resolve, reject) => {
    const deal = box.transaction(store, mode), asked = work(deal.objectStore(store));
    deal.oncomplete = () => resolve(asked?.result);
    deal.onerror = deal.onabort = () => reject(deal.error);
  });
};
// (A browser whose store doesn't answer holds nothing up.)
const quietly = work => Promise.race([work.catch(() => null), new Promise(r => setTimeout(r, 4000, null))]);
const surely = work => Promise.race([work.then(() => true, () => false), new Promise(r => setTimeout(r, 4000, false))]);
// Delete everything: nothing of a page stays in this browser either.
const windows = typeof document !== 'undefined' && globalThis.BroadcastChannel ? new BroadcastChannel('prompt-maker-pages') : null;
const keepers = [];
if (windows) windows.onmessage = ({ data }) => {
  if (data.gone) return keepers.forEach(k => k.pagesGone(data.kind, data.gone));
  if (keepers.map(k => k.forget(data.epoch)).some(Boolean)) round++;
};
// epoch: the name of the books that are there now. (What was already made in them, in another window, stays.)
export async function forgetPages(epoch) {
  round++;
  for (const k of keepers) k.forget(epoch);
  windows?.postMessage({ epoch });
  if (windows) await new Promise(r => setTimeout(r, 300)); // (the other windows hear it first: nothing of theirs lands after the clearing)
  if (epoch) return forgetOld(epoch);
  await quietly(run('unsaved', 'readwrite', s => s.clear()));
  await quietly(run('steps', 'readwrite', s => s.clear()));
  await quietly(run('when', 'readwrite', s => s.clear()));
}
// Each window holds a lock with its name while it is open, so another can tell work that was left behind from work
// that is being saved right now.
const tab = freshPageId(), LOCK = 'prompt-maker-window:';
globalThis.navigator?.locks?.request(LOCK + tab, () => new Promise(() => {})).catch(() => {});
async function openWindows() {
  const { held = [] } = (await navigator.locks?.query().catch(() => null)) || {};
  return new Set([tab, ...held.filter(l => l.name.startsWith(LOCK)).map(l => l.name.slice(LOCK.length))]);
}
const everything = async store => {
  const [keys, all] = await Promise.all([quietly(run(store, 'readonly', s => s.getAllKeys())), quietly(run(store, 'readonly', s => s.getAll()))]);
  return (keys || []).flatMap((key, i) => (all?.[i] ? [[key, all[i]]] : []));
};
const dropSteps = async key => { await quietly(run('steps', 'readwrite', s => s.delete(key))); await quietly(run('when', 'readwrite', s => s.delete(key))); };
// Pages that are deleted for good: their Undo steps go, and what a closed window couldn't save of them.
async function forgetPage(kind, gone) {
  for (const k of keepers) k.pagesGone(kind, gone);
  windows?.postMessage({ kind, gone });
  for (const id of gone) await dropSteps(`${kind}:${id}`);
  for (const [key, one] of await everything('unsaved')) {
    if (!key.startsWith(`${kind}:`)) continue;
    const next = { ...one, changed: one.changed.filter(c => !gone.includes(c.page.id)), removed: one.removed.filter(r => !gone.includes(r.id)), left: (one.left || []).filter(p => !gone.includes(p.id)) };
    if (same([next.changed.length, next.removed.length, next.left.length], [one.changed.length, one.removed.length, (one.left || []).length])) continue;
    const words = JSON.stringify([next.changed, next.left]);
    next.files = (one.files || []).filter(([id]) => words.includes(id));
    if (!next.changed.length && !next.removed.length && !next.left.length) await quietly(run('unsaved', 'readwrite', s => s.delete(key)));
    else await quietly(run('unsaved', 'readwrite', s => s.put(next, key)));
  }
}
// What is left from before a Delete everything in another window. (Not what was made since.)
async function forgetOld(epoch) {
  for (const [key, one] of await everything('unsaved')) if (one.epoch !== epoch) await quietly(run('unsaved', 'readwrite', s => s.delete(key)));
  for (const [key, one] of await everything('when')) if (one.epoch !== epoch) await dropSteps(key);
}

// get(): { pages, current } as they are now. set(book): shows these instead ({ pages, current, revision }).
// settled(): the pages as they are sent (without half a drag). read(): the book on the server. inPlace: the editor changes its pages as they are.
// busy(): something is being dragged. unsaved(pages), take(files): files that belong to pages and aren't on the server yet.
// renamed(was, id, pages): this window's work went on as a copy, under another name.
// bytes: how big a book may be (0: any size). arrived(book): what the server has now, before this window's work is put with it.
export function pageKeeper({ kind, api, bytes = 0, most = 200, inPlace = false, get, set, read, toast, what, settled = () => get().pages, busy = () => false, unsaved = () => [], take = null, arrived = () => {}, renamed = () => {} }) {
  const copy = inPlace ? page => structuredClone(page) : page => page;
  const mine = `${kind}:${tab}`;
  const one = kind; // (what one is called: sketch, pose, scene, film)
  let able = false, base = [], epoch = '';
  let gone = false; // everything was deleted in another window, and this one hasn't heard what is there now
  let unsure = null; // what was sent when no answer came: the server may have it
  const steps = new Map(); // page id → { undo, redo, now }
  const left = new Map(); // pages that were deleted with changes on them the server never got: id → page
  const banned = new Set(); // deleted for good, here or in another window
  const allowed = ({ changed, removed }) => ({ changed: changed.filter(c => !banned.has(c.page.id)), removed });
  // A page that is about to be deleted.
  function leaving(page) {
    if (able && page.id && !same(base.find(p => p.id === page.id), page)) left.set(page.id, copy(page));
  }
  async function sendLeft() {
    for (const [id, page] of left) {
      try { await api(`/api/page-versions/${kind}`, { method: 'POST', body: { page } }); }
      catch (err) { if (!err.status || err.status >= 500) return; } // (kept for the next save)
      left.delete(id);
    }
  }
  // What the server may not have. After a save that got no answer it may also have what was sent then.
  function pending() {
    const pages = settled().map(copy), { changed, removed } = allowed(changesOf(base, pages));
    const sent = new Map((unsure || []).map(p => [p.id, p])), was = new Map(base.map(p => [p.id, p]));
    for (const page of pages) {
      const it = sent.get(page.id);
      sent.delete(page.id);
      if (!it || same(it, page) || banned.has(page.id)) continue;
      const had = changed.find(c => c.page.id === page.id);
      if (had) had.sent = it; else changed.push({ page, was: was.get(page.id) || null, sent: it });
    }
    for (const [id, it] of sent) if (!removed.some(r => r.id === id && same(r.was, it))) removed.push({ id, was: it });
    return { changed, removed, left: [...left.values()] };
  }

  // Keeps what isn't on the server yet, as it is now.
  let soon = 0;
  function changed() { // (with every edit, also while a save is on its way)
    clearTimeout(soon);
    if (able) soon = setTimeout(remember, 300);
  }
  function remember() {
    clearTimeout(soon);
    if (gone || !able || !get()) return;
    const changes = pending();
    if (!changes.changed.length && !changes.removed.length && !changes.left.length) { quietly(run('unsaved', 'readwrite', s => s.delete(mine))); return; } // (undone again)
    quietly(run('unsaved', 'readwrite', s => s.put({ epoch, at: Date.now(), ...changes, files: unsaved(changes.changed.map(c => c.page)) }, mine)));
  }

  // Takes a book that was just read, with whatever an earlier window couldn't save.
  async function opened(book) {
    able = Boolean(book.versions);
    if (!able) return book;
    if (epoch !== (book.epoch || '')) { steps.clear(); waiting.clear(); left.clear(); base = []; }
    gone = false;
    unsure = null;
    const before = new Map(base.map(p => [p.id, p]));
    nameThem(book.pages, inPlace);
    for (const page of book.pages) if (before.has(page.id) && !same(before.get(page.id), page)) steps.delete(page.id); // changed in another window
    base = book.pages.map(copy);
    epoch = book.epoch || '';
    const records = await everything('unsaved'), live = await openWindows(), done = [], taken = [], files = [];
    let pages = book.pages, { current } = book, back = 0;
    for (const [key, one] of records) {
      if (!key.startsWith(`${kind}:`) || live.has(key.slice(kind.length + 1))) continue;
      if (one.epoch !== epoch || one.at < Date.now() - MONTH) { done.push(key); continue; }
      const next = putTogether(pages, one, most, inPlace, bytes);
      if (next.full) continue; // (stays where it is until there is room)
      if (same(next.pages, pages) && !one.left?.length) { done.push(key); continue; }
      taken.push(key);
      for (const page of one.left || []) left.set(page.id, page);
      if (one.files?.length) { await take?.(one.files); files.push(...one.files); }
      const shown = one.changed.at(-1)?.page.id;
      ({ pages } = next);
      current = Math.max(0, pages.findIndex(p => p.id === (next.both.at(-1)?.id || shown)));
      back++;
    }
    // This window has them now: under its own name first, then the old ones go.
    if (back && await surely(run('unsaved', 'readwrite', s => { for (const key of taken) s.delete(key); return s.put({ epoch, at: Date.now(), ...changesOf(base, pages.map(copy)), left: [...left.values()], files }, mine); }))) taken.length = 0;
    for (const key of done) await quietly(run('unsaved', 'readwrite', s => s.delete(key)));
    if (!back) return { ...book, pages };
    toast(`Your last changes in ${what} weren’t saved when it closed. They are back.`);
    return { ...book, pages, current: Math.min(current, pages.length - 1), recovered: true };
  }

  // put(): sends what is there now and gives { revision }. Tries again with both windows' work when another saved first.
  async function save(put) {
    if (!able) return put();
    for (let tries = 0; ; tries++) {
      const sent = settled().map(copy);
      remember();
      try {
        const saved = await put();
        const open = get().pages[get().current];
        for (const id of [open?.id, ...changesOf(base, sent).changed.map(c => c.page.id)]) if (steps.has(id)) waiting.add(id); // (also when only what you look at changed)
        base = sent;
        unsure = null;
        await sendLeft();
        remember();
        keepSteps();
        return saved;
      } catch (err) {
        if (!err.status) unsure = sent;
        if (err.status !== 409 || tries > 4) { remember(); throw err; } // (with what was changed since it was sent)
        const theirs = await read().catch(failed => { remember(); throw failed; });
        while (busy()) await new Promise(r => setTimeout(r, 60)); // a drag ends on the page it began on
        if ((theirs.epoch || '') !== epoch) { // Delete everything, in another window: nothing of before comes back
          steps.clear();
          waiting.clear();
          unsure = null;
          await forgetOld(theirs.epoch || '');
          gone = false;
          base = nameThem(theirs.pages, inPlace).map(copy);
          epoch = theirs.epoch || '';
          set(theirs);
          toast('Everything was deleted in another window.');
          return { revision: theirs.revision };
        }
        const now = get(), open = now.pages[now.current];
        nameThem(theirs.pages, inPlace);
        arrived(theirs);
        // What this window sent itself, when the answer got lost, is not another window's work.
        const lost = new Map((unsure || []).map(p => [p.id, p])), mineToo = theirs.pages.filter(p => lost.has(p.id) && same(lost.get(p.id), p));
        base = [...base.filter(p => !mineToo.some(m => m.id === p.id)), ...mineToo.map(copy)];
        unsure = null;
        const next = putTogether(theirs.pages, allowed(changesOf(base, now.pages)), most, inPlace, bytes);
        if (next.full) { remember(); throw new Error(`Another window has work here too, and there is no room for both. Delete a few there first.`); }
        for (const [was, id] of next.renamed) { // (the steps go with the copy they belong to)
          if (steps.has(was)) { steps.set(id, steps.get(was)); waiting.add(id); }
          steps.delete(was);
          waiting.delete(was);
        }
        const before = new Map(base.map(p => [p.id, p]));
        for (const page of theirs.pages) if (next.pages.includes(page) && !same(before.get(page.id), page)) steps.delete(page.id);
        base = theirs.pages.map(copy);
        // (Still on the page that was open: mine, or what it is now.)
        let current = next.pages.findIndex(p => p === open);
        if (current < 0) current = next.pages.findIndex(p => next.both.includes(p) && same(withoutId(p), withoutId(open)));
        if (current < 0) current = next.pages.findIndex(p => p.id === open.id);
        for (const [was, id] of next.renamed) renamed(was, id, next.pages);
        set({ pages: next.pages, current: Math.max(0, current), revision: theirs.revision });
        if (next.both.length) toast(`Another window changed the same ${one}. Both are kept, side by side.`);
      }
    }
  }

  // ---------- Undo that goes on ----------
  let later = 0, waiting = new Set();
  function noteSteps(page, undo, redo) {
    if (!able || gone || !page.id) return;
    steps.set(page.id, { undo: undo.slice(), redo: redo.slice() });
    waiting.add(page.id);
  }
  function keepSteps() {
    clearTimeout(later);
    later = setTimeout(writeSteps, 500);
  }
  const whole = list => list.slice(list.findLastIndex(one => !(one.page || one.items || one.clips || one.scenes)) + 1); // (a step that is about the book, not the page, can't wait)
  async function writeSteps() {
    clearTimeout(later);
    const ids = [...waiting], now = round;
    waiting = new Set();
    for (const id of ids) {
      if (now !== round) return;
      const page = get()?.pages.find(p => p.id === id), had = steps.get(id);
      if (!page || !had) { await dropSteps(`${kind}:${id}`); continue; }
      await quietly(run('when', 'readwrite', s => s.put({ epoch, at: Date.now() }, `${kind}:${id}`), now));
      await quietly(run('steps', 'readwrite', s => s.put({ epoch, at: Date.now(), now: JSON.stringify(page), undo: whole(had.undo).slice(-60), redo: whole(had.redo).slice(-60) }, `${kind}:${id}`), now));
    }
    // The pages worked on last, for as long as the photos and models in the steps are sure to be there.
    const kept = (await everything('when')).sort((a, b) => b[1].at - a[1].at);
    for (const [i, [key, { at }]] of kept.entries()) if (i >= 40 || at < Date.now() - MONTH + 864e5) await dropSteps(key);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || !able || !get()) return;
    remember();
    if (waiting.size) writeSteps();
  });
  keepers.push({
    forget(now) {
      if (!able || (now && now === epoch)) return false;
      gone = true;
      clearTimeout(later);
      clearTimeout(soon);
      waiting.clear();
      steps.clear();
      left.clear();
      return true;
    },
    pagesGone(of, ids) {
      if (of !== kind) return;
      const there = new Set((get()?.pages || []).map(p => p.id)), saved = new Set(base.map(p => p.id));
      for (const id of ids) {
        left.delete(id);
        if (there.has(id) && !saved.has(id)) continue; // (brought back here meanwhile)
        banned.add(id);
        steps.delete(id);
        waiting.delete(id);
      }
    },
  });
  // The steps of a page that opens: { undo, redo }.
  function stepsOf(page) {
    const had = able && steps.get(page.id);
    return had ? { undo: whole(had.undo), redo: whole(had.redo) } : { undo: [], redo: [] };
  }
  // usable(steps): those that can still be shown (3D scene fetches their models).
  async function storedSteps(page, usable = had => had) {
    if (!able || steps.has(page.id)) return null;
    const one = await quietly(run('steps', 'readonly', s => s.get(`${kind}:${page.id}`)));
    if (!one || one.epoch !== epoch || one.now !== JSON.stringify(page) || one.at < Date.now() - MONTH + 864e5) return null;
    const had = await usable({ undo: one.undo, redo: one.redo });
    if (steps.has(page.id)) return null;
    steps.set(page.id, had);
    return stepsOf(page);
  }

  return {
    opened, save, changed, remember, leaving, noteSteps, stepsOf, storedSteps,
    pagesInSteps: () => [...steps.values()].flatMap(({ undo, redo }) => [...undo, ...redo].flatMap(one => one.page || [])),
    name: pages => (able ? nameThem(pages, inPlace) : pages),
    get able() { return able; },
  };
}

// ---------- 🕘 Earlier versions ----------
export const clock = at => {
  const then = new Date(at), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
  const time = then.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return days === 0 ? `Today, ${time}` : days === 1 ? `Yesterday, ${time}` : `${then.toLocaleDateString([], { day: 'numeric', month: 'long' })}, ${time}`;
};
// The second click does it.
export const sure = (btn, words, work) => {
  if (btn.dataset.sure) return work();
  const usual = btn.textContent;
  btn.dataset.sure = '1';
  btn.textContent = words;
  setTimeout(() => { delete btn.dataset.sure; btn.textContent = usual; }, 4000);
  return undefined;
};
// one: what a page is called ('sketch'). paint(canvas, page): its small picture. pages(), page(): those there are,
// and the open one. back(page, deleted): shows it again. say(page): words under the picture (its name, for a scene).
export function earlierVersions({ button, kind, one, api, toast, paint, pages, page, back, say = null, allowed = null }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'modal earlier';
  dialog.innerHTML = `<div class="modal-head"><div><h2>Earlier versions</h2><p>How your ${one} was before, and the ones you deleted. They stay for up to 30 days.</p></div>
    <button type="button" class="icon-btn" aria-label="Close">✕</button></div>
    <h3>This ${one}</h3><div class="earlier-list" data-list="this"></div>
    <h3>Deleted</h3><div class="earlier-list" data-list="deleted"></div>
    <div class="earlier-foot"><button type="button" class="btn small" data-all>Delete all of these for good</button></div>`;
  document.body.append(dialog);
  dialog.querySelector('.icon-btn').onclick = () => dialog.close();
  let turn = 0, shown = [], listed = '';
  async function show() {
    const now = ++turn, lists = Object.fromEntries([...dialog.querySelectorAll('[data-list]')].map(el => [el.dataset.list, el]));
    if (listed !== page().id) { for (const el of Object.values(lists)) el.replaceChildren(); shown = []; dialog.querySelector('[data-all]').hidden = true; }
    listed = page().id;
    const { versions } = await api(`/api/page-versions/${kind}`);
    if (now !== turn) return;
    const there = new Set(pages().map(p => p.id)), seen = new Set();
    const mine = versions.filter(v => v.id === page().id);
    // (The newest of each. One that is only missing here was made in another window just now.)
    const deleted = versions.filter(v => !there.has(v.id) && !seen.has(v.id) && seen.add(v.id) && v.deleted);
    shown = [...new Set([...mine, ...deleted].map(v => v.id))];
    lists.this.replaceChildren(...mine.map(v => card(v, false)));
    lists.deleted.replaceChildren(...deleted.map(v => card(v, true)));
    if (!mine.length) lists.this.textContent = `Nothing yet. While you work, a version is kept every few minutes.`;
    if (!deleted.length) lists.deleted.textContent = 'Nothing deleted.';
    const removeAll = dialog.querySelector('[data-all]');
    removeAll.hidden = !!allowed || !shown.length;
    for (const el of dialog.querySelectorAll('.earlier-card')) {
      if (now !== turn || !dialog.open) return;
      await el.load().catch(() => { el.querySelector('canvas').hidden = true; });
    }
    if (allowed && now === turn) {
      // The page itself says whether this browser may show it. Bulk delete covers only listed pages.
      shown = [...new Set([...dialog.querySelectorAll('.earlier-card:not([hidden])')].map(el => el.dataset.page))];
      removeAll.hidden = !shown.length;
      if (!lists.deleted.children.length) lists.deleted.textContent = 'Nothing deleted.';
    }
  }
  function card(v, deleted) {
    const el = document.createElement('div');
    el.className = 'earlier-card';
    if (allowed) { el.hidden = true; el.dataset.page = v.id; }
    el.innerHTML = '<canvas aria-hidden="true"></canvas><b></b><span></span><button type="button" class="btn small primary">Bring back</button><button type="button" class="btn small">Delete for good</button>';
    el.querySelector('span').textContent = `${deleted ? 'Deleted ' : ''}${deleted ? clock(v.at).replace(/^[TY]/, c => c.toLowerCase()) : clock(v.at)}`;
    const [bring, forget] = el.querySelectorAll('button'), open = page().id;
    bring.setAttribute('aria-label', `Bring back the ${one} of ${clock(v.at)}`);
    let loaded = null;
    const read = () => loaded ||= api(`/api/page-versions/${kind}/${v.name}`).then(r => r.page);
    el.load = async () => {
      const it = await read();
      if (allowed && !allowed(it)) { el.remove(); return; }
      el.hidden = false;
      el.querySelector('b').textContent = say?.(it) || '';
      await paint(el.querySelector('canvas'), it);
    };
    bring.onclick = async () => {
      bring.disabled = true;
      try {
        const it = await read();
        if (allowed && !allowed(it)) return;
        if (page().id !== open) throw new Error(`Another ${one} is open now. Open Earlier versions again.`);
        await back(it, deleted);
        dialog.close();
        toast(deleted ? `The ${one} is back.` : `Back as it was. ↶ Undo takes you to how it was just now.`);
      } catch (err) { toast(err.message, true); }
      bring.disabled = false;
    };
    forget.onclick = () => sure(forget, 'Sure?', async () => {
      try { await api(`/api/page-versions/${kind}${deleted ? `?page=${v.id}` : `/${v.name}`}`, { method: 'DELETE' }); if (deleted) await forgetPage(kind, [v.id]); await show(); }
      catch (err) { toast(err.message, true); }
    });
    return el;
  }
  dialog.querySelector('[data-all]').onclick = e => sure(e.currentTarget, 'Sure? They can’t be brought back', async () => {
    const there = new Set(pages().map(p => p.id));
    try { await api(`/api/page-versions/${kind}?page=${shown.join()}`, { method: 'DELETE' }); await forgetPage(kind, shown.filter(id => !there.has(id))); await show(); }
    catch (err) { toast(err.message, true); }
  });
  button.onclick = async () => {
    dialog.showModal();
    try { await show(); }
    catch (err) { dialog.close(); toast(err.status === 404 ? 'Restart Prompt Maker in Settings → Updates to finish the update, then try again.' : err.message, true); }
  };
  // A change to the collections on offer also applies to open and previously drawn previews.
  return () => {
    turn++;
    dialog.close();
    for (const list of dialog.querySelectorAll('[data-list]')) list.replaceChildren();
    shown = [];
    dialog.querySelector('[data-all]').hidden = true;
  };
}
