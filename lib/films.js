// The films in the Video editor (films.json): which part of which video, in which order. The videos themselves are the
// renders in the Library and are never changed; a film that has been made is a render of its own.
import { JOINS, KINDS, LONGEST_FADE, LONGEST_JOIN, LOUDEST, MOST_SOUNDS, RATES, SHORTEST } from '../public/film-sound.js';
import { CAPTION_LETTERS, CAPTION_STYLES, CORNERS, MOST_LINES, MOST_TITLES, PLACES, SHAPES, TITLE_LETTERS, TITLE_STYLES } from '../public/film-words.js';
import { MOST_PAGES, PAGE_ID } from './page-versions.js';

export const MOST_CLIPS = 60;
const only = (thing, keys, optional = []) => Boolean(thing) && typeof thing === 'object' && !Array.isArray(thing) &&
  keys.every(key => Object.hasOwn(thing, key)) && Object.keys(thing).every(key => keys.includes(key) || optional.includes(key));
const id = value => typeof value === 'string' && PAGE_ID.test(value);
const at = value => Number.isFinite(value) && value >= 0 && value < 1e6;

const level = (value, most) => Number.isFinite(value) && value >= 0 && value <= most;

// { id, render, file, start, end }: end is null for "to the end of the video". (Not what the video is called: a deleted
// one leaves none of its words behind.) gain: how loud its own sound is; talks: whether somebody speaks in it. still: a
// picture, shown until end. fit 'fill': it fills the film's shape ('whole': you chose to see all of it), and view says which part of it stays in sight. join,
// joinFor: how it begins (public/film-sound.js).
const share = value => Number.isFinite(value) && value >= 0 && value <= 1;
export function validClip(clip) {
  return only(clip, ['id', 'render', 'file', 'start', 'end'], ['gain', 'talks', 'still', 'fit', 'view', 'join', 'joinFor']) && id(clip.id) &&
    (clip.still === undefined || (clip.still === true && clip.start === 0 && clip.end !== null && clip.end <= 600)) && (clip.fit === undefined || clip.fit === 'fill' || clip.fit === 'whole') &&
    (clip.view === undefined || (Array.isArray(clip.view) && clip.view.length === 2 && clip.view.every(share))) &&
    (clip.join === undefined || JOINS.includes(clip.join)) && (clip.joinFor === undefined || (level(clip.joinFor, LONGEST_JOIN) && clip.joinFor >= SHORTEST)) &&
    (clip.gain === undefined || level(clip.gain, 1)) && (clip.talks === undefined || typeof clip.talks === 'boolean') &&
    typeof clip.render === 'string' && /^[\w-]{1,80}$/.test(clip.render) &&
    typeof clip.file === 'string' && /^[^/\\\0]{1,200}$/.test(clip.file) &&
    at(clip.start) && (clip.end === null || (at(clip.end) && clip.end > clip.start));
}
// What is heard under the clips: see public/film-sound.js. A sound's clip is one of the film's, or null.
const validSound = (sound, clips) => only(sound, ['id', 'sound', 'kind', 'clip', 'at', 'from', 'long', 'gain', 'fadeIn', 'fadeOut']) &&
  id(sound.id) && typeof sound.sound === 'string' && /^[\w-]{1,80}$/.test(sound.sound) && KINDS.includes(sound.kind) && (sound.clip === null || clips.has(sound.clip)) && at(sound.at) && at(sound.from) &&
  (sound.long === null || (at(sound.long) && sound.long >= SHORTEST)) && level(sound.gain, LOUDEST) && level(sound.fadeIn, LONGEST_FADE) && level(sound.fadeOut, LONGEST_FADE);
export const validSounds = (sounds, clips) => Array.isArray(sounds) && sounds.length <= MOST_SOUNDS && new Set(sounds.map(s => s?.id)).size === sounds.length && sounds.every(s => validSound(s, new Set(clips.map(c => c.id))));
// The words on it: see public/film-words.js.
const words = (text, most) => typeof text === 'string' && text.length <= most;
const validPicture = p => only(p, ['render', 'file']) && typeof p.render === 'string' && /^[\w-]{1,80}$/.test(p.render) && typeof p.file === 'string' && /^[^/\\\0]{1,200}$/.test(p.file);
const validTitle = (t, clips) => only(t, ['id', 'text', 'style', 'clip', 'at', 'seconds', 'x', 'y', 'size'], ['picture', 'solid', 'whole', 'corner']) && (t.picture === undefined ? t.solid === undefined && t.whole === undefined && t.corner === undefined : validPicture(t.picture)) &&
  (t.solid === undefined || share(t.solid)) && (t.whole === undefined || t.whole === true && t.clip === null) && (t.corner === undefined || Object.hasOwn(CORNERS, t.corner)) && id(t.id) && words(t.text, TITLE_LETTERS) && Object.hasOwn(TITLE_STYLES, t.style) &&
  (t.clip === null || clips.has(t.clip)) && at(t.at) && at(t.seconds) && t.seconds >= SHORTEST && share(t.x) && share(t.y) && Number.isFinite(t.size) && t.size >= 0.3 && t.size <= (t.picture ? 5 : 4);
const validTitles = (titles, clips) => Array.isArray(titles) && titles.length <= MOST_TITLES && new Set(titles.map(t => t?.id)).size === titles.length && titles.every(t => validTitle(t, clips));
const validCaptions = c => only(c, ['show', 'style', 'lines'], ['place']) && (c.place === undefined || PLACES.includes(c.place)) && typeof c.show === 'boolean' && Object.hasOwn(CAPTION_STYLES, c.style) &&
  Boolean(c.lines) && typeof c.lines === 'object' && !Array.isArray(c.lines) && Object.keys(c.lines).length <= MOST_SOUNDS + MOST_CLIPS &&
  Object.entries(c.lines).every(([of, all]) => id(of) && Array.isArray(all) && all.length <= MOST_LINES && all.every(x => only(x, ['at', 'till', 'text']) && at(x.at) && at(x.till) && x.till > x.at && words(x.text, CAPTION_LETTERS)));
export const validWords = (film, ids) => (film.titles === undefined || validTitles(film.titles, ids)) && (film.captions === undefined || validCaptions(film.captions)) && (film.shape === undefined || Object.hasOwn(SHAPES, film.shape));
function validFilm(film) {
  return only(film, ['title', 'clips'], ['id', 'sounds', 'dip', 'shape', 'titles', 'captions', 'even', 'fps']) && (film.id === undefined || id(film.id)) &&
    (film.dip === undefined || typeof film.dip === 'boolean') && (film.even === undefined || typeof film.even === 'boolean') &&
    (film.fps === undefined || RATES.includes(film.fps)) && typeof film.title === 'string' && film.title.length <= 120 &&
    Array.isArray(film.clips) && film.clips.length <= MOST_CLIPS && film.clips.every(validClip) &&
    new Set(film.clips.map(c => c.id)).size === film.clips.length && validWords(film, new Set(film.clips.map(c => c.id))) && (film.sounds === undefined || validSounds(film.sounds, film.clips));
}
export const validFilms = book => Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= MOST_PAGES &&
  Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length && book.pages.every(validFilm);
export const emptyFilms = (revision = '') => ({ revision, current: 0, pages: [{ title: '', clips: [] }] });
