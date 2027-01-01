// ElevenLabs and your sounds (lib/elevenlabs.js, lib/sounds.js) against a stand-in: what is asked, what is kept, and
// that nothing is paid for twice. On a throwaway data folder; nothing goes online.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startMockElevenLabs, mp3 } from './mock-elevenlabs.mjs';

const data = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-sounds-'));
process.env.PROMPT_MAKER_DATA = data;
process.env.PROMPT_MAKER_ELEVENLABS = 'http://127.0.0.1:5647';
const mock = startMockElevenLabs(5647);
await mock.start();
const store = await import('../lib/store.js'), eleven = await import('../lib/elevenlabs.js'), sounds = await import('../lib/sounds.js'), voice = await import('../lib/voice.js');
const videotools = await import('../lib/videotools.js');
await store.init();
test.after(async () => { await mock.stop(); await fs.rm(data, { recursive: true, force: true }); });
const asked = p => mock.asked.filter(a => a.path.startsWith(p));
const settle = async id => { for (let i = 0; i < 800; i++) { const j = sounds.making().find(x => x.id === id); if (!j || j.state !== 'making') return j; await new Promise(r => setTimeout(r, 25)); } throw new Error('never done'); };
const make = async body => settle((await sounds.make({}, body)).id);

test('an MP3 says how long it is', () => { assert.equal(Math.round(eleven.mp3Seconds(mp3(12.5)) * 10) / 10, 12.5); assert.equal(eleven.mp3Seconds(Buffer.from('nothing')), 0); });

test('without a key nothing is asked; a wrong key is not kept; the key never comes back', async () => {
  assert.deepEqual(await eleven.status(), { connected: false, keyPage: eleven.KEY_PAGE });
  await assert.rejects(sounds.make({}, { kind: 'effect', text: 'rain' }), { status: 409 });
  assert.equal(mock.asked.length, 0);
  await assert.rejects(eleven.connect('nope'), /doesn't know this key/);
  assert.equal((await eleven.status()).connected, false);
  const s = await eleven.connect('  good-key-1234\n');
  assert.equal(s.connected, true); assert.equal(s.plan, 'creator'); assert.equal(s.left, 98800); assert.equal(s.paid, true);
  assert(!JSON.stringify(s).includes('good-key'), 'only its last characters are shown');
  assert.equal((await fs.stat(path.join(data, 'elevenlabs.json'))).mode & 0o777, 0o600);
  assert.deepEqual(s.models.map(m => m.name), ['Most natural', 'Steady', 'Quick']);
});

test('a key that may not read the account works all the same', async () => {
  const s = await eleven.connect('limited-key-1');
  assert.equal(s.connected, true); assert.equal(s.left, null);
  await eleven.connect('good-key-1234');
});
test('a key that may not read the models offers the one way that always works, and says so', async () => {
  const s = await eleven.connect('models-key-1');
  assert.deepEqual([s.connected, s.models.map(m => m.name), s.waysUnread], [true, ['Steady'], true]);
  const back = await eleven.connect('good-key-1234');
  assert.deepEqual([back.models.length, back.waysUnread], [3, undefined]);
});

let rachel;
test('a voice from the library is added to the account and to your voices, once', async () => {
  const { voices } = await eleven.findVoices({ search: 'story' });
  assert.deepEqual(voices.map(v => [v.name, v.rate]), [['George', 2]]);
  const sample = await eleven.sampleOf(voices[0].id);
  assert.equal(asked('/samples/')[0].key, false, 'the key is not sent along for a sample');
  const id = await eleven.takeVoice(voices[0]);
  const george = await voice.addOnline({ voiceId: id, name: 'George', rate: 2, sample });
  assert.equal((await voice.addOnline({ voiceId: id, name: 'George' })).id, george.id);
  rachel = await voice.addOnline({ voiceId: 'rachel00000000000001', name: 'Rachel', sample });
  assert.deepEqual((await voice.listVoices()).map(v => `${v.name} ${v.source}`), ['George elevenlabs', 'Rachel elevenlabs']);
});

test('takes are kept one by one with their recipe, and the same click makes them once', async () => {
  const key = crypto.randomUUID(), order = { kind: 'speech', key, voice: rachel.id, text: '[whispers] Good morning.', takes: 2, model: 'eleven_v4', calm: 0, speed: 1.1 }; // (this way of speaking has no speed)
  await Promise.all([sounds.make({}, order), sounds.make({}, order)]);
  const job = await settle(key);
  assert.equal(job.state, 'done');
  const list = await sounds.list();
  assert.equal(list.length, 2); assert.equal(asked('/v1/text-to-speech/').length, 2);
  assert.deepEqual(asked('/v1/text-to-speech/')[0].body.voice_settings, { stability: 0 });
  assert.equal(asked('/v1/text-to-speech/')[0].query.output_format, 'mp3_44100_192', 'the best this plan has');
  assert.equal(list[0].title, 'Good morning.'); assert.equal(list[0].cost, 24); assert.equal(list[0].voice.name, 'Rachel');
  assert.equal(list[0].group, list[1].group);
  assert(await sounds.filePath(list[0].file)); assert.equal(await sounds.filePath('../sounds.json'), null);
});

test('a voice that can\'t whisper doesn\'t read the direction out loud', async () => {
  await make({ kind: 'speech', voice: rachel.id, text: '[whispers] Hello there.', model: 'eleven_multilingual_v2', speed: 1.1 });
  assert.equal(asked('/v1/text-to-speech/').at(-1).body.text, 'Hello there.');
  assert.deepEqual(asked('/v1/text-to-speech/').at(-1).body.voice_settings, { stability: 0.5, speed: 1.1 });
});

test('a line for a video uses the take there is, the starred one first, and never pays twice', async t => {
  if (!(await videotools.hasFfmpeg())) return t.skip('needs ffmpeg');
  const before = asked('/v1/text-to-speech/').length;
  const first = await sounds.sayLine({}, { voice: 'rachel', text: 'The boat  leaves at noon.' });
  assert.match(first.file, /^[a-f0-9]{16}\.wav$/);
  const second = await sounds.sayLine({}, { voice: 'Rachel', text: 'The boat leaves at noon.' });
  assert.equal(second.sound, first.sound); assert.equal(asked('/v1/text-to-speech/').length, before + 1);
  await make({ kind: 'speech', voice: rachel.id, text: 'The boat leaves at noon.' });
  assert.notEqual((await sounds.sayLine({}, { voice: 'Rachel', text: 'The boat leaves at noon.' })).sound, first.sound, 'the newest');
  await sounds.change(first.sound, { star: true });
  assert.equal((await sounds.sayLine({}, { voice: 'Rachel', text: 'The boat leaves at noon.' })).sound, first.sound, 'your star');
  assert.equal(asked('/v1/text-to-speech/').length, before + 2);
});

test('effects and music: what is asked for, the refusal with other words, no credits, busy', async () => {
  await make({ kind: 'effect', text: 'Rain on a tin roof', seconds: 8, loop: true });
  assert.deepEqual(asked('/v1/sound-generation')[0].body, { text: 'Rain on a tin roof', model_id: 'eleven_text_to_sound_v3', loop: true, prompt_influence: 0.3, duration_seconds: 8 });
  await make({ kind: 'music', text: 'Slow piano', seconds: 45, takes: 9 });
  assert.equal(asked('/v1/music').length, 2, 'two versions at most');
  assert.deepEqual(asked('/v1/music')[0].body, { prompt: 'Slow piano', model_id: 'music_v2_5', force_instrumental: true, music_length_ms: 45000 });
  const refused = await make({ kind: 'music', text: 'A song like the Beatles' });
  assert.equal(refused.state, 'error'); assert.equal(refused.suggestion, 'Warm sixties guitar pop with close harmonies');
  assert.match((await make({ kind: 'effect', text: 'no credits', takes: 3 })).error, /Not enough ElevenLabs credits/);
  assert.equal(asked('/v1/sound-generation').filter(a => a.body.text === 'no credits').length, 1, 'it stops at the first refusal');
  const n = (await sounds.list()).length;
  assert.equal((await make({ kind: 'effect', text: 'busy once' })).state, 'done');
  assert.equal((await sounds.list()).length, n + 1);
});

test('Stop keeps what is made and asks for no more', async () => {
  const job = await sounds.make({}, { kind: 'effect', text: 'slow thunder', takes: 4 });
  await new Promise(r => setTimeout(r, 300));
  assert.equal((await sounds.dismiss(job.id)).stopping, true);
  assert.equal((await settle(job.id)).state, 'stopped');
  assert.equal(asked('/v1/sound-generation').filter(a => a.body.text === 'slow thunder').length, 1);
  assert.equal((await sounds.list()).filter(s => s.text === 'slow thunder').length, 1, 'the one on its way was paid for: it is kept');
});

test('two clicks, and two videos with the same new line, pay once', async () => {
  const order = { kind: 'effect', text: 'a door, twice', seconds: 2 }, n = () => asked('/v1/sound-generation').filter(a => a.body.text === 'a door, twice').length;
  const one = await sounds.make({}, { ...order, key: crypto.randomUUID() }), two = await sounds.make({}, { ...order, key: crypto.randomUUID() });
  assert.equal(two.id, one.id);
  await settle(one.id);
  assert.equal(n(), 1);
  await make({ ...order, seconds: 3 });
  assert.equal(n(), 2, 'another order is another order');
  if (!(await videotools.hasFfmpeg())) return;
  const before = asked('/v1/text-to-speech/').length, line = () => sounds.sayLine({}, { voice: 'Rachel', text: 'Slow down, please.' });
  const said = await Promise.all([line(), line()]);
  assert.equal(said[0].sound, said[1].sound);
  assert.equal(asked('/v1/text-to-speech/').length, before + 1);
});

test('another account never pays for the rest of an order', async () => {
  const job = await sounds.make({}, { kind: 'effect', text: 'slow steps', takes: 3 });
  await new Promise(r => setTimeout(r, 200));
  await eleven.connect('free-key-1234');
  const end = await settle(job.id);
  assert.equal(end.state, 'error'); assert.match(end.error, /1 of 3 are ready.*account was changed/);
  assert.equal(asked('/v1/sound-generation').filter(a => a.body.text === 'slow steps').length, 1);
  await eleven.connect('good-key-1234');
});

test('what may have been paid for is said, and what can\'t be is not', async () => {
  assert.match((await make({ kind: 'effect', text: 'it hangs up' })).error, /connection to ElevenLabs broke.*may have made it.*history/);
  assert.match((await make({ kind: 'effect', text: 'only half of it' })).error, /broke while the sound was coming in/);
  assert.match((await make({ kind: 'effect', text: 'a page' })).error, /not with a sound.*history/);
  assert.match((await make({ kind: 'effect', text: 'a fault' })).error, /answered 504\).*may have made it.*history/);
  await assert.rejects(eleven.connect('blocked-key-1'), /VPN.*Your key is fine/);
  await assert.rejects(eleven.speak({ voiceId: rachel.voiceId, text: 'Hi', model: 'eleven_v3' }), /“Dramatic” isn't available.*Nothing was made/);
  process.env.PROMPT_MAKER_ELEVENLABS = 'http://127.0.0.1:9';
  const { error } = await make({ kind: 'effect', text: 'nobody there' });
  process.env.PROMPT_MAKER_ELEVENLABS = 'http://127.0.0.1:5647';
  assert.match(error, /Couldn't reach ElevenLabs/); assert.doesNotMatch(error, /may have/);
});

test('closed halfway: what came in is put back with its words, the rest is told, and no file is thrown away', async () => {
  const n = (await sounds.list()).length, order = { id: crypto.randomUUID(), kind: 'music', title: 'Slow piano', text: 'Slow piano, warm', options: { seconds: 20 }, total: 2, files: ['aaaaaaaaaaaaaaaa.mp3', 'bbbbbbbbbbbbbbbb.mp3'], startedAt: new Date().toISOString() };
  await fs.writeFile(path.join(data, 'sound-orders.json'), JSON.stringify([order]));
  await fs.writeFile(path.join(data, 'sounds', order.files[0]), mp3(20));
  await fs.writeFile(path.join(data, 'sounds', 'cccccccccccccccc.mp3'), mp3(3));
  await fs.writeFile(path.join(data, 'sounds', 'dddddddddddddddd.mp3.tmp'), 'ha');
  await sounds.recover();
  const list = await sounds.list(), back = list.find(s => s.file === order.files[0]);
  assert.equal(list.length, n + 2);
  assert.deepEqual([back.title, back.text, back.kind, back.take, back.takes, Math.round(back.seconds)], ['Slow piano', 'Slow piano, warm', 'music', 1, 2, 20]);
  assert.equal(list.find(s => s.file.startsWith('cccc')).title, 'Recovered sound');
  assert(!(await fs.readdir(path.join(data, 'sounds'))).some(f => f.endsWith('.tmp')));
  assert.match(sounds.making().find(j => j.id === order.id).error, /closed while this was being made.*history/);
  await sounds.recover();
  assert.equal((await sounds.list()).length, n + 2, 'once');
  await sounds.dismiss(order.id);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(data, 'sound-orders.json'), 'utf8')), []);
  for (const s of list.filter(x => /^[ac]{16}/.test(x.file))) await sounds.remove(s.id, { aside: false });
});
test('a line for a video that was lost halfway is only paid for again when you ask once more', async t => {
  if (!(await videotools.hasFfmpeg())) return t.skip('needs ffmpeg');
  const order = { id: crypto.randomUUID(), kind: 'speech', title: 'We leave at dawn.', text: 'We leave at dawn.', options: {}, voice: { id: rachel.id, name: 'Rachel' }, total: 1, files: ['eeeeeeeeeeeeeeee.mp3'], startedAt: new Date().toISOString() };
  await fs.writeFile(path.join(data, 'sound-orders.json'), JSON.stringify([order]));
  await sounds.recover();
  const before = asked('/v1/text-to-speech/').length, say = () => sounds.sayLine({}, { voice: 'Rachel', text: 'We leave  at dawn.' });
  await assert.rejects(say(), { status: 409, message: /history.*once more/ });
  assert.equal(asked('/v1/text-to-speech/').length, before);
  await sounds.remove((await say()).sound, { aside: false });
  assert.equal(asked('/v1/text-to-speech/').length, before + 1);
});

test('a line of a story: said once for all its scenes, again only when you ask, never twice under one number, and not after Stop', async () => {
  const n = () => asked('/v1/text-to-speech/').length, before = n(), line = { voice: rachel.id, text: 'The tide  is turning.' };
  const [one, two] = await Promise.all([sounds.lineFor({}, line), sounds.lineFor({}, { ...line, text: 'The tide is turning.' })]);
  assert.equal(one.id, two.id); assert.equal(n(), before + 1);
  await sounds.change(one.id, { star: true });
  // Say it again: a new take, and that is the one that is used. After a restart the same order finds what it made.
  const order = crypto.randomUUID(), other = await sounds.lineFor({}, line, { again: true, order });
  assert.notEqual(other.id, one.id); assert.equal(n(), before + 2);
  assert.equal((await sounds.lineFor({}, line)).id, other.id);
  assert.equal((await sounds.lineFor({}, line, { again: true, order })).id, other.id); assert.equal(n(), before + 2);
  // Stopped before it was ordered: nothing goes out. Somebody else who waits for the same line still gets it.
  const stop = new AbortController(), fresh = { voice: rachel.id, text: 'Nobody hears this one.' };
  stop.abort();
  await assert.rejects(sounds.lineFor({}, fresh, { signal: stop.signal }), { name: 'AbortError' });
  await assert.rejects(sounds.lineFor({}, line, { again: true, signal: stop.signal }), { name: 'AbortError' });
  assert.equal(n(), before + 2);
  const [gone, here] = await Promise.allSettled([sounds.lineFor({}, fresh, { signal: stop.signal }), sounds.lineFor({}, fresh)]);
  assert.deepEqual([gone.reason?.name, here.value?.text], ['AbortError', 'Nobody hears this one.']); assert.equal(n(), before + 3);
  for (const s of [one, other, here.value]) await sounds.remove(s.id, { aside: false });
});

test('voices from a description stay to choose from', async () => {
  await assert.rejects(async () => sounds.designVoices({ description: 'a man' }), { status: 400 });
  const words = { description: 'A tired old sailor, slow and warm' };
  await Promise.all([sounds.designVoices(words), sounds.designVoices(words)]);
  assert.equal(asked('/v1/text-to-voice/design').length, 1);
  await sounds.designVoices({ description: 'A bright young woman, quick and friendly' });
  let { designs, making } = await sounds.voiceDesigns();
  assert.deepEqual([making, designs.length, designs[1].voices.length], ['', 2, 3]);
  await voice.sweepClips([]);
  assert(await voice.clipPath(designs[1].voices[0].file));
  await sounds.designKept(designs[1].voices[0].id, 'Sailor');
  ({ designs } = await sounds.voiceDesigns());
  assert.equal(designs[1].voices[0].kept, 'Sailor');
});

test('a deleted sound goes to Recently deleted and comes back; for good takes its file', async () => {
  const [s] = await sounds.list(), n = (await sounds.list()).length;
  await sounds.remove(s.id);
  assert.equal((await sounds.list()).length, n - 1);
  await sounds.recover();
  assert(await sounds.filePath(s.file), 'its file stays');
  const [item] = await store.listDeleted();
  assert.equal((await store.bringBack(item.id)).sound.id, s.id);
  assert.deepEqual((await sounds.list())[0], s);
  await sounds.remove(s.id);
  await store.forgetDeleted((await store.listDeleted())[0].id);
  assert.equal(await sounds.filePath(s.file), null);
});

test('Delete everything takes the sounds, also one still being made; the key and the voices stay', async () => {
  const job = await sounds.make({}, { kind: 'effect', text: 'slow wind' });
  await new Promise(r => setTimeout(r, 200));
  await store.deleteAllHistory();
  await settle(job.id);
  assert.deepEqual(await sounds.list(), []);
  assert.deepEqual(await fs.readdir(path.join(data, 'sounds')), []);
  assert.equal((await voice.listVoices()).length, 2);
  assert.equal((await eleven.status()).connected, true);
  assert.deepEqual(await eleven.disconnect(), { connected: false, keyPage: eleven.KEY_PAGE });
  assert.equal(await fs.access(path.join(data, 'elevenlabs.json')).then(() => true, () => false), false);
});

test('what it costs is said before: from what the same voice cost before, else its price', async () => {
  const { costWords } = await import('../public/sound.js'), voice = { id: 'v1', source: 'elevenlabs', rate: 2 }, model = { id: 'eleven_v4', rate: 1 };
  assert.match(costWords({ kind: 'speech', voice: { id: 'x', source: 'local' }, length: 20, takes: 1 }), /^Free/);
  assert.equal(costWords({ kind: 'speech', voice, model, length: 20, takes: 2 }), 'About 40 ElevenLabs credits a take, 80 in all.');
  assert.equal(costWords({ kind: 'speech', voice, model, length: 20, takes: 1, made: [{ kind: 'speech', voice: { id: 'v1' }, model: 'eleven_v4', text: '1234567890', cost: 30 }] }), 'About 60 ElevenLabs credits.');
  assert.match(costWords({ kind: 'speech', voice: { ...voice, rate: 1, dollars: 0.5 }, model, length: 20, takes: 1 }), /About 20 ElevenLabs credits\. This voice has its own price: \$0\.50 for 1,000 credits\./);
  const made = [{ kind: 'music', cost: 300, seconds: 30.04 }];
  assert.match(costWords({ kind: 'music', seconds: 30, takes: 2, made }), /^About 600 ElevenLabs credits, going by/);
  assert.equal(costWords({ kind: 'music', seconds: 60, takes: 1 }), 'About 900 ElevenLabs credits, by their price list.');
  assert.equal(costWords({ kind: 'effect', seconds: 20, takes: 4 }), 'About 3,200 ElevenLabs credits, by their price list.');
  assert.equal(costWords({ kind: 'effect', takes: 2 }), 'About 400 ElevenLabs credits, by their price list.');
});
test('how long words take to say, before they are made', async () => {
  const { saidIn } = await import('../public/sound.js'), text = 'x'.repeat(150);
  assert.equal(saidIn(text), 10);
  assert.equal(saidIn(`[whispers] ${text}`), 10, 'a direction isn’t said');
  assert.equal(saidIn(text, { speed: 1.25 }), 8);
  assert.equal(saidIn(text, { voice: { id: 'v1' }, made: [{ kind: 'speech', voice: { id: 'v1' }, text: 'x'.repeat(100), seconds: 10 }] }), 15, 'as fast as this voice was');
});
