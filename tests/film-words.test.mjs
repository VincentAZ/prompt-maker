// Joins between clips, and the words on a film: when they are there, and that films from before still open.
import test from 'node:test';
import assert from 'node:assert/strict';
const { clipPoints, layOut, levelAt, splitClip, withoutClip } = await import('../public/film-sound.js');
const { MOST_LINES, captionsOf, filmSize, phrases, srt, tidied, titleAt, titlesOf } = await import('../public/film-words.js');
const { validFilms } = await import('../lib/films.js');
const id = n => String(n).padStart(12, '0');
const clip = (n, start, end, more = {}) => ({ id: id(n), render: 'r', file: `${n}.mp4`, start, end, ...more });
const near = (a, b, by = 0.0011) => assert(Math.abs(a - b) <= by, `${a} is not ${b}`);
const title = (n, more = {}) => ({ id: id(n), text: 'Hello', style: 'big', clip: null, at: 0, seconds: 2, x: 0.5, y: 0.5, size: 1, ...more });
const sound = (n, more = {}) => ({ id: id(n), sound: 'voice', kind: 'speech', clip: null, at: 0, from: 0, long: null, gain: 1, fadeIn: 0, fadeOut: 0, ...more });
const soundOf = () => ({ seconds: 2, loop: false });

test('two clips that go over into each other make the film shorter, and sounds stay on their picture', () => {
  const film = { clips: [clip(1, 0, 5), clip(2, 0, 5, { join: 'mix' })], sounds: [sound(3, { clip: id(2), at: 1 })] };
  let plan = layOut(film, { soundOf });
  assert.deepEqual([plan.total, plan.clips[1].at, plan.clips[1].mix, plan.sounds[0].at], [9.5, 4.5, 0.5, 5.5]);
  assert.deepEqual(layOut({ ...film, clips: film.clips.map(({ join, ...c }) => c) }, { soundOf }).total, 10); // eslint-disable-line no-unused-vars
  plan = layOut({ clips: [clip(1, 0, 5), clip(2, 0, 5, { join: 'black', joinFor: 1 })] });
  assert.deepEqual([plan.total, plan.clips[1].at, plan.clips[1].black], [10, 5, 1], 'through black takes no time away');
  plan = layOut({ clips: [clip(1, 0, 1, { join: 'mix' }), clip(2, 0, 0.5, { join: 'mix', joinFor: 3 }), clip(3, 0, 4, { join: 'mix', joinFor: 3 })] });
  assert.deepEqual(plan.clips.map(c => c.mix), [0, 0.25, 0.25], 'the first has nothing before it, and a short clip is never coming and going at once');
  assert(plan.clips[2].at >= plan.clips[1].at + plan.clips[1].mix - 1e-9);
});
test('a clip comes up and goes down with its join', () => {
  const [a, b, c] = layOut({ clips: [clip(1, 0, 4), clip(2, 0, 4, { join: 'mix', joinFor: 1 }), clip(3, 0, 4, { join: 'black', joinFor: 1 })] }).clips;
  near(levelAt(clipPoints(a, b), 1), 1); near(levelAt(clipPoints(a, b), 3.5), 0.5); near(levelAt(clipPoints(b, c), 3.5), 0.5); near(levelAt(clipPoints(b, c), 5), 1);
  near(levelAt(clipPoints(b, c), c.at), 0); near(levelAt(clipPoints(c), c.at), 0); near(levelAt(clipPoints(c), c.at + 0.25), 0.5); near(levelAt(clipPoints(c), c.at + 1), 1);
});
test('a clip in two is a plain cut; words go with their picture', () => {
  const film = { clips: [clip(1, 0, 4), clip(2, 1, 5, { join: 'mix' })], titles: [title(7, { clip: id(2), at: 1.5 }), title(8, { clip: id(2), at: 4 }), title(9)] }, plan = layOut(film);
  const two = splitClip(film, plan, plan.clips[1].at + 2, id(5));
  assert.deepEqual(two.clips.map(c => c.join || ''), ['', 'mix', '']);
  assert.deepEqual(two.titles.map(t => t.clip), [id(2), id(5), null]);
  assert.deepEqual(withoutClip(film, id(2), plan).titles.map(t => t.id), [id(9)]);
});
test('a title is there while its picture is, and comes and goes softly', () => {
  const film = { clips: [clip(1, 0, 4), clip(2, 1, 5)], titles: [title(7, { clip: id(2), at: 2, seconds: 9 }), title(8, { clip: id(2), at: 0, seconds: 0.5 })] }, [a, b] = titlesOf(film, layOut(film));
  assert.deepEqual([a.at, a.seconds, a.gone], [5, 3, false]);
  assert.equal(b.gone, true, 'its moment was cut off');
  assert.deepEqual([titleAt(a, 4.9), titleAt(a, 5.125), titleAt(a, 6), titleAt(a, 8), titleAt(b, 4)], [0, 0.5, 1, 0, 0]);
});
test('a spoken line is cut where one breathes, and every piece has its time', () => {
  const all = phrases('We sailed out at dawn. Nobody said a word, because we all knew what was waiting behind the lighthouse. [sighs] Nobody.', 10);
  assert.deepEqual(all.map(p => p.text), ['We sailed out at dawn.', 'Nobody said a word, because we all knew', 'what was waiting behind the lighthouse.', 'Nobody.']);
  assert.equal(all[0].at, 0); near(all.at(-1).till, 10);
  all.forEach((p, i) => { assert(p.text.length <= 42); if (i) assert.equal(p.at, all[i - 1].till); });
  assert.deepEqual([phrases('', 3), phrases('Hi', 0), phrases('Hi', 2)], [[], [], [{ at: 0, till: 2, text: 'Hi' }]]);
});
test('a line in a language without spaces is cut between words too, and nothing of it is lost', () => {
  const cut = text => { const all = phrases(text, 10); assert.equal(all.map(p => p.text).join(''), text); near(all.at(-1).till, 10); return all.map(p => p.text); };
  assert.deepEqual(cut('我们在黎明时分出海。没有人说话，因为我们都知道灯塔后面有什么在等着我们。').slice(0, 2), ['我们在黎明时分出海。', '没有人说话，']);
  const ja = cut('私たちは夜明けに船を出した。誰も何も言わなかった、灯台の向こうで何が待っているか知っていたから。「行こう！」と彼は言った。');
  assert.ok(ja.length >= 4 && ja.every(t => t.length <= 21 && !/^[っ、。」てるか]/.test(t)), ja.join(' | '));
  assert.ok(cut('เราออกเรือตอนรุ่งสางไม่มีใครพูดอะไรเพราะเรารู้ว่าอะไรรออยู่หลังประภาคาร').length === 2);
});
test('subtitles follow the sound: moved, cut, changed by hand, and never two at once', () => {
  const film = { clips: [clip(1, 0, 10)], sounds: [sound(3, { at: 2 }), sound(4, { at: 3 })], captions: { show: true, style: 'plain', lines: {} } };
  const said = i => (i === id(3) ? { text: 'One two.', seconds: 2 } : i === id(4) ? { text: 'Three four.', seconds: 2 } : null), go = f => captionsOf(f, layOut(f, { soundOf }), said);
  assert.deepEqual(go(film).map(c => [c.at, c.till, c.text]), [[2, 3, 'One two.'], [3, 5, 'Three four.']]);
  assert.deepEqual(go({ ...film, sounds: [{ ...film.sounds[0], from: 0.5 }] }).map(c => [c.at, c.till]), [[2, 3.5]], 'its beginning left out');
  const own = { ...film, sounds: [film.sounds[0]], captions: { ...film.captions, lines: { [id(3)]: [{ at: 0, till: 0.8, text: 'One,' }, { at: 1, till: 1.9, text: 'two!' }] } } };
  assert.deepEqual(go(own).map(c => [c.at, c.till, c.text, c.i]), [[2, 2.8, 'One,', 0], [3, 3.9, 'two!', 1]]);
  assert.equal(go({ ...film, sounds: [{ ...film.sounds[0], gain: 0 }] }).length, 0, 'nobody hears it');
  assert.equal(srt(go(own)), '1\n00:00:02,000 --> 00:00:02,800\nOne,\n\n2\n00:00:03,000 --> 00:00:03,900\ntwo!\n');
});
test('a line you add by hand, and a clip that says nothing the app knows', () => {
  const film = { clips: [clip(1, 2, 8)], captions: { show: true, style: 'plain', lines: { [id(1)]: [{ at: 2.5, till: 4, text: 'Hello.' }, { at: 4, till: 5, text: ' ' }] } } }, go = blank => captionsOf(film, layOut(film), () => null, blank);
  assert.deepEqual(go(), [{ at: 0.5, till: 2, text: 'Hello.', of: id(1), i: 0, zero: -2 }], 'no words, nothing to show');
  assert.deepEqual(go(true).map(c => [c.at, c.text]), [[0.5, 'Hello.'], [2, ' ']], 'the list you type in has it');
  assert.equal(captionsOf({ ...film, captions: undefined }, layOut(film), () => null).length, 0);
});
test('a picture in two is two pictures, and what lies on it stays at its moment', () => {
  const film = { clips: [clip(1, 0, 6, { still: true })], sounds: [sound(3, { clip: id(1), at: 5 })], titles: [title(7, { clip: id(1), at: 4.5 }), title(8, { clip: id(1), at: 1 })] }, before = layOut(film, { soundOf });
  const two = { ...film, ...splitClip(film, before, 4, id(5)) }, after = layOut(two, { soundOf });
  assert.deepEqual(two.clips.map(c => [c.start, c.end, c.still]), [[0, 4, true], [0, 2, true]]);
  assert.equal(after.total, before.total);
  assert.equal(after.sounds[0].at, before.sounds[0].at);
  assert.deepEqual(titlesOf(two, after).map(t => t.at), titlesOf(film, before).map(t => t.at));
  assert(validFilms({ current: 0, pages: [{ title: '', clips: two.clips, sounds: two.sounds, titles: two.titles, even: false }] }));
});
test('a cut keeps the lines you wrote, each with its half, and never touches a blend', () => {
  const lines = { [id(1)]: [{ at: 1, till: 2, text: 'a' }, { at: 2.5, till: 3.5, text: 'b' }, { at: 4, till: 5, text: 'c' }] }, captions = { show: true, style: 'plain', lines };
  for (const still of [true, false]) {
    const film = { clips: [clip(1, 0, 6, still ? { still } : {})], captions }, before = layOut(film), two = { ...film, ...splitClip(film, before, 3, id(5)) }, say = f => captionsOf(f, layOut(f), () => null).map(c => [c.at, c.till, c.text]);
    assert.deepEqual(say(two), [[1, 2, 'a'], [2.5, 3, 'b'], [3, 3.5, 'b'], [4, 5, 'c']], still ? 'a picture' : 'a video');
  }
  const film = { clips: [clip(1, 0, 4), clip(2, 0, 4, { join: 'mix', joinFor: 1 })] }, plan = layOut(film);
  assert.deepEqual([2.5, 3.5, 4.5, 0.05].map(t => splitClip(film, plan, t, id(5))), [null, null, null, null], 'in a blend, or so near that it would get shorter');
  for (const t of [1.5, 5.5]) assert.equal(layOut({ clips: splitClip(film, plan, t, id(5)).clips }).total, plan.total);
});
test('a title whose picture was cut off is gone, also with a clip after it; a short one never gets brighter than it can', () => {
  const film = { clips: [clip(1, 0, 2), clip(2, 0, 5)], titles: [title(7, { clip: id(1), at: 3 }), title(8, { clip: id(1), at: 1.5 }), title(9, { at: 6.8, seconds: 2 })] }, [a, b, c] = titlesOf(film, layOut(film));
  assert.deepEqual([a.gone, b.gone, b.at, b.seconds], [true, false, 1.5, 2]);
  near(c.seconds, 0.2); near(titleAt(c, 6.9), 1); near(titleAt(c, 6.85), 0.5, 0.01);
});
test('lines of what is no longer in the film go with it, and a film holds as many as the page makes', () => {
  const film = { clips: [clip(1, 0, 4)], sounds: [sound(3)], captions: { show: true, style: 'plain', lines: { [id(1)]: [], [id(3)]: [], [id(9)]: [] } } };
  assert.deepEqual(Object.keys(tidied(film).captions.lines), [id(1), id(3)]);
  assert.equal(tidied({ clips: [] }).captions, undefined);
  const many = n => validFilms({ current: 0, pages: [{ title: '', clips: [], sounds: [sound(3)], captions: { show: true, style: 'plain', lines: { [id(3)]: Array.from({ length: n }, (_, i) => ({ at: i, till: i + 1, text: 'x' })) } } }] });
  assert.deepEqual([many(301), many(MOST_LINES), many(MOST_LINES + 1)], [true, true, false]);
});
test('a film is as large as its first clip, or Full HD in the shape you chose', () => {
  assert.deepEqual([filmSize('tall', { width: 10, height: 10 }), filmSize(undefined, { width: 1281, height: 721 }), filmSize(undefined, { width: 4000, height: 3000, still: true })], [[1080, 1920], [1282, 722], [1920, 1440]]);
});
test('films from before are still valid, and the new things are checked', () => {
  const book = film => validFilms({ current: 0, pages: [{ title: '', clips: [], ...film }] });
  assert(book({}) && book({ clips: [clip(1, 0, null, { gain: 0.5 })], sounds: [sound(3)], dip: false }));
  assert(book({ shape: 'tall', clips: [clip(1, 0, 4, { still: true, fit: 'fill', view: [0.5, 0.2] }), clip(2, 0, null, { join: 'mix', joinFor: 1 })], titles: [title(7, { clip: id(1) })], captions: { show: true, style: 'box', lines: { [id(3)]: [{ at: 0, till: 1, text: 'x' }] } } }));
  for (const bad of [{ shape: 'round' }, { clips: [clip(1, 0, null, { still: true })] }, { clips: [clip(1, 0, 2, { view: [2, 0] })] }, { clips: [clip(1, 0, 2, { join: 'spin' })] }, { titles: [title(7, { clip: id(9) })] }, { titles: [title(7, { text: 'x'.repeat(301) })] }, { captions: { show: true, style: 'plain', lines: { [id(3)]: [{ at: 2, till: 1, text: 'x' }] } } }]) assert(!book(bad), JSON.stringify(bad));
});

test('a title that is higher than the film still has a place on it', async () => {
  const { edgePlace } = await import('../public/film-words.js');
  for (const [w, h] of [[1920, 1080], [1080, 1920], [1080, 1080]]) for (const down of [true, false]) for (const high of [40, h * 0.9, h, h * 3]) {
    const y = edgePlace(high, { w, h }, down);
    assert(y >= 0 && y <= 1, `${w}x${h}, ${high} high: ${y}`);
  }
  assert.equal(edgePlace(5000, { w: 1920, h: 1080 }, true), 0.5);
});

test('a logo sits in its corner in every shape, as large as any other logo, and is there the whole film', async () => {
  const { PICTURE, cornerPlace, pictureSize, shows, softly } = await import('../public/film-words.js'), art = (w, h) => ({ img: null, box: [0, 0, w, h] });
  for (const [w, h] of [[1920, 1080], [1080, 1920], [1080, 1080]]) for (const box of [[400, 100], [300, 300], [80, 900]]) for (const size of [0.3, 1, 5]) for (const corner of ['tl', 'tr', 'mid', 'bl', 'br']) {
    const s = pictureSize(art(...box), { w, h, size }), p = cornerPlace(corner, s, { w, h }), left = p.x * w - s.w / 2, top = p.y * h - s.h / 2;
    assert(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
    assert(left >= -2 && top >= -2 && left + s.w <= w + 2 && top + s.h <= h + 2, `${w}x${h} ${box} ${size} ${corner}: inside the film`);
    if (size === 1) assert(Math.abs(Math.sqrt(s.w * s.h) / (1080 * PICTURE.side) - 1) < 0.02);
  }
  const film = { clips: [{ id: 'a' }], titles: [{ id: 't', text: '', picture: { render: 'r', file: 'f.png' }, whole: true, clip: null, at: 0, seconds: 4 }] }, plan = { total: 90, clips: [{ id: 'a', at: 0, seconds: 90, start: 0 }], sounds: [] }, [t] = titlesOf(film, plan);
  assert.deepEqual([t.at, t.seconds, t.gone, softly(t), titleAt(t, 0), titleAt(t, 90), shows(t)], [0, 90, false, 0, 1, 1, true]);
});

test('a logo in a corner sits in that corner of whatever size the film has; one you dragged stays where it is', async () => {
  const { placed, pictureSize } = await import('../public/film-words.js'), art = { img: null, box: [0, 0, 400, 100] };
  for (const film of [{ w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { w: 1080, h: 1080 }]) {
    const t = { picture: { file: 'logo.png' }, corner: 'br', size: 1, x: 0.1, y: 0.1 }, at = placed(t, art, film), s = pictureSize(art, { ...film, size: 1 });
    const right = film.w - (at.x * film.w + s.w / 2), under = film.h - (at.y * film.h + s.h / 2);
    assert(right > 0 && right < film.w * 0.15 && under > 0 && under < film.h * 0.25, `beside the corner: ${right}, ${under}`);
    assert.deepEqual([t.x, t.y], [0.1, 0.1], 'and the title itself is left alone');
    const { corner, ...dragged } = t;
    assert.equal(placed(dragged, art, film), dragged);
    assert.equal(placed(t, null, film), t, 'before its file is read');
  }
});
