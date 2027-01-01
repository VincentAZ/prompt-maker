// ＋ Add sound in the Video editor: everything you made on Voices & sound, and your own audio files. Listen, choose the
// take, add it.
import { clockTime } from './sound.js';

const KINDS = [['', 'All'], ['speech', 'Speech'], ['effect', 'Effects'], ['music', 'Music']];
const ONE = { speech: 'Speech', effect: 'Sound effect', music: 'Music' };

// sounds(): the list, newest first; known(): it was read (false: it couldn't be). add(sound): into the film. upload(files): your own. make(kind): the page that makes them.
export function filmPicker({ esc, sounds, known, add, upload, make, hush }) {
  const box = document.createElement('dialog'), audio = new Audio(), takes = new Map(); // group → the take that is picked
  let kind = '', best = false, now = null, where = '', verb = 'Add';
  box.className = 'modal ve-pick';
  box.setAttribute('aria-labelledby', 'vePickTitle');
  box.innerHTML = `<div class="modal-head"><h2 id="vePickTitle">Add sound</h2><button type="button" class="icon-btn" aria-label="Close">✕</button></div>
    <div class="el-filters"><input type="search" placeholder="Search your sounds…" aria-label="Search your sounds"><div class="el-row"><div class="seg" role="group" aria-label="Kind of sound">${KINDS.map(([k, name]) => `<button type="button" data-kind="${k}">${name}</button>`).join('')}</div><button type="button" class="btn small" data-best aria-pressed="false" title="Only the takes you gave a star on Voices &amp; sound">★ Only my best</button></div></div>
    <div class="ve-pick-list"></div>
    <div class="modal-foot"><p class="hint"></p><button type="button" class="btn" data-file title="MP3, WAV, M4A, OGG, FLAC, or the sound of a video">＋ Your own file</button><button type="button" class="btn" data-make>✦ Make a new one</button><input type="file" accept="audio/*,video/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus" multiple hidden></div>`;
  document.body.append(box);
  const find = box.querySelector('[type=search]'), list = box.querySelector('.ve-pick-list'), file = box.querySelector('[type=file]'), foot = box.querySelector('.modal-foot .hint');

  function groups() {
    const words = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean), out = new Map();
    for (const s of sounds()) if ((!kind || s.kind === kind) && (!best || s.star) && words.every(w => `${s.title} ${s.text} ${s.voice?.name || ''}`.toLowerCase().includes(w))) out.set(s.group, [...out.get(s.group) || [], s]);
    for (const all of out.values()) all.sort((a, b) => a.take - b.take);
    return out;
  }
  // The take you picked, else your star, else the newest.
  const taken = all => all.find(s => s.id === takes.get(all[0].group)) || all.findLast(s => s.star) || all.at(-1);
  function draw() {
    for (const b of box.querySelectorAll('.seg [data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    box.querySelector('[data-best]').setAttribute('aria-pressed', String(best));
    const all = groups(), any = sounds().length;
    list.replaceChildren(...[...all.values()].slice(0, 200).map(row));
    if (!all.size) list.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: any ? 'Nothing here fits. Change the search, or show All.' : known() === false ? 'Your sounds can’t be read right now. Close this and try again.' : known() ? 'You have no sounds yet. Make a voice line, an effect or music, or add a file of your own.' : 'Looking for your sounds…' }));
    foot.textContent = where;
  }
  function row(all) {
    const s = taken(all), el = document.createElement('div'), on = now === s.id && !audio.paused, how = [s.kind === 'speech' && s.voice?.name || (s.by === 'you' ? 'Your own file' : ONE[s.kind]), clockTime(s.seconds)].join(' · ');
    el.className = `ve-pick-row${on ? ' playing' : ''}`;
    el.dataset.group = s.group;
    el.innerHTML = `<button type="button" class="snd-play" data-play aria-label="${on ? 'Pause' : 'Play'} ${esc(s.title)}">${on ? '❚❚' : '▶'}</button><div><b title="${esc(s.text || s.title)}">${esc(s.title)}</b><small>${esc(how)}</small></div>${all.length > 1 ? `<div class="seg" role="group" aria-label="Which take of ${esc(s.title)}">${all.map(x => `<button type="button" data-take="${esc(x.id)}" aria-pressed="${x === s}"${x.star ? ' title="Your best"' : ''}>${x.take}${x.star ? ' ★' : ''}</button>`).join('')}</div>` : '<span></span>'}<button type="button" class="btn small primary" data-add aria-label="${esc(verb)} ${esc(s.title)}">${verb === 'Add' ? '＋ ' : ''}${esc(verb)}</button>`;
    return el;
  }
  function redraw(group) { // (one row, so the focus stays)
    const el = [...list.children].find(x => x.dataset.group === group), all = groups().get(group);
    if (!el || !all) return;
    const part = document.activeElement?.closest?.('.ve-pick-row') === el && [...document.activeElement.attributes].find(a => a.name.startsWith('data-')), next = row(all);
    el.replaceWith(next);
    if (part) next.querySelector(part.value ? `[${part.name}="${CSS.escape(part.value)}"]` : `[${part.name}]`)?.focus({ preventScroll: true });
  }
  const groupOf = id => sounds().find(s => s.id === id)?.group;
  function play(s) {
    const was = now;
    if (now === s.id && !audio.paused) audio.pause();
    else { if (now !== s.id) audio.src = `/sounds/${encodeURIComponent(s.file)}`; now = s.id; audio.play().catch(() => {}); }
    if (was && was !== s.id) redraw(groupOf(was));
  }
  for (const what of ['play', 'pause', 'ended']) audio.addEventListener(what, () => { if (now) redraw(groupOf(now)); });
  box.addEventListener('click', async e => {
    const b = e.target.closest('button'), group = b?.closest('.ve-pick-row')?.dataset.group, all = group && groups().get(group);
    if (e.target === box || b?.matches('.icon-btn')) return box.close();
    if (!b) return;
    if (b.matches('.seg [data-kind]')) { kind = b.dataset.kind; draw(); }
    if (b.matches('[data-best]')) { best = !best; draw(); }
    if (b.matches('[data-play]')) play(taken(all));
    if (b.matches('[data-take]')) { takes.set(group, b.dataset.take); redraw(group); play(all.find(s => s.id === b.dataset.take)); }
    if (b.matches('[data-add]')) { const s = taken(all); box.close(); add(s); }
    if (b.matches('[data-file]')) file.click();
    if (b.matches('[data-make]')) { box.close(); make(kind); }
  });
  file.addEventListener('change', () => { const files = [...file.files]; file.value = ''; if (files.length) { box.close(); upload(files, kind); } });
  find.addEventListener('input', draw);
  box.addEventListener('close', () => { audio.pause(); now = null; });
  return {
    open(which = '', at = '', title = 'Add sound', does = 'Add') { box.querySelector('h2').textContent = title; verb = does; hush(); kind = which; best = false; where = at; find.value = ''; draw(); box.showModal(); list.scrollTop = 0; find.focus(); },
    draw() { if (box.open) draw(); },
  };
}
