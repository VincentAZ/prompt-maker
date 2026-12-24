// 🗑 in the Brain menu (lib/lmstudio.js: brainFiles, lib/models.js: removeFiles): which files are a Brain, and
// deleting them. A throwaway LM Studio folder and a stand-in for its lms tool; nothing of yours is touched.
// Usage: node --test tests/brain-delete.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-brain-delete-unit-'));
process.env.PROMPT_MAKER_DATA = path.join(tmp, 'data');
process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
process.env.LMSTUDIO_HOME = path.join(tmp, 'lmstudio');
const root = path.join(tmp, 'brains'); // LM Studio's "downloadsFolder", set somewhere else than its own folder
const listed = path.join(tmp, 'lms-ls.json');
process.env.LMS_BIN = path.join(tmp, 'lms');
const lms = await import('../lib/lmstudio.js');
const models = await import('../lib/models.js');
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

const LOCAL = 'http://127.0.0.1:1234';
const put = async (rel, bytes = 100) => {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, Buffer.alloc(bytes, 1));
  return file;
};
const here = file => fs.stat(file).then(() => true, () => false);
const finished = async job => (job.state === 'done' ? job : models.removalDone());

test.before(async () => {
  await fs.mkdir(process.env.LMSTUDIO_HOME, { recursive: true });
  await fs.writeFile(path.join(process.env.LMSTUDIO_HOME, 'settings.json'), JSON.stringify({ downloadsFolder: root }));
  await fs.writeFile(process.env.LMS_BIN, `#!/bin/sh\ncat '${listed}'\n`, { mode: 0o755 });
  await fs.writeFile(listed, JSON.stringify([
    { type: 'llm', modelKey: 'seer', path: 'maker/Seer-GGUF/Seer-Q8_0.gguf' },
    { type: 'llm', modelKey: 'twins@q4', path: 'maker/Twins-GGUF/Twins-Q4.gguf' },
    { type: 'llm', modelKey: 'twins@q8', path: 'maker/Twins-GGUF/Twins-Q8.gguf' },
    { type: 'llm', modelKey: 'big', path: 'other/Big-GGUF/Big-Q8_0-00001-of-00003.gguf' },
    { type: 'embedding', modelKey: 'bundled', path: 'nomic-ai/nomic-GGUF/nomic.gguf' },
  ]));
  await put('maker/Seer-GGUF/Seer-Q8_0.gguf', 800);
  await put('maker/Seer-GGUF/mmproj-Seer-f16.gguf', 90);
  await put('maker/Twins-GGUF/Twins-Q4.gguf', 400);
  await put('maker/Twins-GGUF/Twins-Q8.gguf', 800);
  await put('maker/Twins-GGUF/mmproj-Twins.gguf', 90);
  for (const n of [1, 2, 3]) await put(`other/Big-GGUF/Big-Q8_0-0000${n}-of-00003.gguf`, 300);
  await put('other/Big-GGUF/Big-Q4-00001-of-00002.gguf', 10); // another Brain beside it, in parts too
});

test('a Brain alone in its folder: its file and the one that lets it see, both ticked', async () => {
  const { items } = await lms.brainFiles(LOCAL, 'seer');
  assert.deepEqual(items.map(i => [i.role, i.file, i.bytes, i.on]), [['The Brain', 'Seer-Q8_0.gguf', 800, true], ['What lets it see pictures', 'mmproj-Seer-f16.gguf', 90, true]]);
});

test('the last Brain in its folder takes the rest of the folder; one beside another Brain, or one still downloading, does not', async () => {
  const extra = await put('maker/Seer-GGUF/config.json', 5);
  assert.deepEqual((await lms.brainFiles(LOCAL, 'seer')).items.map(i => [i.role, i.file, i.on]).at(-1), ['The rest of its folder', 'config.json', true]);
  const part = await put('maker/Seer-GGUF/Other.gguf.part', 5);
  assert.equal((await lms.brainFiles(LOCAL, 'seer')).items.length, 2);
  await fs.rm(part); await fs.rm(extra);
  const beside = await put('maker/Twins-GGUF/config.json', 5);
  assert.equal((await lms.brainFiles(LOCAL, 'twins@q8')).items.length, 2);
  await fs.rm(beside);
});

test('a Brain beside another of the same family: only its own file is ticked; the seeing file is shared', async () => {
  const { items } = await lms.brainFiles(LOCAL, 'twins@q8');
  assert.deepEqual(items.map(i => [i.file, i.on]), [['Twins-Q8.gguf', true], ['mmproj-Twins.gguf', false]]);
  assert.match(items[1].notes[0], /Other Brains in its folder use it too/);
});

test('a Brain in several parts: every part of it, not the other Brain beside it', async () => {
  const { items } = await lms.brainFiles(LOCAL, 'big');
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].paths.map(p => path.basename(p)), [1, 2, 3].map(n => `Big-Q8_0-0000${n}-of-00003.gguf`));
  assert.equal(items[0].bytes, 900);
});

test("what came with LM Studio, a Brain it doesn't list and an LM Studio on another computer are left alone", async () => {
  await assert.rejects(lms.brainFiles(LOCAL, 'bundled'), /came with LM Studio/);
  await assert.rejects(lms.brainFiles(LOCAL, 'nobody'), /doesn't list/);
  await assert.rejects(lms.brainFiles('http://192.168.1.20:1234', 'seer'), /another computer/);
});

test('deleting a Brain: its files go, then its emptied folders, up to LM Studio\'s models folder', async () => {
  const { items } = await lms.brainFiles(LOCAL, 'seer');
  const paths = items.flatMap(i => i.paths);
  const job = await finished(await models.removeFiles(paths.map(full => ({ full, root, folder: 'brains' }))));
  assert.deepEqual([job.removed.length, job.freed, job.failed], [2, 890, []]);
  assert(!(await here(path.join(root, 'maker', 'Seer-GGUF'))), 'its folder went');
  assert(await here(path.join(root, 'maker', 'Twins-GGUF', 'Twins-Q4.gguf')), 'the other Brains of that maker stay');
  const twins = (await lms.brainFiles(LOCAL, 'twins@q4')).items.concat((await lms.brainFiles(LOCAL, 'twins@q8')).items);
  await finished(await models.removeFiles([...new Set(twins.flatMap(i => i.paths))].map(full => ({ full, root, folder: 'brains' }))));
  assert(!(await here(path.join(root, 'maker'))), "the maker's folder, once empty, went too");
  assert(await here(root), "LM Studio's own folder stays");
});
