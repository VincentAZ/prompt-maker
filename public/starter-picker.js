// One gallery for full scenes and full poses. Only visible tiles are drawn, one at a time, and a
// filter change or a close cancels any work that is no longer on screen.
const plain = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f’']/g, '');
export function starterPicker({ id, title, hint, entries, kinds, previews, use, privateChoice = false }) {
  const dialog = document.createElement('dialog');
  dialog.id = id;
  dialog.className = 'modal starter-picker';
  if (privateChoice) dialog.dataset.notAssistant = '';
  dialog.setAttribute('aria-labelledby', id + 'Title');
  dialog.innerHTML = `
    <header><div><h2 id="${id}Title"></h2><p></p></div><button type="button" class="btn small" aria-label="Close">✕</button></header>
    <div class="starter-filter">
      <div role="group" aria-label="Show"></div>
      <select aria-label="Collection"><option value="">All collections</option></select>
      <input type="search" aria-label="Search" autocomplete="off">
      <span role="status"></span>
    </div>
    <div class="starter-grid"></div>
    <p class="starter-none" hidden>No matches. Try another word or collection.</p>`;
  const find = selector => dialog.querySelector(selector);
  find('h2').textContent = title;
  find('p').textContent = hint;
  find('header button').onclick = () => dialog.close();
  const list = find('.starter-grid'), search = find('input'), group = find('select');
  search.placeholder = privateChoice ? 'Search poses' : 'Search scenes';
  group.hidden = !entries.some(e => e.group);
  const pending = new Map(), tiles = new Map();
  let frame, kind = '', painter;
  function next() {
    frame = 0;
    if (!dialog.open || !pending.size) return;
    const [tile, page] = pending.entries().next().value;
    pending.delete(tile);
    if (!tile.closest('button').hidden) {
      observer.unobserve(tile);
      try {
        painter ??= previews();
        painter.paint(tile, page);
        tile.dataset.ready = '';
      } catch {
        // Some devices cannot give a preview its own graphics context. Titles still work.
        observer.disconnect();
        for (const tile of tiles.keys()) if (!tile.hasAttribute('data-ready')) tile.hidden = true;
        find('p').textContent = 'Previews unavailable. Choose a name to open it.';
        return;
      }
    }
    frame = pending.size ? requestAnimationFrame(next) : 0;
  }
  const observer = new IntersectionObserver(changes => {
    if (!dialog.open) return;
    for (const { target, isIntersecting } of changes) {
      if (isIntersecting) pending.set(target, tiles.get(target));
      else pending.delete(target);
    }
    if (!frame && pending.size) frame = requestAnimationFrame(next);
  }, { root: list, rootMargin: '100px' });
  const choices = entries.map(entry => {
    const { id, name, page, kind, group, find = '', aliases = '' } = entry;
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.choice = id;
    b.setAttribute('aria-label', name);
    const tile = document.createElement('canvas'), label = document.createElement('strong'), note = document.createElement('small');
    tile.setAttribute('aria-hidden', 'true');
    label.textContent = name;
    note.textContent = group || kinds[kind];
    b.append(tile, label, note);
    b.onclick = () => {
      if (!dialog.open) return;
      dialog.close();
      use(structuredClone(page));
    };
    list.append(b);
    tiles.set(tile, page);
    observer.observe(tile);
    return { b, kind, group, words: plain([name, group, kind, find].join(' ')), aliases: plain(aliases) };
  });
  const filters = find('[role=group]');
  for (const [type, label] of Object.entries({ '': 'All', ...kinds })) {
    const button = document.createElement('button');
    button.className = 'chip-btn';
    button.type = 'button';
    button.textContent = label;
    button.dataset.kind = type;
    button.onclick = () => { kind = type; groups(); };
    filters.append(button);
  }
  function groups() {
    for (const button of filters.children) button.setAttribute('aria-pressed', button.dataset.kind === kind);
    group.length = 1;
    const names = choices.filter(c => !kind || kind === c.kind).map(c => c.group).filter(Boolean);
    for (const name of new Set(names)) group.add(new Option(name, name));
    filter();
  }
  function filter() {
    const words = plain(search.value).trim().split(/\s+/);
    const available = choices.filter(c => (!kind || c.kind === kind) && (!group.value || c.group === group.value));
    // Try the object's other search terms if no name matched. "Couch" finds sofas, while
    // "hotel" still finds the hotel scenes without every place that has a service counter.
    let matches = available.filter(c => words.every(w => c.words.includes(w)));
    if (!matches.length) matches = available.filter(c => words.every(w => c.words.includes(w) || c.aliases.includes(w)));
    const shown = new Set(matches);
    for (const c of choices) c.b.hidden = !shown.has(c);
    list.scrollTop = 0;
    find('[role=status]').textContent = shown.size + ' of ' + entries.length;
    find('.starter-none').hidden = !!shown.size;
  }
  search.oninput = group.onchange = filter;
  groups();
  dialog.onclose = () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    painter?.dispose?.();
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
