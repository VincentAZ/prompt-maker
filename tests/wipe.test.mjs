// Deleting for good (lib/wipe.js): the 🛡 DoD wipe's three passes, what an ordinary delete leaves alone, and the
// desktop's previews. On a throwaway folder with its own cache folder; nothing of yours is touched.
// Usage: node --test tests/wipe.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fss from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-wipe-unit-'));
process.env.PROMPT_MAKER_DATA = path.join(tmp, 'session');
process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
const wipe = await import('../lib/wipe.js');
const body = Buffer.from('WORDS NOBODY SHOULD READ AGAIN '.repeat(2750)); // 85 KB: not a whole number of disk blocks
test.afterEach(() => wipe.setDodWipe(false));
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

test('the three passes: zeros, ones, random data, to the end of the last disk block, then emptied', async () => {
  const file = path.join(tmp, 'secret.png');
  const watcher = path.join(tmp, 'watcher'); // a second name for the same file, to look at it between passes
  await fs.writeFile(file, body);
  await fs.link(file, watcher);
  const seen = [];
  await wipe.overwrite(file, body.length, { onPass: async () => { seen.push(await fs.readFile(watcher)); } });
  assert.equal(seen.length, 3);
  const block = (await fs.stat(file)).blksize || 4096;
  assert.equal(seen[0].length, Math.ceil(body.length / block) * block, 'written to the end of the last block');
  assert(seen[0].every(b => b === 0x00), 'pass 1: every byte 0');
  assert(seen[1].every(b => b === 0xff), 'pass 2: every byte 1');
  assert(new Set(seen[2]).size > 200 && !seen[2].includes('WORDS'), 'pass 3: random data, the words gone');
  assert.equal((await fs.stat(watcher)).size, 0, 'then emptied, so its size is gone too');
});

test('DoD wipe on: a deleted file is written over, emptied and unlinked; off: an ordinary delete', async () => {
  const make = async name => { const f = path.join(tmp, name); await fs.writeFile(f, body); return [f, fss.openSync(f, 'r')]; };
  wipe.setDodWipe(true);
  const [on, onFd] = await make('render.png');
  assert.equal(await wipe.removeFile(on), true);
  assert.deepEqual([fss.fstatSync(onFd).size, fss.fstatSync(onFd).nlink], [0, 0], 'emptied (after the passes) and unlinked');
  assert(!(await fs.readdir(tmp)).some(n => n.startsWith('render')), 'no file of that name left');
  fss.closeSync(onFd);

  wipe.setDodWipe(false);
  const [off, offFd] = await make('plain.png');
  await wipe.removeFile(off);
  assert.deepEqual([fss.fstatSync(offFd).size, fss.fstatSync(offFd).nlink], [body.length, 0], 'unlinked, its bytes left as they were');
  fss.closeSync(offFd);
  assert.equal(wipe.dodWipeOn(), false);
});

test('DoD wipe: a file with a second name keeps its bytes; a read-only one is written over; none missed', async () => {
  wipe.setDodWipe(true);
  const live = path.join(tmp, 'history.json');
  await fs.writeFile(live, body);
  await fs.link(live, `${live}.bak`); // as while a save is under way
  await wipe.removeFile(`${live}.bak`);
  assert((await fs.readFile(live)).equals(body), 'the other name still reads the same');

  const readOnly = path.join(tmp, 'read-only.png');
  await fs.writeFile(readOnly, body, { mode: 0o444 });
  const fd = fss.openSync(readOnly, 'r');
  await wipe.removeFile(readOnly);
  assert.equal(fss.fstatSync(fd).size, 0, 'written over all the same');
  fss.closeSync(fd);

  await fs.writeFile(path.join(tmp, 'empty.png'), '');
  assert.equal(await wipe.removeFile(path.join(tmp, 'empty.png')), true, 'an empty file goes without trouble');
  assert.equal(await wipe.removeFile(path.join(tmp, 'never-there.png')), false, 'a missing file: false');
  wipe.setDodWipe(false);
});

test('removeDir takes a folder and all that is in it', async () => {
  const dir = path.join(tmp, 'Local Storage');
  await fs.mkdir(path.join(dir, 'leveldb'), { recursive: true });
  await fs.writeFile(path.join(dir, 'leveldb', '000003.log'), body);
  await fs.writeFile(path.join(dir, 'LOCK'), '');
  assert.equal(await wipe.removeDir(dir), true);
  assert.equal(fss.existsSync(dir), false);
  assert.equal(await wipe.removeDir(dir), false, 'a missing folder: false');
});

test('the desktop\'s previews: the one of a deleted picture goes, also of one deleted earlier; others stay', { skip: process.platform !== 'linux' }, async () => {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]); };
  const thumbs = path.join(tmp, 'cache', 'thumbnails', 'x-large');
  await fs.mkdir(thumbs, { recursive: true });
  // A thumbnail the way a file manager writes it: named after the file's address, with that address inside.
  const preview = async file => {
    const uri = wipe.fileUri(file);
    const thumb = path.join(thumbs, `${crypto.createHash('md5').update(uri).digest('hex')}.png`);
    await fs.writeFile(thumb, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.alloc(13)), chunk('tEXt', Buffer.from(`Thumb::URI\0${uri}`, 'latin1')), chunk('IDAT', Buffer.alloc(200, 9))]));
    return thumb;
  };
  const renders = path.join(tmp, 'data', 'renders');
  await fs.mkdir(renders, { recursive: true });
  await fs.mkdir(path.join(tmp, 'Pictures'));
  const deleted = path.join(renders, 'to delete now.png');
  const kept = path.join(renders, 'kept.png');
  for (const f of [deleted, kept]) await fs.writeFile(f, body);
  const [ofDeleted, ofKept, ofEarlier, ofOther] = [await preview(deleted), await preview(kept), await preview(path.join(renders, 'deleted last week.mp4')), await preview(path.join(tmp, 'Pictures', 'holiday.png'))];
  assert(wipe.fileUri(deleted).endsWith('/renders/to%20delete%20now.png'), 'the address as the desktop writes it');

  await wipe.removeFile(deleted);
  assert.equal(fss.existsSync(ofDeleted), false, 'deleting the picture deletes its preview');
  assert.equal(await wipe.sweepThumbnails([renders]), 1, 'the sweep finds the preview of a file that is gone');
  assert.equal(fss.existsSync(ofEarlier), false);
  assert.equal(fss.existsSync(ofKept), true, 'a preview of a file still there stays');
  assert.equal(fss.existsSync(ofOther), true, 'a preview of a file in another folder stays');
});

test('a corrupted final chunk fails verification without truncating, renaming or unlinking, and can be retried', async () => {
  wipe.setDodWipe(true);
  const file = path.join(tmp, 'mismatch');
  const offset = 4 << 20;
  await fs.writeFile(file, Buffer.alloc(offset + 37, 3));
  const before = await fs.stat(file);
  await assert.rejects(wipe.removeFile(file, { onPass: async pass => {
    if (pass !== 'random') return;
    const fh = await fs.open(file, 'r+');
    try {
      const byte = Buffer.alloc(1);
      await fh.read(byte, 0, 1, offset);
      byte[0] ^= 1;
      await fh.write(byte, 0, 1, offset);
    } finally { await fh.close(); }
  } }), /verification failed.*4194304/);
  const after = await fs.stat(file);
  assert.equal(after.ino, before.ino);
  assert(after.size >= before.size);
  assert(await wipe.removeFile(file));
  assert(!fss.existsSync(file));
});

test('an early EOF or unexpected growth during verification stops the wipe', async () => {
  wipe.setDodWipe(true);
  for (const size of [7, body.length * 2]) {
    const file = path.join(tmp, 'changed-' + size);
    await fs.writeFile(file, body);
    await assert.rejects(wipe.removeFile(file, { onPass: pass => pass === 'random' && fs.truncate(file, size) }), /stopped early|changed during/);
    assert.equal((await fs.stat(file)).size, size);
  }
});

test('three shorter random names, parent synced after renaming and after unlinking', async t => {
  wipe.setDodWipe(true);
  const file = path.join(tmp, 'a');
  await fs.writeFile(file, body);
  const names = [], events = [];
  const { rename, unlink, open } = fs;
  t.mock.method(fs, 'rename', async (from, to) => {
    assert.equal(from, names.at(-1) || file);
    names.push(to);
    events.push('rename');
    return rename(from, to);
  });
  t.mock.method(fs, 'unlink', async p => {
    assert.equal(p, names.at(-1));
    events.push('unlink');
    return unlink(p);
  });
  t.mock.method(fs, 'open', async (p, ...args) => {
    const fh = await open(p, ...args);
    if (p === tmp) t.mock.method(fh, 'sync', async () => { events.push('sync'); });
    return fh;
  });
  await wipe.removeFile(file);
  assert.equal(new Set(names).size, 3);
  for (const [i, name] of names.entries()) {
    assert.equal(path.dirname(name), tmp);
    assert.match(path.basename(name), /^[0-9a-f]+$/);
    assert.equal(name.length, names[0].length - i);
  }
  const sync = process.platform === 'win32' ? [] : ['sync'];
  assert.deepEqual(events, ['rename', 'rename', 'rename', ...sync, 'unlink', ...sync]);
});

test('a cleanup failure restores the name for retry and never falls back to plain deletion', async t => {
  wipe.setDodWipe(true);
  const file = path.join(tmp, 'retry-cleanup');
  await fs.writeFile(file, body);
  t.mock.method(fs, 'unlink', async () => { throw new Error('blocked unlink'); });
  await assert.rejects(wipe.removeFile(file), /blocked unlink/);
  assert.equal((await fs.stat(file)).size, 0);
  t.mock.restoreAll();
  assert(await wipe.removeFile(file));
});

test('a file swapped after opening is never deleted in place of the original', async () => {
  wipe.setDodWipe(true);
  const file = path.join(tmp, 'swapped');
  await fs.writeFile(file, body);
  await assert.rejects(wipe.removeFile(file, { onPass: async pass => {
    if (pass !== 'random') return;
    await fs.rename(file, file + '.old');
    await fs.writeFile(file, 'replacement');
  } }), /changed during/);
  assert.equal(await fs.readFile(file, 'utf8'), 'replacement');
});

// Simulate a device failure on this file only, leaving unrelated reads and writes working.
function failWrite(t, file) {
  const { open } = fs;
  t.mock.method(fs, 'open', async (p, flags, ...args) => {
    const fh = await open(p, flags, ...args);
    if (p === file && typeof flags === 'number') t.mock.method(fh, 'write', async () => { throw new Error('write failed'); });
    return fh;
  });
}

test('a failed nested wipe prevents folder removal, including browser storage', async t => {
  wipe.setDodWipe(true);
  const dir = path.join(tmp, 'browser-storage');
  const file = path.join(dir, 'leveldb', 'child');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body);
  failWrite(t, file);
  await assert.rejects(wipe.removeDir(dir), /write failed/);
  assert.deepEqual(await fs.readFile(file), body);
  t.mock.restoreAll();
  assert(await wipe.removeDir(dir));
});

test('request reports isolate secondary failures and keep the original setting', async () => {
  wipe.setDodWipe(true);
  const file = path.join(tmp, 'auxiliary');
  await fs.writeFile(file, body);
  const a = wipe.withWipeReport(async () => {
    await Promise.resolve();
    await wipe.removeFile(file, { onPass: () => { throw new Error('interrupted'); } }).catch(() => {});
    return { left: 'Another warning.' };
  });
  wipe.setDodWipe(false);
  const b = await wipe.withWipeReport(async () => ({ ok: true }));
  assert.equal(b.left, undefined);
  assert.match((await a).left, /auxiliary.*interrupted.*Another warning/);
  assert(fss.existsSync(file));
});

test('a failed render wipe leaves the history record for a retry, and a failed backup wipe blocks rotation', async t => {
  const store = await import('../lib/store.js');
  await store.init();
  wipe.setDodWipe(true);
  const file = path.join(store.RENDERS_DIR, 'test.png');
  await fs.writeFile(file, body);
  const entry = await store.addHistory({ variations: [{ versions: [], renders: [{ id: 'one', files: [{ file: 'test.png' }] }] }] });
  failWrite(t, file);
  await assert.rejects(store.deleteRender(entry.id, 'one'), /write failed/);
  assert.equal((await store.getHistory(entry.id)).variations[0].renders.length, 1);
  assert.deepEqual(await fs.readFile(file), body);
  t.mock.restoreAll();
  const backup = path.join(store.DATA_DIR, 'history.json.bak');
  await fs.writeFile(backup, '[]');
  failWrite(t, backup);
  await assert.rejects(store.updateHistory(entry.id, e => { e.favorite = true; }), /write failed/);
  assert.equal(await fs.readFile(backup, 'utf8'), '[]');
  assert.equal((await store.getHistory(entry.id)).favorite, false);
  assert(!(await fs.readdir(store.DATA_DIR)).some(name => name.endsWith('.tmp')));
  t.mock.restoreAll();
  await store.deleteRender(entry.id, 'one');
  assert(!fss.existsSync(file));
  assert(!fss.existsSync(backup));
});

test('the report warns about remaining hard links only when a name outside the selection survives', async () => {
  wipe.setDodWipe(true);
  const file = path.join(tmp, 'shared-data');
  const alias = file + '.link';
  await fs.writeFile(file, body);
  await fs.link(file, alias);
  const partial = await wipe.withWipeReport(async () => ({ ok: await wipe.removeFile(alias) }));
  assert.equal(partial.ok, false);
  assert.match(partial.left, /shared data remains/);
  assert.deepEqual(await fs.readFile(file), body);
  await fs.link(file, alias);
  const complete = await wipe.withWipeReport(async () => {
    await wipe.removeFile(alias);
    return { ok: await wipe.removeFile(file) };
  });
  assert.deepEqual(complete, { ok: true });
});

test('a random name collision never replaces a neighboring file', async t => {
  wipe.setDodWipe(true);
  const dir = await fs.mkdtemp(path.join(tmp, 'collision-'));
  const neighbor = path.join(dir, 'ab'.repeat(9));
  const file = path.join(dir, 'x');
  await fs.writeFile(neighbor, body);
  await fs.writeFile(file, body);
  t.mock.method(crypto, 'randomBytes', n => Buffer.alloc(n, 0xab), { times: 1 });
  assert(await wipe.removeFile(file));
  assert.deepEqual(await fs.readFile(neighbor), body);
});

test('seven passes use the DoD ECE sequence with fresh random bytes and verify the seventh pass', async () => {
  wipe.setDodWipe(true, 7);
  const file = path.join(tmp, 'seven');
  await fs.writeFile(file, body);
  const seen = [];
  await wipe.removeFile(file, { onPass: async pass => {
    seen.push({ pass, bytes: await fs.readFile(file) });
    wipe.setDodWipe(true, 3); // changing the setting cannot shorten a wipe already in progress
  } });
  assert.deepEqual(seen.map(s => s.pass), [0, 255, 'random', 'random', 0, 255, 'random']);
  for (const { pass, bytes } of seen) {
    if (pass === 'random') assert(new Set(bytes).size > 200);
    else assert(bytes.every(b => b === pass));
  }
  assert(!seen[2].bytes.equals(seen[3].bytes));
  assert(!seen[3].bytes.equals(seen[6].bytes));
  assert(!fss.existsSync(file));

  wipe.setDodWipe(true, 7);
  await fs.writeFile(file, body);
  let count = 0;
  await assert.rejects(wipe.removeFile(file, { onPass: async () => {
    if (++count !== 7) return;
    const bytes = await fs.readFile(file);
    bytes[bytes.length - 1] ^= 1;
    await fs.writeFile(file, bytes);
  } }), /verification failed/);
  assert.equal(count, 7);
  assert(fss.existsSync(file));
});

test('the progress bar: a delete you start is followed file by file and pass by pass; everyday cleanups are not', async () => {
  wipe.setDodWipe(true, 7);
  const files = [];
  for (const name of ['one.png', 'two.png', 'three.png']) {
    files.push(path.join(tmp, `bar-${name}`));
    await fs.writeFile(files.at(-1), body);
  }
  const block = (await fs.stat(files[0])).blksize || 4096;
  const each = Math.ceil(body.length / block) * block * 8; // seven passes and the check
  // A file written over outside a delete you started (the copy from before a save) shows no bar.
  const before = wipe.wipeProgress();
  const quiet = path.join(tmp, 'bar-quiet.bak');
  await fs.writeFile(quiet, body);
  await wipe.removeFile(quiet);
  assert.deepEqual({ ...wipe.wipeProgress(), ms: 0, ago: 0 }, { ...before, ms: 0, ago: 0 }, 'an everyday cleanup is not a wipe to show');

  const seen = [];
  const look = () => { seen.push(wipe.wipeProgress()); };
  await wipe.withWipeReport(async () => {
    look(); // nothing known yet
    await wipe.wipeAhead(files);
    await wipe.wipeAhead(files); // (named twice counts once)
    look();
    await wipe.removeFile(files[0], { onPass: look });
    await wipe.removeFile(files[1]);
    look();
    // A fourth file nobody said was coming is added when its turn comes.
    const late = path.join(tmp, 'bar-late.png');
    await fs.writeFile(late, body);
    await wipe.removeFile(late, { onPass: () => { throw new Error('interrupted'); } }).catch(() => {});
    await wipe.removeFile(files[2]);
    return { ok: true };
  });
  const [start, known, ...passes] = seen;
  assert.equal(`${start.state}|${start.files}|${start.total}|${start.passes}`, 'running|0|0|7', 'it is going before the first file');
  assert.equal(`${known.files}|${known.total}|${known.done}`, `3|${each * 3}|0`, 'the files said up front are the whole of the work');
  assert.equal(passes.length, 8, 'seven passes of the first file, then one look after the second');
  assert.deepEqual(passes.slice(0, 7).map(p => `${p.file}|${p.pass}|${p.step}|${p.filesDone}`), [1, 2, 3, 4, 5, 6, 7].map(n => `bar-one.png|${n}|write|0`), 'which file, which pass');
  assert.deepEqual(passes.slice(0, 7).map(p => p.done), [1, 2, 3, 4, 5, 6, 7].map(n => (each / 8) * n), 'and how much of the work is done');
  assert.equal(`${passes[7].filesDone}|${passes[7].done}|${passes[7].file}`, `2|${each * 2}|`, 'two files down, between files');
  const end = wipe.wipeProgress();
  assert.equal(end.id, start.id);
  assert.equal(`${end.state}|${end.files}|${end.filesDone}|${end.failed}|${end.done === end.total}`, 'done|4|4|1|true', 'it ends full, and says one file stayed');
  assert(fss.existsSync(path.join(tmp, 'bar-late.png')) && !files.some(f => fss.existsSync(f)));

  // With the wipe off there is nothing to follow.
  wipe.setDodWipe(false);
  await wipe.withWipeReport(async () => ({ ok: true }));
  assert.equal(wipe.wipeProgress().id, start.id, 'an ordinary delete starts no bar');
});

test('pass choice survives disabling and reloading, and older settings use three', async () => {
  const store = await import('../lib/store.js');
  await store.init();
  await fs.writeFile(path.join(store.DATA_DIR, 'settings.json'), JSON.stringify({ dodWipe: true }));
  assert.equal((await store.getSettings()).dodPasses, 3);
  assert.equal(wipe.dodWipePasses(), 3);
  await assert.rejects(store.updateSettings({ dodPasses: 5 }), { status: 400 });
  await store.updateSettings({ dodPasses: 7 });
  await store.updateSettings({ dodWipe: false });
  assert.equal(wipe.dodWipePasses(), 0);
  assert.equal((await store.getSettings()).dodPasses, 7);
  await store.updateSettings({ dodWipe: true });
  wipe.setDodWipe(false);
  await store.getSettings();
  assert.equal(wipe.dodWipePasses(), 7);
  await store.updateSettings({ dodWipe: false, dodPasses: 3 });
});

// ---------- 🗑 Delete everything: nothing of the work stays in the data folder ----------

test('delete everything: every file the app keeps in the data folder is known as work or as setup', async () => {
  const { knownInDataFolder } = await import('../lib/store.js');
  const root = path.join(import.meta.dirname, '..');
  const files = ['server.js', ...(await fs.readdir(path.join(root, 'lib'))).filter(n => n.endsWith('.js')).map(n => `lib/${n}`)];
  const names = new Set();
  for (const f of files) for (const m of (await fs.readFile(path.join(root, f), 'utf8')).matchAll(/path\.join\((?:store\.)?DATA_DIR, '([^']+)'/g)) names.add(m[1]);
  assert(names.size > 20, `found them: ${[...names].join(', ')}`);
  assert.deepEqual([...names].filter(n => !knownInDataFolder(n)), [], 'add a new one to SETUP or WORK_FILES in lib/store.js, or Delete everything takes it');
  assert(knownInDataFolder('settings.json.bak') && knownInDataFolder('brains.json.damaged-1'), 'copies of the setup count as setup');
  for (const n of ['renders-by-rating', 'renders-by-rating.zip', 'renders.old', 'Prompts', 'models.zip']) assert(!knownInDataFolder(n), `${n} is not`);
});

test('delete everything: sorted copies, zips and folders inside renders go; setup and ComfyUI in use stay', async () => {
  const store = await import('../lib/store.js');
  const at = (...p) => path.join(store.DATA_DIR, ...p);
  const put = async (...p) => { await fs.mkdir(path.dirname(at(...p)), { recursive: true }); await fs.writeFile(at(...p), body); };
  const outside = path.join(tmp, 'elsewhere');
  await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(path.join(outside, 'mine.png'), body);
  await put('renders-by-rating', '5 stars', 'a.png');
  await put('renders-by-rating', 'b.png');
  await put('renders-by-rating.zip');
  await put('Prompts', 'all.html');
  await put('renders', 'best', 'c.png');
  await put('renders', 'd.png');
  await put('images', 'uploading.tmp');
  await put('settings.json.bak');
  await put('ComfyUI', 'models', 'big.safetensors');
  await put('my-comfy', 'models', 'big.safetensors');
  await fs.symlink(outside, at('renders', 'link'));
  const protect = [at('my-comfy')];
  assert.deepEqual((await store.otherWork({ protect, picked: false })).sort((a, b) => a.name.localeCompare(b.name)), [{ name: 'Prompts', files: 1 }, { name: 'renders-by-rating', files: 2 }, { name: 'renders-by-rating.zip', files: 1 }], 'named, with how many files');
  await put('other-project', 'e.txt');
  assert(!(await store.otherWork({ protect, picked: true })).some(o => o.name === 'other-project'), 'in a folder you picked yourself, only what is named after the work counts');
  for (const wipeOn of [false, true]) {
    wipe.setDodWipe(wipeOn);
    await put('renders-by-rating', 'again.png');
    assert.deepEqual(await store.deleteOtherWork({ protect, picked: false }), [], 'nothing stayed');
  }
  const left = await fs.readdir(store.DATA_DIR);
  assert.deepEqual(left.filter(n => !store.knownInDataFolder(n)), ['my-comfy'], 'only the ComfyUI in use, of all that is not known');
  assert(left.includes('settings.json.bak') && (await fs.stat(at('ComfyUI', 'models', 'big.safetensors'))).size === body.length, 'the setup and the models stay');
  assert.deepEqual([await fs.readdir(at('renders')), await fs.readdir(at('images'))], [[], ['uploading.tmp']]);
  assert((await fs.readFile(path.join(outside, 'mine.png'))).equals(body), 'what a link points to is not touched');
});

test('delete everything: what cannot be deleted is named, and does not keep the rest', async t => {
  if (process.platform === 'win32' || process.getuid() === 0) return t.skip('needs a folder this user cannot change');
  const store = await import('../lib/store.js');
  const dir = path.join(store.DATA_DIR, 'renders-old');
  await fs.mkdir(path.join(dir, 'locked'), { recursive: true });
  await fs.writeFile(path.join(dir, 'locked', 'a.png'), body);
  await fs.writeFile(path.join(dir, 'z.png'), body);
  await fs.chmod(path.join(dir, 'locked'), 0o500);
  try {
    assert.deepEqual(await store.deleteOtherWork({ picked: false, protect: [path.join(store.DATA_DIR, 'my-comfy')] }), ['renders-old']);
    assert.deepEqual(await fs.readdir(dir), ['locked'], 'the others went');
  } finally { await fs.chmod(path.join(dir, 'locked'), 0o700); }
  assert.deepEqual(await store.deleteOtherWork({ picked: false, protect: [path.join(store.DATA_DIR, 'my-comfy')] }), [], 'the next try takes it');
});

test("the window: Chrome's renamed session folder goes each time; pages opened and downloads after Delete everything", async () => {
  const { scrubWindow } = await import('../lib/browser-profile.js');
  const profile = path.join(tmp, 'profile');
  const def = path.join(profile, 'Default');
  const make = async () => { for (const f of ['Sessions_Encrypted/Tabs_1', 'Sessions/Apps_1', 'Local Storage/leveldb/1.log', 'History', 'History-journal', 'Cookies', 'Preferences']) { await fs.mkdir(path.dirname(path.join(def, f)), { recursive: true }); await fs.writeFile(path.join(def, f), 'x'); } };
  await make();
  assert.deepEqual(await scrubWindow(profile), { scrubbed: true, storage: false });
  assert.deepEqual((await fs.readdir(def)).sort(), ['Cookies', 'History', 'History-journal', 'Local Storage', 'Preferences']);
  await make();
  assert.deepEqual(await scrubWindow(profile, { storage: true }), { scrubbed: true, storage: true });
  assert.deepEqual((await fs.readdir(def)).sort(), ['Cookies', 'Preferences'], 'sign-ins and settings stay');
});

test('a folder is not taken for another whose name merely sits inside the words asked for', async () => {
  const { nameFit } = await import('../lib/folders.js');
  assert.deepEqual([nameFit('Fold', 'NoSuchFolderAnywhere'), nameFit('Rend', 'my renders')], [0, 0]);
  assert.deepEqual([nameFit('renders', 'my renderings'), nameFit('Hermes ImgVid Agents', 'Hermes'), nameFit('Client A', 'the client a folder'), nameFit('Renders', 'renders')], [1, 1, 1, 3]);
});
