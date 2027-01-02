// Prompt Maker: local web server. Zero dependencies; serves the UI, talks to LM Studio (prompts)
// and, optionally, to a local ComfyUI (renders).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as store from './lib/store.js';
import { CSP, PRIVATE, LOOPBACK_ADDRESS, readBody, readBytes, sendJson, serveFile, isTrustedRequest, openStream, runs } from './lib/http.js';
import { listLlms, streamCompletion, EMPTY_THINK, assertLocalUrl, startServer, setRoom, validateRoom, loadAlone, ROOM_SIZES, MIN_ROOM, MAX_AUTO_ROOM, autoRoom, forgetServerLogs, brainFiles, unloadBrain } from './lib/lmstudio.js';
import * as windowProfile from './lib/browser-profile.js';
import * as assistant from './lib/assistant.js';
import * as autostart from './lib/autostart.js';
import * as services from './lib/services.js';
import * as voice from './lib/voice.js';
import * as eleven from './lib/elevenlabs.js';
import * as people from './lib/people.js';
import * as sounds from './lib/sounds.js';
import { validClip, validSounds, validWords } from './lib/films.js';
import { buildStoryMessages, storyRef } from './lib/stories.js';
import { storyWork } from './lib/story-work.js';
import { jsonIn, partsOf, plainScenes, scenesFrom } from './public/story-plan.js';
import { PAGE_ID } from './lib/page-versions.js';
import { loadedModels, releaseModel, releaseFile, acquireGpu, withGpu, memoryError, isOutOfMemory } from './lib/gpu.js';
import * as cloud from './lib/cloud.js';
import * as folders from './lib/folders.js';
import * as libraryFolders from './lib/library-folders.js';
import * as computer from './lib/computer.js';
import * as comfySetup from './lib/comfy-setup.js';
import * as firstSetup from './lib/setup.js';
import * as ffmpegSetup from './lib/ffmpeg-setup.js';
import * as update from './lib/update.js';
import { spawn } from 'node:child_process';
import { encode as encodePng, pngInfo } from './lib/png.js';
import * as videotools from './lib/videotools.js';
import { brainRecords, looksRefused, countWords, wordRange, limitPrompt, thinksByLine, withThinkingLine, CHECK_THEMES, testImageDataUrl } from './lib/brains.js';
import { usesPlaceAndPerson } from './public/picture-roles.js';
import { buildGenerateMessages, buildRefineMessages, buildDraftGuideMessages, cleanPrompt, masterFor, modelFor, enabledSets, setsStatus, fitToRoom, estimateTokens, tooBigMessage, ANSWER_ROOM, OVERFLOW, DEFAULT_MASTER_PROMPT, LOOKS, NO_LOOK, CUSTOM_LOOK_ID, buildCheckMessages, parseDrift, putBackInstruction, buildSheetMessages, cleanSheet, withSheet, buildSurpriseMessages, cleanSurprise, lookOf } from './lib/prompt.js';
import * as comfy from './lib/comfy.js';
import * as wf from './lib/workflows.js';
import { modelFile, upload as uploadScene } from './lib/scene-models.js';
import * as photo from './lib/photo.js';
import { isMossPose, POSE_KEY, poseChoice, poseChoices, withPoseFiles } from './lib/moss-pose.js';
import * as models from './lib/models.js';
import * as loras from './lib/loras.js';
import * as recipe from './lib/recipe.js';
import * as saveTo from './lib/save-to.js';
import * as secondCard from './lib/second-card.js';
import * as finish from './lib/finish.js';
import * as ownFiles from './lib/own-files.js';
import { heicToJpeg } from './lib/heic.js';
import { FPS, RATES } from './public/film-sound.js';
import { shows } from './public/film-words.js';
import { planZip, writeZip } from './lib/zip.js';
import { convertUiWorkflow, isApiWorkflow, isUiWorkflow, pruneToOutputs, ConvertError } from './lib/comfy-convert.js';

const PORT = Number(process.env.PORT) || 5317;
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(import.meta.dirname, 'public');
const HELP_SHOTS = path.join(import.meta.dirname, 'docs', 'screenshots'); // the guide's pictures, for the Help page
const BATCH_MAX = store.BATCH_MAX; // takes per request and renders per take (a batch is either)

function within(dir, rel) {
  const full = path.join(dir, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  return full.startsWith(dir + path.sep) || full === dir ? full : null;
}

// Picks the LM Studio model to use and reports what we know about it: LM Studio's facts ({ id, name, vision,
// loaded, thinkSwitch, … }) plus its Thinking level (its own, else Settings) and how Thinking: Off works on it.
async function prepareLlm(settings, requested, needsVision) {
  const id = (requested || settings.llmModel || '').trim();
  // A cloud Brain doesn't need LM Studio at all.
  const llms = cloud.isCloudId(id) ? await cloud.listModels() : await listLlms(settings.lmStudioUrl);
  if (cloud.isCloudId(id) && !llms.some(m => m.id === id)) throw store.httpError(400, 'That cloud Brain is no longer available. Pick another one in the top bar.');
  const brainNotes = await store.getBrainNotes();
  let info;
  if (id) {
    info = llms.find(m => m.id === id) || { id, name: id, vision: null, loaded: null };
  } else {
    const loaded = llms.filter(m => m.loaded);
    const remembered = llms.filter(m => brainNotes[m.id]?.memoryReleasedAt).sort((a, b) => brainNotes[b.id].memoryReleasedAt.localeCompare(brainNotes[a.id].memoryReleasedAt));
    const candidates = loaded.length ? loaded : remembered;
    info = (needsVision && candidates.find(m => m.vision)) || candidates[0];
    if (!info) throw store.httpError(400, 'No Brain selected. Pick one in the top bar (one that sees images 👁 if you use an image).');
  }
  if (needsVision && info.vision === false) {
    throw store.httpError(400, `"${info.name}" is text-only and can't see images. Pick a vision model (👁) in the top bar.`);
  }
  const notes = brainNotes[info.id] || {};
  return { ...info, systemPrompt: notes.systemPrompt || '', thinking: notes.thinking || settings.thinking, thinkOff: notes.thinkOff || null };
}

// A prompt that waited in line keeps the Thinking level its Brain had at the click (kept.brain names that Brain: a
// Brain test sends the same request to others, which keep their own).
function keepThinking(llm, kept) {
  if (kept?.brain?.id === llm.id && store.THINKING_LEVELS.includes(kept.brain.thinking)) llm.thinking = kept.brain.thinking;
  return llm;
}

// Opens the event stream and tells the UI which LLM is working and whether it still has to load.
async function startStream(res, settings, info, count, hasImage) {
  const stream = openStream(res);
  stream.send({ type: 'start', runId: stream.runId, count, llmModel: info.id, llmName: info.name });
  try { await loadBrain(settings, info, stream); }
  catch (err) {
    stream.send({ type: 'error', message: memoryError(err).message });
    stream.end();
    throw err;
  }
  if (hasImage && info.loaded !== false) stream.send({ type: 'status', text: 'Studying your image…' });
  return stream;
}

// One Brain at a time in LM Studio: before a Brain is asked anything, every other model loaded there goes, and
// the Brain is loaded if it isn't, with the room it had last (noted when it went, or saved on its card),
// said in the stream's status line. The Brain's facts are refreshed in place (its room, for the fit check), except
// `loaded`, which the first call sets, so the run's record knows the Brain was cold. A failure here isn't the
// end: the call itself says what's wrong with LM Studio. Returns the seconds the load took, or null.
// need: about how many tokens the request takes, for one that needs more room than usual (the assistant's).
async function loadBrain(settings, llm, stream, { need = 0 } = {}) {
  if (llm.cloud) return null;
  const t0 = Date.now();
  const status = text => stream.send({ type: 'status', text });
  if (llm.loaded === false) status(`Loading ${llm.name} into memory…`);
  const out = await withGpu('brain', settings, { signal: stream.signal, onStatus: status }, () => ensureAlone(settings, llm, status, need));
  if (out?.llm) Object.assign(llm, { ...out.llm, loaded: llm.loaded });
  return out?.loaded ? secondsSince(t0) : null;
}

function sampling(settings, temperature, llm) {
  const t = Number(temperature);
  const opts = {
    temperature: Number.isFinite(t) ? Math.min(2, Math.max(0, t)) : 0.8,
    top_p: settings.topP,
    max_tokens: settings.maxTokens,
  };
  // ⚙ More: only LM Studio takes these (most cloud services refuse one or another), and only the ones set.
  const more = settings.brainSampling || {};
  if (!llm.cloud) for (const [key, name] of [['topK', 'top_k'], ['minP', 'min_p'], ['repeatPenalty', 'repeat_penalty'], ['seed', 'seed']]) if (more[key] !== null && more[key] !== undefined) opts[name] = more[key];
  // Reasoning models think for thousands of tokens by default; prompt writing rarely needs it.
  if (llm.thinking !== 'default') opts.reasoning_effort = llm.thinking === 'off' ? 'none' : llm.thinking;
  return opts;
}

// A refinement or an added take can have a different Brain, creativity or edited custom Look.
// Keep the choices with that version, without copying example prompts or the Brain's instructions.
function writingFor(opts, llm, settings, params, original, brainVideo) {
  const writing = {
    ...opts, thinking: llm.thinking, checkTheme: settings.checkTheme,
    sets: enabledSets(settings).map(s => s.name),
    ...(original?.unseen ? { unseen: Boolean(params.unseen) } : {}),
    ...(brainVideo ? { sawMotion: Boolean(brainVideo.sheetDataUrl) } : {}),
  };
  if (original && (params.lookName !== original.lookName || params.lookText !== original.lookText || params.lookMove !== original.lookMove)) {
    writing.customLook = { name: params.lookName, text: params.lookText, move: params.lookMove };
  }
  return writing;
}

// Brains that LM Studio couldn't load with a bigger room (not enough memory): id → the room that didn't fit. They
// aren't loaded again and again in the hope that it does.
const roomTooBig = new Map();

// Does the loading for loadBrain, remembering rooms in the Brains' notes.
async function ensureAlone(settings, llm, onStatus = () => {}, need = 0) {
  const note = (await store.getBrainNotes())[llm.id] || {};
  const remember = (id, room) => (room ? store.noteBrain(id, { room }).catch(() => {}) : null);
  llm.contextLength = note.contextLength || null;
  // The room for a big request is asked for in the same load, so a cold Brain isn't loaded twice.
  let floor = Math.max(MIN_ROOM, need > MIN_ROOM ? ROOM_SIZES.find(r => r >= need) || MAX_AUTO_ROOM : 0);
  if (floor > MIN_ROOM && floor >= (roomTooBig.get(llm.id) || Infinity)) floor = MIN_ROOM;
  const out = await loadAlone(settings.lmStudioUrl, llm.id, {
    contextLength: note.contextLength || autoRoom(note.room), floor: note.contextLength ? null : floor,
    onUnload: remember, onStatus,
  }).catch(async err => {
    // Don't let a chat request silently load the default after a fixed size failed.
    if (note.contextLength) throw store.httpError(isOutOfMemory(err) ? 507 : 502, `Couldn't load ${llm.name} with ${note.contextLength.toLocaleString('en-US')} tokens. Try a smaller context length or Automatic on Brains. ${err.message}`);
    if (isOutOfMemory(err)) throw memoryError(err);
    if (err.status === 404) throw store.httpError(404, `LM Studio doesn't have the Brain “${llm.name}” any more. Pick another one in the top bar.`);
    // Not loaded: said here. A request sent anyway could be answered by whichever Brain is in memory, not the one picked.
    const now = (await listLlms(settings.lmStudioUrl).catch(() => [])).find(m => m.id === llm.id);
    if (now?.loaded === false) throw store.httpError(502, /couldn't load/.test(err.message) ? err.message : `LM Studio couldn't load ${llm.name}: ${err.message}`);
    return null;
  });
  if (floor > MIN_ROOM && out && !out.loaded) await remember(llm.id, out.llm.contextLoaded); // (loaded with enough already: kept, not shrunk back to the room noted before)
  if (floor > MIN_ROOM && out?.loaded && out.llm.contextLoaded < Math.min(floor, out.llm.context || floor)) roomTooBig.set(llm.id, floor);
  if (note.contextLength && out?.llm.contextLoaded && out.llm.contextLoaded !== note.contextLength) {
    throw store.httpError(502, `LM Studio loaded ${llm.name} with ${out.llm.contextLoaded} tokens instead of the saved ${note.contextLength}. Choose another context length or Automatic on Brains.`);
  }
  if (out?.loaded) await remember(llm.id, out.llm.contextLoaded);
  return out;
}

// Runs one completion with the Thinking setting applied. LM Studio can switch thinking off only for models it
// recognizes (llm.thinkSwitch). Other Brains are watched when Thinking is Off: one that starts thinking anyway is
// stopped and asked again with its thinking already over (EMPTY_THINK), and the app remembers which Brains need that.
// A Brain that takes its Thinking level as a line in the system message (thinksByLine) gets that line instead.
async function complete(settings, llm, body, options) {
  if (llm.systemPrompt) {
    // Keep a single system message for chat templates that only accept one.
    const [first, ...rest] = body.messages;
    const messages = first?.role === 'system'
      ? [{ ...first, content: llm.systemPrompt + '\n\n' + first.content }, ...rest]
      : [{ role: 'system', content: llm.systemPrompt }, ...body.messages];
    body = { ...body, messages };
  }
  if (llm.cloud) return completeNow(settings, llm, body, options);
  if (thinksByLine(llm)) body = { ...body, messages: withThinkingLine(body.messages, llm.thinking) };
  return withGpu('brain', settings, options, async () => {
    await ensureAlone(settings, llm, options.onStatus);
    try {
      return await completeNow(settings, llm, body, options);
    } catch (err) {
      // The model process died mid-request (LM Studio says "terminated"): loaded again (with the step size a
      // picture needs) and asked once more, so a crash costs a few seconds, not the take.
      if (options.signal?.aborted || !/terminated|crashed|exited unexpectedly|engine protocol.*fetch failed|model.*(?:unloaded|not loaded)/i.test(err.message || '')) throw err;
      console.warn(`[brain] ${llm.name} stopped (${err.message}): loading it again and asking once more`);
      options.onStatus?.(`${llm.name} stopped in LM Studio. Loading it again and asking once more…`);
      await ensureAlone(settings, llm, options.onStatus);
      return completeNow(settings, llm, body, options);
    }
  });
}
async function completeNow(settings, llm, body, { signal, onUpdate, onStatus }) {
  const run = (b, stopIfThinking) => (llm.cloud
    ? cloud.stream(llm.id, b, { signal, onUpdate }, streamCompletion)
    : streamCompletion(settings.lmStudioUrl, b, { signal, onUpdate, stopIfThinking }));
  if (llm.thinking !== 'off' || llm.thinkSwitch || thinksByLine(llm)) return run(body, false);
  const learn = thinkOff => { llm.thinkOff = thinkOff; return store.noteBrain(llm.id, { thinkOff }); };
  const tricked = { ...body, messages: [...body.messages, EMPTY_THINK] };
  if (llm.thinkOff === 'trick') return run(tricked, false);
  if (llm.thinkOff === 'stubborn') return run(body, false);
  const first = await run(body, true);
  if (!first.thoughtAnyway) {
    if (!llm.thinkOff) await learn('quiet');
    return first;
  }
  onStatus?.(`${llm.name} ignores Thinking: Off. Switching it off another way…`);
  const second = await run(tricked, true);
  if (!second.thoughtAnyway) {
    await learn('trick');
    return second;
  }
  await learn('stubborn');
  onStatus?.(`${llm.name} keeps thinking even with Thinking: Off. Letting it think…`);
  return run(body, false);
}

// Stop only this completion, so the next take and the theme check can still run.
// Both local and cloud streams report visible text separately from reasoning.
async function writeTake(settings, llm, body, opts, model, params) {
  const range = wordRange(model.lengthGuide?.[params.length]);
  if (!range) return writeText(settings, llm, body, opts);
  const stop = new AbortController();
  let limited;
  const onUpdate = update => {
    if (limited) return;
    const text = limitPrompt(update.text, range);
    if (text === null) return opts.onUpdate?.(update);
    limited = { text, reasoning: update.reasoning };
    stop.abort();
  };
  const signal = AbortSignal.any([opts.signal, stop.signal]);
  try {
    const text = await writeText(settings, llm, body, { ...opts, onUpdate, signal });
    if (!limited) return text;
  } catch (err) {
    if (!limited || opts.signal.aborted) throw err;
  }
  opts.onReasoning?.(limited.reasoning);
  opts.onStatus?.(`Stopped at the ${range[1]}-word limit.`);
  opts.onLimit?.();
  return limited.text;
}

// A completion that must produce text: its text, or a clear error when the Brain ran out of room first.
async function writeText(settings, llm, body, opts) {
  const out = await complete(settings, llm, body, opts);
  if (!out.text && out.finishReason === 'length') throw brainFailure('room', outOfRoom(llm, body.max_tokens, out.reasoningChars));
  opts.onReasoning?.(out.reasoning || '');
  return out.text;
}

function outOfRoom(llm, maxTokens, reasoningChars) {
  if (!reasoningChars) return `The Brain ran out of room (its limit of ${maxTokens} tokens) before writing anything. Raise Max tokens in Settings → How the Brain thinks.`;
  if (llm.thinking === 'off') return `${llm.name} kept thinking even with Thinking: Off and hit the ${maxTokens}-token limit before writing anything. Raise Max tokens in Settings, or pick another Brain in the top bar.`;
  return `The Brain hit the ${maxTokens}-token limit before writing anything (it spent them all thinking). Set Thinking to Off (in Settings, or for this Brain on Models → Brains) or raise Max tokens in Settings.`;
}

// After a take is written: a short text-only call lists the theme's facts the prompt changed, dropped or
// contradicted; if any, one refine-style pass puts them back. Returns { text, kept }, kept being { checked: true }
// (nothing lost), { checked: true, fixed: [facts] } (put back) or { checked: true, drift: [facts] } (lost, and the
// fix pass failed); null when the check itself failed or was skipped (nothing is claimed on the take). Through
// complete() for the check, writeTake() for the correction. Neither counts against the Brain’s record.
// A refine of a ✍️ own-prompt take (manual) is never checked: its "theme" is the prompt as the user typed it, so
// every refine would be put back to the old words, the very ones the refine was asked to change.
async function keepTheme(settings, llm, { model, params, imageDataUrl, brainVideo, sourcePrompt, text, instruction = null, manual = false, opts }, { signal, onStatus }) {
  if (settings.checkTheme === false || !params.theme || manual) return null;
  try {
    onStatus?.('Checking it against your idea…');
    const check = buildCheckMessages({ theme: params.theme, text, role: params.imageRole, hasImage: Boolean(imageDataUrl), instruction, sheet: params.characterSheet });
    const room = llm.thinking === 'off' ? 500 : 1500; // a thinking Brain spends some of it thinking
    const out = await complete(settings, llm, { model: llm.id, messages: check, ...opts, temperature: 0.1, max_tokens: room }, { signal, onStatus });
    if (!out.text) return null; // out of room or empty: no claim either way
    const drift = parseDrift(out.text, params.theme, text, instruction || '');
    if (!drift.length) return { text, kept: { checked: true } };
    const facts = drift.map(d => d.given);
    onStatus?.(`Putting back: ${facts.join(', ')}…`);
    const fix = buildRefineMessages(masterFor(settings), modelFor(model, settings), { ...params, sourcePrompt, video: brainVideo }, imageDataUrl, text, putBackInstruction(drift));
    const fixed = cleanPrompt(await writeTake(settings, llm, { model: llm.id, messages: fix, ...opts }, { signal, onStatus }, model, params));
    if (!fixed || looksRefused(fixed)) return { text, kept: { checked: true, drift: facts } };
    return { text: imageDataUrl && params.characterSheet ? withSheet(fixed, params.characterSheet, model) : fixed, kept: { checked: true, fixed: facts } };
  } catch (err) {
    if (signal?.aborted) return null; // Stop keeps the take as written
    console.warn(`[keep the theme] check skipped: ${err.message}`);
    return null;
  }
}

// An error that counts against the Brain in its record ('room' or 'empty').
const brainFailure = (outcome, message) => Object.assign(store.httpError(502, message), { outcome });

// The room a local Brain was loaded with (null when unknown, or for a cloud Brain, which has plenty).
const brainRoom = llm => (llm.cloud ? null : llm.contextLoaded || llm.contextLength || llm.context || null);

const brainPromptTokens = llm => llm.systemPrompt ? Math.ceil((llm.systemPrompt.length + 2) / 3.5) : 0;

// Builds a request that fits the Brain's room, or throws the plain-words error when it can't fit at all.
// build(model) makes the messages. A local Brain loaded with less room than it can take is first loaded again with
// enough (said in the status line), so nobody has to go to the Brains page for it; only when that can't be done
// do fewer example prompts go along.
async function fitRequest(settings, llm, model, build, onStatus) {
  if (!brainRoom(llm)) return build(model);
  const promptTokens = brainPromptTokens(llm);
  const grew = await growRoom(settings, llm, estimateTokens(build(model)) + promptTokens + ANSWER_ROOM, onStatus);
  const room = brainRoom(llm);
  const fit = fitToRoom(model, room - promptTokens, build);
  if (!fit.fits) throw brainFailure('room', tooBigMessage(llm, room, estimateTokens(fit.messages) + promptTokens, { couldntGrow: grew === false }));
  if (fit.dropped) onStatus?.(`${llm.name} has room for ${room.toLocaleString('en-US')} tokens: fewer example prompts go along, so the request fits.`);
  return fit.messages;
}

// Returns true when it loaded the Brain with more room, false when that failed, undefined when it wasn't needed.
async function growRoom(settings, llm, need, onStatus) {
  const room = brainRoom(llm);
  if (llm.cloud || llm.contextLength || !room || need <= room || !(llm.context > room)) return undefined;
  const next = Math.min(ROOM_SIZES.find(r => r > room && r >= need * 1.15) || llm.context, llm.context);
  onStatus?.(`Giving ${llm.name} more room (${next.toLocaleString('en-US')} tokens) so your request fits. Loading it again takes a moment…`);
  const remember = (id, r) => (r ? store.noteBrain(id, { room: r }).catch(() => {}) : null);
  try {
    const grown = await withGpu('brain', settings, {}, () => setRoom(settings.lmStudioUrl, llm.id, next, { onUnload: remember, onStatus }));
    llm.contextLoaded = grown.contextLoaded || next;
    llm.loaded = true;
    await remember(llm.id, llm.contextLoaded);
    return true;
  } catch (err) {
    console.warn(`[room] couldn't give ${llm.name} more room: ${err.message}`);
    return false;
  }
}

// LM Studio said the request didn't fit after all: the same plain words, with the numbers.
const explainOverflow = (err, llm, messages) => {
  if (OVERFLOW.test(err.message || '') && !llm.cloud && messages) err.message = tooBigMessage(llm, brainRoom(llm) || 'an unknown number of', estimateTokens(messages) + brainPromptTokens(llm));
  return err;
};
const EMPTY_HINT = 'The Brain returned an empty prompt. If it is a "thinking" model it may have used all its room thinking. Raise Max tokens in Settings or pick a non-thinking Brain.';
const secondsSince = t0 => Math.round((Date.now() - t0) / 100) / 10;

// Adds a prompt-writing run to the Brain's record. Runs that included loading the model aren't timed.
async function recordRun(llm, outcome, t0, warm) {
  await store.recordBrainRun(llm.id, { outcome, seconds: warm ? secondsSince(t0) : null }).catch(() => {});
}

// The image role used: one the model offers (its imageRoles, else reference / recreate, plus animate for video; a
// picture model that keeps a person can also recreate the picture).
function roleFor(model, wanted) {
  const own = model.imageRoles?.length && model.characterSheet && model.kind === 'image' ? [...new Set([...model.imageRoles, 'recreate'])] : model.imageRoles;
  const offered = own?.length ? own : ['reference', 'recreate', ...(model.kind === 'video' ? ['animate'] : [])];
  return offered.includes(wanted) ? wanted : offered[0];
}

// A typed W×H size decides the shape: its aspect wins over an Aspect that doesn't match it (1280×720 with 2:3 → 16:9).
function sizeAspect(resolution, aspectRatio) {
  const m = /^(\d+)\s*[×x]\s*(\d+)$/.exec(resolution.trim());
  if (!m) return aspectRatio;
  const w = Number(m[1]), h = Number(m[2]);
  const a = /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/.exec(aspectRatio);
  if (a && Math.abs(Math.log((Number(a[1]) / Number(a[2])) / (w / h))) < 0.05) return aspectRatio;
  const gcd = (x, y) => (y ? gcd(y, x % y) : x);
  const g = gcd(w, h);
  return w / g <= 64 && h / g <= 64 ? `${w / g}:${h / g}` : `${(w / h).toFixed(2)}:1`;
}

// The look of step 2: a built-in's id, 'none' (🚫 No look), or one of the user's own (looks): its words are copied
// onto the request, so a take keeps its look through refines and after the look is edited or deleted (the current
// words win while it exists; a deleted look's copy on the entry is the fallback).
function lookParams(body, looks) {
  const look = String(body.look || '');
  if (look === NO_LOOK || Object.hasOwn(LOOKS, look)) return { look };
  const mine = looks.find(l => l.id === look);
  if (mine) return { look, lookName: mine.name, lookText: mine.still, ...(mine.move ? { lookMove: mine.move } : {}) };
  if (CUSTOM_LOOK_ID.test(look) && String(body.lookText || '').trim()) {
    return { look, lookName: String(body.lookName || 'Your look').slice(0, 40), lookText: String(body.lookText).trim().slice(0, 500), ...(body.lookMove ? { lookMove: String(body.lookMove).slice(0, 200) } : {}) };
  }
  return {};
}

function pickParams(body, model, looks = []) {
  const resolution = String(body.resolution || model.defaults.resolution || '');
  return {
    theme: String(body.theme || '').trim(),
    imageRole: roleFor(model, body.imageRole),
    aspectRatio: sizeAspect(resolution, String(body.aspectRatio || model.defaults.aspectRatio || '')),
    resolution,
    duration: model.kind === 'video' ? String(body.duration || model.defaults.duration || '') : '',
    length: store.LENGTHS.includes(body.length) ? body.length : model.defaults.length,
    ...lookParams(body, looks), // the camera-and-light look picked in step 2; nothing: the Brain picks
    ...(model.characterSheet && (body.characterSheet === '' || cleanSheet(body.characterSheet)) ? { characterSheet: cleanSheet(body.characterSheet) || '' } : {}), // the person's traits (step 3); '': left out on purpose, so none is written
    ...(model.kind === 'video' && body.line?.voice && String(body.line.text || '').trim() ? { line: { voice: String(body.line.voice).slice(0, 80), text: String(body.line.text).replace(/\s+/g, ' ').trim().slice(0, 600), ...(/^[\w-]{1,60}$/.test(body.line.sound || '') ? { sound: body.line.sound, hold: Math.min(60, Math.max(0, Number(body.line.hold) || 0)) } : {}) } } : {}), // what they say, in which voice (step 3)
  };
}

// Who is in it (lib/people.js): the card keeps who they were by then, and which of its pictures is their photo, so it can
// be compared and found again. was: an older card's, which keeps them also when they are deleted since.
async function personIn(body, imageSlots, pictures, was = null) {
  const id = String(body.person?.id || '');
  const p = id && await people.get(id);
  if (!p) return was;
  const before = body.source ? await personOf(body.source) : null; // (started from a picture of them: compared with the photo that one was made from)
  if (before?.id === p.id) return { ...before, name: p.name };
  const photo = pictures[Math.max(0, imageSlots.findIndex(x => x.label === 'Person'))];
  return photo ? { id: p.id, name: p.name, photo } : null;
}

// A picture made with someone, used for the next one: they are in that too, unless you said it isn't them.
async function personOf(src) {
  const entry = src ? await store.getHistory(String(src.entryId || '')) : null, render = entry?.variations?.[Number(src.index)]?.renders?.find(r => r.id === src.renderId);
  return entry?.person && render && render.likeness !== 'no' && render.person !== false ? entry.person : null;
}

// 🎙 The line said in the voice, as a clip the video model follows: { voice: { id, name }, text, file, seconds }.
// sound: it was said already, and is one of your sounds: that one, with silence after it until the scene is over (hold).
async function spokenLine(settings, line) {
  if (line.sound) {
    // (Only the recording of these words in this voice.)
    const kept = (await sounds.list()).find(s => s.id === line.sound), who = await voice.findVoice(line.voice);
    if (kept && who && (oneLine(kept.text) !== oneLine(line.text) || (kept.voice && kept.voice.id !== who.id))) return spokenLine(settings, { ...line, sound: (await sounds.lineFor(settings, line)).id });
    const r = await sounds.clipOf(line.sound, line.hold); return { voice: r.voice || { id: line.voice, name: '' }, text: line.text, file: r.file, seconds: r.seconds, sound: line.sound, ...(line.hold ? { hold: line.hold } : {}) }; }
  const r = await sounds.sayLine(settings, { voice: line.voice, text: line.text });
  return { voice: r.voice, text: line.text, file: r.file, seconds: r.seconds };
}

const MAX_PICTURES = 16; // the most pictures a workflow takes (MiniMax H3 Image Edit's limit)
// The other picture slots of step ③: their stored files (checked), the slots' names and hints (from the picked
// workflow), and the pictures as the Brain sees them. Slot 1 is the first picture (imageFile); these are 2, 3…
async function extraPictures(body, imageFile) {
  const files = (Array.isArray(body.images) ? body.images : []).slice(0, MAX_PICTURES - 1).map(f => (typeof f === 'string' && /^[a-f0-9]{20}\.(jpg|png|webp)$/.test(f) ? f : null));
  while (files.length && files.at(-1) === null) files.pop();
  const slots = (Array.isArray(body.imageSlots) ? body.imageSlots : []).slice(0, MAX_PICTURES).map(x => ({ label: String(x?.label || '').trim().slice(0, 40), hint: String(x?.hint || '').trim().slice(0, 300), optional: x?.optional === true }));
  const imageDataUrls = [];
  for (const f of files) imageDataUrls.push(f ? await store.readImageDataUrl(f) : null);
  return { images: files, imageSlots: files.length || slots.length > 1 ? slots : [], imageDataUrls: imageFile ? imageDataUrls : [] };
}

// ---------- generation ----------

// A motion video for a character-animation model (Wan Animate 2): the stored file, the contact sheet of its frames
// that the Brain sees, and its shape. Returns { file, sheet, seconds, frames, width, height }, or null.
async function motionVideo(v, model) {
  if (!model.motionVideo || !v || typeof v !== 'object') return null;
  const file = store.videoPath(v.file);
  if (!file || !(await fs.access(file).then(() => true, () => false))) throw store.httpError(400, 'The motion video is missing. Add it again in step 3.');
  const num = (x, max) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Math.min(max, Math.round(Number(x) * 100) / 100) : null);
  return {
    file: v.file,
    ...(v.preview === `${v.file.slice(0, 20)}.preview.mp4` ? { preview: v.preview } : {}), // what the page plays (H.265 and such)
    sheet: /^[a-f0-9]{20}\.(jpg|png|webp)$/.test(v.sheet || '') ? v.sheet : null,
    fps: num(v.fps, 1000),
    seconds: num(v.seconds, 36000),
    frames: num(v.frames, 64),
    width: num(v.width, 16384),
    height: num(v.height, 16384),
  };
}

// The motion video as the Brain gets it (its contact sheet's data URL added), or null.
async function videoForBrain(video) {
  if (!video) return null;
  const sheetDataUrl = video.sheet ? await store.readImageDataUrl(video.sheet).catch(() => null) : null;
  return { ...video, sheetDataUrl };
}

// A take started from an earlier render (e.g. a still that becomes a video's first frame). Returns the link
// to store on the new entry, or null if that render is gone.
async function resolveSource(src) {
  if (!src || typeof src !== 'object') return null;
  const parent = await store.getHistory(String(src.entryId || ''));
  const index = Number(src.index);
  const render = parent?.variations?.[index]?.renders?.find(r => r.id === src.renderId);
  const file = render?.files?.find(f => f.file === src.file && f.kind === 'image');
  if (!file) return null;
  return {
    entryId: parent.id,
    index,
    renderId: render.id,
    file: file.file,
    kind: 'image',
    modelId: parent.modelId,
    modelName: parent.modelName,
    workflowName: render.workflowName || '',
    seed: render.seed ?? null,
    text: render.text,
  };
}

// Which chain run (and step) a take belongs to. Step 0 also carries the run's steps, so it can be resumed.
function chainRef(c) {
  if (!c || typeof c !== 'object' || !/^[\w-]{1,64}$/.test(c.runId || '')) return null;
  const step = Math.min(9, Math.max(0, Math.round(Number(c.step) || 0)));
  const ref = { runId: c.runId, step };
  if (step === 0 && 'into' in c) ref.into = typeof c.into === 'string' && /^[\w-]{1,64}$/.test(c.into) ? c.into : null; // its Library folder
  if (step === 0 && Array.isArray(c.steps) && c.steps.length > 1) ref.steps = c.steps.slice(0, 10).map((s, i) => store.normalizeStep(s, i));
  return ref;
}

// Everything was deleted while a prompt was being written: the pictures it held on to go too.
async function leftBehind(since, files) {
  if (store.timesErased() !== since) for (const f of files) if (f) await store.deleteImageIfUnused(f).catch(() => {});
}

async function generate(req, res) {
  const since = store.timesErased(); // (Delete everything may run while this is written: then it isn't kept)
  let body = await readBody(req);
  const settings = store.withKept(await store.getSettings(), body.kept);
  // ＋ Add a take: one more take for a saved set, from everything that set was made with (its words, picture,
  // look, line, dials), different from the takes it has.
  const set = body.entryId ? await store.getHistory(String(body.entryId)) : null;
  if (body.entryId && !set) throw store.httpError(404, 'That set is no longer in Saved prompts.');
  if (set?.manual) throw store.httpError(400, 'A prompt kept word for word has no Brain to write another take.');
  if (set) body = { ...set, llmModel: body.llmModel, variations: 1, image: undefined, manual: false, chain: undefined, batch: undefined, line: set.line ? { voice: set.line.voice?.id || set.line.voice, text: set.line.text } : undefined, images: set.images || [], imageSlots: set.imageSlots || [] };
  const model = await store.getModel(body.modelId || '');
  if (!model) throw store.httpError(400, 'Pick a target model first.');
  const params = pickParams(body, model, await store.listLooks());

  let imageFile = null;
  let imageDataUrl = null;
  if (body.image) {
    imageFile = await store.saveImage(body.image);
    imageDataUrl = body.image;
  } else if (body.imageFile) {
    imageFile = body.imageFile;
    imageDataUrl = await store.readImageDataUrl(imageFile);
  }
  // The other picture slots of step ③ (a second person, a place…): stored files, with what each slot is for.
  const { images, imageSlots, imageDataUrls } = await extraPictures(body, imageFile);
  if (!body.manual && usesPlaceAndPerson(model, imageSlots) && (!imageFile || !images[0])) throw store.httpError(400, 'Add both pictures first. Place is the setting and Person is who goes there.');
  if (imageSlots.length) params.imageSlots = imageSlots;
  const video = await motionVideo(body.video, model);
  const brainVideo = await videoForBrain(video);
  if (model.fixedPrompt && !imageDataUrl) throw store.httpError(400, `Add a picture in step 3: ${model.name} makes its video from it.`);
  if (!params.theme && !imageDataUrl && !video) throw store.httpError(400, 'Enter a theme, add an image, or both.');
  const source = imageDataUrl ? await resolveSource(body.source) : null;
  // (A model that keeps a person, or a clip that starts from their photo or from a picture of them.)
  const canKeep = model.characterSheet || model.kind === 'video' || model.task === 'edit';
  // (body.person null: you said nobody. Not there at all: an order that doesn't know about people, like a chain's next step.)
  const person = canKeep && imageFile && (await personIn(body, imageSlots, [imageFile, ...images], set?.person || null) || (body.person === undefined && !usesPlaceAndPerson(model, imageSlots) ? await personOf(body.source) : null));
  if (person) params.person = person;
  const chain = chainRef(body.chain);
  const batch = typeof body.batch === 'string' ? body.batch.trim().slice(0, 60) : ''; // the saved batch this run belongs to
  const story = storyRef(body.story); // the scene of a story it is for
  // The line is said last, when nothing else can be missing any more: in an ElevenLabs voice it costs credits.
  const sayLine = async () => { if (params.line) params.line = set?.line?.file ? set.line : await spokenLine(settings, params.line); }; // (the set's clip is kept)
  // One prompt for every model in a test: what a Brain wrote for the first one, word for word (no Brain is asked again).
  const written = model.fixedPrompt ? null : writtenBefore(body);
  // A Brain that can't see may write from the words alone (a model test asks for it): the picture goes to the workflow only.
  if (body.unseen === true && imageDataUrl) params.unseen = true;
  if (body.manual === true || model.fixedPrompt || written) { await sayLine(); return saveManual(res, { since, model, params, imageFile, images, video, source, chain, batch, story, written }); }

  const llm = keepThinking(await prepareLlm(settings, body.llmModel, Boolean(imageDataUrl) && !params.unseen), body.kept);
  if (llm.vision !== false) delete params.unseen; // (this one sees it)
  if (params.unseen && !params.theme) throw store.httpError(400, `"${llm.name}" can't see your picture. Type something in Your idea for it to write from.`);
  const shown = params.unseen ? null : imageDataUrl, shownExtras = params.unseen ? [] : imageDataUrls;
  await sayLine();
  if (llm.vision === false && brainVideo) brainVideo.sheetDataUrl = null; // a text-only Brain goes by the theme alone
  const seesImages = Boolean(shown || brainVideo?.sheetDataUrl);
  const llmModel = llm.id;
  const count = Math.min(BATCH_MAX, Math.max(1, Math.round(Number(body.variations) || 1)));
  const opts = sampling(settings, body.temperature ?? model.defaults.temperature, llm);

  const stream = await startStream(res, settings, llm, count, seesImages);
  const texts = [];
  const thoughts = [];
  const keeps = []; // per take: what the check against the theme found (null: not checked)
  const had = set ? set.variations.map(v => v.versions.at(-1).text) : []; // the set's takes: the new one differs from them
  const letGo = store.holdFiles([imageFile, ...images, video?.file, video?.sheet]); // a card sharing them may be deleted meanwhile
  let messages = null;
  try {
    if (model.characterSheet && shown && params.characterSheet === undefined) { // first, the person's traits from the image
      stream.send({ type: 'status', text: 'Writing the character sheet from your picture…' });
      // The person is the picture in the slot called so (a two-picture workflow: place + person), else the first.
      const personAt = imageSlots.findIndex(x => /person|character|who|face/i.test(x.label || ''));
      const raw = await writeText(settings, llm, { model: llmModel, messages: buildSheetMessages(personAt > 0 && imageDataUrls[personAt - 1] ? imageDataUrls[personAt - 1] : imageDataUrl), ...opts, temperature: 0.2 }, { signal: stream.signal, onStatus: text => stream.send({ type: 'status', text }) });
      llm.loaded = true;
      const sheet = cleanSheet(raw);
      if (sheet) {
        params.characterSheet = sheet;
        if (params.person) await people.change(params.person.id, { wrote: sheet }).catch(() => {}); // theirs from now on (one that is there stays)
        stream.send({ type: 'sheet', text: sheet });
      }
    }
    for (let index = 0; index < count; index++) {
      messages = await fitRequest(settings, llm, modelFor(model, settings), m => buildGenerateMessages(masterFor(settings), m, { ...params, sourcePrompt: source?.text, video: brainVideo, extraImages: shownExtras }, shown, { index: had.length + index, count: had.length + count, previous: [...had, ...texts] }), text => stream.send({ type: 'status', text }));
      if (setsStatus(settings)) stream.send({ type: 'status', text: setsStatus(settings) });
      const t0 = Date.now();
      const warm = llm.loaded !== false;
      const raw = await writeTake(settings, llm, { model: llmModel, messages, ...opts }, {
        signal: stream.signal,
        onReasoning: reasoning => { thoughts[index] = reasoning; },
        onUpdate: u => stream.send({ type: 'delta', index, text: u.text, thinking: u.thinking, reasoning: u.reasoning, reasoningChars: u.reasoningChars }),
        onStatus: text => stream.send({ type: 'status', text }),
      }, model, params);
      llm.loaded = true;
      const written = cleanPrompt(raw);
      if (!written) throw brainFailure('empty', EMPTY_HINT);
      await recordRun(llm, looksRefused(written) ? 'refused' : 'ok', t0, warm);
      const whole = imageDataUrl && params.characterSheet ? withSheet(written, params.characterSheet, model) : written; // no trait left out
      const kept = await keepTheme(settings, llm, { model, params: { ...params, extraImages: shownExtras }, imageDataUrl: shown, brainVideo, sourcePrompt: source?.text, text: whole, opts }, { signal: stream.signal, onStatus: text => stream.send({ type: 'status', text }) });
      const text = kept?.text || whole;
      texts.push(text);
      keeps.push(kept?.kept || null);
      stream.send({ type: 'done', index, text, ...(kept ? { kept: kept.kept } : {}) });
    }
  } catch (err) {
    explainOverflow(err, llm, messages);
    if (err.outcome) await recordRun(llm, err.outcome);
    if (err.name !== 'AbortError') stream.send({ type: 'error', message: err.message, index: texts.length, partial: err.partial ? cleanPrompt(err.partial) : '' });
  }

  try {
    const writing = { ...writingFor(opts, llm, settings, params, set, brainVideo), takes: count };
    const now = new Date().toISOString();
    const variations = texts.map((text, i) => ({ versions: [{ text, instruction: null, createdAt: now, llmModel, llmName: llm.name, writing, ...(thoughts[i] ? { reasoning: thoughts[i] } : {}), ...(keeps[i] ? { kept: keeps[i] } : {}) }] }));
    if (texts.length && set) {
      const entry = await store.updateHistory(set.id, e => { e.variations.push(...variations); });
      stream.send({ type: 'saved', entry });
    } else if (texts.length) {
      const entry = await store.addHistory({
        since,
        modelId: model.id,
        modelName: model.name,
        modelKind: model.kind,
        llmModel,
        llmName: llm.name,
        ...params,
        temperature: opts.temperature,
        imageFile,
        ...(images.length ? { images } : {}),
        ...(video ? { video } : {}),
        ...(source ? { source } : {}),
        ...(chain ? { chain } : {}),
        ...(batch ? { batch } : {}),
        ...(story ? { story } : {}),
        variations,
      });
      stream.send({ type: 'saved', entry });
    }
  } catch (err) {
    if (err.status !== 409) throw err; // (everything was deleted meanwhile: said in the window that waits for it)
    stream.send({ type: 'error', message: err.message });
  } finally {
    letGo();
    await leftBehind(since, [imageFile, ...images]);
  }
  stream.end();
}

// ✍️ Your own prompt: the theme is the take, word for word, and no Brain is asked. It streams like a written take,
// so the page shows and renders it the same way. A model with a fixed prompt (fixed) takes that one instead.
// written: takes a Brain wrote for another model (writtenBefore), kept as that Brain's.
async function saveManual(res, { since, model, params, imageFile, images = [], video, source, chain, batch, story, written = null }) {
  const texts = written ? written.texts : [model.fixedPrompt || params.theme];
  if (!texts[0]) throw store.httpError(400, 'Type or paste your prompt in step 2.');
  const by = written ? { llmModel: written.llmModel, llmName: written.llmName } : {};
  const stream = openStream(res);
  stream.send({ type: 'start', runId: stream.runId, count: texts.length, llmModel: by.llmModel || '', llmName: written ? by.llmName : model.fixedPrompt ? model.name : 'you' });
  const letGo = store.holdFiles([imageFile, ...images, video?.file, video?.sheet]);
  try {
    texts.forEach((text, index) => stream.send({ type: 'done', index, text }));
    const now = new Date().toISOString();
    const entry = await store.addHistory({
      since,
      modelId: model.id,
      modelName: model.name,
      modelKind: model.kind,
      ...(written ? { ...by, temperature: written.temperature, writtenFor: written.writtenFor } : { manual: true }),
      ...(model.fixedPrompt ? { fixed: true } : {}),
      ...params,
      imageFile,
      ...(images.length ? { images } : {}),
      ...(video ? { video } : {}),
      ...(source ? { source } : {}),
      ...(chain ? { chain } : {}),
      ...(batch ? { batch } : {}),
      ...(story ? { story } : {}),
      variations: texts.map(text => ({ versions: [{ text, instruction: null, createdAt: now, ...by }] })),
    });
    stream.send({ type: 'saved', entry });
  } catch (err) {
    if (err.status !== 409) throw err; // (everything was deleted meanwhile: said in the window that waits for it)
    stream.send({ type: 'error', message: err.message });
  } finally {
    letGo();
    await leftBehind(since, [imageFile, ...images]);
  }
  stream.end();
}

// The takes a Brain wrote for the first model of a test, sent along for the next one: { texts, llmModel, llmName,
// writtenFor: that first model's name }, with the imagination they were written with. null: none were sent.
function writtenBefore(body) {
  const w = body.written;
  if (!w || typeof w !== 'object') return null;
  const texts = (Array.isArray(w.texts) ? w.texts : []).filter(t => typeof t === 'string' && t.trim() && t.length <= 100000).slice(0, BATCH_MAX);
  if (!texts.length) throw store.httpError(400, 'There is no prompt to use for this model.');
  const word = (v, n) => String(v || '').trim().slice(0, n);
  const temperature = Number(body.temperature);
  return { texts, llmModel: word(w.llmModel, 300), llmName: word(w.llmName, 300), writtenFor: word(w.writtenFor, 200), temperature: Number.isFinite(temperature) ? temperature : 0 };
}

// "Make the new picture": a new take with the finished words of one picture, and one of its input pictures swapped for
// another version of the pose, sketch or scene it was drawn from. No Brain is asked, and the old take stays as it is.
async function changedTake({ historyId, renderId, slot, image, page, text, posed, size }) {
  if (typeof text === 'string' && text.length > 100000) throw store.httpError(400, 'Those words are too long. Make them shorter, then try again.');
  if (typeof text === 'string' && !text.trim()) throw store.httpError(400, 'Write some words for the new picture first.');
  return store.addHistoryFrom(String(historyId || ''), async (entry, { pageBehind, keep }) => {
    const variation = entry.variations.find(v => (v.renders || []).some(r => r.id === renderId));
    if (!variation) throw store.httpError(409, 'That picture is no longer in the Library, so it can’t be made again.');
    const files = [entry.imageFile || null, ...(entry.images || [])], render = variation.renders.find(r => r.id === renderId);
    const flow = await wf.getWorkflow(render.workflowId || '').catch(() => null);
    // (A workflow that takes words only would make the same picture again.)
    if (!Number.isInteger(slot) || !files[slot] || (flow && !(slot ? flow.mapping.images?.[slot] : flow.mapping.image))) throw store.httpError(400, 'That picture can’t be changed.');
    // Only now, with the old one still here, is the new picture kept.
    const file = await keep(image, page), next = file && await pageBehind(file);
    if (!next) throw store.httpError(409, 'It isn’t saved yet. Wait until the page says Saved, then try again.');
    const old = (await pageBehind(files[slot]))?.words;
    // What the old pose put in the words makes way for what the new one says, where it is still there word for word.
    const reworded = said => (old && said.includes(old) ? said.replaceAll(old, () => next.words || '').replace(/^[\s,]+|[\s,]+$/g, '').replace(/,(\s*,)+/g, ',') : said);
    // (posed: the person had the new pose's words put in already.)
    const written = typeof text !== 'string' ? reworded(render.text) : posed ? text.trim() : reworded(text.trim());
    if (!written) throw store.httpError(400, 'Write some words for the new picture first.');
    const made = variation.versions[render.versionIndex] || variation.versions.at(-1);
    files[slot] = file;
    const { id, createdAt, favorite, variations, chain, batch, source, imageFile, images, asMade, ...same } = entry;
    return {
      ...same,
      theme: entry.manual && !entry.fixed ? written : reworded(entry.theme || ''),
      ...(size && typeof size.aspectRatio === 'string' && typeof size.resolution === 'string' ? { aspectRatio: size.aspectRatio.slice(0, 20), resolution: size.resolution.slice(0, 40), ...(typeof size.duration === 'string' && size.duration ? { duration: size.duration.slice(0, 20) } : {}) } : {}),
      imageFile: files[0],
      ...(files.length > 1 ? { images: files.slice(1) } : {}),
      ...(source && slot ? { source } : {}), // (the render picture 1 was, unless picture 1 is the one swapped)
      changedFrom: { entryId: id, renderId },
      // What the old picture was made with, for Saved prompts to go by until this one has a render of its own.
      asMade: { workflowId: render.workflowId, loras: render.loras || [], ...(render.overrides ? { overrides: render.overrides } : {}), seed: render.seed ?? null, seedMode: 'fixed', count: 1, versionIndex: 0 },
      variations: [{ versions: [{ text: written, instruction: null, createdAt: new Date().toISOString(), ...(made?.llmModel ? { llmModel: made.llmModel, llmName: made.llmName, writing: made.writing } : {}) }] }],
    };
  });
}

async function refine(req, res) {
  const body = await readBody(req);
  const settings = store.withKept(await store.getSettings(), body.kept);
  const entry = await store.getHistory(body.historyId || '');
  if (!entry) throw store.httpError(404, 'That result is no longer in history.');
  body.index = store.takeAt(entry, body);
  const variation = entry.variations[body.index];
  if (!variation) throw store.httpError(400, 'Unknown variation.');
  const instruction = String(body.instruction || '').trim();
  if (!instruction) throw store.httpError(400, 'Describe what to change.');
  const model = await store.getModel(entry.modelId);
  if (!model) throw store.httpError(400, `The target model "${entry.modelName}" no longer exists.`);
  if (model.fixedPrompt) throw store.httpError(400, `${model.name} only works with the one prompt it was trained on, so there is nothing to change.`);

  // The user may refine an older version; a manual edit is only logged if the text differs from that one.
  const base = variation.versions[Number.isInteger(body.baseIndex) ? body.baseIndex : -1] || variation.versions.at(-1);
  const current = typeof body.currentText === 'string' && body.currentText.trim() ? body.currentText.trim() : base.text;
  const brainVideo = model.motionVideo ? await videoForBrain(entry.video) : null;
  const llm = keepThinking(await prepareLlm(settings, body.llmModel, Boolean(entry.imageFile) && !entry.unseen), body.kept);
  const unseen = Boolean(entry.unseen) && llm.vision === false; // (its first prompt was written without seeing the picture too)
  const imageDataUrl = entry.imageFile && !unseen ? await store.readImageDataUrl(entry.imageFile) : null;
  const extraImages = [];
  for (const f of unseen ? [] : entry.images || []) extraImages.push(f ? await store.readImageDataUrl(f).catch(() => null) : null);
  if (llm.vision === false && brainVideo) brainVideo.sheetDataUrl = null;
  const seesImages = Boolean(imageDataUrl || brainVideo?.sheetDataUrl);
  const llmModel = llm.id;
  const opts = sampling(settings, body.temperature ?? entry.temperature, llm);
  const params = { ...pickParams(entry, model, await store.listLooks()), imageSlots: entry.imageSlots, extraImages, ...(unseen ? { unseen } : {}) };

  const stream = await startStream(res, settings, llm, 1, seesImages);
  let messages = null;
  try {
    messages = await fitRequest(settings, llm, modelFor(model, settings), m => buildRefineMessages(masterFor(settings), m, { ...params, sourcePrompt: imageDataUrl ? entry.source?.text : '', video: brainVideo }, imageDataUrl, current, instruction), text => stream.send({ type: 'status', text }));
    const t0 = Date.now();
    let reasoning = '';
    const raw = await writeTake(settings, llm, { model: llmModel, messages, ...opts }, {
      signal: stream.signal,
      onReasoning: value => { reasoning = value; },
      onUpdate: u => stream.send({ type: 'delta', index: body.index, text: u.text, thinking: u.thinking, reasoning: u.reasoning, reasoningChars: u.reasoningChars }),
      onStatus: text => stream.send({ type: 'status', text }),
    }, model, params);
    const text = cleanPrompt(raw);
    if (!text) throw brainFailure('empty', EMPTY_HINT);
    await recordRun(llm, looksRefused(text) ? 'refused' : 'ok', t0, llm.loaded !== false);
    const kept = await keepTheme(settings, llm, { model, params, imageDataUrl, brainVideo, sourcePrompt: imageDataUrl ? entry.source?.text : '', text, instruction, manual: entry.manual === true, opts }, { signal: stream.signal, onStatus: t => stream.send({ type: 'status', text: t }) });
    const final = kept?.text || text;
    const now = new Date().toISOString();
    const saved = await store.updateHistory(entry.id, e => {
      const v = e.variations[store.takeAt(e, { take: variation.id ?? null, index: body.index })];
      if (current !== base.text) v.versions.push({ text: current, instruction: '(manual edit)', createdAt: now, llmModel: base.llmModel, llmName: base.llmName, writing: base.writing });
      v.versions.push({ text: final, instruction, createdAt: now, llmModel, llmName: llm.name, writing: writingFor(opts, llm, settings, params, entry, brainVideo), ...(reasoning ? { reasoning } : {}), ...(kept ? { kept: kept.kept } : {}) });
    });
    stream.send({ type: 'done', index: body.index, text: final, ...(kept ? { kept: kept.kept } : {}) });
    stream.send({ type: 'saved', entry: await store.withPresentFiles(saved) });
  } catch (err) {
    explainOverflow(err, llm, messages);
    if (err.outcome) await recordRun(llm, err.outcome);
    if (err.name !== 'AbortError') stream.send({ type: 'error', message: err.message });
  }
  stream.end();
}

async function draftGuide(req, res) {
  const body = await readBody(req);
  const docs = String(body.docs || '').trim();
  if (!docs) throw store.httpError(400, 'Paste some documentation or notes first.');
  const settings = await store.getSettings();
  const llm = await prepareLlm(settings, body.llmModel, false);
  const llmModel = llm.id;
  const stream = await startStream(res, settings, llm, 1, false);
  try {
    const messages = buildDraftGuideMessages(String(body.name || 'the model'), body.kind === 'video' ? 'video' : 'image', docs);
    const text = await writeText(settings, llm, { model: llmModel, messages, ...sampling(settings, 0.3, llm), max_tokens: Math.max(settings.maxTokens, 4096) }, {
      signal: stream.signal,
      onUpdate: u => stream.send({ type: 'delta', index: 0, text: u.text, thinking: u.thinking, reasoningChars: u.reasoningChars }),
      onStatus: text => stream.send({ type: 'status', text }),
    });
    if (!text) throw store.httpError(502, EMPTY_HINT);
    stream.send({ type: 'done', index: 0, text: text.replace(/^```(?:markdown|md)?\s*\n?|\n?```\s*$/g, '').trim() });
  } catch (err) {
    if (err.name !== 'AbortError') stream.send({ type: 'error', message: err.message });
  }
  stream.end();
}

// 🎲 Surprise me with a picture in: one idea for the theme box from what the picture shows and the look picked.
// The picture is only looked at, never stored (a stored one is read by its name).
async function surprise(req, res) {
  const body = await readBody(req);
  const settings = await store.getSettings();
  const model = await store.getModel(String(body.modelId || ''));
  if (!model) throw store.httpError(400, 'Pick a target model first.');
  const imageDataUrl = body.imageFile ? await store.readImageDataUrl(String(body.imageFile)) : /^data:image\/[\w.+-]+;base64,/.test(body.image || '') ? body.image : null;
  if (!imageDataUrl) throw store.httpError(400, 'Add a picture first.');
  let personDataUrl = null;
  if (usesPlaceAndPerson(model, body.imageSlots)) {
    const pictures = await extraPictures(body, imageDataUrl);
    personDataUrl = pictures.imageDataUrls[0];
    if (!personDataUrl) throw store.httpError(400, 'Add the Person photo for an idea from both pictures.');
  }
  const params = pickParams(body, model, await store.listLooks());
  const llm = await prepareLlm(settings, body.llmModel, true);
  const stream = await startStream(res, settings, llm, 1, true);
  try {
    const previous = (Array.isArray(body.previous) ? body.previous : []).map(t => String(t).trim().slice(0, 300)).filter(Boolean).slice(-5);
    const messages = buildSurpriseMessages({ model, role: params.imageRole, staging: Boolean(model.motionVideo), look: lookOf(params), theme: params.theme.slice(0, 300), previous, imageDataUrl, personDataUrl });
    const raw = await writeText(settings, llm, { model: llm.id, messages, ...sampling(settings, 1, llm) }, { signal: stream.signal, onStatus: text => stream.send({ type: 'status', text }) });
    const text = cleanSurprise(raw);
    if (!text) throw brainFailure('empty', EMPTY_HINT);
    stream.send({ type: 'done', index: 0, text });
  } catch (err) {
    if (err.name !== 'AbortError') stream.send({ type: 'error', message: err.message });
  }
  stream.end();
}

// 📖 A script, or an idea, made into scenes (public/story-plan.js). A long script goes in parts, each answer is checked, and one
// that can't be used is asked for once more; then its part comes straight from the script, for you to go on with.
const freshId = () => crypto.randomBytes(6).toString('hex');
async function storyScenes(req, res) {
  const body = await readBody(req), settings = await store.getSettings();
  const parts = partsOf(String(body.script || '').slice(0, 40000));
  if (!parts.length) throw store.httpError(400, 'Paste your script, or write what it is about.');
  const names = (list, keys) => (Array.isArray(list) ? list : []).slice(0, 30).filter(x => x && typeof x.id === 'string').map(x => Object.fromEntries(keys.map(k => [k, k === 'id' ? x.id.slice(0, 20) : x[k] ?? (['person', 'voice', 'still'].includes(k) ? null : '')])));
  let known = { title: '', look: String(body.look || '').slice(0, 300), cast: names(body.cast, ['id', 'name', 'looks', 'wears', 'person', 'voice']), places: names(body.places, ['id', 'name', 'looks', 'still']) };
  const llm = await prepareLlm(settings, body.llmModel, false), long = Math.min(3600, Math.max(0, Number(body.long) || 0));
  const stream = await startStream(res, settings, llm, parts.length, false), plain = [];
  try {
    for (const [i, part] of parts.entries()) {
      stream.send({ type: 'status', text: parts.length > 1 ? `Reading your script, part ${i + 1} of ${parts.length}…` : 'Making the scenes…' });
      let made = null, wrong = '';
      for (let turn = 0; turn < 2 && !made; turn++) {
        const raw = await writeText(settings, llm, { model: llm.id, messages: buildStoryMessages({ part, n: i + 1, total: parts.length, known, long, wrong }), ...sampling(settings, turn ? 0.2 : 0.5, llm), max_tokens: Math.max(settings.maxTokens, 6000) }, { signal: stream.signal, onStatus: text => stream.send({ type: 'status', text }) });
        llm.loaded = true;
        try { made = scenesFrom(jsonIn(raw), part.lines, known, freshId); } catch (err) { wrong = err.message; }
      }
      if (!made) { made = plainScenes(part, known, freshId); plain.push(i + 1); }
      known = { title: known.title || made.title, look: known.look || made.look, cast: made.cast, places: made.places };
      stream.send({ type: 'scenes', part: i + 1, parts: parts.length, ...known, scenes: made.scenes });
    }
    stream.send({ type: 'done', index: 0, text: '', plain });
  } catch (err) {
    if (err.name !== 'AbortError') stream.send({ type: 'error', message: err.message });
  }
  stream.end();
}

// What a story is having made (lib/story-work.js) goes through the same doors as what the pages ask for.
const inHouse = `http://${!HOST || HOST === '0.0.0.0' ? '127.0.0.1' : HOST === '::' ? '[::1]' : HOST.includes(':') ? `[${HOST}]` : HOST}:${PORT}`;
// (Not with fetch: that gives up on an answer that is silent for five minutes, and a render can wait longer for its turn.)
const ask = (where, body, signal) => new Promise((done, fail) => {
  const req = http.request(inHouse + where, { method: body ? 'POST' : 'GET', headers: { Origin: inHouse, 'Content-Type': 'application/json' }, signal }, res => {
    if (res.statusCode < 400) return done(res);
    let text = '';
    res.setEncoding('utf8').on('data', d => { text += d; }).on('error', fail).on('end', () => {
      let says = '';
      try { says = JSON.parse(text).error; } catch { /* not ours */ }
      fail(store.httpError(res.statusCode, says || `That didn't work (${res.statusCode}).`));
    });
  });
  req.on('error', fail);
  req.end(body ? JSON.stringify(body) : undefined);
});
async function events(res, each) {
  let rest = '';
  const text = new TextDecoder();
  for await (const bytes of res) {
    rest += text.decode(bytes, { stream: true });
    for (let at; (at = rest.indexOf('\n')) >= 0; rest = rest.slice(at + 1)) if (rest.slice(0, at).trim()) each(JSON.parse(rest.slice(0, at)));
  }
}
const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();
const callOff = id => () => { const run = runs.get(id); if (run) run.abort(); else calledOff.add(id); }; // (not on its way yet: it never starts)
const making = storyWork({
  file: store.STORY_WORK_FILE,
  say: async (line, signal, order) => sounds.lineFor(await store.getSettings(), line, { again: line.again === true, order, signal }),
  async write(order, signal, stage) {
    // What someone looks like is written once: the sheet they have by now, also when it was written for the scene before.
    const who = order.person?.id && order.characterSheet === undefined ? await people.get(order.person.id) : null;
    let entry = null, failed = '';
    await events(await ask('/api/generate', { ...order, ...(who?.sheet ? { characterSheet: who.sheet } : {}) }, signal), ev => {
      if (ev.type === 'status') stage(ev.text); else if (ev.type === 'error') failed = ev.message; else if (ev.type === 'saved') ({ entry } = ev);
    });
    if (!entry) throw new Error(failed || 'The Brain wrote nothing.');
    return entry;
  },
  // The story still has that scene, and it still says that line.
  async wanted({ story, scene, what, order }) {
    const s = (await store.getStories()).pages.find(p => p.id === story);
    if (!s || what === 'place') return Boolean(s?.places.some(p => p.id === scene));
    const x = s.scenes.find(one => one.id === scene), line = what === 'line' ? order.text : order.line?.text;
    return Boolean(x) && (!line || oneLine(line) === oneLine(x.says?.text));
  },
  async draw({ entry, what, flow, count, size, folder, runId }, signal, now) {
    let failed = '', other = 0; // other: pictures where a clip was asked for
    const there = async () => {
      const had = await store.getHistory(entry);
      if (!had) throw store.httpError(404, 'Its prompt was deleted meanwhile.');
      const all = had.variations.flatMap(v => v.renders || []), fit = what === 'clip' ? all.filter(r => r.files.some(f => f.kind === 'video')) : all;
      other = all.length - fit.length;
      return fit.length;
    };
    const follow = async id => {
      const stop = callOff(id);
      if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
      try {
        await events(await ask(`/api/renders/${id}/watch`, null, signal), ev => {
          if (ev.type === 'error') failed = ev.message;
          const job = renderJobs.get(id);
          if (job) now({ stage: job.now.stage, pct: job.now.pct });
        });
      } finally { signal.removeEventListener('abort', stop); }
    };
    // What ComfyUI was busy with when the app was closed is followed, not asked for a second time.
    for (let waited = 0; ; waited++) {
      const job = [...renderJobs.values()].find(j => j.historyId === entry && !j.done);
      if (job) await follow(job.runId);
      else if (!Object.values(await store.listRendering()).some(r => r.historyId === entry)) break;
      else if (waited > 200) throw new Error('ComfyUI may still be busy with this one from before. Look at Your renders, and try again in a moment.');
      else await new Promise(r => setTimeout(r, 300));
      signal.throwIfAborted();
    }
    const had = await there();
    if (had >= count) return had;
    failed = '';
    const off = callOff(runId);
    signal.addEventListener('abort', off, { once: true });
    try { (await ask('/api/render', { runId, historyId: entry, index: 0, workflowId: flow, count: count - had, folder, newSeed: true, ...(size ? { size } : {}) }, signal)).resume(); } finally { signal.removeEventListener('abort', off); }
    await follow(runId);
    const all = await there();
    if (!all && other && !signal.aborted) throw new Error(`“${(await wf.getWorkflow(flow))?.name || 'This workflow'}” saves a picture, not a video. Choose another model for clips under “The whole film”, or another workflow for this one on the Models page.`);
    if (failed && all < count && !signal.aborted) throw new Error(all ? `${all} of ${count} are ready. The next one: ${failed}` : failed);
    return all;
  },
});

// 🧾 A person's character sheet, written from their main photo by a Brain that sees pictures. It is sent back to be read
// and kept (or not); nothing is written over here.
async function personSheet(id, req, res) {
  const body = await readBody(req), settings = await store.getSettings();
  if (!await people.get(id)) throw store.httpError(404, 'This person is no longer here.');
  if (!/^data:image\/(?:jpeg|png|webp);base64,/.test(body.image || '')) throw store.httpError(400, 'Their photo is missing.'); // (sent along at a size a Brain takes)
  const llm = await prepareLlm(settings, body.llmModel, true);
  const stream = await startStream(res, settings, llm, 1, true);
  try {
    const messages = buildSheetMessages(body.image);
    const raw = await writeText(settings, llm, { model: llm.id, messages, ...sampling(settings, 0.2, llm) }, { signal: stream.signal, onStatus: text => stream.send({ type: 'status', text }) });
    const text = cleanSheet(raw);
    if (!text) throw brainFailure('empty', EMPTY_HINT);
    stream.send({ type: 'done', index: 0, text });
  } catch (err) {
    if (err.name !== 'AbortError') stream.send({ type: 'error', message: err.message });
  }
  stream.end();
}

// ---------- assistant ----------

// One turn of the assistant: the LLM answers, or asks for tools (which the page runs, then sends back).
async function assistantChat(req, res) {
  const body = await readBody(req);
  const settings = await store.getSettings();
  let chat = assistant.cleanMessages(body.messages);
  // Looking at images needs a 👁 Brain. Pictures from earlier in the chat don't stop one that can't see: it's told
  // they were there.
  const llm = await prepareLlm(settings, body.llmModel, assistant.hasImages(assistant.sinceRequest(chat)));
  if (llm.vision === false) chat = assistant.withoutPictures(chat);
  const plan = assistant.cleanPlan(body.plan); // its to-do list for the task in hand, pinned into the instructions
  const system = assistant.systemPrompt(body.state, { rendersDir: folders.tidy(store.RENDERS_DIR), computer: settings.assistantComputer, plan });
  const tools = assistant.cleanTools(body.tools);
  const stream = openStream(res);
  stream.send({ type: 'start', runId: stream.runId, llmName: llm.name });
  try {
    const maxTokens = Math.max(settings.maxTokens, 2048);
    // Its instructions and tools alone are about 14,000 tokens: in the room a Brain usually gets (16,384) there is
    // next to none left for the chat and the answer. So it's loaded with what this turn needs.
    const need = estimateTokens([{ content: system }, { content: JSON.stringify(tools) }, ...chat, ...chat.filter(m => m.tool_calls).map(m => ({ content: JSON.stringify(m.tool_calls) }))]) + brainPromptTokens(llm) + Math.min(maxTokens, 4096);
    await loadBrain(settings, llm, stream, { need });
    // inWriting: the tools described in the instructions (see assistant.toolsText) instead of sent as tools.
    const ask = inWriting => complete(settings, llm, {
      model: llm.id,
      messages: inWriting
        ? [{ role: 'system', content: `${system}\n\n${assistant.toolsText(tools)}` }, ...assistant.textToolChat(chat)]
        : [{ role: 'system', content: system }, ...chat],
      ...(tools.length && !inWriting ? { tools, tool_choice: 'auto' } : {}),
      ...sampling(settings, 0.3, llm),
      // With a plan to follow, a thinking Brain thinks a little per step, not a lot.
      ...(plan?.steps.some(st => !st.done) && ['medium', 'high'].includes(llm.thinking) ? { reasoning_effort: 'low' } : {}),
      max_tokens: maxTokens,
    }, {
      signal: stream.signal,
      onUpdate: u => stream.send({ type: 'delta', text: assistant.shownText(u.text), thinking: u.thinking }),
      onStatus: text => stream.send({ type: 'status', text }),
    });
    let out;
    // A Brain whose template failed with tools gets them in writing straight away from then on (asked the other way
    // again after 30 days, in case LM Studio or the model was updated), instead of failing first every turn.
    const noted = (await store.getBrainNotes())[llm.id]?.toolsInWriting;
    const inWritingFirst = tools.length > 0 && !llm.cloud && Date.now() - Date.parse(noted || 0) < 30 * 864e5;
    try {
      out = await ask(inWritingFirst);
    } catch (err) {
      // LM Studio couldn't fit the tools into this Brain's chat template (it fails in a moment, before any answer).
      if (!tools.length || llm.cloud || !assistant.templateFailed(err)) throw err;
      if (inWritingFirst) throw store.httpError(502, `${llm.name} can't chat here: LM Studio can't put a conversation into the form this model expects. Pick another Brain in the top bar.`);
      out = await ask(true).catch(e => {
        throw assistant.templateFailed(e) ? store.httpError(502, `${llm.name} can't chat here: LM Studio can't put a conversation into the form this model expects. Pick another Brain in the top bar.`) : e;
      });
      await store.noteBrain(llm.id, { toolsInWriting: new Date().toISOString() }).catch(() => {});
    }
    const read = out.toolCalls.length ? out : assistant.fallbackToolCalls(out.text);
    const { toolCalls } = read;
    // The answer ended in the middle of a step (out of room): what was written of it isn't shown as if it were text.
    const text = read.cutOff && !toolCalls.length ? [read.text, '(I ran out of room in the middle of a step, so that step wasn\'t done. Say "go on" and I\'ll do it, or raise Max tokens in Settings so I have more room.)'].filter(Boolean).join('\n\n') : read.text;
    if (!text && !toolCalls.length) {
      throw store.httpError(502, out.finishReason === 'length'
        ? outOfRoom(llm, maxTokens, out.reasoningChars)
        : 'The Brain sent back an empty answer. Try again, or pick a bigger Brain in the top bar.');
    }
    stream.send({ type: 'done', text, toolCalls });
  } catch (err) {
    if (err.name !== 'AbortError') stream.send({ type: 'error', message: err.message });
  }
  stream.end();
}

// The earlier part of a long chat, folded into a progress note by the Brain (the page replaces those messages with
// it). Text only, short; the page falls back to a list of the steps' summaries when this fails.
async function assistantFold(req, res) {
  const body = await readBody(req);
  const settings = await store.getSettings();
  const chat = assistant.cleanMessages(body.messages);
  const llm = await prepareLlm(settings, body.llmModel, false);
  const messages = assistant.foldMessages(chat, assistant.cleanPlan(body.plan));
  const opts = { ...sampling(settings, 0.2, llm), max_tokens: llm.thinking === 'off' ? 700 : 1800 };
  const out = await complete(settings, llm, { model: llm.id, messages, ...opts }, {}).catch(() => ({ text: '' }));
  sendJson(res, 200, { note: String(out.text || '').trim().slice(0, 2400) });
}

// ---------- services (Settings → Services) ----------

const comfyUp = settings => comfy.status(settings.comfyUrl).then(() => true, () => false);

async function comfyState(base, processLookup) {
  try {
    return await comfy.status(base);
  } catch (err) {
    const local = services.isLocalUrl(base);
    const age = local ? await services.comfyAgeMs() : null;
    const proc = local && age === null && await (processLookup ?? services.comfyProcess(base));
    const answered = 'comfy' in err; // an HTTP error from /system_stats, including a failed GPU check
    const starting = !answered && age !== null && age < 60000;
    const unhealthy = !starting && (answered || Boolean(proc) || age !== null);
    const canRestart = local && (age !== null || Boolean(proc));
    let error = err.message;
    if (unhealthy) error = canRestart ? 'ComfyUI is open but could not report that it is ready to render. Try Restart ComfyUI.' : 'ComfyUI could not report that it is ready to render. Check it on the computer where it runs.';
    return { ok: false, starting, unhealthy, canRestart, error };
  }
}

let comfyUpdating = false;
// A failed health check can still come from a live server. Wait for it to go away before restarting.
const comfyPresent = settings => comfy.status(settings.comfyUrl).then(() => true, err => 'comfy' in err || err.timedOut);

// What's running, and whether each can be started or stopped from here. Seeing ComfyUI run also teaches the app
// how you start it (folder, Python, options), so its Start button does the same.
async function servicesStatus() {
  const settings = await store.getSettings();
  const procTask = services.comfyProcess(settings.comfyUrl);
  const [llms, comfyStatus, proc, app, onService, lmsInstalled, ffmpeg, second] = await Promise.all([
    listLlms(settings.lmStudioUrl).catch(() => null),
    comfyState(settings.comfyUrl, procTask),
    procTask,
    autostart.status(),
    services.underService(),
    firstSetup.lmsReady(),
    ffmpegSetup.status(),
    secondCard.status(settings).catch(() => null),
  ]);
  if (proc?.dir) {
    const learned = { dir: proc.dir, python: proc.python, pre: proc.pre, args: proc.args };
    if (JSON.stringify(learned) !== JSON.stringify(settings.comfyLaunch)) Object.assign(settings, await store.updateSettings({ comfyLaunch: learned }));
  }
  const launch = await services.comfyLaunch(settings);
  if (launch.dir && !(await services.isComfyDir(launch.dir))) launch.dir = null; // a folder that isn't ComfyUI's (yet) counts as not found
  return {
    app: { service: onService, autostart: app.autostart, supported: app.supported },
    lms: {
      running: Boolean(llms),
      loaded: llms ? llms.filter(m => m.loaded).length : 0,
      local: services.isLocalUrl(settings.lmStudioUrl),
      installed: lmsInstalled, // its lms tool is on this computer (the set-up puts it there)
      vision: llms ? llms.some(m => m.vision) : null, // a Brain that can see is there
      setup: firstSetup.currentLms(), // LM Studio's set-up, while it runs (or how it ended)
    },
    comfy: {
      running: comfyStatus.ok,
      updating: comfyUpdating,
      starting: Boolean(comfyStatus.starting),
      unhealthy: Boolean(comfyStatus.unhealthy),
      canRestart: Boolean(comfyStatus.canRestart),
      error: comfyStatus.error,
      gpu: comfyStatus?.gpu || '',
      local: services.isLocalUrl(settings.comfyUrl),
      autostart: settings.comfyAutostart,
      launch: launch.dir ? { dir: launch.dir, command: [launch.python, ...launch.pre, 'main.py', ...launch.args].join(' '), from: launch.from } : null,
      setup: comfySetup.current(), // the one-click set-up, while it runs (or how it ended)
      version: comfyStatus?.version || '',
      updatable: services.isLocalUrl(settings.comfyUrl) && (await comfySetup.updatable(launch.dir)), // one Prompt Maker set up: ⬆ Update ComfyUI
    },
    second, // a second computer's graphics card, or null where none is set up
    ffmpeg: { ok: ffmpeg.ok, via: ffmpeg.via, version: ffmpeg.version, supported: ffmpeg.supported, setup: ffmpeg.job }, // the video tools, and their set-up while it runs
  };
}

// ---------- Brains ----------

// What the app knows about a Brain beyond LM Studio's facts (see store.getBrainNotes).
const brainView = (n = {}) => ({ contextLength: n.contextLength || null, systemPrompt: n.systemPrompt || '', memoryReleasedAt: n.memoryReleasedAt || null, rating: n.rating || 0, note: n.note || '', hiddenInPicker: n.hiddenInPicker === true, keptFor: Array.isArray(n.keptFor) ? n.keptFor : [], thinking: n.thinking || null, thinkOff: n.thinkOff || null, stats: n.stats || null, check: n.check || null });

// Quick check: a short test of one Brain on this machine. It writes an image prompt and a video prompt, and looks
// at a test image if it's a vision model. It uses the Brain's own Thinking level, so the times match Create.
async function checkBrain(req, res) {
  const body = await readBody(req);
  const settings = await store.getSettings();
  const llm = await prepareLlm(settings, String(body.id || ''), false);
  const models = await store.listModels();
  const target = (id, kind) => models.find(x => x.id === id) || models.find(x => x.kind === kind);
  const targets = [target('krea2-raw', 'image'), target('ltx-2-3', 'video')].filter(Boolean);
  const stream = openStream(res);
  stream.send({ type: 'start', runId: stream.runId });
  const status = text => stream.send({ type: 'status', text });
  const check = { at: new Date().toISOString() };
  try {
    const loadSeconds = await loadBrain(settings, llm, stream);
    if (loadSeconds != null) check.loadSeconds = loadSeconds;
    for (const model of targets) {
      status(`Writing ${model.kind === 'video' ? 'a video' : 'an image'} prompt for ${model.name}…`);
      check[model.kind] = await checkPrompt(settings, llm, model, stream.signal, status);
    }
    if (llm.vision !== false) {
      status('Looking at a test image…');
      check.vision = await checkVision(settings, llm, stream.signal, status);
    }
    await store.noteBrain(llm.id, { check });
    stream.send({ type: 'done', check });
  } catch (err) {
    if (err.name !== 'AbortError') stream.send({ type: 'error', message: err.message });
  }
  stream.end();
}

async function checkPrompt(settings, llm, model, signal, onStatus) {
  const params = pickParams({ theme: CHECK_THEMES[model.kind], length: 'medium' }, model);
  const messages = buildGenerateMessages(masterFor(settings), modelFor(model, settings), params, null, { index: 0, count: 1, previous: [] });
  const target = model.lengthGuide?.medium || null;
  const t0 = Date.now();
  try {
    let limited = false;
    const raw = await writeTake(settings, llm, { model: llm.id, messages, ...sampling(settings, model.defaults.temperature, llm) }, { signal, onStatus, onLimit: () => { limited = true; } }, model, params);
    const text = cleanPrompt(raw);
    const words = countWords(text);
    const range = wordRange(target);
    const refused = looksRefused(text);
    return {
      model: model.name,
      seconds: secondsSince(t0),
      ok: Boolean(text) && !refused,
      refused,
      words,
      target,
      limited,
      inRange: range ? !limited && words >= range[0] * 0.8 && words <= range[1] * 1.25 : null,
      tidy: text === raw.trim(), // no preamble, quotes or code fences to strip
      sample: text.slice(0, 600),
    };
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    return { model: model.name, seconds: secondsSince(t0), ok: false, error: err.message };
  }
}

// Shows the Brain an image that is half red, half blue, and asks for the two colors.
async function checkVision(settings, llm, signal, onStatus) {
  const messages = [
    { role: 'system', content: 'You describe images in as few words as possible.' },
    { role: 'user', content: [{ type: 'image_url', image_url: { url: testImageDataUrl() } }, { type: 'text', text: 'Which two colors fill this image? Answer with just the two color names.' }] },
  ];
  const t0 = Date.now();
  try {
    const out = await complete(settings, llm, { model: llm.id, messages, ...sampling(settings, 0.2, llm) }, { signal, onStatus });
    const answer = out.text.trim();
    return { seconds: secondsSince(t0), ok: /\bred\b/i.test(answer) && /\bblue\b/i.test(answer), answer: answer.slice(0, 120) };
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    return { seconds: secondsSince(t0), ok: false, error: err.message };
  }
}

// ---------- ComfyUI workflows & renders ----------

// Starter workflows: the ones that come with the app (workflows/<model id>/*.json, read-only), ready to add in one
// click. They are in Prompt Maker's own export format, carry no prompt text, and name a download link per model file.
const STARTERS_DIR = path.join(import.meta.dirname, 'workflows');
const starterFile = key => (/^[\w-]+\/[\w-]+\.json$/.test(key) ? path.join(STARTERS_DIR, key) : null);
async function starterWorkflows(modelId) {
  const dir = String(modelId || '').replace(/[^\w-]/g, '');
  if (!dir) return [];
  const files = (await fs.readdir(path.join(STARTERS_DIR, dir)).catch(() => [])).filter(f => /^[\w-]+\.json$/.test(f)).sort();
  const out = [];
  for (const f of files) {
    const json = await fs.readFile(path.join(STARTERS_DIR, dir, f), 'utf8').then(JSON.parse).catch(() => null);
    if (json?.format === wf.EXPORT_FORMAT) out.push({ key: `${dir}/${f}`, title: String(json.name || f.replace(/\.json$/, '')), note: String(json.note || '') });
  }
  return out;
}

// Every starter workflow a model ships with is added by itself (one by one, so a starter that comes with an update
// arrives too), so a new person can render right away. Each is added once: delete it and it stays gone (＋ Add workflow
// brings it back). starters.json remembers the keys added per model (an older file holds one key as a string).
const STARTERS_ADDED = path.join(store.DATA_DIR, 'starters.json');
const startersAdded = () => fs.readFile(STARTERS_ADDED, 'utf8').then(JSON.parse).catch(() => ({}));
const addedKeys = v => (Array.isArray(v) ? v : v ? [v] : []);
let addingStarters = null;
const triedUpdate = new Set();
function addStarters() {
  addingStarters ??= (async () => {
    const added = await startersAdded();
    const flows = await wf.listWorkflows();
    let changed = false;
    for (const modelId of await fs.readdir(STARTERS_DIR).catch(() => [])) {
      if (!(await store.getModel(modelId))) continue;
      const have = addedKeys(added[modelId]);
      // Before 1.40.0 only the first starter was added and recorded as "test"/its key: those models' other starters come now.
      for (const starter of await starterWorkflows(modelId)) {
        if (have.includes(starter.key) || flows.some(f => f.modelId === modelId && f.source === `starter:${starter.key}`)) continue;
        try {
          const p = await prepareWorkflow({ starter: starter.key });
          await wf.saveWorkflow({ modelId, name: p.name, source: p.source, prompt: p.prompt, mapping: p.mapping, options: p.options, models: p.models });
        } catch (err) {
          console.warn(`Couldn't add the starter workflow ${starter.key}: ${err.message}`);
          continue;
        }
        have.push(starter.key);
        added[modelId] = have;
        changed = true;
      }
    }
    if (changed) await fs.writeFile(STARTERS_ADDED, JSON.stringify(added, null, 2) + '\n');
    // A starter that now takes more pictures (MiniMax H3 Image Edit: 3 → 16) updates the copy you have, keeping your
    // settings and LoRAs. One that got a clearer name (Dirty-Moss · 8-bit → V2 8-bit, after the file it loads) gives
    // it to the copy you have, unless you named yours yourself.
    for (const flow of flows.filter(f => f.source?.startsWith('starter:') && !triedUpdate.has(f.id))) {
      triedUpdate.add(flow.id); // (once a run: a failed update isn't tried at every look)
      const shipped = await fs.readFile(starterFile(flow.source.slice('starter:'.length)) || '', 'utf8').then(JSON.parse).catch(() => null);
      if (shipped?.name && addedKeys(shipped.was).includes(flow.name) && !flows.some(f => f.modelId === flow.modelId && f.name === shipped.name)) {
        const mine = await wf.getWorkflow(flow.id).catch(() => null);
        if (mine) await wf.saveWorkflow({ name: shipped.name }, mine).then(() => { flow.name = shipped.name; }, err => console.warn(`Couldn't rename the starter workflow ${flow.name}: ${err.message}`));
      }
      // The list has a slot count, but no mappings or seed options. Only refresh
      // when the starter gained inputs, and carry settings from the full workflow.
      if ((shipped?.mapping?.images?.length || 0) <= flow.maps.images) continue;
      const current = await wf.getWorkflow(flow.id);
      if (current) await refreshWorkflow(current, {}).catch(err => console.warn(`Couldn't update the starter workflow ${flow.name}: ${err.message}`));
    }
  })().finally(() => { addingStarters = null; });
  return addingStarters;
}
// A model deleted (or reset to the shipped one) takes its workflows with it, so its starter comes back.
async function forgetStarter(modelId) {
  const added = await startersAdded();
  if (!(modelId in added)) return;
  delete added[modelId];
  await fs.writeFile(STARTERS_ADDED, JSON.stringify(added, null, 2) + '\n');
}

// Turns an uploaded or ComfyUI-saved workflow into an API prompt plus a suggested input mapping.
async function prepareWorkflow(body) {
  const settings = await store.getSettings();
  let json = body.json;
  let name = String(body.name || '').replace(/\.json$/i, '');
  let source = 'upload';
  let sourceModified = null;
  if (body.comfyPath) {
    const listed = (await comfy.savedWorkflows(settings.comfyUrl)).find(f => f.path === body.comfyPath);
    if (!listed) throw store.httpError(404, `“${body.comfyPath}” isn't in ComfyUI's saved workflows anymore. Was it renamed or deleted?`);
    json = await comfy.readSavedWorkflow(settings.comfyUrl, body.comfyPath);
    name = body.comfyPath.split('/').pop().replace(/\.json$/i, '');
    source = `comfyui:${body.comfyPath}`;
    sourceModified = Number(listed.modified) || null;
  } else if (body.template) {
    json = await comfy.readTemplate(settings.comfyUrl, String(body.template));
    name = String(body.templateTitle || body.template).trim().slice(0, 120);
    source = `comfytemplate:${body.template}`;
  } else if (body.starter) {
    const file = starterFile(String(body.starter));
    json = file && await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null);
    if (!json) throw store.httpError(404, 'That starter workflow isn\'t in this version of Prompt Maker.');
    source = `starter:${body.starter}`;
  }
  if (!json || typeof json !== 'object') throw store.httpError(400, 'That file is not valid JSON.');
  let preset = null;
  if (json.format === wf.EXPORT_FORMAT) {
    preset = json;
    name = json.name || name;
    json = json.prompt;
  }
  let prompt;
  const info = await comfy.objectInfo(settings.comfyUrl).catch(() => null);
  const links = preset ? models.sanitizeLinks(preset.models) : models.modelLinks(json);
  if (isApiWorkflow(json)) {
    prompt = json;
  } else if (isUiWorkflow(json)) {
    if (!info) throw store.httpError(400, 'ComfyUI needs to be running to read this workflow (it is in editor format). Start ComfyUI and try again, or export it with Workflow → Export (API).');
    try {
      prompt = pruneToOutputs(convertUiWorkflow(json, info), info);
    } catch (err) {
      if (err instanceof ConvertError) throw store.httpError(400, err.message);
      throw err;
    }
  } else {
    throw store.httpError(400, 'This doesn\'t look like a ComfyUI workflow. In ComfyUI use Workflow → Save, or Workflow → Export (API).');
  }
  const fixed = wf.repair(prompt);
  if (fixed.length && info) prompt = pruneToOutputs(prompt, info);
  const analysis = wf.analyze(prompt, info);
  const { missing } = models.checkModels(prompt, info, links);
  return {
    name: name || 'Workflow',
    source,
    sourceModified,
    prompt,
    models: links,
    missing,
    mapping: preset?.mapping || analysis.mapping,
    options: preset?.options || analysis.options,
    candidates: analysis.candidates,
    warnings: [...fixed, ...analysis.warnings, ...(missing.length ? [models.describeMissing(missing, { files: true })] : [])],
    producesVideo: analysis.producesVideo,
    nodes: Object.keys(prompt).length,
  };
}

// A dropped picture's or video's recipe (read from the file in the browser, see lib/recipe.js), with the workflow of
// yours it matches and whether ComfyUI has each LoRA. current: the workflow in use now (it wins a tie).
async function readRecipe(body) {
  const settings = await store.getSettings();
  const info = await comfy.objectInfo(settings.comfyUrl).catch(() => null);
  let graph = body.prompt && isApiWorkflow(body.prompt) ? body.prompt : null;
  if (!graph && body.workflow && isUiWorkflow(body.workflow)) {
    if (!info) throw store.httpError(400, 'This file keeps its recipe as a ComfyUI workflow, which ComfyUI needs to be running to read. Start ComfyUI and drop it again.');
    try { graph = pruneToOutputs(convertUiWorkflow(body.workflow, info), info); } catch { graph = null; }
  }
  const r = graph ? recipe.fromGraph(graph, info) : typeof body.parameters === 'string' && body.parameters.trim() ? recipe.fromParameters(body.parameters) : null;
  // (Only the model's name, as Prompt Maker's own renders keep it, isn't a recipe: nothing to make it again with.)
  if (!r || (!r.prompt.trim() && !r.loras.length)) throw store.httpError(422, 'There\'s no recipe in this file that Prompt Maker can read.');
  const all = (await Promise.all((await wf.listWorkflows()).map(w => wf.getWorkflow(w.id)))).filter(Boolean);
  const match = recipe.matchWorkflow(r, all, typeof body.current === 'string' ? body.current : null);
  const model = match && await store.getModel(match.workflow.modelId).catch(() => null);
  const pose = match?.same && r.model && poseChoice(match.workflow, r.model.split('/').pop());
  const have = info ? await comfy.loraList(settings.comfyUrl).catch(() => null) : null;
  const loras = r.loras.map(l => {
    const found = recipe.findLora(l.name, have);
    return { name: found || l.name, strength: l.strength, ...(match?.same && l.key ? { key: l.key } : {}), have: found === undefined ? null : Boolean(found) };
  });
  return {
    from: r.from,
    prompt: r.prompt,
    model: r.model ? r.model.split('/').pop() : null,
    loras,
    seed: r.seed,
    size: r.size,
    aspect: r.aspect,
    seconds: r.seconds,
    settings: r.settings,
    takesPicture: r.takesPicture,
    // The picture it started from, when it was one of yours and is still in the data folder.
    picture: await (async () => {
      const own = r.pictures[0]?.startsWith('prompt-maker_') ? r.pictures[0].slice('prompt-maker_'.length) : null;
      if (!own || !/^[\w-]+(\.[\w-]+)*$/.test(own)) return null;
      return fs.access(path.join(store.IMAGES_DIR, own)).then(() => own, () => null);
    })(),
    video: r.video,
    match: match && model ? {
      workflowId: match.workflow.id,
      workflowName: match.workflow.name,
      modelId: model.id,
      modelName: model.name,
      same: match.same,
      overrides: { ...recipe.settingsFor(r, match.workflow, match.same), ...(pose ? { [POSE_KEY]: pose.model.name } : {}) },
    } : null,
  };
}

// Pulls in a newer version of a workflow: from ComfyUI (if it came from there) or from a file you pick.
async function refreshWorkflow(existing, body) {
  const fromComfy = existing.source.startsWith('comfyui:');
  const template = existing.source.startsWith('comfytemplate:') ? existing.source.slice('comfytemplate:'.length) : '';
  const starter = existing.source.startsWith('starter:') ? existing.source.slice('starter:'.length) : '';
  if (!body.json && !fromComfy && !template && !starter) throw store.httpError(400, 'This workflow was uploaded from a file. Pick the new version of the file to update it.');
  const fresh = await prepareWorkflow(body.json ? { json: body.json, name: existing.name } : starter ? { starter } : template ? { template, templateTitle: existing.name } : { comfyPath: existing.source.slice('comfyui:'.length) });
  const { mapping, overrides, loras, lost, changes } = wf.carryOver(existing, fresh.prompt, fresh.mapping);
  if (!mapping.prompt.length) throw store.httpError(400, 'The new version has no text input for the prompt, so it can\'t be used for rendering.');
  const saved = await wf.saveWorkflow({ prompt: fresh.prompt, mapping, overrides, loras, models: fresh.models, sourceModified: fresh.sourceModified, ...(body.json ? { source: 'upload' } : {}) }, existing);
  return { ...saved, candidates: fresh.candidates, warnings: fresh.warnings, producesVideo: fresh.producesVideo, lost, changes };
}

const IMAGE_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

// The names an entry's input image gets in ComfyUI's input folder (its render original, or the copy the LLM saw).
const uploadNames = e => [e.source?.file, e.imageFile, ...(e.images || []), e.video?.file, e.line?.file].filter(Boolean).map(name => `prompt-maker_${name}`);
const VIDEO_MIME = Object.fromEntries(Object.entries(store.VIDEO_TYPES).map(([mime, ext]) => [ext, mime]));
// And the names its renders got when a take was made from one of them (animating a still uploads the still).
const renderUploads = renders => renders.flatMap(r => (r.files || []).map(f => `prompt-maker_${f.file}`));

// Size and checksum of each of these renders' files as ComfyUI saved them, to find ComfyUI's own copies: noted when
// the render was kept, else read before it's deleted.
async function fingerprint(f) {
  if (f.original) return f.original;
  const buf = await fs.readFile(path.join(store.RENDERS_DIR, f.file)).catch(() => null);
  return buf && comfy.fingerprint(buf);
}
async function fingerprints(renders) {
  const out = [];
  for (const f of renders.filter(r => !r.own).flatMap(r => r.files || [])) { // (own: a picture you brought in. The same file in ComfyUI's folder is yours, and stays)
    const fp = await fingerprint(f);
    if (fp) out.push(fp);
  }
  return out;
}

// Drops copies with the same content as a render an entry still has (the same seed and prompt rendered twice):
// ComfyUI's file of that content may be that entry's.
async function notShared(copies, rest) {
  const sizes = new Set(copies.map(c => c.size));
  const shared = new Set();
  for (const f of rest.flatMap(e => e.variations.flatMap(v => (v.renders || []).flatMap(r => r.files || [])))) {
    if (f.original) {
      if (sizes.has(f.original.size)) shared.add(f.original.sha1);
      continue;
    }
    const file = path.join(store.RENDERS_DIR, f.file);
    if (!sizes.has((await fs.stat(file).catch(() => null))?.size)) continue;
    const buf = await fs.readFile(file).catch(() => null);
    if (buf) shared.add(comfy.fingerprint(buf).sha1);
  }
  return copies.filter(c => !shared.has(c.sha1));
}

// Removes what ComfyUI keeps of deleted renders or takes: their jobs (found by id or prompt text), the files those
// jobs saved, ComfyUI's copies of the renders (found by content), and uploaded input images no entry left uses.
// Returns a note if some of it may be out of reach, else null.
async function forgetInComfy(settings, { promptIds = [], texts = [], copies = [], inputs = [], rest = [] }) {
  const base = settings.comfyUrl;
  const refs = inputs.map(filename => ({ type: 'input', subfolder: '', filename }));
  if (promptIds.some(Boolean) || texts.length) {
    // Not running: its history (kept in memory) is already gone, and its folders are still found below.
    refs.push(...await comfy.forgetJobs(base, { promptIds, texts }).catch(err => (console.warn(`ComfyUI: ${err.message}`), [])));
  }
  const keep = new Set(rest.flatMap(uploadNames));
  const wanted = refs.filter(r => !(r.type === 'input' && keep.has(r.filename)));
  const twins = copies.length ? await notShared(copies, rest) : [];
  const sets = await comfyFolders(settings);
  for (const dirs of sets) await comfy.removeFiles(dirs, wanted, twins).catch(err => console.warn(`Couldn't remove ComfyUI's copies: ${err.message}`));
  if (copies.length && !sets[0].output && !settings.comfyCleanup) return "ComfyUI's output folder wasn't found, so its own copies of the renders may still be there. Set the folder in Settings → ComfyUI, or delete them there.";
  return null;
}

// 📁 Save to… never writes into ComfyUI's own folders: a delete in the Library clears ComfyUI's copies there by
// what is in the file, so a copy saved there would go with its original. (Looked up at most every 3 seconds, and again after Settings change.)
let comfyKeeps = { at: 0, dirs: [] };
saveTo.avoid(async () => {
  if (Date.now() - comfyKeeps.at > 3000) {
    const settings = await store.getSettings();
    const sets = await comfyFolders(settings).catch(() => []);
    // Also the folders ComfyUI WOULD use when Prompt Maker next starts it: the startup options saved in Settings
    // (they may name another output folder) and a ComfyUI found in a usual place, while it isn't running.
    const launch = await services.comfyLaunch(settings).catch(() => ({ dir: null, args: [] }));
    sets.push(await comfy.folders(settings.comfyUrl, { output: settings.comfyOutputDir, roots: [settings.comfyDir, settings.comfyLaunch?.dir, launch.dir], args: launch.args || [] }).catch(() => ({})));
    // And the folders those options name even when they don't exist yet (one made with "New folder here" would
    // become ComfyUI's the next time it starts).
    const named = [];
    for (const args of [launch.args || [], await comfyArgs(settings).catch(() => [])]) {
      for (const flag of ['--output-directory', '--input-directory', '--temp-directory']) {
        const value = args.indexOf(flag) >= 0 ? args[args.indexOf(flag) + 1] : '';
        if (value) named.push(path.isAbsolute(value) ? value : launch.dir ? path.resolve(launch.dir, value) : '');
      }
    }
    comfyKeeps = { at: Date.now(), dirs: [...new Set([...sets.flatMap(d => [d.output, d.input, d.temp]), settings.comfyOutputDir, ...named].filter(Boolean))] };
  }
  return comfyKeeps.dirs;
});

// ComfyUI's folders, as sets to look through: the ones it runs with now (its options may name them), and the ones
// under its own folder when those differ.
async function comfyFolders(settings) {
  const roots = [settings.comfyDir, settings.comfyLaunch?.dir];
  const live = await comfy.folders(settings.comfyUrl, { output: settings.comfyOutputDir, roots, args: await comfyArgs(settings) });
  const disk = await comfy.folders(settings.comfyUrl, { output: settings.comfyOutputDir, roots, args: [] });
  return ['output', 'input', 'temp'].every(k => live[k] === disk[k]) ? [live] : [live, disk];
}

// ComfyUI's own copy of a render just kept, deleted from the folder ComfyUI really saves to: the one it was started
// with (--output-directory), the one set in Settings, or its install folder's.
async function removeComfyCopy(settings, base, out, size) {
  const dirs = [...new Set([...(await comfyFolders(settings)).map(d => d.output), settings.comfyOutputDir].filter(Boolean))];
  for (const dir of dirs) if (await comfy.removeOutput(base, out, size, dir)) return true;
  return comfy.removeOutput(base, out, size, '');
}

// Uploads of Prompt Maker's (prompt-maker_…) left in ComfyUI's input folders that nothing uses anymore, from deletes
// made while its folders were out of reach. Run at start; a file under ten minutes old is left (it may be a render on
// its way), unless all (🗑 Delete everything stopped the renders first). Returns how many went.
async function sweepComfyLeftovers({ all = false } = {}) {
  const settings = await store.getSettings();
  const every = await store.allKnown();
  if (!every && !all) return 0;
  const used = store.filesInUse(every || []);
  const keep = new Set([...used.images, ...used.renders, ...used.videos, ...used.lines, ...await store.heldFiles({ form: true })]);
  for (const r of Object.values(await store.listRendering())) for (const name of r.inputs || []) keep.add(String(name).replace(/^prompt-maker_/, '')); // (still waiting in ComfyUI)
  const stems = new Set([...keep].map(n => n.slice(0, 20))); // a video's 24 fps copy is named after it
  let removed = 0;
  for (const dirs of await comfyFolders(settings)) {
    for (const name of dirs.input ? await fs.readdir(dirs.input).catch(() => []) : []) {
      if (!name.startsWith('prompt-maker_')) continue;
      const own = name.slice('prompt-maker_'.length);
      if (keep.has(own) || (/^[a-f0-9]{20}\.\d+fps\.mp4$/.test(own) && stems.has(own.slice(0, 20)))) continue;
      const file = path.join(dirs.input, name);
      const st = await fs.stat(file).catch(() => null);
      if (!st?.isFile() || (!all && st.mtimeMs > Date.now() - 6e5)) continue;
      if (await store.removeFile(file).catch(() => false)) removed++;
    }
  }
  return removed;
}

// The options the ComfyUI on this computer runs with now (they may name its folders), else the ones last seen.
const comfyArgs = async settings => (await services.comfyProcess(settings.comfyUrl).catch(() => null))?.args || settings.comfyLaunch?.args || [];

// take: the only one it should have. (others: it has more by now, and nothing was deleted.)
async function deleteTake(id, take = null) {
  const settings = await store.getSettings();
  const found = await store.getHistory(id);
  if (!found) return { ok: true, gone: true };
  const renders = found.variations.flatMap(v => v.renders || []);
  const copies = await fingerprints(renders);
  if (take != null && found.variations.some(v => v.id !== take)) return { others: true };
  // (What was deleted of it before has its words too: it goes as well, also when this is cut short.)
  const more = store.deletedWith(await store.listDeleted(), id);
  if (more.length) await store.markGoing(more.map(t => t.id));
  const { entry, rest, others } = await store.deleteHistory(id, { take });
  if (!entry) return others ? { others } : { ok: true, gone: true };
  const done = await forgetEverywhere(settings, entry, renders, copies, rest);
  const also = await purgeAll(more);
  await tidyFinish();
  return { ...done, ...(done.left || also.left ? { left: [done.left, also.left].filter(Boolean).join(' ') } : {}) };
}
// Recently deleted: one that goes for good (its month is over, or you say so), and what else was deleted of the same card.
async function purge(id) {
  const all = await store.listDeleted(), one = all.find(t => t.id === id);
  if (!one) return { ok: true };
  const take = one.kind === 'take' && one.entry.variations[0].id, more = one.kind === 'card' ? store.deletedWith(all, one.entry.id) : take ? store.deletedWith(all, one.entry.id, take) : [];
  return { ...await purgeAll([one, ...more.filter(t => t !== one)]), removed: true };
}
async function purgeAll(items) {
  if (!items.length) return { ok: true };
  await store.markGoing(items.map(t => t.id)); // (cut short from here on, the next start finishes it: purgeOld)
  const settings = await store.getSettings(), left = new Set();
  for (const t of items) {
    const renders = (t.entry?.variations || []).flatMap(v => v.renders || []);
    const copies = await fingerprints(renders), { entry, rest } = await store.forgetDeleted(t.id);
    const done = entry ? await forgetEverywhere(settings, entry, renders, copies, rest) : {};
    if (done.left) left.add(done.left);
    await store.dropDeleted(t.id);
  }
  await tidyFinish();
  return { ok: true, ...(left.size ? { left: [...left].join(' ') } : {}) };
}
async function purgeOld() {
  if (!(await store.allKnown().catch(() => null))) return; // (a list that can't be read may use what this would throw away)
  for (const id of await store.deletedTooLong().catch(err => (console.warn(`Couldn't read Recently deleted: ${err.message}`), []))) await store.withWipeReport(() => purge(id)).catch(err => console.warn(`Couldn't empty Recently deleted: ${err.message}`));
}
// Deleted in the Library: put aside for a month. With the DoD wipe on a delete is for good, as that setting says.
const aside = () => !store.dodWipeOn();
const putAside = async (id, which) => { const { entry } = await store.putAside(id, which); purgeOld(); return { entry: entry && await store.withPresentFiles(entry), kept: true }; };
// What else has something of a deleted entry: its spoken line's clip, ComfyUI's copies and jobs. rest: every entry that is left.
async function forgetEverywhere(settings, entry, renders, copies, rest) {
  await voice.forgetLine(entry.line?.file, [...store.filesInUse(rest).lines]).catch(err => console.warn(`Couldn't remove the line's clip: ${err.message}`));
  // A prompt another entry also has (word for word) may be that one's job, so it isn't used to find jobs.
  const others = new Set(rest.flatMap(e => e.variations.flatMap(v => v.versions.map(x => x.text))));
  // (A film, or a file of yours, has a name there and no prompt: ComfyUI never got it, and it could be any word of a job.)
  const texts = entry.joined ? [] : [...new Set(entry.variations.flatMap(v => v.versions.map(x => x.text)))].filter(t => !others.has(t));
  const notes = [await forgetInComfy(settings, { promptIds: renders.map(r => r.promptId), texts, copies, inputs: [...uploadNames(entry), ...renderUploads(renders)], rest })];
  const left = notes.filter(Boolean).join(' ');
  return { ok: true, ...(left ? { left } : {}) };
}

// Folders of ComfyUI's that may sit in the data folder under a name of your own: never taken for leftovers.
const comfyPlaces = settings => [settings.comfyDir, settings.comfyLaunch?.dir, settings.comfyOutputDir];
// What ComfyUI ships in its input and output folders.
const COMFY_OWN = /^(\.|_.*_will_be_put_here$|example\.png$)/;

// 🗑 Delete everything (Settings): every Saved prompts card with all it made, in one pass, the way deleteTake deletes
// one: renders in the making are stopped first, then the cards, their files, the assistant's chats and jobs and every
// backup of them (store.deleteAllHistory), the spoken lines' clips, ComfyUI's copies and jobs. Then what other
// programs kept of your work on this computer: LM Studio's log of what the Brain was asked, the desktop's previews
// of the pictures, and what the window's own browser remembered (scrubWindow: once the window is closed).
// keep: the page's own settings, to give back after its storage is wiped.
// Returns how many cards and renders went, what couldn't be reached (left), and window: 'open' while the window's
// storage waits for the window to close.
async function deleteEverything({ keep = null } = {}) {
  const settings = await store.getSettings();
  for (const job of renderJobs.values()) if (!job.done) runs.get(job.runId)?.abort();
  for (const job of joining.values()) job.stop.abort();
  sounds.stopAll();
  making.forget();
  await finish.stopAll();
  const aside = (await store.listDeleted().catch(() => [])).flatMap(t => t.entry || []), before = [...await store.listHistory(), ...aside];
  const renders = before.flatMap(e => e.variations.flatMap(v => v.renders || []));
  const copies = await fingerprints(renders);
  const live = await store.deleteAllHistory(), all = [...live, ...aside]; // (Recently deleted goes too)
  const gone = all.flatMap(e => e.variations.flatMap(v => v.renders || []));
  for (const e of all) await voice.forgetLine(e.line?.file, []).catch(err => console.warn(`Couldn't remove a line's clip: ${err.message}`));
  const lost = []; // what went wrong on the way: said at the end, never only logged
  const missed = what => err => { console.warn(`Couldn't remove ${what}: ${err.message}`); lost.push(what); };
  await voice.sweepClips([], { all: true }).catch(missed('the spoken lines\' clips'));
  // Whatever else of your work is in the data folder, and all the ComfyUI that Prompt Maker set up ever made.
  const stayed = await store.deleteOtherWork({ protect: comfyPlaces(settings) }).catch(err => (missed('other files in the data folder')(err), []));
  // (A link to a ComfyUI somewhere else is that one's: only its copies of Prompt Maker's renders go, below.)
  const ownComfy = (await fs.lstat(comfySetup.DEFAULT_DIR).catch(() => null))?.isDirectory();
  if (ownComfy) for (const kind of ['output', 'temp', 'input']) await store.emptyFolder(path.join(comfySetup.DEFAULT_DIR, kind), name => COMFY_OWN.test(name));
  const texts = [...new Set(all.flatMap(e => e.variations.flatMap(v => v.versions.map(x => x.text))))];
  const inputs = [...new Set([...all.flatMap(uploadNames), ...renderUploads(gone)])];
  const notes = [await forgetInComfy(settings, { promptIds: gone.map(r => r.promptId), texts, copies, inputs, rest: [] })];
  await sweepComfyLeftovers({ all: true }).catch(missed('the pictures in ComfyUI\'s input folder'));
  for (const [id, job] of renderJobs) if (job.done) renderJobs.delete(id);

  // LM Studio's log holds every idea and prompt, word for word.
  if (onThisComputer(settings.lmStudioUrl)) {
    const logs = await forgetServerLogs(store.removeFile).catch(err => (console.warn(`Couldn't delete LM Studio's log: ${err.message}`), { removed: 0, failed: 1 }));
    if (logs.failed) notes.push('LM Studio\'s log of what the Brain was asked couldn\'t be deleted. Close LM Studio and delete everything again.');
  } else notes.push('LM Studio runs on another computer: its log of what the Brain was asked stays there.');

  // The small previews the desktop made of the pictures and videos, here and in ComfyUI's folders.
  const comfyDirs = (await comfyFolders(settings).catch(() => [])).flatMap(d => [d.output, d.input, d.temp]);
  await store.sweepThumbnails([store.DATA_DIR, ...comfyDirs]).catch(missed('the desktop\'s previews'));
  if (stayed.length) notes.push(`Still in your data folder: ${stayed.slice(0, 5).join(', ')}${stayed.length > 5 ? ` and ${stayed.length - 5} more` : ''}. Close what uses them and delete everything again.`);
  if (lost.length) notes.push(`Couldn't delete ${lost.join(', ')}. Delete everything again to retry.`);

  // What the window itself remembered: at once when it's closed, else the moment it closes.
  await store.keepWindowPrefs(keep || (await store.getWindowPrefs())?.prefs || {}, { scrub: true });
  const win = await scrubWindowStorage();
  if (!win.scrubbed) watchWindow();

  const left = notes.filter(Boolean).join(' ');
  const { epoch } = await store.getSketches(); // (the name of the books from now on: what is made in them stays)
  return { ok: true, epoch, prompts: live.length, renders: live.flatMap(e => e.variations.flatMap(v => v.renders || [])).length, window: win.scrubbed ? 'clean' : 'open', dodWipe: store.dodWipeOn(), dodPasses: store.dodWipePasses(), ...(left ? { left } : {}) };
}

// The window's own browser profile (start.sh, lib/launch.js): its storage is deleted while it's closed.
const WINDOW_PROFILE = path.join(store.DATA_DIR, 'browser');
async function scrubWindowStorage() {
  const kept = await store.getWindowPrefs();
  const res = await windowProfile.scrubWindow(WINDOW_PROFILE, { storage: kept?.scrub === true }).catch(err => (console.warn(`Couldn't clean the window's storage: ${err.message}`), {}));
  // Its storage was there and is gone: the page's settings wait for it. No window, or none that kept anything:
  // nobody will ask for them.
  if (res.scrubbed && kept?.scrub) await (res.storage ? store.windowScrubbed() : store.dropWindowPrefs({ force: true }));
  return res;
}
// Waits for the window to close, then cleans. Ends once that's done (the launcher may have done it first).
let windowWatch = null;
function watchWindow() {
  if (windowWatch) return;
  let busy = false;
  windowWatch = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      if (!(await store.getWindowPrefs())?.scrub || (await scrubWindowStorage()).scrubbed) {
        clearInterval(windowWatch);
        windowWatch = null;
      }
    } catch (err) {
      console.warn(`Couldn't clean the window's storage: ${err.message}`);
    } finally {
      busy = false;
    }
  }, 2000);
  windowWatch.unref();
}

const onThisComputer = raw => {
  try {
    return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(new URL(raw).hostname);
  } catch {
    return true;
  }
};

// One thing in Recently deleted, for its card there: what it is, when, and up to four of its pictures.
function aboutDeleted(t, all) {
  if (t.kind === 'folder') {
    const its = new Set(t.renders), there = all.flatMap(e => e.variations.flatMap(v => v.renders || [])).filter(r => its.has(r.id));
    return { id: t.id, kind: 'folder', at: t.at, title: t.folder.name, count: there.length, files: there.slice(0, 4).flatMap(r => (r.files || []).slice(0, 1)).map(({ file, kind }) => ({ file, kind })) };
  }
  if (t.kind === 'person') return { id: t.id, kind: 'person', at: t.at, title: t.person.name, count: 0, files: [], photo: t.person.photos[0]?.file || null };
  if (t.kind === 'sound') return { id: t.id, kind: 'sound', at: t.at, title: t.sound.title, sound: { kind: t.sound.kind, file: t.sound.file, seconds: t.sound.seconds }, count: 0, files: [] };
  const renders = t.entry.variations.flatMap(v => v.renders || []), files = renders.flatMap(r => r.files || []);
  return { id: t.id, kind: t.kind, at: t.at, entry: t.entry.id, take: t.kind === 'card' ? null : t.entry.variations[0].id, words: (t.entry.variations[0]?.versions.at(-1)?.text || '').slice(0, 160), title: t.entry.theme || '', model: t.entry.modelName || '', takes: t.entry.variations.length, count: renders.length, files: files.slice(0, 4).map(({ file, kind }) => ({ file, kind })) };
}

// 🗑 One take out of a set: its renders go the way a deleted render does, then the take itself; its words leave
// ComfyUI's job history the way a deleted card's do. The last take takes the card with it.
async function deleteOneTake(id, take) {
  const found = await store.getHistory(id), it = found?.variations.find(v => v.id === take);
  if (!it) return { ok: true, entry: found || null, gone: true };
  const last = async () => { const done = await deleteTake(id, take); return done.others ? deleteOneTake(id, take) : { ...done, entry: null }; };
  if (found.variations.length === 1) return last();
  const settings = await store.getSettings();
  const more = store.deletedWith(await store.listDeleted(), id, take);
  if (more.length) await store.markGoing(more.map(t => t.id));
  for (const r of it.renders || []) await deleteOneRender(id, r.id);
  const { entry, removed, rest } = await store.deleteVariation(id, take);
  if (!removed) return last(); // (the others were deleted meanwhile, in another window)
  const others = new Set(rest.flatMap(e => e.variations.flatMap(v => v.versions.map(x => x.text))));
  const texts = [...new Set(removed.versions.map(x => x.text))].filter(t => !others.has(t));
  const notes = [await forgetInComfy(settings, { texts, rest })];
  notes.push((await purgeAll(more)).left);
  const left = notes.filter(Boolean).join(' ');
  return { ok: true, entry: await store.withPresentFiles(entry), ...(left ? { left } : {}) };
}

async function deleteOneRender(entryId, renderId) {
  const settings = await store.getSettings();
  const render = (await store.getHistory(entryId))?.variations.flatMap(v => v.renders || []).find(r => r.id === renderId);
  const copies = render ? await fingerprints([render]) : [];
  const { entry, removed, rest } = await store.deleteRender(entryId, renderId);
  await forgetInComfy(settings, { promptIds: [removed.promptId], copies, inputs: renderUploads([removed]), rest });
  await tidyFinish();
  return entry;
}

// Download links for a workflow's model files: saved with it, or read again from where it came from (workflows added
// before Prompt Maker kept them).
async function workflowLinks(workflow, base) {
  if (isMossPose(workflow)) return withPoseFiles(workflow).models;
  if (workflow.models?.length) return workflow.models;
  const src = workflow.source || '';
  const json = src.startsWith('comfyui:') ? await comfy.readSavedWorkflow(base, src.slice('comfyui:'.length)).catch(() => null)
    : src.startsWith('comfytemplate:') ? await comfy.readTemplate(base, src.slice('comfytemplate:'.length)).catch(() => null)
      : null;
  return json && isUiWorkflow(json) ? models.modelLinks(json) : [];
}

// Node packs that didn't load when ComfyUI started, and which of them has a node: from ComfyUI's log and the packs'
// source, kept for five minutes (a restart of ComfyUI changes both; "fresh" reads again).
const nodePacks = { at: 0, failures: [], dir: null, packs: new Map() };
async function failedPacks(settings, { fresh = false } = {}) {
  if (!fresh && Date.now() - nodePacks.at < 5 * 60_000) return nodePacks;
  const dirs = await comfy.folders(settings.comfyUrl, { roots: [settings.comfyDir, settings.comfyLaunch?.dir] }).catch(() => ({}));
  nodePacks.failures = await comfy.importFailures([dirs.user && path.join(dirs.user, 'comfyui.log'), services.comfyLog()]);
  nodePacks.dir = dirs.customNodes || null;
  nodePacks.packs = new Map();
  nodePacks.at = Date.now();
  return nodePacks;
}
async function packForNode(settings, type, opts) {
  const np = await failedPacks(settings, opts);
  if (!np.packs.has(type)) np.packs.set(type, await comfy.packFor(np.dir, np.failures, type).catch(() => null));
  return np.packs.get(type);
}

// What a workflow Prompt Maker ships needs from ComfyUI, from its file in workflows/: comfyui, the oldest version it
// works with (''), and nodePacks, the node packs it uses: [{ name, repo, nodes }]. Nothing for one of your own.
const starterNeedsCache = new Map();
const readNeeds = file => ({
  comfyui: typeof file.comfyui === 'string' ? file.comfyui : '',
  nodePacks: (Array.isArray(file.nodePacks) ? file.nodePacks : []).filter(p => /^[\w.-]+$/.test(p?.name || '') && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(p?.repo || '') && Array.isArray(p.nodes)),
});
async function starterNeeds(workflow) {
  const key = String(workflow?.source || '').startsWith('starter:') ? workflow.source.slice('starter:'.length).replace(/\.json$/, '') : '';
  if (!key || !/^[\w-]+\/[\w-]+$/.test(key)) return readNeeds({});
  if (!starterNeedsCache.has(key)) starterNeedsCache.set(key, readNeeds(JSON.parse(await fs.readFile(path.join(STARTERS_DIR, `${key}.json`), 'utf8').catch(() => '{}'))));
  return starterNeedsCache.get(key);
}
// Every node pack a shipped workflow names: the only ones ⬇ Install may add (never an address from the page).
async function shippedNodePacks() {
  const out = new Map();
  for (const dir of await fs.readdir(STARTERS_DIR).catch(() => [])) {
    for (const f of (await fs.readdir(path.join(STARTERS_DIR, dir)).catch(() => [])).filter(x => x.endsWith('.json'))) {
      for (const p of (await starterNeeds({ source: `starter:${dir}/${f}` })).nodePacks) out.set(p.name, p);
    }
  }
  return out;
}

// The model files a workflow needs that ComfyUI doesn't have (with their download links), as the render would use
// it: a LoRA switched off doesn't count, and the nodes it uses that ComfyUI doesn't offer (with the pack that failed
// to load, when the log says). fresh: ask ComfyUI again (a model was just added). Returns { info, missing, fixes, nodes }.
// again: what is missing is looked for once more in a fresh answer from ComfyUI (not needed when it was just asked).
async function workflowModels(workflow, base, { fresh = false, again = !fresh } = {}) {
  let info = await comfy.objectInfo(base, { fresh }).catch(() => null);
  if (!info) return { info, missing: [], fixes: [], nodes: [], checked: false };
  let nodes = models.checkNodes(workflow.prompt, info);
  if (nodes.length && again) { // maybe installed since Prompt Maker last asked
    info = await comfy.objectInfo(base, { fresh: true }).catch(() => info);
    nodes = models.checkNodes(workflow.prompt, info);
  }
  if (nodes.length) {
    // A workflow Prompt Maker ships says which ComfyUI it needs: older than that, the nodes come with an update,
    // not a node pack (MiniMax H3 Image's arrived in ComfyUI 0.45.0).
    const { comfyui: needs, nodePacks } = await starterNeeds(workflow);
    const have = needs ? (await comfy.status(base).catch(() => null))?.version || '' : '';
    if (needs && models.olderThan(have, needs)) for (const n of nodes) Object.assign(n, { needs, have });
    else {
      const settings = await store.getSettings();
      for (const n of nodes) {
        const pack = await packForNode(settings, n.type, { fresh });
        if (pack) Object.assign(n, { pack: pack.pack, reason: pack.reason });
        else { // not there at all: the pack the workflow names, which ⬇ Install adds
          const named = nodePacks.find(p => p.nodes.includes(n.type));
          if (named) n.install = { name: named.name, repo: named.repo };
        }
      }
    }
  }
  let probe;
  try {
    probe = wf.buildPrompt(workflow, { text: '' }, info).prompt;
  } catch {
    probe = workflow.prompt;
  }
  let check = models.checkModels(probe, info);
  if (check.missing.length && again) { // maybe added since Prompt Maker last asked
    info = await comfy.objectInfo(base, { fresh: true }).catch(() => info);
    check = models.checkModels(probe, info);
  }
  if (check.missing.length) check = models.checkModels(probe, info, await workflowLinks(workflow, base));
  return { info, ...check, nodes, checked: true };
}

// Stops a render before anything is sent when ComfyUI lacks a node or a model file the workflow uses. Returns /object_info.
async function checkWorkflowModels(workflow, base) {
  const { info, missing, nodes } = await workflowModels(workflow, base);
  if (nodes.length) throw store.httpError(400, models.describeMissingNodes(nodes));
  if (missing.length) throw Object.assign(store.httpError(400, models.describeMissing(missing)), { missingModels: missing });
  return info;
}

// Every workflow checked against ComfyUI (nodes it lacks, model files it lacks): at start, whenever ComfyUI comes
// back, every ten minutes while it's up, and on request. Fine-tune → Rendering and Settings → ComfyUI show what can't render.
const health = { at: 0, comfyOk: null, running: null, workflows: [] };
async function checkAllWorkflows(settings, { fresh = false } = {}) {
  if (health.running) return health.running;
  health.running = (async () => {
    const out = [];
    for (const sum of await wf.listWorkflows()) {
      const w = await wf.getWorkflow(sum.id).catch(() => null);
      if (!w) continue;
      const r = await workflowModels(w, settings.comfyUrl, { fresh }).catch(() => null);
      if (!r?.checked) return; // ComfyUI went away: keep what was known
      if (!r.missing.length && !r.nodes.length) continue;
      const model = await store.getModel(w.modelId).catch(() => null);
      out.push({ id: w.id, name: w.name, modelId: w.modelId, modelName: model?.name || '', missing: r.missing, nodes: r.nodes });
    }
    health.workflows = out;
    health.at = Date.now();
  })().finally(() => { health.running = null; });
  return health.running;
}
// The ⬇ Model files screen: for each model, every file its workflows load (the model, its VAE, text encoder, LoRA…),
// whether ComfyUI has it (when ComfyUI answers), the link to get it and, with sizes, how big it is (asked of
// Hugging Face once per file, for the ones not here yet; nothing is downloaded by this).
// disk: also what's on the disk (ComfyUI on this computer): where each file that's here is and how big (path,
// bytes), the model files no workflow loads (others), and the room left (disk), for deleting what you no longer need.
async function modelFiles(settings, { sizes = false, fresh = false, disk = false } = {}) {
  const info = await comfy.objectInfo(settings.comfyUrl, { fresh: true }).catch(() => null); // opened on purpose: what ComfyUI has right now
  const flows = await wf.listWorkflows();
  const out = [];
  const used = new Set(); // every file a workflow names, whatever its model
  const base = n => String(n).replace(/\\/g, '/').split('/').pop();
  for (const model of await store.listModels()) {
    const files = new Map();
    for (const sum of flows.filter(f => f.modelId === model.id)) {
      const w = await wf.getWorkflow(sum.id).catch(() => null);
      if (!w) continue;
      let probe;
      try { probe = wf.buildPrompt(w, { text: '' }, info).prompt; } catch { probe = w.prompt; }
      const links = await workflowLinks(w, settings.comfyUrl).catch(() => w.models || []);
      const added = new Set((w.loras?.added || []).map(a => base(a.name))); // the LoRAs you put on it yourself
      for (const f of models.workflowFiles(probe, info, links)) {
        const had = files.get(f.file);
        if (!had) files.set(f.file, { ...f, nodes: undefined, workflows: [w.name], ...(added.has(f.file) ? { added: true } : {}) });
        else {
          if (!had.workflows.includes(w.name)) had.workflows.push(w.name);
          if (!had.url && f.url) Object.assign(had, { url: f.url, download: f.download, name: f.name, folder: f.folder, role: f.role });
          if (had.have === null && f.have !== null) had.have = f.have;
          if (!added.has(f.file)) delete had.added; // one of its workflows loads it by itself
        }
      }
    }
    for (const f of files.values()) if (models.sourceOf(f.url)) f.from = models.sourceOf(f.url); // (Civitai's: its own account box)
    if (files.size) out.push({ id: model.id, name: model.name, kind: model.kind, workflows: flows.filter(f => f.modelId === model.id).length, files: [...files.values()] });
  }
  if (sizes) {
    const got = await models.fileSizes(out.flatMap(m => m.files.filter(f => f.have !== true && f.download).map(f => f.url)), { fresh });
    for (const m of out) for (const f of m.files) Object.assign(f, f.url && f.have !== true && got[f.url] ? got[f.url] : { size: null, gated: false });
  }
  const answer = { comfy: Boolean(info), downloads: models.listDownloads(), huggingface: await models.hfStatus(), civitai: await loras.status(), models: out };
  const folders = disk && info ? await comfy.modelFolders(settings.comfyUrl).catch(() => null) : null;
  if (folders) {
    await models.onDisk(folders, out.flatMap(m => m.files));
    // Every workflow's files count as used, also a workflow whose model is gone and a LoRA that's switched off.
    for (const sum of flows) {
      const w = await wf.getWorkflow(sum.id).catch(() => null);
      for (const f of models.workflowFiles(w?.prompt, null)) used.add(f.file);
      // Other Pose options are still in use, but aren't required downloads for this selection.
      if (isMossPose(w)) for (const c of poseChoices) {
        used.add(c.model.name);
        used.add(c.encoder.name);
      }
      for (const a of [...(w?.loras?.added || []), ...Object.values(w?.loras?.tweaks || {})]) if (a?.name) used.add(base(a.name));
    }
    for (const f of out.flatMap(m => m.files)) used.add(f.file);
    Object.assign(answer, { local: true, others: await models.otherFiles(folders, used), spareLoras: await models.otherFiles(folders, used, ['loras']), disk: await models.diskRoom(folders), removal: models.removalStatus() });
  }
  return answer;
}

// ---------- a newer version of a model, and a model file you got yourself ----------
// A model that lives on Civitai (Dirty-Moss) gets new versions as new files, so a new version needs workflows of its
// own: copies of the ones you have that load the new file. The same copy sets up a model file you downloaded by
// hand: Civitai says what it is (lib/loras.js: recognise), and the workflow of the version you have is its pattern.
const MAIN_FOLDERS = new Set(['checkpoints', 'diffusion_models', 'unet']);
const fileBase = n => String(n || '').replace(/\\/g, '/').split('/').pop();

// Every workflow with the file that is its model (the one in checkpoints or diffusion_models): [{ w, model, f }].
async function mainFiles(settings) {
  const out = [];
  const all = await store.listModels();
  for (const sum of await wf.listWorkflows()) {
    const w = await wf.getWorkflow(sum.id).catch(() => null);
    const model = w && all.find(m => m.id === w.modelId);
    if (!model) continue;
    const links = await workflowLinks(w, settings.comfyUrl).catch(() => w.models || []);
    for (const f of models.workflowFiles(w.prompt, null, links)) if (MAIN_FOLDERS.has(f.folder)) out.push({ w, model, f });
  }
  return out;
}

// "V3" from "Dirty-MossV3": a version's name without the model's own (as its maker or Prompt Maker calls it).
function versionTag(name, modelNames) {
  let tag = String(name || '').trim();
  for (const m of modelNames.filter(Boolean)) {
    const parts = String(m).split(/[^a-z0-9]+/i).filter(Boolean).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (parts.length) tag = tag.replace(new RegExp(`^${parts.join('[^a-z0-9]*')}`, 'i'), '').replace(/^[\s\-_:·.]+/, '');
  }
  return (tag || String(name || '').trim()).slice(0, 40);
}
// "Dirty-Moss · 8-bit: text to image" → "Dirty-Moss · V3 8-bit: text to image" (in place of the tag it had).
function versionedName(name, tag, was = '') {
  const at = name.indexOf(' · ');
  if (at < 0) return `${name} (${tag})`.slice(0, 120);
  let rest = name.slice(at + 3);
  if (was && rest.toLowerCase().startsWith(`${was.toLowerCase()} `)) rest = rest.slice(was.length + 1);
  else rest = rest.replace(/^v\d+(\.\d+)*[a-z]?\s+/i, ''); // (a copy of a copy: "V3 8-bit…" → "V4 8-bit…")
  return `${name.slice(0, at)} · ${tag} ${rest}`.slice(0, 120);
}

// A copy of a workflow that loads another model file: every input that names `from` names `to`, and the copy's
// download link for it is `url` (none: a file that's only on this computer).
async function copyWithFile(w, settings, { from, to, url = '', folder = '', name }) {
  const prompt = structuredClone(w.prompt);
  for (const node of Object.values(prompt)) {
    for (const [input, value] of Object.entries(node?.inputs || {})) if (typeof value === 'string' && fileBase(value) === fileBase(from)) node.inputs[input] = to;
  }
  const links = await workflowLinks(w, settings.comfyUrl).catch(() => w.models || []);
  const old = links.find(l => fileBase(l.name) === fileBase(from));
  const mine = url ? [{ name: fileBase(to), url, directory: old?.directory || folder }] : [];
  const taken = new Set((await wf.listWorkflows()).filter(f => f.modelId === w.modelId).map(f => f.name));
  let unique = name;
  for (let i = 2; taken.has(unique); i++) unique = `${name} ${i}`.slice(0, 120);
  return wf.saveWorkflow({ modelId: w.modelId, name: unique, source: '', prompt, mapping: w.mapping, options: w.options, overrides: w.overrides, loras: w.loras, models: [...mine, ...links.filter(l => l !== old)] });
}

/**
 * The models whose maker has put a newer version on Civitai than the ones their workflows load:
 * { news: [{ modelId, modelName, civitaiId, used, latest: { versionId, name, tag, published, page }, skipped,
 *   flows: [{ id, name, file, to: { name, url, size }, newName }] }], offline }. flows: the workflows of the newest
 * version you have, each with the new version's file of the same kind and the name its copy would get.
 */
async function versionNews(settings, { fresh = false } = {}) {
  const mains = await mainFiles(settings);
  const out = [];
  let offline = false;
  for (const model of new Map(mains.map(x => [x.model.id, x.model])).values()) {
    const mine = mains.filter(x => x.model.id === model.id && models.sourceOf(x.f.url) === 'civitai');
    if (!mine.length) continue;
    const news = await loras.modelNews([...new Set(mine.map(x => x.f.url))].map(url => ({ url })), { fresh }).catch(() => ({ offline: true }));
    if (news?.offline) offline = true;
    if (!news || news.offline) continue;
    const names = [model.name, news.name];
    const tag = versionTag(news.latest.name, names);
    const flows = mine.map(x => ({ x, to: news.files.find(f => f.url === x.f.url)?.to })).filter(y => y.to)
      .map(({ x, to }) => ({ id: x.w.id, name: x.w.name, file: x.f.file, to, newName: versionedName(x.w.name, tag, versionTag(news.used.name, names)) }));
    if (flows.length) out.push({ modelId: model.id, modelName: model.name, civitaiId: news.civitaiId, used: news.used.name, latest: { ...news.latest, tag }, skipped: news.skipped, flows });
  }
  return { news: out, offline };
}

// ✨ Set it up on a newer version: a workflow for it next to each one of the version you have, and the download of
// the new file wherever the old one is here (Civitai hands a model's file only to a connected account).
async function addVersion(settings, body) {
  const item = (await versionNews(settings)).news.find(n => n.modelId === body.modelId && n.latest.versionId === Number(body.versionId));
  if (!item) throw store.httpError(404, 'That version isn\'t on offer any more. Close ⬇ Model files and open it again.');
  const d = await modelFiles(settings);
  const here = new Set((d.models.find(m => m.id === item.modelId)?.files || []).filter(f => f.have === true).map(f => f.file));
  const folders = d.comfy ? await comfy.modelFolders(settings.comfyUrl).catch(() => null) : null;
  const connected = (await loras.status()).connected;
  const made = [];
  const downloads = [];
  let failed = '';
  for (const flow of item.flows) {
    const w = await wf.getWorkflow(flow.id);
    if (!w) continue;
    const folder = models.workflowFiles(w.prompt, null, await workflowLinks(w, settings.comfyUrl).catch(() => w.models || [])).find(f => f.file === flow.file)?.folder || 'diffusion_models';
    const copy = await copyWithFile(w, settings, { from: flow.file, to: flow.to.name, url: flow.to.url, folder, name: flow.newName });
    made.push({ id: copy.id, name: copy.name, like: w.name });
    if (!here.has(flow.file) || !folders || !connected) continue;
    await models.startDownload(folders, { name: flow.to.name, folder, url: flow.to.url }).then(job => downloads.push(job), err => { failed = err.message; });
  }
  if (!made.length) throw store.httpError(404, 'The workflows that version would be copied from are gone.');
  checkAllWorkflows(settings).catch(() => {});
  return { ok: true, modelId: item.modelId, modelName: item.modelName, version: item.latest.tag, workflows: made, downloads, connected, ...(failed ? { failed } : {}) };
}

// ✨ Set it up on a model file you put in ComfyUI's folder yourself: a workflow for it, copied from the one it is a
// version of. Civitai says which that is; when it can't, the answer lists the workflows to pick from (like: the one
// you picked).
async function adoptFile(settings, body) {
  const folders = await comfy.modelFolders(settings.comfyUrl);
  const place = models.placeOf(folders, body.path);
  const st = place && await fs.stat(place.full).catch(() => null);
  if (!place || !st?.isFile()) throw store.httpError(404, 'That file isn\'t in ComfyUI\'s models folder any more.');
  if (!MAIN_FOLDERS.has(place.folder)) throw store.httpError(400, 'Only a model\'s own file can be set up this way. A VAE, a text encoder or a LoRA belongs to a workflow that names it.');
  const mains = await mainFiles(settings);
  if (mains.some(x => x.f.file === fileBase(place.rel))) throw store.httpError(400, 'A workflow here loads that file already.');
  if (!mains.length) throw store.httpError(400, 'No workflow here loads a model yet, so there is none to copy. Add a workflow to a model first.');
  const known = await loras.recognise(place.full).catch(() => undefined);
  let target = body.like ? mains.find(x => x.w.id === body.like) : null;
  if (body.like && !target) throw store.httpError(404, 'That workflow is gone. Pick another one.');
  if (!target && known) {
    // The workflows of the same model on Civitai: the same kind of file first, then the newest version.
    const kin = [];
    for (const x of mains.filter(x => models.sourceOf(x.f.url) === 'civitai')) {
      const of = await loras.kinOf(x.f.url, known).catch(() => null);
      if (of) kin.push({ x, ...of });
    }
    target = kin.sort((a, b) => Number(b.same) - Number(a.same) || String(b.published).localeCompare(String(a.published)))[0]?.x || null;
  }
  const about = known ? { name: known.modelName, version: known.version, base: known.base, page: known.page } : null;
  if (!target) {
    const choices = [...new Map(mains.map(x => [x.w.id, x])).values()].sort((a, b) => Number(b.f.folder === place.folder) - Number(a.f.folder === place.folder) || a.model.name.localeCompare(b.model.name) || wf.byName(a.w, b.w));
    return { pick: true, file: fileBase(place.rel), known: about, offline: known === undefined, choices: choices.map(x => ({ id: x.w.id, name: x.w.name, modelId: x.model.id, model: x.model.name, file: x.f.file })) };
  }
  const names = [target.model.name, known?.modelName];
  const tag = versionTag(known?.version || fileBase(place.rel).replace(/\.\w+$/, ''), names);
  const copy = await copyWithFile(target.w, settings, { from: target.f.file, to: place.rel, url: known?.url || '', folder: place.folder, name: versionedName(target.w.name, tag) });
  checkAllWorkflows(settings).catch(() => {});
  return { ok: true, modelId: target.model.id, modelName: target.model.name, version: tag, workflows: [{ id: copy.id, name: copy.name, like: target.w.name }], known: about };
}

// 🗑 in ⬇ Model files: the files go from the disk (lib/models.js: deleteFiles). A render that's running or waiting
// keeps the files it loads; ComfyUI drops a file from memory before it goes. Once they're gone, a LoRA you had
// added comes off its workflows (they'd stop at "a file is missing"), and every workflow is checked again.
let afterRemoval = Promise.resolve(); // what follows the last delete (the page waits for it before it looks again)
async function deleteModelFiles(settings, body) {
  const folders = await comfy.modelFolders(settings.comfyUrl);
  const job = await models.deleteFiles(folders, body.paths, {
    plain: body.plain === true,
    inQueue: names => comfy.queuedFiles(settings.comfyUrl, names),
    letGo: (file, opts) => releaseFile(settings, file, opts),
  });
  const after = afterRemoval = models.removalDone().then(async done => {
    const gone = (done?.removed || []).filter(f => f.folder === 'loras').map(f => f.name);
    if (gone.length) await forgetLoras(gone);
    if (done?.removed.length) await checkAllWorkflows(settings, { fresh: true });
  }).catch(err => console.warn(`After deleting model files: ${err.message}`));
  if (job.state === 'done') await after; // an ordinary delete: the answer comes with the workflows already checked
  return job;
}
// 🗑 a Brain in the Brain menu: its files go from LM Studio's models folder (lib/lmstudio.js: brainFiles). LM Studio
// lets go of it first. paths: the ones ticked, each one of that Brain's. A Brain in use gives way to Automatic.
async function deleteBrain(settings, body) {
  const id = String(body.id || '');
  const { root, items } = await brainFiles(settings.lmStudioUrl, id);
  const mine = new Set(items.flatMap(i => i.paths));
  const paths = [...new Set((Array.isArray(body.paths) ? body.paths : []).map(String))];
  if (!paths.length || paths.some(p => !mine.has(p))) throw store.httpError(400, 'Those aren\'t that Brain\'s files, so Prompt Maker leaves them alone.');
  if (models.removalStatus()?.state === 'running') throw store.httpError(409, 'A delete is still going. Wait until it\'s done.');
  await unloadBrain(settings.lmStudioUrl, id);
  const job = await models.removeFiles(paths.map(full => ({ full, root, folder: 'brains' })), {
    plain: body.plain === true,
    letGo: (file, { all } = {}) => (all ? unloadBrain(settings.lmStudioUrl, id) : Promise.resolve()),
  });
  const after = afterRemoval = models.removalDone().then(async done => {
    if (done?.removed.length && (await store.getSettings()).llmModel === id) await store.updateSettings({ llmModel: '' });
  }).catch(err => console.warn(`After deleting a Brain: ${err.message}`));
  if (job.state === 'done') await after;
  return job;
}
// Takes LoRA files that are gone off the workflows they were added to (names as ComfyUI lists them, under loras).
async function forgetLoras(names) {
  const same = n => String(n).replace(/\\/g, '/');
  const gone = new Set(names.map(same));
  for (const sum of await wf.listWorkflows()) {
    const w = await wf.getWorkflow(sum.id).catch(() => null);
    if (!w?.loras) continue;
    const added = (w.loras.added || []).filter(a => !gone.has(same(a.name)));
    const tweaks = Object.fromEntries(Object.entries(w.loras.tweaks || {}).map(([k, t]) => [k, gone.has(same(t?.name || '')) ? { ...t, name: undefined } : t]));
    if (added.length === (w.loras.added || []).length && JSON.stringify(tweaks) === JSON.stringify(w.loras.tweaks || {})) continue;
    await wf.saveWorkflow({ loras: { added, tweaks } }, w).catch(err => console.warn(`Couldn't take a deleted LoRA off “${w.name}”: ${err.message}`));
  }
}
// The files of ⬇ Model files that are here and came from Hugging Face (one per file), with ComfyUI's model folders:
// what the check for newer versions looks at. folders null: ComfyUI is off, or on another computer.
async function filesHere(settings) {
  const d = await modelFiles(settings);
  const folders = d.comfy ? await comfy.modelFolders(settings.comfyUrl).catch(() => null) : null;
  const files = [...new Map(d.models.flatMap(m => m.files).filter(f => f.have === true && f.download).map(f => [f.file, f])).values()];
  return { comfy: d.comfy, folders, files };
}

// Called whenever ComfyUI answers: a check when it just came back (its node packs may differ) or is ten minutes old.
function comfyAnswered(settings, ok) {
  const came = ok && health.comfyOk !== true;
  health.comfyOk = ok;
  if (came) adoptRenders(settings).catch(() => {});
  if (ok && (came || Date.now() - health.at > 10 * 60_000)) checkAllWorkflows(settings, { fresh: came }).catch(() => {});
}

// Settings → Loaded models lists ComfyUI's models per workflow: every workflow with the files it loads and when it
// last rendered.
const renderedAt = new Map(); // workflow id → time
async function loadedFlows() {
  // What each rendered last, as your renders say (a model and its Edit version load the same files: the one you
  // used is the one named).
  const last = new Map();
  for (const e of await store.listHistory().catch(() => [])) for (const v of e.variations || []) for (const r of v.renders || []) {
    const at = Date.parse(r.createdAt || '') || 0;
    if (r.workflowId && at > (last.get(r.workflowId) || 0)) last.set(r.workflowId, at);
  }
  const out = [];
  for (const sum of await wf.listWorkflows()) {
    const w = await wf.getWorkflow(sum.id).catch(() => null);
    if (!w) continue;
    const model = await store.getModel(w.modelId).catch(() => null);
    out.push({ id: w.id, name: w.name, modelName: model?.name || '', files: models.workflowFiles(withPoseFiles(w).prompt, null).map(f => f.file), usedAt: Math.max(renderedAt.get(w.id) || 0, last.get(w.id) || 0), nodes: Object.keys(w.prompt || {}).length });
  }
  return out;
}

// The size a render uses: the take's own (⚙ on the take), else the set's. Strings as the form sends them.
function takeSize(size, entry, workflow) {
  const str = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
  const resolution = str(size?.resolution, 24) ?? entry.resolution;
  const aspectRatio = str(size?.aspectRatio, 16) ?? entry.aspectRatio;
  const duration = /^\d{1,3}s$/.test(size?.duration || '') ? size.duration : entry.duration;
  return { resolution, aspectRatio: sizeAspect(String(resolution || ''), String(aspectRatio || '')), duration: workflow.mapping.frames || workflow.mapping.seconds ? duration : entry.duration };
}

async function renderTake(req, res) {
  const body = await readBody(req);
  const settings = await store.getSettings();
  const entry = await store.getHistory(body.historyId || '');
  if (!entry) throw store.httpError(404, 'That take is no longer in history.');
  // 🎨 Render again (Library) names the picture it starts from. Its take is found by that picture, not by the
  // position the page knew: a take deleted in another window since moves the ones after it up by one, and the
  // position would then point at another take's prompt.
  const fromRender = typeof body.fromRender === 'string' && /^[\w-]{1,100}$/.test(body.fromRender) ? body.fromRender : null;
  if (fromRender) {
    body.index = entry.variations.findIndex(v => (v.renders || []).some(r => r.id === fromRender));
    if (body.index < 0) throw store.httpError(409, 'That picture is no longer in the Library, so it can’t be made again.');
  }
  body.index = store.takeAt(entry, body);
  const variation = entry.variations[body.index] || null;
  if (!variation) throw store.httpError(400, 'Unknown take.');
  const versionIndex = Number.isInteger(body.versionIndex) && variation.versions[body.versionIndex] ? body.versionIndex : variation.versions.length - 1;
  const workflow = wf.withSetup(await wf.getWorkflow(body.workflowId || ''), body.setup);
  if (!workflow) throw store.httpError(400, 'Pick a workflow to render with.');
  const pose = poseChoice(workflow);
  if (pose) workflow.name += ` · ${pose.family} ${pose.size}`;
  const renderModel = await store.getModel(workflow.modelId);
  const renderIdentity = { modelId: workflow.modelId, modelName: renderModel?.name || workflow.name };
  const text = renderModel?.fixedPrompt || variation.versions[versionIndex].text;
  if (workflow.mapping.image && !entry.imageFile) {
    throw store.httpError(400, `"${workflow.name}" needs an input image (it has a Load Image node), but this take has none. Add an image on the Create page, or pick a text-to-image/video workflow.`);
  }
  const slots = workflow.mapping.images || [];
  // A place and a person, given to a workflow that takes the person alone: the person goes, not the place.
  const alone = usesPlaceAndPerson({ characterSheet: true }, entry.imageSlots) && renderModel?.characterSheet && !usesPlaceAndPerson(renderModel, slots) && entry.images?.[0];
  const firstFile = alone || entry.imageFile;
  const slotFiles = slots.map((t, i) => (i === 0 ? firstFile : alone ? null : entry.images?.[i - 1] || null));
  // Whether the person the card is made with is in what the workflow gets: if not, this render isn't called theirs.
  const shows = entry.person && ([entry.imageFile, ...(entry.images || [])].includes(entry.person.photo) ? entry.person.photo : entry.imageFile);
  if (shows && !(workflow.mapping.image ? [firstFile, ...slotFiles] : []).includes(shows)) renderIdentity.person = false;
  const missing = slots.findIndex((t, i) => i > 0 && !t.optional && !slotFiles[i]);
  if (missing > 0) throw store.httpError(400, `"${workflow.name}" needs a picture in its "${slots[missing].label || `Picture ${missing + 1}`}" slot, which this take has none for. Add it in step 3 on the Create page and Generate again.`);
  if (workflow.mapping.video && !entry.video?.file) {
    throw store.httpError(400, `"${workflow.name}" needs a motion video (it has a Load Video node), but this take has none. Add a motion video in step 3 on the Create page, then Generate again.`);
  }
  const base = settings.comfyUrl;
  const gpuMemory = (await comfy.status(base)).vramTotal; // (MiniMax H3 Image renders on a bigger canvas on a big card)
  const info = await checkWorkflowModels(workflow, base);
  let imageName = null;
  if (workflow.mapping.image && entry.imageFile) {
    // A take started from a render sends that original file (full size, lossless), not the smaller copy the LLM saw.
    const original = !alone && entry.source?.file ? within(store.RENDERS_DIR, entry.source.file) : null;
    const useOriginal = Boolean(original) && (await fs.access(original).then(() => true, () => false));
    const name = useOriginal ? entry.source.file : firstFile;
    const buf = await fs.readFile(useOriginal ? original : path.join(store.IMAGES_DIR, firstFile));
    const ext = name.split('.').pop().toLowerCase();
    imageName = await comfy.uploadImage(base, buf, `prompt-maker_${name}`, IMAGE_MIME[ext] || 'image/png');
  }
  // The other picture slots: each stored picture uploaded as it is.
  const imageNames = [imageName];
  for (const f of slotFiles.slice(1)) {
    if (!f) { imageNames.push(null); continue; }
    const buf = await fs.readFile(path.join(store.IMAGES_DIR, f)).catch(() => { throw store.httpError(404, 'One of this take\'s pictures is missing from the data folder.'); });
    imageNames.push(await comfy.uploadImage(base, buf, `prompt-maker_${f}`, IMAGE_MIME[f.split('.').pop()] || 'image/png'));
  }
  let videoName = null;
  // How many frames the motion video has: a workflow made of pieces gets as many as it needs, and one that loops over
  // the whole video says how many pieces it's on.
  let videoFrames = null, videoFps = null;
  if (workflow.mapping.video && entry.video?.file) {
    const file = store.videoPath(entry.video.file);
    await fs.access(file).catch(() => { throw store.httpError(404, 'This take\'s motion video is missing from the data folder.'); });
    // Asked of the file itself: a take saved before `uneven` was known doesn't have it.
    let info = await videotools.probe(file) || { seconds: entry.video.seconds, fps: entry.video.fps };
    // Wan Animate 2 takes the video's frames one for one: from a 60 fps phone video its 81 frames are 1.4 s, and the
    // moves play fast. From one whose frame rate changes as it plays, the clip (at the average rate) speeds up and
    // slows down. Over 30 fps or uneven, ComfyUI gets a steady copy (made for this render, then removed): at 24 fps,
    // or at the rate an uneven one keeps up all through when that's less (a faster copy would show a frame twice where
    // the video has a gap, then jump).
    const fps = Math.max(8, Math.min(24, Math.round(info?.uneven && info.steadyFps ? info.steadyFps : 24)));
    let copy = null;
    if (((info?.fps > 30 && fps < info.fps) || info?.uneven) && (await videotools.hasFfmpeg())) {
      copy = await videotools.retime(file, fps).catch(err => { console.warn(`Couldn't make a ${fps} fps copy of the motion video: ${err.message}`); return null; });
      if (copy) info = (await videotools.probe(copy)) || { seconds: info.seconds, fps };
    }
    try {
      const buf = await fs.readFile(copy || file);
      videoName = await comfy.uploadImage(base, buf, `prompt-maker_${copy ? entry.video.file.replace(/\.\w+$/, `.${fps}fps.mp4`) : entry.video.file}`, copy ? 'video/mp4' : VIDEO_MIME[entry.video.file.split('.').pop()] || 'video/mp4');
    } finally {
      if (copy) await store.removeFile(copy);
    }
    // Webcam WebMs often have timestamps but no duration in the header. Count frames in the
    // file sent, or use the browser's duration. entry.video.frames counts contact sheet pictures.
    const seconds = info?.seconds || entry.video.seconds;
    videoFps = info?.fps || entry.video.fps;
    videoFrames = info?.frames || (seconds && videoFps ? Math.round(seconds * videoFps) : null);
  }
  // 🎙 The spoken line goes in as the soundtrack; without one, the workflow's sound nodes are left out.
  let audioName = null;
  if (workflow.mapping.audio && entry.line?.file) {
    const file = await voice.clipPath(entry.line.file);
    const buf = file && (await fs.readFile(file).catch(() => null));
    if (!buf) throw store.httpError(404, 'This take\'s spoken line is missing from the data folder. Generate again to make it.');
    audioName = await comfy.uploadImage(base, buf, `prompt-maker_${entry.line.file}`, 'audio/wav');
  }
  const count = Math.min(BATCH_MAX, Math.max(1, Math.round(Number(body.count) || 1)));
  const pieces = videoFrames ? wf.loopPieces(workflow.prompt, videoFrames) : null;
  // A video in pieces: ComfyUI saves each piece and Prompt Maker joins them, which needs ffmpeg (see wf.splitPieces).
  const joinInApp = Boolean(pieces) && (await videotools.hasFfmpeg());
  // ⚙ This take's own settings: a size and seed of its own (else the set's size and the workflow's seed).
  const own = takeSize(body.size, entry, workflow);
  const fixedSeed = body.seed && typeof body.seed === 'object' && body.seed.mode === 'fixed' && Number.isSafeInteger(Number(body.seed.value)) && Number(body.seed.value) >= 0 ? Number(body.seed.value) : null;
  const fresh = body.newSeed === true || body.seed?.mode === 'random';
  const seedMode = fixedSeed != null ? 'fixed' : fresh ? 'random' : workflow.options?.seedMode || 'random';
  const seeds = fixedSeed != null ? Array.from({ length: count }, (_, i) => fixedSeed + i) : await wf.takeSeeds(workflow.id, count, { fresh }); // 🎲 New each render (a take's own choice, or Render again) is new whatever the workflow's own seed is set to
  if (fixedSeed != null) await wf.noteLastSeed(workflow.id, seeds.at(-1));
  // 🎨 Render again (Library): the new render joins the folder of the one it was made again from.
  // So does one made by changing the pose, sketch or scene behind a picture (that asks for no folder at all).
  // Any other goes into the folder that was open in the Library when it was asked for (body.folder; null: No folder).
  const like = fromRender || (typeof body.beside === 'string' && body.beside) || (body.folder === undefined && entry.changedFrom?.renderId);
  const folder = like ? await libraryFolders.folderOf(like).catch(() => null) : await libraryFolders.existing(body.folder);
  const stream = openRenderJob({ historyId: entry.id, index: body.index, take: variation.id, versionIndex, count, workflowId: workflow.id, workflowName: workflow.name, theme: entry.theme || '', ...renderIdentity, aspectRatio: own.aspectRatio, folder }, body.runId);
  stream.send({ type: 'start', runId: stream.runId, count, workflowName: workflow.name });
  // A page that named the job follows it over its one connection for all renders; else this request streams it.
  if (body.runId) sendJson(res, 200, { runId: stream.runId, count, workflowName: workflow.name });
  else watchRenderJob(stream.job, res);
  const clientId = comfy.newClientId();
  let loraFileInfo = null;
  for (let i = 0; i < count; i++) {
    if (stream.signal.aborted) break; // cancelled between two renders (while one was being copied or joined)
    if (i > 0 && !(await store.getHistory(entry.id))) break; // deleted meanwhile: its prompt isn't sent again
    const t0 = Date.now();
    let promptId = null;
    let releaseGpu;
    const onAbort = () => { if (promptId) comfy.cancel(base, promptId); };
    try {
      const seed = seeds[i];
      const built = wf.buildPrompt(workflow, {
        text,
        imageName,
        imageNames,
        imageLabels: (alone ? [entry.imageSlots[1]] : entry.imageSlots)?.map(s => s?.label),
        videoName,
        audioName,
        minSeconds: audioName && entry.line?.seconds ? Math.max(Math.ceil((entry.line.seconds + 1) * 10) / 10, entry.line.hold || 0) : 0,
        aspectRatio: own.aspectRatio,
        resolution: own.resolution,
        duration: own.duration,
        seed,
        videoFrames,
        videoFps,
        joinInApp,
        gpuMemory,
      }, info);
      const { prompt, applied, parts } = built;
      if (applied.size) stream.job.aspectRatio = applied.size; // the shape its live tile takes: the size it renders at
      models.applyFixes(prompt, models.checkModels(prompt, info).fixes); // files ComfyUI keeps in a subfolder
      // The workflow is built before a graphics card is taken: with this computer's card busy, a second card that can
      // make this very render (GPU Routing) takes it.
      releaseGpu = await acquireGpu('render', settings, { signal: stream.signal, onStatus: (title, wait) => stream.send(wait?.line ? { type: 'line', i } : { type: 'node', i, title }), second: () => comfy.secondCard(base, prompt) }); // line: another render (or the Brain) goes first
      // Which LoRA files it used (size and date), so a file replaced under the same name later shows.
      loraFileInfo ??= await comfy.loraFiles(base, (applied.loras || []).map(l => l.name)).catch(() => ({}));
      if (applied.loras?.length) applied.loras = applied.loras.map(l => (loraFileInfo[l.name] ? { ...l, file: loraFileInfo[l.name] } : l));
      const onSecond = releaseGpu.second ? `Rendering on ${releaseGpu.second.name}…` : ''; // the second graphics card makes this one
      promptId = await comfy.queuePrompt(base, prompt, clientId, releaseGpu.second ? { gpu_route: 'worker' } : null);
      renderedAt.set(workflow.id, Date.now());
      await store.noteRendering(promptId, { historyId: entry.id, index: body.index, take: variation.id, versionIndex, ...(fromRender ? { fromRender } : {}), ...(renderModel?.fixedPrompt ? { text } : {}), clientId, comfyUrl: base, ...renderIdentity, workflowId: workflow.id, workflowName: workflow.name, seedMode, overrides: workflow.overrides || {}, count, i, applied, parts: parts || null, inputs: [imageName, videoName, audioName].filter(Boolean), queuedAt: t0, asked: own, ...(audioName ? { lined: true } : {}), ...(folder ? { folder } : {}) }).catch(() => {});
      if (stream.signal.aborted) { // cancelled while ComfyUI was taking it
        await comfy.cancel(base, promptId);
        break;
      }
      stream.signal.addEventListener('abort', onAbort, { once: true });
      stream.send({ type: 'queued', i, applied });
      if (onSecond) stream.send({ type: 'node', i, title: onSecond });
      let lastPreview = 0;
      const done = await comfy.watch(base, promptId, clientId, prompt, {
        signal: stream.signal,
        pieces,
        parts: wf.pieceParts(prompt),
        onEvent: ev => {
          if (ev.type !== 'preview') { stream.send({ ...ev, i }); if (onSecond && ev.type === 'running') stream.send({ type: 'node', i, title: onSecond }); return; }
          if (Date.now() - lastPreview < 350) return;
          lastPreview = Date.now();
          stream.send({ type: 'preview', i, src: `data:${ev.mime};base64,${ev.data.toString('base64')}` });
        },
      });
      stream.signal.removeEventListener('abort', onAbort);
      const render = await keepRender({ settings, base, entry, index: body.index, take: variation.id, versionIndex, text, fromRender, wrote: variation.versions[versionIndex].text, workflow: { id: workflow.id, name: workflow.name, ...renderIdentity, seedMode, overrides: workflow.overrides || {} }, applied, parts, done, promptId, count, t0, stream, i, inputs: [imageName, videoName, audioName].filter(Boolean), lined: Boolean(audioName), folder, asked: own });
      await store.doneRendering(promptId).catch(() => {});
      stream.send({ type: 'render', i, render, folder });
    } catch (err) {
      stream.signal.removeEventListener('abort', onAbort);
      if (promptId) await store.doneRendering(promptId).catch(() => {});
      if (err.name === 'AbortError' || stream.signal.aborted) {
        if (promptId) await comfy.cancel(base, promptId);
        break;
      }
      stream.send({ type: 'error', i, message: memoryError(err).message });
      break;
    } finally { releaseGpu?.(); }
  }
  stream.end();
}

// What ComfyUI made for one render: copied into the renders folder (pieces joined into one video), recorded on its
// take, and ComfyUI's copy removed when Clean up is on. Shared by renders followed from the start and renders picked
// up again after Prompt Maker restarted (adoptRenders). Returns the render it recorded.
// The take a render is saved on, by its id (`take`; without one, by the position it started from). One made again
// from a Library picture (🎨 Render again): the take that holds that picture now, wherever it has moved to (a take
// before it deleted, in any window). If the picture itself was deleted meanwhile, the take is the one at the
// position it started from, when that take still has the prompt it was drawn from; otherwise its take is gone
// (-1), and the render is thrown away, never put on a neighbour. (After a restart the prompt isn't known: the
// position, as for an ordinary render.)
function takeNow(e, index, { fromRender = null, wrote = null, take = null } = {}) {
  const takes = e.variations || [];
  if (!fromRender) return store.takeAt(e, { take, index });
  const at = takes.findIndex(v => (v.renders || []).some(r => r.id === fromRender));
  if (at >= 0) return at;
  if (take != null) return store.takeAt(e, { take });
  const there = takes[index];
  return there && (wrote == null || (there.versions || []).some(x => x.text === wrote)) ? index : -1;
}
async function keepRender({ settings, base, entry, index, versionIndex, text, workflow, applied, parts, done, promptId, count, t0, stream, i, inputs, lined = false, folder = null, asked = null, fromRender = null, wrote = null, take = null }) {
      const outputs = comfy.outputFiles(done);
      if (!outputs.length) throw store.httpError(502, 'ComfyUI finished but saved no image, video or audio. Does the workflow end in a Save node?');
      const id = crypto.randomUUID();
      const files = [];
      const copies = [];
      // ComfyUI reuses its numbers (ComfyUI_00001_.png) once files are gone, so copies get their own names.
      const named = [store.slugify(workflow.modelName || entry.modelName), store.slugify(entry.theme || 'from-image').slice(0, 40), applied.seed ?? null, id.slice(0, 6)].filter(x => x !== null && x !== '').join('_');
      if (parts) {
        stream.send({ type: 'node', i, title: 'Joining the pieces into one video…' });
        const file = await joinPieces(base, settings, parts, outputs, `${id}_0`, entry.video?.file ? store.videoPath(entry.video.file) : null, copies);
        files.push({ file, kind: 'video', name: `${named}${path.extname(file)}` });
      }
      for (const [n, out] of (parts ? [] : outputs).entries()) {
        const ext = (path.extname(out.filename).toLowerCase() || '.bin').replace(/[^.\w]/g, '');
        const file = `${id}_${n}${ext}`;
        const buf = await comfy.download(base, out);
        await fs.writeFile(path.join(store.RENDERS_DIR, file), buf);
        const original = comfy.fingerprint(buf);
        copies.push(original);
        files.push({ file, kind: out.kind, name: `${named}${outputs.length > 1 ? `-${n + 1}` : ''}${ext}`, original });
        if (settings.comfyCleanup) {
          await removeComfyCopy(settings, base, out, buf.length).catch(err => console.warn(`Couldn't remove ${out.filename} from ComfyUI's output folder: ${err.message}`));
        }
      }
      // 🎙 A clip with a line ends when the line ends: the model is asked for the line plus a second and may go on past
      // the words (MiniMax H3 keeps talking, in made-up ones), so what comes after the last word is cut off.
      let cut = null;
      const clip = lined && entry.line?.seconds > 0 ? files.find(f => f.kind === 'video') : null;
      if (clip) {
        const full = path.join(store.RENDERS_DIR, clip.file);
        const to = Math.max(Math.round((entry.line.seconds + 0.35) * 100) / 100, entry.line.hold || 0); // (hold: a scene goes on after its line)
        const long = await videotools.probe(full).catch(() => null);
        if (long?.seconds > to + 0.25) {
          stream.send({ type: 'node', i, title: 'Cutting the clip to the line…' });
          let trimmed = null;
          try {
            trimmed = await videotools.trim(full, 0, to);
            await store.removeFile(full);
            await fs.rename(trimmed, full);
            cut = { from: Math.round(long.seconds * 10) / 10, to };
          } catch (err) {
            console.warn(`Couldn't cut ${clip.file} to its line: ${err.message}`);
            if (trimmed) await store.removeFile(trimmed).catch(() => {});
          }
        }
      }
      // The size it really came out at: a workflow may round what was asked for (to a multiple of 16, say).
      const made = files[0] && files[0].kind !== 'audio' ? await videotools.probe(path.join(store.RENDERS_DIR, files[0].file)).catch(() => null) : null;
      if (made?.width && made?.height) applied.size = `${made.width}×${made.height}`;
      const render = {
        id,
        promptId,
        versionIndex,
        text,
        brain: entry.variations[index].versions[versionIndex].llmName || entry.variations[index].versions[versionIndex].llmModel || (entry.manual ? null : entry.llmName || entry.llmModel || null),
        workflowId: workflow.id,
        workflowName: workflow.name,
        modelId: workflow.modelId,
        modelName: workflow.modelName,
        ...(workflow.person === false ? { person: false } : {}), // (the person of its card was not in what this workflow got)
        seed: applied.seed ?? null,
        sampler: applied.sampler,
        steps: applied.steps,
        cfg: applied.cfg,
        ...(applied.settings ? { settings: applied.settings } : {}),
        ...(applied.pieces ? { pieces: applied.pieces } : {}),
        ...(files[0]?.kind === 'video' && made?.fps ? { fps: made.fps } : {}),
        ...(files[0]?.kind === 'video' && made?.seconds ? { playSeconds: made.seconds } : {}),
        size: applied.size || null,
        // What was asked for (shape, size, duration): the size it came out at can differ (rounded, or enlarged).
        ...(asked ? { asked: { aspectRatio: asked.aspectRatio || null, resolution: asked.resolution || null, duration: asked.duration || null } } : {}),
        aspect: applied.aspect || null,
        frames: applied.frames || null,
        duration: applied.duration || null,
        ...(applied.loras?.length ? { loras: applied.loras } : {}),
        // The rest of the setup, so opening this from History can put it all back.
        count,
        seedMode: workflow.seedMode,
        overrides: workflow.overrides,
        files,
        createdAt: new Date().toISOString(),
        secs: t0 ? Math.round((Date.now() - t0) / 100) / 10 : null,
        ...(cut ? { cut } : {}),
      };
      try {
        await store.updateHistory(entry.id, e => {
          const at = takeNow(e, index, { fromRender, wrote, take });
          if (at < 0) throw store.httpError(404, 'That take was deleted.');
          (e.variations[at].renders ||= []).push(render);
        });
      } catch (err) {
        if (err.status !== 404) throw err;
        // The take was deleted while this rendered: none of it is kept, here or in ComfyUI.
        await store.removeRenderFiles([render]);
        await forgetInComfy(settings, { promptIds: [promptId], copies, inputs, rest: await store.everyEntry() });
        throw store.httpError(404, 'That take was deleted, so its render was thrown away.');
      }
      if (folder) await libraryFolders.move([render.id], folder).catch(err => console.warn(`Couldn't put a render in its folder: ${err.message}`));
  return render;
}

// Renders Prompt Maker sent to ComfyUI before it stopped (a restart, an update, a crash): each is followed again, the
// way it would have been, and kept on its take, whether it's still running or ComfyUI finished it meanwhile. One that
// ComfyUI no longer has (it restarted too) is let go. Renders of a ×2–×4 that hadn't been sent yet aren't sent now.
// Finish a picture (lib/finish.js): what it needs from here.
finish.setUp({
  settings: () => store.getSettings(),
  workflows: async () => (await Promise.all((await wf.listWorkflows()).map(w => wf.getWorkflow(w.id)))).filter(Boolean),
  info: async (fresh = false) => comfy.objectInfo((await store.getSettings()).comfyUrl, { fresh }),
  cant: async () => { if (!health.at) await checkAllWorkflows(await store.getSettings()); return new Set(health.workflows.map(w => w.id)); },
  near: settings => comfy.onThisComputer(settings.comfyUrl),
  lacks: async (flow, again) => { const r = await workflowModels(flow, (await store.getSettings()).comfyUrl, { again }); return r.checked ? { missing: r.missing, nodes: r.nodes } : null; },
  gpu: (settings, { signal, onStatus }) => acquireGpu('render', settings, { signal, onStatus }),
  // The words that switch its LoRAs on, where the picture was asked for with them.
  lead: async (render, flow) => {
    if (render?.workflowId !== flow.id) return '';
    const said = String(render.text || '').toLowerCase(), all = (await Promise.all((render.loras || []).map(l => loras.wordsOf(l.name)))).flat();
    return [...new Set(all.filter(w => said.includes(w.toLowerCase())))].join(', ');
  },
  // (trial: only to see whether it could be asked; whether ComfyUI has its files doesn't matter then.)
  graph: async (flow, { words, seed, render, image, trial = false }) => {
    const workflow = render?.workflowId === flow.id ? wf.asMade(flow, render) : flow;
    if (trial) return wf.buildPrompt(workflow, { text: words, seed, imageNames: [image] }, await comfy.objectInfo((await store.getSettings()).comfyUrl).catch(() => null)).prompt;
    const info = await checkWorkflowModels(workflow, (await store.getSettings()).comfyUrl);
    const { prompt } = wf.buildPrompt(workflow, { text: words, seed, imageNames: [image] }, info);
    models.applyFixes(prompt, models.checkModels(prompt, info).fixes);
    return prompt;
  },
  forget: async (settings, promptId, inputs) => forgetInComfy(settings, { promptIds: [promptId], inputs, rest: [] }),
});
const tidyFinish = () => finish.tidy().catch(err => console.warn(`Couldn't tidy the repairs of pictures: ${err.message}`));

const adopting = new Set();
async function adoptRenders(settings) {
  const all = await store.listRendering().catch(() => ({}));
  for (const [promptId, rec] of Object.entries(all)) {
    if (adopting.has(promptId)) continue;
    adopting.add(promptId);
    adoptRender(settings, promptId, rec).catch(err => console.warn(`Couldn't pick up a render after the restart: ${err.message}`)).finally(() => adopting.delete(promptId));
  }
}
async function adoptRender(settings, promptId, rec) {
  if (rec.finish) return finish.adopt(settings, promptId, rec);
  const base = rec.comfyUrl || settings.comfyUrl;
  const entry = await store.getHistory(rec.historyId || '');
  const at = entry ? takeNow(entry, rec.index, { fromRender: rec.fromRender || null, take: rec.take ?? null }) : -1;
  const variation = entry?.variations?.[at];
  const known = (await comfy.history(base, promptId).catch(() => null)) || (await comfy.queuePosition(base, promptId).catch(() => -1)) >= 0;
  if (!variation || !known) {
    if (!variation && known) await forgetInComfy(settings, { promptIds: [promptId], copies: [], inputs: rec.inputs || [], rest: await store.everyEntry() }).catch(() => {});
    return store.doneRendering(promptId);
  }
  const versionIndex = variation.versions[rec.versionIndex] ? rec.versionIndex : variation.versions.length - 1;
  const stream = openRenderJob({ historyId: entry.id, index: at, take: variation.id, versionIndex, count: 1, workflowId: rec.workflowId, workflowName: rec.workflowName, theme: entry.theme || '', modelName: rec.modelName || entry.modelName, modelId: rec.modelId || entry.modelId, aspectRatio: rec.applied?.size || entry.aspectRatio, folder: rec.folder || null });
  stream.send({ type: 'start', runId: stream.runId, count: 1, workflowName: rec.workflowName });
  const onAbort = () => comfy.cancel(base, promptId);
  stream.signal.addEventListener('abort', onAbort, { once: true });
  try {
    const queued = await comfy.queueItem(base, promptId).catch(() => null);
    const graph = queued?.[2] || (await comfy.history(base, promptId).catch(() => null))?.prompt?.[2] || {};
    stream.send({ type: 'queued', i: 0, applied: rec.applied || {} });
    const done = await comfy.watch(base, promptId, rec.clientId, graph, { signal: stream.signal, parts: rec.parts, onEvent: ev => { if (ev.type !== 'preview') stream.send({ ...ev, i: 0 }); } });
    stream.signal.removeEventListener('abort', onAbort);
    const render = await keepRender({ settings, base, entry, index: at, take: variation.id ?? null, versionIndex, fromRender: rec.fromRender || null, text: rec.text ?? variation.versions[versionIndex].text, workflow: { id: rec.workflowId, name: rec.workflowName, modelId: rec.modelId, modelName: rec.modelName, ...(rec.person === false ? { person: false } : {}), seedMode: rec.seedMode || 'random', overrides: rec.overrides || {} }, applied: { ...(rec.applied || {}) }, parts: rec.parts, done, promptId, count: rec.count || 1, t0: rec.queuedAt || Date.now(), stream, i: 0, inputs: rec.inputs || [], lined: rec.lined === true, folder: rec.folder || null, asked: rec.asked || null });
    stream.send({ type: 'render', i: 0, render, folder: rec.folder || null });
  } catch (err) {
    stream.signal.removeEventListener('abort', onAbort);
    if (err.name !== 'AbortError' && !stream.signal.aborted) stream.send({ type: 'error', i: 0, message: err.message });
  } finally {
    await store.doneRendering(promptId).catch(() => {});
    stream.end();
  }
}

// How a clip of a film is shown: a picture, filling its shape, and how it begins (lib/films.js).
const joining = new Map(); // the films that are being made, and the videos that come in: name → { share, stop }
const stoppedEarly = new Set();
// Something long that the page can ask about and stop, by the name it gave it: work({ share, stop }).
async function asJob(name, work) {
  const job = { share: 0, stop: new AbortController() }, called = PAGE_ID.test(name) && !joining.has(name) ? name : crypto.randomUUID();
  if (stoppedEarly.delete(called)) job.stop.abort(); // (Stop was faster than the film)
  joining.set(called, job);
  try { return await work(job); } finally { joining.delete(called); }
}
const ownPicture = url => ({ name: url.searchParams.get('name'), width: Number(url.searchParams.get('width')), height: Number(url.searchParams.get('height')) });
const clipLook = c => Object.fromEntries(['still', 'fit', 'view', 'join', 'joinFor'].filter(k => c[k] !== undefined).map(k => [k, c[k]]));
// Whole renders, or the clips of a film, as one new video in the Library. job: says how far it is, and stops it.
async function joinVideos(body, job) {
  const editing = Array.isArray(body.clips);
  const requested = editing ? body.clips : (Array.isArray(body.ids) ? body.ids : []).map(id => ({ id: String(id) }));
  if (requested.length < (editing ? 1 : 2)) throw store.httpError(400, 'Pick at least two videos to join, or one clip to edit.');
  if (requested.length > 60) throw store.httpError(400, 'Use up to 60 clips in one video.');
  if (requested.some(c => !c || typeof c.id !== 'string' || !c.id || (c.file != null && typeof c.file !== 'string') || (c.start != null && (!Number.isFinite(c.start) || c.start < 0)) || (c.end != null && (!Number.isFinite(c.end) || c.end <= (c.start ?? 0))) || (c.clip !== undefined && !PAGE_ID.test(c.clip)) || (c.talks !== undefined && typeof c.talks !== 'boolean') || (editing && !validClip({ id: 'checked', render: c.id, file: c.file || 'whole', start: c.start ?? 0, end: c.end ?? null, ...(c.gain === undefined ? {} : { gain: c.gain }), ...clipLook(c) })))) throw store.httpError(400, 'Check each clip’s video, start and end.');
  const ids = requested.map(c => c.id);
  if (!(await videotools.hasFfmpeg())) throw store.httpError(400, 'Joining videos needs ffmpeg on this computer (see Settings → Services).');
  const all = await store.listHistory();
  const parts = ids.map((id, i) => {
    for (const e of all) for (const v of e.variations) for (const r of v.renders || []) if (r.id === id || (!editing && r.id.startsWith(id))) return { e, r, file: r.files.find(f => f.kind === (requested[i].still ? 'image' : 'video') && (!requested[i].file || f.file === requested[i].file)) };
    return null;
  });
  const lost = parts.findIndex(x => !x);
  if (lost >= 0) throw store.httpError(404, `There's no render with the id ${ids[lost]}.`);
  const still = parts.find(x => !x.file);
  if (still && editing) throw store.httpError(400, 'One of the chosen video files is no longer available. Refresh your videos and choose it again.');
  if (still) throw store.httpError(400, `“${(still.e.theme || 'from an image').slice(0, 40)}” (take ${still.e.variations.findIndex(v => (v.renders || []).includes(still.r)) + 1}) is a picture, not a video.`);
  // What is heard under them (public/film-sound.js): each sound says which clip it goes with, so the clips have names here.
  const clips = requested.map((c, i) => ({ id: c.clip ?? `clip${i}`, start: c.start, end: c.end, ...(c.gain !== undefined ? { gain: c.gain } : {}), ...clipLook(c), talks: c.still ? false : c.talks ?? Boolean(parts[i].e.line) }));
  const heard = body.sounds ?? [], dip = body.dip !== false;
  if (!validSounds(heard, clips) || clips.some(c => c.gain !== undefined && !(c.gain >= 0 && c.gain <= 1)) || new Set(clips.map(c => c.id)).size !== clips.length) throw store.httpError(400, 'One of the sounds of this film can’t be used. Take it out and put it in again.');
  const have = new Map((heard.length ? await sounds.list() : []).map(s => [s.id, { file: path.join(store.SOUNDS_DIR, s.file), seconds: s.seconds, loop: Boolean(s.options?.loop) }]));
  if (heard.some(s => !have.has(s.sound))) throw store.httpError(404, 'One of the sounds of this film was deleted. Take it out, or bring it back from Recently deleted on the Voices & sound page.');
  // The words on it, as the page drew them (public/film-words.js).
  const words = { shape: body.shape || undefined, titles: body.titles?.length ? body.titles : undefined, captions: body.captions || undefined };
  if (!validWords(words, new Set(clips.map(c => c.id)))) throw store.httpError(400, 'One of the titles or subtitles of this film can’t be used. Take it out and put it in again.');
  const fps = body.fps ?? FPS;
  if (!RATES.includes(fps)) throw store.httpError(400, `A film has ${RATES.join(', ')} pictures a second.`);
  const id = crypto.randomUUID();
  const file = `${id}_1.mp4`;
  const t0 = Date.now(), since = store.timesErased();
  const drawn = await wordPictures(body.drawn, words.titles || []);
  try {
    await videotools.concat(clips.map((c, i) => ({ ...c, file: path.join(store.RENDERS_DIR, parts[i].file.file) })), path.join(store.RENDERS_DIR, file), { sounds: heard, dip, soundOf: id => have.get(id), shape: words.shape, ...drawn.for, fps, even: body.even === true, signal: job.stop.signal, share: n => { job.share = n; } });
  } finally { await drawn.done(); }
  const info = await videotools.probe(path.join(store.RENDERS_DIR, file));
  if (job.stop.signal.aborted) { await store.removeFile(path.join(store.RENDERS_DIR, file)); throw videotools.halt(); }
  const now = new Date().toISOString();
  const title = String(body.title || '').trim().slice(0, 120) || `Joined: ${parts.length} videos`;
  const render = {
    id, text: title, workflowName: 'Joined in Prompt Maker', seed: null, count: 1,
    size: info?.width ? `${info.width}×${info.height}` : null, duration: info?.seconds ? `${Math.round(info.seconds * 10) / 10}s` : null,
    joined: parts.map((x, i) => ({ entryId: x.e.id, renderId: x.r.id, file: x.file.file, ...(editing ? { start: requested[i].start ?? 0, end: requested[i].end ?? null, ...(requested[i].clip ? { clip: requested[i].clip } : {}), ...(requested[i].gain !== undefined ? { gain: requested[i].gain } : {}), ...(requested[i].talks !== undefined ? { talks: requested[i].talks } : {}), ...clipLook(requested[i]) } : {}) })),
    ...(heard.length ? { sounds: heard } : {}), ...(dip ? {} : { dip }), ...Object.fromEntries(Object.entries(words).filter(([, v]) => v)), ...(body.even === true ? { even: true } : {}), ...(fps === FPS ? {} : { fps }),
    files: [{ file, kind: 'video', name: `${store.slugify(title).slice(0, 40) || 'joined'}_${id.slice(0, 6)}.mp4` }],
    createdAt: now, secs: Math.round((Date.now() - t0) / 100) / 10,
  };
  const entry = await store.addHistory({ since, modelId: 'joined', modelName: 'Joined video', modelKind: 'video', theme: title, joined: true, variations: [{ versions: [{ text: title, instruction: null, createdAt: now }], renders: [render] }] })
    .catch(async err => { await store.removeFile(path.join(store.RENDERS_DIR, file)); throw err; });
  let folder = await libraryFolders.existing(body.folder); // the one that was open when it was asked for
  if (folder) await libraryFolders.move([render.id], folder).catch(err => { folder = null; console.warn(`Couldn't put a joined video in its folder: ${err.message}`); });
  return { entry, render, folder, seconds: info?.seconds || null };
}
// The words of a film, drawn by the page at the size of the film: drawn = { titles: { id: { left, top, png } }, captions:
// { top, pngs, all: [{ i, at, till }] } }. As files for ffmpeg, in a folder of their own that done() clears away.
async function wordPictures(drawn, titles) {
  const bad = () => store.httpError(400, 'The words of this film couldn’t be drawn. Reload the page (Ctrl+R) and try again.');
  const shown = titles.filter(shows), captions = drawn?.captions?.all?.length ? drawn.captions : null;
  if (drawn?.captions && !Array.isArray(drawn.captions.all)) throw bad();
  if (!shown.length && !captions) return { for: {}, done() {} };
  const near = n => Number.isInteger(n) && Math.abs(n) < 20000, dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prompt-maker-words-')), done = () => fs.rm(dir, { recursive: true, force: true });
  const keep = async (name, png) => {
    const bytes = Buffer.from(typeof png === 'string' ? png : '', 'base64'), info = pngInfo(bytes);
    if (!info || info.width * info.height > 5e7) throw bad();
    await fs.writeFile(path.join(dir, name), bytes);
    return { file: path.join(dir, name), ...info };
  };
  try {
    const out = { titles: [] };
    for (const [i, t] of shown.entries()) {
      const d = drawn?.titles?.[t.id];
      if (d === null) continue; // (its moment was cut out of the film)
      if (!d || !near(d.left) || !near(d.top)) throw bad();
      out.titles.push({ ...t, left: d.left, top: d.top, file: (await keep(`title${i}.png`, d.png)).file });
    }
    if (captions) {
      const { all, pngs, top } = captions;
      if (!Array.isArray(pngs) || !Array.isArray(all) || !pngs.length || pngs.length > 5000 || !near(top) || all.length > 20000 || all.some((c, i) => !c || !Number.isInteger(c.i) || !pngs[c.i] || !Number.isFinite(c.at) || !Number.isFinite(c.till) || c.at < (all[i - 1]?.till ?? 0) - 1e-6 || c.till <= c.at || c.till > 1e6)) throw bad();
      const strips = [];
      for (const [i, png] of pngs.entries()) strips.push(await keep(`said${i}.png`, png));
      const { width, height } = strips[0], blank = path.join(dir, 'blank.png');
      if (strips.some(s => s.width !== width || s.height !== height)) throw bad();
      await fs.writeFile(blank, await encodePng({ width, height, data: new Uint8Array(width * height * 4) }));
      out.captions = { y: top, blank, all: all.map(c => ({ at: c.at, till: c.till, file: strips[c.i].file })) };
    }
    return { for: out, done };
  } catch (err) { await done(); throw err; }
}
// The pieces of a long video, saved one by one in ComfyUI (wf.splitPieces), downloaded and joined into one video in the
// renders folder, with the motion video's sound if the workflow had it. Returns the file's name. ComfyUI's copies of
// the pieces go (with Clean up ComfyUI's output folder on) only once the video is safely joined.
async function joinPieces(base, settings, parts, outputs, name, motionVideo, copies) {
  const files = parts.saves.map(node => outputs.find(o => o.node === node && o.kind === 'video'));
  const missing = files.filter(f => !f).length;
  if (missing) throw store.httpError(502, `ComfyUI saved ${files.length - missing} of the ${files.length} pieces of this video, so they can't be joined into one.`);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prompt-maker-pieces-'));
  try {
    const local = [];
    for (const [k, out] of files.entries()) {
      const buf = await comfy.download(base, out);
      const file = path.join(dir, `${String(k + 1).padStart(3, '0')}${path.extname(out.filename).toLowerCase() || '.mp4'}`);
      await fs.writeFile(file, buf);
      local.push(file);
      copies.push(comfy.fingerprint(buf));
    }
    const file = `${name}${path.extname(local[0])}`;
    try {
      await videotools.join(local, path.join(store.RENDERS_DIR, file), { audioFrom: parts.audio ? motionVideo : null });
    } catch (err) {
      await store.removeFile(path.join(store.RENDERS_DIR, file)).catch(() => {});
      throw store.httpError(502, `Couldn't join the ${files.length} pieces into one video (${err.message}). They're still in ComfyUI's output folder.`);
    }
    if (settings.comfyCleanup) {
      for (const [k, out] of files.entries()) {
        const size = (await fs.stat(local[k])).size;
        await removeComfyCopy(settings, base, out, size).catch(err => console.warn(`Couldn't remove ${out.filename} from ComfyUI's output folder: ${err.message}`));
      }
    }
    return file;
  } finally {
    await store.removeDir(dir).catch(() => {});
  }
}

// A render keeps going when the page that started it closes or reloads: the page only watches it, and can pick it
// up again (GET /api/renders, then its events). Stop and ✕ cancel it through /api/runs/:id/cancel.
// Each job keeps its events to replay to a page that comes back, except previews: only the latest per render.
// A page follows all its renders over one connection (/api/renders/stream: every job's events, with their runId),
// because a browser only opens a few connections to one server: one per render left none for Stop or Cancel once
// several rendered at once. It catches up on a job with /api/renders/:id/events; an event's n (counting up per job)
// tells it what it already has.
const renderJobs = new Map();
const renderHubs = new Set();

function watchAllRenders(res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  res.write('{"type":"hello"}\n');
  renderHubs.add(res);
  const alive = setInterval(() => res.write('{"type":"ping"}\n'), 25_000);
  res.on('close', () => { clearInterval(alive); renderHubs.delete(res); });
}

// runId: the page's own id for the job (so it can listen for it before asking), unless it's taken.
const calledOff = new Set(); // renders stopped while they were still being prepared
function openRenderJob(meta, wantedId = null) {
  const controller = new AbortController();
  const runId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(wantedId || '') && !renderJobs.has(wantedId) && !runs.has(wantedId) ? wantedId : crypto.randomUUID();
  const job = { ...meta, runId, events: [], previews: new Map(), watchers: new Set(), seq: 0, done: false, startedAt: Date.now(), now: { i: 0, finished: 0, pct: null, stage: 'Waiting for ComfyUI…' } };
  runs.set(runId, controller);
  renderJobs.set(runId, job);
  if (calledOff.delete(runId)) controller.abort();
  // What the Rendering panel shows: which render of the job, how far, doing what.
  const track = ev => {
    const now = job.now;
    if (ev.i != null && ev.type !== 'render' && ev.type !== 'preview') { if (ev.i !== now.i) Object.assign(now, { pct: null }); now.i = ev.i; }
    if (ev.type !== 'preview' && ev.type !== 'line') now.line = false; // its turn came
    if (ev.type === 'line') Object.assign(now, { line: true, stage: 'In line: starts when the one before is done' });
    else if (ev.type === 'queued') now.stage = ev.position > 1 ? `Waiting: ${ev.position - 1} ahead in ComfyUI` : ev.position === 1 ? 'Next up in ComfyUI' : 'Sent to ComfyUI…';
    else if (ev.type === 'running') Object.assign(now, { stage: 'Starting…', pct: 0 });
    else if (ev.type === 'node') now.stage = ev.title;
    else if (ev.type === 'progress' && ev.max) now.pct = Math.round(ev.overall ?? (ev.value / ev.max) * 100);
    else if (ev.type === 'render') Object.assign(now, { finished: now.finished + 1, pct: null, stage: 'Saving…' });
    else if (ev.type === 'error') now.stage = `⚠️ ${ev.message}`;
  };
  const send = ev => {
    const obj = { ...ev, n: ++job.seq };
    track(obj);
    if (obj.type === 'preview') job.previews.set(obj.i, obj);
    else job.events.push(obj);
    for (const res of job.watchers) if (!res.writableEnded) res.write(JSON.stringify(obj) + '\n');
    const tagged = JSON.stringify({ ...obj, runId }) + '\n';
    for (const res of renderHubs) if (!res.writableEnded) res.write(tagged);
  };
  const end = () => {
    job.done = true;
    runs.delete(runId);
    for (const res of job.watchers) res.end();
    for (const res of renderHubs) if (!res.writableEnded) res.write(JSON.stringify({ type: 'end', runId }) + '\n');
    setTimeout(() => renderJobs.delete(runId), 60_000); // a page reloading right now still gets the ending
  };
  return { send, end, runId, signal: controller.signal, job };
}

function watchRenderJob(job, res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  for (const ev of [...job.events, ...job.previews.values()]) res.write(JSON.stringify(ev) + '\n');
  if (job.done) return res.end();
  job.watchers.add(res);
  res.on('close', () => job.watchers.delete(res));
}

// When this server started: Create's "This session" box shows the renders made since then.
const STARTED_AT = new Date().toISOString();
// The version people see in Settings (for bug reports): package.json's, plus the exact commit when run from git.
const VERSION = await (async () => {
  const { version } = JSON.parse(await fs.readFile(path.join(import.meta.dirname, 'package.json'), 'utf8'));
  const git = path.join(import.meta.dirname, '.git');
  const head = (await fs.readFile(path.join(git, 'HEAD'), 'utf8').catch(() => '')).trim();
  const ref = head.startsWith('ref: ') ? head.slice(5) : '';
  const sha = ref ? (await fs.readFile(path.join(git, ref), 'utf8').catch(async () => {
    const packed = await fs.readFile(path.join(git, 'packed-refs'), 'utf8').catch(() => '');
    return packed.split('\n').find(l => l.endsWith(` ${ref}`))?.split(' ')[0] || '';
  })).trim() : head;
  return /^[0-9a-f]{7,}$/.test(sha) ? `${version} (${sha.slice(0, 7)})` : version;
})();

// ---------- routing ----------

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  const m = req.method;
  let match;
  // Your renders, pictures and videos are as private as the API: another website can't fetch them either.
  if (/^\/(api|renders|videos|images|people|sketch-pictures|sounds|voice)\//.test(p) && !isTrustedRequest(req, HOST)) return sendJson(res, 403, { error: 'Forbidden' });

  if (p === '/api/models' && m === 'GET') return sendJson(res, 200, (await store.listModels()).map(x => ({ ...x, family: loras.familyOf(x) })));
  if (p === '/api/models' && m === 'POST') {
    const body = await readBody(req);
    const items = Array.isArray(body) ? body : [body];
    const overwrite = url.searchParams.get('overwrite') === '1';
    const saved = [];
    for (const item of items) saved.push(await store.saveModel(item, { overwrite }));
    return sendJson(res, 200, Array.isArray(body) ? saved : saved[0]);
  }
  if (p === '/api/models/draft' && m === 'POST') return draftGuide(req, res);
  if (p === '/api/surprise' && m === 'POST') return surprise(req, res);
  if (p === '/api/chains' && m === 'GET') return sendJson(res, 200, await store.listChains());
  if (p === '/api/chains' && m === 'POST') return sendJson(res, 200, await store.saveChain(await readBody(req), { overwrite: url.searchParams.get('overwrite') === '1' }));
  if ((match = p.match(/^\/api\/chains\/([\w-]+)$/)) && m === 'DELETE') {
    await store.deleteChain(match[1]);
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/models/hidden' && m === 'GET') return sendJson(res, 200, await store.hiddenBuiltins());
  // ⬇ Model files: every model file every workflow of every model needs, present or not, with its link and size.
  if (p === '/api/models/files' && m === 'GET') return sendJson(res, 200, await modelFiles(await store.getSettings(), { sizes: url.searchParams.has('sizes'), fresh: url.searchParams.has('fresh'), disk: url.searchParams.has('disk') }));
  // 🗑 there: delete model files from the disk, and how far a delete that takes a while is.
  if (p === '/api/models/files/delete' && m === 'POST') return sendJson(res, 200, await deleteModelFiles(await store.getSettings(), await readBody(req)));
  if (p === '/api/models/files/delete' && m === 'GET') {
    if (models.removalStatus()?.state === 'done') await afterRemoval;
    return sendJson(res, 200, models.removalStatus() || { state: 'none' });
  }
  // 🛡 How far the DoD wipe of a delete you started is (its progress bar): { state: 'idle' | 'running' | 'done', … }.
  if (p === '/api/wipe' && m === 'GET') return sendJson(res, 200, store.wipeProgress());
  // 🗑 in the Brain menu: a Brain's files on this computer, and deleting them (followed with GET /api/models/files/delete).
  if (p === '/api/brains/files' && m === 'GET') return sendJson(res, 200, await brainFiles((await store.getSettings()).lmStudioUrl, url.searchParams.get('id') || ''));
  if (p === '/api/brains/delete' && m === 'POST') return sendJson(res, 200, await deleteBrain(await store.getSettings(), await readBody(req)));
  // 🆕 A newer version of a model that lives on Civitai, ✨ Set it up, and "Not now"; and ✨ Set it up on a model file
  // you downloaded yourself.
  if (p === '/api/models/versions' && m === 'GET') return sendJson(res, 200, await versionNews(await store.getSettings(), { fresh: url.searchParams.has('fresh') }));
  if (p === '/api/models/versions/add' && m === 'POST') return sendJson(res, 200, await addVersion(await store.getSettings(), await readBody(req)));
  if (p === '/api/models/versions/skip' && m === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, await loras.skipModelVersion(body.civitaiId, body.versionId, body.on !== false));
  }
  if (p === '/api/models/files/adopt' && m === 'POST') return sendJson(res, 200, await adoptFile(await store.getSettings(), await readBody(req)));
  // Newer versions of the model files that are here (lib/models.js: fileUpdates).
  if (p === '/api/models/updates' && m === 'POST') {
    const body = await readBody(req);
    const { comfy: up, folders, files } = await filesHere(await store.getSettings());
    if (!folders) return sendJson(res, 200, { files: {}, unread: 0, offline: false, comfy: up, local: false });
    return sendJson(res, 200, { ...(await models.fileUpdates(files, folders, { identify: Boolean(body.identify), fresh: Boolean(body.fresh) })), comfy: true, local: true });
  }
  if (p === '/api/models/updates/skip' && m === 'POST') {
    const body = await readBody(req);
    const { folders, files } = await filesHere(await store.getSettings());
    const f = files.find(x => x.file === body.file);
    if (!folders || !f) return sendJson(res, 404, { error: "That file isn't one of ComfyUI's any more." });
    return sendJson(res, 200, await models.skipUpdate(f, folders, body.on !== false));
  }
  // Your Hugging Face account, for the files behind one (⬇ Model files): connect with a token, see who, forget it.
  if (p === '/api/huggingface' && m === 'GET') return sendJson(res, 200, await models.hfStatus());
  if (p === '/api/huggingface' && m === 'POST') return sendJson(res, 200, await models.hfConnect((await readBody(req)).token));
  if (p === '/api/huggingface' && m === 'DELETE') return sendJson(res, 200, await models.hfForget());
  if ((match = p.match(/^\/api\/models\/([\w-]+)\/reset$/)) && m === 'POST') return sendJson(res, 200, await store.resetModel(match[1]));
  if ((match = p.match(/^\/api\/models\/([\w-]+)$/))) {
    const id = match[1];
    if (m === 'GET') {
      const model = await store.getModel(id);
      return model ? sendJson(res, 200, model) : sendJson(res, 404, { error: 'Model not found' });
    }
    if (m === 'PUT') {
      const body = await readBody(req);
      // A changed name/id renames the file; refuse to clobber a different existing model.
      const renamed = store.slugify(body.id || body.name) !== id;
      return sendJson(res, 200, await store.saveModel(body, { overwrite: !renamed, previousId: id }));
    }
    if (m === 'DELETE') {
      await store.deleteModel(id);
      await wf.deleteWorkflowsForModel(id);
      await forgetStarter(id);
      return sendJson(res, 200, { ok: true });
    }
  }

  if (p === '/api/save-to' || p.startsWith('/api/save-to/')) {
    saveTo.requireLocal(req);
    if (p === '/api/save-to' && m === 'GET') return sendJson(res, 200, await saveTo.status(url.searchParams.has('places')));
    if (p === '/api/save-to' && m === 'DELETE') {
      await store.setSaveToFolder(null);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/save-to/downloads' && m === 'PUT') return sendJson(res, 200, await saveTo.changeDownloads(await readBody(req)));
    if (p === '/api/save-to/list' && m === 'POST') return sendJson(res, 200, await saveTo.list(await readBody(req)));
    if (p === '/api/save-to/new' && m === 'POST') return sendJson(res, 200, await saveTo.create(await readBody(req)));
    if (p === '/api/save-to' && m === 'POST') {
      const batch = await saveTo.prepare(await readBody(req));
      const stream = openStream(res);
      try { await saveTo.copy(batch, within, stream); }
      catch (err) { stream.send({ error: err.status ? err.message : 'Couldn’t finish saving. Check the folder.' }); }
      finally { stream.end(); }
      return;
    }
  }

  // Both responses carry the defaults the Settings page needs (e.g. for "Reset to default").
  const settingsView = s => ({ ...s, saveToFolder: undefined, downloadFolder: undefined, defaultMasterPrompt: DEFAULT_MASTER_PROMPT, dataDir: store.DATA_DIR, version: VERSION, startedAt: STARTED_AT });
  if (p === '/api/settings' && m === 'GET') return sendJson(res, 200, settingsView(await store.getSettings()));
  if (p === '/api/looks' && m === 'GET') return sendJson(res, 200, await store.listLooks());
  if (p === '/api/looks' && m === 'PUT') return sendJson(res, 200, await store.saveLooks(await readBody(req)));
  if (p === '/api/sizes' && m === 'GET') return sendJson(res, 200, await store.listSizes());
  if (p === '/api/sizes' && m === 'PUT') return sendJson(res, 200, await store.saveSizes(await readBody(req)));
  if (p === '/api/dials' && m === 'GET') return sendJson(res, 200, await store.listDials());
  if (p === '/api/dials' && m === 'PUT') return sendJson(res, 200, await store.saveDials(await readBody(req)));
  if (p === '/api/settings' && m === 'PUT') {
    const body = await readBody(req);
    comfyKeeps.at = 0; // ComfyUI's folders may be set differently now: Save to… looks again
    if (typeof body.lmStudioUrl === 'string') assertLocalUrl(body.lmStudioUrl.trim());
    if (typeof body.comfyUrl === 'string') assertLocalUrl(body.comfyUrl.trim());
    return sendJson(res, 200, settingsView(await store.updateSettings(body)));
  }

  if (p === '/api/llms' && m === 'GET') {
    const settings = await store.getSettings();
    const base = url.searchParams.get('url') || settings.lmStudioUrl;
    try {
      const [models, notes, history, clouds] = await Promise.all([listLlms(base), store.getBrainNotes(), store.listHistory(), cloud.listModels()]);
      const records = brainRecords(history);
      // The graphics card's memory, for "does this Brain fit": this computer's, so only for an LM Studio on it
      // (ComfyUI knows it too, for a card nvidia-smi doesn't).
      const gpuMemory = !services.isLocalUrl(base) ? 0 : (await comfySetup.gpuMemory()) || (services.isLocalUrl(settings.comfyUrl) && (await comfy.status(settings.comfyUrl).catch(() => null))?.vramTotal) || 0;
      return sendJson(res, 200, { ok: true, startedAt: STARTED_AT, url: base, gpuMemory, models: [...models, ...clouds].map(m => ({ ...m, ...brainView(notes[m.id]), record: records[m.id] || null })) });
    } catch (err) {
      // LM Studio is down, but cloud Brains still work.
      const [clouds, notes] = await Promise.all([cloud.listModels().catch(() => []), store.getBrainNotes()]);
      return sendJson(res, 200, { ok: false, startedAt: STARTED_AT, url: base, error: err.message, models: clouds.map(m => ({ ...m, ...brainView(notes[m.id]) })) });
    }
  }

  // Starting with the computer (Settings): on/off, and whether the offline page's Start link works here.
  if (p === '/api/autostart' && m === 'GET') return sendJson(res, 200, await autostart.status());
  if (p === '/api/autostart' && m === 'PUT') {
    const body = await readBody(req);
    return sendJson(res, 200, await autostart.setAutostart(Boolean(body.enabled)));
  }
  if (p === '/api/autostart/desktop' && m === 'PUT') {
    const body = await readBody(req);
    return sendJson(res, 200, await autostart.setDesktop(Boolean(body.enabled)));
  }
  // Set up for another copy, or one that's gone: point the setup at this one.
  if (p === '/api/autostart/repair' && m === 'POST') return sendJson(res, 200, await autostart.repair());

  // Settings → Services: what's running, and start / stop buttons for each.
  if (p === '/api/loaded-models' && m === 'GET') {
    const settings = await store.getSettings();
    return sendJson(res, 200, await loadedModels(settings, { comfyHost: async () => {
      const local = services.isLocalUrl(settings.comfyUrl);
      return { local, restart: local && !comfyUpdating && ((await services.comfyAgeMs()) !== null || Boolean(await services.comfyProcess(settings.comfyUrl))) };
    }, flows: loadedFlows }));
  }
  if (p === '/api/loaded-models/release' && m === 'POST') {
    await releaseModel(await store.getSettings(), await readBody(req));
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/services' && m === 'GET') return sendJson(res, 200, await servicesStatus());
  // One-click ComfyUI set-up: what the computer has, start it (into a folder), watch it, stop it, and the root fixes.
  if (p === '/api/comfy/setup' && m === 'GET') return sendJson(res, 200, await comfySetup.status(await store.getSettings()));
  if (p === '/api/comfy/setup' && m === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, await comfySetup.install(await store.getSettings(), { dir: body.dir, start: startComfyAt }));
  }
  // LM Studio's set-up: LM Studio itself (its headless service on Linux, its installer on Windows), its server and
  // a Brain that can see; what's there, start it, watch it, stop it, and the root fix (libatomic on Linux).
  if (p === '/api/lms/setup' && m === 'GET') return sendJson(res, 200, await firstSetup.lmsStatus(await store.getSettings(), { brief: url.searchParams.has('brief') }));
  if (p === '/api/lms/setup' && m === 'POST') return sendJson(res, 200, await firstSetup.startLms(await store.getSettings()));
  if (p === '/api/lms/setup/job' && m === 'GET') return sendJson(res, 200, firstSetup.currentLms() || { state: 'none' });
  if (p === '/api/lms/setup/cancel' && m === 'POST') return sendJson(res, 200, firstSetup.cancelLms() || { state: 'none' });
  if (p === '/api/lms/setup/fix' && m === 'POST') return sendJson(res, 200, await firstSetup.fixLms(String((await readBody(req)).what || '')));
  // ffmpeg's set-up: a static build into the data folder; what's there, start it, watch it, stop it.
  if (p === '/api/ffmpeg/setup' && m === 'GET') return sendJson(res, 200, await ffmpegSetup.status());
  if (p === '/api/ffmpeg/setup' && m === 'POST') return sendJson(res, 200, await ffmpegSetup.install());
  if (p === '/api/ffmpeg/setup/job' && m === 'GET') return sendJson(res, 200, ffmpegSetup.current() || { state: 'none' });
  if (p === '/api/ffmpeg/setup/cancel' && m === 'POST') return sendJson(res, 200, ffmpegSetup.cancel() || { state: 'none' });
  // The first start on Windows: everything set up from one screen (ComfyUI, LM Studio, a Brain that can see, ffmpeg).
  if (p === '/api/setup' && m === 'GET') return sendJson(res, 200, await firstSetup.status(await store.getSettings()));
  if (p === '/api/setup/run' && m === 'POST') return sendJson(res, 200, await firstSetup.start(await store.getSettings(), { startComfy: startComfyAt }));
  if (p === '/api/setup/job' && m === 'GET') return sendJson(res, 200, firstSetup.current() || { state: 'none' });
  if (p === '/api/comfy/setup/job' && m === 'GET') return sendJson(res, 200, comfySetup.current() || { state: 'none' });
  // ⬆ Update ComfyUI (one Prompt Maker set up): stopped, brought up to date, its packages in, started again.
  if (p === '/api/comfy/update' && m === 'POST') {
    const settings = await store.getSettings();
    const stream = openStream(res);
    if (comfyUpdating) {
      stream.send({ type: 'error', message: 'ComfyUI is already updating. Give it a moment to finish.' });
      return stream.end();
    }
    comfyUpdating = true;
    try {
      if (!services.isLocalUrl(settings.comfyUrl)) throw store.httpError(400, 'ComfyUI runs on another computer: update it there.');
      const busy = await comfy.busy(settings.comfyUrl).catch(async () => {
        if (await comfyPresent(settings)) throw store.httpError(409, "Couldn't check the render queue. Check ComfyUI in Services before updating.");
        return false;
      });
      if (busy) throw store.httpError(409, 'ComfyUI has a render running or waiting. Finish or cancel the queued renders before updating.');
      const launch = await services.comfyLaunch(settings);
      const r = await comfySetup.update(launch.dir || comfySetup.comfyDirOf(settings), {
        stop: () => services.stopComfy(settings, () => comfyPresent(settings)),
        start: () => services.startComfy(settings),
        say: text => stream.send({ type: 'status', text }),
      });
      nodePacks.at = 0; // a new ComfyUI: its log and nodes are asked again
      stream.send({ type: 'done', ...r });
    } catch (err) {
      stream.send({ type: 'error', message: err.message, detail: err.detail });
    } finally {
      comfyUpdating = false;
    }
    return stream.end();
  }
  // ⬇ Install a node pack a shipped workflow names, into the ComfyUI Prompt Maker set up; ComfyUI restarts with it.
  if (p === '/api/comfy/nodes/install' && m === 'POST') {
    const settings = await store.getSettings();
    const body = await readBody(req);
    const stream = openStream(res);
    try {
      const pack = (await shippedNodePacks()).get(String(body.name || ''));
      if (!pack) throw store.httpError(400, 'Prompt Maker only installs the node packs its own workflows name.');
      if (!services.isLocalUrl(settings.comfyUrl)) throw store.httpError(400, `ComfyUI runs on another computer: install ${pack.name} there (${pack.repo}).`);
      const queue = await fetch(`${settings.comfyUrl.replace(/\/+$/, '')}/queue`, { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => null);
      if (queue && (queue.queue_running?.length || queue.queue_pending?.length)) throw store.httpError(409, 'ComfyUI is rendering right now. Install it once that\'s done.');
      const launch = await services.comfyLaunch(settings);
      const r = await comfySetup.installPack(launch.dir || comfySetup.comfyDirOf(settings), pack, {
        stop: () => services.stopComfy(settings, () => comfyPresent(settings)),
        start: () => services.startComfy(settings),
        say: text => stream.send({ type: 'status', text }),
      });
      nodePacks.at = 0;
      stream.send({ type: 'done', ...r });
    } catch (err) {
      stream.send({ type: 'error', message: err.message });
    }
    return stream.end();
  }
  if (p === '/api/comfy/setup/cancel' && m === 'POST') return sendJson(res, 200, comfySetup.cancel() || { state: 'none' });
  if (p === '/api/comfy/setup/fix' && m === 'POST') return sendJson(res, 200, await comfySetup.fix(String((await readBody(req)).what || '')));
  // ⬆ A newer Prompt Maker, and ↻ a restart, from Settings.
  if (p === '/api/update' && m === 'GET') {
    // A copy updated by hand (git pull, a new folder) keeps the old code running until a restart, while the page it
    // serves is already the new one: settings the old code doesn't know would be dropped without a word. Say so.
    const st = await update.status();
    const running = VERSION.split(' ')[0];
    return sendJson(res, 200, { ...st, running, stale: st.current !== running });
  }
  if (p === '/api/update/check' && m === 'POST') return sendJson(res, 200, await update.check());
  if (p === '/api/update/apply' && m === 'POST') {
    notWhileMaking();
    const stream = openStream(res);
    let r = null;
    try {
      r = await update.apply(text => stream.send({ type: 'status', text }));
      stream.send({ type: 'done', ...r });
    } catch (err) {
      stream.send({ type: 'error', message: err.message });
    }
    stream.end();
    if (r?.installer) installUpdate(r.installer); // Windows: the installer restarts Prompt Maker once this answer is out
    return;
  }
  if (p === '/api/services/app/restart' && m === 'POST') {
    notWhileMaking(await readBody(req));
    sendJson(res, 200, { ok: true, service: await services.underService() });
    return restartApp();
  }
  if ((match = p.match(/^\/api\/services\/(comfy|lms|second|app|all)\/(start|stop)$/)) && m === 'POST') {
    const [, what, action] = match;
    if (what === 'comfy' && comfyUpdating) throw store.httpError(409, 'ComfyUI is updating. Wait for the update to finish.');
    if (action === 'stop' && (what === 'app' || what === 'all')) notWhileMaking(await readBody(req));
    const settings = await store.getSettings();
    if (what === 'comfy' && action === 'start') return sendJson(res, 200, { ok: true, launch: await services.startComfy(settings) });
    if (what === 'comfy') await services.stopComfy(settings, () => comfyPresent(settings));
    else if (what === 'lms' && action === 'start') await startServer(settings.lmStudioUrl);
    else if (what === 'lms') await services.stopLmStudio();
    else if (what === 'second') await (action === 'start' ? secondCard.connect() : secondCard.disconnect());
    else if (what === 'all' && action === 'stop') {
      // Everything, then this server: frees the GPU. What fails to stop (e.g. a ComfyUI started elsewhere) doesn't block the rest.
      const left = [];
      await services.stopComfy(settings, () => comfyPresent(settings)).catch(err => left.push(err.message));
      if (services.isLocalUrl(settings.lmStudioUrl)) await services.stopLmStudio().catch(err => left.push(err.message));
      await services.stopApp();
      return sendJson(res, 200, { ok: true, left }); // what couldn't be stopped, so the page doesn't say everything did
    } else if (what === 'app' && action === 'stop') await services.stopApp();
    else throw store.httpError(400, 'Nothing to do.');
    return sendJson(res, 200, { ok: true });
  }

  // Cloud Brains (Settings): providers you add, with your keys. The page never gets a key back.
  if (p === '/api/providers' && m === 'GET') {
    await cloud.listModels(); // fills in each provider's model count
    return sendJson(res, 200, { catalog: cloud.CATALOG, providers: await cloud.listProviders() });
  }
  if (p === '/api/providers' && m === 'POST') return sendJson(res, 200, await cloud.addProvider(await readBody(req)));
  if (p === '/api/providers/trust' && m === 'PUT') {
    const body = await readBody(req);
    await cloud.setTrusted(body.id ?? null, body.trusted);
    return sendJson(res, 200, { providers: await cloud.listProviders() });
  }
  if ((match = p.match(/^\/api\/providers\/([\w-]+)$/)) && m === 'DELETE') {
    await cloud.removeProvider(match[1]);
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/brains' && m === 'PUT') {
    const body = await readBody(req);
    if (!body.id) throw store.httpError(400, 'Which Brain?');
    if (Object.hasOwn(body, 'contextLength')) {
      const id = String(body.id);
      if (cloud.isCloudId(id)) throw store.httpError(400, 'Only local Brains have a context length setting.');
      if (body.contextLength !== null) await validateRoom((await store.getSettings()).lmStudioUrl, id, body.contextLength);
      return sendJson(res, 200, brainView(await store.setBrainContext(id, body.contextLength)));
    }
    if (Object.hasOwn(body, 'systemPrompt')) return sendJson(res, 200, brainView(await store.setBrainSystemPrompt(String(body.id), body.systemPrompt)));
    if (Object.hasOwn(body, 'rating')) return sendJson(res, 200, brainView(await store.setBrainRating(String(body.id), body.rating)));
    if (Object.hasOwn(body, 'note')) return sendJson(res, 200, brainView(await store.setBrainNote(String(body.id), body.note)));
    if (Object.hasOwn(body, 'hiddenInPicker')) {
      if (typeof body.hiddenInPicker !== 'boolean') throw store.httpError(400, 'Choose whether to hide this Brain.');
      return sendJson(res, 200, brainView(await store.noteBrain(String(body.id), { hiddenInPicker: body.hiddenInPicker })));
    }
    // 📌 Keep this Brain for a model, or let it go: { keep: { model, on } }.
    if (Object.hasOwn(body, 'keep')) return sendJson(res, 200, brainView(await store.setBrainKept(String(body.id), body.keep?.model, body.keep?.on !== false)));
    return sendJson(res, 200, brainView(await store.setBrainThinking(String(body.id), body.thinking || '')));
  }
  if (p === '/api/brains/check' && m === 'POST') return checkBrain(req, res);

  // The explicit “give it more room and write again” action also loads the Brain now.
  if (p === '/api/lmstudio/room' && m === 'POST') {
    const body = await readBody(req);
    const settings = await store.getSettings();
    const remember = (id, room) => (room ? store.noteBrain(id, { room }).catch(() => {}) : null);
    const llm = await withGpu('brain', settings, {}, () => setRoom(settings.lmStudioUrl, String(body.model || ''), body.contextLength, { onUnload: remember }));
    await store.setBrainContext(llm.id, body.contextLength);
    return sendJson(res, 200, { llm: { ...llm, contextLength: body.contextLength } });
  }
  if (p === '/api/lmstudio/start' && m === 'POST') {
    const settings = await store.getSettings();
    await startServer(settings.lmStudioUrl);
    // A fresh server answers before it has finished indexing, so wait until chat models show up.
    let models = null;
    for (let i = 0; i < 40; i++) {
      models = await listLlms(settings.lmStudioUrl).catch(() => null);
      if (models?.length) break;
      await new Promise(r => setTimeout(r, 500));
    }
    if (!models) throw store.httpError(502, 'LM Studio said it started, but its server is not answering yet. Try again in a few seconds.');
    return sendJson(res, 200, { ok: true, models });
  }
  if (p === '/api/generate' && m === 'POST') return generate(req, res);
  if ((match = p.match(/^\/api\/runs\/([\w-]+)\/cancel$/)) && m === 'POST') {
    runs.get(match[1])?.abort();
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/videos' && m === 'POST') {
    // The raw file as the body (it can be big, so it isn't JSON), its type in Content-Type.
    if (Number(req.headers['content-length']) > store.MAX_VIDEO) throw store.httpError(413, `That video is too big (over ${store.MAX_VIDEO / 1024 / 1024} MB). Trim it to the part you need.`);
    return sendJson(res, 200, { file: await store.saveVideo(req, req.headers['content-type']) });
  }
  // What's in a motion video (when ffmpeg is installed), and a preview the browser can play when it can't play the file.
  if ((match = p.match(/^\/api\/videos\/([\w.]+)\/prepare$/)) && m === 'POST') {
    const file = store.videoPath(match[1]);
    if (!file || !store.VIDEO_NAME.test(match[1])) throw store.httpError(404, 'That video isn\'t stored.');
    const body = await readBody(req);
    const ffmpeg = await videotools.hasFfmpeg();
    const info = await videotools.probe(file);
    let preview = null;
    if (body.preview && ffmpeg) preview = path.basename(await videotools.preview(file).catch(err => { console.warn(`Couldn't make a preview of ${match[1]}: ${err.message}`); return ''; })) || null;
    const bars = info ? await videotools.bars(file, info).catch(() => null) : null;
    // Black flashes, looked for in videos up to 3 minutes (every frame is decoded).
    const flashes = info?.seconds && info.seconds <= 180 ? await videotools.flashes(file, info.frames || Infinity).catch(() => []) : [];
    return sendJson(res, 200, { ffmpeg, info: info ? { ...info, ...(bars ? { bars } : {}), flashes } : info, preview });
  }
  // A copy without the black bars around the picture (they'd be part of the moves, and set the video's shape).
  if ((match = p.match(/^\/api\/videos\/([\w.]+)\/crop$/)) && m === 'POST') {
    const file = store.videoPath(match[1]);
    if (!file || !store.VIDEO_NAME.test(match[1])) throw store.httpError(404, 'That video isn\'t stored.');
    if (!(await videotools.hasFfmpeg())) throw store.httpError(400, 'Making a copy needs ffmpeg, which isn\'t installed on this computer.');
    const box = await videotools.bars(file, await videotools.probe(file));
    if (!box) throw store.httpError(400, 'This video has no black bars to crop.');
    const tmp = await videotools.crop(file, box);
    try {
      const name = await store.saveVideo(createReadStream(tmp), 'video/mp4');
      return sendJson(res, 200, { file: name, info: await videotools.probe(store.videoPath(name)) });
    } finally {
      await store.removeFile(tmp).catch(() => {});
    }
  }
  // A part of a long video (from start, this many seconds): the one stretch you want animated.
  if ((match = p.match(/^\/api\/videos\/([\w.]+)\/trim$/)) && m === 'POST') {
    const file = store.videoPath(match[1]);
    if (!file || !store.VIDEO_NAME.test(match[1])) throw store.httpError(404, 'That video isn\'t stored.');
    if (!(await videotools.hasFfmpeg())) throw store.httpError(400, 'Making a copy needs ffmpeg, which isn\'t installed on this computer.');
    const body = await readBody(req);
    const length = (await videotools.probe(file))?.seconds || 0;
    const start = Math.max(0, Number(body.start) || 0);
    const seconds = Math.min(Number(body.seconds) || 0, length ? length - start : Infinity);
    if (!(seconds >= 0.2) || (length && start >= length)) throw store.httpError(400, `Pick a part inside the video${length ? ` (it's ${Math.round(length * 10) / 10} s long)` : ''}.`);
    const tmp = await videotools.trim(file, Math.round(start * 1000) / 1000, Math.round(seconds * 1000) / 1000);
    try {
      const name = await store.saveVideo(createReadStream(tmp), 'video/mp4');
      return sendJson(res, 200, { file: name, info: await videotools.probe(store.videoPath(name)) });
    } finally {
      await store.removeFile(tmp).catch(() => {});
    }
  }
  // A copy at a lower frame rate (Wan Animate 2 uses every frame: 120 fps takes 5× as long as 24).
  if ((match = p.match(/^\/api\/videos\/([\w.]+)\/retime$/)) && m === 'POST') {
    const file = store.videoPath(match[1]);
    if (!file || !store.VIDEO_NAME.test(match[1])) throw store.httpError(404, 'That video isn\'t stored.');
    if (!(await videotools.hasFfmpeg())) throw store.httpError(400, 'Making a copy needs ffmpeg, which isn\'t installed on this computer.');
    const fps = Math.min(60, Math.max(8, Math.round(Number((await readBody(req)).fps) || 24)));
    const tmp = await videotools.retime(file, fps);
    try {
      const name = await store.saveVideo(createReadStream(tmp), 'video/mp4');
      return sendJson(res, 200, { file: name, info: await videotools.probe(store.videoPath(name)) });
    } finally {
      await store.removeFile(tmp).catch(() => {});
    }
  }
  // ✨ A smooth copy of a video that skips: its black flashes out and its missing frames filled in, at 24 fps.
  if ((match = p.match(/^\/api\/videos\/([\w.]+)\/smooth$/)) && m === 'POST') {
    const file = store.videoPath(match[1]);
    if (!file || !store.VIDEO_NAME.test(match[1])) throw store.httpError(404, 'That video isn\'t stored.');
    if (!(await videotools.hasFfmpeg())) throw store.httpError(400, 'Making a copy needs ffmpeg, which isn\'t installed on this computer.');
    const info = await videotools.probe(file);
    const drop = (await videotools.flashes(file, info?.frames || Infinity).catch(() => [])).map(f => f.frame);
    const tmp = await videotools.smooth(file, { drop, fps: 24 });
    try {
      const name = await store.saveVideo(createReadStream(tmp), 'video/mp4');
      return sendJson(res, 200, { file: name, info: await videotools.probe(store.videoPath(name)) });
    } finally {
      await store.removeFile(tmp).catch(() => {});
    }
  }
  if ((match = p.match(/^\/api\/videos\/([\w.]+)$/)) && m === 'GET') {
    const file = store.videoPath(match[1]);
    return sendJson(res, 200, { exists: Boolean(file) && (await fs.access(file).then(() => true, () => false)) });
  }
  // views: this server keeps a sketch's zoom. drawing: it knows brushes, layers, the eraser, fills and pictures.
  if (p === '/api/sketches' && m === 'GET') return sendJson(res, 200, { ...store.withNames(await store.getSketches()), views: true, drawing: true, versions: true });
  if (p === '/api/sketches' && m === 'PUT') return sendJson(res, 200, await store.saveSketches(await readBody(req)));
  // A picture to put in a sketch: the raw file as the body.
  if (p === '/api/sketches/pictures' && m === 'POST') {
    if (Number(req.headers['content-length']) > store.MAX_SKETCH_PICTURE) throw store.httpError(413, 'That picture is too big (over 20 MB).');
    return sendJson(res, 200, { file: await store.saveSketchPicture(req) });
  }
  // Earlier versions of the sketches, poses and 3D scenes, and the deleted ones.
  if ((match = p.match(/^\/api\/page-versions\/(\w+)(?:\/([\w.]+))?$/))) {
    const [, kind, name] = match;
    if (m === 'GET') return sendJson(res, 200, name ? { page: await store.readVersion(kind, name) } : { versions: await store.listVersions(kind) });
    if (m === 'POST' && !name) return sendJson(res, 200, await store.noteDeleted(kind, (await readBody(req)).page));
    if (m === 'DELETE') return sendJson(res, 200, await store.forgetVersions(kind, { name, ids: url.searchParams.get('page')?.split(',') }));
  }
  // A photo dropped on Pose or 3D scene: what is still needed to read one, and reading it.
  if (p === '/api/photo' && m === 'GET') {
    const { comfyUrl } = await store.getSettings();
    return sendJson(res, 200, photo.needs(await comfy.objectInfo(comfyUrl, { fresh: true })));
  }
  if (p === '/api/photo' && m === 'POST') {
    const settings = await store.getSettings(), body = await readBody(req);
    const [, mime, data] = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || '')) || [];
    if (!data) return sendJson(res, 400, { error: 'That is not a photo Prompt Maker can read. Use a JPG or a PNG.' });
    return sendJson(res, 200, await photo.read(settings.comfyUrl, { buffer: Buffer.from(data, 'base64'), mime },
      (promptIds, image) => forgetInComfy(settings, { promptIds, inputs: [image] })));
  }
  if (p === '/api/poses' && m === 'GET') return sendJson(res, 200, { ...store.withNames(await store.getPoses()), pins: true, versions: true, collections: true });
  if (p === '/api/poses' && m === 'PUT') return sendJson(res, 200, await store.savePoses(await readBody(req)));
  if (p === '/api/scene-models' || p.startsWith('/api/scene-models/')) {
    if (req.headers['x-scene-model'] !== '1' || req.headers.origin === 'null' ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) return sendJson(res, 403, { error: 'Forbidden' });
    if (p === '/api/scene-models' && m === 'POST') {
      const { book, files } = await uploadScene(req);
      return sendJson(res, 200, await store.saveScenes(book, files));
    }
    const file = m === 'GET' && await modelFile(store.SCENE_MODELS_DIR, p.slice('/api/scene-models/'.length));
    return file ? serveFile(req, res, file, { ...PRIVATE, 'Content-Type': 'model/gltf-binary',
      'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' }) : sendJson(res, 404, { error: 'Model not found.' });
  }
  if (p === '/api/films' && m === 'GET') return sendJson(res, 200, { ...store.withNames(await store.getFilms()), versions: true, soundtrack: true, own: true }); // own: this server takes in your own files, and keeps a logo and a film's rate
  if (p === '/api/films' && m === 'PUT') return sendJson(res, 200, await store.saveFilms(await readBody(req)));
  if (p === '/api/stories' && m === 'GET') return sendJson(res, 200, { ...store.withNames(await store.getStories()), versions: true });
  if (p === '/api/stories' && m === 'PUT') return sendJson(res, 200, await store.saveStories(await readBody(req)));
  if (p === '/api/stories/scenes' && m === 'POST') return storyScenes(req, res);
  if (p === '/api/stories/work' && m === 'GET') return sendJson(res, 200, { items: await making.list() });
  if (p === '/api/stories/work' && m === 'POST') { const body = await readBody(req); return sendJson(res, 200, await making.add(String(body.story || ''), body.items)); }
  if ((match = p.match(/^\/api\/stories\/work\/(stop|again|seen)$/)) && m === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, { items: match[1] === 'seen' ? await making.seen(body.ids) : await making[match[1]]({ story: String(body.story || ''), item: body.item ? String(body.item) : undefined }) });
  }
  if (p === '/api/scenes' && m === 'GET') return sendJson(res, 200, { ...store.withNames(await store.getScenes()), versions: true, views: true, hierarchy: true, photoSize: true, pins: true, models: true, collections: true });
  if (p === '/api/scenes' && m === 'PUT') return sendJson(res, 200, await store.saveScenes(await readBody(req)));
  if (p === '/api/images' && m === 'POST') {
    const body = await readBody(req);
    const file = await store.saveImage(body.image, body.source);
    return sendJson(res, 200, { file, kept: Boolean(body.source && await store.imageSource(file)) }); // kept: with its page
  }
  // The pose, sketch or 3D scene a picture was drawn from, to change it later.
  if (p === '/api/image-sources' && m === 'GET') return sendJson(res, 200, await store.imageSourceKinds());
  if ((match = p.match(/^\/api\/image-sources\/([\w.]+)$/)) && m === 'GET') {
    const source = await store.imageSource(match[1]);
    return source ? sendJson(res, 200, source) : sendJson(res, 404, { error: 'The page this picture was made from is no longer here.' });
  }
  if ((match = p.match(/^\/api\/images\/([\w.]+)$/)) && m === 'GET') {
    const exists = await store.readImageDataUrl(match[1]).then(() => true, () => false);
    return sendJson(res, 200, { exists });
  }
  if ((match = p.match(/^\/api\/images\/([\w.]+)$/)) && m === 'DELETE') return sendJson(res, 200, { removed: await store.deleteImageIfUnused(match[1]) });
  // What this browser's Create page holds (its form and its line), so the start-up tidy doesn't take it, and
  // deleting a card doesn't take what a prompt in line needs.
  if (p === '/api/holds' && m === 'PUT') {
    const body = await readBody(req);
    return sendJson(res, 200, await store.setHolds(body.client, body));
  }
  if (p === '/api/refine' && m === 'POST') return refine(req, res);

  // The assistant's jobs: a folder's pictures to work through, and each job's plan and log.
  if (p === '/api/folder' && m === 'GET') return sendJson(res, 200, await folders.listFolder(url.searchParams.get('path')));
  if (p === '/api/folder/video' && m === 'GET') return serveFile(req, res, await folders.imagePath(url.searchParams.get('path'), { folder: url.searchParams.get('folder'), name: url.searchParams.get('name'), video: true }), PRIVATE);
  if (p === '/api/folder/image' && m === 'GET') return serveFile(req, res, await folders.imagePath(url.searchParams.get('path'), { folder: url.searchParams.get('folder'), name: url.searchParams.get('name') }), PRIVATE);
  if (p === '/api/find' && m === 'GET') return sendJson(res, 200, await folders.search(url.searchParams.get('q'), { kind: ['folder', 'file', 'any'].includes(url.searchParams.get('kind')) ? url.searchParams.get('kind') : 'any', from: url.searchParams.get('in') || null }));

  // The assistant using this computer (commands, any file): only when Settings allows it, and only from this computer.
  if (p.startsWith('/api/computer/')) {
    if (!(await store.getSettings()).assistantComputer) throw store.httpError(403, 'The assistant isn\'t allowed to use this computer. The user can allow it in Settings → ✦ Assistant → 💻 Let the assistant use my computer.');
    if (!LOOPBACK_ADDRESS.test(req.socket.remoteAddress || '')) throw store.httpError(403, 'Only from this computer.');
    if (p === '/api/computer/run' && m === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, await computer.run(body.command, { folder: body.folder, seconds: body.seconds }));
    }
    if (p === '/api/computer/read' && m === 'GET') return sendJson(res, 200, await computer.read(url.searchParams.get('path'), { from: url.searchParams.get('from') }));
    if (p === '/api/computer/write' && m === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, await computer.write(body.path, body.text, { append: body.append === true, overwrite: body.overwrite === true }));
    }
  }
  if (p === '/api/jobs' && m === 'GET') return sendJson(res, 200, await store.listJobs());
  if ((match = p.match(/^\/api\/jobs\/([\w-]+)$/)) && m === 'PUT') {
    const body = await readBody(req);
    return sendJson(res, 200, await store.saveJob({ ...body, id: match[1] }));
  }
  if ((match = p.match(/^\/api\/jobs\/([\w-]+)$/)) && m === 'DELETE') {
    await store.deleteJob(match[1]);
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/history' && m === 'GET') return sendJson(res, 200, await store.withPresentFiles(await store.listHistory()));
  // What else 🗑 Delete everything takes from the data folder, for its dialog to name first.
  if (p === '/api/wipe/others' && m === 'GET') return sendJson(res, 200, { others: await store.otherWork({ protect: comfyPlaces(await store.getSettings()) }) });
  if (p === '/api/history' && m === 'DELETE') {
    const body = await readBody(req);
    if (body?.confirm !== 'everything') return sendJson(res, 400, { error: 'Deleting everything needs { "confirm": "everything" }.' });
    return sendJson(res, 200, await store.withWipeReport(() => deleteEverything({ keep: body.keep && typeof body.keep === 'object' ? body.keep : null })));
  }
  // The page's own settings, kept while the window's storage is wiped (🗑 Delete everything): a page that opens with
  // an empty storage takes them back, then says so.
  if (p === '/api/window-prefs' && m === 'GET') return sendJson(res, 200, { prefs: (await store.getWindowPrefs())?.prefs || null });
  if (p === '/api/window-prefs' && m === 'DELETE') return sendJson(res, 200, { ok: true, dropped: await store.dropWindowPrefs() });
  // Closes Prompt Maker's own window, so what it remembered can be deleted (the last step of 🗑 Delete everything).
  if (p === '/api/window/close' && m === 'POST') {
    const { closed } = await windowProfile.closeWindow(WINDOW_PROFILE);
    if (closed) scrubWindowStorage().catch(() => {});
    return sendJson(res, 200, { closed });
  }
  if (p === '/api/history/changed' && m === 'POST') return sendJson(res, 200, await changedTake(await readBody(req)));
  if ((match = p.match(/^\/api\/history\/changed\/([\w-]+)$/)) && m === 'DELETE') {
    // (An answer that got lost on the way doesn't mean the render didn't start.)
    const started = [...renderJobs.values()].some(j => j.historyId === match[1]);
    return sendJson(res, 200, { removed: !started && await store.dropUnmade(match[1]) });
  }
  if ((match = p.match(/^\/api\/history\/([\w-]+)$/))) {
    const id = match[1];
    if (m === 'GET') {
      const entry = await store.getHistory(id);
      return entry ? sendJson(res, 200, await store.withPresentFiles(entry)) : sendJson(res, 404, { error: 'Not found' });
    }
    if (m === 'PATCH') {
      const body = await readBody(req);
      const entry = await store.updateHistory(id, e => {
        if (typeof body.favorite === 'boolean') e.favorite = body.favorite;
        if (typeof body.text === 'string') {
          const v = e.variations[store.takeAt(e, body)];
          if (!v) throw store.httpError(404, 'This prompt was deleted meanwhile, in another window. Bring it back from Recently deleted first.');
          const text = body.text.trim();
          const source = v.versions[body.versionIndex] || v.versions.at(-1);
          if (text && text !== v.versions.at(-1).text) v.versions.push({ text, instruction: '(manual edit)', createdAt: new Date().toISOString(), llmModel: source.llmModel, llmName: source.llmName, writing: source.writing });
        }
      });
      return sendJson(res, 200, await store.withPresentFiles(entry));
    }
    if (m === 'DELETE') return sendJson(res, 200, await store.withWipeReport(async () => (!aside() || !(await store.getHistory(id)) ? deleteTake(id) : { ok: true, ...await putAside(id) })));
  }
  if ((match = p.match(/^\/api\/history\/([\w-]+)\/takes\/(\d+)$/)) && m === 'DELETE') return sendJson(res, 200, await store.withWipeReport(async () => {
    const entry = await store.getHistory(match[1]), take = Number(url.searchParams.get('take')) || null, index = entry ? store.takeAt(entry, { take, index: Number(match[2]) }) : -1;
    if (index < 0) return { ok: true, entry, gone: true };
    return aside() ? { ok: true, ...await putAside(match[1], { take, index }) } : deleteOneTake(match[1], entry.variations[index].id);
  }));
  // 🗑 Recently deleted: what is in it, bringing one back, and deleting for good.
  if (p === '/api/deleted' && m === 'GET') {
    const all = await store.listHistory();
    return sendJson(res, 200, { days: 30, items: (await store.listDeleted()).filter(t => !t.going && (t.entry || t.folder || t.sound || t.person)).map(t => aboutDeleted(t, all)) }); // (another kind: put there by a newer version)
  }
  // Into Recently deleted: { entry }, with { take, index, was } for one take or { render } for one render. (Its own
  // address, so a page that promises it can come back never reaches a delete that is for good.)
  if (p === '/api/deleted' && m === 'POST') {
    const { entry, take = null, index = null, was = null, render = null } = await readBody(req);
    if (!aside()) throw store.httpError(409, 'Nothing was deleted: the DoD wipe was switched on in another window, so a delete is for good now. Reload this page, then delete again.');
    const there = await store.getHistory(String(entry));
    if (!render && (!there || ((take ?? index) != null && store.takeAt(there, { take, index, was }) < 0))) return sendJson(res, 200, { ok: true, gone: true, entry: there && await store.withPresentFiles(there) }); // (deleted already, in another window)
    return sendJson(res, 200, { ok: true, ...await putAside(String(entry), { take, index, was, render }) });
  }
  if ((match = p.match(/^\/api\/deleted\/([\w-]+)$/))) {
    if (m === 'POST') { const back = await store.bringBack(match[1]); return sendJson(res, 200, { ...back, entry: back.entry && await store.withPresentFiles(back.entry) }); }
    if (m === 'DELETE') return sendJson(res, 200, await store.withWipeReport(() => purge(match[1])));
  }

  // ---- ComfyUI (optional renders) ----
  if (p === '/api/comfy/status' && m === 'GET') {
    const settings = await store.getSettings();
    const base = url.searchParams.get('url') || settings.comfyUrl;
    const st = await comfyState(base);
    if (base === settings.comfyUrl) comfyAnswered(settings, st.ok);
    if (st.ok) return sendJson(res, 200, { ...st, url: base });
    const local = services.isLocalUrl(base);
    const launch = local ? await services.comfyLaunch(settings).catch(() => ({ dir: null })) : { dir: null };
    return sendJson(res, 200, { ...st, url: base, local, found: Boolean(launch.dir) && (await services.isComfyDir(launch.dir)), setup: comfySetup.current() });
  }
  // What can't render right now, over every workflow (see checkAllWorkflows). fresh: check again now.
  if (p === '/api/comfy/health' && m === 'GET') {
    const settings = await store.getSettings();
    if (url.searchParams.has('fresh') || (!health.at && !health.running)) await checkAllWorkflows(settings, { fresh: url.searchParams.has('fresh') }).catch(() => {});
    else if (health.running) await health.running.catch(() => {});
    return sendJson(res, 200, { checkedAt: health.at || null, problems: health.workflows });
  }
  if (p === '/api/assistant' && m === 'POST') return assistantChat(req, res);
  if (p === '/api/assistant/fold' && m === 'POST') return assistantFold(req, res);
  if (p === '/api/assistant/guide' && m === 'GET') return sendJson(res, 200, await assistant.searchGuide(url.searchParams.get('q')));
  if (p === '/api/assistant/chat' && m === 'GET') return sendJson(res, 200, await store.getAssistantChat());
  if (p === '/api/assistant/chat' && m === 'PUT') {
    const chat = await readBody(req);
    await store.saveAssistantChat(chat.messages, assistant.cleanPlan(chat.plan));
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/render-order' && m === 'GET') return sendJson(res, 200, await store.getRenderOrder());
  if (p === '/api/render-order' && m === 'PUT') {
    await store.saveRenderOrder((await readBody(req)).order);
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/comfy/output-dir' && m === 'GET') {
    const settings = await store.getSettings();
    return sendJson(res, 200, { detected: await comfy.detectOutputDir(settings.comfyUrl).catch(() => null), configured: settings.comfyOutputDir });
  }
  // How far the film is that is being made, and stopping it. (Its page gave it that name.)
  if ((match = p.match(/^\/api\/renders\/join\/([\w-]{1,80})$/)) && (m === 'GET' || m === 'DELETE')) {
    const job = joining.get(match[1]);
    if (m === 'DELETE') { if (job) job.stop.abort(); else { stoppedEarly.add(match[1]); if (stoppedEarly.size > 100) stoppedEarly.delete(stoppedEarly.values().next().value); } }
    return sendJson(res, 200, { share: job?.share ?? null });
  }
  // Join whole renders or an editor sequence with per-file start/end times into a new History entry.
  if (p === '/api/renders/join' && m === 'POST') {
    const body = await readBody(req, 300 * 1024 * 1024); // (the words of a long film are hundreds of pictures)
    return sendJson(res, 200, await asJob(body.job, job => joinVideos(body, job)));
  }

  // 🎙 Voices
  if (p === '/api/voice' && m === 'GET') {
    const settings = await store.getSettings();
    return sendJson(res, 200, { ...(await voice.status(settings)), voices: await voice.listVoices() });
  }
  if (p === '/api/voice/install' && m === 'POST') return sendJson(res, 200, await voice.install(await store.getSettings()));
  if (p === '/api/voice/install' && m === 'GET') return sendJson(res, 200, voice.install.job || { state: 'none' });
  if (p === '/api/voice/design' && m === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, await voice.design(await store.getSettings(), body));
  }
  if (p === '/api/voice/voices' && m === 'POST') return sendJson(res, 200, await voice.keepVoice(await readBody(req)));
  if ((match = p.match(/^\/api\/voice\/voices\/([a-f0-9]+)$/)) && m === 'PATCH') return sendJson(res, 200, await voice.renameVoice(match[1], (await readBody(req)).name));
  if ((match = p.match(/^\/api\/voice\/voices\/([a-f0-9]+)$/)) && m === 'DELETE') return sendJson(res, 200, await voice.deleteVoice(match[1]));
  if (p === '/api/voice/say' && m === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, await sounds.sayLine(await store.getSettings(), body));
  }
  // 🎵 ElevenLabs (lib/elevenlabs.js) and your sounds (lib/sounds.js)
  if (p === '/api/elevenlabs' && m === 'GET') return sendJson(res, 200, await eleven.status());
  if (p === '/api/elevenlabs' && m === 'POST') return sendJson(res, 200, await eleven.connect((await readBody(req)).key));
  if (p === '/api/elevenlabs' && m === 'DELETE') return sendJson(res, 200, await store.withWipeReport(() => eleven.disconnect()));
  if (p === '/api/elevenlabs/voices' && m === 'GET') {
    const q = Object.fromEntries(url.searchParams);
    return sendJson(res, 200, await eleven.findVoices({ ...q, mine: q.mine === '1' }));
  }
  if (p === '/api/elevenlabs/voices' && m === 'POST') {
    const body = await readBody(req), sample = await eleven.sampleOf(String(body.id || '')).catch(() => null);
    const voiceId = await eleven.takeVoice(body);
    return sendJson(res, 200, await voice.addOnline({ voiceId, name: body.name, description: body.description, rate: Number(body.rate) || 1, dollars: Number(body.dollars) || 0, sample }));
  }
  if ((match = p.match(/^\/api\/elevenlabs\/sample\/([\w-]{4,80})$/)) && m === 'GET') {
    const bytes = await eleven.sampleOf(match[1]);
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': bytes.length, ...PRIVATE });
    return res.end(bytes);
  }
  if (p === '/api/elevenlabs/design' && m === 'POST') {
    await sounds.designVoices(await readBody(req));
    return sendJson(res, 200, await sounds.voiceDesigns());
  }
  if (p === '/api/elevenlabs/design' && m === 'GET') return sendJson(res, 200, await sounds.voiceDesigns());
  if (p === '/api/elevenlabs/design/keep' && m === 'POST') {
    const body = await readBody(req), clip = await voice.clipPath(body.file), name = String(body.name || '').trim();
    if (!name) throw store.httpError(400, 'Give the voice a name.');
    if (!clip || !/^[\w-]{4,80}$/.test(String(body.id || ''))) throw store.httpError(400, 'Hear the voice first, then keep it.');
    const voiceId = await eleven.keepDesigned({ id: body.id, name, description: body.description });
    const kept = await voice.addOnline({ voiceId, name, description: body.description, text: body.text, sample: await fs.readFile(clip) });
    await sounds.designKept(body.id, kept.name);
    return sendJson(res, 200, kept);
  }
  if (p === '/api/people' && m === 'GET') return sendJson(res, 200, { people: await people.list() });
  if (p === '/api/people' && m === 'POST') return sendJson(res, 200, await people.create(await readBody(req)));
  if ((match = p.match(/^\/api\/people\/([\w-]{1,60})$/)) && m === 'PATCH') return sendJson(res, 200, await people.change(match[1], await readBody(req)));
  if ((match = p.match(/^\/api\/people\/([\w-]{1,60})$/)) && m === 'DELETE') return sendJson(res, 200, await store.withWipeReport(async () => { await people.remove(match[1], { aside: aside() }); purgeOld(); return { ok: true, kept: aside() }; }));
  if ((match = p.match(/^\/api\/people\/([\w-]{1,60})\/sheet$/)) && m === 'POST') return personSheet(match[1], req, res);
  if ((match = p.match(/^\/api\/people\/([\w-]{1,60})\/photos$/)) && m === 'POST') return sendJson(res, 200, await people.addPhoto(match[1], await readBody(req)));
  if ((match = p.match(/^\/api\/people\/([\w-]{1,60})\/photos\/([\w.]{1,40})$/)) && m === 'DELETE') return sendJson(res, 200, await people.removePhoto(match[1], match[2]));
  if (p.startsWith('/people/') && m === 'GET') {
    const file = await people.photoPath(decodeURIComponent(p.slice('/people/'.length)));
    return file ? serveFile(req, res, file, PRIVATE) : sendJson(res, 404, { error: 'Not found' });
  }
  if (p === '/api/sounds' && m === 'GET') return sendJson(res, 200, { sounds: await sounds.list(), making: sounds.making() });
  if (p === '/api/sounds' && m === 'POST') return sendJson(res, 200, await sounds.make(await store.getSettings(), await readBody(req)));
  if (p === '/api/sounds/file' && m === 'POST') return sendJson(res, 200, await sounds.addFile(req, { name: url.searchParams.get('name'), kind: url.searchParams.get('kind') })); // (the raw file as the body)
  if ((match = p.match(/^\/api\/sounds\/making\/([\w-]{1,60})$/)) && m === 'DELETE') return sendJson(res, 200, { ok: true, job: await sounds.dismiss(match[1]) });
  if ((match = p.match(/^\/api\/sounds\/([\w-]{1,60})$/)) && m === 'PATCH') return sendJson(res, 200, await sounds.change(match[1], await readBody(req)));
  if ((match = p.match(/^\/api\/sounds\/([\w-]{1,60})$/)) && m === 'DELETE') return sendJson(res, 200, await store.withWipeReport(async () => { await sounds.remove(match[1], { aside: aside() }); purgeOld(); return { ok: true, kept: aside() }; }));
  if (p.startsWith('/sounds/') && m === 'GET') {
    const file = await sounds.filePath(decodeURIComponent(p.slice('/sounds/'.length)));
    return file ? serveFile(req, res, file, PRIVATE) : sendJson(res, 404, { error: 'Not found' });
  }
  if (p.startsWith('/voice/') && m === 'GET') {
    const file = await voice.clipPath(decodeURIComponent(p.slice('/voice/'.length)));
    return file ? serveFile(req, res, file, PRIVATE) : sendJson(res, 404, { error: 'Not found' });
  }
  if (p === '/api/comfy/loras/files' && m === 'POST') {
    const body = await readBody(req);
    const settings = await store.getSettings();
    const names = (Array.isArray(body.names) ? body.names : []).filter(n => typeof n === 'string').slice(0, 50);
    return sendJson(res, 200, await comfy.loraFiles(settings.comfyUrl, names).catch(() => ({})));
  }
  if (p === '/api/comfy/loras' && m === 'GET') {
    const settings = await store.getSettings();
    try {
      return sendJson(res, 200, { loras: await comfy.loraList(settings.comfyUrl) });
    } catch (err) {
      return sendJson(res, 200, { loras: [], error: err.message });
    }
  }
  // ⬇ Get more LoRAs: the ones Civitai has for a model, into that model's folder in ComfyUI (lib/loras.js).
  if (p === '/api/loras/civitai' && m === 'GET') return sendJson(res, 200, await loras.status());
  if (p === '/api/loras/civitai' && m === 'POST') return sendJson(res, 200, await loras.connect((await readBody(req)).key));
  if (p === '/api/loras/civitai' && m === 'DELETE') return sendJson(res, 200, await loras.forget());
  if (p === '/api/loras/search' && m === 'GET') {
    const settings = await store.getSettings();
    const model = await store.getModel(url.searchParams.get('model') || '').catch(() => null);
    if (!model) return sendJson(res, 404, { error: 'Model not found' });
    const known = await loras.allBases();
    const plan = loras.planFor(model, settings.loraBases?.[model.id], known);
    const have = await comfy.loraList(settings.comfyUrl).catch(() => null);
    const found = await loras.search({ bases: plan.bases, q: url.searchParams.get('q') || '', sort: url.searchParams.get('sort') || '', cursor: url.searchParams.get('cursor') || '', adult: settings.loraAdult !== false, kind: plan.kind }, have);
    return sendJson(res, 200, { ...found, ...plan, known, adult: settings.loraAdult !== false, civitai: await loras.status(), comfy: Boolean(have) });
  }
  if (p === '/api/loras/model' && m === 'GET') {
    const settings = await store.getSettings();
    const model = await store.getModel(url.searchParams.get('model') || '').catch(() => null);
    const plan = model ? loras.planFor(model, settings.loraBases?.[model.id], await loras.allBases()) : { bases: [] };
    const have = await comfy.loraList(settings.comfyUrl).catch(() => null);
    return sendJson(res, 200, await loras.details(url.searchParams.get('id'), { bases: plan.bases, list: have, adult: settings.loraAdult !== false }));
  }
  if (p === '/api/loras/get' && m === 'POST') {
    const settings = await store.getSettings();
    const body = await readBody(req);
    const dirs = (await comfy.modelFolders(settings.comfyUrl))?.loras;
    return sendJson(res, 200, await loras.get(dirs, { versionId: body.versionId, folder: body.folder, replace: body.replace, beside: body.beside }));
  }
  if (p === '/api/loras/updates' && m === 'POST') {
    const settings = await store.getSettings();
    const body = await readBody(req);
    const have = await comfy.loraList(settings.comfyUrl).catch(() => null);
    if (!have) return sendJson(res, 200, { files: [], unread: 0, offline: false, comfy: false, civitai: await loras.status() });
    const dirs = (await comfy.modelFolders(settings.comfyUrl).catch(() => null))?.loras || null;
    return sendJson(res, 200, { ...(await loras.updates(have, dirs, { folder: String(body.folder || ''), identify: Boolean(body.identify), fresh: Boolean(body.fresh) })), comfy: true, local: Boolean(dirs), civitai: await loras.status() });
  }
  if (p === '/api/loras/skip' && m === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, await loras.skip(String(body.file || ''), body.versionId));
  }
  if (p === '/api/loras/image' && m === 'GET') {
    const pic = await loras.image(url.searchParams.get('u'), { big: url.searchParams.has('big') });
    res.writeHead(200, { 'Content-Type': pic.type, 'Content-Length': pic.body.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    return res.end(pic.body);
  }
  if (p === '/api/comfy/workflows' && m === 'GET') {
    const settings = await store.getSettings();
    return sendJson(res, 200, await comfy.savedWorkflows(settings.comfyUrl));
  }
  if (p === '/api/recipe' && m === 'POST') return sendJson(res, 200, await readRecipe(await readBody(req)));
  if (p === '/api/workflows' && m === 'GET') {
    await addStarters();
    return sendJson(res, 200, await wf.listWorkflows());
  }
  if (p === '/api/workflows/starters' && m === 'GET') return sendJson(res, 200, await starterWorkflows(url.searchParams.get('model')));
  if (p === '/api/workflows/prepare' && m === 'POST') return sendJson(res, 200, await prepareWorkflow(await readBody(req)));
  if (p === '/api/workflows' && m === 'POST') {
    const body = await readBody(req);
    if (!(await store.getModel(body.modelId || ''))) throw store.httpError(400, 'Save the model first.');
    return sendJson(res, 200, wf.summary(await wf.saveWorkflow(body)));
  }
  // What model files the workflow needs that ComfyUI doesn't have (Fine-tune → Rendering offers to download them).
  if ((match = p.match(/^\/api\/workflows\/([\w-]+)\/models$/)) && m === 'GET') {
    const existing = await wf.getWorkflow(match[1]);
    if (!existing) return sendJson(res, 404, { error: 'Workflow not found' });
    const settings = await store.getSettings();
    // A workflow the check over every workflow lists is asked about afresh (ComfyUI's node list is kept five
    // minutes, so a routine look could say "fine" from before), and only a fresh answer revises that list.
    const fresh = url.searchParams.has('fresh') || health.workflows.some(p => p.id === existing.id);
    const { missing, fixes, nodes, checked, info } = await workflowModels(existing, settings.comfyUrl, { fresh });
    if (checked && fresh && health.at) { // the newer answer for this one goes into the check over every workflow
      health.workflows = health.workflows.filter(p => p.id !== existing.id);
      if (missing.length || nodes.length) health.workflows.push({ id: existing.id, name: existing.name, modelId: existing.modelId, modelName: (await store.getModel(existing.modelId).catch(() => null))?.name || '', missing, nodes });
    }
    // Mark missing model/encoder pairs on the picker. The shared VAE and LoRA
    // belong in the selected workflow's download list just once.
    const poseMissing = checked && isMossPose(existing) ? poseChoices.filter(c => {
      const p = withPoseFiles(existing, c).prompt;
      return models.checkModels({ 1: p[1], 2: p[2] }, info).missing.length;
    }).map(c => c.model.name) : undefined;
    return sendJson(res, 200, { checked, missing, nodes, fixes: fixes.length, poseMissing });
  }
  if (p === '/api/comfy/downloads' && m === 'GET') return sendJson(res, 200, models.listDownloads());
  if (p === '/api/comfy/downloads' && m === 'POST') {
    const settings = await store.getSettings();
    const body = await readBody(req);
    return sendJson(res, 200, await models.startDownload(await comfy.modelFolders(settings.comfyUrl), { name: body.name, folder: body.folder, url: body.url, replace: ['replace', 'keep'].includes(body.replace) ? body.replace : '' }));
  }
  if ((match = p.match(/^\/api\/comfy\/downloads\/([\w-]+)\/cancel$/)) && m === 'POST') return sendJson(res, 200, { ok: models.cancelDownload(match[1]) });
  if ((match = p.match(/^\/api\/workflows\/([\w-]+)\/refresh$/)) && m === 'POST') {
    const existing = await wf.getWorkflow(match[1]);
    if (!existing) return sendJson(res, 404, { error: 'Workflow not found' });
    return sendJson(res, 200, await refreshWorkflow(existing, await readBody(req)));
  }
  // Your rating of a workflow and your note on it: { rating } or { note }.
  if ((match = p.match(/^\/api\/workflows\/([\w-]+)\/about$/)) && m === 'PUT') {
    const existing = await wf.getWorkflow(match[1]);
    if (!existing) return sendJson(res, 404, { error: 'Workflow not found' });
    const { rating, note } = await readBody(req);
    return sendJson(res, 200, wf.summary(await wf.setAbout(existing, { rating, note })));
  }
  if ((match = p.match(/^\/api\/workflows\/([\w-]+)$/))) {
    if (m === 'PUT') return sendJson(res, 200, wf.summary(await wf.patchWorkflow(match[1], await readBody(req))));
    const existing = await wf.getWorkflow(match[1]);
    if (!existing) return sendJson(res, 404, { error: 'Workflow not found' });
    if (m === 'GET') {
      const settings = await store.getSettings();
      const info = await comfy.objectInfo(settings.comfyUrl).catch(() => null);
      const { candidates, warnings, producesVideo } = wf.analyze(existing.prompt, info);
      return sendJson(res, 200, { ...withPoseFiles(existing), candidates, warnings, producesVideo });
    }
    if (m === 'DELETE') {
      await wf.deleteWorkflow(match[1]);
      return sendJson(res, 200, { ok: true });
    }
  }
  // into: new work goes into the open folder (a page newer than its server doesn't promise that).
  if (p === '/api/library-folders' && m === 'GET') return sendJson(res, 200, { ...await libraryFolders.list(), into: true });
  if (p === '/api/library-folders' && m === 'POST') return sendJson(res, 200, await libraryFolders.create((await readBody(req)).name));
  if (p === '/api/library-folders/move' && m === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, body.places ? await libraryFolders.restore(body.places) : await libraryFolders.move(body.renderIds, body.folderId));
  }
  if ((match = p.match(/^\/api\/library-folders\/([\w-]+)$/))) {
    if (m === 'PATCH') return sendJson(res, 200, await libraryFolders.rename(match[1], (await readBody(req)).name));
    if (m === 'DELETE') return sendJson(res, 200, await libraryFolders.remove(match[1]));
  }
  if (p === '/api/render' && m === 'POST') return renderTake(req, res);
  if (p === '/api/renders' && m === 'GET') {
    return sendJson(res, 200, [...renderJobs.values()].filter(j => !j.done).map(j => ({
      runId: j.runId, historyId: j.historyId, index: j.index, take: j.take ?? null, versionIndex: j.versionIndex, count: j.count,
      workflowId: j.workflowId, workflowName: j.workflowName, theme: j.theme, modelName: j.modelName, modelId: j.modelId,
      aspectRatio: j.aspectRatio, startedAt: j.startedAt, folder: j.folder || null, ...j.now,
      ...(url.searchParams.has('previews') ? { preview: j.previews.get(j.now.i)?.src || null } : {}),
    })));
  }
  if (p === '/api/renders/stream' && m === 'GET') return watchAllRenders(res);
  // ⬇ Download in the Gallery's selection bar: the renders picked, as one .zip. A form posts it (files: a JSON list
  // of render file names), so the browser saves the answer as it comes, however big.
  if (p === '/api/renders/download' && m === 'POST') {
    let names;
    try { names = JSON.parse(new URLSearchParams((await readBytes(req)).toString('utf8')).get('files') || '[]'); } catch { names = null; }
    if (!Array.isArray(names) || !names.every(n => typeof n === 'string')) return sendJson(res, 400, { error: 'Which renders?' });
    const plan = await planZip(names.map(n => ({ path: within(store.RENDERS_DIR, n), name: path.basename(n) })).filter(f => f.path));
    if (!plan.entries.length) return sendJson(res, 404, { error: 'Those renders are gone.' });
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': plan.length, ...PRIVATE,
      'Content-Disposition': `attachment; filename="prompt-maker-${plan.entries.length}-renders-${new Date().toISOString().slice(0, 10)}.zip"` });
    return writeZip(plan, res).catch(() => res.destroy());
  }
  if ((match = p.match(/^\/api\/renders\/([\w-]+)\/events$/)) && m === 'GET') {
    const job = renderJobs.get(match[1]);
    return job ? sendJson(res, 200, { events: [...job.events, ...job.previews.values()].sort((a, b) => a.n - b.n), done: job.done }) : sendJson(res, 404, { error: 'That render has finished.' });
  }
  if ((match = p.match(/^\/api\/renders\/([\w-]+)\/watch$/)) && m === 'GET') {
    const job = renderJobs.get(match[1]);
    return job ? watchRenderJob(job, res) : sendJson(res, 404, { error: 'That render has finished.' });
  }
  if ((match = p.match(/^\/api\/history\/([\w-]+)\/renders\/([\w-]+)$/)) && m === 'PATCH') {
    const body = await readBody(req);
    return sendJson(res, 200, await store.withPresentFiles(await store.updateHistory(match[1], e => {
      const r = e.variations.flatMap(v => v.renders || []).find(x => x.id === match[2]);
      if (!r) throw store.httpError(404, 'Render not found.');
      if (Object.hasOwn(body, 'likeness')) { // is it the person? Your own word for it; never measured
        if (![null, 'yes', 'close', 'no'].includes(body.likeness)) throw store.httpError(400, 'Say yes, close or no.');
        if (body.likeness === null) delete r.likeness; else r.likeness = body.likeness;
      }
      // Zero is an explicit rating. Clearing removes the field, as it did before the five-point scale.
      if (Object.hasOwn(body, 'rating') || typeof body.favorite === 'boolean') {
        const rating = Object.hasOwn(body, 'rating') ? body.rating : (body.favorite ? 3 : null);
        if (rating !== null && ![0, 1, 2, 3, 4].includes(rating)) throw store.httpError(400, 'Choose a rating from 0 to 4 or clear it.');
        if (rating === null) delete r.rating; else r.rating = rating;
        delete r.favorite;
      }
      // Kept out of 🎞 Your renders (it stays everywhere else).
      if (typeof body.hidden === 'boolean') { if (body.hidden) r.hidden = true; else delete r.hidden; }
    })));
  }
  if ((match = p.match(/^\/api\/history\/([\w-]+)\/renders\/([\w-]+)$/)) && m === 'DELETE') {
    if (aside()) return sendJson(res, 200, (({ entry, ...more }) => ({ ...entry, ...more }))(await putAside(match[1], { render: match[2] })));
    return sendJson(res, 200, await store.withWipeReport(async () => store.withPresentFiles(await deleteOneRender(match[1], match[2]))));
  }
  // ❓ Help: the guide and the README (its "What's new"), as the Help page shows them, and the guide's pictures.
  if (p === '/api/help' && m === 'GET') {
    const read = f => fs.readFile(path.join(import.meta.dirname, f), 'utf8').catch(() => '');
    const shots = (await fs.readdir(HELP_SHOTS).catch(() => [])).filter(f => /^[\w.-]+\.(png|jpe?g|webp)$/i.test(f));
    return sendJson(res, 200, { version: VERSION, guide: await read(path.join('docs', 'guide.md')), readme: await read('README.md'), shots });
  }
  if (p.startsWith('/help/screenshots/') && m === 'GET') {
    const name = decodeURIComponent(p.slice('/help/screenshots/'.length));
    const file = /^[\w.-]+\.(png|jpe?g|webp)$/i.test(name) ? within(HELP_SHOTS, name) : null;
    return file ? serveFile(req, res, file) : sendJson(res, 404, { error: 'Not found' });
  }
  // ---- Pictures and videos from your computer (lib/own-files.js): the raw file as the body ----
  if (p === '/api/own/picture' && m === 'POST') return sendJson(res, 200, { entry: await ownFiles.addPicture(most => readBytes(req, most), ownPicture(url)) });
  if (p === '/api/own/video' && m === 'POST') return sendJson(res, 200, await asJob(url.searchParams.get('job'), job => {
    res.on('close', () => { if (!res.writableFinished) job.stop.abort(); }); // (the page was closed: nobody waits for it)
    return ownFiles.addVideo(req, { name: url.searchParams.get('name'), bytes: Number(req.headers['content-length']) || 0, job });
  }));
  // A photo from an iPhone, as a picture the page can show (it goes in as any other picture after that).
  if (p === '/api/own/heic' && m === 'POST') {
    if (!(await videotools.hasFfmpeg())) throw store.httpError(400, 'Photos from an iPhone (HEIC) need ffmpeg on this computer. Settings → Services sets it up.');
    const jpeg = await heicToJpeg(await readBytes(req, 100 * 1024 * 1024), os.tmpdir());
    if (!jpeg) throw store.httpError(415, 'This HEIC photo can’t be read here. Settings → Services can set up a newer ffmpeg, or save the photo as JPEG first.');
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': jpeg.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(jpeg);
  }
  // ---- Finish a picture: repairs of spots, and enlarging (lib/finish.js) ----
  if (p === '/api/finish' && m === 'GET') return sendJson(res, 200, await finish.list());
  if (p === '/api/finish' && m === 'POST') return sendJson(res, 200, await finish.open(await readBody(req)));
  // A picture from your computer: a card of its own in the Library (without a prompt, like a joined film), opened there.
  if (p === '/api/finish/picture' && m === 'POST') {
    const entry = await ownFiles.addPicture(most => readBytes(req, most), ownPicture(url));
    return sendJson(res, 200, { entry, work: await finish.open({ renderId: entry.variations[0].renders[0].id }) });
  }
  if ((match = p.match(/^\/api\/finish\/([a-f0-9]{12})$/))) {
    if (m === 'GET') return sendJson(res, 200, await finish.get(match[1]));
    if (m === 'PATCH') return sendJson(res, 200, await finish.update(match[1], await readBody(req)));
    if (m === 'DELETE') return sendJson(res, 200, await store.withWipeReport(() => finish.forget(match[1])));
  }
  if ((match = p.match(/^\/api\/finish\/([a-f0-9]{12})\/(helpers|base|draft|try|stop|enlarge|keep)$/))) {
    const [, id, what] = match;
    if (what === 'helpers' && m === 'GET') return sendJson(res, 200, await finish.helpers(id));
    if (what === 'base' && m === 'PUT') return sendJson(res, 200, await finish.setBase(id, await readBytes(req, 250 * 1024 * 1024)));
    if (what === 'draft' && m === 'POST') return sendJson(res, 200, await finish.noteDraft(id, await readBody(req)));
    if (what === 'stop' && m === 'POST') return sendJson(res, 200, await finish.stop(id));
    if (what === 'try' && m === 'POST') return sendJson(res, 200, await finish.attempt(id, await readBody(req)));
    if (what === 'enlarge' && m === 'POST') return sendJson(res, 200, await finish.enlarge(id, await readBody(req)));
    if (what === 'keep' && m === 'POST') {
      const { render, work, entryId } = await finish.keep(id, await readBody(req)), folder = await libraryFolders.folderOf(work.source.renderId).catch(() => null);
      if (folder) await libraryFolders.move([render.id], folder).catch(err => console.warn(`Couldn't put a finished picture in its folder: ${err.message}`));
      return sendJson(res, 200, { work, render, entry: await store.withPresentFiles(await store.getHistory(entryId)) });
    }
  }
  if (p.startsWith('/finish/') && m === 'GET') {
    const file = await finish.filePath(decodeURIComponent(p.slice('/finish/'.length)));
    return file ? serveFile(req, res, file, { ...PRIVATE, 'X-Content-Type-Options': 'nosniff' }) : sendJson(res, 404, { error: 'Not found' });
  }
  if (p.startsWith('/renders/') && m === 'GET') {
    const file = within(store.RENDERS_DIR, decodeURIComponent(p.slice('/renders/'.length)));
    return file ? serveFile(req, res, file, PRIVATE) : sendJson(res, 404, { error: 'Not found' });
  }

  if (p.startsWith('/sketch-pictures/') && m === 'GET') {
    const file = store.sketchPicturePath(decodeURIComponent(p.slice('/sketch-pictures/'.length)));
    return file ? serveFile(req, res, file, { ...PRIVATE, 'X-Content-Type-Options': 'nosniff' }) : sendJson(res, 404, { error: 'Not found' });
  }
  if (p.startsWith('/videos/') && m === 'GET') {
    const file = store.videoPath(decodeURIComponent(p.slice('/videos/'.length)));
    return file ? serveFile(req, res, file, PRIVATE) : sendJson(res, 404, { error: 'Not found' });
  }
  if (p.startsWith('/images/') && m === 'GET') {
    const file = within(store.IMAGES_DIR, decodeURIComponent(p.slice('/images/'.length)));
    return file ? serveFile(req, res, file, PRIVATE) : sendJson(res, 404, { error: 'Not found' });
  }

  if (m === 'GET' && !p.startsWith('/api/')) {
    const rel = p === '/' ? 'index.html' : decodeURIComponent(p.slice(1));
    const file = within(PUBLIC_DIR, rel);
    const headers = { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' };
    return file ? serveFile(req, res, file, headers) : sendJson(res, 404, { error: 'Not found' });
  }

  sendJson(res, 404, { error: 'Not found' });
}

const moved = await store.init();
if (moved.length) console.log(`Moved your data out of the app folder into ${store.DATA_DIR}: ${moved.join(', ')}`);
const swept = await store.sweepOrphans().catch(err => (console.warn(`Couldn't tidy the data folder: ${err.message}`), 0));
await people.tidy().catch(err => console.warn(`Couldn't look after your people: ${err.message}`));
await sounds.recover().catch(err => console.warn(`Couldn't look after your sounds: ${err.message}`));
const every = await store.allKnown().catch(() => null);
if (every) voice.sweepClips(every.map(e => e.line?.file).filter(Boolean)).catch(() => {});
if (swept) console.log(`Removed ${swept} file${swept === 1 ? '' : 's'} no History entry uses anymore.`);
const leftovers = await sweepComfyLeftovers().catch(err => (console.warn(`Couldn't tidy ComfyUI's input folder: ${err.message}`), 0));
if (leftovers) console.log(`Removed ${leftovers} file${leftovers === 1 ? '' : 's'} Prompt Maker had put in ComfyUI's input folder that nothing uses anymore.`);
await wf.initWorkflows();
await finish.recover().catch(err => console.warn(`Couldn't look after the repairs of pictures: ${err.message}`));
ownFiles.tidy();
purgeOld().then(tidyFinish);
setInterval(() => purgeOld().then(tidyFinish), 12 * 60 * 60 * 1000).unref(); // (Recently deleted: what has been there for a month)
if ((await store.getWindowPrefs().catch(() => null))?.scrub) watchWindow(); // a 🗑 Delete everything whose window was still open when Prompt Maker stopped

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Prompt-Maker', VERSION); // (a window that was open before an update sees that it is an old one)
  try {
    await route(req, res);
  } catch (err) {
    const status = err.status || (err instanceof URIError ? 404 : 500); // an address that can't be read names nothing
    if (status === 500) console.error(err);
    if (!res.headersSent) sendJson(res, status, { error: err.message || 'Server error', ...(err.missingModels ? { missing: err.missingModels } : {}), ...(err.work ? { work: err.work } : {}) });
    else res.end();
  }
});

// What the set-ups do once ComfyUI is in: point Settings → ComfyUI at it and start it.
async function startComfyAt(dir) {
  const settings = await store.updateSettings({ comfyDir: dir });
  await services.startComfy(settings);
}

// Stopping.
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { voice.stopWorker().finally(() => process.exit(0)); });

// ↻ Restart: under its service the service restarts it; started by hand (npm start, start.sh, start.bat) a fresh
// copy of this server is started once this one has let go of the port. The answer to the request goes out first.
// A sound that is being made was ordered already, and may be paid for: nothing stops this program meanwhile unasked.
function notWhileMaking({ force = false } = {}) {
  if (!force && sounds.busy()) throw store.httpError(409, 'Something is still being made on the Voices & sound page, and may be lost, with what it costs, if Prompt Maker stops now. Give it a minute.');
  if (!force && making.busy()) throw store.httpError(409, 'Your story is still having pictures or clips made. Wait for them, or press Stop on the Story page. What is left can go on after the restart.');
  if (!force && joining.size) throw store.httpError(409, 'A video is still being put together or brought in, and is lost if Prompt Maker stops now. Give it a minute.');
}
function restartApp() {
  setTimeout(async () => {
    if (await services.underService()) {
      spawn(process.env.SYSTEMCTL_BIN || 'systemctl', ['--user', 'restart', 'prompt-maker.service'], { detached: true, stdio: 'ignore' }).unref();
      return;
    }
    server.close();
    server.closeAllConnections?.();
    await voice.stopWorker();
    // Started by a parent that manages it (the test suite, over IPC): it starts us again, so no copy of ours escapes it.
    if (process.send) return process.send({ restart: true }, () => setTimeout(() => process.exit(0), 200));
    spawn(process.execPath, [path.join(import.meta.dirname, 'server.js')], { cwd: import.meta.dirname, env: process.env, detached: true, stdio: 'ignore', windowsHide: true }).unref();
    setTimeout(() => process.exit(0), 200);
  }, 300);
}

// ⬆ Update on Windows: the downloaded installer takes over once the answer is out. This copy closes its session and
// stops, the installer puts the new files in and starts Prompt Maker again; the page waits for it, then reloads.
function installUpdate(file) {
  setTimeout(async () => {
    server.close();
    server.closeAllConnections?.();
    await voice.stopWorker();
    update.runInstaller(file);
    setTimeout(() => process.exit(0), 500);
  }, 300);
}

// The port may still be the last copy's for a moment after a restart: try again for a few seconds.
let listenTries = 0;
server.requestTimeout = 3600000; // (an hour of camera footage takes longer than Node's five minutes to come in)
server.on('error', err => {
  if (err.code === 'EADDRINUSE' && listenTries++ < 40) return setTimeout(() => server.listen(PORT, HOST), 250);
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is taken: is Prompt Maker already running?` : err.message);
  process.exit(1);
});
server.listen(PORT, HOST, async () => {
  console.log(`Prompt Maker running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  // "Start ComfyUI too" (Settings → Services): bring it up along with Prompt Maker, unless it's already running.
  const settings = await store.getSettings().catch(() => null);
  // The start-with-the-computer setup written by an older version, or for this copy's Node that's gone: rewrite it.
  autostart.status().then(st => (st.missing || st.old) && !st.elsewhere && autostart.repair()).catch(() => {});
  // "Connect the second graphics card along with it", where there is one.
  if (settings) secondCard.connectAtStart(settings).then(on => on && console.log('Connecting the second graphics card…'), err => console.warn(err.message));
  if (settings?.comfyAutostart && !(await comfyPresent(settings))) {
    services.startComfy(settings).then(() => console.log('Starting ComfyUI…'), err => console.warn(`Couldn't start ComfyUI: ${err.message}`));
  } else if (settings && (await comfyUp(settings))) {
    comfyAnswered(settings, true); // every workflow checked in the background, so Fine-tune → Rendering can say what can't render
  }
});
