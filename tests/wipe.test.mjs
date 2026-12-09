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
process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
const wipe = await import('../lib/wipe.js');
const body = Buffer.from('WORDS NOBODY SHOULD READ AGAIN '.repeat(2750)); // 85 KB: not a whole number of disk blocks
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

test('the three passes: zeros, ones, random data, to the end of the last disk block, then emptied', async () => {
  const file = path.join(tmp, 'secret.png');
  const watcher = path.join(tmp, 'watcher'); // a second name for the same file, to look at it between passes
  await fs.writeFile(file, body);
  await fs.link(file, watcher);
  const seen = [];
  await wipe.overwrite(file, body.length, { onPass: async () => { seen.push(await fs.readFile(watcher)); } });
  assert.equal(seen.length, 3);
  assert.equal(seen[0].length, Math.ceil(body.length / 4096) * 4096, 'written to the end of the last block');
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
  wipe.takeMisses();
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
  assert.equal(wipe.takeMisses(), 0, 'nothing had to fall back to an ordinary delete');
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
