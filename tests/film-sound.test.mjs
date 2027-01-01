// The sound of a film: what is where, and that the saved video is what the preview plays (public/film-sound.js, lib/videotools.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const data = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-film-sound-'));
process.env.PROMPT_MAKER_DATA = data;
const { DIP, anchor, layOut, loudness, splitClip, withoutClip } = await import('../public/film-sound.js');
const videotools = await import('../lib/videotools.js');
test.after(() => fs.rm(data, { recursive: true, force: true }));

const clip = (id, start, end, more = {}) => ({ id, render: 'r', file: `${id}.mp4`, start, end, ...more });
const sound = (id, kind, more = {}) => ({ id, sound: id, kind, clip: null, at: 0, from: 0, long: null, gain: 1, fadeIn: 0, fadeOut: 0, ...more });
const lengths = { voice: 1.5, bang: 0.5, song: 4 }, soundOf = id => (lengths[id] ? { seconds: lengths[id], loop: false } : null);
const near = (a, b, by = 0.0011) => assert(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('sounds stay with the picture they were put on, music with the film', () => {
  const film = { clips: [clip('a', 1, 4), clip('b', 0, 2)], sounds: [sound('voice', 'speech', { clip: 'b', at: 0.5 }), sound('song', 'music', { fadeOut: 2 })] };
  let plan = layOut(film, { soundOf });
  assert.deepEqual([plan.total, plan.clips.map(c => c.at)], [5, [0, 3]]);
  near(plan.sounds[0].at, 3.5);
  assert.deepEqual([plan.sounds[1].seconds, plan.sounds[1].every], [5, 4], 'music starts again until the film ends');
  assert.deepEqual(plan.dips, [[3.5, 5]]);
  plan = layOut({ ...film, clips: film.clips.toReversed() }, { soundOf });
  near(plan.sounds[0].at, 0.5);
  // Its beginning trimmed off: the sound still starts at the same picture.
  plan = layOut({ ...film, clips: [film.clips[0], clip('b', 0.25, 2)] }, { soundOf });
  near(plan.sounds[0].at, 3.25);
  assert.equal(layOut({ ...film, clips: [film.clips[0], clip('b', 1, 2)] }, { soundOf }).sounds[0].at, 3, 'its picture is cut out: it starts with the clip');
  assert.deepEqual(anchor(layOut(film, { soundOf }), 'effect', 3.5), { clip: 'b', at: 0.5 });
  assert.deepEqual(anchor(layOut(film, { soundOf }), 'effect', 0.5), { clip: 'a', at: 1.5 });
  assert.deepEqual(anchor(layOut(film, { soundOf }), 'music', 3.5), { clip: null, at: 3.5 });
});
test('a sound that is too long says how much is lost; a deleted one takes no time', () => {
  const plan = layOut({ clips: [clip('a', 0, 2)], sounds: [sound('voice', 'speech', { at: 1 }), sound('gone', 'effect'), sound('song', 'music', { from: 3 })] }, { soundOf });
  assert.deepEqual([plan.sounds[0].seconds, plan.sounds[0].over], [1, 0.5]);
  assert.deepEqual([plan.sounds[1].gone, plan.sounds[1].seconds], [true, 0]);
  assert.deepEqual([plan.sounds[2].every, plan.sounds[2].seconds], [1, 2]);
  const late = layOut({ clips: [clip('a', 0, 2)], sounds: [sound('song', 'music', { at: 3 })] }, { soundOf }).sounds[0];
  assert.deepEqual([late.seconds, late.over], [0, 4], 'music that starts after the film ends isn’t heard, and says so');
  assert.equal(layOut({ clips: [], sounds: [sound('voice', 'speech')] }, { soundOf }).sounds[0].over, 0, 'without clips nothing is too long yet');
});
test('music makes room for voices and for clips in which somebody speaks, and doesn’t pump between them', () => {
  const film = { clips: [clip('a', 0, 4), clip('b', 0, 3, { talks: true })], sounds: [sound('voice', 'speech', { at: 0.5 }), sound('v2', 'speech', { at: 2.5 }), sound('song', 'music', { gain: 0.4 })] };
  lengths.v2 = 0.5;
  const plan = layOut(film, { soundOf }), song = plan.sounds[2];
  assert.deepEqual(plan.dips, [[0.5, 3], [4, 7]].map(d => d));
  near(loudness(song, plan.dips, 0.1), 0.4); near(loudness(song, plan.dips, 1), 0.4 * DIP.to); near(loudness(song, plan.dips, 0.375), 0.4 * (1 + DIP.to) / 2);
  assert.deepEqual(layOut({ ...film, dip: false }, { soundOf }).dips, []);
  assert.deepEqual(layOut({ ...film, clips: [film.clips[0], { ...film.clips[1], gain: 0 }] }, { soundOf }).dips, [[0.5, 3]], 'a clip that is silent doesn’t count');
});
test('a clip that goes takes its own sounds along, not one that plays on; a clip in two keeps them on their picture', () => {
  const film = { clips: [clip('a', 0, 2), clip('b', 1, 4)], sounds: [sound('bang', 'effect', { clip: 'a', at: 0.5 }), sound('voice', 'speech', { clip: 'a', at: 1.5 }), sound('song', 'music')] };
  const plan = layOut(film, { soundOf }), left = withoutClip(film, 'a', plan);
  assert.deepEqual(left.clips.map(c => c.id), ['b']);
  assert.deepEqual(left.sounds.map(s => [s.id, s.clip, s.at]), [['voice', 'b', 1], ['song', null, 0]]);
  const two = splitClip(film, plan, 1, 'c');
  assert.deepEqual(two.clips.map(c => [c.id, c.start, c.end]), [['a', 0, 1], ['c', 1, 2], ['b', 1, 4]]);
  assert.deepEqual(two.sounds.map(s => s.clip), ['a', 'c', null]);
  for (const t of [0.05, 0.102, 1.9]) assert.equal(splitClip(film, plan, t, 'c'), null, `${t}: too close to its edge`);
  assert.equal(withoutClip(film, 'a', layOut(film)).sounds.length, 1, 'a sound that was deleted goes along');
  assert.equal(withoutClip(film, 'a', layOut(film), true).sounds.length, 3, 'one that isn’t known yet stays');
  assert.deepEqual(layOut({ ...film, ...two }, { soundOf }).sounds.map(s => s.at), plan.sounds.map(s => s.at), 'nothing is heard at another moment');
});

test('the saved video sounds like the preview: levels, moments, fades, repeats and room for the voice', async t => {
  if (!(await videotools.hasFfmpeg())) return t.skip('no ffmpeg');
  const make = (name, ...args) => { const file = path.join(data, name); execFileSync('ffmpeg', ['-y', '-v', 'error', ...args, file]); return file; };
  const tone = (hz, long, level = 0.25) => ['-f', 'lavfi', '-i', `aevalsrc=${level}*sin(2*PI*${hz}*t):s=48000:d=${long}`];
  const video = (name, long, hz) => make(name, '-f', 'lavfi', '-i', `color=gray:s=64x64:r=30:d=${long}`, ...(hz ? tone(hz, long) : []), '-pix_fmt', 'yuv420p');
  const files = { voice: make('voice.wav', ...tone(1000, 1.5)), bang: make('bang.wav', ...tone(3000, 0.5)), song: make('song.wav', ...tone(400, 4)) };
  const film = {
    clips: [clip('a', 0.5, 4.02, { gain: 0.5 }), clip('b', 0, 3)],
    sounds: [sound('voice', 'speech', { clip: 'a', at: 2 }), sound('bang', 'effect', { clip: 'b', at: 1, gain: 0.8, long: 0.3 }), sound('song', 'music', { gain: 0.6, fadeIn: 1, fadeOut: 2 })],
  };
  const plan = layOut(film, { soundOf }), out = path.join(data, 'film.mp4');
  const clips = [{ ...film.clips[0], file: video('a.mp4', 5, 150) }, { ...film.clips[1], file: video('b.mp4', 3) }];
  await videotools.concat(clips, out, { sounds: film.sounds, soundOf: id => ({ ...soundOf(id), file: files[id] }) });
  const info = await videotools.probe(out);
  assert.equal(info.frames, Math.round(plan.total * 24), 'as many pictures as planned');
  near(info.seconds, plan.total, 0.05);
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1e8 }), heard = new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length - pcm.length % 4));
  // How strong one tone is around a moment (0.25 is a tone at full level).
  const strength = (hz, at) => { let re = 0, im = 0; const n = 1920, from = Math.round(at * 48000) - n / 2; for (let i = 0; i < n; i++) { const w = 2 * Math.PI * hz * i / 48000, x = heard[from + i] || 0; re += x * Math.cos(w); im += x * Math.sin(w); } return 2 * Math.hypot(re, im) / n / 0.25; };
  for (let at = 0.1; at < plan.total - 0.1; at += 0.15) {
    for (const [hz, s] of [[1000, plan.sounds[0]], [3000, plan.sounds[1]], [400, plan.sounds[2]]]) {
      if ([s.at, s.at + s.seconds].some(edge => Math.abs(edge - at) < 0.05)) continue;
      const planned = loudness(s, plan.dips, at), is = strength(hz, at);
      assert(Math.abs(planned - is) < 0.05, `${s.id} at ${at.toFixed(2)}: planned ${planned.toFixed(2)}, heard ${is.toFixed(2)}`);
    }
    if (Math.abs(at - plan.clips[1].at) > 0.05) near(strength(150, at), at < plan.clips[1].at ? 0.5 : 0, 0.05);
  }
});

test('sixty clips and sixty sounds, and the sound of a loud film is never torn', async t => {
  if (!(await videotools.hasFfmpeg())) return t.skip('no ffmpeg');
  const loud = path.join(data, 'loud.wav'), one = path.join(data, 'one.mp4'), out = path.join(data, 'many.mp4');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.9*sin(2*PI*300*t):s=44100:d=2', loud]);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=32x32:r=24:d=1', '-pix_fmt', 'yuv420p', one]);
  const clips = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, file: one, start: 0.1, end: 0.6 })), sounds = Array.from({ length: 60 }, (_, i) => sound(`s${i}`, i % 3 ? 'speech' : 'music', { clip: i % 3 ? `c${i}` : null, at: 0.1 }));
  await videotools.concat(clips, out, { sounds, soundOf: () => ({ file: loud, seconds: 2 }) });
  near((await videotools.probe(out)).seconds, 30, 0.06);
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-ac', '2', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1e9 });
  let most = 0; for (let i = 0; i + 4 <= pcm.length; i += 4) most = Math.max(most, Math.abs(pcm.readFloatLE(i)));
  assert(most > 0.5 && most <= 1.05, `the loudest moment: ${most}`);
  assert.deepEqual((await fs.readdir(data)).filter(f => f.endsWith('.txt')), []);
});

test('every clip lasts as long in the saved video as in the preview, whatever its frame rate', async t => {
  if (!(await videotools.hasFfmpeg())) return t.skip('no ffmpeg');
  const file = path.join(data, 'ntsc.mp4'), out = path.join(data, 'ntsc-out.mp4'), long = 128 * 1001 / 30000; // (4.27093 seconds; two decimals would lose a picture)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=64x64:r=30000/1001', '-frames:v', '128', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
  const clips = ['a', 'b', 'c'].map(id => ({ id, file, start: 0, end: long }));
  await videotools.concat(clips, out);
  const frames = Number(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', out]).toString());
  assert.equal(frames, Math.round(layOut({ clips }).total * 24));
});
test('a file of your own has to hold its own sound: a playlist is refused', async t => {
  if (!(await videotools.hasFfmpeg())) return t.skip('no ffmpeg');
  const tone = path.join(data, 'tone.wav'), list = path.join(data, 'list.mp3');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', tone]);
  await videotools.toMp3(tone, path.join(data, 'tone.mp3'));
  assert((await fs.stat(path.join(data, 'tone.mp3'))).size > 10000);
  for (const text of ["ffconcat version 1.0\nfile 'tone.wav'\n", '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\ntone.wav\n#EXT-X-ENDLIST\n']) {
    await fs.writeFile(list, text);
    await assert.rejects(videotools.toMp3(list, path.join(data, 'no.mp3')));
  }
});
