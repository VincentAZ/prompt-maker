// 📁 Save to… copies the selected renders as separate files on this computer.
export function createSaveTo({ api, streamApi, $, $$, toast, friendly, enableVideo }) {
  const url = '/api/save-to';
  const dialog = $('#saveToDialog'), places = $('#saveToPlaces'), path = $('#saveToPath'), folders = $('#saveToFolders');
  const form = $('#saveToCreate'), input = $('#saveToName'), add = $('#saveToNew'), save = $('#saveToHere');
  const error = $('#saveToError'), destination = $('#saveToDestination');
  const cancel = $('#saveToClose');
  let enabled = false, current = null, files = [], saving = null, request = 0;

  function remember(last, unavailable = false) {
    $('#saveToLast').textContent = unavailable ? 'another folder while your last folder is unavailable.' : last?.shown || '';
    $('#saveToSetting').hidden = !last && !unavailable;
  }
  async function load() {
    const status = await api(url).catch(() => null);
    enabled = Boolean(status?.available);
    remember(status?.last, status?.lastUnavailable);
    if (enabled) enableVideo(open);
  }
  $('#saveToForget').onclick = async () => {
    try {
      await api(url, { method: 'DELETE' });
      remember(null);
    } catch (err) { toast(friendly(err), true); }
  };

  function problem(message = '') {
    if (message && !current) folders.replaceChildren();
    error.textContent = message;
    error.hidden = !message;
  }
  function editing(on) {
    form.hidden = !on;
    add.hidden = on;
    save.disabled = on || !current;
    problem();
    if (on) { input.value = ''; input.focus(); }
  }
  function button({ name, dir }, icon, note) {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = dir;
    if (icon) {
      const glyph = document.createElement('span');
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = icon;
      b.append(glyph);
    }
    const label = document.createElement('span');
    label.textContent = name;
    if (note) {
      const small = document.createElement('small');
      small.textContent = note;
      label.append(small);
    }
    b.append(label);
    b.onclick = () => navigate({ dir });
    return b;
  }

  async function navigate(body, create = false) {
    const id = ++request;
    problem();
    save.disabled = add.disabled = true;
    form.inert = true;
    try {
      const data = await api(url + (create ? '/new' : '/list'), { method: 'POST', body });
      if (id !== request) return;
      current = data;
      destination.textContent = data.shown;
      path.replaceChildren(...data.crumbs.map(c => button(c)));
      path.lastElementChild.setAttribute('aria-current', 'location');
      path.scrollLeft = path.scrollWidth;
      for (const b of $$('button', places)) {
        if (b.title === data.dir) b.setAttribute('aria-current', 'location');
        else b.removeAttribute('aria-current');
      }
      folders.replaceChildren(...data.folders.map(f => button(f)));
      if (!data.folders.length) folders.textContent = 'No subfolders here.';
      folders.scrollTop = 0;
      editing(false);
      folders.focus();
    } catch (err) {
      if (id === request) problem(friendly(err));
    } finally {
      if (id === request) {
        add.disabled = !current;
        save.disabled = !current || !form.hidden;
        form.inert = false;
        if (!form.hidden) input.focus();
      }
    }
  }

  async function start(id) {
    try {
      const { last, lastUnavailable, places: starts } = await api(url + '?places');
      if (id !== request) return;
      remember(last, lastUnavailable);
      const icons = { Pictures: '🖼️', Desktop: '🖥️', Downloads: '⬇️', Videos: '🎬', Documents: '📄', Home: '🏠' };
      places.replaceChildren(...starts.map(p => button(p, icons[p.name] || '💽')));
      if (last) places.prepend(button({ ...last, name: 'Last folder' }, '🕘', last.shown));
      const first = last || starts.find(p => p.name === 'Pictures') || starts.find(p => p.name === 'Home') || starts[0];
      if (first) await navigate({ dir: first.dir });
      else problem('No folders are available on this computer.');
    } catch (err) { if (id === request) problem(friendly(err)); }
  }
  // [{ file, name }] pairs the stored file with its friendly name.
  async function open(selection) {
    if (!enabled || dialog.open || !selection.length) return;
    files = selection;
    current = null;
    places.replaceChildren();
    path.replaceChildren();
    folders.textContent = 'Opening folders…';
    destination.textContent = '';
    save.textContent = 'Save ' + files.length + ' here';
    editing(false);
    add.disabled = true;
    dialog.showModal();
    start(++request);
    await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
    request++;
    files = [];
  }

  add.onclick = () => editing(true);
  $('#saveToDismiss').onclick = () => { editing(false); add.focus(); };
  form.onsubmit = e => {
    e.preventDefault();
    navigate({ dir: current.dir, id: current.id, name: input.value }, true);
  };
  // Keep listening for the final count. The file in progress can still finish.
  function stop(batch) {
    batch.stopping = true;
    cancel.disabled = true;
    save.textContent = 'Stopping…';
    if (!batch.runId) return; // Cancel was pressed before the first event.
    api(`/api/runs/${batch.runId}/cancel`, { method: 'POST' }).catch(() => {
      if (saving !== batch) return;
      batch.stopping = cancel.disabled = false;
      save.textContent = 'Saving…';
      problem('Couldn’t stop saving. Try Cancel again.');
    });
  }
  cancel.onclick = () => saving ? stop(saving) : dialog.close();
  dialog.oncancel = e => {
    if (!saving) return;
    e.preventDefault();
    if (!saving.stopping) stop(saving);
  };
  dialog.onkeydown = e => {
    e.stopPropagation(); // The viewer underneath also uses arrows, numbers and Escape.
    if (saving || e.target === input || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const group = e.target.closest('nav') || folders;
    const options = $$('button', group);
    const index = options.indexOf(e.target);
    if (group === folders && e.key === 'ArrowLeft') return path.lastElementChild?.previousElementSibling?.click();
    if (group === folders && e.key === 'ArrowRight') return options[index]?.click();
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
    options[index < 0 ? (step > 0 ? 0 : options.length - 1) : index + step]?.focus();
  };

  save.onclick = async () => {
    if (!current || saving || save.disabled) return;
    const batch = saving = { stopping: false, runId: null };
    const browser = $('.save-browser', dialog);
    browser.inert = save.disabled = true;
    problem();
    cancel.focus();
    const progress = n => { save.textContent = 'Saving ' + n + ' of ' + files.length + '…'; };
    progress(1);
    let failedCount = 0;
    const names = [], reasons = new Set();
    function failed(reason, file) {
      failedCount++;
      if (names.length < 3) names.push(file.name || file.file);
      reasons.add(reason);
    }
    let saved = 0, warning = '', done = false;
    try {
      await streamApi(url, { dir: current.dir, id: current.id, files }, event => {
        if (event.type === 'start') {
          batch.runId = event.runId;
          if (batch.stopping) stop(batch);
        } else if (event.done) {
          done = true;
          saved = event.saved;
          if (event.saved && !event.warning) remember(event.target);
          warning = event.warning || '';
        } else if (event.index !== undefined) {
          const file = files[event.index];
          if (event.error) failed(event.error, file);
          else saved++;
          if (!batch.stopping && event.index + 1 < files.length) progress(event.index + 2);
        } else if (event.error) warning = event.error;
      });
    } catch (err) {
      // A refused destination fails before the first progress event.
      if (err.status) {
        const reason = friendly(err);
        files.forEach(file => failed(reason, file));
        done = true;
      } else warning = friendly(err);
    }
    if (!done && !warning) warning = 'The connection stopped. Check the folder before trying again.';
    saving = null;
    browser.inert = cancel.disabled = false;
    dialog.close();
    const messages = [batch.stopping ? `Saved ${saved} of ${files.length} to ${current.shown}` : saved + ' saved to ' + current.shown];
    if (failedCount) {
      messages.push(`Couldn’t save ${failedCount} ${failedCount === 1 ? 'file' : 'files'}`,
        names.join(', ') + (failedCount > names.length ? '…' : ''), ...reasons);
    }
    if (warning) messages.push(warning);
    toast(messages.join(' · '), Boolean(failedCount || warning));
  };

  return { load, available: () => enabled, open };
}
