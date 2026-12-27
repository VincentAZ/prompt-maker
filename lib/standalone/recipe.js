import { randomInt } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { crc32 } from '../zip.js';

import { preset, validateRecipe } from '../../public/native-recipe.js';
export { sizes, validateRecipe } from '../../public/native-recipe.js';

export function makeRecipe(prompt, size, seed) {
  return validateRecipe({ ...preset, prompt, size, seed: seed ?? randomInt(0x80000000) });
}

// Verify the renderer actually produced a complete RGB(A) PNG of the requested
// size. Keep only its pixels and the native recipe, never engine paths or logs.
export function withRecipe(png, recipe) {
  validateRecipe(recipe);
  const invalid = () => { throw new Error('The renderer returned an incomplete picture. Try again.'); };
  const [w, h] = recipe.size.split('x').map(Number);
  if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') invalid();
  const chunks = [png.subarray(0, 8)];
  const pixels = [];
  let channels = 0;
  for (let at = 8; at + 12 <= png.length;) {
    const len = png.readUInt32BE(at);
    const end = at + 12 + len;
    if (end > png.length || png.readUInt32BE(end - 4) !== crc32(png.subarray(at + 4, end - 4))) invalid();
    const type = png.toString('ascii', at + 4, at + 8);
    if (type === 'IHDR') {
      if (at !== 8 || len !== 13 || png.readUInt32BE(16) !== w || png.readUInt32BE(20) !== h ||
          png[24] !== 8 || ![2, 6].includes(png[25]) || png[26] || png[27] || png[28]) invalid();
      channels = png[25] === 2 ? 3 : 4;
      chunks.push(png.subarray(at, end));
      const data = Buffer.from('iTXtPromptMaker\0\0\0\0\0' + JSON.stringify(recipe));
      const chunk = Buffer.alloc(data.length + 8);
      chunk.writeUInt32BE(data.length - 4);
      data.copy(chunk, 4);
      chunk.writeUInt32BE(crc32(data), data.length + 4);
      chunks.push(chunk);
    } else if (type === 'IDAT') {
      if (!channels) invalid();
      pixels.push(png.subarray(at + 8, end - 4));
      chunks.push(png.subarray(at, end));
    } else if (type === 'IEND') {
      if (!pixels.length || len !== 0 || end !== png.length) invalid();
      const expected = (w * channels + 1) * h;
      const raw = inflateSync(Buffer.concat(pixels), { maxOutputLength: expected });
      if (raw.length !== expected) invalid();
      for (let row = 0; row < h; row++) if (raw[row * (w * channels + 1)] > 4) invalid();
      return Buffer.concat([...chunks, png.subarray(at, end)]);
    }
    at = end;
  }
  invalid();
}
