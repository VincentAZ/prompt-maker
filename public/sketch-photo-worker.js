// Finds the lines in a photo beside the page, so you can go on drawing meanwhile (sketch-photo.js asks for it).
import { linesOf } from './photo-lines.js';

onmessage = ({ data: { id, photo, detail } }) => {
  try { postMessage({ id, lines: linesOf(photo, { detail }) }); }
  catch (err) { postMessage({ id, error: err.message }); }
};
