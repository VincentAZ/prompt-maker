// Story: a script becomes scenes word for word, whatever the Brain answers; the store; and the list of what is being made.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { byPlace, filmOf, jsonIn, linesOf, nextStep, partsOf, plainScenes, readAgain, sayingFor, scenesFrom, secondsOf, splitScene, stillIdea, withNews, clipIdea, cueOf, putOf } from '../public/story-plan.js';
import { storyOrders } from '../public/story-orders.js';

process.env.PROMPT_MAKER_DATA = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-test-story-'));
const { buildStoryMessages, newStory, storyRef, validStories } = await import('../lib/stories.js');
const { storyWork } = await import('../lib/story-work.js');
const store = await import('../lib/store.js');
test.after(() => fs.rm(process.env.PROMPT_MAKER_DATA, { recursive: true, force: true }));
let n = 0;
const id = () => `id${String(n++).padStart(6, '0')}`;
const EMPTY = { cast: [], places: [] };

test('what is said in a script is found, and who says it', () => {
  const said = s => linesOf(s).map(l => [l.by, l.over, l.text]);
  assert.deepEqual(said('Mara: I never liked mornings.\nINT: the kitchen\nMusic: soft piano\nScene 2: the street'), [['Mara', false, 'I never liked mornings.']]);
  assert.deepEqual(said('INT. KITCHEN - MORNING\n\nMARA\n(softly)\nCome in.\nIt is open.\n\nShe waits.'), [['MARA', false, 'Come in. It is open.']]);
  assert.deepEqual(said('VO: Some days change everything.\nTOM (V.O.): I was there.\nSprecher: Und so beginnt es.'), [['', true, 'Some days change everything.'], ['TOM', true, 'I was there.'], ['', true, 'Und so beginnt es.']]);
  assert.deepEqual(said('The "Blue Door" café. She says “Come and look.” and smiles.'), [[null, false, 'Come and look.']]);
  assert.deepEqual(said('小明：你好吗？'), [['小明', false, '你好吗？']]);
  assert.deepEqual(said('Mara:\nFirst line\nsecond line\n\nShe leaves.'), [['Mara', false, 'First line second line']]);
  assert.equal(linesOf('She walks along the beach. The sun sets.').length, 0);
  assert.deepEqual(said('Audience: young parents\nKitchen: Early morning\nTagline: Bread with time\nhttps://example.com/bread\nWe see: a baker.\nVerteller: Het is stil.'), [['', true, 'Het is stil.']]);
  assert.deepEqual(said('anna: see you\nben: bye\nanna: bye'), [['anna', false, 'see you'], ['anna', false, 'bye']]);
  assert.deepEqual(said('VIDEO: A street at night\nAUDIO: The city never sleeps.\nVIDEO: A window\nAUDIO: MARA: Are you awake?\nVIDEO: The sea\nAUDIO: SFX waves'), [['', true, 'The city never sleeps.'], ['MARA', false, 'Are you awake?']]);
});

test('a long line is cut at full stops, and no word is lost', () => {
  const words = Array.from({ length: 14 }, (_, i) => `This is sentence number ${i + 1} of the story.`).join(' ');
  for (const who of ['Mara', 'VO']) {
    const parts = linesOf(`${who}: ${words}`);
    assert.ok(parts.length > 3 && parts.every(p => sayingFor(p.text) <= 11));
    assert.equal(parts.map(p => p.text).join(' '), words);
  }
  const endless = 'word '.repeat(400).trim();
  assert.equal(linesOf(`Mara: ${endless}`).map(p => p.text).join(' '), endless);
  const signs = '我们走了很久'.repeat(150), cut = linesOf(`小明：${signs}。`);
  assert.ok(cut.length > 5 && cut.every(p => sayingFor(p.text) <= 11));
  assert.equal(cut.map(p => p.text).join(''), `${signs}。`);
});

test('a long script goes in parts, with every line in one of them', () => {
  const script = Array.from({ length: 40 }, (_, i) => `Scene ${i + 1}\nShe walks past house number ${i + 1}, and looks at the windows for a while.\n\nMARA: Line ${i + 1} is here.\n`).join('\n');
  const parts = partsOf(script);
  assert.ok(parts.length > 1 && parts.every(p => p.text.length <= 2600));
  assert.deepEqual(parts.flatMap(p => p.lines.map(l => l.n)), Array.from({ length: 40 }, (_, i) => i + 1));
  assert.ok(parts.every(p => p.lines.every(l => p.text.includes(`[L${l.n}: MARA says “${l.text}”]`))));
  for (let i = 1; i <= 40; i++) assert.ok(parts.some(p => p.text.includes(`house number ${i},`)));
});

test('whatever the Brain answers, every line is said once, in its own words', () => {
  const [part] = partsOf('Mara: One.\nTom: Two.\nMara: Three.\nVO: Four.');
  const r = scenesFrom(jsonIn('Here you are:\n```json\n{"title":"T","cast":[{"name":"Mara","looks":"short hair"},],"scenes":[{"see":"Mara waits","who":"mara","shot":"close","line":"L3","says":{"text":"Changed words"}},{"see":"Tom","who":"Tom","line":"L2","seconds":"99"},{"see":"again","line":"L2"}]}\n```'), part.lines, EMPTY, id);
  assert.deepEqual(r.scenes.filter(s => s.says).map(s => s.says.text), ['One.', 'Two.', 'Three.', 'Four.']); // (in the order of the script)
  assert.equal(r.cast.length, 2);
  assert.equal(r.cast.find(c => c.name === 'Mara').looks, 'short hair');
  assert.deepEqual(r.scenes.find(s => s.says?.text === 'Four.').says, { text: 'Four.', by: null, over: true });
  assert.equal(r.scenes.find(s => s.says?.text === 'Two.').seconds, 20);
  assert.throws(() => jsonIn('I cannot do that.'));
  assert.throws(() => scenesFrom({ scenes: [] }, [], EMPTY, id));
});

test('an idea has lines only when the Brain writes them; a person and a place are the same one under any spelling', () => {
  const r = scenesFrom({ scenes: [{ see: 'a', who: 'Mara', place: 'The Kitchen', says: { by: 'Mara', text: '“Hello.”', over: false } }, { see: 'b', who: 'mara ', place: 'kitchen', says: { by: null, text: 'Later.', over: true } }] }, [], { cast: [{ id: 'maramara', name: 'Mara', looks: '', wears: '', person: 'p1', voice: null }], places: [] }, id);
  assert.deepEqual(r.scenes.map(s => s.who), ['maramara', 'maramara']);
  assert.equal(r.places.length, 1);
  assert.deepEqual(r.scenes.map(s => s.says), [{ text: 'Hello.', by: 'maramara', over: false }, { text: 'Later.', by: null, over: true }]);
});

test('without a Brain the script still becomes scenes', () => {
  const [part] = partsOf('She opens the door.\n\nMara: Come in.\n\nThe cat walks past.');
  const r = plainScenes(part, EMPTY, id);
  assert.deepEqual(r.scenes.map(s => [s.see, s.says?.text || '']), [['She opens the door.', ''], ['', 'Come in.'], ['The cat walks past.', '']]);
});

test('a script read again changes only what changed in the script, and nothing you did yourself', () => {
  const scene = (see, text = '', more = {}) => ({ id: id(), see, shot: '', moves: '', place: null, who: null, says: text ? { text, by: null, over: true } : null, seconds: 3, still: null, clip: null, ...more });
  const was = 'Mara stands in the kitchen.\n\nMARA: Good morning.\n\nThe cat sleeps on the chair.\n\nVO: We went to the old house by the sea.\n\nA bus drives past the window.\n\nTOM: Nobody was there.';
  const old = [scene('Mara in the kitchen', 'Good morning.', { still: { render: 'a', file: 'a.png' } }), scene('The cat sleeps on the chair'), scene('A street', 'We went to the old house by the sea.'), scene('A bus drives past the window'), scene('Tom', 'Nobody was there.')];
  // The same script again, in other words of the Brain: nothing moves. Neither does what you changed, added or took out.
  const again = [scene('kitchen, Mara', 'Good morning.'), scene('A cat asleep, chair'), scene('street', 'We went to the old house by the sea.'), scene('bus, window'), scene('Tom at the door', 'Nobody was there.')];
  assert.deepEqual(readAgain(old, again, { was, script: was }), { scenes: old, fresh: 0, changed: 0, gone: 0 });
  const mine = [old[0], scene('My own extra shot of the sea'), { ...old[2], says: { ...old[2].says, text: 'We went to that old house by the sea, at last.' } }, old[4]];
  assert.deepEqual(readAgain(mine, again, { was, script: was }), { scenes: mine, fresh: 0, changed: 0, gone: 0 });
  // One line changed, one scene new, one gone, and somebody else says the last one.
  const script = was.replace('the old house', 'the new house').replace('The cat sleeps on the chair.', 'The cat sleeps on the chair.\n\nA dog runs along the beach.').replace('A bus drives past the window.\n\n', '').replace('TOM:', 'MARA:');
  const now = [scene('kitchen, Mara', 'Good morning.'), scene('the chair, the cat sleeps'), scene('A dog runs along the beach'), scene('street', 'We went to the new house by the sea.'), scene('Mara', 'Nobody was there.', { says: { text: 'Nobody was there.', by: 'maramara', over: false }, who: 'maramara' })];
  const r = readAgain(old, now, { was, script });
  assert.deepEqual([r.fresh, r.changed, r.gone], [1, 2, 1]);
  assert.deepEqual(r.scenes.map(s => s.id), [old[0].id, old[1].id, now[2].id, old[2].id, old[4].id]);
  assert.equal(r.scenes[0], old[0]);
  assert.equal(r.scenes[3].says.text, 'We went to the new house by the sea.');
  assert.deepEqual([r.scenes[4].says.by, r.scenes[4].who], ['maramara', 'maramara']);
});

test('read again: the same words twice, a line you split, words the Brain thought up, and a script that is the same', () => {
  const scene = (see, text = '', by = null, more = {}) => ({ id: id(), see, shot: '', moves: '', place: null, who: by, says: text ? { text, by, over: !by } : null, seconds: 3, still: null, clip: null, ...more });
  const cast = [{ id: 'maramara', name: 'Mara' }, { id: 'tomtomto', name: 'Tom' }], texts = r => r.scenes.map(s => [s.says?.text, s.says?.by]);
  // “Yes.” is said by Mara; now Tom says it after her. Both are there, each in their own scene.
  const old = [scene('Mara', 'Yes.', 'maramara'), scene('Tom', 'Then we go.', 'tomtomto')];
  let r = readAgain(old, [scene('a', 'Yes.', 'maramara'), scene('b', 'Yes.', 'tomtomto'), scene('c', 'Then we go.', 'tomtomto')], { was: 'MARA: Yes.\nTOM: Then we go.', script: 'MARA: Yes.\nTOM: Yes.\nTOM: Then we go.', cast });
  assert.deepEqual(texts(r), [['Yes.', 'maramara'], ['Yes.', 'tomtomto'], ['Then we go.', 'tomtomto']]);
  assert.deepEqual([r.scenes[0], r.scenes[2], r.fresh, r.changed, r.gone], [old[0], old[1], 1, 0, 0]);
  // … and taken out again, it is hers that stays.
  r = readAgain(r.scenes, [scene('a', 'Yes.', 'maramara'), scene('c', 'Then we go.', 'tomtomto')], { was: 'MARA: Yes.\nTOM: Yes.\nTOM: Then we go.', script: 'MARA: Yes.\nTOM: Then we go.', cast });
  assert.deepEqual([r.scenes, r.gone], [old, 1]);
  // A line over two scenes: the half that is still the same stays, the other gets its new words.
  const split = [scene('wide', 'We waited a long time.', 'maramara', { still: { render: 'a', file: 'a.png' } }), scene('close', 'Nobody came.', 'maramara'), old[1]];
  const was = 'MARA: We waited a long time. Nobody came.\nTOM: Then we go.', now = text => [scene('x', text, 'maramara'), scene('y', 'Then we go.', 'tomtomto')];
  r = readAgain(split, now('We waited a long time. Nobody came home.'), { was, script: was.replace('came.', 'came home.'), cast });
  assert.deepEqual([texts(r).map(t => t[0]), r.scenes[0], r.changed, r.gone], [['We waited a long time.', 'Nobody came home.', 'Then we go.'], split[0], 1, 0]);
  assert.deepEqual(readAgain(split, now('We waited a long time. Nobody came.'), { was, script: `${was}\n`, cast }).scenes, split);
  r = readAgain(split, [scene('y', 'Then we go.', 'tomtomto')], { was, script: 'TOM: Then we go.', cast });
  assert.deepEqual([r.scenes, r.gone], [[old[1]], 2]);
  // An idea: the Brain wrote the words, and you changed them. Another idea beside it leaves them alone.
  const idea = [scene('A baker opens the shop', 'Good morning to you all.'), scene('A child looks at the bread')];
  const again = [scene('A baker opens the shop door', 'Good morning to everybody here.'), scene('A child looks at the bread', 'How much is it?'), scene('A dog waits outside in the rain')];
  r = readAgain(idea, again, { was: 'A baker opens the shop.\n\nA child looks at the bread.', script: 'A baker opens the shop.\n\nA child looks at the bread.\n\nA dog waits outside in the rain.', cast });
  assert.deepEqual(r.scenes, [...idea, again[2]]);
  assert.deepEqual(readAgain(idea, again, { was: 'An idea.', script: 'An idea.' }).scenes, idea);
  // The reading stopped halfway the last time: what came in then isn't there twice.
  assert.deepEqual(readAgain(old, now('Yes.'), { was: '', script: 'MARA: Yes.\nTOM: Then we go.', cast }).scenes, old);
});

test('read again: a description beside a line, an extra shot, a line of your own, and the rest of a script that was read halfway', () => {
  const scene = (see, text = '', by = null) => ({ id: id(), see, shot: '', moves: '', place: null, who: by, says: text ? { text, by, over: !by } : null, seconds: 3, still: null, clip: null });
  const cast = [{ id: 'maramara', name: 'Mara' }];
  // The line is the same, what you see beside it isn't.
  const was = 'Mara stands behind the wooden counter.\n\nMARA: Good morning, everybody.\n\nThe old cat sleeps on a chair by the door.', old = [scene('Mara behind the wooden counter', 'Good morning, everybody.', 'maramara'), scene('The old cat sleeps on a chair by the door'), scene('The old cat sleeps on a chair by the door')];
  let r = readAgain(old, [scene('Mara sits on a big flour sack', 'Good morning, everybody.', 'maramara'), scene('The old cat, a chair by the door')], { was, script: was.replace('stands behind the wooden counter', 'sits on a big flour sack'), cast });
  assert.deepEqual([r.scenes[0].see, r.scenes[0].id, r.changed, r.gone, r.fresh, r.scenes.length], ['Mara sits on a big flour sack', old[0].id, 1, 0, 0, 3]);
  // One word of the cat changed: the extra shot you added of it stays.
  r = readAgain(old, [scene('Mara behind the wooden counter', 'Good morning, everybody.', 'maramara'), scene('The old cat sleeps on a chair by the window')], { was, script: was.replace('by the door', 'by the window'), cast });
  assert.deepEqual([r.scenes.map(s => s.id), r.gone], [old.map(s => s.id), 0]);
  // … and both go when the cat does.
  r = readAgain(old, [scene('Mara behind the wooden counter', 'Good morning, everybody.', 'maramara')], { was, script: was.split('\n\n').slice(0, 2).join('\n\n'), cast });
  assert.deepEqual([r.scenes, r.gone], [[old[0]], 2]);
  // A line in words of your own isn't taken for a new one that looks like it.
  const mine = [{ ...old[0], says: { ...old[0].says, text: 'Come inside, it is warm.' } }, old[1]], extra = 'MARA: Mara here, come on inside, it is warm.';
  r = readAgain(mine, [scene('a', 'Good morning, everybody.', 'maramara'), scene('The old cat sleeps on a chair by the door'), scene('b', 'Mara here, come on inside, it is warm.', 'maramara')], { was, script: `${was}\n\n${extra}`, cast });
  assert.deepEqual(r.scenes.map(s => s.says?.text), ['Come inside, it is warm.', undefined, 'Mara here, come on inside, it is warm.']);
  // Read halfway: what was read is known, so only the rest comes in, and what you did meanwhile stays.
  const long = Array.from({ length: 30 }, (_, i) => `Number ${i + 1} walks along the quiet street with a red umbrella and looks at the houses.\n\nVO: This is what number ${i + 1} thought about it that day.`).join('\n\n'), parts = partsOf(long, 1200);
  assert.ok(parts.length > 2 && parts.at(-1).to === long.length);
  const read = long.slice(0, parts[0].to), lines = [...read.matchAll(/number (\d+) thought/g)].length;
  assert.equal(linesOf(read).length, parts[0].lines.length); assert.equal(lines, parts[0].lines.length);
  const first = linesOf(read).slice(1).map((l, i) => scene(`Number ${i + 2} in the street`, l.text)); // (the first scene you took out)
  first[0] = { ...first[0], says: { ...first[0].says, text: 'Something I wrote myself.' } };
  r = readAgain(first, linesOf(long).map((l, i) => scene(`Number ${i + 1}, street`, l.text)), { was: read, script: long, cast });
  assert.deepEqual(r.scenes.slice(0, first.length), first);
  assert.deepEqual([r.scenes.length, r.fresh], [29, 30 - lines]);
});

test('a line is never cut in a number, an address or a name', () => {
  const words = 'The good bread of old Dr. May costs 3.50 today at www.bread.com and it is worth every cent of that money, she says to them'.split(' ');
  for (const text of [`${words.join(' ')}. ${words.join(' ')}. ${words.join(' ')}.`, 'A jar holds 1.5 litres of milk.', 'Ask Dr. May about it.', 'It is 10:30 now, or 9–5 for J. Miller.']) {
    const cuts = [...linesOf(`Mara: ${text}`).map(l => l.text), ...splitScene({ id: 'scene001', seconds: 3, says: { text, by: null, over: true } }, id).map(s => s.says.text)];
    for (const c of cuts) { assert.doesNotMatch(c, /(?:Dr\.|\b3\.|\b1\.|www\.|bread\.|10:|J\.)$/); assert.doesNotMatch(c, /^(?:50|5 litres|com|30)\b/); }
  }
});

test('a scene with a long line becomes two, cut where it reads best', () => {
  const one = { id: 'scene001', see: 'Mara', shot: 'close', moves: '', place: null, who: 'maramara', says: { text: 'We waited a long time. Nobody came, so we went home.', by: 'maramara', over: false }, seconds: 6, still: { render: 'a', file: 'a.png' }, clip: { render: 'b', file: 'b.mp4' } };
  const [a, b] = splitScene(one, id);
  assert.deepEqual([a.says.text, b.says.text], ['We waited a long time.', 'Nobody came, so we went home.']);
  assert.deepEqual([a.id, a.still, a.clip, b.still, b.clip, a.seconds, b.seconds, b.who], ['scene001', one.still, null, null, null, 3, 3, 'maramara']);
  assert.notEqual(b.id, a.id);
  const cutAt = text => splitScene({ ...one, says: { ...one.says, text } }, id).map(s => s.says.text);
  assert.deepEqual(cutAt('I would like one roll, please. I have no money.'), ['I would like one roll, please.', 'I have no money.']);
  assert.deepEqual(cutAt('No. We waited for you at the station, and then the last train left.'), ['No. We waited for you at the station,', 'and then the last train left.']);
  assert.equal(splitScene({ ...one, says: null }, id)[1].says, null);
});

test('what comes next, and what a picture is asked for', () => {
  const story = { ...newStory(), look: 'warm light', cast: [{ id: 'maramara', name: 'Mara', looks: 'short hair', wears: 'a red coat', person: null, voice: null }], places: [{ id: 'kitchen', name: 'Kitchen', looks: 'a small kitchen', still: null }] };
  const scene = more => ({ id: id(), see: 'Mara waits', shot: 'wide', moves: '', place: 'kitchen', who: 'maramara', says: null, seconds: 3, still: null, clip: null, ...more });
  const there = Boolean;
  assert.equal(nextStep(story, there).step, 'scenes');
  story.scenes = [scene(), scene({ shot: 'medium' })];
  assert.equal(nextStep(story, there, { unsaid: s => s === story.scenes[1] }).step, 'lines');
  assert.equal(nextStep(story, there).step, 'places');
  story.places[0].still = { render: 'k', file: 'k.png' };
  assert.equal(nextStep(story, there).step, 'stills');
  assert.ok(byPlace(story, story.scenes[0]) && !byPlace(story, { ...story.scenes[0], shot: 'close' }));
  assert.equal(stillIdea(story, story.scenes[0], { there: true }), 'Wide shot, the whole place in view: Mara waits. Mara: short hair. Mara wears a red coat. warm light.');
  assert.equal(stillIdea(story, story.scenes[0], { kept: true }), 'Wide shot, the whole place in view: Mara waits. Mara wears a red coat. Where: a small kitchen. warm light.');
  for (const s of story.scenes) s.still = { render: 's', file: 's.png' };
  assert.equal(nextStep(story, there).step, 'clips');
  for (const s of story.scenes) s.clip = { render: 'v', file: 'v.mp4' };
  assert.equal(nextStep(story, there).step, 'film');
  story.film = 'film0001';
  assert.equal(nextStep(story, there).step, 'update');
  assert.equal(nextStep(story, there, { inFilm: () => true }).step, 'film');
  assert.ok(secondsOf({ seconds: 2, says: { text: 'A line that takes a good deal longer than two seconds to say out loud.' } }) > 4);
  assert.equal(secondsOf({ seconds: 2, says: { text: 'Short.' } }, 4), 4.6);
});

test('a story is checked before it is kept, and the Brain is told the rules that fit', async () => {
  const s = { ...newStory(), id: 'story001', title: 'T', cast: [{ id: 'maramara', name: 'Mara', looks: '', wears: '', person: null, voice: null }] };
  s.scenes = [{ id: 'scene001', see: 'x', shot: 'wide', moves: '', place: null, who: 'maramara', says: { text: 'Hi.', by: 'maramara', over: false }, seconds: 3, still: null, clip: null }];
  const book = p => ({ current: 0, pages: [p] });
  assert.ok(validStories(book(s)));
  assert.ok(!validStories(book({ ...s, scenes: [{ ...s.scenes[0], who: 'somebody' }] })));
  assert.ok(!validStories(book({ ...s, scenes: [{ ...s.scenes[0], still: { render: 'a', file: '../x.png' } }] })));
  assert.ok(!validStories(book({ ...s, shape: 'round' })));
  assert.deepEqual(storyRef({ id: 'story001', scene: 'scene001', what: 'still' }), { id: 'story001', scene: 'scene001', what: 'still' });
  assert.equal(storyRef({ id: 'story001', scene: '../x', what: 'still' }), null);
  const { revision } = await store.getStories();
  await store.saveStories({ revision, ...book(s) });
  await assert.rejects(store.saveStories({ revision, ...book(s) }), { status: 409 });
  // One kept before a story had everything it has now still opens.
  const { read, put, ...older } = s; // eslint-disable-line no-unused-vars
  await fs.writeFile(path.join(process.env.PROMPT_MAKER_DATA, 'stories.json'), JSON.stringify({ revision: 'r', ...book(older) }));
  assert.deepEqual((await store.getStories()).pages, [s]);
  const [part] = partsOf('Mara: Hi.'), ask = buildStoryMessages({ part, n: 1, total: 1, known: { ...EMPTY, look: '' } });
  assert.match(ask[0].content, /never write them again/);
  assert.match(buildStoryMessages({ part: partsOf('A cat in the rain.')[0], n: 1, total: 1, known: { ...EMPTY, look: '' }, long: 30 })[0].content, /add "says"/);
});

test('the story is a film, and what is made again later takes its place without touching your cuts', async () => {
  const { validFilms } = await import('../lib/films.js');
  const scene = (key, says = null) => ({ id: `scene00${key}`, see: 'x', shot: '', moves: '', place: null, who: null, says, seconds: 3, still: null, clip: null });
  const line = over => ({ text: 'Hello there.', by: null, over });
  const story = { ...newStory(), title: 'T', shape: 'tall', music: 'song1', scenes: [scene(1, line(true)), scene(2, line(false)), scene(3), scene(4)] };
  const how = { newId: id, still: s => ({ render: `p${s.id}`, file: 'a.png' }), said: s => (s.says ? { id: `say${s.id}`, seconds: 4 } : null), clip: s => (s.id === 'scene002' ? { render: 'v2', file: 'v.mp4', seconds: 4.6, talks: true } : s.id === 'scene003' ? { render: 'v3', file: 'v.mp4', seconds: 5 } : null) };
  const film = filmOf(story, how);
  assert.ok(validFilms({ current: 0, pages: [film] }));
  assert.deepEqual(film.clips.map(c => [c.id, c.render, c.end, Boolean(c.still)]), [['scene001', 'pscene001', 4.6, true], ['scene002', 'v2', null, false], ['scene003', 'v3', 3, false], ['scene004', 'pscene004', 3, true]]);
  assert.deepEqual(film.sounds.map(s => [s.sound, s.clip]), [['sayscene001', 'scene001'], ['song1', null]]); // (the clip that speaks itself isn't heard twice)
  assert.equal(filmOf(story, { newId: id }).clips.length, 0);
  assert.equal(filmOf(story, { newId: id, card: true }).clips.length, 4);
  // What you did in the film stays: an order of your own, a part cut out, a clip split in two, how loud it is, a voice you put there.
  const put = putOf(film), own = { ...film.sounds[1], id: 'myvoice1', kind: 'speech', clip: 'scene001', sound: 'mine' };
  const [one, two, three] = film.clips, worked = { ...film, id: 'film0001', sounds: [...film.sounds.map(s => (s.sound === 'sayscene001' ? { ...s, at: 0.8 } : s)), own], clips: [{ ...three, end: 1.2, view: [0.2, 0.5], gain: 0.6 }, { ...three, id: 'split001', start: 1.2, end: 2.5 }, two, one] };
  const fresh = filmOf(story, { ...how, said: s => (s.says ? { id: `new${s.id}`, seconds: 4 } : null), clip: s => ({ render: `n${s.id}`, file: 'n.mp4', seconds: 5 }) });
  const now = withNews(worked, fresh, ['scene001', 'scene003', 'scene004'], { put, seconds: () => 5 });
  assert.ok(validFilms({ current: 0, pages: [now] }));
  assert.deepEqual(now.clips.map(c => [c.id, c.render, c.start, c.end]), [['scene003', 'nscene003', 0, 1.2], ['split001', 'nscene003', 1.2, 2.5], ['scene002', 'v2', 0, null], ['scene001', 'nscene001', 0, 4.6]]); // (scene 4, which you took out, stays out)
  assert.deepEqual([now.clips[0].view, now.clips[0].gain], [[0.2, 0.5], 0.6]);
  assert.deepEqual(now.sounds.map(s => [s.id, s.sound, s.at]), [[cueOf('scene001'), 'newscene001', 0.8], [film.sounds[1].id, 'song1', 0], ['myvoice1', 'mine', 0]]);
  assert.equal(withNews(worked, fresh, ['scene004'], { put: {} }).clips.length, 5); // (one that is new in the story goes in)
  // Opened early, with pictures, and cut: the clips come in the parts you made, and another take you chose stays.
  const early = filmOf(story, { ...how, clip: () => null }), pic = early.clips[2], later = { id: 'picpart2', start: 0, end: 2 };
  const edited = { ...early, clips: [early.clips[0], { ...early.clips[1], end: 1.5 }, { ...pic, end: 1 }, { ...pic, ...later }, early.clips[3]], sounds: [{ ...early.sounds[0], sound: 'mytake' }, { id: 'bell0001', sound: 'bell', kind: 'effect', clip: 'picpart2', at: 0.5, from: 0, long: null, gain: 1, fadeIn: 0, fadeOut: 0 }], titles: [] };
  const alive = filmOf(story, { ...how, clip: s => ({ render: `n${s.id}`, file: 'n.mp4', seconds: 5 }) }), cutUp = withNews(edited, alive, ['scene001', 'scene002', 'scene003'], { put: putOf(early), seconds: () => 5 });
  assert.deepEqual(cutUp.clips.slice(1, 4).map(c => [c.id, c.render, c.start, c.end, c.still]), [['scene002', 'nscene002', 0, 1.5, undefined], ['scene003', 'nscene003', 0, 1, undefined], ['picpart2', 'nscene003', 1, 3, undefined]]);
  assert.deepEqual(cutUp.sounds.slice(0, 2).map(x => [x.sound, x.at]), [['mytake', early.sounds[0].at], ['bell', 1.5]]);
  const trimmed = withNews({ ...early, sounds: [{ ...early.sounds[0], from: 0.4, long: 1 }] }, filmOf(story, { ...how, clip: () => null, said: () => ({ id: 'another', seconds: 3 }) }), ['scene001'], { put: putOf(early) }).sounds[0];
  assert.deepEqual([trimmed.sound, trimmed.from, trimmed.long], ['another', 0, null]);
  // Two scenes with the same video from your Library: only the one that is new changes.
  const twice = { ...film, clips: [{ ...one, render: 'v9', file: 'v.mp4' }, { ...two, render: 'v9', file: 'v.mp4' }, { ...two, id: 'split002', render: 'v9', file: 'v.mp4', start: 1, end: 2 }, three] };
  assert.deepEqual(withNews(twice, fresh, ['scene001'], { put: putOf(twice), seconds: () => 5 }).clips.map(c => c.render), ['nscene001', 'v9', 'v9', three.render]);
  const cast = { ...story, cast: [{ id: 'maramara', name: 'Mara' }] };
  assert.equal(clipIdea(cast, { see: 'Mara waits', moves: 'She turns', who: 'maramara', says: { text: 'Hi.', by: 'maramara', over: false } }), 'Mara waits. She turns. Mara says: “Hi.”');
  assert.equal(clipIdea(cast, { see: 'Mara waits', moves: 'She turns', who: 'maramara', says: { text: 'Hi.', by: 'maramara', over: false } }, { speaks: true }), 'Mara waits. She turns.');
});

// ---------- what is being made ----------
const wait = async (ok, what) => { for (let i = 0; i < 200; i++) { if (await ok()) return; await new Promise(r => setTimeout(r, 5)); } assert.fail(`waited for ${what}`); };
function bench(change = {}) {
  const log = [], file = path.join(process.env.PROMPT_MAKER_DATA, `work-${n++}.json`);
  const how = {
    file,
    say: async l => { log.push(`say ${l.text}`); return { id: `sound${l.text}`, seconds: 1 }; },
    write: async o => { log.push(`write ${o.story.scene}${o.line?.sound ? ` with ${o.line.sound}` : ''}`); return { id: `entry-${o.story.scene}` }; },
    draw: async i => { log.push(`draw ${i.entry}`); return 1; },
    ...change,
  };
  return { log, file, work: storyWork(how), how };
}
const item = (scene, more = {}) => ({ scene, what: 'still', order: { modelId: 'm' }, flow: 'flow1', ...more });

test('prompts first, then their pictures; a line is said once, and goes along', async () => {
  const { log, work } = bench();
  await work.add('story001', [item('scene001'), item('scene002'), item('scene003', { what: 'clip', order: { line: { voice: 'v', text: 'Hi' } } })]);
  await wait(async () => (await work.list()).every(i => i.state === 'done'), 'all three');
  assert.deepEqual(log, ['write scene001', 'write scene002', 'draw entry-scene001', 'draw entry-scene002', 'say Hi', 'write scene003 with soundHi', 'draw entry-scene003']);
  const [first] = await work.list();
  assert.ok(first.entry && !first.order);
  assert.equal((await work.seen((await work.list()).map(i => i.id))).length, 0);
});

test('two windows don’t order the same scene twice; one that fails doesn’t stop the rest, and can be tried again', async () => {
  let bad = true, open;
  const gate = new Promise(r => { open = r; });
  const { work } = bench({ write: async o => { await gate; if (bad && o.story.scene === 'scene001') throw new Error('No room.'); return { id: `entry-${o.story.scene}` }; } });
  await work.add('story001', [item('scene001'), item('scene002')]);
  assert.equal((await work.add('story001', [item('scene001'), item('scene003')])).added, 1);
  open();
  await wait(async () => !work.busy(), 'the end');
  assert.deepEqual((await work.list()).map(i => [i.scene, i.state, i.error]), [['scene001', 'failed', 'No room.'], ['scene002', 'done', ''], ['scene003', 'done', '']]);
  bad = false;
  await work.again({ story: 'story001' }); // (what failed is only tried again when you ask for it)
  assert.ok(!work.busy());
  await work.again({ item: (await work.list())[0].id });
  await wait(async () => !work.busy(), 'the second try');
  assert.ok((await work.list()).every(i => i.state === 'done'));
});

test('a deleted scene, a deleted story and Delete everything stop what was still waiting; a list that can’t be saved starts nothing', async () => {
  let open, gate = new Promise(r => { open = r; });
  const gone = new Set(), { work, log } = bench({ wanted: async i => !gone.has(i.scene), write: async (o, signal) => { await gate; signal.throwIfAborted(); return { id: `entry-${o.story.scene}` }; } });
  await work.add('story001', [item('scene001'), item('scene002')]);
  gone.add('scene002');
  await assert.rejects(work.add('story001', [item('scene002')]), { status: 409 });
  open();
  await wait(async () => !work.busy(), 'the end');
  assert.deepEqual((await work.list()).map(i => [i.scene, i.state]), [['scene001', 'done']]);
  gate = new Promise(r => { open = r; });
  await work.add('story001', [item('scene003'), item('scene004')]);
  work.forget();
  open();
  await new Promise(r => setTimeout(r, 30));
  assert.deepEqual([await work.list(), log], [[], ['draw entry-scene001']]);
  const full = bench({ file: path.join(process.env.PROMPT_MAKER_DATA, 'no-such-folder', 'work.json') });
  await assert.rejects(full.work.add('story001', [item('scene001')]), { status: 507 });
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual([full.log, await full.work.list()], [[], []]);
});

test('a line that may have been paid for isn’t tried again by itself, and a new take keeps its number over a restart', async () => {
  const asked = [], file = path.join(process.env.PROMPT_MAKER_DATA, 'numbers.json');
  const line = (scene, text, more) => ({ scene, what: 'line', order: { voice: 'v1', text, ...more } });
  const { work } = bench({ file, say: async (o, signal, number) => { asked.push([o.text, number]); throw new Error('The connection broke.'); } });
  await work.add('story001', [line('scene001', 'Yes.'), line('scene002', 'Yes.'), line('scene003', 'No.')]);
  await wait(async () => !work.busy(), 'the end');
  assert.deepEqual(asked.map(a => a[0]), ['Yes.', 'No.']);
  assert.deepEqual((await work.list()).map(i => i.state), ['failed', 'failed', 'failed']);
  // Closed in the middle of a new take: it goes on under the same number.
  const numbers = [], gate = new Promise(() => {}), name = path.join(process.env.PROMPT_MAKER_DATA, 'takes.json');
  const first = bench({ file: name, say: (o, signal, number) => { numbers.push(number); return gate; } });
  await first.work.add('story001', [line('scene001', 'Yes.', { again: true })]);
  await wait(async () => numbers.length === 1, 'the order');
  const second = bench({ file: name, say: async (o, signal, number) => { numbers.push(number); return { id: 'sound1', seconds: 1 }; } });
  assert.equal((await second.work.list())[0].state, 'left');
  await second.work.again({ story: 'story001' });
  await wait(async () => numbers.length === 2, 'the order again');
  assert.equal(numbers[0], numbers[1]);
  assert.match(numbers[0], /^[a-f0-9-]{36}$/);
});

test('Stop keeps what is made and written; after a restart nothing starts by itself, and it goes on where it was', async () => {
  const { work, file, how } = bench({ draw: (i, signal) => (i.entry === 'entry-scene001' ? 1 : new Promise((_, no) => signal.addEventListener('abort', () => no(Object.assign(new Error('x'), { name: 'AbortError' }))))) });
  await work.add('story001', [item('scene001'), item('scene002')]);
  await wait(async () => (await work.list())[1].state === 'making', 'the second');
  await work.stop({ story: 'story001' });
  await wait(async () => (await work.list())[1].state === 'left', 'the stop');
  assert.deepEqual((await work.list()).map(i => [i.state, i.entry]), [['done', 'entry-scene001'], ['left', 'entry-scene002']]);
  // (closed in the middle)
  const kept = JSON.parse(await fs.readFile(file, 'utf8'));
  await fs.writeFile(file, JSON.stringify(kept.map(i => (i.scene === 'scene002' ? { ...i, state: 'making' } : i))));
  const log = [], later = storyWork({ ...how, write: async () => assert.fail('it was written already'), draw: async i => { log.push(i.entry); return 1; } });
  assert.equal((await later.list())[1].state, 'left');
  assert.ok(!later.busy());
  await later.again({ story: 'story001' });
  await wait(async () => !later.busy(), 'the rest');
  assert.deepEqual(log, ['entry-scene002']);
});

test('a clip is never asked of a workflow that only saves a picture', () => {
  const models = [{ id: 'a', name: 'A', kind: 'video' }, { id: 'b', name: 'B', kind: 'video' }], maps = { image: true };
  const flows = { a: [{ id: 'a1', maps, picturesOnly: true }], b: [{ id: 'b1', maps, picturesOnly: true }, { id: 'b2', maps }] };
  const orders = storyOrders({ models: () => models, flows: id => flows[id], trouble: () => false, task: () => 'animate', keeps: () => false, usual: id => `${id}1`, pace: id => (id === 'a' ? { perRender: 1 } : null), person: () => null, item: () => null, brain: () => null });
  assert.equal(orders.best({ models: {} }, 'clip').id, 'b');
  assert.equal(orders.best({ models: { clip: 'a' } }, 'clip').id, 'b', 'not even the one you chose, when it can only make pictures');
});
