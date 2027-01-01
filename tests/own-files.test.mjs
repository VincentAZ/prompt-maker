// Videos and pictures from your computer: whatever a phone or a camera makes comes in as something every page can show.
import { preload, testPort } from './isolate.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const port = await testPort(), base = `http://127.0.0.1:${port}`, data = process.env.PROMPT_MAKER_DATA, renders = path.join(data, 'renders');
await fs.mkdir(renders, { recursive: true });
const videotools = await import('../lib/videotools.js'), { encode } = await import('../lib/png.js'), able = await videotools.hasFfmpeg();
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prompt-maker-own-')), at = f => path.join(dir, f);
const app = spawn(process.execPath, [...preload, 'server.js'], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
test.after(async () => { app.kill('SIGTERM'); await fs.rm(dir, { recursive: true, force: true }); });
const ask = async (url, options) => { const r = await fetch(base + url, options); return { status: r.status, data: await r.json() }; };
const send = async (file, { name = path.basename(file), job = '' } = {}) => ask(`/api/own/video?${new URLSearchParams({ name, job })}`, { method: 'POST', body: await fs.readFile(file) });
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const about = f => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,pix_fmt:format_tags:stream_tags', '-of', 'json', f]));
const colour = (file, t, x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=4:4:iw*${x}:ih*${y},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])];
for (let i = 0; i < 100; i++) { try { if ((await ask('/api/history')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
const has = encoder => execFileSync('ffmpeg', ['-hide_banner', '-encoders']).toString().includes(` ${encoder} `);

test('every kind of video comes in, upright and ready to cut', async t => {
  if (!able) return t.skip('no ffmpeg');
  const sound = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1'], top = (size, more = '') => ['-f', 'lavfi', '-i', `color=blue:s=${size}:r=30:d=1,drawbox=0:0:iw/4:ih:red:fill${more}`];
  const kinds = [['plain.mp4', [...top('320x180'), ...sound, '-pix_fmt', 'yuv420p', '-c:a', 'aac'], 320, 180], ['a GIF.gif', [...top('200x100')], 200, 100], ['old.avi', [...top('321x181'), ...sound, '-c:v', 'mpeg4', '-c:a', 'libmp3lame'], 320, 180]];
  if (has('prores_ks')) kinds.push(['camera.mov', [...top('320x180'), ...sound, '-c:v', 'prores_ks', '-pix_fmt', 'yuv422p10le', '-c:a', 'pcm_s16le'], 320, 180]);
  if (has('mpeg2video')) kinds.push(['tape.mpg', [...top('320x240'), ...sound, '-c:v', 'mpeg2video', '-flags', '+ilme+ildct', '-top', '1'], 320, 240]);
  if (has('libvpx-vp9')) kinds.push(['screen.webm', [...top('320x180'), '-c:v', 'libvpx-vp9', '-deadline', 'realtime'], 320, 180]);
  for (const [name, args, width, height] of kinds) {
    ffmpeg(...args, at(name));
    const r = await send(at(name));
    assert.equal(r.status, 200, `${name}: ${r.data.error}`);
    const { entry } = r.data, render = entry.variations[0].renders[0], out = path.join(renders, render.files[0].file), now = about(out), v = now.streams.find(s => s.codec_type === 'video');
    assert.deepEqual([v.codec_name, v.pix_fmt, render.size, entry.modelKind, entry.joined, entry.brought, render.own], ['h264', 'yuv420p', `${width}×${height}`, 'video', true, true, true], name);
    assert.equal(entry.theme, name.replace(/\.\w+$/, ''));
    const [r1, , b1] = colour(out, 0.5, 0.1, 0.5), [r2, , b2] = colour(out, 0.5, 0.7, 0.5);
    assert(r1 > 180 && b1 < 80 && r2 < 80 && b2 > 180, `${name}: red on the left, blue on the right`);
  }
});

test('a phone’s video: filmed upright, in HDR, with the place it was made', async t => {
  if (!able || !has('libx265')) return t.skip('no ffmpeg with HEVC');
  ffmpeg('-f', 'lavfi', '-i', 'color=0x808080:s=320x180:r=30:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-vf', 'format=yuv420p10le', '-c:v', 'libx265', '-tag:v', 'hvc1', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-c:a', 'aac', at('flat.mov'));
  ffmpeg('-display_rotation', '90', '-i', at('flat.mov'), '-c', 'copy', '-metadata', 'location=+40.0000-070.0000/', '-metadata', 'make=Phone', '-movflags', 'use_metadata_tags', at('IMG_2041.MOV'));
  assert.equal((await videotools.probe(at('IMG_2041.MOV'))).width, 180, 'it is upright to begin with');
  const r = await send(at('IMG_2041.MOV'));
  assert.equal(r.status, 200, r.data.error);
  const render = r.data.entry.variations[0].renders[0], out = path.join(renders, render.files[0].file), now = about(out), info = await videotools.probe(out);
  assert.deepEqual([render.size, r.data.entry.theme, info.codec, info.hdr], ['180×320', 'IMG 2041', 'h264', false]);
  assert(now.streams.some(s => s.codec_type === 'audio'), 'with its sound');
  assert(!/40\.0|Phone/.test(JSON.stringify(now)), `nothing hidden: ${JSON.stringify(now)}`);
  // And it goes in a film.
  const film = await ask('/api/renders/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Mine', shape: 'tall', fps: 30, clips: [{ id: render.id, clip: '000000000001', file: render.files[0].file, start: 0, end: 0.8 }] }) });
  assert.deepEqual([film.status, film.data.render?.size, film.data.render?.fps, render.fps], [200, '1080×1920', 30, 30], film.data.error);
  const whole = await videotools.probe(path.join(renders, film.data.render.files[0].file));
  assert.deepEqual([whole.fps, whole.frames], [30, 24], 'as many pictures a second as it was filmed with');
});

test('what can’t come in says why and leaves nothing behind', async t => {
  if (!able) return t.skip('no ffmpeg');
  const had = (await ask('/api/history')).data.length, files = (await fs.readdir(renders)).length;
  await fs.writeFile(at('words.mp4'), 'these are words, not a video');
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', at('only sound.m4a'));
  await fs.writeFile(at('elsewhere.m3u8'), `#EXTM3U\n#EXTINF:1,\n${at('only sound.m4a')}\n`);
  for (const [f, why] of [['words.mp4', /can’t be read as a video/], ['only sound.m4a', /only has sound.*Add sound/], ['elsewhere.m3u8', /can’t be read as a video/]]) { const r = await send(at(f)); assert.equal(r.status, 400, f); assert.match(r.data.error, why); }
  const empty = await ask('/api/own/video?name=x.mp4', { method: 'POST', body: '' });
  assert.equal(empty.status, 400);
  // Stop, before it is here and while it is being made ready.
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=20', '-c:v', 'mpeg4', '-q:v', '5', at('long.avi'));
  const job = '000000000042', going = send(at('long.avi'), { job });
  let share = null;
  for (let i = 0; i < 200 && !(share > 0); i++) { await new Promise(r => setTimeout(r, 25)); share = (await ask(`/api/renders/join/${job}`)).data.share; }
  assert(share > 0 && share < 1, `it says how far it is: ${share}`);
  await ask(`/api/renders/join/${job}`, { method: 'DELETE' });
  const r = await going;
  assert.deepEqual([r.status, r.data.error], [409, 'Stopped.']);
  assert.deepEqual([(await ask('/api/history')).data.length, (await fs.readdir(renders)).length], [had, files]);
});

test('a picture comes in as it is', async () => {
  const bytes = Buffer.from(await encode({ width: 40, height: 20, data: new Uint8Array(3200).fill(200) }));
  const r = await ask('/api/own/picture?name=my_logo.png&width=40&height=20', { method: 'POST', body: bytes });
  assert.equal(r.status, 200, r.data.error);
  const render = r.data.entry.variations[0].renders[0];
  assert.deepEqual([r.data.entry.theme, render.size, render.files[0].kind], ['my logo', '40×20', 'image']);
  assert(bytes.equals(await fs.readFile(path.join(renders, render.files[0].file))));
  assert.equal((await ask('/api/own/picture?name=x.png&width=40&height=20', { method: 'POST', body: 'no picture' })).status, 400);
});

// ---------- what a file says about where and by whom it was made ----------
const part = (mark, body) => { const head = Buffer.alloc(4); head.writeUInt16BE(0xff00 | mark, 0); head.writeUInt16BE(body.length + 2, 2); return Buffer.concat([head, body]); };
const text = s => Buffer.from(s, 'latin1');

test('a photo loses what it says of its maker, and keeps its picture and its colours', async () => {
  const { bare } = await import('../lib/own-files.js');
  const picture = Buffer.concat([part(0xda, text('scan')), text('pixels'), Buffer.from([0xff, 0xd9])]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe1, text('Exif\0\0 GPS 40.0 -70.0')), part(0xe1, text('http://ns.adobe.com/xap/1.0/\0 by Somebody')), part(0xe2, text('ICC_PROFILE\0\x01\x01Display P3')), part(0xfe, text('a remark')), picture, text('a film behind the photo, GPS')]);
  const left = bare(jpeg, 'jpg').toString('latin1');
  assert(!/GPS|Somebody|a remark|behind/.test(left), left);
  assert(/Display P3/.test(left) && left.endsWith('pixels\xff\xd9'));
  const chunk = (type, body) => { const b = Buffer.alloc(12 + body.length); b.writeUInt32BE(body.length, 0); b.write(type, 4, 'latin1'); body.copy(b, 8); return b; };
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.alloc(13)), chunk('iCCP', text('P3')), chunk('tEXt', text('Author Somebody')), chunk('eXIf', text('GPS')), chunk('IDAT', text('pixels')), chunk('IEND', Buffer.alloc(0))]);
  const clean = bare(png, 'png').toString('latin1');
  assert(!/Somebody|GPS/.test(clean) && /iCCP/.test(clean) && /pixels/.test(clean) && /IEND/.test(clean));
  const riff = (type, body) => { const b = Buffer.alloc(8 + body.length + body.length % 2); b.write(type, 0, 'latin1'); b.writeUInt32LE(body.length, 4); body.copy(b, 8); return b; };
  const inside = Buffer.concat([text('WEBP'), riff('VP8X', Buffer.from([0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0])), riff('VP8 ', text('pixels')), riff('EXIF', text('GPS')), riff('XMP ', text('Somebody'))]), head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(inside.length, 4);
  const webp = bare(Buffer.concat([head, inside]), 'webp');
  assert(!/GPS|Somebody/.test(webp.toString('latin1')) && /pixels/.test(webp.toString('latin1')));
  assert.equal(webp.readUInt32LE(4), webp.length - 8, 'and it says how long it is now');
  assert.equal(webp[20] & 0x0c, 0, 'and no longer that there is more in it');
});

test('an iPhone’s photo: which way up it is, and its colours', async () => {
  const { heldBy, isHeic } = await import('../lib/heic.js');
  const box = (type, ...bodies) => { const body = Buffer.concat(bodies), b = Buffer.alloc(8); b.writeUInt32BE(8 + body.length, 0); b.write(type, 4, 'latin1'); return Buffer.concat([b, body]); }, zero = Buffer.alloc(4), two = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
  const photo = (...traits) => Buffer.concat([box('ftyp', text('heic'), zero, text('mif1heic')), box('meta', zero, box('pitm', zero, two(49)), box('iprp',
    box('ipco', box('ispe', zero, zero, zero), ...traits),
    box('ipma', zero, Buffer.from([0, 0, 0, 2]), two(1), Buffer.from([1, 1]), two(49), Buffer.from([traits.length, ...traits.map((_, i) => 0x80 | i + 2)]))))]);
  const turned = photo(box('irot', Buffer.from([3])), box('imir', Buffer.from([1])), box('colr', text('profDisplay P3')));
  assert(isHeic(turned) && !isHeic(text('not a photo at all')));
  const { turns, mirror, icc } = heldBy(turned);
  assert.deepEqual([turns, mirror, icc.toString()], [3, 'h', 'Display P3']);
  assert.deepEqual(heldBy(photo()), { turns: 0, mirror: '', icc: null });
  for (let n = 0; n < turned.length; n += 7) heldBy(turned.subarray(0, n)); // (cut short it says less, and never fails)
  const r = await fetch(`${base}/api/own/heic`, { method: 'POST', body: turned }), said = await r.json();
  assert.equal(r.status, able ? 415 : 400); assert.match(said.error, able ? /JPEG/ : /ffmpeg/); assert(!said.error.includes(path.sep), said.error);
});

test('your own file, deleted, can be brought back', async () => {
  const card = (await ask('/api/history')).data.find(e => e.brought);
  if (!card) return;
  const away = await ask('/api/deleted', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entry: card.id }) });
  assert.equal(away.status, 200, away.data.error);
  assert(!(await ask('/api/history')).data.some(e => e.id === card.id));
  assert.equal(await fs.stat(path.join(renders, card.variations[0].renders[0].files[0].file)).then(() => true, () => false), true, 'it can be brought back');
});
