// A film goes through the server as the page sends it: pictures, a shape, words, and what the Library keeps of it.
import { preload, testPort } from './isolate.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const port = await testPort(), base = `http://127.0.0.1:${port}`, data = process.env.PROMPT_MAKER_DATA, words = async () => (await fs.readdir(os.tmpdir())).filter(f => f.startsWith('prompt-maker-words')), before = await words();
await fs.mkdir(path.join(data, 'renders'), { recursive: true });
const videotools = await import('../lib/videotools.js'), { encode } = await import('../lib/png.js'), able = await videotools.hasFfmpeg();
const app = spawn(process.execPath, [...preload, 'server.js'], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
test.after(() => app.kill('SIGTERM'));
const request = async (url, method = 'GET', body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, data: await r.json() };
};
const png = async (w, h, rgba) => { const d = new Uint8Array(w * h * 4); for (let i = 0; i < d.length; i += 4) d.set(rgba, i); d[3] = 0; return Buffer.from(await encode({ width: w, height: h, data: d })).toString('base64'); };
const id = n => String(n).padStart(12, '0');
const colour = (file, t, x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=4:4:iw*${x}:ih*${y},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])];
const like = (a, b, why) => assert(a.every((n, i) => Math.abs(n - b[i]) <= 16), `${why}: ${a} is not ${b}`);

test('a film with a picture, titles and subtitles is saved as the page drew it', async t => {
  if (!able) return t.skip('no ffmpeg');
  for (let i = 0; i < 100; i++) { try { if ((await request('/api/history')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  const renders = path.join(data, 'renders');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x0000C0:s=320x180:r=24:d=2', '-pix_fmt', 'yuv420p', path.join(renders, 'sea.mp4')]);
  await fs.writeFile(path.join(renders, 'red.png'), Buffer.from(await encode({ width: 200, height: 200, data: new Uint8Array(160000).map((_, i) => [192, 0, 0, 255][i % 4]) })));
  const render = (rid, file, kind) => ({ id: rid, files: [{ file, kind, name: file }] });
  await fs.writeFile(path.join(data, 'history.json'), JSON.stringify([{ id: 'entry', createdAt: new Date().toISOString(), theme: 'Example', variations: [{ versions: [{ text: 'Example' }], renders: [render('sea', 'sea.mp4', 'video'), render('red', 'red.png', 'image')] }] }]));
  const title = (n, more) => ({ id: id(n), text: 'Hello', style: 'big', clip: null, at: 0, seconds: 1, x: 0.5, y: 0.5, size: 1, ...more });
  const clips = [{ id: 'sea', clip: id(1), file: 'sea.mp4', start: 0, end: 2 }, { id: 'red', clip: id(2), file: 'red.png', start: 0, end: 1.5, still: true, fit: 'fill', join: 'mix', joinFor: 0.5 }];
  const film = {
    clips, title: 'Words', shape: 'square', captions: { show: true, style: 'plain', lines: {} }, titles: [title(7), title(8, { clip: id(1), at: 9 }), title(9, { text: ' ' })],
    drawn: { titles: { [id(7)]: { left: 490, top: 490, png: await png(100, 100, [255, 255, 255, 255]) }, [id(8)]: null }, captions: { top: 900, pngs: [await png(1080, 60, [255, 255, 0, 255])], all: [{ i: 0, at: 2, till: 2.8 }] } },
  };
  const made = await request('/api/renders/join', 'POST', film);
  assert.equal(made.status, 200, made.data.error);
  const kept = made.data.render, out = path.join(renders, kept.files[0].file);
  assert.equal(kept.size, '1080×1080');
  assert(Math.abs(made.data.seconds - 3) < 0.08, `${made.data.seconds} seconds`);
  like(colour(out, 0.5, 0.5, 0.5), [255, 255, 255], 'the title'); like(colour(out, 1.3, 0.5, 0.5), [0, 0, 192], 'it has gone'); like(colour(out, 0.5, 0.5, 0.05), [0, 0, 0], 'bars');
  like(colour(out, 2.4, 0.5, 0.05), [192, 0, 0], 'the picture fills the film'); like(colour(out, 2.4, 0.3, 0.86), [255, 255, 0], 'the subtitle'); like(colour(out, 2.9, 0.3, 0.86), [192, 0, 0], 'it has gone');
  assert.deepEqual([kept.shape, kept.titles.length, kept.captions.show, kept.joined[1].still, kept.joined[1].join], ['square', 3, true, true, 'mix'], 'it can be edited again');
  assert.equal(kept.even, undefined, 'as loud as it was, unless you ask for it');
  // What can't be drawn or isn't there stops it, and says why; nothing of it stays behind.
  for (const [bad, why] of [[{ drawn: undefined }, /drawn/], [{ drawn: { ...film.drawn, titles: {} } }, /drawn/], [{ shape: 'round' }, /titles or subtitles/], [{ clips: [{ ...clips[0], gain: '0.5' }] }, /each clip/], [{ drawn: { ...film.drawn, captions: { ...film.drawn.captions, all: {} } } }, /drawn/], [{ drawn: { ...film.drawn, captions: { ...film.drawn.captions, all: [{ i: '0', at: 2, till: 3 }] } } }, /drawn/], [{ titles: [title(7, { clip: id(5) })] }, /titles or subtitles/]]) {
    const r = await request('/api/renders/join', 'POST', { ...film, ...bad });
    assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 80)); assert.match(r.data.error, why);
  }
  assert.deepEqual([(await words()).filter(f => !before.includes(f)), (await fs.readdir(renders)).length], [[], 3]);
});

test('colours come out as the page shows them, whatever a clip says about its own', async t => {
  if (!able) return t.skip('no ffmpeg');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prompt-maker-colours-')), at = f => path.join(dir, f), want = [192, 64, 32];
  try {
    await fs.writeFile(at('still.png'), Buffer.from(await encode({ width: 200, height: 200, data: new Uint8Array(160000).map((_, i) => [...want, 255][i % 4]) })));
    // (As a browser reads them: a small video without a word about its colours as the old kind, a large one as HD.)
    const clip = (file, size, matrix, say) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=0xC04020:s=${size}:r=24:d=1`, '-vf', `scale=out_color_matrix=${matrix}:out_range=tv,format=yuv420p,setparams=colorspace=${say || 'unknown'}`, '-c:v', 'libx264', ...(say ? ['-colorspace', say] : []), at(file)]);
    clip('small.mp4', '320x180', 'bt601'); clip('large.mp4', '1280x720', 'bt709'); clip('said.mp4', '1280x720', 'bt601', 'smpte170m');
    assert.deepEqual(await Promise.all(['small.mp4', 'large.mp4', 'said.mp4'].map(async f => (await videotools.probe(at(f))).matrix.replace('unknown', ''))), ['', '', 'smpte170m']);
    for (const shape of [null, 'tall']) {
      const out = at(`film-${shape}.mp4`);
      await videotools.concat([{ file: at('still.png'), start: 0, end: 1, still: true }, { file: at('small.mp4'), fit: 'fill' }, { file: at('large.mp4'), fit: 'fill' }, { file: at('said.mp4'), fit: 'fill' }].map(c => (shape ? { ...c, fit: 'fill' } : c)), out, { shape });
      assert.equal((await videotools.probe(out)).matrix, 'bt709', 'the file says how to read it');
      for (const [i, what] of ['a picture', 'a small video', 'a large one', 'one that says so'].entries()) { const got = colour(out, i + 0.5, 0.5, 0.5); assert(got.every((n, k) => Math.abs(n - want[k]) <= 5), `${what}: ${got}`); }
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a film says how far it is, and can be stopped; nothing of it stays', async t => {
  if (!able) return t.skip('no ffmpeg');
  const renders = path.join(data, 'renders'), had = (await fs.readdir(renders)).length, job = id(77);
  assert.deepEqual((await request(`/api/renders/join/${job}`)).data, { share: null });
  const made = request('/api/renders/join', 'POST', { title: 'Long', shape: 'tall', job, clips: [{ id: 'red', clip: id(2), file: 'red.png', start: 0, end: 600, still: true, fit: 'fill' }] });
  let share = 0;
  for (let i = 0; i < 200 && !(share > 0); i++) { await new Promise(r => setTimeout(r, 50)); share = (await request(`/api/renders/join/${job}`)).data.share; }
  assert(share > 0 && share < 1, `${share}`);
  await request(`/api/renders/join/${job}`, 'DELETE');
  const end = await made;
  assert.deepEqual([end.status, end.data.error], [409, 'Stopped.']);
  assert.deepEqual([(await fs.readdir(renders)).length, (await request(`/api/renders/join/${job}`)).data.share], [had, null]);
});

test('a film plays everywhere: blends stay in the usual format, a phone\'s HDR video comes back to normal light, a very long list of clips fits', async t => {
  if (!able) return t.skip('no ffmpeg');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prompt-maker-plays-')), at = f => path.join(dir, f);
  const format = f => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt,profile', '-of', 'csv=p=0', f]).toString().trim();
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x808080:s=320x180:r=24:d=2', '-pix_fmt', 'yuv420p', at('grey.mp4')]);
    await videotools.concat([{ file: at('grey.mp4') }, { file: at('grey.mp4'), join: 'mix' }, { file: at('grey.mp4'), join: 'mix' }], at('blend.mp4'), {});
    assert.match(format(at('blend.mp4')), /^High,yuv420p$/);
    // What a clip carries unseen (its prompt, where a phone was) stays out of the film.
    execFileSync('ffmpeg', ['-v', 'error', '-i', at('grey.mp4'), '-c', 'copy', '-metadata', 'comment=the prompt', '-metadata', 'title=SECRET', '-metadata', 'location=+40.0000-070.0000/', at('tags.mp4')]);
    await videotools.concat([{ file: at('tags.mp4') }], at('clean.mp4'), { even: true });
    const tags = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', at('clean.mp4')]).toString();
    assert(!/prompt|SECRET|40\.0/.test(tags), tags);
    const filters = execFileSync('ffmpeg', ['-hide_banner', '-filters']).toString();
    if (/ zscale /.test(filters) && / tonemap /.test(filters)) {
      // (A mid grey as HDR stores it is a far smaller number: read as it is, the picture would be much too dark or too light.)
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x808080:s=320x180:r=24:d=1', '-vf', 'format=gbrpf32le,setparams=color_primaries=bt709:color_trc=bt709:colorspace=gbr:range=pc,zscale=t=linear:npl=100,zscale=p=bt2020:t=arib-std-b67:m=bt2020nc:r=tv,format=yuv420p10le', '-c:v', 'libx264', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', at('hdr.mp4')]);
      assert.equal((await videotools.probe(at('hdr.mp4'))).hdr, true);
      await videotools.concat([{ file: at('hdr.mp4') }], at('sdr.mp4'), {});
      const [r, g, b] = colour(at('sdr.mp4'), 0.5, 0.5, 0.5);
      assert(Math.abs(r - 128) < 30 && Math.abs(r - g) < 6 && Math.abs(g - b) < 6, `grey stays grey: ${[r, g, b]}`);
      assert.equal(format(at('sdr.mp4')), 'High,yuv420p');
    }
    await videotools.concat(Array.from({ length: 60 }, () => ({ file: at('grey.mp4'), start: 0, end: 0.2 })), at('many.mp4'), {});
    assert(Math.abs((await videotools.probe(at('many.mp4'))).seconds - 12) < 0.6);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a logo is there from the first picture to the last, and can be edited again', async t => {
  if (!able) return t.skip('no ffmpeg');
  const logo = { id: id(70), text: '', style: 'quiet', picture: { render: 'red', file: 'red.png' }, whole: true, corner: 'tl', solid: 0.5, clip: null, at: 0, seconds: 4, x: 0.1, y: 0.1, size: 1 };
  const film = { title: 'Logo', clips: [{ id: 'sea', clip: id(1), file: 'sea.mp4', start: 0, end: 2 }], titles: [logo], drawn: { titles: { [logo.id]: { left: 20, top: 10, png: await png(60, 40, [0, 255, 0, 255]) } } } };
  const made = await request('/api/renders/join', 'POST', film);
  assert.equal(made.status, 200, made.data.error);
  const out = path.join(data, 'renders', made.data.render.files[0].file);
  for (const at of [0, 1, 1.95]) like(colour(out, at, 0.15, 0.17), [0, 255, 0], `the logo at ${at}`);
  assert.deepEqual(made.data.render.titles, [logo]);
  for (const bad of [{ picture: { render: 'red', file: '../red.png' } }, { picture: undefined }, { clip: id(1) }, { corner: 'up' }, { solid: 2 }, { size: 9 }]) assert.equal((await request('/api/renders/join', 'POST', { ...film, titles: [{ ...logo, ...bad }] })).status, 400, JSON.stringify(bad));
});

test('Stop that is faster than the film still stops it', async t => {
  if (!able) return t.skip('no ffmpeg');
  const had = (await request('/api/history')).data.length, job = id(78);
  await request(`/api/renders/join/${job}`, 'DELETE');
  const r = await request('/api/renders/join', 'POST', { title: 'No', job, clips: [{ id: 'sea', clip: id(1), file: 'sea.mp4', start: 0, end: 1 }] });
  assert.deepEqual([r.status, r.data.error, (await request('/api/history')).data.length], [409, 'Stopped.', had]);
  assert.equal((await request('/api/renders/join', 'POST', { title: 'Yes', job, clips: [{ id: 'sea', clip: id(1), file: 'sea.mp4', start: 0, end: 1 }] })).status, 200, 'the next one goes on');
});
