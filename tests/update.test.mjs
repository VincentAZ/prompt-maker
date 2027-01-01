// Settings → Updates for an installed copy (lib/update.js): which release it offers, and that a damaged download is not installed.
// A copy of lib in a throwaway folder (this one is a git copy, which updates another way), and a stand-in for GitHub.
import './isolate.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-update-')), root = path.join(import.meta.dirname, '..');
for (const part of ['lib', 'public']) await fs.cp(path.join(root, part), path.join(dir, 'app', part), { recursive: true });
await fs.writeFile(path.join(dir, 'app', 'package.json'), '{"type":"module","version":"1.100.0"}');
let releases = [], body = Buffer.from('an installer');
const github = http.createServer((req, res) => res.end(req.url === '/feed' ? JSON.stringify(releases) : body)).listen(0, '127.0.0.1');
await new Promise(r => github.once('listening', r));
const at = `http://127.0.0.1:${github.address().port}`;
process.env.PM_UPDATE_FEED = `${at}/feed`;
const update = await import(path.join(dir, 'app', 'lib', 'update.js'));
test.after(async () => { github.close(); await fs.rm(dir, { recursive: true, force: true }); });
const file = (name, more) => ({ name, browser_download_url: `${at}/${name}`, size: body.length, ...more }), release = (v, ...assets) => ({ tag_name: `v${v}`, html_url: `${at}/${v}`, assets });

test('the newest release with a file for this computer', async () => {
  releases = [release('1.103.0', file('prompt-maker-1.103.0-setup.exe')), release('1.99.0', file('prompt-maker_1.99.0_amd64.deb')), release('1.102.0', file('prompt-maker-1.102.0.x86_64.rpm'), file('prompt-maker_1.102.0_amd64.deb')), { ...release('1.104.0', file('prompt-maker_1.104.0_amd64.deb')), draft: true }];
  const r = await update.check();
  assert.deepEqual([r.latest, r.newer, r.asset.name], ['1.102.0', true, 'prompt-maker_1.102.0_amd64.deb'], 'not the one with only a Windows file, nor one that isn’t out');
  releases = release('1.101.0', file('prompt-maker_1.101.0_amd64.deb'));
  assert.equal((await update.check()).latest, '1.101.0', 'one release on its own is fine too');
  releases = [release('1.103.0', file('prompt-maker-1.103.0-setup.exe'))];
  const none = await update.check();
  assert.deepEqual([none.latest, none.asset], ['1.103.0', undefined], 'nothing for this computer: it says what there is');
  releases = [];
  assert.equal((await update.check()).newer, false);
});

test('a download is checked before it is used', async () => {
  const print = b => `sha256:${createHash('sha256').update(b).digest('hex')}`, name = 'prompt-maker_1.102.0_amd64.deb', get = (digest, size = body.length) => update.download({ name, url: `${at}/${name}`, size, digest }, path.join(dir, 'down'));
  const got = await get(print(body));
  assert.deepEqual([await fs.readFile(got.file, 'utf8'), `sha256:${got.print}`], ['an installer', print(body)]);
  await assert.rejects(get(print(Buffer.from('another'))), /damaged/);
  await assert.rejects(get(undefined, 5), /damaged/);
  assert.equal(await fs.readFile((await get(undefined)).file, 'utf8'), 'an installer', 'an older release says no fingerprint');
});
