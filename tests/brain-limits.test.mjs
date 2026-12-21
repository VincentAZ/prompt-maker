import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { limitPrompt, wordRange } from '../lib/brains.js';

test('the last word can finish, then a burst stops at the last sentence in range or a whole word', () => {
  const range = wordRange('≈3–6 words');
  assert.equal(limitPrompt('One. Two three four five si', range), null);
  assert.equal(limitPrompt('One. Two three four five six.', range), null);
  assert.equal(limitPrompt('One. Two three. Four five!” Six seven eight', range), 'One. Two three. Four five!”');
  assert.equal(limitPrompt('One. Two\nthree four five six seven eight', range), 'One. Two\nthree four five six');
  assert.equal(limitPrompt('one '.repeat(7103), [300, 450]).split(' ').length, 450);
});

test('an old Room pick survives unload notes and switching back to Automatic clears it', async t => {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-limits-'));
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  process.env.PROMPT_MAKER_DATA = scratch;
  const store = await import('../lib/store.js');
  await fs.writeFile(path.join(scratch, 'brains.json'), JSON.stringify({ legacy: { roomPicked: true, room: 8192 }, auto: { room: 4096 } }));
  await store.noteBrain('legacy', { room: 32768, memoryReleasedAt: new Date().toISOString() });
  assert.equal((await store.getBrainNotes()).legacy.contextLength, 8192);
  assert.equal((await store.getBrainNotes()).auto.contextLength, undefined);
  await store.setBrainContext('legacy', null);
  const notes = await store.getBrainNotes();
  assert.equal(notes.legacy.contextLength, undefined);
  assert.equal(notes.legacy.room, undefined);
  assert.ok(notes.legacy.memoryReleasedAt);
});
