// An iPhone's photo (HEIC), which no browser but Apple's shows, as an upright JPEG. It is a mosaic of small HEVC pictures:
// ffmpeg reads those, says how they fit together, and puts them in their place.
import fs from 'node:fs/promises';
import path from 'node:path';
import { httpError } from './store.js';
import { ONLY_FILES, run } from './videotools.js';

const MOST_TILES = 400;

// The boxes in a part of the file: [{ type, at, end }] (at: where what is in it starts).
function boxes(b, from, to) {
  const all = [];
  for (let p = from; p + 8 <= to;) {
    let size = b.readUInt32BE(p), head = 8;
    if (size === 1 && p + 16 <= to) { size = Number(b.readBigUInt64BE(p + 8)); head = 16; } else if (!size) size = to - p;
    if (size < head || p + size > to) break;
    all.push({ type: b.toString('latin1', p + 4, p + 8), at: p + head, end: p + size });
    p += size;
  }
  return all;
}
// How its main picture is to be turned and mirrored, and its colour profile: { turns (quarters to the left), mirror: 'v' | 'h' | '', icc }.
export function heldBy(b) {
  const out = { turns: 0, mirror: '', icc: null }, meta = boxes(b, 0, b.length).find(x => x.type === 'meta');
  if (!meta) return out;
  const parts = boxes(b, meta.at + 4, meta.end), one = type => parts.find(x => x.type === type), pitm = one('pitm'), iprp = one('iprp');
  if (!pitm || !iprp) return out;
  const main = b[pitm.at] ? b.readUInt32BE(pitm.at + 4) : b.readUInt16BE(pitm.at + 4), inside = boxes(b, iprp.at, iprp.end), ipco = inside.find(x => x.type === 'ipco');
  if (!ipco) return out;
  const traits = boxes(b, ipco.at, ipco.end), profile = t => (t.type === 'colr' && /^(prof|rICC)$/.test(b.toString('latin1', t.at, t.at + 4)) ? Buffer.from(b.subarray(t.at + 4, t.end)) : null);
  for (const ipma of inside.filter(x => x.type === 'ipma')) {
    const version = b[ipma.at], wide = b[ipma.at + 3] & 1;
    let p = ipma.at + 8;
    for (let n = b.readUInt32BE(ipma.at + 4); n > 0 && p + 3 <= ipma.end; n--) {
      const id = version ? b.readUInt32BE(p) : b.readUInt16BE(p);
      p += version ? 4 : 2;
      for (let k = b[p++]; k > 0 && p < ipma.end; k--) {
        const which = (wide ? b.readUInt16BE(p) & 0x7fff : b[p] & 0x7f) - 1;
        p += wide ? 2 : 1;
        const t = id === main && traits[which];
        if (!t) continue;
        if (t.type === 'irot') out.turns = b[t.at] & 3;
        if (t.type === 'imir') out.mirror = b[t.at] & 1 ? 'h' : 'v';
        if (profile(t)) out.icc = profile(t);
      }
    }
  }
  out.icc ||= traits.map(profile).find(Boolean) || null; // (an iPhone says it of the small pictures only)
  return out;
}
// A JPEG with a colour profile in it (in pieces of at most 64 KB, as JPEG wants them).
function withProfile(jpeg, icc) {
  if (!icc?.length || jpeg.readUInt16BE(0) !== 0xffd8) return jpeg;
  const most = 65519, many = Math.ceil(icc.length / most), pieces = [];
  for (let i = 0; i < many; i++) {
    const part = icc.subarray(i * most, (i + 1) * most), head = Buffer.alloc(18);
    head.writeUInt16BE(0xffe2, 0); head.writeUInt16BE(part.length + 16, 2); head.write('ICC_PROFILE\0', 4, 'latin1'); head[16] = i + 1; head[17] = many;
    pieces.push(head, part);
  }
  return Buffer.concat([jpeg.subarray(0, 2), ...pieces, jpeg.subarray(2)]);
}

export const isHeic = b => b.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(b.toString('latin1', 8, 12));
// bytes: the HEIC. dir: where it may put it for a moment. Resolves with the bytes of a JPEG, or null when this ffmpeg can't.
export async function heicToJpeg(bytes, dir) {
  if (!isHeic(bytes)) throw httpError(400, 'This is not a HEIC photo.');
  const held = heldBy(bytes), work = await fs.mkdtemp(path.join(dir, 'heic-')), from = path.join(work, 'in.heic'), to = path.join(work, 'out.jpg');
  try {
    await fs.writeFile(from, bytes);
    const said = JSON.parse(await run('ffprobe', ['-v', 'error', ...ONLY_FILES, '-show_stream_groups', '-show_streams', '-of', 'json', from], { timeout: 60000 }));
    const grid = said.stream_groups?.find(g => g.components?.[0]?.subcomponents?.length)?.components[0], alone = said.streams?.find(s => s.codec_name === 'hevc' && s.disposition?.default) || said.streams?.find(s => s.codec_name === 'hevc');
    if (!grid && !alone || grid?.subcomponents.length > MOST_TILES) return null;
    const turned = [...(held.mirror ? [held.mirror === 'h' ? 'hflip' : 'vflip'] : []), ...['', 'transpose=cclock', 'hflip,vflip', 'transpose=clock'].slice(held.turns, held.turns + 1).filter(Boolean)];
    // (Turned first and then mirrored is the order a HEIC means; a mirror moved in front of a quarter turn changes sides.)
    if (held.mirror && held.turns % 2) turned[0] = held.mirror === 'h' ? 'vflip' : 'hflip';
    const end = [...turned, 'scale=out_color_matrix=bt601:out_range=full', 'format=yuvj444p'].join(','), tiles = grid?.subcomponents || [];
    const graph = !grid ? `[0:${alone.index}]${end}[out]`
      : `${tiles.map(t => `[0:${t.stream_index}]`).join('')}${tiles.length > 1 ? `xstack=inputs=${tiles.length}:layout=${tiles.map(t => `${t.tile_horizontal_offset}_${t.tile_vertical_offset}`).join('|')},` : ''}crop=${grid.width}:${grid.height}:${grid.horizontal_offset}:${grid.vertical_offset},${end}[out]`;
    await run('ffmpeg', ['-y', '-v', 'error', ...ONLY_FILES, '-i', from, '-filter_complex', graph, '-map', '[out]', '-frames:v', '1', '-q:v', '1', '-qmin', '1', '-map_metadata', '-1', '-f', 'mjpeg', to], { timeout: 120000 });
    const jpeg = await fs.readFile(to);
    return jpeg.includes('ICC_PROFILE\0') ? jpeg : withProfile(jpeg, held.icc);
  } catch (err) {
    console.warn(`A HEIC photo could not be read: ${err.message}`);
    return null;
  } finally { await fs.rm(work, { recursive: true, force: true }); }
}
