// What a story is having made: lines, pictures, clips. The page hands over the whole list at once, after you said yes to it,
// and it is done here: a page that is closed, reloaded or open twice changes nothing. One thing at a time, a few prompts
// first and then their pictures, so a small graphics card isn't asked to swap the Brain and the picture model every time.
//
// An item: { id, story, scene, what: 'line'|'place'|'still'|'clip', state, title, order, flow, count, size, folder, entry, sound,
// runId, stage, pct, error, at }
//   state: waiting → saying → writing → written → making → done; or failed, or left (the app was closed, or you pressed Stop)
//   order: what /api/generate gets, and nothing else (of a line: { voice, text, again }); flow: the workflow it renders with
// Kept in story-work.json. What is done goes from the list after the page has seen it; its card stays in the Library.
import crypto from 'node:crypto';
import * as store from './store.js';
import { PAGE_ID } from './page-versions.js';

const { httpError } = store;
const KINDS = ['line', 'place', 'still', 'clip'];
const BUSY = new Set(['saying', 'writing', 'making']), ACTIVE = new Set(['waiting', 'written', ...BUSY]);
const MOST = 400, TOGETHER = 6, KEEP_DONE = 24 * 3600e3;
const same = i => `${i.story} ${i.scene} ${i.what}`;
// What an order may say; the rest of what /api/generate knows isn't for a story.
const LINE = ['voice', 'text', 'again'], CARD = ['modelId', 'llmModel', 'look', 'variations', 'aspectRatio', 'resolution', 'duration', 'theme', 'unseen', 'imageFile', 'images', 'imageSlots', 'imageRole', 'person', 'source', 'line'];
const only = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));

// say(order, signal, number) → { id, seconds }: a line as one of Your sounds, the one that is there if it was said before. number:
// the order's own, the same after a restart.
// write(order, signal, onStage) → the entry. draw({ entry, flow, count, size, folder }, signal, onStage) → how many there are.
// wanted(item): the story still has that scene, and it still says that line.
export function storyWork({ say, write, draw, file, wanted = async () => true }) {
  let list = null, running = null, now = null, reading = null, epoch = store.timesErased(); // now: { item, stop }, what is being done
  const erased = () => store.timesErased() !== epoch;
  const read = async () => {
    if (list && erased()) forget();
    if (list) return list;
    reading ||= store.readJson(file, []).then(kept => {
      // The app was closed meanwhile. Nothing starts by itself: the page offers to go on.
      list ||= (Array.isArray(kept) ? kept : []).filter(i => i && typeof i.id === 'string').map(i => (ACTIVE.has(i.state) ? { ...i, state: 'left', runId: null, pct: null, stage: '' } : i));
    }).finally(() => { reading = null; });
    await reading;
    return list;
  };
  // Everything was deleted, or is about to be: what is being made stops, and nothing of it is written down again.
  function forget() { list = []; epoch = store.timesErased(); now?.stop.abort(); }
  // (One after another, and always the newest: a slow disk never gets an older list last.)
  let saving = Promise.resolve();
  const keep = () => (saving = saving.catch(() => {}).then(() => store.locked(() => (erased() ? null : store.writeJson(file, list, { forget: true })))));
  const save = () => keep().catch(err => console.warn(`Couldn't keep what your story is waiting for: ${err.message}`));
  const set = (item, change) => { Object.assign(item, change); return list.includes(item) ? save() : Promise.resolve(); };
  const shown = ({ order, size, folder, key, ...i }) => i; // eslint-disable-line no-unused-vars
  const lineOf = i => (i.what === 'line' ? i.order : i.order.line), words = l => `${l?.voice} ${String(l?.text || '').replace(/\s+/g, ' ').trim()}`;

  function checked(i, story) {
    if (!i || !KINDS.includes(i.what) || !PAGE_ID.test(i.scene || '') || !i.order || typeof i.order !== 'object') throw httpError(400, 'That can’t be made.');
    if (i.what !== 'line' && !/^[\w-]{1,80}$/.test(i.flow || '')) throw httpError(400, 'Pick a workflow to render with.');
    const order = only(i.order, i.what === 'line' ? LINE : CARD);
    return { id: crypto.randomUUID(), story, scene: i.scene, what: i.what, state: 'waiting', title: String(i.title || '').slice(0, 120), order, flow: i.flow || '',
      count: Math.min(8, Math.max(1, Math.round(Number(i.count) || 1))), size: i.size && typeof i.size === 'object' ? i.size : null, folder: i.folder ?? null, entry: null, sound: null, runId: null, stage: '', pct: null, error: '', at: Date.now() };
  }

  // The next few things to do: what was written first is made first; then the same kind together.
  const waiting = () => list.filter(i => i.state === 'waiting' || i.state === 'written');
  async function run() {
    for (let next; !erased() && (next = waiting())[0];) {
      const first = next[0], some = next.filter(i => i.what === first.what).slice(0, TOGETHER);
      const ready = [];
      for (const i of some) if (await step(i, one)) ready.push(i);
      // (What renders with the same workflow together: its model is loaded once.)
      for (const i of ready.sort((a, b) => (a.flow < b.flow ? -1 : a.flow > b.flow ? 1 : a.at - b.at))) if (i.state === 'written') await step(i, make);
    }
  }
  async function step(item, how) {
    if (!list.includes(item) || erased()) return false;
    if (!await wanted(item).catch(() => true)) { list = list.filter(i => i !== item); await save(); return false; } // (the scene is gone, or says something else)
    if (!list.includes(item)) return false;
    const c = new AbortController(), mine = now = { item, stop: c };
    try { return await how(item, c.signal); } catch (err) {
      if (!list.includes(item)) return false;
      if (c.signal.aborted || err.name === 'AbortError') await set(item, { state: 'left', stage: '', pct: null, runId: null });
      else {
        const wrong = { state: 'failed', error: err.message || 'That didn’t work.', stage: '', pct: null, runId: null, key: undefined };
        // (The same words in the same voice aren't tried again by themselves: it may have been paid for.)
        if (item.state === 'saying') for (const i of list) if (i !== item && i.state === 'waiting' && lineOf(i)?.voice && !lineOf(i).sound && words(lineOf(i)) === words(lineOf(item))) Object.assign(i, wrong);
        await set(item, wrong);
      }
      return false;
    } finally { if (now === mine) now = null; }
  }
  async function one(item, signal) {
    if (item.state === 'written') return true;
    if (item.state !== 'waiting') return false; // (stopped while the one before it was busy)
    const line = lineOf(item);
    signal.throwIfAborted();
    if (line?.voice && line.text && !line.sound) {
      await set(item, { state: 'saying', stage: 'Saying the line…', key: item.key || crypto.randomUUID() });
      signal.throwIfAborted();
      const s = await say(line, signal, item.key);
      if (item.what === 'line') { await set(item, { state: 'done', sound: s.id, stage: '', at: Date.now() }); return false; }
      await set(item, { sound: s.id, order: { ...item.order, line: { ...line, sound: s.id } } });
      signal.throwIfAborted();
    }
    await set(item, { state: 'writing', stage: 'Writing the prompt…' });
    const entry = await write({ ...item.order, story: { id: item.story, scene: item.scene, what: item.what } }, signal, stage => { item.stage = stage; });
    await set(item, { state: 'written', entry: entry.id, stage: '' });
    signal.throwIfAborted();
    return true;
  }
  async function make(item, signal) {
    if (item.state !== 'written') return; // (stopped just now)
    await set(item, { state: 'making', stage: 'Waiting for ComfyUI…', runId: crypto.randomUUID() });
    const made = await draw(item, signal, how => Object.assign(item, how));
    if (!made || signal.aborted) throw signal.aborted ? Object.assign(new Error('Stopped'), { name: 'AbortError' }) : new Error('Nothing came back from ComfyUI.');
    await set(item, { state: 'done', stage: '', pct: null, runId: null, at: Date.now() });
  }
  function go() { running ||= run().catch(err => console.error(err)).finally(() => { running = null; if (!erased() && waiting().length) go(); }); }

  return {
    busy: () => Boolean(list?.some(i => ACTIVE.has(i.state))),
    forget,
    async list() { const all = await read(); return all.map(shown); },
    // items: what you said yes to. What is being made for the same scene already isn't made twice (two windows).
    async add(story, items) {
      if (!PAGE_ID.test(story || '') || !Array.isArray(items) || !items.length) throw httpError(400, 'What should be made?');
      const fresh = [];
      for (const i of items.map(i => checked(i, story))) if (await wanted(i)) fresh.push(i);
      if (!fresh.length) throw httpError(409, 'Your story changed meanwhile, maybe in another window. Look at it, and try again.');
      const all = await read(), there = new Set(all.filter(i => ACTIVE.has(i.state)).map(same));
      const mine = fresh.filter(i => !there.has(same(i)) && there.add(same(i)));
      const old = new Set(mine.map(same)), at = Date.now();
      list = all.filter(i => !(old.has(same(i)) || (i.state === 'done' && at - i.at > KEEP_DONE))); // (a new try takes the place of the one that failed)
      if (list.length + mine.length > MOST) { list = all; throw httpError(400, 'That is a lot at once. Let some of it finish first.'); }
      list.push(...mine);
      // (Not on paper: not started, so a restart never forgets what you said yes to.)
      await keep().catch(err => { list = list.filter(i => !mine.includes(i)); throw httpError(507, `Nothing was started, because the list of it couldn’t be saved: ${err.message}`); });
      go();
      return { added: mine.length, items: list.map(shown) };
    },
    // Stop: of one story, or one item. What is made already stays.
    async stop({ story, item } = {}) {
      const mine = i => (item ? i.id === item : i.story === story);
      if (now && mine(now.item)) now.stop.abort(); // (at once: after the disk it could be the next one)
      for (const i of await read()) if (mine(i) && (i.state === 'waiting' || i.state === 'written')) Object.assign(i, { state: 'left', stage: '' });
      await save();
      return list.map(shown);
    },
    // Go on with what was left; one that failed only when you ask for that one.
    async again({ story, item } = {}) {
      for (const i of await read()) if (item ? i.id === item && ['left', 'failed'].includes(i.state) : i.story === story && i.state === 'left') Object.assign(i, { state: i.entry ? 'written' : 'waiting', error: '', at: Date.now() });
      await save();
      go();
      return list.map(shown);
    },
    // The page saw these: what is done, or what you don't want any more.
    async seen(ids) {
      const all = await read(), gone = new Set(Array.isArray(ids) ? ids : []);
      list = all.filter(i => !gone.has(i.id) || ACTIVE.has(i.state));
      await save();
      return list.map(shown);
    },
  };
}
