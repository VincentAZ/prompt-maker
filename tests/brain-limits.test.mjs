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

test('a Brain that takes its Thinking level as a system line gets it once, at the level asked', async () => {
  const { thinksByLine, withThinkingLine } = await import('../lib/brains.js');
  assert.equal(thinksByLine({ architecture: 'muse-glimmer' }), true);
  assert.equal(thinksByLine({ architecture: 'gemma4' }), false);
  assert.equal(thinksByLine({}), false);
  const user = { role: 'user', content: 'Write a prompt.' };
  const guide = { role: 'system', content: 'You write prompts.' };
  assert.deepEqual(withThinkingLine([guide, user], 'off'), [{ role: 'system', content: 'You write prompts.\n\nReasoning strength: 1.' }, user]);
  assert.match(withThinkingLine([guide, user], 'low')[0].content, /Reasoning strength: 8\.$/);
  assert.match(withThinkingLine([guide, user], 'medium')[0].content, /Reasoning strength: 32\.$/);
  assert.match(withThinkingLine([guide, user], 'high')[0].content, /Reasoning strength: 256\.$/);
  assert.deepEqual(withThinkingLine([guide, user], 'default'), [guide, user], "the model's default adds nothing");
  assert.deepEqual(withThinkingLine([user], 'off'), [{ role: 'system', content: 'Reasoning strength: 1.' }, user], 'no system message: one is added first');
  const own = [{ role: 'system', content: 'Reasoning strength: 64.\n\nYou write prompts.' }, user];
  assert.deepEqual(withThinkingLine(own, 'off'), own, "a level in the Brain's own instructions wins");
  assert.equal(guide.content, 'You write prompts.', 'the messages given are left as they were');
});

test('a Brain found loaded with a huge room is loaded with a sensible one next time', async () => {
  const { autoRoom, MAX_AUTO_ROOM, ROOM_SIZES } = await import('../lib/lmstudio.js');
  assert.equal(MAX_AUTO_ROOM, ROOM_SIZES.at(-1));
  assert.equal(autoRoom(1048576), MAX_AUTO_ROOM);
  assert.equal(autoRoom(16384), 16384);
  assert.equal(autoRoom(null), null);
  assert.equal(autoRoom(undefined), null);
});
