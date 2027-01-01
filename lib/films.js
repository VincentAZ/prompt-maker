// The films in the Video editor (films.json): which part of which video, in which order. The videos themselves are the
// renders in the Library and are never changed; a film that has been made is a render of its own.
import { KINDS, LONGEST_FADE, LOUDEST, MOST_SOUNDS, SHORTEST } from '../public/film-sound.js';
import { MOST_PAGES, PAGE_ID } from './page-versions.js';

export const MOST_CLIPS = 60;
const only = (thing, keys, optional = []) => Boolean(thing) && typeof thing === 'object' && !Array.isArray(thing) &&
  keys.every(key => Object.hasOwn(thing, key)) && Object.keys(thing).every(key => keys.includes(key) || optional.includes(key));
const id = value => typeof value === 'string' && PAGE_ID.test(value);
const at = value => Number.isFinite(value) && value >= 0 && value < 1e6;

const level = (value, most) => Number.isFinite(value) && value >= 0 && value <= most;

// { id, render, file, start, end }: end is null for "to the end of the video". (Not what the video is called: a deleted
// one leaves none of its words behind.) gain: how loud its own sound is; talks: whether somebody speaks in it.
export function validClip(clip) {
  return only(clip, ['id', 'render', 'file', 'start', 'end'], ['gain', 'talks']) && id(clip.id) &&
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
function validFilm(film) {
  return only(film, ['title', 'clips'], ['id', 'sounds', 'dip']) && (film.id === undefined || id(film.id)) &&
    (film.dip === undefined || typeof film.dip === 'boolean') &&
    typeof film.title === 'string' && film.title.length <= 120 &&
    Array.isArray(film.clips) && film.clips.length <= MOST_CLIPS && film.clips.every(validClip) &&
    new Set(film.clips.map(c => c.id)).size === film.clips.length && (film.sounds === undefined || validSounds(film.sounds, film.clips));
}
export const validFilms = book => Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= MOST_PAGES &&
  Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length && book.pages.every(validFilm);
export const emptyFilms = (revision = '') => ({ revision, current: 0, pages: [{ title: '', clips: [] }] });
