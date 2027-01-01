// A story: from a script, or an idea, to scenes with pictures, clips and a film (public/story.js). Nothing here knows the
// page or the server; both use it, and the tests do.
//
// A story is { id, title, script, read, shape, look, long, teller, cast, places, scenes, music, film, put, folder, models }:
//   read     the script as it was when the scenes were made of it
//   long     how many seconds you want it to be (0: as long as it takes)
//   teller   { id, name }: the voice of whoever tells it and is never seen, or null
//   cast     [{ id, name, looks, wears, person, voice }]: who is in it. person: someone you keep on People, or null (then looks,
//            the words, is all there is). wears: the same in every scene. voice: for this story; null: the one that person has.
//   places   [{ id, name, looks, still }]: still { render, file }, the picture every scene there goes by, or null
//   scenes   [{ id, see, shot, moves, place, who, says, seconds, still, clip }]: what is in the picture, how close, what happens in
//            it, where and who (ids, or null), says { text, by, over } or null (by: in the cast, or null for the teller; over: heard and not
//            seen saying it), and the picture and clip you picked, { render, file } or null
//   music    one of Your sounds that plays under it, or null
//   film     the id of the film it was opened as in the Video editor, or null
//   put      { [scene]: { render, file, sound, end } }: what of each scene went into that film
//   folder   the Library folder what is made for it goes into, or null
//   models   { still, person, place, clip }: only what you chose yourself; the app picks the others
// What was made for it carries a note of its own in the Library (entry.story: { id, scene, what }), so nothing that was
// made is lost when the page closes, and what is listed here is only what you picked.
export const MOST_SCENES = 60, MOST_CAST = 20, MOST_PLACES = 30, MOST_SCRIPT = 40_000, MOST_WORDS = 2000, MOST_LINE = 600;
export const SHORTEST_SCENE = 1, LONGEST_SCENE = 20;
export const WHAT = ['place', 'still', 'clip'];
export const SHOTS = { wide: 'Wide', medium: 'Medium', close: 'Close-up', detail: 'Detail' };
const SHOT_WORDS = { wide: 'Wide shot, the whole place in view', medium: 'Medium shot, from the waist up', close: 'Close-up', detail: 'Extreme close-up of a detail' };
// (Seconds: a longer line is cut at a full stop, so each part gets a picture of its own. What a voice tells sooner than what
// somebody is seen saying.)
const LONGEST_SAID = 10, LONGEST_TOLD = 6;
const PAUSE = 0.6; // (after a line, before the next scene)

const squash = s => String(s ?? '').replace(/\s+/g, ' ').trim();

// ---------- how long it is ----------
// How many seconds somebody needs to say this, until it has been said: about 14 letters a second, or 5 signs in Chinese,
// Japanese and Korean, where one is a syllable or more; and a breath at every full stop.
export function sayingFor(text) {
  const s = squash(text);
  if (!s) return 0;
  const signs = (s.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  return Math.round(((s.length - signs) / 14 + signs / 5 + (s.match(/[.!?…。！？]/g) || []).length * 0.25) * 10) / 10;
}
// A scene is as long as you say, and never shorter than what is said in it. spoken: how long that took, once it was said.
export const secondsOf = (scene, spoken = 0) => Math.max(scene.seconds, scene.says?.text ? Math.round(((spoken || sayingFor(scene.says.text)) + PAUSE) * 10) / 10 : 0);
export const lengthOf = (story, spokenIn = () => 0) => story.scenes.reduce((n, s) => n + secondsOf(s, spokenIn(s)), 0);

// ---------- what is said in a script ----------
// Words that stand before a colon, or alone in capitals, and are nobody's name.
const NOBODY = /^(?:int|ext|i\/e|scene|shot|cut|fade|dissolve|smash|match|close|wide|angle|title|titles|super|text|caption|music|sfx|fx|sound|sounds|audio|video|visual|visuals|picture|image|action|setting|location|place|where|time|day|night|length|duration|note|notes|camera|b-?roll|broll|montage|audience|target|goal|tone|mood|message|brand|price|offer|duration|we see|we hear|on[- ]screen|screen|text on screen|link|website|https?|www|tagline|slogan|headline|subtitle|hashtags?|end|the end|part|act|hook|intro|outro|cta|call to action|logo|look|style|format|client|product|draft|script|storyboard|idea|szene|ort|zeit|musik|ton|bild|titel|schnitt|scène|lieu|musique|plan|image|titre|escena|lugar|música|imagen|título|plano|scena|luogo|musica|immagine|cena|scène \d+|imagem)\b/iu;
const TELLER = /^(?:v\.?\s?o\.?|voice[- ]?over|voiceover|narrator|narration|announcer|storyteller|off|sprecher(?:in)?|erzähler(?:in)?|aus dem off|voix[- ]off|narrateur|narratrice|narrador[a]?|voz en off|voce fuori campo|narratore|narratrice|verteller|berättare|fortæller|forteller|kertoja|lektor|diktor|диктор|рассказчик|anlatıcı)$/iu;
const UNSEEN = /\((?:[^)]*\b)?(?:v\.?\s?o\.?|o\.?\s?s\.?|off|voice[- ]?over|off[- ]?screen)\b[^)]*\)/iu;
const QUOTES = /[“„«»"「『]([^“”„«»"「」『』\n]{2,600})[”“»«"」』]/gu;
const bare = s => squash(s).replace(/^[“„«»"「『]+|[”“»«"」』]+$/gu, '').trim();
const isName = s => { const name = squash(s.replace(/\([^)]*\)/g, '')); return name.length > 0 && name.length <= 40 && name.split(' ').length <= 4 && /^\p{L}/u.test(name) && !NOBODY.test(name) && !/[.!?,;]/.test(name.replace(/\b(?:v\.?o|o\.?s|mr|mrs|ms|dr|st)\./giu, '')); };
const who = s => { const name = squash(s.replace(/\([^)]*\)/g, '')); return { by: TELLER.test(name) ? '' : name, over: TELLER.test(name) || UNSEEN.test(s) }; };

// Every spoken line of a script, word for word, in order: [{ from, to, by, over, text }]; from and to: where it stands. by: the
// name that is written there ('' for a voice that is only heard; null: the script doesn't say who).
export function linesOf(script) {
  const s = String(script ?? ''), rows = [], found = [];
  for (let at = 0; at <= s.length;) { const end = s.indexOf('\n', at), to = end < 0 ? s.length : end; rows.push({ at, to, text: s.slice(at, to) }); at = to + 1; }
  const capitals = t => /\p{Lu}/u.test(t) && t === t.toUpperCase();
  const label = t => /^\s*(?:[-–—•*]\s*)?(?:\*\*|__)?([^:：\n]{1,60}?)(?:\*\*|__)?\s*[:：]/u.exec(t)?.[1], labels = rows.map(r => squash(label(r.text) || '').toLowerCase());
  const often = name => labels.filter(l => l === squash(name).toLowerCase()).length > 1, film = labels.some(l => /^(?:video|visuals?|picture)$/.test(l));
  // (A heading has a colon too, “Kitchen: early morning”. Somebody who speaks has a name in capitals, or comes back, or says a whole sentence or a lot.)
  const speaks = (name, said, under) => capitals(name) || often(name) || (!said && !/^\p{Ll}/u.test(under)) || said.length > 60 || /[.!?…。！？”"»]\s*$/u.test(said);
  const taken = [];
  const put = (from, to, said, name) => { const text = bare(said.replace(/\([^)]{0,80}\)/g, ' ')); if (!text) return; found.push({ from, to, ...name, text }); taken.push([from, to]); };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], t = row.text.trim();
    // NAME: what they say
    const colon = /^\s*(?:[-–—•*]\s*)?(?:\*\*|__)?([^:：\n]{1,60}?)(?:\*\*|__)?\s*[:：]\s*(?:\*\*|__)?(.*)$/u.exec(row.text);
    // (A script in two columns: what is heard stands after AUDIO.)
    if (colon && film && /^(?:audio|sound|voice)$/i.test(colon[1].trim()) && colon[2].trim() && !/^\W*(?:sfx|fx|music|sound|ambien|silence|nothing|none)/i.test(colon[2])) {
      const own = /^\s*([^:：]{1,40}?)\s*[:：]\s*(.+)$/u.exec(colon[2]), named = own && isName(own[1]);
      put(row.at, row.to, named ? own[2] : colon[2], named ? who(own[1]) : { by: '', over: true });
      continue;
    }
    if (colon && isName(colon[1]) && speaks(colon[1], colon[2].trim(), rows[i + 1]?.text.trim() || '')) {
      let said = colon[2], to = row.to;
      if (!said.trim()) while (rows[i + 1]?.text.trim() && !/[:：]/.test(rows[i + 1].text)) { i++; said += ` ${rows[i].text}`; to = rows[i].to; }
      put(row.at, to, said, who(colon[1]));
      continue;
    }
    // A name in capitals on a line of its own, and under it what they say, until an empty line.
    if (t && capitals(t) && isName(t) && rows[i + 1]?.text.trim() && !capitals(rows[i + 1].text.trim())) {
      let said = '', to = row.to;
      while (rows[i + 1]?.text.trim()) { i++; said += ` ${rows[i].text}`; to = rows[i].to; }
      put(row.at, to, said, who(t));
    }
  }
  // “What somebody says”, in between the rest: with the marks of a sentence, or after a word for saying it. (Not the name of
  // a café between quotes.)
  for (const m of s.matchAll(QUOTES)) {
    const from = m.index, to = from + m[0].length;
    if (taken.some(([a, b]) => from < b && to > a)) continue;
    const before = s.slice(Math.max(0, from - 40), from);
    if (!/[.!?…,。！？]$/u.test(m[1].trim()) && !/(?:\bsa(?:ys|id|ying)|\basks?|\basked|\bwhispers?|\bshouts?|\bcalls?|\breplies|\banswers?|\bsagt|\bfragt|\bdit|\bdice|[:：,])\s*$/iu.test(before)) continue;
    put(from, to, m[1], { by: null, over: false });
  }
  return found.sort((a, b) => a.from - b.from).flatMap(cutLong);
}
// Where words can be cut: after a full stop, after a comma, between words, and (Chinese, Japanese) between signs. Not at the dot
// or the comma in a number, an address, an initial or a title (3.50, www.bread.com, Dr. May).
const STOPS = /[.!?…]+["”’)»]*(?=\s)\s*|[。！？]+["”’)」』]*\s*/gu, COMMAS = /[,;:](?=\s)\s*|\s–\s+|—\s*|[，、；：]\s*/gu, SPACES = /\s+/gu, SIGNS = /[\u3040-\u30ff\u3400-\u9fff]/gu;
const TITLE = /(?:^|[\s(“"„«])(?:mr|mrs|ms|dr|prof|st|sr|sra|jr|mme|mlle|vs|nr|approx|e\.g|i\.e|z\.b|bzw|u\.a)\.$/iu, INITIAL = /(?:^|[\s.(“"„«])(?!I\.)\p{Lu}\.$/u;
const cutsIn = (text, marks) => [...text.matchAll(marks)].filter(m => m[0][0] !== '.' || m[0][1] === '.' || !(TITLE.test(text.slice(0, m.index + 1)) || INITIAL.test(text.slice(0, m.index + 1)))).map(m => m.index + m[0].length).filter(at => at < text.length);
const pieces = marks => text => [0, ...cutsIn(text, marks)].map((a, i, all) => text.slice(a, all[i + 1]));
// A line that takes too long for one scene, cut after full stops into parts that fit. (Every word of it stays.)
function cutLong(line) {
  const most = line.over ? LONGEST_TOLD : LONGEST_SAID;
  if (sayingFor(line.text) <= most && line.text.length <= MOST_LINE) return [line];
  // At a full stop where there is one; else after a comma, else between words, else (Chinese, Japanese) between signs.
  const fits = t => sayingFor(t) <= most && t.length <= MOST_LINE;
  const cut = (text, [by, ...rest]) => {
    const parts = [];
    for (const s of by(text)) {
      if (parts.length && fits(parts.at(-1) + s)) parts[parts.length - 1] += s;
      else if (fits(s) || !rest.length) parts.push(s);
      else parts.push(...cut(s, rest));
    }
    return parts;
  };
  return cut(line.text, [pieces(STOPS), pieces(COMMAS), pieces(SPACES), text => text.match(/[^]{1,20}/gu) || [text]]).map(text => text.trim()).filter(Boolean).map(text => ({ ...line, text }));
}

// The script in parts a Brain can keep in mind, cut at empty lines (else at line ends), each with its spoken lines marked:
// [{ text, lines: [{ n, by, over, text }], to }]; to: how far in the script it goes.
export function partsOf(script, most = 2400) {
  const s = String(script ?? '').trim(), lines = linesOf(s), parts = [];
  // What is written for the Brain: every spoken line as [L3: NAME says “…”], once, where it stood.
  const some = []; let at = 0, n = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], same = []; while (i < lines.length && lines[i].from === l.from) same.push(lines[i++]); i--;
    if (l.from > at) some.push({ text: s.slice(at, l.from), at });
    for (const x of same) { n++; some.push({ to: x === same.at(-1) ? l.to : l.from, text: `[L${n}: ${x.by === null ? '' : x.by ? `${x.by} says ` : 'a voice that is only heard says '}“${x.text}”]\n`, line: { n, by: x.by, over: x.over, text: x.text } }); }
    at = Math.max(at, l.to);
  }
  if (at < s.length) some.push({ text: s.slice(at), at });
  let now = { text: '', lines: [], to: 0 };
  const next = () => { if (now.text.trim()) parts.push({ text: now.text.trim(), lines: now.lines, to: now.to }); now = { text: '', lines: [], to: now.to }; };
  for (const p of some) {
    let from = p.at;
    if (p.line) { if (now.text.length + p.text.length > most) next(); now.text += p.text; now.lines.push(p.line); now.to = p.to; continue; }
    for (const para of p.text.split(/(?<=\n\s*\n)|(?<=\n)(?=\s*(?:INT|EXT|Scene|SCENE)\b)/u)) {
      for (let rest = para; rest;) { // (an endless paragraph is cut too)
        if (now.text && now.text.length + rest.length > most) next();
        const cut = rest.length <= most ? rest.length : Math.max(rest.lastIndexOf('. ', most) + 1, rest.lastIndexOf('\n', most) + 1) || most;
        now.text += rest.slice(0, cut); rest = rest.slice(cut); from += cut; now.to = from;
      }
    }
  }
  next();
  return parts;
}

// ---------- what a Brain answers ----------
// The JSON in an answer, however it was wrapped.
export function jsonIn(text) {
  const s = String(text ?? '').replace(/```(?:json)?/gi, ''), from = s.indexOf('{'), to = s.lastIndexOf('}');
  if (from < 0 || to <= from) throw new Error('The answer has no JSON in it.');
  const inner = s.slice(from, to + 1);
  try { return JSON.parse(inner); } catch { /* the usual slips: a comma too many, curly quotes around names */ }
  return JSON.parse(inner.replace(/,(\s*[}\]])/g, '$1').replace(/([{,]\s*)[“”]([^“”"]+)[“”](\s*:)/g, '$1"$2"$3'));
}
const nameKey = s => squash(s).toLowerCase().replace(/^(?:the|a|an|der|die|das|le|la|el)\s+/u, '');

// A Brain's answer for one part, made into scenes. story: what is there already ({ cast, places }); a name that is known is the
// same person or place. Every spoken line of the part comes back exactly once, as it was written, whatever the Brain did.
// newId(): a fresh id. Returns { title, look, cast, places, scenes }: cast and places with the new ones added.
export function scenesFrom(answer, lines, story, newId) {
  const list = Array.isArray(answer?.scenes) ? answer.scenes.filter(x => x && typeof x === 'object') : [];
  if (!list.length) throw new Error('The answer has no scenes in it.');
  const words = (v, most = MOST_WORDS) => (typeof v === 'string' ? v.trim().slice(0, most) : '');
  const cast = story.cast.slice(), places = story.places.slice();
  const find = (all, name) => { const k = nameKey(name); return k ? all.find(x => nameKey(x.name) === k) || all.find(x => nameKey(x.name).split(' ')[0] === k.split(' ')[0] && (k.includes(' ') !== nameKey(x.name).includes(' '))) : null; };
  const role = (name, looks = '') => {
    if (!squash(name) || /^(?:nobody|no one|none|null|-|narrator|voice ?over|teller)$/i.test(squash(name))) return null;
    let c = find(cast, name);
    if (!c && cast.length < MOST_CAST) cast.push(c = { id: newId(), name: squash(name).slice(0, 60), looks: words(looks, 600), wears: '', person: null, voice: null });
    else if (c && !c.looks && !c.person && words(looks)) cast[cast.indexOf(c)] = c = { ...c, looks: words(looks, 600) };
    return c?.id || null;
  };
  const there = (name, looks = '') => {
    if (!squash(name) || /^(?:none|null|-)$/i.test(squash(name))) return null;
    let p = find(places, name);
    if (!p && places.length < MOST_PLACES) places.push(p = { id: newId(), name: squash(name).slice(0, 60), looks: words(looks, 600), still: null });
    else if (p && !p.looks && words(looks)) places[places.indexOf(p)] = p = { ...p, looks: words(looks, 600) };
    return p?.id || null;
  };
  for (const c of Array.isArray(answer.cast) ? answer.cast : []) {
    const who = role(c?.name, c?.looks), at = cast.findIndex(x => x.id === who);
    if (at >= 0 && !cast[at].wears && words(c?.wears)) cast[at] = { ...cast[at], wears: words(c.wears, 300) };
  }
  for (const p of Array.isArray(answer.places) ? answer.places : []) there(p?.name, p?.looks);
  const byNumber = new Map(lines.map(l => [l.n, l])), used = new Set(), scenes = [];
  const number = v => Number(/\d+/.exec(String(v ?? ''))?.[0]);
  const saying = (l, whoId) => ({ text: l.text, by: l.by === null ? whoId : l.by === '' ? null : role(l.by), over: l.over || (l.by === null && !whoId) });
  for (const x of list) {
    const person = role(x.who);
    const scene = { id: newId(), see: words(x.see), shot: Object.hasOwn(SHOTS, x.shot) ? x.shot : '', moves: words(x.moves), place: there(x.place), who: person, says: null, seconds: Math.min(LONGEST_SCENE, Math.max(SHORTEST_SCENE, Math.round(Number.parseFloat(x.seconds) || 4))), still: null, clip: null };
    const mine = [...new Set([x.line, ...(Array.isArray(x.lines) ? x.lines : [])].flat().map(number))].filter(n => byNumber.has(n) && !used.has(n)).sort((a, b) => a - b);
    for (const n of mine) used.add(n);
    // A line the Brain wrote itself counts only where the script has none to say.
    if (!lines.length && x.says && typeof x.says === 'object' && squash(x.says.text)) {
      const over = x.says.over === true || !role(x.says.by);
      scene.says = { text: squash(bare(x.says.text)).slice(0, MOST_LINE), by: role(x.says.by), over };
    }
    if (!scene.see && !scene.moves && !mine.length && !scene.says) continue;
    if (!mine.length) { scenes.push(scene); continue; }
    // One person speaks in a scene: each line gets its own, in the same place.
    mine.forEach((n, i) => {
      const l = byNumber.get(n), says = saying(l, person), one = i ? { ...scene, id: newId() } : scene;
      scenes.push({ ...one, says, who: says.by && !says.over ? says.by : one.who, n });
    });
  }
  if (!scenes.length && !lines.length) throw new Error('The scenes are empty.');
  // The lines come in the order of the script, whatever order the Brain gave.
  const at = scenes.flatMap((s, i) => (s.n ? [i] : [])), sorted = at.map(i => scenes[i]).sort((a, b) => a.n - b.n);
  at.forEach((i, k) => { scenes[i] = sorted[k]; });
  // A line it left out goes where it stood in the script.
  for (const l of lines) {
    if (used.has(l.n)) continue;
    const after = scenes.findLastIndex(s => s.n < l.n), near = scenes[Math.max(0, after)];
    const says = saying(l, near?.who || null);
    scenes.splice(after + 1, 0, { id: newId(), see: near?.see || '', shot: near?.shot || '', moves: '', place: near?.place || null, who: says.by && !says.over ? says.by : near?.who || null, says, seconds: 3, still: null, clip: null, n: l.n });
  }
  return { title: squash(answer.title).slice(0, 120), look: words(answer.look, 300), cast, places, scenes: scenes.map(({ n, ...s }) => s) }; // eslint-disable-line no-unused-vars
}

// ---------- what is asked for ----------
const sentence = s => { const t = squash(s); return t && !/[.!?…。！？]$/u.test(t) ? `${t}.` : t; };
export const castOf = (story, id) => story.cast.find(c => c.id === id) || null;
export const placeOf = (story, id) => story.places.find(p => p.id === id) || null;
// The words for a place's picture, a scene's picture and its clip. there: the place's picture goes along, so it isn't described
// again. kept: who is in it goes along as a photo, so only the name is said.
export const placeIdea = (story, place) => [sentence(place.looks || place.name), 'Nobody is there.', sentence(story.look)].filter(Boolean).join(' ');
export function stillIdea(story, scene, { there = false, kept = false } = {}) {
  const who = castOf(story, scene.who), place = placeOf(story, scene.place);
  const see = sentence(scene.see || scene.moves);
  return [scene.shot ? `${SHOT_WORDS[scene.shot]}${see ? ':' : '.'}` : '', see, who && !kept && who.looks ? `${who.name}: ${sentence(who.looks)}` : '', who?.wears ? `${who.name} wears ${sentence(who.wears)}` : '', place && !there ? `Where: ${sentence(place.looks || place.name)}` : '', sentence(story.look)].filter(Boolean).join(' ');
}
// speaks: the recording goes along, so the words aren't written again. (Without a voice of yours the model makes one up: it gets the words.)
export function clipIdea(story, scene, { speaks = false } = {}) {
  const says = scene.says?.text ? scene.says : null, name = id => castOf(story, id)?.name || 'The person';
  return [sentence(scene.see), sentence(scene.moves), says?.over && scene.who ? `${name(scene.who)} says nothing.` : '', says && !says.over && !speaks ? `${name(says.by)} says: “${says.text}”` : ''].filter(Boolean).join(' ');
}

// Whether a scene goes by the picture of its place: where the place is in view. Close by it would only push its own framing on
// the scene, so there the words do.
export const byPlace = (story, scene) => Boolean(placeOf(story, scene.place)?.still) && !['close', 'detail'].includes(scene.shot);

// ---------- from a script without a Brain, and read again ----------
// Scenes straight from the script: one for every paragraph, and one for every line that is said. What is there when no Brain
// could do it, for you to go on with.
export function plainScenes(part, story, newId) {
  const scenes = [];
  for (const para of part.text.split(/\n\s*\n|\n(?=\[L\d)|(?<=\]\n)/)) {
    const line = /\[L(\d+): /.exec(para)?.[1], see = squash(para.replace(/\[L\d+: [^\n]*\]/g, ' ')).slice(0, MOST_WORDS);
    if (line) scenes.push({ see, line: `L${line}` }); else if (see) scenes.push({ see });
  }
  return scenesFrom({ scenes: scenes.length ? scenes : [{ see: squash(part.text) }] }, part.lines, story, newId);
}

// A scene with a long line as two: the line cut where it can best be, near the middle. The second one shows the same place and
// person, and asks for a picture of its own.
export function splitScene(scene, newId) {
  const text = squash(scene.says?.text), cuts = [];
  for (const [marks, worse] of [[STOPS, 0], [COMMAS, 0.25], [SPACES, 0.5], [SIGNS, 0.6]]) for (const at of cutsIn(text, marks)) cuts.push([at, Math.abs(at / text.length - 0.5) + worse]);
  const half = Math.max(SHORTEST_SCENE, Math.round(scene.seconds) / 2), best = cuts.sort((a, b) => a[1] - b[1])[0]?.[0], next = { ...scene, id: newId(), shot: '', seconds: half, still: null, clip: null };
  return [{ ...scene, seconds: half, clip: null, says: best ? { ...scene.says, text: text.slice(0, best).trim() } : scene.says }, { ...next, says: best ? { ...scene.says, text: text.slice(best).trim() } : null }];
}

// (Chinese and Japanese have no spaces: there it goes by two signs at a time.)
const RUN = /[\u3040-\u30ff\u3400-\u9fff]+/gu;
function wordsIn(s) {
  const t = squash(s).toLowerCase(), all = new Set(t.replace(RUN, ' ').split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2));
  for (const run of t.match(RUN) || []) for (let i = 0; i < Math.max(1, run.length - 1); i++) all.add(run.slice(i, i + 2));
  return all;
}
function alike(a, b) {
  const x = wordsIn(a), y = wordsIn(b);
  if (!x.size || !y.size) return 0;
  let both = 0; for (const w of x) if (y.has(w)) both++;
  return both / Math.min(x.size, y.size);
}
// The same line in other words: half of all its words are still there.
function reworded(a, b) {
  const x = wordsIn(a), y = wordsIn(b), plain = s => squash(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  if (!x.size || !y.size) return plain(a) === plain(b);
  let both = 0; for (const w of x) if (y.has(w)) both++;
  return 2 * both >= (x.size + y.size) / 2;
}
// What stands in a script besides what is said, one paragraph after another.
function toldIn(script) {
  let rest = String(script ?? '');
  for (const l of linesOf(rest).reverse()) rest = `${rest.slice(0, l.from)}\n\n${rest.slice(l.to)}`;
  return rest.split(/\n\s*\n/).map(squash).filter(Boolean);
}
// The one of these that is most like it: [index, how much].
const nearest = (text, list) => list.reduce((best, t, i) => { const n = alike(text, t); return n > best[1] ? [i, n] : best; }, [-1, 0]);
// Two lists beside each other: [[i, j], …], as many as are the same in the same order.
function inStep(a, b, same) {
  const best = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)), pairs = [];
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i][j] = same(a[i], b[j]) ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (same(a[i], b[j])) pairs.push([i++, j++]); else if (best[i + 1][j] >= best[i][j + 1]) i++; else j++;
  }
  return pairs;
}
// A line you split over some scenes, in its new words: a part that is still in them stays what it was.
function sharedOut(text, parts) {
  const out = parts.map(() => '');
  let rest = squash(text), a = 0, b = parts.length;
  while (b - a > 1 && rest.startsWith(parts[a])) { out[a] = parts[a]; rest = rest.slice(parts[a++].length).trim(); }
  while (b - a > 1 && rest.endsWith(parts[b - 1])) { out[--b] = parts[b]; rest = rest.slice(0, rest.length - parts[b].length).trim(); }
  out[a] = rest;
  return out;
}
// The script was changed and read again. Only what changed in the script changes in the story: everything you wrote, moved,
// added or took out yourself stays. was: the script as it was read before; script: as it is now; cast: who is in the story.
// Returns { scenes, fresh, changed, gone }: how many.
export function readAgain(old, now, { was = '', script = '', cast = [] } = {}) {
  const same = { scenes: old, fresh: 0, changed: 0, gone: 0 };
  if (squash(was) === squash(script)) return same;
  const low = t => squash(t).toLowerCase(), said = s => low(s.says?.text), speaker = l => (l.by === null ? '?' : low(l.by)), role = s => low(cast.find(c => c.id === s.says.by)?.name);
  const before = linesOf(was), after = linesOf(script);

  // Each line of before, and where it is now: the same one; moved; said by somebody else; or in other words.
  const to = new Map(), used = new Set(), pair = (i, j) => { to.set(i, j); used.add(j); };
  const look = fit => before.forEach((l, i) => { if (to.has(i)) return; const j = after.findIndex((x, n) => !used.has(n) && fit(l, x)); if (j >= 0) pair(i, j); });
  for (const [i, j] of inStep(before, after, (x, y) => low(x.text) === low(y.text) && speaker(x) === speaker(y))) pair(i, j);
  look((x, y) => low(x.text) === low(y.text) && speaker(x) === speaker(y));
  look((x, y) => low(x.text) === low(y.text));
  look((x, y) => reworded(x.text, y.text));

  // Each line of before, and the scenes that say it: as it was; moved; split in two; or in words of your own.
  const free = new Set(old), of = new Map(), give = (i, some) => { of.set(i, some); for (const o of some) free.delete(o); };
  const speaking = () => old.filter(o => free.has(o) && said(o)), open = () => before.map((l, i) => i).filter(i => !of.has(i));
  for (const fit of [(o, l) => said(o) === low(l.text) && (l.by === null || role(o) === speaker(l)), (o, l) => said(o) === low(l.text)]) {
    const some = speaking(), lines = open();
    for (const [a, b] of inStep(some, lines, (o, i) => fit(o, before[i]))) give(lines[b], [some[a]]);
    for (const i of open()) { const o = speaking().find(x => fit(x, before[i])); if (o) give(i, [o]); }
  }
  for (const i of open()) {
    const some = speaking(), whole = low(before[i].text);
    for (let a = 0; a < some.length && !of.has(i); a++) for (let b = a + 1, text = said(some[a]); b < some.length && whole.startsWith(text); b++) { text += ` ${said(some[b])}`; if (text === whole) { give(i, some.slice(a, b + 1)); break; } }
  }
  for (const i of open()) { const o = speaking().find(x => reworded(said(x), before[i].text)); if (o) give(i, [o]); }

  // What is told and not said, by the paragraph it is from. (One that is still there in other words isn't gone.)
  const told = toldIn(was), tells = toldIn(script), lost = new Set(told.filter(t => !tells.includes(t))), added = new Set(tells.filter(t => !told.includes(t)));
  const gone = new Set([...lost].filter(t => ![...added].some(x => alike(t, x) >= 0.6)));
  const isNew = (s, least = 0) => { const [k, n] = nearest(s.see, tells); return added.size > 0 && n >= least && (k < 0 || added.has(tells[k])); }, isLost = (s, which = lost) => { const [k, n] = nearest(s.see, told); return n > 0.3 && which.has(told[k]); };

  // What the Brain made now, and which line it is for. (A line it thought up itself is not one of the script.)
  const talking = now.filter(said), sceneOf = new Map(inStep(talking, after, (x, l) => said(x) === low(l.text)).map(([a, j]) => [j, talking[a]])), scripted = new Set(sceneOf.values());
  const scenes = old.slice(), at = o => scenes.findIndex(x => x.id === o.id), home = new Map(), out = new Set();
  const count = { fresh: 0, changed: 0, gone: 0 }, change = (o, next) => { scenes[at(o)] = { ...scenes[at(o)], ...next }; }, drop = o => { scenes.splice(at(o), 1); };
  before.forEach((l, i) => {
    const mine = of.get(i) || [], j = to.get(i);
    if (j === undefined) { mine.forEach(drop); count.gone += mine.length; return; }
    const line = after[j], s = sceneOf.get(j), words = low(line.text) !== low(l.text), other = line.by !== null && speaker(line) !== speaker(l);
    if (!mine.length) { if (s && !words && !other) out.add(s); return; } // (you took it out yourself)
    if (s) home.set(s, mine.at(-1));
    const parts = words ? sharedOut(line.text, mine.map(o => squash(o.says.text))) : mine.map(o => o.says.text);
    let touched = false;
    if (s && isNew(s, 0.3) && isLost(mine[0])) { touched = true; change(mine[0], { see: s.see, moves: s.moves, place: s.place }); }
    mine.forEach((o, n) => {
      if (!parts[n]) { drop(o); if (s && home.get(s) === o) home.set(s, mine[n - 1] || mine[0]); touched = true; return; }
      const says = { ...(other && s ? s.says : o.says), text: parts[n] };
      if (says.text === o.says.text && says.by === o.says.by && says.over === o.says.over) return;
      touched = true;
      change(o, { says, ...(other && s?.who ? { who: s.who } : {}) });
    });
    if (touched) count.changed++;
  });
  // (A new line you wrote on a scene already, or that came in the last time, isn't said twice.)
  for (const [j, s] of sceneOf) if (!used.has(j)) { const o = speaking().find(x => said(x) === said(s)); if (o) { free.delete(o); home.set(s, o); } }

  // The scenes in which nothing is said.
  for (const fit of [(o, s) => low(o.see) === low(s.see), (o, s) => alike(o.see, s.see) >= 0.5]) for (const s of now) {
    if (scripted.has(s) || home.has(s)) continue;
    const o = old.find(x => free.has(x) && fit(x, s));
    if (!o) continue;
    free.delete(o); home.set(s, o);
    if (isNew(s) && isLost(o)) { count.changed++; change(o, { see: s.see, moves: s.moves, place: s.place, who: s.who }); }
  }
  for (const o of free) if (!said(o) && isLost(o, gone)) { drop(o); count.gone++; }

  // What is new goes after the scene it comes after. (What is not new and isn't here, you took out yourself.)
  now.forEach((s, i) => {
    if (home.has(s) || out.has(s) || !(scripted.has(s) || isNew(s))) return;
    const near = now.slice(0, i).reverse().map(x => at(home.get(x) || x)).find(k => k >= 0);
    scenes.splice((near ?? -1) + 1, 0, s);
    count.fresh++;
  });
  return { scenes, ...count };
}

// ---------- what comes next ----------
// What is missing, and so what the one big button does: 'scenes', 'voices' (for who has something to say), 'lines' (that have a
// voice and weren't said yet), 'places', 'stills', 'clips', 'film' or 'update' (there is a film, and something newer than it has).
// there(ref): the picture or clip is still in the Library. mute(scene): it has a line, and no voice for it. unsaid(scene): its
// line has a voice and no recording. inFilm(scene): what the film got of it is what it is now.
export function nextStep(story, there, { mute = () => false, unsaid = () => false, inFilm = () => false } = {}) {
  if (!story.scenes.length) return { step: 'scenes', scenes: [] };
  const silent = story.scenes.filter(mute);
  if (silent.length && !story.scenes.some(s => there(s.still))) return { step: 'voices', scenes: silent };
  const lines = story.scenes.filter(unsaid);
  if (lines.length) return { step: 'lines', scenes: lines };
  const uses = id => story.scenes.filter(s => s.place === id && !['close', 'detail'].includes(s.shot)).length;
  const stills = story.scenes.filter(s => !there(s.still) && !there(s.clip)), places = story.places.filter(p => !there(p.still) && uses(p.id) > 1 && stills.some(s => s.place === p.id));
  if (places.length) return { step: 'places', places, scenes: stills };
  if (stills.length) return { step: 'stills', scenes: stills };
  const clips = story.scenes.filter(s => !there(s.clip));
  if (clips.length) return { step: 'clips', scenes: clips };
  const news = story.film ? story.scenes.filter(s => !inFilm(s)) : [];
  return news.length ? { step: 'update', scenes: news } : { step: 'film', scenes: [] };
}

// ---------- the film ----------
// The story as a film of the Video editor (lib/films.js), and also what Watch plays. Each scene is a clip with the scene's own
// id, so a better one can take its place later. clip(scene): { render, file, seconds, talks } (talks: it says the line itself);
// still(scene): { render, file }; said(scene): its recording { id, seconds }. card: also scenes that have no picture yet, with
// nothing in them ({ render: 'card' }).
// Its recording in the film has the scene's id backwards: the same one every time, so it is found again.
export const cueOf = id => [...id].reverse().join('');
export function filmOf(story, { clip = () => null, still = () => null, said = () => null, card = false, newId }) {
  const clips = [], sounds = [];
  for (const s of story.scenes) {
    const c = clip(s), p = c ? null : still(s), voice = said(s), long = secondsOf(s, voice?.seconds);
    if (!c && !p && !card) continue;
    const quiet = Boolean(voice && !c?.talks); // (the scene's own sound goes under the voice)
    clips.push(c ? { id: s.id, render: c.render, file: c.file, start: 0, end: c.seconds > long + 0.1 ? long : null, fit: 'fill', ...(quiet ? { gain: 0.35 } : {}), ...(c.talks ? { talks: true } : {}) }
      : { id: s.id, render: p?.render || 'card', file: p?.file || 'card', start: 0, end: long, still: true, fit: 'fill' });
    if (quiet) sounds.push({ id: cueOf(s.id), sound: voice.id, kind: 'speech', clip: s.id, at: 0.15, from: 0, long: null, gain: 1, fadeIn: 0, fadeOut: 0 });
  }
  if (story.music && clips.length) sounds.push({ id: newId(), sound: story.music, kind: 'music', clip: null, at: 0, from: 0, long: null, gain: 0.6, fadeIn: 0, fadeOut: 1.5 });
  return { title: story.title, clips, sounds, shape: story.shape, even: true, captions: { show: story.scenes.some(s => s.says?.text), style: 'plain', lines: {} } };
}
// What of each scene is in it: kept with the story (put), to know later what is newer.
export const putOf = film => Object.fromEntries(film.clips.map(c => [c.id, { render: c.render, file: c.file, sound: film.sounds.find(s => s.id === cueOf(c.id))?.sound || null, end: c.end }]));
// A film you worked on since, with the scenes that were made again: only those clips and their recordings change. How they begin,
// how they sit in the picture, how loud they are and the part you cut out stay, also in a clip you split. fresh: what filmOf
// makes of the story now. scenes: the ids that are new. put: what went in before. seconds(id): how long the new clip is.
export function withNews(film, fresh, scenes, { put = {}, seconds = () => null } = {}) {
  const news = new Map(fresh.clips.filter(c => scenes.includes(c.id)).map(c => [c.id, c]));
  // (A part of a clip you split has a name of its own: it belongs to the nearest scene before it with the same video. Two
  // scenes can have the same one from your Library, and then only the one that is new changes.)
  const scene = new Set([...Object.keys(put), ...fresh.clips.map(c => c.id)]), alikeTo = (a, b) => a.render === b.render && a.file === b.file;
  const sceneOf = c => {
    if (scene.has(c.id)) return c.id;
    const i = film.clips.indexOf(c), from = [...film.clips.slice(0, i).reverse(), ...film.clips.slice(i + 1)].find(x => scene.has(x.id) && alikeTo(x, c));
    return from ? from.id : Object.keys(put).find(id => alikeTo(put[id], c));
  };
  // (What hangs on a part of a picture counts from where that part begins; in a clip, from where the clip begins.)
  const to3 = n => Math.round(n * 1000) / 1000, spent = new Map(), shift = new Map(), other = new Set(); // other: clips that are another one now
  const clips = film.clips.flatMap(was => {
    const id = sceneOf(was), now = news.get(id);
    if (!now || alikeTo(now, was)) return [was];
    other.add(was.id);
    const kept = Object.fromEntries(['fit', 'view', 'join', 'joinFor'].filter(k => was[k] !== undefined).map(k => [k, was[k]])), loud = was.gain !== undefined && was.gain !== 0.35 ? { gain: was.gain } : {}, long = seconds(id);
    const next = { ...now, id: was.id, ...kept, ...loud }, takes = was.end === null ? null : was.end - was.start, from = was.still ? spent.get(id) || 0 : was.start;
    const cut = was.id !== id || was.start > 0 || (put[id] && was.end !== put[id].end) || film.clips.some(c => c !== was && sceneOf(c) === id); // (by you)
    if (was.still) spent.set(id, from + (takes || 0));
    if (!cut) return [next];
    if (now.still) { if (!was.still && was.start) shift.set(was.id, -was.start); return [takes === null ? next : { ...next, start: 0, end: to3(takes) }]; }
    if (long && from > long - 0.5) return was.id === id ? [next] : []; // (the new one isn't that long)
    if (was.still && from) shift.set(was.id, from);
    const end = was.end === null ? null : Math.min(from + takes, long || Infinity);
    return [{ ...next, start: to3(from), end: end === null || end <= from ? null : to3(end) }];
  });
  // (A scene that is new in the story goes after the one before it. One you took out of the film stays out.)
  const there = new Set(film.clips.map(c => c.id));
  fresh.clips.forEach((c, i) => {
    if (there.has(c.id) || !news.has(c.id) || put[c.id]) return;
    const before = fresh.clips.slice(0, i).reverse().find(x => clips.some(k => k.id === x.id));
    clips.splice(before ? clips.findIndex(k => k.id === before.id) + 1 : 0, 0, c);
  });
  const cues = new Map(fresh.sounds.map(x => [x.id, x])), mine = new Map([...news.keys()].map(id => [cueOf(id), id])), had = film.sounds || [], has = id => clips.some(c => c.id === id);
  const moved = x => (x.clip && shift.has(x.clip) ? { ...x, at: to3(Math.max(0, x.at + shift.get(x.clip))) } : x), otherLine = cue => cues.get(cue)?.sound !== (put[mine.get(cue)] ? put[mine.get(cue)].sound : had.find(x => x.id === cue)?.sound);
  // (Another take you chose in the film stays, until the line itself is said anew.)
  const sounds = had.flatMap(x => (!mine.has(x.id) || cues.has(x.id) && !otherLine(x.id) ? [moved(x)] : cues.has(x.id) ? [moved({ ...x, sound: cues.get(x.id).sound, from: 0, long: null })] : []));
  for (const [cue, id] of mine) if (cues.has(cue) && has(id) && !had.some(x => x.id === cue) && !put[id]?.sound) sounds.push(cues.get(cue));
  // (Words you corrected under the old line aren't those of the new one.)
  const speaks = of => film.clips.find(c => c.id === of)?.talks || news.get(sceneOf(film.clips.find(c => c.id === of) || {}))?.talks;
  const lines = Object.fromEntries(Object.entries(film.captions?.lines || {}).filter(([of]) => !(mine.has(of) && otherLine(of)) && !(other.has(of) && speaks(of)))
    .map(([of, all]) => [of, shift.has(of) ? all.map(l => ({ ...l, at: to3(Math.max(0, l.at + shift.get(of))), till: to3(Math.max(0, l.till + shift.get(of))) })) : all]));
  const titles = film.titles && { titles: film.titles.map(moved) };
  return { ...film, clips, sounds, ...titles, ...(film.captions ? { captions: { ...film.captions, lines } } : {}) };
}
