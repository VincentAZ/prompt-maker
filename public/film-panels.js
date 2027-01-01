// The panels of the Video editor for what is on and around the clips: a title, the subtitles, the shape of the film, and
// what to look at before you export. The film itself is changed through video-editor.js (edit), so Undo knows every step.
import { RATES, SHORTEST, anchor, round } from './film-sound.js';
import { clock } from './film-timeline.js';
import { CAPTION_LETTERS, CAPTION_STYLES, CORNERS, MOST_LINES, MOST_TITLES, PICTURE, SHAPES, TITLE_STYLES, captionPlace, captionsOf, drawTitle, drawWords, edgePlace, phrases, safe, srt } from './film-words.js';
import { artNow, artwork } from './film-logo.js';
import { subjectView } from './film-subject.js';
import { freshPageId } from './page-keeper.js';

const LONGEST_STILL = 600, NEW_LINE = 2; // seconds
const lasts = n => (n === 1 ? '1 second' : `${Number(n.toFixed(1))} seconds`);
const within = (n, least, most) => Math.min(most, Math.max(least, n));
const short = text => { const s = text.trim().replace(/\s+/g, ' '); return s.length > 32 ? `${s.slice(0, 30).trim()}…` : s; };
export const sizeName = shape => (shape ? SHAPES[shape].name : 'As clip 1');

// film(), plan(): what is open, and when everything in it is. edit(change, step), refresh(), say(text), toast(text), here(): the
// moment on screen. size(): the film in pixels. saidIn(id): what a sound or a clip says, when the app knows. ratioOf(clip).
// pictureName(title), pictureLost(title): of a logo on the film; it isn't in the Library any more. swapPicture(id): another one in its place. pick(id): a title is picked. open(panel). copy(): this film once more, beside it. seek(t). nameOf(id): of a sound or clip.
export function filmPanels({ $, film, plan, edit, refresh, say, toast, here, size, saidIn, ratioOf, glimpses, undone, pictureName, pictureLost, swapPicture, pick, open, copy, seek, nameOf, busy, reveal }) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const press = (box, attr, value) => { for (const b of box.querySelectorAll(`[data-${attr}]`)) b.setAttribute('aria-pressed', String(b.dataset[attr] === (value || ''))); };

  // ---------- titles ----------
  const titleIn = id => (film().titles || []).find(t => t.id === id);
  // As high or low as a title goes: it stays clear of a phone's buttons and of two lines of subtitles.
  const scratch = document.createElement('canvas');
  function edgeOf(t, down) {
    const [w, h] = size(), s = settings(), under = down && s.show && (s.place || 'bottom') === 'bottom' && lines().length > 0;
    return edgePlace(drawWords(scratch, t.text || 'Words', TITLE_STYLES[t.style], { w, h, size: t.size }).h, { w, h }, down, under ? captionPlace(drawWords(scratch, 'Words\nwords', CAPTION_STYLES[s.style], { w, h }), { w, h }).y - h * 0.01 : null);
  }
  const homeOf = t => (t.style === 'name' ? edgeOf(t, true) : TITLE_STYLES[t.style].y); // (where a title of that kind begins)
  function addTitle(like = null) {
    const all = film().titles || [];
    if (busy() || !film().clips.length) return;
    if (all.length >= MOST_TITLES) return toast(`A film holds up to ${MOST_TITLES} titles.`, true);
    const style = like?.style || (all.length ? 'name' : 'big'), its = TITLE_STYLES[style], p = plan();
    const t = like ? Math.min(like.at + like.seconds, Math.max(0, p.total - 1)) : here() >= p.total - 0.3 ? 0 : here();
    const made = { id: freshPageId(), text: like?.text || '', style, ...anchor(p, 'title', t), seconds: like?.seconds || its.seconds, x: like?.x ?? its.x, y: like?.y ?? homeOf({ text: '', style, size: 1 }), size: like?.size || 1 };
    edit({ titles: [...all, made] });
    refresh();
    pick(made.id);
    reveal(made.id);
    if (Math.abs(here() - t) > 0.02) seek(t);
    $('veWordsText').focus({ preventScroll: true });
    say(`A title, at ${clock(t)}. Type its words, and drag it on the picture to its place.`);
  }
  function editTitle(id, change, step) { edit({ titles: film().titles.map(t => (t.id === id ? { ...t, ...change } : t)) }, step); refresh({ quiet: true }); }
  function removeTitle(id) {
    const t = titleIn(id), rest = (film().titles || []).filter(x => x.id !== id);
    if (busy() || !t) return;
    edit({ titles: rest.length ? rest : undefined });
    pick(null);
    refresh();
    $(t.picture ? 'veAddLogo' : 'veAddTitle').focus({ preventScroll: true });
    say(`Took out ${t.picture ? `“${short(pictureName(t))}”` : t.text.trim() ? `the title “${short(t.text)}”` : 'the title'}. ↶ Undo brings it back.`);
  }
  const moveTitle = (id, at, step) => (titleIn(id).whole ? say('It is there the whole film. Choose “a part” to move it in time.') : editTitle(id, anchor(plan(), 'title', at), step));
  // (One of its ends, dragged.)
  const trimTitle = (id, { at, seconds }, step) => editTitle(id, { ...(at === undefined ? {} : anchor(plan(), 'title', at)), seconds: round(Math.max(0.3, seconds)), whole: undefined }, step);
  let mine = null; // the title whose panel is open
  function titleSide(t, put) {
    mine = t?.id || null;
    if (!t) return;
    const p = plan().titles.find(x => x.id === t.id);
    if (t.picture) return pictureSide(t, p, put);
    if ($('veWordsText').value !== t.text) $('veWordsText').value = t.text;
    press($('veWordsStyle'), 'style', t.style);
    put('veWordsSize', t.size, `${Math.round(t.size * 100)}%`); $('veWordsSizeSays').textContent = `${Math.round(t.size * 100)}%`;
    put('veWordsAt', Number(p.at.toFixed(2))); put('veWordsLong', Number(t.seconds.toFixed(2)));
    $('veWordsGone').hidden = !p.gone;
  }
  // (Each with two letters as they come out on a picture.)
  const looks = styles => Object.entries(styles).map(([id, s]) => `<button type="button" data-style="${id}"><i class="ve-aa" data-look="${id}" aria-hidden="true"><b>Aa</b></i>${esc(s.name)}</button>`).join('');
  $('veWordsStyle').innerHTML = looks(TITLE_STYLES);
  $('veAddTitle').addEventListener('click', () => addTitle());
  $('veWordsText').addEventListener('input', () => { if (mine) editTitle(mine, { text: $('veWordsText').value }, `words ${mine}`); });
  $('veWordsStyle').addEventListener('click', e => {
    const style = e.target.closest('[data-style]')?.dataset.style, t = titleIn(mine);
    if (!t || !style || t.style === style) return;
    const was = TITLE_STYLES[t.style], its = TITLE_STYLES[style], unmoved = t.x === was.x && Math.abs(t.y - homeOf(t)) < 0.002;
    editTitle(mine, { style, ...(unmoved ? { x: its.x, y: homeOf({ ...t, style }) } : {}) });
  });
  $('veWordsSize').addEventListener('input', () => { if (mine) editTitle(mine, { size: Number($('veWordsSize').value) }, `size ${mine}`); });
  $('veWordsPlace').addEventListener('click', e => { const y = e.target.closest('[data-y]')?.dataset.y; if (mine && y) editTitle(mine, { x: 0.5, y: y === 'middle' ? 0.5 : edgeOf(titleIn(mine), y === 'bottom') }); });
  $('veWordsAt').addEventListener('change', () => { const n = Number($('veWordsAt').value); if (mine && $('veWordsAt').value !== '' && n >= 0) moveTitle(mine, n); });
  $('veWordsHere').addEventListener('click', () => { if (mine) moveTitle(mine, here()); });
  $('veWordsLong').addEventListener('change', () => { const n = Number($('veWordsLong').value); if (mine && n >= 0.3) editTitle(mine, { seconds: round(Math.min(n, 3600)) }); });
  $('veTitleSide').addEventListener('click', e => { const what = e.target.closest('[data-title]')?.dataset.title, t = titleIn(mine); if (what === 'remove') removeTitle(mine); if (what === 'copy' && t) addTitle({ ...t, at: plan().titles.find(x => x.id === mine).at }); });

  // ---------- a logo or picture over the film ----------
  // picture: { render, file }. at: a moment of the film, for a while; nothing: there all the time.
  async function addPicture(picture, at = null) {
    const all = film().titles || [], id = film().id;
    if (busy() || !film().clips.length) return;
    if (all.length >= MOST_TITLES) return toast(`A film holds up to ${MOST_TITLES} titles and pictures.`, true);
    if (!await artwork(picture.file)) return toast('This picture can’t be read. Use a PNG, JPEG, WebP or SVG.', true);
    // (What was there a moment ago may have changed while the picture was read.)
    if (busy() || film().id !== id || !film().clips.length) return;
    if ((film().titles || []).length >= MOST_TITLES) return toast(`A film holds up to ${MOST_TITLES} titles and pictures.`, true);
    const t = { id: freshPageId(), text: '', style: 'quiet', picture, clip: null, at: 0, seconds: PICTURE.seconds, x: 0.5, y: 0.5, size: 1, ...(at === null ? { whole: true, corner: 'tr' } : { ...anchor(plan(), 'title', Math.min(at, Math.max(0, plan().total - 0.5))), corner: 'mid', size: 2.5 }) };
    edit({ titles: [...(film().titles || []), t] });
    refresh();
    pick(t.id);
    reveal(t.id);
    if (at !== null) seek(plan().titles.find(x => x.id === t.id).at + 0.02); // (where you can see it)
    say(at === null ? 'Your logo is on the whole film. Choose its corner, or drag it on the picture.' : `It is there from ${clock(at)}. Drag it on the picture to its place.`);
  }
  async function changePicture(id, picture) {
    const of = film().id;
    if (!await artwork(picture.file)) return toast('This picture can’t be read. Use a PNG, JPEG, WebP or SVG.', true);
    const t = titleIn(id);
    if (busy() || !t || film().id !== of) return; // (a copy of the film has the same names in it)
    editTitle(id, { picture });
    say('That picture is in its place now. ↶ Undo brings the one before back.');
  }
  const editPicture = (change, step) => { const t = titleIn(mine); if (t?.picture) editTitle(mine, change, step); };
  function pictureSide(t, p, put) {
    $('vePictureName').textContent = pictureName(t);
    press($('veCorners'), 'corner', t.corner);
    put('vePictureSize', t.size, `${Math.round(t.size * 100)}%`); $('vePictureSizeSays').textContent = `${Math.round(t.size * 100)}%`;
    const through = Math.round((1 - (t.solid ?? 1)) * 100); put('vePictureSolid', through / 100, `${through}%`); $('vePictureSolidSays').textContent = through ? `${through}%` : 'not at all';
    press($('vePictureWhen'), 'when', t.whole ? 'whole' : 'part');
    $('vePicturePart').hidden = Boolean(t.whole);
    put('vePictureAt', Number(p.at.toFixed(2))); put('vePictureLong', Number(t.seconds.toFixed(2)));
    $('vePictureGone').hidden = !p.gone;
  }
  $('veCorners').innerHTML = Object.entries(CORNERS).map(([id, name]) => `<button type="button" data-corner="${id}" title="${name}" aria-label="${name}"><i></i></button>`).join('');
  $('veCorners').addEventListener('click', e => { const corner = e.target.closest('[data-corner]')?.dataset.corner; if (corner) editPicture({ corner }); });
  $('vePictureSize').addEventListener('input', () => editPicture({ size: Number($('vePictureSize').value) }, `size ${mine}`));
  $('vePictureSolid').addEventListener('input', () => { const n = Number($('vePictureSolid').value); editPicture({ solid: n ? round(1 - n) : undefined }, `solid ${mine}`); });
  $('vePictureWhen').addEventListener('click', e => {
    const to = e.target.closest('[data-when]')?.dataset.when, t = titleIn(mine);
    if (!to || !t || (to === 'whole') === Boolean(t.whole)) return;
    editTitle(mine, to === 'whole' ? { whole: true, clip: null, at: 0 } : { whole: undefined, ...anchor(plan(), 'title', here() >= plan().total - 0.3 ? 0 : here()) });
  });
  $('vePictureAt').addEventListener('change', () => { const n = Number($('vePictureAt').value); if (mine && $('vePictureAt').value !== '' && n >= 0) moveTitle(mine, n); });
  $('vePictureHere').addEventListener('click', () => { if (mine) moveTitle(mine, here()); });
  $('vePictureLong').addEventListener('change', () => { const n = Number($('vePictureLong').value); if (mine && n >= 0.3) editTitle(mine, { seconds: round(Math.min(n, 3600)) }); });
  $('vePictureSide').addEventListener('click', e => { const what = e.target.closest('[data-picture]')?.dataset.picture; if (what === 'remove') removeTitle(mine); if (what === 'swap') swapPicture(mine); });

  // ---------- subtitles ----------
  let cached = null;
  const settings = () => film().captions || { show: false, style: 'plain', lines: {} };
  // (Also the ones without words yet, for the list.)
  const lines = () => (cached ||= captionsOf(film(), plan(), saidIn, true));
  const captions = () => (settings().show ? lines().filter(c => c.text.trim()) : []);
  // (Shown from the first time on; after that it is as you set it, whatever else you change.)
  const setCaptions = (change, step) => { edit({ captions: { ...settings(), ...(film().captions ? {} : { show: true }), ...change } }, step); refresh({ quiet: true }); };
  function firstTime() { if (busy() || film().captions || !lines().some(c => c.text.trim())) return; setCaptions({}); say('Your subtitles are on. Untick “Show them in the video” to leave them out.'); }
  function editLines(of, change, step) {
    const said = saidIn(of), now = (settings().lines[of] || (said ? phrases(said.text, said.seconds) : [])).map(l => ({ ...l }));
    setCaptions({ lines: { ...settings().lines, [of]: change(now).sort((a, b) => a.at - b.at) } }, step);
  }
  // Everything somebody says in the film, by the sound or clip it is in.
  const speakers = () => { const p = plan(); return [...p.sounds.filter(s => s.kind === 'speech' && !s.gone && s.seconds > 0 && s.gain > 0), ...p.clips.filter(c => c.talks && c.gain > 0)].sort((a, b) => a.at - b.at); };
  const unknown = () => speakers().filter(s => !lines().some(c => c.of === s.id && c.text.trim()));
  function captionSide() {
    const s = settings(), all = lines(), list = $('veLines'), there = new Map([...list.children].map(el => [el.dataset.key, el])), lost = unknown();
    $('veSubShow').checked = s.show;
    press($('veSubStyle'), 'style', s.style);
    press($('veSubPlace'), 'place', s.place || 'bottom');
    $('veSubSay').textContent = all.length ? speakers().some(s => saidIn(s.id)?.text) ? 'From the lines you had spoken. When each one is said is a good guess: pick a line to correct its words or times.' : 'Pick a line to change its words or times.' : speakers().length ? 'The app doesn’t know what is said in your film. Go to a moment and add the words yourself.' : 'Nobody speaks in your film yet. Add a voice with ＋ Add sound, or type lines yourself.';
    $('veSubLost').hidden = !(all.length && lost.length);
    $('veSubLost').textContent = all.length && lost.length ? `No subtitles for ${lost.slice(0, 3).map(x => `“${short(nameOf(x.id))}”`).join(', ')}${lost.length > 3 ? ` and ${lost.length - 3} more` : ''}: the app doesn’t know what is said there.` : '';
    const rows = all.map(c => {
      const key = `${c.of} ${c.i}`, el = there.get(key) || document.createElement('li');
      if (!there.has(key)) {
        el.dataset.key = key; el.className = 've-line';
        el.innerHTML = `<button type="button" class="ve-line-go"></button><textarea rows="2" maxlength="${CAPTION_LETTERS}" spellcheck="true" aria-label="What is said"></textarea><button type="button" class="ve-line-off" aria-label="Take this line out">✕</button><div class="ve-line-when"><label>From<input type="number" min="0" step="0.1" data-end="at"></label><label>To<input type="number" min="0" step="0.1" data-end="till"></label></div>`;
      }
      el.line = c;
      const words = el.querySelector('textarea');
      if (words.value !== c.text) words.value = c.text;
      el.querySelector('.ve-line-go').textContent = clock(c.at);
      el.querySelector('.ve-line-go').title = 'Go to this moment';
      for (const input of el.querySelectorAll('input')) if (document.activeElement !== input) input.value = Number(c[input.dataset.end].toFixed(2));
      for (const b of el.querySelectorAll('button, textarea, input')) b.disabled = busy();
      return el;
    });
    // (Only when a line came, went or moved: a field that is taken out and put back loses the cursor.)
    if (rows.length !== list.children.length || rows.some((el, i) => el !== list.children[i])) {
      const on = document.activeElement;
      list.replaceChildren(...rows);
      if (on !== document.activeElement && list.contains(on)) on.focus({ preventScroll: true });
    }
    $('veSubFile').disabled = !all.some(c => c.text.trim());
    $('veSubReset').hidden = !Object.keys(s.lines).length;
    follow(here());
  }
  // The line you are at shows its times under it. Lines fold and unfold only once the mouse is let go: what lies below would
  // move away between pressing and letting go, and the click would be lost.
  let opened = '', held = false;
  const unfold = () => { if (!held) for (const el of $('veLines').children) el.classList.toggle('open', el.dataset.key === opened); };
  const unfoldSoon = () => setTimeout(unfold, 60);
  document.addEventListener('pointerdown', () => { held = true; }, true);
  for (const end of ['pointerup', 'pointercancel']) document.addEventListener(end, () => { held = false; unfoldSoon(); }, true);
  // The line that is said now stands out in the list.
  function follow(t) { for (const el of $('veLines').children) el.classList.toggle('now', t >= el.line.at - 0.001 && t < el.line.till); }
  $('veSubStyle').innerHTML = looks(CAPTION_STYLES);
  $('veSubShow').addEventListener('change', () => { setCaptions({ show: $('veSubShow').checked }); });
  $('veSubStyle').addEventListener('click', e => { const style = e.target.closest('[data-style]')?.dataset.style; if (style) setCaptions({ style }); });
  $('veSubPlace').addEventListener('click', e => { const place = e.target.closest('[data-place]')?.dataset.place; if (place) setCaptions({ place: place === 'bottom' ? undefined : place }); });
  const rowOf = e => e.target.closest('.ve-line')?.line;
  $('veLines').addEventListener('click', e => {
    const c = rowOf(e);
    if (!c) return;
    if (e.target.closest('.ve-line-go')) seek(c.at + 0.01);
    if (e.target.closest('.ve-line-off')) { opened = ''; editLines(c.of, all => all.filter((_, i) => i !== c.i)); $('veSubAdd').focus({ preventScroll: true }); say('Took that line out. ↶ Undo brings it back.'); }
  });
  $('veLines').addEventListener('focusin', e => { opened = e.target.closest('.ve-line')?.dataset.key || ''; unfoldSoon(); const c = e.target.tagName === 'TEXTAREA' && rowOf(e); if (c && !(here() >= c.at && here() < c.till)) seek(c.at + 0.01); });
  $('veLines').addEventListener('input', e => { const c = rowOf(e); if (c && e.target.tagName === 'TEXTAREA') editLines(c.of, all => all.map((l, i) => (i === c.i ? { ...l, text: e.target.value.replace(/\n+/g, ' ') } : l)), `line ${c.of} ${c.i}`); });
  $('veLines').addEventListener('change', e => {
    const c = rowOf(e), end = e.target.dataset.end;
    if (!c || !end || e.target.value === '') return captionSide();
    const n = round(Math.max(0, Number(e.target.value) - c.zero));
    editLines(c.of, all => all.map((l, i) => (i !== c.i ? l : end === 'at' ? { ...l, at: Math.min(n, l.till - 0.1) } : { ...l, till: Math.max(n, l.at + 0.1) })));
  });
  $('veSubAdd').addEventListener('click', () => {
    if (busy()) return;
    const p = plan(), t = within(here(), 0, Math.max(0, p.total - 0.2)), now = lines().find(c => t >= c.at && t < c.till);
    if (now) { [...$('veLines').children].find(el => el.line === now)?.querySelector('textarea').focus(); return say('There is a line at this moment already.'); }
    const sound = p.sounds.find(s => s.kind === 'speech' && !s.gone && t >= s.at && t < s.at + s.seconds), clip = p.clips.findLast(c => c.at <= t + 1e-6);
    if (!sound && !clip) return;
    if ((settings().lines[(sound || clip).id] || []).length >= MOST_LINES) return toast('That is as many lines as one clip or sound holds.', true);
    const of = (sound || clip).id, at = round(sound ? sound.from + t - sound.at : clip.start + t - clip.at), next = lines().find(c => c.at > t), till = round(at + Math.max(0.4, Math.min(NEW_LINE, next ? next.at - t : NEW_LINE)));
    editLines(of, all => [...all, { at, till, text: '' }]);
    [...$('veLines').children].find(el => el.line.of === of && Math.abs(el.line.at - t) < 0.05)?.querySelector('textarea').focus();
  });
  $('veSubReset').addEventListener('click', () => { setCaptions({ lines: {} }); say('The lines are as the app made them. ↶ Undo brings yours back.'); });
  $('veSubFile').addEventListener('click', () => {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([srt(lines().filter(c => c.text.trim()))], { type: 'application/x-subrip' })), download: `${(film().title.trim() || 'My film').replace(/[\\/:*?"<>|]/g, ' ')}.srt` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });

  // ---------- the shape ----------
  const ratio = () => { const [w, h] = size(); return w / h; };
  const other = c => { const r = ratioOf(c); return Boolean(r) && Math.abs(r / ratio() - 1) > 0.02; };
  $('veShapes').innerHTML = [['', { name: 'As clip 1', use: 'The shape your first clip has' }], ...Object.entries(SHAPES)].map(([id, s]) => `<button type="button" class="ve-shape" data-shape="${id}"><i style="aspect-ratio:${s.ratio || 1.4}"></i><span><b>${esc(s.name)}</b><small>${esc(s.use)}</small></span></button>`).join('');
  $('veShapes').addEventListener('click', e => {
    const b = e.target.closest('[data-shape]'), shape = b?.dataset.shape;
    if (!b || busy() || (film().shape || '') === shape) return;
    // (What has another shape fills the new one: that is what you want on a phone. Each clip can be shown whole again.)
    const to = shape && SHAPES[shape].ratio, clips = !to ? film().clips : film().clips.map(c => { const r = ratioOf(c); return !c.fit && (!r || Math.abs(r / to - 1) > 0.02) ? { ...c, fit: 'fill' } : c; });
    const step = `shape ${Date.now()}`, filled = clips.filter((c, i) => c !== film().clips[i]).map(c => c.id);
    const named = shape && / \(copy\)$/.test(film().title) ? film().title.replace(/ \(copy\)$/, ` · ${SHAPES[shape].name}`).slice(0, 120) : null; // (a copy is made for its shape)
    edit({ shape: shape || undefined, clips, ...(named ? { title: named } : {}) }, step);
    if (named) $('veTitle').value = named;
    refresh();
    framed(filled, step);
    say(shape ? `Your film is ${SHAPES[shape].name.toLowerCase()} now. Look at each clip once: drag its picture to choose what stays in view.` : 'Your film has the shape of its first clip.');
  });
  // What a clip is about comes in the middle when it fills the film, unless you chose yourself. (One step for Undo, with what
  // it follows from, as long as nothing else was changed meanwhile.)
  // (When you are going back through your steps, it keeps out of it: nothing you undid is lost.)
  let looking = Promise.resolve();
  const settled = () => looking;
  function framed(ids, step) { const now = frame(ids, step); looking = Promise.allSettled([looking, now]); return now; }
  async function frame(ids, step) {
    const before = film(), to = ratio(), found = new Map();
    const left = before.clips.filter(c => ids.includes(c.id) && !c.view), look = async () => { for (let c; (c = left.shift());) found.set(c.id, subjectView(await glimpses(c), to)); };
    await Promise.all([look(), look(), look(), look()]); // (four at a time: a film can have sixty clips)
    if (film().id !== before.id || undone() || Math.abs(ratio() - to) > 0.01) return;
    const moved = c => c.fit === 'fill' && !c.view && found.has(c.id) && found.get(c.id).some(n => n !== 0.5);
    if (!film().clips.some(moved)) return;
    edit({ clips: film().clips.map(c => (moved(c) ? { ...c, view: found.get(c.id) } : c)) }, film() === before ? step : '');
    refresh({ quiet: true });
  }
  $('veCopyFilm').addEventListener('click', copy);
  $('veEven').addEventListener('change', () => { edit({ even: $('veEven').checked }); refresh({ quiet: true }); });
  $('veRate').innerHTML = RATES.map(n => `<button type="button" data-rate="${n}">${n}</button>`).join('');
  $('veRate').addEventListener('click', e => { const n = Number(e.target.closest('[data-rate]')?.dataset.rate); if (n && n !== plan().fps) { edit({ fps: n }); refresh(); } });
  function shapeSide() { press($('veRate'), 'rate', String(plan().fps)); press($('veShapes'), 'shape', film().shape); $('veEven').checked = film().even === true; }

  // ---------- one clip: how it comes in, and how it sits in the picture ----------
  let clip = null;
  const change = (what, step) => { edit({ clips: film().clips.map(c => (c.id === clip ? { ...c, ...what } : c)) }, step); refresh({ quiet: true }); };
  // (Which way it can be moved: -1 up and down, 1 to the sides.)
  const way = c => ((ratioOf(c) || 1) > ratio() ? 1 : -1);
  function clipSide(c, i, put) {
    clip = c?.id || null;
    if (!c) return;
    const p = plan().clips[i], its = p.mix || p.black;
    $('veJoinRow').hidden = !i;
    press($('veJoin'), 'join', c.join);
    $('veJoinLong').hidden = !c.join;
    put('veJoinFor', its || c.joinFor || 0.5, `${(its || 0.5).toFixed(1)} seconds`);
    $('veJoinSays').textContent = `${its.toFixed(1)} s`;
    $('veJoinAll').hidden = film().clips.length < 3 || film().clips.every((x, k) => !k || (x.join === c.join && (x.joinFor ?? 0.5) === (c.joinFor ?? 0.5)));
    const off = other(c);
    $('veFitRow').hidden = !off;
    press($('veFit'), 'fit', c.fit === 'fill' ? 'fill' : 'whole');
    $('veViewRow').hidden = $('veViewHint').hidden = c.fit !== 'fill';
    $('veViewMiddle').hidden = (c.view || [0.5, 0.5]).every(n => n === 0.5);
    if (off) { const n = (c.view || [0.5, 0.5])[way(c) > 0 ? 0 : 1]; put('veView', n, `${Math.round(n * 100)}%`); $('veViewSays').textContent = way(c) > 0 ? 'left to right' : 'top to bottom'; }
    $('veStillRow').hidden = !c.still; $('veStillAll').hidden = true;
    if (c.still) { const all = film().clips.filter(x => x.still); put('veStill', Number(c.end.toFixed(2))); $('veStillAll').hidden = all.every(x => x.end === c.end); $('veStillAll').textContent = `All ${all.length} pictures this long`; }
  }
  const now = () => film().clips.find(c => c.id === clip);
  $('veJoin').addEventListener('click', e => { const b = e.target.closest('[data-join]'); if (b && clip) { change({ join: b.dataset.join || undefined, joinFor: b.dataset.join ? now().joinFor : undefined }); } });
  $('veJoinFor').addEventListener('input', () => { if (clip) change({ joinFor: Number($('veJoinFor').value) }, `join ${clip}`); });
  $('veJoinAll').addEventListener('click', () => { const { join, joinFor } = now(); edit({ clips: film().clips.map((c, i) => (i ? { ...c, join, joinFor } : c)) }); refresh(); say(join ? 'All your clips come in like this one now.' : 'All your clips start with a cut now.'); });
  $('veFit').addEventListener('click', e => { const b = e.target.closest('[data-fit]'); if (!b || !clip || (now().fit === 'fill') === (b.dataset.fit === 'fill')) return; const step = `fit ${Date.now()}`; change({ fit: b.dataset.fit }, step); if (b.dataset.fit === 'fill') framed([clip], step); });
  function view(v, step) { change({ view: v.map(round) }, step); }
  $('veView').addEventListener('input', () => { const c = now(); if (!c) return; const v = [...(c.view || [0.5, 0.5])]; v[way(c) > 0 ? 0 : 1] = Number($('veView').value); view(v, `view ${clip}`); });
  $('veViewMiddle').addEventListener('click', () => { if (clip) change({ view: [0.5, 0.5] }); });
  $('veStillAll').addEventListener('click', () => { const { end } = now(); edit({ clips: film().clips.map(c => (c.still ? { ...c, end } : c)) }); refresh(); $('veStill').focus({ preventScroll: true }); say(`Every picture is shown for ${lasts(end)} now.`); });
  $('veStill').addEventListener('change', () => { const n = Number($('veStill').value); if (clip && n >= SHORTEST) change({ end: Math.max(3, Math.round(Math.min(n, LONGEST_STILL) * plan().fps)) / plan().fps }); });

  // ---------- before you export ----------
  let found = [];
  function look() {
    const p = plan(), [w, h] = size(), out = [];
    for (const t of p.titles) {
      const go = () => { pick(t.id); seek(Math.min(t.at + 0.3, p.total)); reveal(t.id); };
      const art = t.picture && artNow(t.picture.file), its = t.picture ? `“${short(pictureName(t))}”` : `The title “${short(t.text)}”`;
      if (t.picture && art === undefined) { artwork(t.picture.file).then(() => look()); continue; }
      if (t.picture && !art) out.push({ says: 'A logo or picture on your film was deleted. Take it off, or put another in its place.', go });
      else if (t.picture && pictureLost(t)) out.push({ says: 'A logo or picture on your film was deleted from your Library. Bring it back from Recently deleted, or put another in its place.', go }); // (it is still shown until it is deleted for good)
      else if (!t.picture && !t.text.trim()) out.push({ says: 'A title has no words yet, so it isn’t in the video.', go });
      else if (t.gone) out.push({ says: `${its} isn’t shown: that part of the clip was cut off.`, go });
      else {
        const at = drawTitle(scratch, t, { w, h }, art), [, top, bottom] = safe(w, h), some = h * 0.01;
        const over = at.out ? null : captions().filter(c => c.at < t.at + t.seconds - 0.05 && c.till > t.at + 0.05).find(c => { const s = captionPlace(drawWords(scratch, c.text, CAPTION_STYLES[settings().style], { w, h }), { w, h, place: settings().place }); return s.y + some < at.y + at.h && s.y + s.h > at.y + some && s.x < at.x + at.w && s.x + s.w > at.x; });
        if (at.out) out.push({ says: `${its} reaches past the edge of the picture.`, go });
        else if (over) out.push({ says: `${its} and the subtitles lie over each other. Drag it away from them.`, go });
        else if (h > w * 1.4 && (at.y < h * top - some || at.y + at.h > h * (1 - bottom) + some)) out.push({ says: `${its} is where phones show their buttons.`, go });
        if (at.k > 1.6) out.push({ says: `${its} is a small picture, so it looks soft at this size. Use a larger file, or make it smaller here.`, go });
      }
    }
    for (const s of p.sounds) if (s.kind !== 'music') {
      const go = () => { pick(s.id); reveal(s.id); }, its = `“${short(nameOf(s.id))}”`;
      if (s.gone) out.push({ says: `${its} isn’t heard: that part of its clip was cut off.`, go });
      else if (s.over > 0.05) out.push({ says: `${its} is cut off where your film ends: its last ${lasts(s.over)} aren’t heard.`, go });
    }
    const all = speakers();
    all.forEach((a, i) => { const b = all[i + 1], both = b ? Math.min(a.at + a.seconds, b.at + b.seconds) - b.at : 0; if (both > 0.3) out.push({ says: `Two voices speak at once at ${clock(b.at)}.`, go: () => seek(Math.max(0, b.at - 0.5)) }); });
    if (settings().show) for (const s of unknown()) out.push({ says: `“${short(nameOf(s.id))}” has no subtitles: the app doesn’t know what is said in it.`, go: () => { open('captions'); seek(s.at); } });
    found = out;
    $('veChecks').hidden = !out.length;
    $('veChecks').textContent = out.length === 1 ? '⚠ One thing to look at' : `⚠ ${out.length} things to look at`;
  }
  function checkSide() {
    $('veCheckList').replaceChildren(...found.map(f => { const li = document.createElement('li'), b = Object.assign(document.createElement('button'), { type: 'button', textContent: f.says }); b.addEventListener('click', f.go); li.append(b); return li; }));
    $('veCheckNone').hidden = found.length > 0;
  }

  return { forget() { cached = null; }, firstTime, captions, captionStyle: () => settings().style, captionPlace: () => settings().place, framed, settled, follow, titleSide, captionSide, shapeSide, clipSide, checkSide, look, addTitle, addPicture, changePicture, removeTitle, moveTitle, trimTitle, editTitle, view, other, way, ratio };
}
