// The words on a film: titles you type, and subtitles made from the lines the app knows. Where and when they are is
// worked out here for the page and for the saved video alike, and the page draws them once, as see-through pictures: the
// preview shows those same pictures, so what you see is what is exported.
//
// A title is { id, text, style, clip, at, seconds, x, y, size }. Like a sound it stays with a clip's picture (at: a moment
// in the video that clip was cut from) or, without one, at a moment of the film. x, y: where its middle is, 0 to 1. size: 1
// is the normal one. A logo or picture that lies over the film is a title too, with picture: { render, file } for its
// words, solid: how little shines through it, whole: it is there all the time, corner: where it keeps to. Subtitles: film.captions = { show, style, lines }; lines holds only what you changed yourself, by the
// sound or clip that says it: [{ at, till, text }] in seconds from where it begins to be heard.
export const SHAPES = {
  wide: { name: 'Wide', use: 'YouTube, television, the web', ratio: 16 / 9, size: [1920, 1080] },
  tall: { name: 'Tall', use: 'Reels, TikTok, Shorts, stories', ratio: 9 / 16, size: [1080, 1920] },
  square: { name: 'Square', use: 'Posts on Instagram and Facebook', ratio: 1, size: [1080, 1080] },
  feed: { name: 'Portrait', use: 'The largest post in an Instagram feed', ratio: 4 / 5, size: [1080, 1350] },
};
// How many pixels the saved film has: Full HD in a shape you chose, or what its first clip has ([width, height]; a picture
// can be far larger than any video).
export function filmSize(shape, first) {
  if (SHAPES[shape]) return SHAPES[shape].size;
  const less = first.still ? Math.min(1, 1920 / Math.max(first.width, first.height)) : 1;
  return [first.width, first.height].map(n => Math.ceil(n * less / 2) * 2);
}
export const MOST_TITLES = 40, TITLE_LETTERS = 300, CAPTION_LETTERS = 200, MOST_LINES = 2000; // (lines: of one sound or clip)
export const TITLE_STYLES = {
  big: { name: 'Big title', x: 0.5, y: 0.5, seconds: 3, height: 0.1, weight: 700, lines: 1.06, width: 0.84, shadow: 0.5 },
  name: { name: 'Name or place', x: 0.5, y: 0.84, seconds: 4, height: 0.048, weight: 650, lines: 1.2, width: 0.8, box: 'rgba(12, 16, 15, 0.72)' },
  quiet: { name: 'Small and quiet', x: 0.5, y: 0.5, seconds: 3, height: 0.055, weight: 480, lines: 1.3, width: 0.7, shadow: 0.35 },
};
// (Its normal size: as large a surface as a square of this share of the film's shorter side, so a wide logo and a round one look alike.)
export const PICTURE = { seconds: 4, side: 0.16, least: 0.3, most: 5 };
export const CORNERS = { tl: 'top left', tr: 'top right', mid: 'middle', bl: 'bottom left', br: 'bottom right' };
export const shows = t => Boolean(t.picture) || t.text.trim() !== '';
export const CAPTION_STYLES = {
  plain: { name: 'White, with an edge', height: 0.052, weight: 600, lines: 1.2, width: 0.84, edge: 0.06, shadow: 0.7 },
  box: { name: 'On a dark box', height: 0.046, weight: 560, lines: 1.3, width: 0.86, box: 'rgba(0, 0, 0, 0.7)' },
  loud: { name: 'Large, for social media', height: 0.068, weight: 780, lines: 1.1, width: 0.84, edge: 0.075, shadow: 0.75 },
};
export const FADE = 0.25; // a title comes and goes this softly
// What stays free at the edges, so nothing falls under a phone's buttons: [sides, top, bottom].
export const SAFE = { tall: [0.06, 0.12, 0.2], other: [0.05, 0.05, 0.06] };
export const safe = (w, h) => (h > w * 1.4 ? SAFE.tall : SAFE.other);

const within = (n, least, most) => Math.min(most, Math.max(least, n));
// Where the middle of a title goes that is so high, as far up or down as words go: inside the edges that stay free, and
// above the subtitles (from: where those begin).
export const edgePlace = (high, { w, h }, down, from = null) => { const [, top, bottom] = safe(w, h); return high > h ? 0.5 : r3(within((down ? Math.min(from ?? h, h * (1 - bottom)) - high / 2 : h * top + high / 2) / h, high / 2 / h, 1 - high / 2 / h)); }; // (never past the edge)

const r3 = n => Math.round(n * 1000) / 1000;

// ---------- subtitles ----------
// A spoken line in pieces short enough to read, each for as long as its share of the letters. The app knows the words and
// how long the whole line takes, not when each word is said: these times are a good guess, and every one can be changed.
export function phrases(text, seconds, most = 42) {
  const words = wordsOf(String(text || '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim()); // ([laughs] is for the voice)
  if (!words.length || !(seconds > 0)) return [];
  const out = []; // ({ text, gap: what stood before it })
  let now = '', gap = '';
  const done = () => { out.push({ text: now, gap }); now = ''; };
  for (const [i, [before, w]] of words.entries()) {
    if (now && room(now + before + w) > most) done();
    if (now) now += before + w; else [gap, now] = [before, w];
    const left = words.slice(i + 1).reduce((n, [x, y]) => n + x.length + room(y), -1);
    if (ENDS.test(now) && room(now) >= 8 || PAUSES.test(now) && room(now) >= most * (UNSPACED.test(now) ? 0.25 : 0.55) && left > 10) done();
  }
  if (now) done();
  // (A last word alone goes with the piece before it, when there is room.)
  const last = out.at(-1), before = out.at(-2);
  if (before && room(last.text) < 7 && room(before.text) + room(last.text) < most * 1.25) { before.text += last.gap + last.text; out.pop(); }
  const weigh = t => room(t) + (ENDS.test(t) ? 6 : PAUSES.test(t) ? 3 : 1), all = out.reduce((n, x) => n + weigh(x.text), 0);
  let t = 0;
  return out.map(x => { const at = t; t += seconds * weigh(x.text) / all; return { at: r3(at), till: r3(t), text: x.text }; });
}
const ENDS = /[.!?…。！？][\p{Pe}\p{Pf}"']*$/u, PAUSES = /[,;:–—，、；：]$/;
// How much of a line it takes: a Chinese, Japanese or Korean sign is as wide as two letters.
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60]/u;
const room = t => { let n = 0; for (const c of t) n += WIDE.test(c) ? 2 : c.length; return n; };
// The words of a line, each with what stands before it (a space, or nothing). Chinese, Japanese, Thai and the like have no
// spaces between words: the browser knows where one ends. A comma stays with its word, an opening bracket with the next one,
// and the small Japanese words and endings with what they belong to.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
function wordsOf(text) {
  return text.split(' ').filter(Boolean).flatMap(w => {
    if (!UNSPACED.test(w)) return [[' ', w]];
    const out = [];
    for (const { segment: x } of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(w)) {
      const end = out.at(-1)?.[1] || '';
      if (end && (/^(?![\p{Ps}\p{Pi}])[\p{P}\p{S}ー]/u.test(x) || /[\p{Ps}\p{Pi}]$/u.test(end) || /^\p{Script=Hiragana}+$/u.test(x) && !/\p{P}$/u.test(end) && room(end + x) <= 16)) out.at(-1)[1] += x; else out.push([out.length ? '' : ' ', x]);
    }
    return out;
  });
}
// Every subtitle of a film, in time: [{ at, till, text, of, i, zero }]. of: the sound or clip that says it, i: which one of
// it, zero: the moment of the film its times count from. blank: also the ones without words yet.
// plan: what layOut made of the film. saidIn(id): { text, seconds, from } of a sound (from: when it starts to be heard in
// it) or of a clip somebody speaks in, or nothing when the app doesn't know the words.
export function captionsOf(film, plan, saidIn, blank = false) {
  const own = film.captions?.lines || {}, out = [];
  const add = (id, at, seconds, skipped) => {
    const said = saidIn(id);
    if (!own[id] && !said?.text) return;
    for (const [i, c] of (own[id] || phrases(said.text, said.seconds)).entries()) {
      const from = at + c.at - skipped, till = at + c.till - skipped;
      if (till <= at + 0.05 || from >= at + seconds - 0.05 || !blank && !c.text.trim()) continue; // (that part was cut off)
      out.push({ at: r3(Math.max(at, from)), till: r3(Math.min(at + seconds, till)), text: c.text, of: id, i, zero: r3(at - skipped) });
    }
  };
  for (const s of plan.sounds) if (s.kind === 'speech' && !s.gone && s.seconds > 0 && s.gain > 0) add(s.id, s.at, s.seconds, s.from);
  for (const c of plan.clips) if (own[c.id] || c.talks && c.gain > 0) add(c.id, c.at, c.seconds, c.start);
  out.sort((a, b) => a.at - b.at);
  // (One at a time: when two people speak at once, the next one waits for nobody and takes over.)
  out.forEach((c, i) => { const next = out[i + 1]; if (next && c.till > next.at) c.till = Math.max(c.at, next.at); });
  return out.filter(c => c.till - c.at > 0.05);
}
// A film without the lines of sounds and clips that are no longer in it.
export function tidied(film) {
  const own = film.captions?.lines, here = new Set([...film.clips, ...(film.sounds || [])].map(x => x.id)), left = own && Object.entries(own).filter(([id]) => here.has(id));
  return !own || left.length === Object.keys(own).length ? film : { ...film, captions: { ...film.captions, lines: Object.fromEntries(left) } };
}
const stamp = t => { const ms = Math.round(t * 1000), p = (n, l = 2) => String(n).padStart(l, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
export const srt = captions => captions.map((c, i) => `${i + 1}\n${stamp(c.at)} --> ${stamp(c.till)}\n${c.text}\n`).join('\n');

// ---------- titles ----------
// When each title is on screen: [{ ...title, at, seconds, gone }]. gone: its clip doesn't show that moment any more.
export function titlesOf(film, plan) {
  return (film.titles || []).map(t => {
    if (t.whole) return { ...t, from: 0, at: 0, seconds: plan.total, gone: !plan.total };
    const clip = t.clip ? plan.clips.find(c => c.id === t.clip) : null, at = clip ? clip.at + t.at - clip.start : t.at, from = Math.max(clip ? clip.at : 0, at), till = Math.min(plan.total, at + t.seconds);
    return { ...t, from: t.at, at: r3(from), seconds: r3(Math.max(0, till - from)), gone: till - from < 0.1 || Boolean(clip) && at > clip.at + clip.seconds - 0.02 };
  });
}
export const softly = t => (t.whole ? 0 : Math.min(FADE, t.seconds / 2)); // (what is there all the time doesn't come and go)
export const titleAt = (t, now) => (t.gone || now < t.at || now > t.at + t.seconds ? 0 : t.whole ? 1 : within(Math.min(now - t.at, t.at + t.seconds - now) / softly(t), 0, 1));

// ---------- drawing them ----------
export const FONT = 'Bricolage, "Noto Sans", "Noto Sans CJK SC", "Noto Sans Arabic", "Noto Color Emoji", system-ui, sans-serif';
function wrap(pen, text, most) {
  const out = [];
  for (const part of String(text).split('\n')) {
    let now = '';
    // (Languages without spaces break between letters.)
    const bits = part.includes(' ') || !/[\u3000-\u9fff\uac00-\ud7af\u0e00-\u0e7f]/.test(part) ? part.split(/(?<= )/) : [...part];
    for (const w of bits) { if (now && pen.measureText(now + w.trimEnd()).width > most) { out.push(now.trimEnd()); now = w; } else now += w; }
    out.push(now.trimEnd());
  }
  return out;
}
// Lines of about the same length: no last word on a line of its own.
function balanced(pen, text, most) {
  return String(text).split('\n').flatMap(part => {
    const first = wrap(pen, part, most), many = first.length;
    if (many < 2) return first;
    let least = most / (many + 1), good = most;
    for (let i = 0; i < 8; i++) { const n = (least + good) / 2; if (wrap(pen, part, n).length > many) least = n; else good = n; }
    return wrap(pen, part, good);
  });
}
// The words as a picture: what is drawn, and where its top left corner goes in a film of w × h. canvas: a fresh one.
// Returns { canvas, x, y, w, h, out: it reaches past the edge }.
export function drawWords(canvas, text, style, { w, h, x = 0.5, y = 0.5, size = 1 }) {
  const short = Math.min(w, h * 1.2), px = Math.max(8, Math.round(short * style.height * size)), pen = canvas.getContext('2d'), font = `${style.weight} ${px}px ${FONT}`, [side] = safe(w, h);
  pen.font = font;
  const lines = balanced(pen, text, w * Math.min(style.width, 1 - side * 2)), wide = Math.max(1, ...lines.map(l => pen.measureText(l).width)), step = px * style.lines, pad = Math.ceil(px * (style.box ? 0.42 : 0.3));
  canvas.width = Math.ceil(wide + pad * 2); canvas.height = Math.ceil(step * lines.length + pad * 2);
  pen.font = font; pen.textAlign = 'center'; pen.textBaseline = 'alphabetic'; pen.lineJoin = 'round';
  if (style.box) { pen.fillStyle = style.box; pen.beginPath(); pen.roundRect(0, 0, canvas.width, canvas.height, px * 0.28); pen.fill(); }
  lines.forEach((l, i) => {
    const cx = canvas.width / 2, cy = pad + step * i + step / 2 + px * 0.35;
    if (style.shadow) { pen.shadowColor = `rgba(0, 0, 0, ${style.shadow})`; pen.shadowBlur = px * 0.22; pen.shadowOffsetY = px * 0.03; }
    if (style.edge) { pen.strokeStyle = 'rgba(0, 0, 0, 0.9)'; pen.lineWidth = px * style.edge * 2; pen.strokeText(l, cx, cy); pen.shadowColor = 'transparent'; } // (its shadow lies under the edge)
    pen.fillStyle = '#fff'; pen.fillText(l, cx, cy);
    pen.shadowColor = 'transparent'; pen.shadowBlur = 0; pen.shadowOffsetY = 0;
  });
  const left = Math.round(x * w - canvas.width / 2), top = Math.round(y * h - canvas.height / 2);
  return { canvas, x: left, y: top, w: canvas.width, h: canvas.height, out: left < 0 || top < 0 || left + canvas.width > w || top + canvas.height > h };
}
// A picture that lies over the film. art: { img, box: the part of it that isn't empty, [x, y, w, h] }. Also says how much
// it is blown up (more than 1: it has fewer dots than it takes here).
export function pictureSize(art, { w, h, size = 1 }) {
  const [, , bw, bh] = art.box, k = Math.min(Math.min(w, h) * PICTURE.side * size / Math.sqrt(bw * bh), w / bw, h / bh);
  return { w: Math.max(1, Math.round(bw * k)), h: Math.max(1, Math.round(bh * k)), k };
}
export function drawPicture(canvas, art, { w, h, x = 0.5, y = 0.5, size = 1, solid = 1 }) {
  const to = pictureSize(art, { w, h, size });
  let from = art.img, [sx, sy, sw, sh] = art.box;
  // (A large one is made smaller by halves: at once, thin lines would break up.)
  while (sw > to.w * 2 && sh > to.h * 2) {
    const c = canvas.ownerDocument.createElement('canvas');
    c.width = Math.ceil(sw / 2); c.height = Math.ceil(sh / 2);
    c.getContext('2d').drawImage(from, sx, sy, sw, sh, 0, 0, c.width, c.height);
    [from, sx, sy, sw, sh] = [c, 0, 0, c.width, c.height];
  }
  canvas.width = to.w; canvas.height = to.h;
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high'; pen.globalAlpha = solid;
  pen.drawImage(from, sx, sy, sw, sh, 0, 0, to.w, to.h);
  const left = Math.round(x * w - to.w / 2), top = Math.round(y * h - to.h / 2);
  return { canvas, x: left, y: top, w: to.w, h: to.h, k: to.k, out: left < 0 || top < 0 || left + to.w > w || top + to.h > h };
}
// Where the middle of something that large goes to sit in a corner, inside the edges that stay free: { x, y }.
export function cornerPlace(corner, size, { w, h }) {
  if (corner === 'mid') return { x: 0.5, y: 0.5 };
  const [side] = safe(w, h), half = Math.min(0.5, size.w / w / 2), edge = Math.min(0.5, side * Math.min(1, h / w) + half);
  return { x: r3(corner.endsWith('l') ? edge : 1 - edge), y: edgePlace(size.h, { w, h }, corner.startsWith('b')) };
}
// A logo that keeps to a corner sits there in whatever size the film has now; every other title stays where it was put.
export const placed = (t, art, film) => (t.corner && art ? { ...t, ...cornerPlace(t.corner, pictureSize(art, { ...film, size: t.size }), film) } : t);
// A title or a picture, whichever it is. art: see above; nothing while it is on its way, or when it can't be read.
export const drawTitle = (canvas, t, film, art, or = '') => (t.picture ? (art ? drawPicture(canvas, art, { ...film, x: placed(t, art, film).x, y: placed(t, art, film).y, size: t.size, solid: t.solid ?? 1 }) : null) : drawWords(canvas, t.text.trim() ? t.text : or, TITLE_STYLES[t.style], { ...film, x: t.x, y: t.y, size: t.size }));
// Subtitles sit inside the edges that stay free; a tall film keeps them out of the way of the buttons. place: nothing is at the bottom.
export const PLACES = ['top', 'middle', 'bottom'];
export function captionPlace(words, { w, h, place }) {
  const [, top, bottom] = safe(w, h);
  return { ...words, x: Math.round((w - words.w) / 2), y: Math.round(place === 'top' ? h * top : place === 'middle' ? (h - words.h) / 2 : h * (1 - bottom) - words.h) };
}
