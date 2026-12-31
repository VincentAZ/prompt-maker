// 📁 Save to… copies the selected renders as separate files on this computer. ⬇ Download does the same into your
// download folder (Settings → Downloads), after asking where or straight away.
export function createSaveTo({ api, streamApi, $, $$, toast, friendly, enableVideo }) {
  const url = '/api/save-to';
  const dialog = $('#saveToDialog'), places = $('#saveToPlaces'), path = $('#saveToPath'), folders = $('#saveToFolders');
  const form = $('#saveToCreate'), input = $('#saveToName'), add = $('#saveToNew'), save = $('#saveToHere');
  const error = $('#saveToError'), destination = $('#saveToDestination');
  const cancel = $('#saveToClose');
  const title = $('#saveToTitle'), ask = $('#downloadAsk');
  let enabled = false, asks = false, current = null, files = [], saving = null, request = 0;
  let mode = 'save'; // what the chooser is open for: 'save', 'download' or 'folder' (Settings picks the download folder)

  function remember(last, unavailable = false) {
    $('#saveToLast').textContent = unavailable ? 'another folder while your last folder is unavailable.' : last?.shown || '';
    $('#saveToSetting').hidden = !last && !unavailable;
  }
  async function load() {
    const status = await api(url).catch(() => null);
    enabled = Boolean(status?.available);
    asks = enabled && Boolean(status.downloads); // (a server from before this version: the browser downloads until it restarts)
    remember(status?.last, status?.lastUnavailable);
    showDownloads(status?.downloads);
    if (enabled) enableVideo(open, asks && download);
  }
  // Settings → Downloads. Not shown on another device, where the browser decides.
  function showDownloads(info) {
    $('#downloadsCard').hidden = !info;
    if (!info) return;
    ask.checked = info.ask;
    $('#downloadFolder').textContent = info.dir ? info.shown : 'a folder you choose (the last one isn’t there now)';
    $('#downloadReset').hidden = !info.chosen;
    $('#downloadHint').textContent = info.ask ? 'Each download opens there, and you can pick another folder.' : 'Downloads go straight there.';
  }
  async function changeDownloads(body) {
    showDownloads(await api(url + '/downloads', { method: 'PUT', body }));
  }
  ask.onchange = async () => {
    const on = ask.checked;
    try {
      await changeDownloads({ ask: on });
      toast(on ? '⬇ Download asks where to save each time' : '⬇ Downloads go straight to ' + $('#downloadFolder').textContent);
    } catch (err) {
      ask.checked = !on;
      toast(friendly(err), true);
    }
  };
  $('#downloadChange').onclick = () => choose('folder', []);
  $('#downloadReset').onclick = () => changeDownloads({ dir: null }).catch(err => toast(friendly(err), true));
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
      const { last, lastUnavailable, downloads, places: starts } = await api(url + '?places');
      if (id !== request) return;
      remember(last, lastUnavailable);
      const icons = { Pictures: '🖼️', Desktop: '🖥️', Downloads: '⬇️', Videos: '🎬', Documents: '📄', Home: '🏠' };
      places.replaceChildren(...starts.map(p => button(p, icons[p.name] || '💽')));
      if (last) places.prepend(button({ ...last, name: 'Last folder' }, '🕘', last.shown));
      const usual = mode !== 'save' && downloads?.dir ? { ...downloads, name: 'Download folder' } : null;
      if (usual && !starts.some(p => p.dir === usual.dir)) places.prepend(button(usual, '⬇️', usual.shown));
      const first = usual || last || starts.find(p => p.name === 'Pictures') || starts.find(p => p.name === 'Home') || starts[0];
      if (first) await navigate({ dir: first.dir });
      else problem('No folders are available on this computer.');
    } catch (err) { if (id === request) problem(friendly(err)); }
  }
  // [{ file, name }] pairs the stored file with its friendly name.
  const open = selection => selection.length ? choose('save', selection) : undefined;
  async function choose(what, selection) {
    if (!enabled || dialog.open) return;
    mode = what;
    files = selection;
    title.textContent = { save: '📁 Save to…', download: '⬇ Download', folder: '⬇ Where downloads go' }[mode];
    current = null;
    places.replaceChildren();
    path.replaceChildren();
    folders.textContent = 'Opening folders…';
    destination.textContent = '';
    save.textContent = mode === 'folder' ? 'Use this folder' : 'Save ' + files.length + ' here';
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

  async function useFolder() {
    save.disabled = true;
    problem();
    try {
      await changeDownloads({ dir: current.dir, id: current.id });
      dialog.close();
      toast('⬇ Downloads go to ' + current.shown);
    } catch (err) {
      problem(friendly(err));
      save.disabled = false;
    }
  }
  // ⬇ Download, on this computer: [{ file, name }] from the Library, or [{ picture or json, name }] the page made.
  async function download(selection) {
    if (!asks || dialog.open || !selection.length) return;
    let info;
    try { info = (await api(url)).downloads; }
    catch (err) { return toast(friendly(err), true); }
    if (info.ask) return choose('download', selection);
    if (!info.dir) {
      toast('Your download folder isn’t there. Choose where to save.', true);
      return choose('download', selection);
    }
    if (selection.length > 5) toast('⬇ Saving ' + selection.length + ' to ' + info.shown + '…');
    const result = await send({ download: true, files: selection }, selection);
    toast(report(result, selection.length, result.shown || info.shown), Boolean(result.failedCount || result.warning));
  }

  save.onclick = async () => {
    if (!current || saving || save.disabled) return;
    if (mode === 'folder') return useFolder();
    const batch = saving = { stopping: false, runId: null };
    const browser = $('.save-browser', dialog);
    browser.inert = save.disabled = true;
    problem();
    cancel.focus();
    const progress = n => { save.textContent = 'Saving ' + n + ' of ' + files.length + '…'; };
    progress(1);
    const result = await send({ dir: current.dir, id: current.id, files, download: mode === 'download' }, files, batch, progress);
    saving = null;
    browser.inert = cancel.disabled = false;
    dialog.close();
    toast(report(result, files.length, current.shown, batch.stopping), Boolean(result.failedCount || result.warning));
  };

  // Sends the files and follows along. batch: the chooser's, which can be stopped.
  async function send(body, files, batch = {}, progress = () => {}) {
    let failedCount = 0;
    const names = [], reasons = new Set();
    function failed(reason, file) {
      failedCount++;
      if (names.length < 3) names.push(file.name || file.file);
      reasons.add(reason);
    }
    let saved = 0, warning = '', done = false, shown = '';
    try {
      await streamApi(url, body, event => {
        if (event.type === 'start') {
          batch.runId = event.runId;
          if (batch.stopping) stop(batch);
        } else if (event.done) {
          done = true;
          saved = event.saved;
          shown = event.target?.shown || '';
          if (event.saved && !event.warning && !body.download) remember(event.target);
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
    return { saved, failedCount, names, reasons, warning, shown };
  }
  function report({ saved, failedCount, names, reasons, warning }, total, shown, stopped) {
    const messages = [stopped ? `Saved ${saved} of ${total} to ${shown}` : saved + ' saved to ' + shown];
    if (failedCount) {
      messages.push(`Couldn’t save ${failedCount} ${failedCount === 1 ? 'file' : 'files'}`,
        names.join(', ') + (failedCount > names.length ? '…' : ''), ...reasons);
    }
    if (warning) messages.push(warning);
    return messages.join(' · ');
  }

  return { load, available: () => enabled, downloads: () => asks, open, download };
}
