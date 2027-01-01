// The stories (stories.json): what is in one is told in public/story-plan.js. Kept like the films of the Video editor.
import { SHAPES } from '../public/film-words.js';
import { LONGEST_SCENE, SHOTS, MOST_CAST, MOST_LINE, MOST_PLACES, MOST_SCENES, MOST_SCRIPT, MOST_WORDS, SHORTEST_SCENE, WHAT } from '../public/story-plan.js';
import { MOST_PAGES, PAGE_ID } from './page-versions.js';

const only = (thing, keys, optional = []) => Boolean(thing) && typeof thing === 'object' && !Array.isArray(thing) &&
  keys.every(key => Object.hasOwn(thing, key)) && Object.keys(thing).every(key => keys.includes(key) || optional.includes(key));
const id = v => typeof v === 'string' && PAGE_ID.test(v);
const words = (v, most = MOST_WORDS) => typeof v === 'string' && v.length <= most;
const ref = v => typeof v === 'string' && /^[\w-]{1,80}$/.test(v);
const none = (v, ok) => v === null || ok(v);
const picked = v => only(v, ['render', 'file']) && ref(v.render) && typeof v.file === 'string' && /^[^/\\\0]{1,200}$/.test(v.file);
const voice = v => only(v, ['id', 'name']) && ref(v.id) && words(v.name, 80);
const all = (list, most, ok) => Array.isArray(list) && list.length <= most && list.every(ok) && new Set(list.map(x => x.id)).size === list.length;

const validCast = c => only(c, ['id', 'name', 'looks', 'wears', 'person', 'voice']) && id(c.id) && words(c.name, 60) && words(c.looks) && words(c.wears, 300) && none(c.person, ref) && none(c.voice, voice);
const validPlace = p => only(p, ['id', 'name', 'looks', 'still']) && id(p.id) && words(p.name, 60) && words(p.looks) && none(p.still, picked);
const validSays = (s, cast) => only(s, ['text', 'by', 'over']) && words(s.text, MOST_LINE) && none(s.by, by => cast.has(by)) && typeof s.over === 'boolean';
const validPut = p => only(p, [], Object.keys(p || {})) && Object.keys(p).length <= 400 && Object.entries(p).every(([key, v]) => id(key) && only(v, ['render', 'file', 'sound', 'end']) && picked({ render: v.render, file: v.file }) && none(v.sound, ref) && none(v.end, n => Number.isFinite(n) && n >= 0));
function validStory(s) {
  if (!only(s, ['title', 'script', 'read', 'shape', 'look', 'long', 'teller', 'cast', 'places', 'scenes', 'music', 'film', 'put', 'folder', 'models'], ['id'])) return false;
  if (!all(s.cast, MOST_CAST, validCast) || !all(s.places, MOST_PLACES, validPlace)) return false;
  const cast = new Set(s.cast.map(c => c.id)), places = new Set(s.places.map(p => p.id));
  const validScene = x => only(x, ['id', 'see', 'shot', 'moves', 'place', 'who', 'says', 'seconds', 'still', 'clip']) && id(x.id) && words(x.see) && (x.shot === '' || Object.hasOwn(SHOTS, x.shot)) && words(x.moves) &&
    none(x.place, p => places.has(p)) && none(x.who, w => cast.has(w)) && none(x.says, v => validSays(v, cast)) &&
    Number.isFinite(x.seconds) && x.seconds >= SHORTEST_SCENE && x.seconds <= LONGEST_SCENE && none(x.still, picked) && none(x.clip, picked);
  return (s.id === undefined || id(s.id)) && words(s.title, 120) && words(s.script, MOST_SCRIPT) && words(s.read, MOST_SCRIPT) && validPut(s.put) && Object.hasOwn(SHAPES, s.shape) && words(s.look, 300) &&
    Number.isFinite(s.long) && s.long >= 0 && s.long <= 3600 && none(s.teller, voice) && none(s.music, ref) && none(s.film, id) && none(s.folder, ref) && all(s.scenes, MOST_SCENES, validScene) &&
    only(s.models, [], ['still', 'person', 'place', 'clip']) && Object.values(s.models).every(ref);
}
export const validStories = book => Array.isArray(book?.pages) && book.pages.length > 0 && book.pages.length <= MOST_PAGES &&
  Number.isInteger(book.current) && book.current >= 0 && book.current < book.pages.length && book.pages.every(validStory);
export const newStory = () => ({ title: '', script: '', read: '', shape: 'wide', look: '', long: 0, teller: null, cast: [], places: [], scenes: [], music: null, film: null, put: {}, folder: null, models: {} });
export const emptyStories = (revision = '') => ({ revision, current: 0, pages: [newStory()] });
export const blankStory = s => !s.title.trim() && !s.script.trim() && !s.scenes.length;

// Which scene something was made for: the note on its card in the Library ({ id, scene, what }; of a place, scene is the place).
export function storyRef(r) {
  return only(r, ['id', 'scene', 'what']) && id(r.id) && id(r.scene) && WHAT.includes(r.what) ? { id: r.id, scene: r.scene, what: r.what } : null;
}

// ---------- what a Brain is asked ----------
const FORM = `{"title": "a short title", "look": "one line: light, colours, lens, mood, the same for the whole film", "cast": [{"name": "…", "looks": "age, build, hair", "wears": "their clothes, the same all through"}], "places": [{"name": "a short name", "looks": "what is there, the light, the time of day"}], "scenes": [{"see": "…", "shot": "wide, medium, close or detail", "who": "a name from the cast, or null", "place": "a name from the places, or null", "moves": "…", "line": "L1, or null", "seconds": 4}]}`;
// part: one of partsOf (public/story-plan.js), part n of total. known: { title, look, cast, places } so far. long: seconds
// wanted for the whole film (0: not said). wrong: what was wrong with the answer before.
export function buildStoryMessages({ part, n, total, known, long = 0, wrong = '' }) {
  const spoken = part.lines.length > 0;
  const system = [
    'You are a film director who turns a script, or an idea, into a shot list for short films made with AI: every scene is one picture that then moves for a few seconds.',
    'Answer with JSON only, in exactly this form, and nothing around it:',
    FORM,
    'Rules:',
    '- Write in the language of the script. Names stay as they are written.',
    '- One scene is one shot: one place, one moment, one camera position. A new place, a new moment or somebody else speaking is a new scene.',
    '- "see": what the picture shows, in one or two plain sentences: who is where doing what, how close we are. Say what can be seen, never what somebody thinks or what it means. No camera brands, no words like “8k”.',
    '- "shot": how close the camera is. Vary it the way a film does: begin somewhere new with a wide shot, come closer for what matters, and never the same twice in a row without a reason. Somebody who speaks is medium or close.',
    '- "moves": what happens during the shot and how the camera moves, in one short sentence. One simple action.',
    '- "who": the one person the scene is about. The same person has the same name in every scene.',
    '- "places": the same place has the same name in every scene, and its looks are written once.',
    '- "seconds": 2 to 6. A line that is said takes as long as it takes: count it in.',
    spoken
      ? '- The spoken lines are marked [L1: …]. They are said word for word, so you never write them again: put the number of the line in "line" of the scene where it is said. Every line is used exactly once, in order. At most one line in a scene. A scene without a line has null.'
      : '- Nobody has a line yet. When somebody should speak, or a voice should tell it, add "says": {"by": "a name from the cast, or null for a voice that is only heard", "text": "what is said", "over": true when the speaker is not seen saying it}. Keep lines short. Leave "says" out where nothing is said.',
  ].join('\n');
  const names = (list, what) => (list.length ? `${what}:\n${list.map(x => `- ${x.name}${x.looks ? `: ${x.looks}` : ''}`).join('\n')}` : '');
  const user = [
    names(known.cast, 'Who is in it already (use these names)'),
    names(known.places, 'Places there are already (use these names)'),
    known.look ? `The look of the film: ${known.look}` : '',
    long ? `The whole film is about ${long} seconds${total > 1 ? `; this is part ${n} of ${total}, so about ${Math.round(long / total)} seconds of it` : ''}.` : '',
    total > 1 ? `Part ${n} of ${total} of the script. Make the scenes of this part only.` : '',
    `${spoken || part.text.length > 400 ? 'The script' : 'The script or idea'}:\n"""\n${part.text}\n"""`,
    wrong ? `Your last answer could not be used: ${wrong} Answer again with only the JSON.` : '',
  ].filter(Boolean).join('\n\n');
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}
