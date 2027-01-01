// Reads and writes PNG pictures pixel for pixel (8 bits a colour), so a repair changes nothing outside its spot.
// Pixels are { width, height, data } with four bytes each (red, green, blue, see-through), like a canvas has them.
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { crc32 } from './zip.js';

const inflate = promisify(zlib.inflate), deflate = promisify(zlib.deflate);
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }; // by colour type: grey, colour, palette, grey + alpha, colour + alpha
const COLOUR = ['iCCP', 'sRGB', 'gAMA', 'cHRM', 'pHYs']; // what says how the colours are meant; a picture's words stay out

function chunksOf(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(SIGNATURE)) return null;
  const out = [];
  for (let at = 8; at + 12 <= buf.length;) {
    const size = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8);
    if (at + 12 + size > buf.length) return null;
    out.push({ type, data: buf.subarray(at + 8, at + 8 + size) });
    if (type === 'IEND') return out;
    at += 12 + size;
  }
  return null; // (cut off)
}

// Its size and kind without reading the pixels; null when it isn't a PNG. plain: this file can be read by decode().
// (One that is see-through by naming a single colour isn't: decode() would make that colour solid.)
export function pngInfo(buf) {
  if (buf.length < 29 || !buf.subarray(0, 8).equals(SIGNATURE) || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  const [bits, type, , , interlaced] = buf.subarray(24, 29);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bits, alpha: type === 4 || type === 6, plain: bits === 8 && type in CHANNELS && !interlaced && !((type === 0 || type === 2) && clearColour(buf)) };
}

function clearColour(buf) {
  for (let at = 8; at + 8 <= buf.length; at += 12 + buf.readUInt32BE(at)) {
    const type = buf.toString('latin1', at + 4, at + 8);
    if (type === 'tRNS') return true;
    if (type === 'IDAT') return false;
  }
  return false;
}

export async function decode(buf) {
  const info = pngInfo(buf), chunks = info?.plain && info.width && info.height ? chunksOf(buf) : null;
  if (!chunks) throw new Error('This picture can’t be read as a plain PNG.');
  const { width, height } = info, type = buf[25], n = CHANNELS[type], stride = width * n;
  const raw = await inflate(Buffer.concat(chunks.filter(c => c.type === 'IDAT').map(c => c.data)), { maxOutputLength: (stride + 1) * height });
  if (raw.length < (stride + 1) * height) throw new Error('This picture is cut off.');
  // Each row is written as its difference from its neighbours; back to the values themselves, in place.
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], row = y * (stride + 1) + 1, up = row - stride - 1;
    for (let x = 0; x < stride && filter; x++) {
      const a = x >= n ? raw[row + x - n] : 0, b = y ? raw[up + x] : 0, c = x >= n && y ? raw[up + x - n] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; } else throw new Error('This picture is damaged.');
      raw[row + x] = (raw[row + x] + add) & 255;
    }
  }
  const palette = chunks.find(c => c.type === 'PLTE')?.data, clear = chunks.find(c => c.type === 'tRNS')?.data;
  if (type === 3 && !palette) throw new Error('This picture is damaged.');
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0, i = y * (stride + 1) + 1; x < width; x++, i += n, o += 4) {
      if (type === 3) { const k = raw[i]; data[o] = palette[k * 3]; data[o + 1] = palette[k * 3 + 1]; data[o + 2] = palette[k * 3 + 2]; data[o + 3] = clear?.[k] ?? 255; continue; }
      const grey = n < 3;
      data[o] = raw[i]; data[o + 1] = raw[grey ? i : i + 1]; data[o + 2] = raw[grey ? i : i + 2]; data[o + 3] = n === 4 ? raw[i + 3] : n === 2 ? raw[i + 1] : 255;
    }
  }
  return { width, height, data, keep: chunks.filter(c => COLOUR.includes(c.type)).map(c => ({ type: c.type, data: Buffer.from(c.data) })) };
}

function chunk(type, data) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  Buffer.from(data.buffer, data.byteOffset, data.length).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
  return out;
}

// keep: the colour chunks of the picture it was made from (see decode).
export async function encode({ width, height, data, keep = [] }, { level = 4 } = {}) {
  let alpha = false;
  for (let i = 3; i < data.length && !alpha; i += 4) alpha = data[i] !== 255;
  const n = alpha ? 4 : 3, stride = width * n, raw = Buffer.allocUnsafe((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    // "Up" for every row but the first: quick, and close to the best for pictures like these.
    const row = y * (stride + 1), from = y * width * 4;
    raw[row] = y ? 2 : 0;
    for (let x = 0, i = from, o = row + 1; x < width; x++, i += 4) {
      for (let c = 0; c < n; c++, o++) raw[o] = y ? data[i + c] - data[i + c - width * 4] : data[i + c];
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, alpha ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([SIGNATURE, chunk('IHDR', head), ...keep.map(c => chunk(c.type, c.data)), chunk('IDAT', await deflate(raw, { level })), chunk('IEND', Buffer.alloc(0))]);
}
