// Only the pose itself is kept: each person's body (how every joint is turned) and place (where they stand, which
// way they face, their size), and where the picture is seen from. The stick-figure picture and the thumbnails are
// drawn from that in the browser (public/pose-figure.js).
import { FAR, FRAMES, HANDS, MOST_PEOPLE, PAN, PINS, PLACE, RIG, TOWARD, TURNS, ZOOM, newPose, upgraded } from '../public/pose-figure.js';
import { MOST_PAGES, PAGE_ID } from './page-versions.js';

const numbers = (list, count, most) => Array.isArray(list) && list.length === count && list.every(n => Number.isFinite(n) && Math.abs(n) <= most);
const only = (thing, keys, optional = []) => Boolean(thing) && typeof thing === 'object' && !Array.isArray(thing) &&
  keys.every(key => Object.hasOwn(thing, key)) && Object.keys(thing).every(key => keys.includes(key) || optional.includes(key));

// One person's pose in their own space. The 3D scene keeps bodies too (lib/scenes.js), without a seat.
export function validBody(body) {
  if (!only(body, ['at', 'turn', 'hands'], ['seat', 'pins'])) return false;
  const { at, turn, hands, seat, pins } = body;
  // (the hands and feet that are kept still)
  if (pins !== undefined && !(Array.isArray(pins) && pins.length && pins.length === new Set(pins).size && pins.every(end => PINS.includes(end)))) return false;
  if (seat !== undefined && typeof seat !== 'boolean') return false;
  if (!numbers(at, 3, 4) || !Array.isArray(hands) || hands.length !== 2 || !hands.every(shape => Object.hasOwn(HANDS, shape))) return false;
  return only(turn, TURNS) && TURNS.every(name => numbers(turn[name], 3, 3600));
}
function validPerson(person) {
  if (!only(person, ['body', 'place']) || !validBody(person.body) || typeof person.body.seat !== 'boolean') return false;
  const { place } = person;
  return only(place, ['at', 'turn', 'size']) && numbers(place.at, 3, PLACE.far) && Number.isFinite(place.turn) && Math.abs(place.turn) <= 180 &&
    Number.isFinite(place.size) && place.size >= PLACE.size[0] && place.size <= PLACE.size[1];
}
function validPose(page) {
  if (!only(page, ['rig', 'frame', 'view', 'floor', 'people'], ['id', 'adult'])) return false;
  if (Object.hasOwn(page, 'adult') && page.adult !== true) return false;
  if (page.id !== undefined && !(typeof page.id === 'string' && PAGE_ID.test(page.id))) return false;
  const { rig, frame, view, floor, people } = page;
  if (rig !== RIG || !Object.hasOwn(FRAMES, frame) || typeof floor !== 'boolean') return false;
  // (a sixth number, how far towards the camera the spot looked at is, came with people who stand apart)
  if (!(numbers(view, 5, 100000) || numbers(view, 6, 100000)) || Math.abs(view[1]) > 85 || view[2] < FAR || view[2] > ZOOM[1] || Math.abs(view[3]) > PAN || Math.abs(view[4]) > PAN || Math.abs(view[5] || 0) > TOWARD) return false;
  return Array.isArray(people) && people.length >= 1 && people.length <= MOST_PEOPLE && people.every(validPerson);
}

export function validPosebook(book) {
  return Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= MOST_PAGES &&
    Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length && book.pages.every(validPose);
}
// Poses saved before there could be several people, as they are kept now. Anything else is left as it is.
export const upgradedBook = book => (Array.isArray(book?.pages) ? { ...book, pages: book.pages.map(upgraded) } : book);
export const emptyPosebook = (revision = '') => ({ revision, current: 0, pages: [newPose()] });
