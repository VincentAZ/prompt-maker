// Library folders group renders without moving the files on disk.
export function createLibraryFolders(ctx) {
  const { api, $, esc, toast, confirmClick, friendly, saved } = ctx;
  const row = $('#reelFolders'), menu = $('#reelSelMove');
  let data = { folders: [], items: {} }, open = saved.get('libraryFolder', 'all');
  let signature = '', editor = null, lit = null;
  const folderName = id => data.folders.find(f => f.id === id)?.name;
  const setOpen = id => { open = id; saved.set('libraryFolder', id); signature = ''; ctx.redraw(); };
  const fail = err => toast(friendly(err), true);
  const reload = async () => { data = await api('/api/library-folders'); if (open !== 'all' && open !== 'none' && !folderName(open)) setOpen('all'); signature = ''; };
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
      (open !== 'all' && open !== 'none' && folderName(open) ? '<button type="button" class="chip-btn" data-rename>Rename</button><button type="button" class="chip-btn" data-delete title="Pictures stay in the Library">Delete folder</button>' : '') +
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
    matches: item => !ctx.inGallery() || open === 'all' || (data.items[item.render.id] || 'none') === open,
    jobMatches: job => !ctx.inGallery() || open === 'all' || (job.folder || 'none') === open,
    draw,
    // (Only for a folder that really is empty: one whose pictures the filters hide gets the filters' own words.)
    emptyNote: () => ctx.inGallery() && open !== 'all' && !lastCounts[open] ? 'Nothing in this folder yet. Drag pictures here or select them and choose Move to…' : '',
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
