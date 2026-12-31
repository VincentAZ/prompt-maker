// Only the pose itself is kept: where the figure is, how each joint is turned and where it is seen from. The
// stick-figure picture and the thumbnails are drawn from that in the browser (public/pose-figure.js).
import { FRAMES, HANDS, RIG, TURNS, ZOOM, newPose } from '../public/pose-figure.js';

const fields = ['rig', 'frame', 'view', 'floor', 'seat', 'at', 'turn', 'hands'];
const numbers = (list, count, most) => Array.isArray(list) && list.length === count && list.every(n => Number.isFinite(n) && Math.abs(n) <= most);

function validPose(page) {
  if (!page || typeof page !== 'object' || Object.keys(page).length !== fields.length || !fields.every(key => Object.hasOwn(page, key))) return false;
  const { rig, frame, view, floor, seat, at, turn, hands } = page;
  if (rig !== RIG || !Object.hasOwn(FRAMES, frame) || typeof floor !== 'boolean' || typeof seat !== 'boolean') return false;
  if (!numbers(view, 5, 100000) || Math.abs(view[1]) > 85 || view[2] < ZOOM[0] || view[2] > ZOOM[1] || Math.abs(view[3]) > 10 || Math.abs(view[4]) > 10) return false;
  if (!numbers(at, 3, 4) || !Array.isArray(hands) || hands.length !== 2 || !hands.every(shape => Object.hasOwn(HANDS, shape))) return false;
  return Boolean(turn) && typeof turn === 'object' && Object.keys(turn).length === TURNS.length && TURNS.every(name => numbers(turn[name], 3, 3600));
}

export function validPosebook(book) {
  return Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= 100 &&
    Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length && book.pages.every(validPose);
}
export const emptyPosebook = (revision = '') => ({ revision, current: 0, pages: [newPose()] });
