// A photo as pen lines for a sketch: photo-lines.js finds them, this makes them marks.
import { linesOf } from './photo-lines.js';
import { boxed, clamp } from './sketch-marks.js';

let worker = null, count = 0;
const waiting = new Map();
const settleAll = why => { for (const { no } of waiting.values()) no(new Error(why)); waiting.clear(); worker?.terminate(); worker = null; };
// The newest question is the only one that matters: an older one that is still being worked out is dropped (null).
export function findLines(photo, detail) {
  if (waiting.size) { for (const { yes } of waiting.values()) yes(null); waiting.clear(); worker?.terminate(); worker = null; }
  return new Promise((yes, no) => {
    const id = ++count;
    if (!worker) {
      try { worker = new Worker(new URL('./sketch-photo-worker.js', import.meta.url), { type: 'module' }); }
      catch { return void setTimeout(() => { try { yes(linesOf(photo, { detail })); } catch (err) { no(err); } }, 30); } // (a browser without them: the page waits)
      worker.onmessage = ({ data }) => { const one = waiting.get(data.id); waiting.delete(data.id); if (data.error) one?.no(new Error(data.error)); else one?.yes(data.lines); };
      worker.onerror = () => settleAll('The lines in that photo couldn’t be found. Try again.');
    }
    waiting.set(id, { yes, no });
    worker.postMessage({ id, photo, detail });
  });
}

// The strokes as marks: long and clear ones first, as they came. to: { k, x, y }, how big a photo pixel is on the
// paper and where its corner lies. Never more than `marks` of them, nor more than `bytes` in the sketchbook: the
// weakest are left out.
export function asMarks(lines, { k, x, y }, { ink, marks, bytes, layer }) {
  const out = [];
  let left = bytes;
  for (const { points, weight } of lines) {
    if (out.length >= marks) break;
    if (points.length < 2) continue;
    const { packed: [path], ...box } = boxed([points.flatMap(([px, py]) => [x + px * k, y + py * k])]);
    const mark = { kind: 'pen', brush: 'pen', ink, weight: Math.round(clamp(1.2 + 4.3 * weight * weight, 1, 6) * 10) / 10, fill: false, label: '', ...box, path, layer };
    left -= JSON.stringify(mark).length + 1;
    if (left < 0) break;
    out.push(mark);
  }
  return out;
}
