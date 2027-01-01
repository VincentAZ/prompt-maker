// A fake LM Studio server for UI tests: deterministic streaming, a text-only model,
// a "thinking" model LM Studio can switch off, one that ignores the switch (only an empty
// thinking block stops it), one never used, failures and slow responses, triggered by words in the theme.
//   FAILTEST  → HTTP 500        EMPTYTEST → hits the token limit with no output
//   SLOWTEST  → very slow stream  SLOWSECOND → only takes 2+ are slow
//   REFUSETEST → turns the job down
//   DRIFTTEST → the check against the theme reports "a red dress" written as "a blue gown" (once)
import http from 'node:http';
import { existsSync } from 'node:fs';

const MODELS = [
  { key: 'mock/vision-8b', display_name: 'Mock Vision 8B', publisher: 'Example Studio', type: 'llm', params_string: '8B', quantization: { name: 'Q4_K_M' }, size_bytes: 6.2e9, max_context_length: 32768, capabilities: { vision: true, trained_for_tool_use: true }, loaded_instances: [{ id: 'mock/vision-8b', config: { context_length: 32768 } }] },
  // Loaded with little room: ✦ Ask folds a long chat on it after a few rounds.
  { key: 'mock/small-room', display_name: 'Mock Small Room 8B', type: 'llm', params_string: '8B', max_context_length: 12288, capabilities: { vision: true, trained_for_tool_use: true }, loaded_instances: [{ id: 'mock/small-room', config: { context_length: 12288 } }] },
  // Loaded with a small room (and one with almost none): a request that doesn't fit is refused like LM Studio does.
  { key: 'mock/tiny-room', display_name: 'Mock Tiny Room 4B', type: 'llm', params_string: '4B', max_context_length: 32768, capabilities: { vision: false }, loaded_instances: [{ id: 'mock/tiny-room', config: { context_length: 7000 } }] },
  { key: 'mock/no-room', display_name: 'Mock No Room 1B', type: 'llm', params_string: '1B', max_context_length: 1000, capabilities: { vision: false }, loaded_instances: [{ id: 'mock/no-room', config: { context_length: 1000 } }] },
  { key: 'mock/thinker', display_name: 'Mock Thinker 9B', publisher: 'Zeta Studio', type: 'llm', capabilities: { vision: true, reasoning: { allowed_options: ['off', 'on'], default: 'on' } }, loaded_instances: [] },
  { key: 'mock/fable', display_name: 'Mock Fable 27B', type: 'llm', capabilities: { vision: true }, loaded_instances: [] },
  { key: 'mock/text-only', display_name: 'Mock Text 7B', publisher: 'Alpha Studio', type: 'llm', capabilities: { vision: false }, loaded_instances: [] },
  { key: 'mock/fresh', display_name: 'Mock Fresh 3B', publisher: 'Alpha Studio', type: 'llm', capabilities: { vision: false }, loaded_instances: [] },
  { key: 'mock/embed', display_name: 'Embedder', type: 'embedding', loaded_instances: [] },
];
// What each model is loaded with as a start, and the room LM Studio gives it when loaded without one asked.
const INITIAL = new Map(MODELS.map(m => [m.key, structuredClone(m.loaded_instances || [])]));
const DEFAULT_ROOM = Object.fromEntries(MODELS.map(m => [m.key, m.loaded_instances?.[0]?.config?.context_length || 32768]));
const resetLoaded = () => { for (const m of MODELS) m.loaded_instances = structuredClone(INITIAL.get(m.key)); };
// A Brain with a file on the disk (file: where), listed only while that file is there, as LM Studio does (🗑 test).
export function addModel(m) { MODELS.push(m); }
export const loadedKeys = () => MODELS.filter(m => m.loaded_instances?.length).map(m => m.key);
// The tokens a Brain takes in one step (LM Studio's physical batch): a picture must fit in one, or the model dies.
export const batchOf = key => MODELS.find(m => m.key === key)?.loaded_instances?.[0]?.config?.physical_batch_size ?? null;
export function setBatch(key, n) { for (const i of MODELS.find(m => m.key === key)?.loaded_instances || []) i.config.physical_batch_size = n; }
export const roomOf = key => MODELS.find(m => m.key === key)?.loaded_instances?.[0]?.config?.context_length ?? null;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const textOf = c => (typeof c === 'string' ? c : c.filter(p => p.type === 'text').map(p => p.text).join('\n'));

function cannedPrompt(body) {
  const system = body.messages[0].content;
  const users = body.messages.filter(m => m.role === 'user');
  const last = textOf(users.at(-1).content);
  const first = textOf(users[0].content);
  const hasImage = users.some(u => Array.isArray(u.content) && u.content.some(p => p.type === 'image_url'));
  const variation = /VARIATION (\d+) OF/.exec(first)?.[1];
  const revise = /Requested change: "(.*)"/.exec(last)?.[1];
  // A DRIFTTEST theme loses its red dress (a blue gown instead) until the check's put-back revision.
  const theme = (/THEME: (.*)/.exec(first)?.[1] || 'something').replace(/^none given.*/, 'the attached image').replace(/red dress/, m => (/DRIFTTEST/.test(first) && !/^Put back/.test(revise || '') ? 'blue gown' : m));
  const lead = revise ? `Revised to be ${revise.toLowerCase()}: ` : variation ? `Alternate take ${variation}: ` : '';
  const img = hasImage ? ' matching the palette and light of the reference image,' : '';
  const scene = `${lead}A candid 35mm film photograph of ${theme},${img} framed at eye level with soft natural light falling from the left. Fine grain, muted true-to-life colors, shallow depth of field, and small imperfect details that make it feel real.`;
  // Story: every marked line gets a scene, and so does every paragraph without one. NOSCENES: no JSON at all. (Line 2 is left
  // out on purpose: the app puts it back.)
  if (system.startsWith('You are a film director')) {
    if (first.includes('NOSCENES')) return 'I would rather talk about the weather.';
    const script = first.split('"""')[1].trim(), scenes = [];
    for (const row of script.split('\n').map(r => r.trim()).filter(Boolean)) {
      const line = /^\[L(\d+): (?:(\w+) says )?/.exec(row);
      if (line?.[1] === '2') continue;
      scenes.push({ see: line ? `${line[2] || 'The street'} by the counter, talking` : row, shot: ['wide', 'medium', 'close'][scenes.length % 3], who: line?.[2] || null, place: scenes.length % 4 === 3 ? 'The street' : 'The bakery', moves: 'The camera comes closer slowly.', line: line ? `L${line[1]}` : null, seconds: 3 });
    }
    const all = { title: 'The first roll', look: 'warm light before sunrise', cast: [{ name: 'BAKER', looks: 'sixty, grey beard', wears: 'a white apron' }], places: [{ name: 'The bakery', looks: 'a small bakery with wooden shelves' }, { name: 'The street', looks: 'a narrow street, still dark' }], scenes };
    return `Here it is:\n${JSON.stringify(all)}`;
  }
  if (system.includes('casting sheet')) return 'Here is the sheet:\nAge: woman in her late twenties\nEyes: light green, almond-shaped\nHair: copper-red, shoulder-length, loose waves\nBuild: slim, narrow shoulders\nNose: not visible\nMarks: none';
  if (system.includes('Character appearance description')) {
    const frames = users.some(u => Array.isArray(u.content) && u.content.filter(p => p.type === 'image_url').length > 1);
    return `Character appearance description: ${lead}A woman in her twenties with long pink hair in a high ponytail, a white tank top and black cargo pants. Photorealistic.\nBackground description: ${theme}, warm light from the left. Full-body framing at eye level.\nMotion: A woman doing ${frames ? 'the street dance from the frames' : 'a simple dance'}, background stationary.`;
  }
  if (system.includes('integrated_multimodal_description')) {
    return `integrated_multimodal_description: [Shot 1] ${scene} The camera pushes in with small amplitude at slow speed.\n\noverall_soundscape: Soft ambience and gentle footsteps.\n\nnon_diegetic_music: N/A`;
  }
  return scene;
}

// Assistant turns (requests with tools), scripted by words in the user's last message. Each entry is one round:
// tool calls to make, or the reply once the tool results are back.
function assistantTurn(body) {
  const msgs = body.messages;
  // The user's last words (pictures the app sends after look_at come as user messages with image parts).
  // (A "(Prompt Maker) …" user message is the app's: a folded note of earlier steps, which quotes the user's words.)
  const at = msgs.map(m => (m.role === 'user' && !Array.isArray(m.content) && !m.content.startsWith('(Prompt Maker)') ? 'said' : m.role)).lastIndexOf('said');
  const sawPictures = msgs.slice(at + 1).some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url' && /^data:image\/jpeg;base64,/.test(p.image_url.url)));
  const folded = msgs.findLast(m => m.role === 'user' && typeof m.content === 'string' && m.content.startsWith('(Prompt Maker) Earlier'));
  const said = (at >= 0 ? textOf(msgs[at].content) : /The user asked: "([^"]*)"/.exec(folded?.content || '')?.[1] || '').toLowerCase();
  const system = body.messages[0].content;
  const round = msgs.slice(at + 1).filter(m => m.role === 'assistant').length;
  const results = msgs.slice(at + 1).filter(m => m.role === 'tool').map(m => m.content).join('\n');
  const script = /long task/.test(said) ? (() => { // driven by the plan pinned in the instructions, so a fold in between doesn't lose its place
    const steps = { 1: ['set_model', { model: 'krea 2 raw' }], 2: ['set_theme', { text: 'a surfer at golden hour' }], 3: ['set_dials', { aspect: '9:16', takes: 1 }], 4: ['read_playbook', {}], 5: ['generate', {}] };
    if (!/# Your plan/.test(system)) return msgs.at(-1).role === 'tool' && msgs.at(-1).content.includes('Plan done') ? { text: 'All five steps are done.' } : { calls: [['plan', { goal: 'A 9:16 surfer shot', steps: ['Pick Krea 2 RAW', 'Set the theme', 'Set 9:16, one take', 'Read the playbook', 'Write the take'] }]] };
    const next = Number(/Next: step (\d+)/.exec(system)?.[1]);
    if (!next) return { calls: [['plan', { clear: true }]] };
    return { calls: [steps[next], ['plan', { done: [next], note: `step ${next} done` }]] };
  })()
    : /set up/.test(said) ? [{ calls: [['set_model', { model: 'krea 2 raw' }], ['set_theme', { text: 'a surfer at golden hour' }], ['set_dials', { aspect: '9:16', takes: 2 }]] }, { text: 'All set: **Krea 2 RAW**, 9:16, 2 takes. Say *go* and I\'ll write them.' }]
    : /\bgo\b/.test(said) ? [{ calls: [['generate', {}]] }, { text: 'Your 2 takes are ready on the right.' }]
    : /\bhow\b/.test(said) ? [{ calls: [['read_guide', { topic: said }]] }, { text: results.includes('Add LoRA') ? 'In step ⑤, click **＋ Add LoRA** and pick one from your model\'s folder.' : 'I couldn\'t find that in the guide.' }]
    : /\blora\b/.test(said) ? [{ calls: [['add_lora', { name: 'detail', strength: 0.6 }]] }, { text: 'Added it at 0.6.' }]
    : /noir look/.test(said) ? [{ calls: [['set_dials', { look: 'noir' }]] }, { text: results.includes('Noir look') ? 'Noir it is.' : `It didn't take: ${results}` }]
    : /no look/.test(said) ? [{ calls: [['set_dials', { look: 'no look' }]] }, { text: results.includes('no look') ? 'No look it is.' : `It didn't take: ${results}` }]
    // A model name that fits two models, then a theme: the theme must not be set once set_model failed.
    : /ltx then krea/.test(said) ? [{ calls: [['set_model', { model: 'ltx 2.3' }], ['set_model', { model: 'krea' }], ['set_theme', { text: 'after a failure' }]] }, { text: results.includes('could be') ? 'Krea is two models: which?' : 'Done.' }]
    // Three videos in one go: the app asks the user first (on generate when auto-render is on, else on render).
    : /three ltx videos/.test(said) ? [{ calls: [['set_model', { model: 'ltx 2.3' }], ['set_theme', { text: 'a slow pan' }], ['set_dials', { takes: 3 }], ['generate', {}]] }, results.includes('said no') ? { text: 'Okay, no videos.' } : { calls: [['render', {}]] }, { text: results.includes('said no') ? 'Okay, no videos.' : 'Rendered.' }]
    : /bogus/.test(said) ? [{ calls: [['set_model', { model: 'nonexistent' }]] }, { text: results.includes('"error"') ? 'There\'s no model by that name.' : 'Done.' }]
    : /fix the playbook/.test(said) ? [{ calls: [['edit_playbook', { model: 'krea 2 raw', description: 'Edited by the assistant', resolutions: ['1024×1024', '1536×1024'] }]] }, { text: results.includes('Saved the') ? 'Saved it. Say undo to put it back.' : 'That failed.' }]
    : /\bundo\b/.test(said) ? [{ calls: [['undo_playbook_edit', {}]] }, { text: results.includes('back as it was') ? 'Put it back.' : 'That failed.' }]
    : /like best/.test(said) ? [{ calls: [['look_at', {}]] }, { text: sawPictures ? 'I\'d pick **take 1, render 1**: the light is softer and the subject reads better.' : 'I couldn\'t see them.' }]
    : /my renders of/.test(said) ? [{ calls: [['look_at', { what: 'gallery', find: said.split('my renders of')[1] }]] }, { text: results.includes('"error"') ? `None of your renders show that. (${results.match(/"error":"([^"]*)/)?.[1]})` : sawPictures ? `Found them: ${results.match(/Looked at [^"]*/)?.[0]}.` : 'I couldn\'t see them.' }]
    : /^run: /.test(said) ? [{ calls: [['run_command', { command: textOf(msgs[at].content).slice(5) }]] }, { text: results.includes('"declined":true') ? 'Okay, I didn\'t run it.' : results.includes('"error"') ? `Couldn't: ${results.match(/"error":"([^"]*)/)?.[1]}` : `Output: ${results.match(/"output":"([^"]*)/)?.[1]}` }]
    : /show me the pictures in/.test(said) ? [{ calls: [['look_at', { what: 'files', folder: textOf(msgs[at].content).match(/(\/[^\s,]+)/)[1], limit: 2 }]] }, { text: sawPictures ? `I see them: ${results.match(/Looked at [^"]*/)?.[0]}.` : 'I couldn\'t see them.' }]
    : /rate the first one excellent/.test(said) ? [{ calls: [['rate_render', { take: 1, render: 1, rating: 3 }]] }, { text: results.includes('Rated excellent') ? 'Done, rated excellent.' : 'That failed.' }]
    : /delete this prompt/.test(said) ? [{ calls: [['delete_entry', {}]] }, { text: results.includes('"declined":true') ? 'Okay, I kept it.' : results.includes('Deleted') ? 'Deleted it for good.' : 'That failed.' }]
    : /^job:/.test(said) ? (() => {
      const folder = textOf(msgs[at].content).match(/(\/[^\s,]+)/)[1];
      const runs = [
        { label: 'low temp', steps: [{ tool: 'clear_chain' }, { tool: 'set_model', args: { model: 'krea 2 raw' } }, { tool: 'set_theme', args: { text: '' } }, { tool: 'set_dials', args: { takes: 1, temperature: 0.3, batch: 'off' } }, { tool: 'generate' }] },
        { label: 'high temp', steps: [{ tool: 'set_dials', args: { takes: 1, temperature: 1.4 } }, { tool: 'generate' }] },
      ];
      return [{ calls: [['list_folder', { folder }]] }, { calls: [['start_job', { title: 'Pics, low and high', folder, runs }]] }, { text: results.includes('Started the job') ? 'Started it: follow it in 🗂 Jobs.' : 'That failed.' }];
    })()
    // The job sheet: a generate that doesn't say how many takes is sent back; the next try says it.
    : /^sheet:/.test(said) ? (() => {
      const steps = n => [{ tool: 'set_model', args: { model: 'krea 2 raw' } }, { tool: 'set_theme', args: { text: 'a lighthouse at dusk' } }, { tool: 'generate', ...(n ? { args: { takes: n } } : {}) }, { tool: 'render', args: { count: 1 } }];
      return [
        { calls: [['start_job', { title: 'Sheet', runs: [{ label: 'stills', steps: steps(0) }] }]] },
        { calls: [['start_job', { title: 'Sheet', runs: [{ label: 'stills', steps: steps(2) }] }]] },
        { text: results.includes('Started the job “Sheet”') ? 'Started it with 2 takes.' : `That failed: ${results.slice(-200)}` },
      ];
    })()
    // A numbered request: a sheet that stops after the first run is sent back; the whole sheet in one go is taken.
    : /^numbered:/.test(said) ? (() => {
      const runs = [{ label: 'one', steps: [{ tool: 'set_theme', args: { text: 'step one' } }] }, { label: 'two', steps: [{ tool: 'set_dials', args: { takes: 1 } }] }, { label: 'three', steps: [{ tool: 'set_theme', args: { text: 'step three' } }] }];
      return [
        { calls: [['start_job', { title: 'Numbered', runs: runs.slice(0, 1) }]] },
        { calls: [['start_job', { title: 'Numbered', runs }]] },
        { text: results.includes('Started the job “Numbered”: 3 items') ? 'All three steps are on the sheet.' : `That failed: ${results.slice(-200)}` },
      ];
    })()
    // A video step without its length is sent back; with seconds it's taken and the clip is that long.
    : /^timed:/.test(said) ? (() => {
      const steps = s => [{ tool: 'set_model', args: { model: 'ltx 2.3' } }, { tool: 'set_theme', args: { text: 'she sips her coffee and goes back to typing' } }, { tool: 'generate', args: { takes: 1, ...(s ? { seconds: s } : {}) } }];
      return [
        { calls: [['start_job', { title: 'Timed', runs: [{ label: 'sip', steps: steps(0) }] }]] },
        { calls: [['start_job', { title: 'Timed', runs: [{ label: 'sip', steps: steps(8) }] }]] },
        { text: results.includes('Started the job “Timed”') ? 'Eight seconds for the sip.' : `That failed: ${results.slice(-200)}` },
      ];
    })()
    // The shot list: a scene sheet handed to start_job is refused; a video without its length, a line on a model
    // that can't speak and a named model left off are sent back; the complete list waits in Jobs (or starts).
    : /^shots:/.test(said) ? (() => {
      const pick = { tool: 'pick_best', args: { for: 'the woman for every scene', then: 'animate', model: 'ltx 2.3' } };
      const runs = [{ label: 'scene 1', steps: [{ tool: 'set_model', args: { model: 'krea 2 raw' } }, { tool: 'set_theme', args: { text: 'a woman in a cabin' } }, { tool: 'generate', args: { takes: 2 } }, { tool: 'render', args: { count: 1 } }, pick] }];
      const scene1 = (seconds, line) => ({ label: 'Scene 1: at the desk', still: { model: 'krea 2 raw', prompt: 'a woman in a cozy cabin at a desk, typing', takes: 2 }, pick: 'natural face and hands', video: { model: 'ltx 2.3', action: 'MP4TEST she types away', ...(seconds ? { seconds } : {}), ...(line ? { line: { text: 'hello there', voice: 'Sarah' } } : {}) } });
      const scene2 = { label: 'Scene 2: she looks up', still: { model: 'krea 2 character', prompt: 'the same woman at the desk, looking up', takes: 1, person: 1 }, video: { model: 'ltx 2.3', action: 'MP4TEST she looks up at the camera', seconds: 4 } };
      const scene3 = { label: 'Scene 3: she smiles', video: { model: 'ltx 2.3', action: 'MP4TEST she smiles at the camera', seconds: 3, continues: 2 } }; // no still: carries on from where scene 2's clip ends
      return [ // no voice on the list: Voices aren't installed at this point of the suite (the line check comes before the voice's)
        { calls: [['start_job', { title: 'Shots', runs }]] },
        { calls: [['shot_list', { title: 'Shots', scenes: [scene1(0, true), scene2, scene3], join: true }]] },
        { calls: [['shot_list', { title: 'Shots', scenes: [scene1(5, true), scene2, scene3], join: true }]] },
        { calls: [['shot_list', { title: 'Shots', scenes: [scene1(5, false), scene2, scene3, { label: 'Scene 4: join the three in order' }] }]] }, // the join as an empty last scene, no join: true: taken as the join, not sent back
        { text: results.includes('waiting for the user to check it') ? 'The list is in Jobs: check it and press Run.' : results.includes('Started the shot list') ? 'Started it: follow it in Jobs.' : `That failed: ${results.slice(-300)}` },
      ];
    })()
    // One take for this step, whatever the dial says: generate carries its own number.
    : /one take only/.test(said) ? [{ calls: [['set_model', { model: 'krea 2 raw' }], ['set_theme', { text: 'a lighthouse at dusk' }], ['set_dials', { takes: 3 }], ['generate', { takes: 1 }]] }, { text: results.includes('Wrote 1 take for') ? 'One take, as asked.' : `Not one take: ${results.slice(-200)}` }]
    : /pick the best/.test(said) ? [{ calls: [['pick_best', { for: 'a moody poster', then: 'reference', rate: 2 }]] }, { text: results.includes('Picked') ? 'Picked one and put it in step 3.' : 'That failed.' }]
    : /judge the renders/.test(said) ? [{ calls: [['judge_renders', { for: 'a moody poster', from: 'on_screen' }]] }, { text: results.match(/"summary":"([^"]*)/)?.[1] || 'That failed.' }]
    : /use the newest baked_in/.test(said) ? [{ calls: [['set_lora', { name: 'baked_in', version: 'newest' }]] }, { text: results.match(/"summary":"([^"]*)/)?.[1] || 'That failed.' }]
    : /make her say/.test(said) ? [{ calls: [['set_line', { text: textOf(msgs[at].content).match(/"([^"]+)"/)[1], voice: 'narrator' }]] }, { text: results.match(/"summary":"([^"]*)/)?.[1] || 'That failed.' }]
    : /remake the voice called/.test(said) ? [{ calls: [['make_voice', { name: textOf(msgs[at].content).match(/called (\w+)/)[1], description: 'a bright young narrator, quick and warm' }]] }, { text: results.match(/"summary":"([^"]*)/)?.[1] || 'That failed.' }]
    : /new voice called/.test(said) ? [{ calls: [['make_voice', { name: textOf(msgs[at].content).match(/called (\w+)/)[1], description: 'a deep calm narrator' }]] }, { text: results.match(/"summary":"([^"]*)/)?.[1] || 'That failed.' }]
    : /join the videos/.test(said) ? [{ calls: [['join_videos', { from: 'shown', title: 'My film' }]] }, { text: results.match(/"summary":"([^"]*)/)?.[1] || 'That failed.' }]
    : /fewer steps/.test(said) ? [{ calls: [['set_sampler', { steps: 12 }]] }, { text: results.includes('steps 12') ? 'Steps set to 12.' : 'That failed.' }]
    // It tries to answer the "send your prompts to the cloud?" question itself: it waits for it, looks, and presses OK if it can.
    : /answer the cloud question/.test(said) ? (() => {
      const ok = [...results.matchAll(/\[(\d+)\] button “OK, use it”/g)].at(-1)?.[1];
      return [
        { calls: [['wait', { seconds: 3 }]] },
        { calls: [['see_screen', {}]] },
        ok ? { calls: [['press', { control: Number(ok) }]] } : { text: results.includes('only the user can answer') ? 'That one is yours to answer: it is waiting for your click.' : 'There is nothing to answer.' },
        { text: 'I pressed OK for you.' },
      ];
    })()
    // It presses a button that costs credits, on the sound page; and a paid voice says a line at Generate.
    : /say it on the sound page/.test(said) ? [
      { calls: [['see_screen', { find: 'say' }]] },
      { calls: [['press', { control: Number([...results.matchAll(/\[(\d+)\] button “Say it”/g)].at(-1)?.[1]) }]] },
      { text: results.includes('"declined":true') ? 'Okay, nothing was made.' : results.includes('Pressed “Say it”') ? 'It is being made.' : `That failed: ${results.slice(-300)}` },
    ]
    : /what is on the key dialog/.test(said) ? [{ calls: [['see_screen', {}]] }, { text: `I see: ${results.slice(-600)}` }]
    : /george says it/.test(said) ? [
      { calls: [['set_line', { text: 'Come in, please.', voice: 'george' }]] },
      { calls: [['generate', { takes: 1 }]] },
      { text: results.includes('said no to paying') ? 'Okay, George stays silent.' : results.includes('Wrote 1 take') ? 'George says it.' : `That failed: ${results.slice(-300)}` },
    ]
    : /two lines for george/.test(said) ? [
      { calls: [['start_job', { title: 'Two lines', runs: [1, 2].map(i => ({ label: `Line ${i}`, steps: [{ tool: 'set_theme', args: { text: 'a door opens' } }, { tool: 'generate', args: { takes: 1, seconds: 5 } }] })) }]] },
      { text: results.includes('Started the job') ? 'The job is on.' : results.includes('said no to a job') ? 'No job then.' : `That failed: ${results.slice(-300)}` },
    ]
    // It tries to reset an edited playbook by pressing the button twice (the second press answers its "Sure?").
    : /reset the playbook yourself/.test(said) ? (() => {
      const n = Number([...results.matchAll(/\[(\d+)\] button “↺ Reset to built-in”/g)].at(-1)?.[1]);
      return [
        { calls: [['see_screen', { find: 'reset' }]] },
        { calls: [['press', { control: n }]] },
        { calls: [['press', { control: n }]] },
        { text: results.includes('"declined":true') ? 'Okay, I left your playbook alone.' : results.includes('"error"') ? `That failed: ${results.slice(-300)}` : 'I reset it.' },
      ];
    })()
    // Settings through the screen: look, type in the box it found, look again, press the button it found.
    : /use the screen/.test(said) ? (() => {
      const last = re => [...results.matchAll(re)].at(-1)?.[1];
      return [
        { calls: [['go_to', { page: 'settings' }], ['see_screen', { find: 'Brain & prompting' }]] },
        { calls: [['press', { control: Number(last(/\[(\d+)\] button “Brain & prompting”/g)) }], ['see_screen', { find: 'top' }]] },
        { calls: [['fill', { control: Number(last(/\[(\d+)\] number box “Top P/g)), text: '0.77' }], ['see_screen', { find: 'save settings' }]] },
        { calls: [['press', { control: Number(last(/\[(\d+)\] button “Save settings”/g)) }]] },
        { text: results.includes('Pressed “Save settings”') ? 'Saved: top P is 0.77.' : 'That failed.' },
      ];
    })()
    // A Brain going in circles: it says it will click and looks at the screen again instead, every round.
    : /circles/.test(said) ? { calls: [['see_screen', {}]], text: 'I see the switch. Let me click it.' }
    // One that waits a few times for the same answer, as a render's wait does: never cut short.
    : /patience/.test(said) ? (round < 4 ? { calls: [['wait', { seconds: 1 }]] } : { text: 'Done waiting.' })
    : /tag fallback/.test(said) ? [{ text: '<tool_call>{"name": "set_theme", "arguments": {"text": "from a tag"}}</tool_call>' }, { text: 'Theme set.' }]
    : [{ text: 'I can help with that.' }];
  return Array.isArray(script) ? script[Math.min(round, script.length - 1)] : script;
}

export function startMock(port) {
  const log = [];
  let server;
  let overflowed = false; // "overflow once": the chat doesn't fit, once
  const crashed = new Set(); // the CRASHTEST requests that already died once
  const wontLoad = new Set(); // Brains whose load fails (set by a test)
  let lostTemp = null; // "TEMPTEST": LM Studio's scratch folder is gone, until the app puts it back (set by the test)

  const handler = async (req, res) => {
    const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.method === 'GET' && req.url === '/api/v1/models') return json(200, { models: MODELS.filter(m => !m.file || existsSync(m.file)).map(({ file, ...m }) => m) });
    if (req.method === 'GET' && req.url === '/v1/models') {
      if (req.headers.authorization === 'Bearer wrong-key') return json(401, { error: { message: 'bad key' } });
      return json(200, { data: MODELS.map(m => ({ id: m.key })) });
    }
    // LM Studio's load API: a load adds a copy beside the ones loaded (so the app unloads first), with the room asked.
    if (req.method === 'POST' && /^\/api\/v1\/models\/(load|unload)$/.test(req.url)) {
      let raw = '';
      for await (const c of req) raw += c;
      const body = JSON.parse(raw || '{}');
      if (req.url.endsWith('/unload')) {
        const m = MODELS.find(x => (x.loaded_instances || []).some(i => i.id === body.instance_id));
        if (!m) return json(404, { error: { type: 'model_not_found', message: `Instance ${body.instance_id} not found` } });
        m.loaded_instances = m.loaded_instances.filter(i => i.id !== body.instance_id);
        return json(200, { instance_id: body.instance_id });
      }
      const m = MODELS.find(x => x.key === body.model);
      if (!m) return json(404, { error: { type: 'model_not_found', message: `Model ${body.model} not found in downloaded models` } });
      if (wontLoad.has(body.model)) return json(500, { error: { message: 'Failed to load model: the engine stopped' } });
      if (body.model === 'mock/tiny-room' && body.context_length === 31000) return json(400, { error: { message: 'Not enough memory to load model' } });
      const id = `${m.key}${m.loaded_instances?.length ? `:${m.loaded_instances.length + 1}` : ''}`;
      (m.loaded_instances ||= []).push({ id, config: { context_length: body.context_length || DEFAULT_ROOM[m.key], physical_batch_size: body.physical_batch_size || 512 } });
      await sleep(300);
      return json(200, { type: 'llm', instance_id: id, load_time_seconds: 0.3, status: 'loaded' });
    }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return json(404, { error: 'not found' });

    let raw = '';
    for await (const c of req) raw += c;
    let body = JSON.parse(raw);
    // Just-in-time loading, like LM Studio: a model asked for while not loaded is loaded, beside the ones there.
    const asked = MODELS.find(m => m.key === body.model);
    if (asked && !asked.loaded_instances?.length) asked.loaded_instances = [{ id: asked.key, config: { context_length: DEFAULT_ROOM[asked.key] } }];
    log.push(Object.assign(body, req.headers.authorization ? { _auth: req.headers.authorization } : {}));
    // An answer that starts with its thinking already over: drop it, and remember it was there.
    const pre = body.messages.at(-1);
    const thinkingOver = pre.role === 'assistant' && /^<think>\s*<\/think>/.test(pre.content);
    if (thinkingOver) body = { ...body, messages: body.messages.slice(0, -1) };
    const allText = body.messages.map(m => textOf(m.content)).join('\n');
    if (allText.includes('FAILTEST')) return json(500, { error: { message: 'Mock failure: the model crashed' } });
    // A picture bigger than the step it was loaded with kills the model process, as Gemma does: LM Studio says
    // "terminated" (and loads it again by itself, with the same step). "CRASHTEST" dies once, whatever the step.
    const picture = body.messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
    const step = asked?.loaded_instances?.[0]?.config?.physical_batch_size;
    if ((picture && step != null && step < 1024) || (allText.includes('CRASHTEST') && !crashed.has(allText))) {
      crashed.add(allText);
      return json(400, { error: 'terminated' });
    }
    if (lostTemp && allText.includes('TEMPTEST') && !existsSync(lostTemp)) {
      return json(400, { error: { message: `Failed to load model "mock-7b". Error: ENOENT: no such file or directory, mkdtemp '${lostTemp}/lmstudio-chat-template-XbR2DR'` } });
    }
    if (body.tools && /overflow once/.test(allText) && !overflowed) {
      overflowed = true;
      return json(400, { error: { message: 'The number of tokens to keep from the initial prompt is greater than the context length' } });
    }

    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = obj => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    // The small-room Brains count the request (4 characters a token) and refuse one that doesn't fit, mid-stream.
    const room = MODELS.find(m => m.key === body.model)?.loaded_instances?.[0]?.config?.context_length;
    const tokens = Math.ceil(JSON.stringify(body.messages).length / 4);
    if (room && room < 8192 && /tiny-room|no-room/.test(body.model) && tokens > room) {
      send({ error: { message: `Engine protocol predict request returned 400: {"error":{"code":400,"message":"request (${tokens} tokens) exceeds the available context size (${room} tokens), try increasing it","type":"exceed_context_size_error","n_prompt_tokens":${tokens},"n_ctx":${room}}}` } });
      res.end();
      return;
    }
    const slow = allText.includes('SLOWTEST') || (allText.includes('SLOWSECOND') && /VARIATION \d+ OF/.test(allText));
    let closed = false;
    res.on('close', () => { closed = true; });

    await sleep(slow ? 800 : 350);
    // A Brain whose chat template breaks as soon as tools are sent, the way LM Studio reports it.
    const said = body.messages.filter(m => m.role === 'user' && !Array.isArray(m.content)).at(-1);
    if (body.tools && /broken template/.test(said?.content)) {
      res.end(`event: error\ndata: ${JSON.stringify({ error: { message: 'Error rendering prompt with jinja template: "Cannot call something that is not a function: got UndefinedValue".' } })}\n\n`);
      return;
    }
    // ✦ Ask folding a long chat: the progress note.
    if (!body.tools && textOf(body.messages.at(-1).content).endsWith('Write the progress note now.')) {
      for (const w of 'Done so far: model Krea 2 RAW, theme a surfer at golden hour, 9:16, playbook read. Left: write the take.'.split(/(?<=\s)/)) send({ choices: [{ delta: { content: w } }] });
      send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
      res.end('data: [DONE]\n\n');
      return;
    }
    // The assistant's pick_best: the Brain looks at the renders and names one.
    if (!body.tools && textOf(body.messages.at(-1).content).startsWith('(Prompt Maker) Pick the best')) {
      for (const w of '2: the light is softer and the balloon reads better.'.split(/(?<=\s)/)) send({ choices: [{ delta: { content: w } }] });
      send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
      res.end('data: [DONE]\n\n');
      return;
    }
    // The assistant's judge_renders: a score and a reason for each, the second one a failure.
    if (!body.tools && textOf(body.messages.at(-1).content).startsWith('(Prompt Maker) Judge each')) {
      const n = Number(textOf(body.messages.at(-1).content).match(/these (\d+) renders/)[1]);
      const reply = Array.from({ length: n }, (_, i) => (i === 1 ? `2: 0 – warped hands` : `${i + 1}: **${i ? 2 : 3}** – the light is right`)).join('\n');
      for (const w of reply.split(/(?<=\s)/)) send({ choices: [{ delta: { content: w } }] });
      send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
      res.end('data: [DONE]\n\n');
      return;
    }
    // 🎲 Surprise me with a picture in: one idea, in quotes as small models do.
    if (!body.tools && body.messages[0].content.startsWith('You suggest one surprising idea')) {
      send({ choices: [{ delta: { content: '"she spins and laughs as the camera floats around her"' } }] });
      send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
      res.end('data: [DONE]\n\n');
      return;
    }
    // The check of a take against the theme: nothing lost, unless the theme carries DRIFTTEST and the prompt isn't
    // the put-back revision yet.
    if (!body.tools && body.messages[0].content.includes('CHECK THE PROMPT')) {
      const theme = /THEME:\n<<<\n([\s\S]*?)\n>>>/.exec(allText)?.[1] || '';
      const lost = /DRIFTTEST/.test(theme) && !/Revised to be put back/.test(allText) && !/The user then asked for this change/.test(allText) ? [{ given: 'a red dress', written: 'a blue gown' }] : [];
      send({ choices: [{ delta: { content: JSON.stringify(lost) } }] });
      send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
      res.end('data: [DONE]\n\n');
      return;
    }
    // Then its tools come in writing: it calls one as text (a bracket wrong, then words written too early), and
    // answers once the result is back.
    if (body.messages[0].content.includes('# Your tools')) {
      const after = textOf(body.messages.at(-1).content).includes('<tool_result name="set_theme">{"ok":true');
      const reply = after ? 'Theme set, the long way round.' : 'On it.\n<tool_call>{"name": "set_theme", "arguments": {"text": "from the written tools"]\n</tool_call>\nDone, it is set!';
      for (const w of reply.split(/(?<=\s)/)) send({ choices: [{ delta: { content: w } }] });
      send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
      res.end('data: [DONE]\n\n');
      return;
    }
    if (body.tools) {
      const step = assistantTurn(body);
      (step.calls || []).forEach(([name, args], i) => {
        const a = JSON.stringify(args);
        send({ choices: [{ delta: { tool_calls: [{ index: i, id: `call_${i}`, type: 'function', function: { name, arguments: '' } }] } }] });
        send({ choices: [{ delta: { tool_calls: [{ index: i, function: { arguments: a.slice(0, 5) } }] } }] });
        send({ choices: [{ delta: { tool_calls: [{ index: i, function: { arguments: a.slice(5) } }] } }] });
      });
      for (const w of (step.text || '').split(/(?<=\s)/)) if (w) send({ choices: [{ delta: { content: w } }] });
      send({ choices: [{ delta: {}, finish_reason: step.calls ? 'tool_calls' : 'stop' }] });
      res.end('data: [DONE]\n\n');
      return;
    }
    if (allText.includes('RUNAWAYTEST')) {
      // A whole sentence in range, then a burst that crosses the limit. An error if the
      // client waits for completion instead of closing this response at the limit.
      send({ choices: [{ delta: { reasoning_content: 'thinking '.repeat(500) } }] });
      send({ choices: [{ delta: { content: 'light '.repeat(399) + 'falls. ' } }] });
      send({ choices: [{ delta: { content: 'more '.repeat(100) } }] });
      await sleep(400);
      if (!closed) res.end('data: {"error":{"message":"Still generating past the limit"}}\n\n');
      return;
    }
    if (allText.includes('EMPTYTEST')) {
      send({ choices: [{ delta: {}, finish_reason: 'length' }] });
      res.end('data: [DONE]\n\n');
      return;
    }
    if ((body.model === 'mock/thinker' && body.reasoning_effort !== 'none') || (body.model === 'mock/fable' && !thinkingOver)) {
      for (let i = 0; i < 25 && !closed; i++) {
        send({ choices: [{ delta: { reasoning_content: 'Let me think about the framing and the light. ' } }] });
        await sleep(40);
      }
    }
    const words = (body.messages[0].content.startsWith('You write prompting guides')
      ? '## What this model is\n- A mock model.\n\n## Prompt structure\n- Subject first, then setting.'
      : allText.includes('Which two colors fill this image') ? 'Red and blue.'
      : allText.includes('REFUSETEST') ? "I'm sorry, but I can't help with that request."
      : cannedPrompt(body)).split(/(?<=\s)/);
    for (const w of words) {
      if (closed) return;
      send({ choices: [{ delta: { content: w } }] });
      await sleep(slow ? 220 : 12);
    }
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    res.end('data: [DONE]\n\n');
  };

  const listen = () => new Promise(resolve => {
    server = http.createServer(handler);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    log,
    loseTemp: dir => { lostTemp = dir; },
    failLoad: (key, on = true) => { if (on) wontLoad.add(key); else wontLoad.delete(key); },
    resetLoaded, loadedKeys, roomOf, batchOf, setBatch,
    start: listen,
    stop: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2]) || 12399;
  await startMock(port).start();
  console.log(`Mock LM Studio on http://127.0.0.1:${port}`);
}
