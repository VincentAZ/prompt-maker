import { sandbox } from './isolate.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as store from '../lib/store.js';
import { requireLocal, status, list, create, prepare, copy, avoid, changeDownloads } from '../lib/save-to.js';

const home = path.join(sandbox, 'home');
assert.equal(os.homedir(), home);
assert.equal(store.DATA_DIR, path.join(sandbox, 'data'));
await store.init();
const picture = { file: 'sample_0.png', name: 'Blue sky.png' };
const video = { file: 'film_0.mp4', name: 'Film.mp4' };
const render = file => path.join(store.RENDERS_DIR, file);
await fs.writeFile(render(picture.file), 'picture');
await fs.writeFile(render(video.file), 'video');
const temp = () => fs.mkdtemp(path.join(home, 'Album-'));

async function save(dir, files = [picture], id) {
  const events = [];
  await copy(await prepare({ dir, files, id }), path.join, { signal: new AbortController().signal, send: e => events.push(e) });
  assert.equal(events.shift().type, 'start');
  const done = events.pop();
  assert.equal(done.done, true);
  assert.deepEqual(events.map(e => e.index), files.map((_, i) => i));
  assert.equal(done.saved, events.filter(e => e.name).length);
  return events;
}

test('only local sockets can use the chooser, regardless of headers', () => {
  const request = remoteAddress => ({ socket: { remoteAddress }, headers: { 'x-forwarded-for': '127.0.0.1' } });
  for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) requireLocal(request(ip));
  for (const ip of ['192.0.2.1', '::ffff:192.0.2.1', '2001:db8::1', undefined])
    assert.throws(() => requireLocal(request(ip)), { status: 403, message: /only on this computer/ });
});

test('ComfyUI\'s own folders are refused, the folders around and beside them are not', async t => {
  const comfy = await temp(), output = path.join(comfy, 'output'), dated = path.join(output, '2026-12-30'), beside = path.join(comfy, 'keep');
  for (const dir of [dated, beside]) await fs.mkdir(dir, { recursive: true });
  avoid(async () => [output, path.join(comfy, 'not-there')]);
  t.after(() => avoid(async () => []));
  for (const dir of [output, dated]) {
    await assert.rejects(list({ dir }), { status: 403, message: /ComfyUI keeps its own pictures/ });
    await assert.rejects(prepare({ dir, files: [picture] }), { status: 403 });
  }
  assert.deepEqual((await list({ dir: comfy })).folders.map(f => f.name), ['keep', 'output'], 'the folder around it still opens');
  await save(beside);
  assert.deepEqual(await fs.readdir(beside), [picture.name], 'a folder beside it takes the copy');
  assert.deepEqual(await fs.readdir(dated), [], 'nothing was written where a delete would clear it');
  // A ComfyUI nobody told the app about: its folder is known by what is in it.
  avoid(async () => []);
  await save(output);
  await fs.rm(path.join(output, picture.name));
  await fs.writeFile(path.join(comfy, 'main.py'), '');
  await fs.mkdir(path.join(comfy, 'custom_nodes'));
  for (const dir of [output, dated]) await assert.rejects(prepare({ dir, files: [picture] }), { status: 403, message: /ComfyUI keeps its own pictures/ });
  await save(beside);
});

test('Cancel during a copy counts that file and leaves the rest alone', async t => {
  const dir = await temp();
  const controller = new AbortController(), events = [];
  const original = fs.copyFile;
  t.mock.method(fs, 'copyFile', async (...args) => {
    controller.abort();
    return original(...args);
  });
  await copy(await prepare({ dir, files: [picture, video] }), path.join, {
    runId: 'saving', signal: controller.signal, send: e => events.push(e),
  });
  assert.deepEqual(events[0], { type: 'start', runId: 'saving' });
  assert.equal(events.length, 3);
  assert.equal(events[1].name, picture.name);
  assert.equal(events[2].done, true);
  assert.equal(events[2].saved, 1);
  assert.deepEqual(await fs.readdir(dir), [picture.name]);
  assert.equal((await status()).last.dir, dir);
});

for (const operation of ['mkdir', 'copyFile', 'link', 'fallback']) test('a folder swap at ' + operation + ' cannot redirect a write',
  { skip: process.platform !== 'linux' }, async t => {
    const dir = await temp(), moved = dir + '-moved';
    const { id } = await list({ dir });
    const method = operation === 'fallback' ? 'copyFile' : operation;
    const original = fs[method];
    let swapped = false;
    if (operation === 'fallback') t.mock.method(fs, 'link', async () => {
      throw Object.assign(new Error(), { code: 'ENOTSUP' });
    });
    t.mock.method(fs, method, async (...args) => {
      const out = args[method === 'mkdir' ? 0 : 1];
      if (!swapped && (operation !== 'fallback' || path.basename(out) === picture.name)) {
        await fs.rename(dir, moved);
        await fs.symlink(store.DATA_DIR, dir);
        swapped = true;
      }
      assert.equal(await fs.realpath(path.dirname(out)), swapped ? moved : dir);
      return original(...args);
    });
    const before = await fs.readdir(store.DATA_DIR);
    if (operation === 'mkdir') await assert.rejects(create({ dir, id, name: 'Album' }), { status: 403 });
    else assert.match((await save(dir, [picture], id))[0].error, /outside/);
    assert(swapped);
    assert.deepEqual(await fs.readdir(store.DATA_DIR), before);
    assert.deepEqual(await fs.readdir(moved), operation === 'mkdir' ? ['Album'] : operation === 'copyFile' ? [] : [picture.name]);
  });

test('places exist, subfolders are visible folders in natural order, creation takes one plain name', async () => {
  const dir = path.join(home, 'Pictures');
  await fs.mkdir(dir);
  for (const name of ['Photo 10', 'Photo 2', '.private']) await fs.mkdir(path.join(dir, name));
  await fs.writeFile(path.join(dir, 'Notes'), '');
  await fs.symlink(store.DATA_DIR, path.join(dir, 'link'), 'junction');
  const { places } = await status(true);
  assert.equal(places[0].dir, dir);
  assert.equal(places[1].dir, home);
  assert.deepEqual((await list({ dir })).folders.map(f => f.name), ['Photo 2', 'Photo 10']);
  for (const name of ['.', '..', '  ', '.hidden', 'a/b', 'a\\b', '../escape', 'NUL', 'x:', 'a'.repeat(256)])
    await assert.rejects(create({ dir, name }), { status: 400 });
  const made = await create({ dir, name: 'New album' });
  assert.equal(made.dir, path.join(dir, 'New album'));
  assert.equal(made.crumbs.at(-2).dir, dir);
  await assert.rejects(create({ dir, name: 'New album' }), { status: 409 });
});

test('refuse app and data folders including links, files, missing and replaced folders', async () => {
  const dir = await temp();
  const alias = path.join(dir, 'alias');
  await fs.symlink(store.RENDERS_DIR, alias, 'junction');
  for (const blocked of [store.DATA_DIR, store.RENDERS_DIR, import.meta.dirname, alias]) {
    await assert.rejects(save(blocked), { status: 403 });
    await assert.rejects(create({ dir: blocked, name: 'Folder' }), { status: 403 });
    await assert.rejects(list({ dir: blocked }), { status: 403 });
  }
  await assert.rejects(save(path.join(dir, 'absent')), { status: 404 });
  await assert.rejects(save('relative'), { status: 400 });
  const file = path.join(dir, 'file');
  await fs.writeFile(file, '');
  await assert.rejects(save(file), { status: 404 });
  const { id } = await list({ dir });
  await fs.rename(dir, dir + '-old');
  await fs.mkdir(dir);
  await assert.rejects(save(dir, [picture], id), { status: 404 });
  await assert.rejects(create({ dir, id, name: 'Folder' }), { status: 404 });
  assert.deepEqual(await fs.readdir(dir), []);
});

test('a read-only destination cannot be used for either kind of write', async t => {
  const dir = await temp();
  const access = fs.access;
  t.mock.method(fs, 'access', async (p, mode) => {
    if (p === dir && mode & fs.constants.W_OK) throw Object.assign(new Error(), { code: 'EACCES' });
    return access(p, mode);
  });
  await assert.rejects(save(dir), { status: 403 });
  await assert.rejects(create({ dir, name: 'Album' }), { status: 403 });
  assert.deepEqual(await fs.readdir(dir), []);
});

test('a link cannot substitute another directory for the renders folder', async () => {
  const dir = await temp();
  const elsewhere = await temp();
  await fs.writeFile(path.join(elsewhere, picture.file), 'outside');
  const backup = store.RENDERS_DIR + '-old';
  await fs.rename(store.RENDERS_DIR, backup);
  try {
    await fs.symlink(elsewhere, store.RENDERS_DIR, 'junction');
    assert((await save(dir))[0].error);
    assert.deepEqual(await fs.readdir(dir), []);
  } finally {
    await fs.unlink(store.RENDERS_DIR);
    await fs.rename(backup, store.RENDERS_DIR);
  }
});

test('no overwrites, including a name taken by a link and simultaneous saves', async () => {
  const dir = await temp();
  const file = path.join(dir, picture.name);
  await fs.writeFile(file, 'keep me');
  await fs.symlink(file, path.join(dir, 'Blue sky (2).png'));
  const results = await Promise.all([save(dir), save(dir)]);
  assert.deepEqual(results.flat().map(e => e.name).sort(), ['Blue sky (3).png', 'Blue sky (4).png']);
  assert.equal(await fs.readFile(file, 'utf8'), 'keep me');
  assert((await fs.lstat(path.join(dir, 'Blue sky (2).png'))).isSymbolicLink());
  for (const { name } of results.flat()) assert.equal(await fs.readFile(path.join(dir, name), 'utf8'), 'picture');
});

test('clean friendly names, bound UTF-8 length and retain the original extension', async () => {
  const dir = await temp();
  const names = ['../escape.exe', 'x/y\\z.jpg', '.hidden.png', 'CON.png', '🎥'.repeat(300) + '.mov'];
  const results = await save(dir, names.map(name => ({ ...video, name })));
  for (const { name } of results) {
    assert(!/^[.]|[/\\]|^CON\./i.test(name));
    assert(Buffer.byteLength(name) <= 255);
    assert.equal(path.extname(name), '.mp4');
    assert.equal(await fs.readFile(path.join(dir, name), 'utf8'), 'video');
  }
  assert.equal((await fs.readdir(dir)).length, names.length);
});

test('one missing or invalid source does not stop the remaining renders', async () => {
  const dir = await temp();
  await fs.symlink(path.join(store.DATA_DIR, 'settings.json'), render('link.png'));
  await fs.writeFile(render('notes.txt'), 'private');
  await fs.mkdir(render('folder.png'));
  const bad = ['../sample_0.png', '..\\sample_0.png', '../settings.json', 'missing.png', 'link.png', 'notes.txt', 'folder.png', render(picture.file)];
  const events = await save(dir, [picture, ...bad.map(file => ({ file })), video]);
  assert.equal(events[0].name, picture.name);
  assert(events.slice(1, -1).every(e => e.error && !e.name));
  assert.equal(events.at(-1).name, video.name);
  assert.deepEqual((await fs.readdir(dir)).sort(), [picture.name, video.name]);
});

test('an unavailable folder stays remembered across page and chooser loads until Forget', async () => {
  const dir = await temp();
  await save(dir);
  await store.updateSettings({ saveToFolder: home, dodWipe: false });
  assert.equal((await status()).last.dir, dir);
  await fs.rename(dir, dir + '-gone');
  for (const withPlaces of [false, true]) {
    const info = await status(withPlaces);
    assert.equal(info.last, null);
    assert.equal(info.lastUnavailable, true);
  }
  assert.equal((await store.getSettings()).saveToFolder, dir);
  await fs.rename(dir + '-gone', dir);
  assert.equal((await status(true)).last.dir, dir);
  await store.setSaveToFolder(null);
  assert.equal((await status()).last, null);
  assert.equal((await status()).lastUnavailable, false);
  assert.equal((await store.getSettings()).saveToFolder, undefined);
});

test('downloads: ask by default, a folder of their own, and pictures or recipes the page made', async () => {
  const usual = path.join(home, 'Downloads');
  await fs.mkdir(usual, { recursive: true });
  assert.deepEqual((await status()).downloads, { ask: true, dir: usual, shown: path.join('~', 'Downloads'), chosen: false });
  const go = async files => {
    const events = [];
    await copy(await prepare({ download: true, files }), path.join, { signal: new AbortController().signal, send: e => events.push(e) });
    return events.filter(e => e.index !== undefined);
  };
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('rest')]);
  const made = { name: 'pose-1.png', picture: 'data:image/png;base64,' + png.toString('base64') };
  await go([picture, made, made, { name: 'krea.json', json: '{"a":1}' }]);
  assert.deepEqual((await fs.readdir(usual)).sort(), [picture.name, 'krea.json', 'pose-1 (2).png', 'pose-1.png'].sort());
  assert((await fs.readFile(path.join(usual, 'pose-1.png'))).equals(png));
  // Nothing but a PNG or JSON, whatever it is called, and never outside the folder.
  const odd = await go([{ name: 'run.sh', picture: Buffer.from('#!/bin/sh').toString('base64') }, { name: 'x.json', json: 'no' }, { name: 'none' }, { name: '../../up.sh', json: '{}' }]);
  assert.deepEqual(odd.map(e => Boolean(e.error)), [true, true, true, false]);
  assert(!odd[3].name.includes('/') && odd[3].name.endsWith('.json'));
  assert.equal((await status()).last, null, 'Save to… keeps its own folder');

  const dir = await temp();
  assert.deepEqual(await changeDownloads({ dir, ask: false }), { ask: false, dir, shown: path.join('~', path.basename(dir)), chosen: true });
  await go([video]);
  assert.deepEqual(await fs.readdir(dir), [video.name]);
  await assert.rejects(changeDownloads({ dir: store.DATA_DIR }), { status: 403 });
  await fs.rename(dir, dir + '-away');
  assert.equal((await status()).downloads.dir, null, 'said, never sent somewhere else');
  await assert.rejects(prepare({ download: true, files: [video] }), { status: 404 });
  await changeDownloads({ dir: null, ask: true });
  assert.equal((await status()).downloads.dir, usual);
});

for (const code of ['ENOSPC', 'ENODEV']) test(code + ' stops a batch and leaves only completed files', async t => {
  const dir = await temp();
  const original = fs.copyFile;
  let attempts = 0;
  t.mock.method(fs, 'copyFile', async (from, to, flags) => {
    if (await fs.realpath(path.dirname(to)) !== dir) return original(from, to, flags);
    assert.equal(flags, fs.constants.COPYFILE_EXCL);
    if (++attempts === 1) return original(from, to, flags);
    await fs.writeFile(to, 'partial', { flag: 'wx' });
    throw Object.assign(new Error(code), { code });
  });
  const events = await save(dir, [picture, video, picture]);
  assert.equal(attempts, 2);
  assert.match(events[1].error, code === 'ENOSPC' ? /space/ : /gone/);
  assert.equal(events[2].error, events[1].error);
  assert.deepEqual(await fs.readdir(dir), [picture.name]);
});

for (const code of ['ENOTSUP', 'EISDIR']) test(code + ' from a hard link still uses exclusive copies', async t => {
  const dir = await temp();
  await fs.writeFile(path.join(dir, video.name), 'keep');
  const link = fs.link;
  t.mock.method(fs, 'link', async (from, to) => {
    if (await fs.realpath(path.dirname(to)) !== dir) return link(from, to);
    throw Object.assign(new Error(), { code });
  });
  const names = ['Film (2).mp4', 'Film (3).mp4'];
  assert.deepEqual((await save(dir, [video, video])).map(e => e.name), names);
  assert.deepEqual((await fs.readdir(dir)).sort(), [...names, video.name]);
  assert.equal(await fs.readFile(path.join(dir, video.name), 'utf8'), 'keep');
  for (const name of names) assert.equal(await fs.readFile(path.join(dir, name), 'utf8'), 'video');
});
