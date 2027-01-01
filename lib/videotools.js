// Optional help with motion videos, from ffmpeg when this computer has it (Prompt Maker doesn't need it): what's in a
// video (codec, shape, frame rate, black bars), a small H.264 preview the browser can play when it can't play the
// original (H.265 phone videos, mostly), a steady copy of a fast or uneven video, a smooth copy of one that skips, a
// copy without its black bars and a part of a long one. ComfyUI still gets the original unless you pick a copy. And the pieces of a long render joined into one
// video (without ffmpeg, ComfyUI joins them itself, which takes far more memory).
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIP, FPS, layOut } from '../public/film-sound.js';
import { filmSize, softly, titlesOf } from '../public/film-words.js';
import { DATA_DIR } from './store.js';
import { removeFile } from './wipe.js';

// Where ffmpeg and ffprobe are: FFMPEG_BIN / FFPROBE_BIN when set, else the app's own copy in the data folder
// (ffmpeg/bin, put there by ⬇ Set up ffmpeg, lib/ffmpeg-setup.js), else the system's. Looked up by ffmpegStatus().
export const ownDir = () => path.join(DATA_DIR, 'ffmpeg');
export const ownBin = name => path.join(ownDir(), 'bin', process.platform === 'win32' ? `${name}.exe` : name);
let bins = {};
const bin = name => bins[name] || process.env[`${name.toUpperCase()}_BIN`] || name;
async function locate(name) {
  if (process.env[`${name.toUpperCase()}_BIN`]) return process.env[`${name.toUpperCase()}_BIN`];
  return (await fs.access(ownBin(name)).then(() => true, () => false)) ? ownBin(name) : name;
}

// What a file from outside may be: a video as such, in this very file. Never a list that points at other files or addresses.
const HOLD_VIDEO = 'mov,matroska,avi,mpeg,mpegts,asf,flv,ogg,mxf,dv,gif';
export const ONLY_FILES = ['-protocol_whitelist', 'file', '-format_whitelist', HOLD_VIDEO];
// The same for whatever is in the Library or was given to a page: also pictures and sounds.
const KNOWN = ['-protocol_whitelist', 'file', '-format_whitelist', `${HOLD_VIDEO},image2,png_pipe,jpeg_pipe,webp_pipe,apng,bmp_pipe,tiff_pipe,mp3,wav,aac,flac,aiff,w64`];

// Resolves with what the command printed (its log, with stderr: true).
// signal: stops it. heard: gets what it prints, as it comes.
const stopped = () => Object.assign(new Error('Stopped.'), { status: 409, stopped: true });
export function run(cmd, args, { timeout = 300000, stderr = false, signal = null, heard = null } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(stopped());
    let out = '';
    let err = '';
    let child;
    try {
      child = spawn(bin(cmd), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return reject(e);
    }
    const end = () => child.kill('SIGKILL'), timer = setTimeout(end, timeout);
    signal?.addEventListener('abort', end, { once: true });
    child.stdout.on('data', d => { if (heard) heard(String(d)); else out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', end);
      if (signal?.aborted) reject(stopped());
      else if (code === 0) resolve(stderr ? err : out);
      else reject(Object.assign(new Error(err.trim().split('\n').pop() || `${cmd} failed (${code})`), { all: err.slice(0, 20000) }));
    });
  });
}

let available = null;
// Whether ffmpeg and ffprobe are installed (asked once; forget() asks again, after a set-up).
export async function hasFfmpeg() {
  available ??= ffmpegStatus().then(s => s.ok);
  return available;
}
export const forget = () => { available = null; };
// Where they are and whether they run: { ok, via: 'env' | 'own' | 'system' | null, path, version, error }.
export async function ffmpegStatus() {
  const [f, p] = await Promise.all([locate('ffmpeg'), locate('ffprobe')]);
  bins = { ffmpeg: f, ffprobe: p };
  const via = process.env.FFMPEG_BIN ? 'env' : f === ownBin('ffmpeg') ? 'own' : 'system';
  try {
    const out = await run('ffmpeg', ['-version'], { timeout: 10000 });
    await run('ffprobe', ['-version'], { timeout: 10000 });
    available = Promise.resolve(true);
    return { ok: true, via, path: f, version: /ffmpeg version (\S+)/.exec(out)?.[1] || '', error: '' };
  } catch (err) {
    available = Promise.resolve(false);
    return { ok: false, via: null, path: f, version: '', error: err.code === 'ENOENT' ? 'not on this computer' : err.message };
  }
}

// { codec, width, height, fps, seconds, uneven, steadyFps, missing, frames } as it plays (a phone video's rotation applied), or
// null. `fps` is the frames' average rate; the rest is from pace().
export async function probe(file) {
  if (!(await hasFfmpeg())) return null;
  try {
    const [json, even] = await Promise.all([
      run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,color_space,color_transfer,avg_frame_rate,r_frame_rate:stream_side_data=rotation:stream_tags=rotate:format=duration', '-of', 'json', ...KNOWN, file], { timeout: 30000 }),
      pace(file).catch(() => null),
    ]);
    const data = JSON.parse(json);
    const s = data.streams?.[0];
    if (!s) return null;
    const rate = r => { const [a, b] = String(r || '').split('/').map(Number); return a > 0 && b > 0 ? a / b : null; };
    const rotation = Number(s.side_data_list?.find(x => x.rotation !== undefined)?.rotation ?? s.tags?.rotate ?? 0);
    const turned = Math.abs(rotation) % 180 === 90, average = rate(s.avg_frame_rate), stated = rate(s.r_frame_rate);
    return {
      codec: s.codec_name || '',
      matrix: s.color_space || '',
      hdr: /^(smpte2084|arib-std-b67)$/.test(s.color_transfer || ''),
      width: turned ? s.height : s.width,
      height: turned ? s.width : s.height,
      fps: Math.round((average || stated || 0) * 100) / 100 || null,
      filmed: Math.round((stated && (!average || Math.abs(stated - average) < stated * 0.05) ? stated : average || 0) * 100) / 100 || null, // (a first picture that is shown too long pulls the average of a short video down)
      seconds: Math.round(Number(data.format?.duration || 0) * 100) / 100 || null,
      uneven: even?.uneven || false,
      steadyFps: even?.steadyFps || null,
      missing: even?.missing || 0,
      frames: even?.frames || null,
    };
  } catch {
    return null;
  }
}

// How evenly a video's frames come, from their timestamps (read, not decoded, so quick): { uneven, steadyFps, missing },
// or null for a video too short to tell. Phones and screen recorders that can't keep up leave gaps: `uneven` when its
// longer gaps are well over its short ones, `steadyFps` the rate it keeps up nearly all through (a copy at that rate
// has a frame of its own for each one, where a faster copy shows a frame twice, then jumps), `missing` the frames the
// gaps leave out (at its full rate), `frames` how many it has.
export async function pace(file) {
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', ...KNOWN, file], { timeout: 60000 });
  const times = out.split('\n').map(l => l.trim()).filter(l => l && l !== 'N/A').map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter(g => g > 0.0005);
  if (gaps.length < 10) return null;
  const sorted = [...gaps].sort((a, b) => a - b);
  const short = sorted[Math.floor(sorted.length * 0.1)];
  const long = sorted[Math.floor(sorted.length * 0.9)];
  return {
    uneven: long > short * 1.25,
    steadyFps: Math.round(100 / long) / 100,
    missing: gaps.reduce((n, g) => n + (g > short * 1.5 ? Math.round(g / short) - 1 : 0), 0),
    frames: times.length,
  };
}

// Black flashes: a frame or three gone black in the middle of a video (a glitch in the recording; a fade at its start
// or end isn't one), of its `frames` in all. Frame numbers and seconds, [{ frame, at }]. Every frame is decoded
// (small), so a long video takes a moment.
export async function flashes(file, frames = Infinity) {
  if (!(await hasFfmpeg())) return [];
  const log = await run('ffmpeg', ['-v', 'info', '-nostats', ...KNOWN, '-i', file, '-an', '-vf', 'scale=160:-2,blackframe=amount=98:threshold=32', '-f', 'null', '-'], { timeout: 120000, stderr: true });
  const black = [...log.matchAll(/blackframe.*?frame:(\d+).*?\bt:([\d.]+)/g)].map(m => ({ frame: Number(m[1]), at: Math.round(Number(m[2]) * 100) / 100 }));
  const runs = [];
  for (const b of black) {
    if (runs.length && b.frame === runs.at(-1).at(-1).frame + 1) runs.at(-1).push(b);
    else runs.push([b]);
  }
  return runs.filter(r => r.length <= 3 && r[0].frame > 0 && r.at(-1).frame < frames - 1).flat();
}

// ffmpeg writing the file `out` (the last argument): a run that fails leaves no half-written file behind.
export const halt = stopped;
async function making(out, args, timeout, signal) {
  try {
    return await run('ffmpeg', args, { ...(timeout ? { timeout } : {}), signal });
  } catch (err) {
    await removeFile(out).catch(() => {});
    throw err;
  }
}

// One of a file's own tags (ComfyUI keeps its job in "prompt"), or null.
export async function tag(file, key) {
  if (!(await hasFfmpeg())) return null;
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', `format_tags=${key}`, '-of', 'default=nw=1:nk=1', ...KNOWN, file], { timeout: 30000 }).catch(() => '');
  return out.trim() || null;
}

// A copy of `file` with none of its tags (ComfyUI's job, with the prompt, is one) but `tags`: every stream as it is.
export async function keepOnlyTags(file, out, tags = {}) {
  const mp4 = /\.(mp4|mov|m4v|m4a)$/i.test(out);
  await making(out, ['-y', '-v', 'error', ...KNOWN, '-i', file, '-map', '0', '-c', 'copy', '-map_metadata', '-1', '-map_chapters', '-1', '-fflags', '+bitexact',
    ...Object.entries(tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]), ...(mp4 ? ['-movflags', '+faststart+use_metadata_tags'] : []), out]);
}

// A small, upright H.264 copy for the page to show and take frames from (no sound). Made once; returns its path.
const previews = new Map(); // being made right now: a second request for the same one waits for it
export function preview(file) {
  const out = file.replace(/\.\w+$/, '.preview.mp4');
  if (!previews.has(out)) previews.set(out, makePreview(file, out).finally(() => previews.delete(out)));
  return previews.get(out);
}
async function makePreview(file, out) {
  if (await fs.access(out).then(() => true, () => false)) return out;
  const tmp = `${out}.${process.pid}.tmp.mp4`;
  await making(tmp, ['-y', '-v', 'error', ...KNOWN, '-i', file, '-an', '-vf', "scale='min(720,iw)':-2,fps=24", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp]);
  await fs.rename(tmp, out);
  return out;
}

// A video from your computer as every page here can show and cut it: H.264 in an mp4, in normal light. One that is already
// like that is taken over as it is; the rest (a phone's HEVC, a camera's ProRes, a GIF) is made anew, as good as it was
// and up to 4K. Nothing hidden comes along. Returns what probe() says of it.
const MOST_ACROSS = 3840;
export async function takeIn(file, out, { signal = null, share = null } = {}) {
  const said = JSON.parse(await run('ffprobe', ['-v', 'error', ...ONLY_FILES, '-show_entries', 'stream=codec_type,codec_name,pix_fmt,width,height,color_transfer,field_order,channels:stream_disposition=attached_pic:format=duration', '-of', 'json', file], { timeout: 60000, signal }));
  const v = said.streams?.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic), a = said.streams?.find(s => s.codec_type === 'audio'), seconds = Number(said.format?.duration) || 0;
  if (!v) throw Object.assign(new Error(a ? 'This file only has sound. Add it with ＋ Add sound.' : 'There is no video in this file.'), { status: 400 });
  const hdr = /^(smpte2084|arib-std-b67)$/.test(v.color_transfer || ''), toned = hdr && await canTone(), woven = /^(tt|bb|tb|bt)$/.test(v.field_order || ''), big = Math.max(v.width, v.height) > MOST_ACROSS;
  const same = v.codec_name === 'h264' && /^yuvj?420p$/.test(v.pix_fmt || '') && !hdr && !woven && !big;
  const fits = k => `trunc(${k}*min(1,${MOST_ACROSS}/max(iw,ih))/2)*2`;
  const picture = same ? ['-c:v', 'copy'] : ['-vf', [...(woven ? ['yadif'] : []), ...(toned ? [TONES] : []), `scale='${fits('iw')}':'${fits('ih')}'`, 'format=yuv420p'].join(','), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p'];
  const sound = a?.codec_name === 'aac' && a.channels <= 2 ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '256k', '-ac', '2'];
  const heard = text => { const at = [...text.matchAll(/out_time_us=(\d+)/g)].at(-1); if (at && seconds) share?.(Math.min(1, at[1] / 1e6 / seconds)); };
  await run('ffmpeg', ['-y', '-v', 'error', ...ONLY_FILES, '-i', file, '-map', '0:V:0', '-map', '0:a:0?', ...picture, ...sound, '-map_metadata', '-1', '-map_chapters', '-1', '-nostats', '-progress', 'pipe:1', '-movflags', '+faststart', '-f', 'mp4', out], { timeout: Math.max(900000, seconds * 60000), signal, heard });
  const info = await probe(out);
  if (!info?.width || !(info.seconds >= 0.12)) throw Object.assign(new Error('This video is too short: a clip lasts a tenth of a second at least.'), { status: 400 });
  return { ...info, pale: hdr && !toned };
}

// The video at a lower frame rate (sound kept), as a new file next to it. Returns the new file's path.
export async function retime(file, fps) {
  const out = path.join(path.dirname(file), `retime-${process.pid}-${Date.now()}.tmp.mp4`);
  await making(out, ['-y', '-v', 'error', ...KNOWN, '-i', file, '-vf', `fps=${fps}`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
  return out;
}

// A smooth copy of a video that skips: its black flashes (the frame numbers in `drop`) taken out, and every gap filled
// with frames worked out from the ones around it (ffmpeg's motion interpolation), at a steady `fps`. Slow: a few
// seconds for each second of video, so a big one is made at most 1280 pixels across first (Wan Animate 2 works at 720p
// at most). Sound kept. Returns the new file's path.
export async function smooth(file, { drop = [], fps = 24 } = {}) {
  const out = path.join(path.dirname(file), `smooth-${process.pid}-${Date.now()}.tmp.mp4`);
  const vf = [
    ...(drop.length ? [`select='not(${drop.map(n => `eq(n,${n})`).join('+')})'`] : []),
    "scale='if(gte(iw,ih),min(1280,iw),-2)':'if(gte(iw,ih),-2,min(1280,ih))'",
    `minterpolate=fps=${fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`,
  ];
  await making(out, ['-y', '-v', 'error', ...KNOWN, '-i', file, '-vf', vf.join(','), '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out], 3600000);
  return out;
}

// The picture inside black bars (a webcam or screen recording in a wider frame, a letterboxed film), from ffmpeg's
// cropdetect (on an 8-bit copy of the frames: its black level means nothing on a 10-bit phone video) at three points of the video: { width, height, x, y }, or null when the bars are thin or there are none.
export async function bars(file, info) {
  if (!info?.width || !info?.height || !(await hasFfmpeg())) return null;
  const seconds = info.seconds || 1;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const at of [0.2, 0.5, 0.8]) {
    const log = await run('ffmpeg', ['-v', 'info', '-nostats', '-ss', String(Math.max(0, seconds * at - 0.5)), ...KNOWN, '-i', file, '-t', '1', '-an', '-vf', 'format=yuv420p,cropdetect=limit=24:round=2:reset=0', '-f', 'null', '-'], { timeout: 60000, stderr: true }).catch(() => '');
    const found = [...log.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)].pop();
    if (!found) return null;
    const [w, h, x, y] = found.slice(1).map(Number);
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h);
  }
  const box = { width: x1 - x0, height: y1 - y0, x: x0, y: y0 };
  return box.width >= 64 && box.height >= 64 && (box.width * box.height) / (info.width * info.height) < 0.9 ? box : null;
}

// The video cut to the picture inside its black bars (sound kept), as a new file next to it. Returns its path.
export async function crop(file, box) {
  const out = path.join(path.dirname(file), `crop-${process.pid}-${Date.now()}.tmp.mp4`);
  const even = n => Math.max(2, Math.floor(n / 2) * 2); // H.264 wants even sizes
  await making(out, ['-y', '-v', 'error', ...KNOWN, '-i', file, '-vf', `crop=${even(box.width)}:${even(box.height)}:${box.x}:${box.y}`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
  return out;
}

// A part of the video (from start, this many seconds; sound kept), as a new file next to it. Returns its path.
export async function trim(file, start, seconds) {
  const out = path.join(path.dirname(file), `trim-${process.pid}-${Date.now()}.tmp.mp4`);
  await making(out, ['-y', '-v', 'error', '-ss', String(start), ...KNOWN, '-i', file, '-t', String(seconds), '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
  return out;
}

// Pieces of one video, as ComfyUI saved them (the same size, frame rate and codec), joined in order into out without
// encoding them again, with the sound of audioFrom (the motion video) when given: cut to the video's length when it's
// longer, and followed by silence when it's shorter (the picture is never cut to the sound).
// The clips of a film one after another in one video, with its sounds under them. clips: [{ file, start, end, id, gain,
// talks }] (a file name alone is a whole video). sounds: the film's, dip: see public/film-sound.js; soundOf(id) → { file,
// seconds, loop }. Encoded once, whatever the sizes, rates and codecs are; short or absent audio gets silence.
// shape: see SHAPES in public/film-words.js (nothing: that of its first clip). titles: the film's, each with file (its words
// as a see-through picture) and left, top (where that goes). captions: { y, blank, all: [{ file, at, till }] }: strips as wide as the film and all as high.
// fps: pictures a second. even: as loud as the web expects, without changing how its sounds relate to each other. signal: stops it. share(n): how
// far it is, 0 to 1.
export async function concat(files, out, { sounds = [], dip, soundOf = () => null, shape = null, titles: words = [], captions: said = null, even = false, fps = FPS, signal = null, share = null } = {}) {
  if (!files.length) throw new Error('Pick at least one video.');
  const clips = [];
  for (const value of files) {
    if (signal?.aborted) throw stopped();
    const clip = typeof value === 'string' ? { file: value } : value;
    const info = clip.still ? { ...await probe(clip.file), seconds: clip.end } : await probe(clip.file);
    if (!info?.width || !info?.height || !info?.seconds) throw new Error(`Couldn't read ${path.basename(clip.file)} as a ${clip.still ? 'picture' : 'video'}.`);
    const start = clip.start ?? 0, end = clip.end ?? info.seconds;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > info.seconds + 0.05 || end - start < 0.0999 || start >= info.seconds) {
      throw Object.assign(new Error('Each clip needs a start and end inside the video, at least 0.1 seconds apart.'), { status: 400 });
    }
    // (The end as it was asked for: it is what the preview went by, and info.seconds is rounded. The last picture stays for the rest.)
    clips.push({ ...clip, id: clip.id ?? `clip${clips.length}`, start, end, info, audio: !clip.still && await hasAudio(clip.file) });
  }
  if (signal?.aborted) throw stopped();
  const tones = clips.some(c => c.info.hdr) && await canTone(); // (a phone's HDR video: brought back to what every screen shows)
  const plan = layOut({ clips, sounds, dip, fps }, { soundOf }), heard = plan.sounds.filter(s => s.seconds >= 0.02 && s.gain > 0);
  const [width, height] = filmSize(shape, { ...clips[0].info, still: clips[0].still });
  const titles = titlesOf({ titles: words }, plan).filter(t => !t.gone);
  const captions = said && { ...said, all: said.all.filter(c => c.at < plan.total - 0.02).map(c => ({ ...c, till: Math.min(c.till, plan.total) })) };
  const args = ['-y', '-v', 'error'], filters = [], n = x => Number(x.toFixed(6)), plain = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
  for (const clip of clips) args.push(...(clip.still ? [] : ['-ss', String(clip.start), '-t', String(clip.end - clip.start + 0.2)]), ...KNOWN, '-i', clip.file);
  args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
  for (const s of heard) args.push('-i', soundOf(s.sound).file);
  const over = clips.length + 1 + heard.length, lists = [];
  for (const t of titles) args.push('-loop', '1', '-framerate', String(fps), '-t', String(t.seconds), '-i', t.file);
  if (captions?.all.length) {
    // One strip after another, with an empty one where nobody speaks: a single picture that changes, however many there are.
    // (All of one size and with see-through parts: when one differs, ffmpeg starts its work over and words come too early.)
    const kinds = new Set();
    for (const file of new Set([captions.blank, ...captions.all.map(c => c.file)])) kinds.add(await pngKind(file));
    if (kinds.size > 1 || ![...kinds][0]?.endsWith(' 6')) throw new Error('The subtitles couldn’t be drawn. Try again.');
    const list = `${out}.words.txt`, rows = ['ffconcat version 1.0'], row = (file, seconds) => rows.push(`file '${path.resolve(file).replace(/'/g, "'\\''")}'`, `duration ${n(seconds)}`);
    let t = 0;
    for (const c of captions.all) { if (c.at > t + 0.001) row(captions.blank, c.at - t); row(c.file, c.till - Math.max(t, c.at)); t = c.till; }
    row(captions.blank, Math.max(0.1, plan.total - t)); row(captions.blank, 0.1);
    lists.push([list, rows.join('\n')]);
    args.push('-f', 'concat', '-safe', '0', '-i', list);
  }
  clips.forEach((clip, i) => {
    const { seconds, gain, black } = plan.clips[i], leaves = plan.clips[i + 1]?.black || 0, [vx, vy] = clip.view || [0.5, 0.5];
    // (Colours as the page shows them: a video that doesn't say how its colours are stored is read the way browsers do, by its
    // height, and everything goes in as HD, which the file says too.)
    const read = clip.still || clip.info.matrix && !/^(unknown|unspecified|reserved)$/.test(clip.info.matrix) ? 'auto' : clip.info.height < 720 ? 'bt601' : 'bt709', hues = `:in_color_matrix=${read}:out_color_matrix=bt709:out_range=tv,format=yuv420p`;
    const into = clip.fit === 'fill' ? `scale=${width}:${height}:force_original_aspect_ratio=increase${hues},crop=${width}:${height}:(iw-ow)*${n(vx)}:(ih-oh)*${n(vy)}` : `scale=${width}:${height}:force_original_aspect_ratio=decrease${hues},pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`;
    // (Through black: each of the two takes half of it, picture and sound alike.)
    const dark = a => `${black ? `,${a}fade=t=in:st=0:d=${n(black / 2)}` : ''}${leaves ? `,${a}fade=t=out:st=${n(seconds - leaves / 2)}:d=${n(leaves / 2)}` : ''}`;
    // (As many pictures as the clip is long; the last one stays when the video runs out of them.)
    // (A picture is read and made to size once, and then held: a photo can have fifty times the dots of the film.)
    const held = clip.still ? `trim=end_frame=1,${into},setsar=1,loop=loop=-1:size=1,settb=1/${fps},setpts=N` : `setpts=PTS-STARTPTS,${tones && clip.info.hdr ? `${TONES},` : ''}${into},setsar=1`;
    filters.push(`[${i}:v]${held},fps=${fps},setparams=${HD},tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${Math.round(seconds * fps)},setpts=PTS-STARTPTS${dark('')}[v${i}]`);
    filters.push(clip.audio && gain > 0
      ? `[${i}:a]asetpts=PTS-STARTPTS,${plain},atrim=duration=${n(Math.min(seconds, clip.end - clip.start))},apad,atrim=duration=${n(seconds)}${gain === 1 ? '' : `,volume=${n(gain)}`}${dark('a')}[a${i}]`
      : `[${clips.length}:a]atrim=duration=${n(seconds)},asetpts=PTS-STARTPTS[a${i}]`);
  });
  // Clips that are cut one after another are one run; the runs go over into each other.
  const runs = [];
  plan.clips.forEach((c, i) => { if (!i || c.mix) runs.push([i]); else runs.at(-1).push(i); });
  const shown = titles.length || captions?.all.length ? 'pic' : 'v', own = heard.length ? 'own' : 'a';
  if (runs.length === 1) filters.push(`${clips.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${clips.length}:v=1:a=1[${shown}][${own}]`);
  else {
    runs.forEach((run, k) => filters.push(`${run.map(i => `[v${i}][a${i}]`).join('')}concat=n=${run.length}:v=1:a=1[rv${k}][ra${k}]`, `[rv${k}]fps=${fps},settb=AVTB,format=yuv420p[r${k}]`));
    runs.slice(1).forEach((run, k) => {
      const c = plan.clips[run[0]], last = k === runs.length - 2, was = k ? `m${k}` : 'r0', had = k ? `n${k}` : 'ra0';
      filters.push(`[${was}][r${k + 1}]xfade=transition=fade:duration=${n(c.mix)}:offset=${n(c.at)}${last ? ',format=yuv420p' : `,fps=${fps},settb=AVTB,format=yuv420p`}[${last ? shown : `m${k + 1}`}]`, `[${had}][ra${k + 1}]acrossfade=d=${n(c.mix)}:c1=tri:c2=tri[${last ? own : `n${k + 1}`}]`);
    });
  }
  if (shown === 'pic') {
    const laid = [];
    titles.forEach((t, i) => {
      const soft = softly(t);
      filters.push(`[${over + i}:v]format=rgba${soft ? `,fade=t=in:st=0:d=${n(soft)}:alpha=1,fade=t=out:st=${n(t.seconds - soft)}:d=${n(soft)}:alpha=1` : ''},setpts=PTS-STARTPTS+${n(t.at)}/TB[w${i}]`);
      laid.push([`w${i}`, `overlay=${Math.round(t.left)}:${Math.round(t.top)}:eof_action=pass:format=auto:enable='between(t,${n(t.at)},${n(t.at + t.seconds)})'`]);
    });
    if (captions?.all.length) { filters.push(`[${over + titles.length}:v]format=rgba,setpts=PTS-STARTPTS[said]`); laid.unshift(['said', `overlay=0:${Math.round(captions.y)}:eof_action=pass:format=auto`]); }
    laid.forEach(([from, how], i) => filters.push(`[${i ? `o${i}` : 'pic'}][${from}]${how}[${i === laid.length - 1 ? 'top' : `o${i + 1}`}]`));
    filters.push(`[top]format=yuv420p,setparams=${HD}[v]`);
  }
  if (heard.length) {
    heard.forEach((s, i) => {
      const part = [plain, `atrim=start=${n(s.from)}${s.every ? '' : `:duration=${n(s.seconds)}`}`, 'asetpts=PTS-STARTPTS'];
      if (s.every) part.push(`aloop=loop=-1:size=${Math.floor(s.every * 48000)}`, `atrim=duration=${n(s.seconds)}`, 'asetpts=PTS-STARTPTS');
      if (s.fadeIn > 0) part.push(`afade=t=in:d=${n(s.fadeIn)}`);
      if (s.fadeOut > 0) part.push(`afade=t=out:st=${n(s.seconds - s.fadeOut)}:d=${n(s.fadeOut)}`);
      part.push(`volume=${n(s.gain)}`, `adelay=delays=${Math.round(s.at * 48000)}S:all=1`);
      const dips = s.kind === 'music' ? plan.dips.filter(([from, till]) => till + DIP.after > s.at && from - DIP.before < s.at + s.seconds) : [];
      if (dips.length) part.push('asetnsamples=n=256', `volume=eval=frame:volume='1-${n(1 - DIP.to)}*(${dips.map(([from, till]) => `clip(min((t-${n(from - DIP.before)})/${DIP.before},(${n(till + DIP.after)}-t)/${DIP.after}),0,1)`).join('+')})'`);
      filters.push(`[${clips.length + 1 + i}:a]${part.join(',')},apad,atrim=duration=${n(plan.total)}[s${i}]`);
    });
    // (amix makes every sound softer by how many there are; that is put back. All of them are as long as the film.)
    filters.push(`[own]${heard.map((_, i) => `[s${i}]`).join('')}amix=inputs=${heard.length + 1}:duration=first,volume=${heard.length + 1},alimiter=limit=0.97:level=0[a]`);
  }
  // (Nothing hidden goes along: a clip can carry its prompt, or where a phone was.)
  const list = `${out}.txt`, graph = filters.join(';'), far = text => { const at = [...text.matchAll(/out_time_us=(\d+)/g)].at(-1); if (at) share?.(Math.min(1, at[1] / 1e6 / plan.total)); };
  const make = how => run('ffmpeg', [...args, '-nostats', '-progress', 'pipe:1', ...how, '-map', '[v]', '-map', '[a]', '-map_metadata', '-1', '-map_chapters', '-1', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:a', 'aac', '-b:a', heard.length ? '256k' : '160k', '-movflags', '+faststart', out], { timeout: Math.max(900000, plan.total * 30000), signal, heard: far });
  try {
    for (const [file, text] of lists) await fs.writeFile(file, text);
    if (graph.length < 20000) await make(['-filter_complex', graph]);
    else { // (too much for a command line on Windows; ffmpeg 7 renamed the option)
      await fs.writeFile(list, graph);
      await make(['-/filter_complex', list]).catch(err => { if (/filter_complex/.test(err.all)) return make(['-filter_complex_script', list]); throw err; });
    }
    if (even) await evenOut(out, signal);
  } catch (err) {
    await removeFile(out).catch(() => {});
    throw err;
  } finally { for (const f of [list, ...lists.map(l => l[0])]) await fs.rm(f, { force: true }); }
  return out;
}

// A PNG's size and kind, as its first bytes say: "1920×140 8 6" (6: colour with see-through parts).
async function pngKind(file) {
  const h = await fs.open(file);
  try { const { buffer: b } = await h.read(Buffer.alloc(26), 0, 26, 0); return b.toString('latin1', 1, 4) === 'PNG' ? `${b.readUInt32BE(16)}×${b.readUInt32BE(20)} ${b[24]} ${b[25]}` : ''; } finally { await h.close(); }
}

// (reinhard: a grey stays grey and paper stays white; hable makes a phone's video dull)
const TONES = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=reinhard:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';
const canTone = async () => { const all = String(await run('ffmpeg', ['-hide_banner', '-filters']).catch(() => '')); return / zscale /.test(all) && / tonemap /.test(all); };
const HD = 'range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';

// How loud the web plays films (-14 LUFS). Measured over the whole film and then turned up or down as a whole: the mix
// stays what you heard. Very loud moments are held back. A film without sound stays as it is.
const WEB_LOUD = -14;
export async function loudnessOf(file, signal = null) {
  const said = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'], { stderr: true, timeout: 900000, signal });
  const loud = Number(/I:\s*(-?[\d.]+) LUFS/.exec(said.slice(said.lastIndexOf('Summary:')))?.[1]);
  return Number.isFinite(loud) && loud > -69 ? loud : null;
}
async function evenOut(file, signal) {
  const loud = await loudnessOf(file, signal).catch(err => { if (err.stopped) throw err; return null; }), change = loud === null ? 0 : Math.max(-20, Math.min(15, WEB_LOUD - loud));
  if (Math.abs(change) < 0.5) return;
  const next = file.replace(/(\.\w+)$/, `.${process.pid}-even.tmp$1`);
  await making(next, ['-y', '-v', 'error', '-i', file, '-map', '0', '-c:v', 'copy', '-af', `volume=${change.toFixed(2)}dB,alimiter=limit=0.89:level=0,aresample=48000`, '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', next], 900000, signal);
  await fs.rename(next, file).catch(async err => { await fs.rm(next, { force: true }); throw err; });
}

// Any sound as a plain WAV, for the workflows that take one.
// pad: with silence after it, until it is that many seconds.
export async function toWav(file, out, { pad = 0 } = {}) {
  await run('ffmpeg', ['-y', '-v', 'error', ...KNOWN, '-i', file, ...(pad ? ['-af', `apad=whole_dur=${Number(pad).toFixed(2)}`] : []), '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', out], { timeout: 120000 });
  return out;
}

// Any sound, or the sound of a video, as an MP3 of a steady 256 kbps, at most so many seconds of it. Only files that hold
// their own sound: a playlist can point anywhere.
const HOLD_SOUND = 'mp3,wav,flac,ogg,mov,matroska,aac,aiff,asf,avi,mpeg,mpegts,caf,amr,w64,au,ac3,eac3,flv';
export async function toMp3(file, out, { most = 7200 } = {}) {
  await run('ffmpeg', ['-y', '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', HOLD_SOUND, '-t', String(most), '-i', file, '-vn', '-map', '0:a:0', '-map_metadata', '-1', '-ac', '2', '-ar', '48000', '-c:a', 'libmp3lame', '-b:a', '256k', '-f', 'mp3', out], { timeout: 600000 });
  return out;
}

async function hasAudio(file) {
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', ...KNOWN, file]).catch(() => '');
  return /audio/.test(String(out));
}

export async function join(files, out, { audioFrom = null } = {}) {
  const list = `${out}.txt`;
  await fs.writeFile(list, files.map(f => `file '${path.resolve(f).replace(/'/g, "'\\''")}'`).join('\n'));
  const sound = audioFrom ? ['-map', '1:a:0?', '-c:a', 'aac', '-b:a', '160k', '-af', 'apad', '-shortest'] : [];
  try {
    await run('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, ...(audioFrom ? ['-i', audioFrom] : []), '-map', '0:v:0', '-c:v', 'copy', ...sound, '-movflags', '+faststart', out]);
  } finally {
    await fs.rm(list, { force: true });
  }
  return out;
}
