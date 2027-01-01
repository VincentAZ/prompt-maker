// People: someone you keep once and bring back in every picture and clip. This file is the People page, the window that
// adds someone, the row of faces on Create (Who is in it?) and the line in the viewer that asks whether it is them.
// The server keeps them (lib/people.js); what was made with them is found by the name on its card (entry.person).
import { peopleIn } from './picture-roles.js';

export const traitsOf = sheet => String(sheet || '').split('\n').map(l => l.trim()).filter(Boolean).map(line => ({ line, name: line.includes(':') ? line.slice(0, line.indexOf(':')).trim() : line.slice(0, 24) }));
// The sheet without what is different this time.
export const sheetWithout = (sheet, without) => traitsOf(sheet).filter(t => !without.includes(t.name)).map(t => t.line).join('\n');
// Words in an idea that say something about one trait of the sheet.
const SAYS = {
  Age: /\b(aged|older|younger|elderly|teenager?|years? old|as an? (?:child|kid|boy|girl|baby))\b/i,
  Eyes: /\b(?:blue|green|brown|gr[ae]y|hazel|black|amber|red|violet)[- ]eye[sd]?\b/i,
  Hair: /\b(hair|haired|hairstyle|bald|blonde?|brunette|ponytail|braids|dreadlocks)\b/i,
  'Facial hair': /\b(beard|bearded|moustache|mustache|stubble|clean[- ]shaven|goatee)\b/i,
  Build: /\b(muscular|overweight|pregnant|skinny|chubby)\b/i,
  Marks: /\b(tattoos?|tattooed|freckles|freckled|scars?|scarred|glasses)\b/i,
};
// One trait taken out of the words on the form, or put back where it was. (What you changed in the other lines stays.)
export function withTrait(text, sheet, name, out) {
  if (out) return sheetWithout(text, [name]);
  const all = traitsOf(sheet), i = all.findIndex(t => t.name === name), lines = traitsOf(text).filter(t => t.name !== name);
  if (i < 0) return text;
  const next = all.slice(i + 1).map(t => lines.findIndex(l => l.name === t.name)).find(at => at >= 0);
  lines.splice(next ?? lines.length, 0, all[i]);
  return lines.map(t => t.line).join('\n');
}
// The words on the form as their own sheet: what is left out this time keeps its line.
export function sheetToKeep(text, sheet, without) {
  let out = traitsOf(text).map(t => t.line).join('\n');
  for (const name of without) if (!traitsOf(out).some(t => t.name === name)) out = withTrait(out, sheet, name, false);
  return out;
}
export const LIKENESS = [['yes', n => `That’s ${n}`], ['close', () => 'Close'], ['no', n => `Not ${n}`]];

// made(): every picture and clip ([{ entry, index, render, file }], the newest first). watch(items, at): opens the viewer.
// brain(): the Brain in the top bar ({ id, name, vision, cloud } | null). voices(): a promise of your voices.
// form: what Create has (see app.js, "Who is in it?"). goTo(id): this page's address.
// confirmClick(button, words, go): asks on the button itself. final(): a delete can't be taken back (the DoD wipe is on).
// scaled(url): a picture at a size a Brain can take ({ dataUrl, width, height }); bring(url): the same, kept for Create.
export function createPeople({ api, stream, esc, toast, friendly, announce, confirmClick, final, readPhoto, scaled, bring, made, media, watch, brain, voices, hear, voicesPage, open: openPage, form, goTo, changed }) {
  const $ = id => document.getElementById(id), root = $('view-people'), box = $('whoBlock');
  let list = [], ready = false, asked = null, one = '', writing = null, offer = '';
  const here = () => root.classList.contains('active'), byId = id => list.find(p => p.id === id) || null;
  const face = (p, cls = '') => `<img class="pe-face ${cls}" src="/people/${esc(p.photos[0]?.file || '')}" alt="">`;
  const theirs = id => made().filter(it => peopleIn(it).some(p => p.id === id));

  async function load() {
    const r = await api('/api/people');
    list = r.people; ready = true;
    const w = form.who();
    if (w && !w.gone && !byId(w.id)) clear(); // (deleted in another window)
    draw();
    if (w && byId(w.id)) renew(byId(w.id)).catch(() => {});
  }
  const known = () => (ready ? Promise.resolve() : (asked ||= load().finally(() => { asked = null; })));
  const put = p => { const at = list.findIndex(x => x.id === p.id), was = list[at]; if (at >= 0) list[at] = p; else list.unshift(p); if (was) follow(was, p); draw(); changed(); return p; };
  const change = async (id, body) => put(await api(`/api/people/${id}`, { method: 'PATCH', body }));
  const fail = err => toast(friendly(err), true);

  // ---------- the page ----------
  function draw() {
    drawWho();
    if (!here()) return;
    const p = byId(one);
    $('peAll').hidden = Boolean(p);
    $('peOne').hidden = !p;
    $('peBack').hidden = !p;
    $('peNew').hidden = Boolean(p);
    $('peTitle').textContent = p ? p.name : 'People';
    if (p) return drawOne(p);
    $('peNone').hidden = !ready || list.length > 0;
    $('peList').innerHTML = list.map(x => {
      const n = theirs(x.id).length;
      return `<button type="button" class="pe-tile" data-person="${esc(x.id)}">${face(x)}<b>${esc(x.name)}</b><small>${n ? `${n} made` : 'Nothing made yet'}</small></button>`;
    }).join('');
  }
  let drawnFor = '';
  function drawOne(p) {
    const photos = p.photos.map((x, i) => `<figure class="pe-photo${i ? '' : ' main'}" data-photo="${esc(x.file)}"><img src="/people/${esc(x.file)}" alt="${i ? `Another photo of ${esc(p.name)}` : `${esc(p.name)}, the main photo`}">${i ? `<figcaption><button type="button" class="btn small" data-do="lead" title="Models that take one photo get this one">Make it the main photo</button><button type="button" class="btn small danger" data-do="drop">Remove</button></figcaption>` : ''}</figure>`).join('');
    if ($('pePhotos').innerHTML !== photos) $('pePhotos').innerHTML = photos;
    $('peMore').hidden = p.photos.length >= 4;
    if (drawnFor !== p.id || document.activeElement !== $('peName')) $('peName').value = p.name;
    if (drawnFor !== p.id || document.activeElement !== $('peSheet')) $('peSheet').value = p.sheet;
    drawnFor = p.id;
    $('pePicture').textContent = `Make a picture with ${p.name}`;
    $('peClip').textContent = `Make a clip with ${p.name}`;
    $('pePicture').hidden = !form.models('image').length;
    $('peClip').hidden = !form.models('video').length;
    $('peSpeak').textContent = `Make ${p.name} speak`;
    $('peSpeak').hidden = !form.speaker();
    drawVoice(p);
    drawOwnBrain();
    const items = theirs(p.id);
    $('peMadeHead').textContent = `Made with ${p.name}`;
    $('peMadeNone').hidden = items.length > 0;
    $('peMade').innerHTML = items.slice(0, 60).map((it, i) => `<button type="button" class="pe-made" data-at="${i}" title="Open it">${media(it.file)}${saidOf(it, p)}</button>`).join('');
    $('peInLibrary').hidden = items.length < 1;
  }
  const saidOf = (it, p) => { const is = peopleIn(it).find(x => x.id === p.id)?.likeness; return is ? `<small class="pe-like ${is}">${esc(LIKENESS.find(x => x[0] === is)[1](p.name))}</small>` : ''; };
  async function drawVoice(p) {
    const all = await voices().catch(() => []);
    if (one !== p.id) return;
    const gone = p.voice && !all.some(v => v.id === p.voice.id);
    const html = `<option value="">No voice yet</option>${gone ? `<option value="${esc(p.voice.id)}">${esc(p.voice.name)} (deleted)</option>` : ''}${all.map(v => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('')}`;
    if ($('peVoice').innerHTML !== html) $('peVoice').innerHTML = html;
    $('peVoice').value = p.voice?.id || '';
    $('peHear').hidden = !p.voice || gone;
    $('peVoiceSay').textContent = gone ? `The voice “${p.voice.name}” was deleted. Pick another one.` : all.length ? `Used with “Make ${p.name} speak”. In other clips the model makes up a voice.` : 'You have no voices yet.';
    $('peVoices').hidden = all.length > 0;
  }
  function drawOwnBrain() {
    const b = brain(), b1 = $('peWrite');
    b1.disabled = false;
    b1.textContent = writing ? '■ Stop' : byId(one)?.sheet ? '↻ Write it again from the photo' : 'Write it from the photo';
    $('peWriteSay').textContent = writing ? writing.say : !b || b.vision === false ? `${b ? `${b.name} can’t see pictures.` : 'No Brain is picked.'} Pick a Brain marked 👁 Sees pictures in the top bar, or write it yourself.`
      : b.cloud ? `${b.name} runs online: the photo is sent there to be described. To keep it on this computer, pick a Brain that runs here.` : byId(one)?.sheet ? '' : 'Left empty, it is written the first time you use them.';
    if (!writing) b1.disabled = !b || b.vision === false;
  }
  async function write(id = one) {
    if (writing) return writing.stop.abort();
    const { sheet: was, photos: [{ file: photo }] } = byId(id), run = writing = { id, stop: new AbortController(), say: 'Looking at the photo…' };
    let text = '', bad = '';
    const drawBrain = () => { drawOwnBrain(); drawWho(); };
    drawBrain();
    try {
      const { dataUrl } = await scaled(`/people/${photo}`);
      await stream(`/api/people/${id}/sheet`, { llmModel: brain()?.id, image: dataUrl }, ev => {
        if (ev.type === 'status') { run.say = ev.text; drawBrain(); }
        else if (ev.type === 'done') text = ev.text;
        else if (ev.type === 'error') bad = ev.message;
      }, run.stop.signal);
    } catch (err) { if (err.name !== 'AbortError') bad = friendly(err); }
    writing = null;
    if (text && byId(id)) {
      await change(id, { sheet: text, was, photo }).then(() => toast(was ? 'Written again' : 'Written. Change any line that isn’t right.', false, was ? { label: '↶ Undo', run: () => change(id, { sheet: was, was: text }).catch(fail) } : null), err => { load().catch(() => {}); fail(err); });
    } else if (bad) toast(bad, true);
    if (here() && one) drawOwnBrain();
    drawWho();
  }

  function open(id = '') {
    one = id;
    draw();
    known().then(() => { if (one && !byId(one)) { one = ''; goTo(''); } draw(); }, fail);
  }
  const show = id => { one = id; goTo(id); draw(); window.scrollTo({ top: 0 }); };
  root.addEventListener('click', async e => {
    const tile = e.target.closest('[data-person]'), photo = e.target.closest('[data-photo]')?.dataset.photo, act = e.target.closest('[data-do]')?.dataset.do, at = e.target.closest('[data-at]')?.dataset.at;
    if (tile) return show(tile.dataset.person);
    if (at) return watch(theirs(one).slice(0, 60), Number(at));
    if (!photo || !act) return;
    const id = one;
    if (act === 'drop') return confirmClick(e.target.closest('[data-do]'), 'Sure? It’s gone for good', () => api(`/api/people/${id}/photos/${photo}`, { method: 'DELETE' }).then(put).catch(fail));
    try { await change(id, { main: photo }); toast(`New pictures use this photo. Older ones keep theirs.${byId(id).sheet ? ` If ${byId(id).name} looks different in it, write what they look like again.` : ''}`); } catch (err) { fail(err); }
  });
  $('peBack').addEventListener('click', () => show(''));
  $('peNew').addEventListener('click', () => add());
  $('peFirst').addEventListener('click', () => add());
  $('peName').addEventListener('change', () => change(one, { name: $('peName').value }).catch(err => { $('peName').value = byId(one)?.name || ''; fail(err); }));
  $('peSheet').addEventListener('change', () => change(one, { sheet: $('peSheet').value }).catch(fail));
  $('peWrite').addEventListener('click', () => write());
  $('peVoice').addEventListener('change', e => { const o = e.target.selectedOptions[0]; change(one, { voice: o.value ? { id: o.value, name: o.textContent } : null }).catch(fail); });
  $('peHear').addEventListener('click', () => hear(byId(one).voice.id));
  $('peVoices').addEventListener('click', voicesPage);
  for (const [id, kind] of [['pePicture', 'image'], ['peClip', 'video']]) $(id).addEventListener('click', () => { const p = byId(one); openPage(); useIn(form.models(kind)[0], p, { alone: true }).catch(fail); });
  // Their photo starts the clip, and they say your line in their own voice.
  $('peSpeak').addEventListener('click', async () => {
    const p = byId(one), before = form.snapshot();
    openPage();
    try {
      await form.speak();
      if (!await pick(p, { quiet: true, photo: true })) return;
      toast(p.voice ? `Type what ${p.name} says. The clip starts from the photo.` : `Type what ${p.name} says, and pick a voice. The clip starts from the photo.`, false, { label: '↶ Undo', run: () => back(before) });
      form.toLine();
    } catch (err) { back(before); fail(err); }
  });
  $('peInLibrary').addEventListener('click', () => form.library(one));
  $('peMore').addEventListener('click', () => $('peMoreFile').click());
  $('peMoreFile').addEventListener('change', async e => {
    const f = e.target.files[0], id = one;
    e.target.value = '';
    if (f) try { put(await api(`/api/people/${id}/photos`, { method: 'POST', body: await asPhoto(f) })); } catch (err) { fail(err); }
  });
  async function remove(p) {
    try {
      const r = await api(`/api/people/${p.id}`, { method: 'DELETE' });
      list = list.filter(x => x.id !== p.id);
      if (form.who()?.id === p.id) clear();
      show('');
      changed();
      toast(`${r.kept ? `${p.name} is in Recently deleted for 30 days.` : `${p.name} is deleted.`} What you made with them stays, with the photo it was made from.`);
    } catch (err) { fail(err); }
  }
  $('peDelete').addEventListener('click', e => { const p = byId(one); if (final()) confirmClick(e.currentTarget, 'Sure? It’s gone for good', () => remove(p)); else remove(p); });

  // ---------- someone new ----------
  const dlg = $('peAdd');
  let from = null, then = null; // from, the photo: { send, url, sheet }; then(person): they were added
  async function asPhoto(file) {
    if (!file.type.startsWith('image/')) throw new Error('That file isn’t a picture.');
    const { dataUrl, width, height } = await readPhoto(file).catch(() => { throw new Error('That picture can’t be read.'); });
    return { dataUrl, width, height };
  }
  function drawAdd() {
    $('peAddPhoto').src = from?.url || '';
    $('peAddPhoto').hidden = !from;
    $('peAddAsk').hidden = Boolean(from);
    $('peAddOther').hidden = !from;
    $('peAddGo').disabled = !from || !$('peAddName').value.trim();
  }
  // picture: one there is already ({ send: what the server gets, url, sheet }).
  function add(picture = null, done = null) {
    from = picture; then = done;
    $('peAddName').value = '';
    $('peAddSay').textContent = '';
    drawAdd();
    dlg.showModal();
    (from ? $('peAddName') : $('peAddDrop')).focus();
  }
  async function take(file) {
    if (!file) return;
    $('peAddSay').textContent = '';
    try { const send = await asPhoto(file); from = { send, url: send.dataUrl }; } catch (err) { $('peAddSay').textContent = friendly(err); }
    drawAdd();
    if (from) $('peAddName').focus();
  }
  $('peAddDrop').addEventListener('click', () => $('peAddFile').click());
  $('peAddFile').addEventListener('change', e => { take(e.target.files[0]); e.target.value = ''; });
  dlg.addEventListener('dragover', e => { e.preventDefault(); $('peAddDrop').classList.add('over'); });
  dlg.addEventListener('dragleave', () => $('peAddDrop').classList.remove('over'));
  dlg.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); $('peAddDrop').classList.remove('over'); take([...e.dataTransfer.files].find(f => f.type.startsWith('image/'))); });
  dlg.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); e.stopPropagation(); take(f); } });
  $('peAddName').addEventListener('input', drawAdd);
  $('peAddCancel').addEventListener('click', () => dlg.close());
  $('peAddForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (!from || !$('peAddName').value.trim()) return;
    const was = from, next = then;
    $('peAddGo').disabled = true;
    try {
      const p = put(await api('/api/people', { method: 'POST', body: { name: $('peAddName').value, photo: was.send, sheet: was.sheet || '' } }));
      dlg.close();
      announce(`${p.name} is saved.`);
      if (next) return next(p);
      if (here()) return show(p.id);
      toast(`${p.name} is saved. You’ll find ${p.name} on Create, under “Who is in it?”.`, false, { label: `Open ${p.name}`, run: () => openPage(`people/${p.id}`) });
    } catch (err) { $('peAddSay').textContent = friendly(err); drawAdd(); }
  });
  // Keep this person: from a picture in the Library.
  const keep = it => add({ send: { render: it.file.file }, url: `/renders/${encodeURIComponent(it.file.file)}` });

  // ---------- Create: Who is in it? ----------
  // form.who: who was picked, { id, name, file: their picture as Create has it, also: their second one, photo: which of
  // their photos that is, without: [traits left out], mine: the picture was there already and shows them, gone: they are no
  // longer kept }. It counts only while that picture is in the slot that is for a person, so a photo you put there yourself
  // is never called by their name. (On a model that animates a picture it may be that picture: the clip then starts from it.)
  const slot = () => { const at = form.slot(); return at < 0 && form.first() ? 0 : at; };
  const now = () => { const w = form.who(), at = w ? slot() : -1; return w && at >= 0 && form.pictures()[at]?.file === w.file ? w : null; };
  let turn = 0; // (a picture that is being fetched for someone who was let go of meanwhile isn't put there)
  const back = before => { turn++; offer = ''; form.restore(before); drawWho(); };
  const undo = before => ({ label: '↶ Undo', run: () => back(before) });
  function drawWho() {
    const m = form.model(), at = form.slot(), on = now(), w = form.who(), shown = ready && Boolean(m) && (list.length > 0 || at >= 0 || Boolean(on));
    box.hidden = !shown;
    $('sheetKeep').hidden = true;
    form.drawn(Boolean(on));
    if (!shown) return;
    const wanted = offer ? byId(offer) : !on && w && at < 0 && form.pictures().some(x => x?.file === w.file) ? byId(w.id) : null, p = on && byId(on.id);
    const gone = on && !p ? `<button type="button" class="who-face" data-who="gone" aria-pressed="true" title="You deleted ${esc(on.name)}. This prompt still uses the photo. Click to take it out"><img class="pe-face" src="/images/${esc(on.file)}" alt=""><span>${esc(on.name)} (deleted)</span></button>` : '';
    const html = `${list.length || gone ? `<button type="button" class="who-face none" data-who="" title="Nobody you keep: your idea says who is there" aria-pressed="${!on && !wanted}"><i aria-hidden="true">–</i><span>As in my idea</span></button>` : ''}${gone}${list.map(x => `<button type="button" class="who-face" data-who="${esc(x.id)}" aria-pressed="${x.id === (wanted || on)?.id}" title="${esc(x.name)}">${face(x)}<span>${esc(x.name)}</span></button>`).join('')}<button type="button" class="who-face none" data-who="+" title="Keep someone, to bring back in every picture"><i aria-hidden="true">＋</i><span>New person</span></button>`;
    if ($('whoFaces').innerHTML !== html) {
      const had = document.activeElement?.dataset?.who;
      $('whoFaces').innerHTML = html;
      if (had !== undefined) $('whoFaces').querySelector(`[data-who="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
    }
    const can = wanted ? [form.models(m.kind)[0], form.models(m.kind === 'video' ? 'image' : 'video')[0]].filter(Boolean) : [];
    $('whoOffer').hidden = !wanted;
    if (wanted) $('whoOffer').innerHTML = `<p>${esc(wanted.name)} can’t be added to ${esc(m.name)}. ${can.length ? `To bring ${esc(wanted.name)} back, make:` : 'Add Krea 2 Character or MiniMax H3 Reference on the Models page.'}</p>${can.map(x => `<button type="button" class="btn small" data-use="${esc(x.id)}">${x.kind === 'video' ? 'A clip' : 'A picture'} with ${esc(x.name)}</button>`).join('')}`;
    // A photo that is nobody's yet, on a model that keeps a person.
    const loose = !on && at >= 0 ? form.pictures()[at] : null;
    $('whoKeep').hidden = !loose?.file;
    const ours = p && at >= 0 && !form.byHand(), traits = ours ? traitsOf(p.sheet) : []; // (only where the sheet goes along)
    $('whoDiffer').hidden = !traits.length;
    if (traits.length) {
      $('whoDifferHead').textContent = on.without.length ? `Different this time: ${on.without.join(', ')}` : `Change ${p.name} for this ${m.kind === 'video' ? 'clip' : 'picture'}`;
      const chips = traits.map(t => `<button type="button" class="chip-btn" data-trait="${esc(t.name)}" aria-pressed="${on.without.includes(t.name)}" title="${esc(t.line)}">${esc(t.name)}</button>`).join('');
      if ($('whoTraits').innerHTML !== chips) $('whoTraits').innerHTML = chips;
      $('whoDifferSay').textContent = on.without.length ? `Left out until you click it again. Say how it is now in Your idea, like “short grey hair”. What you saved for ${p.name} stays as it is.` : `Pick what ${p.name} should not keep here, like the hair or the age.`;
    }
    // Your idea says something about the hair, and so does their sheet: the prompt would say both.
    const said = ours ? Object.keys(SAYS).filter(name => SAYS[name].test(form.idea()) && !on.without.includes(name)) : [], clash = said.find(name => traits.some(t => t.name === name)), unwritten = said.length && !p.sheet;
    $('whoMention').hidden = !clash && !unwritten;
    if (clash || unwritten) {
      const b = $('whoMentionBtn'), busy = writing?.id === p.id, what = (clash || said[0]).toLowerCase();
      $('whoMentionSay').textContent = clash ? `You mention ${what}. Different from ${p.name}’s own this time?` : busy ? writing.say : `You mention ${what}. To change that for once, the app first needs to know what ${p.name} looks like.`;
      b.textContent = clash ? `Leave out ${p.name}’s own ${what}` : 'Write it now';
      b.dataset.leave = clash || '';
      b.hidden = !clash && (busy || !brain() || brain().vision === false);
    }
    $('whoCloud').hidden = !ours || !brain()?.cloud;
    if (ours && brain()?.cloud) $('whoCloud').textContent = `${brain().name} runs online: the photo goes there when it writes.`;
    // What you corrected in the sheet on Create can be theirs from now on.
    if (ours && form.sheet().trim() && sheetToKeep(form.sheet(), p.sheet, on.without) !== traits.map(t => t.line).join('\n')) { $('sheetKeep').hidden = false; $('sheetKeep').textContent = `Save for ${p.name}`; }
  }
  // Takes someone off the form: their pictures, and what they look like. A picture of yours that shows them stays.
  function clear() {
    const w = form.who();
    turn++;
    if (!w) return;
    if (!w.mine || form.slot() >= 0) form.pictures().forEach((x, i) => { if (x?.file && [w.file, w.also].includes(x.file)) form.put(i, null); });
    form.setWho(null, '');
  }
  // Puts someone on the form: their photo in the slot for a person, their sheet under it, a second photo where the workflow
  // asks for one, and their voice for what is said (none when they have none). What was there can be put back.
  // photo: a clip starts from their photo also when there is a picture already; without it, that picture is where they are.
  const pick = (p, how) => form.arrives(bringIn(p, how || {}));
  async function bringIn(p, { quiet = false, photo = false }) {
    const at = slot();
    if (at < 0) { offer = p.id; drawWho(); return false; }
    offer = '';
    const mine = ++turn, before = form.snapshot(), was = form.who(), starts = form.slot() < 0;
    if (starts && !photo && form.pictures()[0] && (was?.mine || form.pictures()[0].file !== was?.file)) {
      const [there] = await Promise.all([form.stored(), voices().catch(() => {})]);
      if (mine !== turn || !there) return false;
      form.setWho({ id: p.id, name: p.name, file: there.file, without: [], mine: true });
      form.setVoice(p.voice?.id || '');
      drawWho();
      if (!quiet) toast(`The clip starts from your picture, with ${p.name} in it`, false, { label: `Start from the photo of ${p.name}`, run: () => pick(p, { photo: true }).catch(fail) });
      return true;
    }
    const [files] = await Promise.all([Promise.all(p.photos.slice(0, 2).map(x => bring(`/people/${x.file}`))), voices().catch(() => {})]);
    if (mine !== turn || slot() !== at) return false;
    form.put(at, files[0]);
    form.role();
    const more = form.another();
    if (more >= 0) form.put(more, files[1] || null);
    form.setWho({ id: p.id, name: p.name, file: files[0].file, also: more >= 0 ? files[1]?.file || null : null, photo: p.photos[0].file, without: [] }, p.sheet);
    form.setVoice(p.voice?.id || '');
    drawWho();
    if (!quiet) toast(starts ? `The clip starts from the photo of ${p.name}` : `${p.name} is in it`, false, undo(before));
    return true;
  }
  // Someone on the form got another main photo: the next picture uses that one.
  async function renew(p) {
    const w = form.who(), lead = p.photos[0].file;
    if (!w || w.id !== p.id || w.mine || w.gone || !w.photo || w.photo === lead) return;
    const at = form.pictures().findIndex(x => x?.file === w.file);
    if (at < 0) return;
    const mine = ++turn, text = form.sheet(), pic = await form.arrives(bring(`/people/${lead}`));
    if (mine !== turn || form.pictures()[at]?.file !== w.file) return;
    form.put(at, pic);
    form.setWho({ ...w, file: pic.file, photo: lead }, text);
    drawWho();
  }
  // What was changed on their page goes for the form too, unless you changed the words there.
  function follow(was, p) {
    const w = form.who();
    if (w?.id !== p.id) return;
    if (was.sheet !== p.sheet && !w.mine && form.sheet().trim() === sheetWithout(was.sheet, w.without).trim()) form.setWho(w, sheetWithout(p.sheet, w.without));
    if (w.name !== p.name) form.setWho({ ...w, name: p.name });
    if ((was.voice?.id || '') !== (p.voice?.id || '') && form.voice() === (was.voice?.id || '')) form.setVoice(p.voice?.id || '');
    renew(p).catch(() => {});
  }
  // On a model that can't keep a person: switches to one that can, and keeps the picture that was there as the place.
  // alone: from their own page, where no picture was on screen to put them in.
  const useIn = (model, p, how) => form.arrives(switchTo(model, p, how || {}));
  async function switchTo(model, p, { alone = false }) {
    const before = form.snapshot();
    offer = '';
    try {
      const moved = await form.use(model, alone);
      if (!await pick(p, { quiet: true })) return;
      toast(`${model.name} is picked, with ${p.name}${moved === 'place' ? ' in your picture' : moved === 'out' ? '. Your other picture was taken out' : ''}`, false, undo(before));
    } catch (err) { back(before); throw err; }
  }
  // A picture of someone was put on the form, to animate it or to use again: they are in it.
  async function inPicture(who) {
    await Promise.all([known(), voices()].map(x => x.catch(() => {})));
    const p = byId(who.id), there = form.pictures()[slot()];
    if (!p || !there?.file) return null;
    turn++;
    form.setWho({ id: p.id, name: p.name, file: there.file, without: [], mine: true }, form.slot() >= 0 ? p.sheet : undefined);
    form.setVoice(p.voice?.id || '');
    drawWho();
    return p;
  }
  function nobody() {
    const before = form.snapshot(), w = form.who();
    offer = '';
    clear();
    drawWho();
    if (w) toast(`${w.name} is out`, false, undo(before));
  }
  box.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.who === '+') return add(null, p => pick(p).catch(fail));
    if (b.dataset.who === '' || b.dataset.who === 'gone') return nobody();
    if (b.dataset.who) return now()?.id === b.dataset.who ? nobody() : pick(byId(b.dataset.who)).catch(fail);
    if (b.dataset.use) { const p = byId(offer || form.who()?.id); return useIn(form.models().find(m => m.id === b.dataset.use), p).catch(fail); }
    if (b.dataset.trait) {
      const w = now(), t = b.dataset.trait, out = !w.without.includes(t);
      form.setWho({ ...w, without: out ? [...w.without, t] : w.without.filter(x => x !== t) }, withTrait(form.sheet(), byId(w.id).sheet, t, out));
      return drawWho();
    }
    if (b.id === 'whoMentionBtn') {
      const w = now(), t = b.dataset.leave;
      if (!t) return write(w.id);
      form.setWho({ ...w, without: [...w.without, t] }, withTrait(form.sheet(), byId(w.id).sheet, t, true));
      return drawWho();
    }
    if (b.id === 'whoKeepBtn') {
      const x = form.pictures()[form.slot()];
      return add({ send: { image: x.file }, url: `/images/${x.file}`, sheet: form.sheet() }, p => { form.setWho({ id: p.id, name: p.name, file: x.file, photo: p.photos[0].file, without: [] }); drawWho(); toast(`${p.name} is saved`); });
    }
  });

  $('sheetKeep').addEventListener('click', () => {
    const w = now(), p = w && byId(w.id);
    if (!p) return;
    const was = p.sheet, sheet = sheetToKeep(form.sheet(), was, w.without);
    change(p.id, { sheet, was }).then(() => toast(`Saved for ${p.name}`, false, { label: '↶ Undo', run: () => change(p.id, { sheet: was, was: sheet }).catch(fail) }), fail);
  });

  // ---------- the viewer: is it them? ----------
  // beside: the photo that stands beside the picture now.
  const likeHtml = (it, beside = '') => peopleIn(it).map(x => ({ ...x, name: nameOf(x) })).map(p => {
    const is = p.likeness, shown = beside === p.photo;
    return `<div class="lb-who" role="group" aria-label="Is it ${esc(p.name)}?"><button type="button" class="lb-who-photo" data-lb-face="${esc(p.photo)}" title="Show the photo beside it"><img src="/images/${esc(p.photo)}" alt="The photo of ${esc(p.name)}"></button><span class="lb-rate-q">Is it ${esc(p.name)}? <button type="button" class="link-btn" data-lb-face="${esc(p.photo)}" aria-pressed="${shown}">${shown ? 'Hide the photo' : 'Compare with the photo'}</button></span>${LIKENESS.map(([v, say]) => `<button type="button" class="chip-btn" data-lb-like="${v}" data-of="${p.key}" aria-pressed="${is === v}">${esc(say(p.name))}</button>`).join('')}${is === 'no' || is === 'close' ? `<p class="hint"><button type="button" class="btn small" data-lb-retry>Try again</button> Every try differs.${byId(p.id) ? ` Still not ${esc(p.name)}? <button type="button" class="link-btn" data-lb-person="${esc(p.id)}">Use another photo</button>: sharp, in even light, looking at the camera.` : ''}</p>` : ''}</div>`;
  }).join('');

  // Who a saved prompt was made with, for the form it is opened in (gone: you don't keep them any more).
  const whoIn = entry => {
    const was = entry.person, p = was && byId(was.id);
    if (!was) return null;
    const own = [entry.imageFile, ...(entry.images || [])].includes(was.photo), it = own ? { file: was.photo } : { file: entry.imageFile, mine: true };
    if (!p) return { id: was.id, name: was.name, ...it, without: [], gone: true };
    const had = traitsOf(entry.characterSheet).map(t => t.name);
    return { id: p.id, name: p.name, ...it, without: entry.characterSheet !== undefined ? traitsOf(p.sheet).map(t => t.name).filter(n => !had.includes(n)) : [] };
  };
  const withVoice = id => list.filter(p => p.voice?.id === id).map(p => p.name).join(' and ');
  const nameOf = p => byId(p.id)?.name || p.name;
  const namesIn = it => peopleIn(it).map(nameOf).join(' and ');

  // For an order: who is in it; null when you said nobody is in a picture that was made with someone.
  const says = () => { const w = now(); return w ? { person: { id: w.id }, ...(w.without.length && !form.sheet().trim() && form.slot() >= 0 ? { characterSheet: '' } : {}) } : slot() >= 0 && form.pictures()[0]?.source ? { person: null } : {}; };

  return {
    says, from: whoIn, nameOf, namesIn, withVoice, reload: load,
    open, load: known, draw, drawWho, add, keep, now, inPicture, likeHtml, byId, list: () => list, offer: () => offer, close: () => { writing?.stop.abort(); },
    // (a sheet a Brain just wrote while a prompt was made is theirs on the server too)
    wrote: () => load().catch(() => {}),
  };
}
