// Library folders group renders without moving the files on disk.
export function createLibraryFolders(ctx) {
  const { api, $, esc, toast, confirmClick, friendly, saved } = ctx;
  const row = $('#reelFolders'), menu = $('#reelSelMove'), into = $('#intoFolder');
  let data = { folders: [], items: {} }, open = saved.get('libraryFolder', 'all');
  let signature = '', editor = null, lit = null, loaded = false, able = false;
  const folderName = id => data.folders.find(f => f.id === id)?.name;
  const setOpen = id => { open = id; saved.set('libraryFolder', id); signature = ''; ctx.redraw(); };
  // The folder that is open is where new pictures go: Create says so, and can change it.
  // (Before the folders are here: the one remembered; the server checks that it still exists.)
  const goesInto = () => (open === 'all' || open === 'none' || (loaded && !folderName(open)) ? null : open);
  function drawInto() {
    const box = into.closest('label'), key = JSON.stringify([data.folders, goesInto()]);
    box.hidden = !able || !data.folders.length;
    if (into.dataset.key === key || document.activeElement === into) return;
    into.dataset.key = key;
    into.replaceChildren(new Option('No folder', ''), ...data.folders.map(f => new Option(f.name, f.id)));
    into.value = goesInto() || '';
  }
  into.addEventListener('change', () => { const id = into.value; into.blur(); editor = null; setOpen(id || 'all'); drawInto(); });
  const fail = err => toast(friendly(err), true);
  const reload = async () => { data = await api('/api/library-folders'); loaded = true; able = data.into === true; if (open !== 'all' && open !== 'none' && !folderName(open)) setOpen('all'); signature = ''; drawInto(); };
  const move = async (ids, id) => {
    ids = [...new Set(ids)]; if (!ids.length) return;
    // (before: where the server had each one, so Undo puts back what this move really changed.)
    const { before, ...now } = await api('/api/library-folders/move', { method: 'POST', body: { renderIds: ids, folderId: id } });
    data = now;
    signature = ''; ctx.redraw();
    toast(`${Object.keys(before).length} moved to ${id ? folderName(id) : 'No folder'}`, false, { label: '↶ Undo', run: async () => {
      try {
        // All of them back in one go (a folder deleted meanwhile, in another window, counts as No folder).
        data = await api('/api/library-folders/move', { method: 'POST', body: { places: before } });
        signature = ''; ctx.redraw(); toast('Move undone');
      } catch (err) { await reload().catch(() => {}); ctx.redraw(); fail(err); }
    } });
  };
  const startEditor = (kind, ids = []) => { editor = { kind, ids }; signature = ''; draw(lastAll); row.querySelector('input')?.focus(); };
  let lastAll = [], lastCounts = {}, drawnEditor = null;
  function draw(all) {
    lastAll = all;
    drawInto();
    const visible = ctx.inGallery(); row.hidden = !visible; menu.hidden = !visible;
    if (!visible) return;
    const counts = {}; for (const it of all) { const id = data.items[it.render.id] || 'none'; counts[id] = (counts[id] || 0) + 1; }
    lastCounts = counts;
    const key = JSON.stringify([data.folders, counts, open, editor]);
    if (signature === key) return;
    signature = key;
    // A name being typed survives the row being drawn again (a render landing changes the counts).
    const typing = row.querySelector('.folder-editor input');
    // (Only while it is the same box: New folder's half-typed name must not turn up in Rename.)
    const typed = typing && editor && editor === drawnEditor ? { value: typing.value, focus: document.activeElement === typing, from: typing.selectionStart, to: typing.selectionEnd } : null;
    drawnEditor = editor;
    const chip = (id, label, count, target = true) => `<button type="button" class="chip-btn folder-chip${open === id ? ' active' : ''}" data-folder="${esc(id)}" ${target ? `data-folder-target="${esc(id)}"` : ''} aria-pressed="${open === id}">${esc(label)}${count == null ? '' : ` (${count})`}</button>`;
    row.innerHTML = chip('all', 'All', all.length, false) + chip('none', 'No folder', counts.none || 0) + data.folders.map(f => chip(f.id, f.name, counts[f.id] || 0)).join('') +
      '<button type="button" class="chip-btn folder-chip" data-folder-target="new" data-new-folder>＋ New folder</button>' +
      (open !== 'all' && open !== 'none' && folderName(open) ? '<button type="button" class="chip-btn" data-rename>Rename</button><button type="button" class="chip-btn" data-delete title="Pictures stay in the Library">Delete folder</button>' + (able ? '<span class="folder-into">New work goes into this folder</span>' : '') : '') +
      (editor ? `<form class="folder-editor"><label>${editor.kind === 'rename' ? 'Folder name' : 'New folder name'} <input name="name" maxlength="60" required value="${editor.kind === 'rename' ? esc(folderName(open) || '') : ''}"></label><button class="chip-btn" type="submit">Save</button><button class="chip-btn" type="button" data-cancel>Cancel</button></form>` : '');
    if (typed) {
      const input = row.querySelector('.folder-editor input');
      if (input) { input.value = typed.value; if (typed.focus) { input.focus(); input.setSelectionRange(typed.from, typed.to); } }
    }
    menu.innerHTML = '<option value="">📁 Move to…</option>' + data.folders.map(f => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('') + '<option value="none">No folder</option><option value="new">＋ New folder…</option>';
  }
  row.addEventListener('click', e => {
    const button = e.target.closest('button'); if (!button) return;
    if (button.hasAttribute('data-cancel')) { editor = null; signature = ''; draw(lastAll); }
    else if (button.hasAttribute('data-new-folder')) startEditor('new');
    else if (button.hasAttribute('data-rename')) startEditor('rename');
    else if (button.hasAttribute('data-delete')) confirmClick(button, 'Sure? Pictures stay in Library', async () => {
      try { await api(`/api/library-folders/${open}`, { method: 'DELETE' }); editor = null; await reload(); setOpen('all'); toast('Folder deleted. Its pictures are still in the Library.'); } catch (err) { fail(err); }
    });
    else if (button.dataset.folder) { editor = null; setOpen(button.dataset.folder); }
  });
  row.addEventListener('submit', async e => {
    e.preventDefault(); const form = e.target, name = new FormData(form).get('name');
    const pending = editor; const submit = form.querySelector('[type=submit]'); submit.disabled = true;
    try {
      if (pending.kind === 'rename') await api(`/api/library-folders/${open}`, { method: 'PATCH', body: { name } });
      else {
        const folder = await api('/api/library-folders', { method: 'POST', body: { name } });
        // The folder exists now: the box closes, whatever becomes of the move into it.
        editor = null; await reload(); ctx.redraw();
        if (pending.ids.length) await move(pending.ids, folder.id);
        return;
      }
      editor = null; await reload(); ctx.redraw();
    } catch (err) { if (submit.isConnected) submit.disabled = false; fail(err); }
  });
  menu.addEventListener('change', () => {
    const target = menu.value; menu.value = ''; const ids = ctx.picked().map(it => it.render.id);
    if (target === 'new') startEditor('new', ids);
    else if (target) move(ids, target === 'none' ? null : target).catch(fail);
  });
  const endDrag = () => { lit?.classList.remove('folder-drop'); lit = null; };
  return {
    load: reload,
    into: goesInto,
    name: folderName,
    // Something just made went into this folder (the server says so): it shows there at once.
    placed: (id, folder) => { if (folder && !data.items[id]) { data.items[id] = folder; signature = ''; } },
    matches: item => !ctx.inGallery() || open === 'all' || (data.items[item.render.id] || 'none') === open,
    jobMatches: job => !ctx.inGallery() || open === 'all' || (job.folder || 'none') === open,
    draw,
    // (Only for a folder that really is empty: one whose pictures the filters hide gets the filters' own words.)
    emptyNote: () => ctx.inGallery() && open !== 'all' && !lastCounts[open] ? (open === 'none' ? 'Every picture is in a folder.' : 'Nothing in this folder yet. While it is open, everything you make goes into it. You can also drag pictures here, or select them and choose Move to…') : '',
    active: () => ctx.inGallery(),
    targetAt: (x, y) => {
      const button = document.elementFromPoint(x, y)?.closest('[data-folder-target]');
      const next = button && row.contains(button) ? button : null;
      if (next !== lit) { endDrag(); lit = next; lit?.classList.add('folder-drop'); }
      return next?.dataset.folderTarget || null;
    },
    drop: async (target, ids) => { if (target === 'new') startEditor('new', ids); else await move(ids, target === 'none' ? null : target); },
    endDrag,
  };
}
