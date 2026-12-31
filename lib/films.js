// The films in the Video editor (films.json): which part of which video, in which order. The videos themselves are the
// renders in the Library and are never changed; a film that has been made is a render of its own.
import { MOST_PAGES, PAGE_ID } from './page-versions.js';

export const MOST_CLIPS = 60;
const only = (thing, keys, optional = []) => Boolean(thing) && typeof thing === 'object' && !Array.isArray(thing) &&
  keys.every(key => Object.hasOwn(thing, key)) && Object.keys(thing).every(key => keys.includes(key) || optional.includes(key));
const id = value => typeof value === 'string' && PAGE_ID.test(value);
const at = value => Number.isFinite(value) && value >= 0 && value < 1e6;

// { id, render, file, start, end }: end is null for "to the end of the video". (Not what the video is called: a deleted
// one leaves none of its words behind.)
function validClip(clip) {
  return only(clip, ['id', 'render', 'file', 'start', 'end']) && id(clip.id) &&
    typeof clip.render === 'string' && /^[\w-]{1,80}$/.test(clip.render) &&
    typeof clip.file === 'string' && /^[^/\\\0]{1,200}$/.test(clip.file) &&
    at(clip.start) && (clip.end === null || (at(clip.end) && clip.end > clip.start));
}
function validFilm(film) {
  return only(film, ['title', 'clips'], ['id']) && (film.id === undefined || id(film.id)) &&
    typeof film.title === 'string' && film.title.length <= 120 &&
    Array.isArray(film.clips) && film.clips.length <= MOST_CLIPS && film.clips.every(validClip) &&
    new Set(film.clips.map(c => c.id)).size === film.clips.length;
}
export const validFilms = book => Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= MOST_PAGES &&
  Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length && book.pages.every(validFilm);
export const emptyFilms = (revision = '') => ({ revision, current: 0, pages: [{ title: '', clips: [] }] });
