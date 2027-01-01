// What a film in the Video editor is made of, in time: where every clip and every sound is, how loud, and when the music
// makes room for a voice. The preview in the page and the saved video (lib/videotools.js) both go by this, so what you
// hear while you work is what you get.
//
// A film has clips: [{ id, render, file, start, end, gain?, talks? }], sounds: [{ id, sound, kind, clip, at, from, long,
// gain, fadeIn, fadeOut }] and dip (false: the music doesn't make room). A sound with a clip stays with that clip's
// picture: at is a moment in the video it was cut from. Without one, at is a moment in the film. from: how much of its
// beginning is left out. long: how long it plays; null: to its end, and music to the end of the film.
export const FPS = 24;
export const KINDS = ['speech', 'effect', 'music'];
export const MOST_SOUNDS = 60, LOUDEST = 1.5, LONGEST_FADE = 10, SHORTEST = 0.1;
export const STARTS_AT = { speech: { gain: 1, fadeIn: 0, fadeOut: 0 }, effect: { gain: 0.8, fadeIn: 0, fadeOut: 0 }, music: { gain: 0.4, fadeIn: 0, fadeOut: 2 } };
// The music under a voice: how loud it stays, and how long it takes to go down before the voice and come back after it.
export const DIP = { to: 0.35, before: 0.25, after: 0.6 };
const NO_CLICK = 0.012; // a sound that is cut into starts and ends this softly

const within = (n, least, most) => Math.min(most, Math.max(least, n));
// A clip is as long as the pictures that are in it.
export const clipSeconds = (start, end) => Math.max(2, Math.round((end - start) * FPS)) / FPS;

// lengthOf(clip): the seconds of the video it is cut from. soundOf(id): { seconds, loop } or nothing, when it is gone.
// talksIn(clip): somebody speaks in it (unless the clip says so itself).
export function layOut(film, { lengthOf = () => null, soundOf = () => null, talksIn = () => false } = {}) {
  let total = 0;
  const clips = film.clips.map(c => {
    const end = c.end ?? lengthOf(c), seconds = Number.isFinite(end) ? clipSeconds(c.start, end) : 0, at = total;
    total += seconds;
    return { id: c.id, at, seconds, start: c.start, gain: c.gain ?? 1, talks: c.talks ?? Boolean(talksIn(c)) };
  });
  const sounds = (film.sounds || []).map(s => {
    const clip = s.clip ? clips.find(c => c.id === s.clip) : null, its = soundOf(s.sound), at = clip ? clip.at + within(s.at - clip.start, 0, clip.seconds) : s.at;
    const left = its ? Math.max(0, its.seconds - s.from) : 0, repeats = s.kind === 'music' || Boolean(its?.loop);
    const wanted = s.long ?? (s.kind === 'music' ? Infinity : left), long = repeats ? wanted : Math.min(wanted, left), room = Math.max(0, total - at), seconds = its && left > 0 ? Math.min(long, room) : 0;
    let fadeIn = Math.max(s.fadeIn, s.from > 0 ? NO_CLICK : 0), fadeOut = Math.max(s.fadeOut, seconds < left - 0.001 || repeats ? NO_CLICK : 0);
    const squeeze = Math.min(1, seconds / Math.max(fadeIn + fadeOut, 1e-6));
    fadeIn *= squeeze; fadeOut *= squeeze;
    // over: what doesn't fit before the film ends. every: it starts again after so many seconds.
    return { id: s.id, sound: s.sound, kind: s.kind, clip: clip?.id ?? null, gone: !its, at, seconds, from: s.from, gain: s.gain, fadeIn, fadeOut, over: !total ? 0 : Number.isFinite(long) ? Math.max(0, long - room) : room > 0 ? 0 : left, every: repeats && seconds > left + 0.001 ? left : 0 };
  });
  return { total, clips, sounds, dips: film.dip === false ? [] : dipsOf([...sounds.filter(s => s.kind === 'speech' && s.seconds > 0 && s.gain > 0), ...clips.filter(c => c.talks && c.gain > 0)]) };
}
// When the music is down: [[from, till]…]. It doesn't come up between two voices when there is no time for it.
function dipsOf(voices) {
  const all = voices.map(v => [v.at, v.at + v.seconds]).sort((a, b) => a[0] - b[0]), dips = [];
  for (const [from, till] of all) {
    const last = dips.at(-1);
    if (last && from - last[1] < DIP.before + DIP.after) last[1] = Math.max(last[1], till); else dips.push([from, till]);
  }
  return dips;
}

// Lines through points [moment, level]: how a level goes, for the preview, the drawing and the saved video alike.
export const fadePoints = s => [[s.at, s.fadeIn > 0 ? 0 : 1], [s.at + s.fadeIn, 1], [s.at + s.seconds - s.fadeOut, 1], [s.at + s.seconds, s.fadeOut > 0 ? 0 : 1]];
export const dipPoints = dips => dips.flatMap(([from, till]) => [[from - DIP.before, 1], [from, DIP.to], [till, DIP.to], [till + DIP.after, 1]]);
export function levelAt(points, t) {
  if (!points.length) return 1;
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) if (t <= points[i][0]) { const [a, x] = points[i - 1], [b, y] = points[i]; return b > a ? x + (y - x) * (t - a) / (b - a) : y; }
  return points.at(-1)[1];
}
// How loud a sound is at a moment of the film.
export const loudness = (s, dips, t) => (t < s.at || t > s.at + s.seconds ? 0 : s.gain * levelAt(fadePoints(s), t) * (s.kind === 'music' ? levelAt(dipPoints(dips), t) : 1));

// ---------- changing a film ----------
// Where a sound goes when it is put at a moment of the film: music stays at its moment, the others go with the picture.
export function anchor(plan, kind, t) {
  const at = within(t, 0, Math.max(0, plan.total - SHORTEST)), clip = kind === 'music' ? null : plan.clips.findLast(c => c.at <= at + 1e-6);
  return clip ? { clip: clip.id, at: round(clip.start + at - clip.at) } : { clip: null, at: round(at) };
}
export const round = n => Math.round(n * 1000) / 1000;

// A film without one of its clips. A sound that was only heard in it goes along, one that plays on past it stays, and so
// does one that isn't known yet (unsure: the sounds haven't been read).
export function withoutClip(film, id, plan, unsure = false) {
  const i = plan.clips.findIndex(c => c.id === id), it = plan.clips[i], beside = plan.clips[i + 1];
  const sounds = (film.sounds || []).flatMap(s => {
    if (s.clip !== id) return [s];
    const at = plan.sounds.find(x => x.id === s.id);
    return beside && (at.gone ? unsure : at.at + at.seconds > it.at + it.seconds + 0.3) ? [{ ...s, clip: beside.id, at: beside.start }] : [];
  });
  return { clips: film.clips.filter(c => c.id !== id), ...(film.sounds ? { sounds } : {}) };
}
// One clip as two, cut at a moment of the film; the sounds stay with their picture. Nothing when there is no room.
export function splitClip(film, plan, t, newId) {
  const it = plan.clips.find(c => t > c.at + SHORTEST && t < c.at + c.seconds - SHORTEST);
  if (!it) return null;
  const cut = round(it.start + Math.round((t - it.at) * FPS) / FPS);
  if (cut - it.start < SHORTEST || it.start + it.seconds - cut < SHORTEST + 0.5 / FPS) return null; // (on a whole picture, each half is still long enough)
  return {
    second: newId,
    clips: film.clips.flatMap(c => (c.id === it.id ? [{ ...c, end: cut }, { ...c, id: newId, start: cut }] : [c])),
    ...(film.sounds ? { sounds: film.sounds.map(s => (s.clip === it.id && s.at >= cut ? { ...s, clip: newId } : s)) } : {}),
  };
}
