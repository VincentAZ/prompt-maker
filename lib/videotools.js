// Optional help with motion videos, from ffmpeg when this computer has it (Prompt Maker doesn't need it): what's in a
// video (codec, shape, frame rate, black bars), a small H.264 preview the browser can play when it can't play the
// original (H.265 phone videos, mostly), a steady copy of a fast or uneven video, a smooth copy of one that skips, a
// copy without its black bars and a part of a long one. ComfyUI still gets the original unless you pick a copy. And the pieces of a long render joined into one
// video (without ffmpeg, ComfyUI joins them itself, which takes far more memory).
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIP, FPS, layOut } from '../public/film-sound.js';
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

// Resolves with what the command printed (its log, with stderr: true).
function run(cmd, args, { timeout = 300000, stderr = false } = {}) {
  return new Promise((resolve, reject) => {
    let out = '';
    let err = '';
    let child;
    try {
      child = spawn(bin(cmd), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return reject(e);
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(stderr ? err : out);
      else reject(new Error(err.trim().split('\n').pop() || `${cmd} failed (${code})`));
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
      run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,avg_frame_rate,r_frame_rate:stream_side_data=rotation:stream_tags=rotate:format=duration', '-of', 'json', file], { timeout: 30000 }),
      pace(file).catch(() => null),
    ]);
    const data = JSON.parse(json);
    const s = data.streams?.[0];
    if (!s) return null;
    const rate = r => { const [a, b] = String(r || '').split('/').map(Number); return a > 0 && b > 0 ? a / b : null; };
    const rotation = Number(s.side_data_list?.find(x => x.rotation !== undefined)?.rotation ?? s.tags?.rotate ?? 0);
    const turned = Math.abs(rotation) % 180 === 90;
    return {
      codec: s.codec_name || '',
      width: turned ? s.height : s.width,
      height: turned ? s.width : s.height,
      fps: Math.round((rate(s.avg_frame_rate) || rate(s.r_frame_rate) || 0) * 100) / 100 || null,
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
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], { timeout: 60000 });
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
  const log = await run('ffmpeg', ['-v', 'info', '-nostats', '-i', file, '-an', '-vf', 'scale=160:-2,blackframe=amount=98:threshold=32', '-f', 'null', '-'], { timeout: 120000, stderr: true });
  const black = [...log.matchAll(/blackframe.*?frame:(\d+).*?\bt:([\d.]+)/g)].map(m => ({ frame: Number(m[1]), at: Math.round(Number(m[2]) * 100) / 100 }));
  const runs = [];
  for (const b of black) {
    if (runs.length && b.frame === runs.at(-1).at(-1).frame + 1) runs.at(-1).push(b);
    else runs.push([b]);
  }
  return runs.filter(r => r.length <= 3 && r[0].frame > 0 && r.at(-1).frame < frames - 1).flat();
}

// ffmpeg writing the file `out` (the last argument): a run that fails leaves no half-written file behind.
async function making(out, args, timeout) {
  try {
    return await run('ffmpeg', args, timeout ? { timeout } : undefined);
  } catch (err) {
    await removeFile(out).catch(() => {});
    throw err;
  }
}

// One of a file's own tags (ComfyUI keeps its job in "prompt"), or null.
export async function tag(file, key) {
  if (!(await hasFfmpeg())) return null;
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', `format_tags=${key}`, '-of', 'default=nw=1:nk=1', file], { timeout: 30000 }).catch(() => '');
  return out.trim() || null;
}

// A copy of `file` with none of its tags (ComfyUI's job, with the prompt, is one) but `tags`: every stream as it is.
export async function keepOnlyTags(file, out, tags = {}) {
  const mp4 = /\.(mp4|mov|m4v|m4a)$/i.test(out);
  await making(out, ['-y', '-v', 'error', '-i', file, '-map', '0', '-c', 'copy', '-map_metadata', '-1', '-map_chapters', '-1', '-fflags', '+bitexact',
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
  await making(tmp, ['-y', '-v', 'error', '-i', file, '-an', '-vf', "scale='min(720,iw)':-2,fps=24", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp]);
  await fs.rename(tmp, out);
  return out;
}

// The video at a lower frame rate (sound kept), as a new file next to it. Returns the new file's path.
export async function retime(file, fps) {
  const out = path.join(path.dirname(file), `retime-${process.pid}-${Date.now()}.tmp.mp4`);
  await making(out, ['-y', '-v', 'error', '-i', file, '-vf', `fps=${fps}`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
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
  await making(out, ['-y', '-v', 'error', '-i', file, '-vf', vf.join(','), '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out], 3600000);
  return out;
}

// The picture inside black bars (a webcam or screen recording in a wider frame, a letterboxed film), from ffmpeg's
// cropdetect (on an 8-bit copy of the frames: its black level means nothing on a 10-bit phone video) at three points of the video: { width, height, x, y }, or null when the bars are thin or there are none.
export async function bars(file, info) {
  if (!info?.width || !info?.height || !(await hasFfmpeg())) return null;
  const seconds = info.seconds || 1;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const at of [0.2, 0.5, 0.8]) {
    const log = await run('ffmpeg', ['-v', 'info', '-nostats', '-ss', String(Math.max(0, seconds * at - 0.5)), '-i', file, '-t', '1', '-an', '-vf', 'format=yuv420p,cropdetect=limit=24:round=2:reset=0', '-f', 'null', '-'], { timeout: 60000, stderr: true }).catch(() => '');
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
  await making(out, ['-y', '-v', 'error', '-i', file, '-vf', `crop=${even(box.width)}:${even(box.height)}:${box.x}:${box.y}`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
  return out;
}

// A part of the video (from start, this many seconds; sound kept), as a new file next to it. Returns its path.
export async function trim(file, start, seconds) {
  const out = path.join(path.dirname(file), `trim-${process.pid}-${Date.now()}.tmp.mp4`);
  await making(out, ['-y', '-v', 'error', '-ss', String(start), '-i', file, '-t', String(seconds), '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
  return out;
}

// Pieces of one video, as ComfyUI saved them (the same size, frame rate and codec), joined in order into out without
// encoding them again, with the sound of audioFrom (the motion video) when given: cut to the video's length when it's
// longer, and followed by silence when it's shorter (the picture is never cut to the sound).
// The clips of a film one after another in one video, with its sounds under them. clips: [{ file, start, end, id, gain,
// talks }] (a file name alone is a whole video). sounds: the film's, dip: see public/film-sound.js; soundOf(id) → { file,
// seconds, loop }. Encoded once, whatever the sizes, rates and codecs are; short or absent audio gets silence.
export async function concat(files, out, { sounds = [], dip, soundOf = () => null } = {}) {
  if (!files.length) throw new Error('Pick at least one video.');
  const clips = [];
  for (const value of files) {
    const clip = typeof value === 'string' ? { file: value } : value;
    const info = await probe(clip.file);
    if (!info?.width || !info?.height || !info?.seconds) throw new Error(`Couldn't read ${path.basename(clip.file)} as a video.`);
    const start = clip.start ?? 0, end = clip.end ?? info.seconds;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > info.seconds + 0.05 || end - start < 0.0999 || start >= info.seconds) {
      throw Object.assign(new Error('Each clip needs a start and end inside the video, at least 0.1 seconds apart.'), { status: 400 });
    }
    // (The end as it was asked for: it is what the preview went by, and info.seconds is rounded. The last picture stays for the rest.)
    clips.push({ ...clip, id: clip.id ?? `clip${clips.length}`, start, end, info, audio: await hasAudio(clip.file) });
  }
  const plan = layOut({ clips, sounds, dip }, { soundOf }), heard = plan.sounds.filter(s => s.seconds >= 0.02 && s.gain > 0);
  const width = Math.ceil(clips[0].info.width / 2) * 2, height = Math.ceil(clips[0].info.height / 2) * 2;
  const args = ['-y', '-v', 'error'], filters = [], n = x => Number(x.toFixed(6)), plain = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
  for (const clip of clips) args.push('-ss', String(clip.start), '-t', String(clip.end - clip.start + 0.2), '-i', clip.file);
  args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
  for (const s of heard) args.push('-i', soundOf(s.sound).file);
  clips.forEach((clip, i) => {
    const { seconds, gain } = plan.clips[i];
    // (As many pictures as the clip is long; the last one stays when the video runs out of them.)
    filters.push(`[${i}:v]setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${Math.round(seconds * FPS)},setpts=PTS-STARTPTS[v${i}]`);
    filters.push(clip.audio && gain > 0
      ? `[${i}:a]asetpts=PTS-STARTPTS,${plain},atrim=duration=${n(Math.min(seconds, clip.end - clip.start))},apad,atrim=duration=${n(seconds)}${gain === 1 ? '' : `,volume=${n(gain)}`}[a${i}]`
      : `[${clips.length}:a]atrim=duration=${n(seconds)},asetpts=PTS-STARTPTS[a${i}]`);
  });
  filters.push(`${clips.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${clips.length}:v=1:a=1[v][${heard.length ? 'own' : 'a'}]`);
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
  const list = `${out}.txt`, graph = filters.join(';'), make = how => run('ffmpeg', [...args, ...how, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-c:a', 'aac', '-b:a', heard.length ? '256k' : '160k', '-movflags', '+faststart', out], { timeout: 900000 });
  try {
    if (graph.length < 20000) await make(['-filter_complex', graph]);
    else { // (too much for a command line on Windows; ffmpeg 7 renamed the option)
      await fs.writeFile(list, graph);
      await make(['-/filter_complex', list]).catch(err => { if (/filter_complex/.test(err.message)) return make(['-filter_complex_script', list]); throw err; });
    }
  } catch (err) {
    await removeFile(out).catch(() => {});
    throw err;
  } finally { await fs.rm(list, { force: true }); }
  return out;
}

// Any sound as a plain WAV, for the workflows that take one.
export async function toWav(file, out) {
  await run('ffmpeg', ['-y', '-v', 'error', '-i', file, '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', out], { timeout: 120000 });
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
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file]).catch(() => '');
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
