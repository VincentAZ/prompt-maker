// What a story asks for: which model and workflow makes a scene's picture or clip, and the order that goes to the server
// (lib/story-work.js). You never have to choose one; what you did choose (story.models) goes first.
import { byPlace, castOf, clipIdea, placeIdea, placeOf, secondsOf, stillIdea } from './story-plan.js';

export const ASPECTS = { wide: '16:9', tall: '9:16', square: '1:1', feed: '4:5' };
const needs = f => (f.imageSlots || []).filter((s, i) => i > 0 && !s.optional).length;
const fromOne = f => Boolean(f.maps?.image) && !needs(f), fromWords = f => !f.maps?.image, moves = f => fromOne(f) && !f.picturesOnly; // (a video model can have a workflow that saves a picture)

// models(): all of them. flows(model id): its workflows. trouble(flow id): something it needs isn't on this computer. task(model):
// what it is for. keeps(model): it keeps a person. usual(model id): the workflow you picked for it. size(model, aspect):
// { aspectRatio, resolution }. pace(model id): { perRender, perSecond } | null. bring(url): a picture as an order can name it
// ({ file }). placeFlow(model), lineFlow(model, fit): a promise of its workflow for a place and a person, or for a spoken line.
// person(id): someone you keep, or null. item(ref): { entry, index, render, file } in the Library, or null.
export function storyOrders({ models, flows, trouble, task, keeps, usual, size, pace, bring, placeFlow, lineFlow, person, item, brain }) {
  let held = null; // the Brain it was asked with: picking another one meanwhile changes nothing
  const mind = () => held || brain();
  const flowOf = (m, fit) => { const all = flows(m.id).filter(fit), ok = all.filter(f => !trouble(f.id)); return ok.find(f => f.id === usual(m.id)) || ok[0] || all[0] || null; };
  const KINDS = {
    words: { list: () => models().filter(m => m.kind === 'image' && !keeps(m)), fit: fromWords, mine: 'still', none: 'No model here makes a picture from words yet. Add one on the Models page.' },
    person: { list: () => models().filter(m => m.kind === 'image' && keeps(m)), fit: fromOne, mine: 'person', none: 'Add Krea 2 Character on the Models page: it keeps the people of your story the same.' },
    place: { list: () => models().filter(m => m.kind === 'image' && !keeps(m) && task(m) === 'edit'), fit: fromOne, mine: 'place', none: '' },
    clip: { list: () => models().filter(m => m.kind === 'video' && !m.motionVideo && !m.fixedPrompt && !keeps(m) && task(m) === 'animate'), fit: moves, mine: 'clip', none: 'No model here makes a clip from a picture yet. Add MiniMax H3 or LTX 2.3 on the Models page.' },
  };
  const able = kind => KINDS[kind].list().filter(m => flowOf(m, KINDS[kind].fit));
  // Yours; else one that is ready to go, and that made something here before.
  function best(story, kind) {
    const all = able(kind), rank = m => (trouble(flowOf(m, KINDS[kind].fit).id) ? 2 : 0) + (pace(m.id) ? 0 : 1);
    return all.find(m => m.id === story.models[KINDS[kind].mine]) || all.map((m, i) => [rank(m), i, m]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0]?.[2] || null;
  }
  const keptOf = (story, scene) => { const c = castOf(story, scene.who); return c?.person ? person(c.person) : null; };
  const ready = (story, kind) => { const m = best(story, kind); return Boolean(m && !trouble(flowOf(m, KINDS[kind].fit).id)); };
  // How a scene's picture is made: with someone you keep, by the picture of its place, both, or from words. (A model for places
  // that can't render here now is left out when words can do it; someone you keep is never left out without a word.)
  function way(story, scene) {
    const who = keptOf(story, scene), here = byPlace(story, scene) && item(placeOf(story, scene.place).still);
    if (who && best(story, 'person')) return here ? 'both' : 'person';
    return here && best(story, 'place') && (ready(story, 'place') || !ready(story, 'words')) ? 'place' : 'words';
  }
  const modelFor = (story, scene) => { const w = way(story, scene); return best(story, w === 'both' ? 'person' : w); };
  const theme = (story, scene) => { const w = way(story, scene); return stillIdea(story, scene, { there: w === 'both' || w === 'place', kept: w === 'both' || w === 'person' }); };
  const urlOf = ref => `/renders/${encodeURIComponent(ref.file)}`;
  const common = (story, m) => ({ modelId: m.id, llmModel: mind()?.id, look: 'none', variations: 1, ...size(m, ASPECTS[story.shape]), ...(mind()?.vision === false ? { unseen: true } : {}) });
  const fail = (text, page = 'models') => { throw Object.assign(new Error(text), { page }); };
  // What can't render right now is said before anything is ordered.
  const sure = (m, flow) => (trouble(flow.id) ? fail(`${m.name} is missing files in ComfyUI. Get them on the Models page, or choose another model under “The whole film”.`) : flow);

  async function place(story, p, count = 1) {
    const m = best(story, 'words') || fail(KINDS.words.none);
    return { scene: p.id, what: 'place', title: p.name, flow: sure(m, flowOf(m, fromWords)).id, count, order: { ...common(story, m), theme: placeIdea(story, p) } };
  }
  async function still(story, scene, count = 1) {
    // (Someone you keep is never drawn as a stranger without a word.)
    const c = castOf(story, scene.who);
    if (c?.person && !person(c.person)) fail(`${c.name || 'Somebody'} is no longer one of the people you keep. Pick somebody else for them under “Who and where”.`, 'people');
    if (c?.person && !best(story, 'person')) fail(KINDS.person.none);
    const w = way(story, scene), m = modelFor(story, scene) || fail(KINDS[w === 'both' ? 'person' : w].none), who = keptOf(story, scene);
    const order = { ...common(story, m), theme: theme(story, scene) };
    let flow = w === 'both' ? null : flowOf(m, w === 'words' ? fromWords : fromOne);
    if (w === 'both') {
      flow = await placeFlow(m);
      const photo = (await bring(`/people/${who.photos[0].file}`)).file;
      // (No workflow for a place and a person: the person goes, and the place is told in words.)
      if (flow) Object.assign(order, { imageFile: (await bring(urlOf(placeOf(story, scene.place).still))).file, images: [photo], imageSlots: flow.imageSlots });
      else { flow = flowOf(m, fromOne); Object.assign(order, { imageFile: photo, theme: stillIdea(story, scene, { kept: true }) }); }
    } else if (w === 'person') order.imageFile = (await bring(`/people/${who.photos[0].file}`)).file;
    else if (w === 'place') order.imageFile = (await bring(urlOf(placeOf(story, scene.place).still))).file;
    order.person = w === 'both' || w === 'person' ? { id: who.id } : null;
    return { scene: scene.id, what: 'still', title: scene.see.slice(0, 120), flow: sure(m, flow).id, count, order };
  }
  const lengths = m => (m?.durations || []).map(d => [Number.parseFloat(d), d]).filter(([n]) => n > 0).sort((a, b) => a[0] - b[0]);
  // The length a model is asked for, for a scene that is so long: the first that covers it, else its longest.
  const lengthFor = (m, long) => { const all = lengths(m); return (all.find(([n]) => n >= long - 0.05) || all.at(-1))?.[1] || ''; };
  // Who can make somebody speak in a voice of yours: your model when you chose one, else the first that is ready to go.
  async function speaker(story) {
    const own = story.models.clip && able('clip').find(m => m.id === story.models.clip), takes = m => flows(m.id).some(f => f.maps?.audio && moves(f) && !trouble(f.id));
    const all = own ? [own] : able('clip').map((m, i) => [(takes(m) ? 0 : 2) + (pace(m.id) ? 0 : 1), i, m]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
    let later = null;
    for (const m of all) {
      const flow = await lineFlow(m, moves);
      if (flow && !trouble(flow.id)) return { m, flow };
      if (flow) later ||= { m, flow };
    }
    return later || fail(own ? `${own.name} can’t speak in a voice you picked. Choose another model for clips under “The whole film”, or tick “Heard, not seen saying it”.` : 'No model for clips here can speak in a voice you picked. Add MiniMax H3 on the Models page, or tick “Heard, not seen saying it”.');
  }
  // voice: who says it ({ id, name }), or null. said: the recording that is there already ({ id, seconds }).
  async function clip(story, scene, { still: ref, voice = null, said = null }) {
    const it = item(ref) || fail('Draw the picture of this scene first.', ''), seen = Boolean(scene.says?.text && !scene.says.over), long = secondsOf(scene, said?.seconds);
    const talks = seen && voice ? await speaker(story) : null, m = talks?.m || best(story, 'clip') || fail(KINDS.clip.none), most = lengths(m).at(-1)?.[0];
    if (scene.says?.text && most && long > most + 0.25) fail(`Scene ${story.scenes.findIndex(s => s.id === scene.id) + 1} takes ${Math.ceil(long)} seconds, and ${m.name} makes clips of up to ${most}. Press ✂ on that scene to split its line.`, '');
    const order = {
      ...common(story, m), imageFile: (await bring(urlOf(ref))).file, imageRole: 'animate', source: { entryId: it.entry.id, index: it.index, renderId: it.render.id, file: it.file.file },
      theme: clipIdea(story, scene, { speaks: Boolean(talks) }),
      ...(most ? { duration: lengthFor(m, long) } : {}),
      ...(talks ? { line: { voice: voice.id, text: scene.says.text, hold: long, ...(said ? { sound: said.id } : {}) } } : {}),
    };
    return { scene: scene.id, what: 'clip', title: scene.see.slice(0, 120), flow: sure(m, talks?.flow || flowOf(m, KINDS.clip.fit)).id, count: 1, order };
  }
  // About how long it takes here, in seconds, by what was made before; null when nothing was.
  function time(story, scenes, what) {
    let all = 0;
    for (const s of scenes) {
      const m = what === 'clip' ? best(story, 'clip') : what === 'place' ? best(story, 'words') : modelFor(story, s), p = m && pace(m.id);
      if (!p) return null;
      all += what === 'clip' && p.perSecond ? p.perSecond * Math.max(4, secondsOf(s)) : p.perRender;
    }
    return all;
  }
  // Whether a clip that was asked for at this length ("5s") is long enough for what the scene is now.
  const covers = (modelId, asked, long) => { const m = models().find(x => x.id === modelId), n = Number.parseFloat(asked); return !m || !n || n >= Number.parseFloat(lengthFor(m, long) || 0) - 0.05; };
  return { place, still, clip, time, able, best, covers, hold: b => { held = b; } };
}
