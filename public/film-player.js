// Plays a film in the page: its clips one after another, with its sounds under them. Time goes by the clock of the
// sound, and the picture follows it, so music never stutters where one clip gives way to the next. What is where, and
// how loud, comes from film-sound.js, like the saved video.
import { clipPoints, dipPoints, fadePoints, levelAt } from './film-sound.js';

const PEAKS = 100; // heights kept of every second of a sound, to draw it
const UNREADABLE = 'This video could not be previewed. Refresh your videos or choose another clip.';

// screens: two <video>s on top of each other: one plays while the other gets the next clip ready. Each has an <img> right
// after it, for a clip that is a picture. veil: black, over both.
// onMissing(ids): these sounds of the film couldn't be read, so they aren't heard.
export function filmPlayer({ screens, veil, onTime = () => {}, onClip = () => {}, onState = () => {}, onTrouble = () => {}, onMissing = () => {} }) {
  let plan = { total: 0, clips: [], sounds: [], dips: [] }, videoOf = () => '', soundUrl = () => '', lookOf = () => ({});
  let [front, back] = screens, context = null, master = null, music = null, nodes = [], wired = false;
  let playing = false, loading = false, turn = 0, zero = 0, at = 0, current = null, repeat = null, frame = 0;
  let under = null; // the clip that is going while the next one comes (they are on screen together)
  const sounds = new Map(); // url → { buffer, peaks, failed, wait }

  // ---------- the sounds ----------
  function load(url, again = false) { // (again: also one that couldn't be read before)
    if (!url) return Promise.resolve(null);
    if (again && sounds.get(url)?.failed) sounds.delete(url);
    if (!sounds.has(url)) {
      const it = { buffer: null, peaks: null, failed: false };
      it.wait = (async () => {
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(res.statusText);
          it.buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await res.arrayBuffer());
          it.peaks = peaksOf(it.buffer);
        } catch { it.failed = true; }
        return it;
      })();
      sounds.set(url, it);
    }
    return sounds.get(url).wait;
  }
  function peaksOf(buffer) {
    const step = buffer.sampleRate / PEAKS, data = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)), out = new Float32Array(Math.ceil(buffer.length / step));
    for (let i = 0; i < out.length; i++) { let most = 0; for (const d of data) for (let k = Math.floor(i * step), end = Math.min(d.length, (i + 1) * step); k < end; k += 3) most = Math.max(most, Math.abs(d[k])); out[i] = most; }
    return out;
  }
  // The clock a film runs on: that of the sound, or the page's own when there is no sound. It stays the same one until you stop.
  let bySound = false;
  const clock = () => (bySound ? context.currentTime : performance.now() / 1000);
  function open() {
    if (context) return;
    context = new AudioContext();
    context.onstatechange = () => { if (!playing) return; if (bySound && context.state !== 'running') pause(); else if (!bySound && context.state === 'running') { at = now(); begin(); } }; // (headphones went, or came)
    const guard = context.createDynamicsCompressor(); // (loud moments are held back, as in the saved video)
    guard.threshold.value = -1; guard.knee.value = 0; guard.ratio.value = 20; guard.attack.value = 0.002; guard.release.value = 0.1;
    master = context.createGain(); music = context.createGain();
    music.connect(master); master.connect(guard); guard.connect(context.destination);
  }
  // The clips' own sound goes the same way as the rest, so loud moments are held back together. (Not before the sound
  // of this computer runs: a video that waits for it would stand still.)
  function wire() { if (wired || context.state !== 'running') return; wired = true; for (const el of screens) context.createMediaElementSource(el).connect(master); }
  function hush() { for (const { node, gain } of nodes) { try { node.stop(); } catch { /* it ended */ } node.disconnect(); gain.disconnect(); } nodes = []; }
  function lines(param, points, from) { // (a level that goes along lines, from this moment on)
    param.cancelScheduledValues(0);
    param.setValueAtTime(levelAt(points, from), zero + from);
    for (const [t, v] of points) if (t > from) param.linearRampToValueAtTime(v, zero + t);
  }
  // How loud everything is, from this moment on, for what is playing already.
  const loudOf = s => fadePoints(s).map(([t, v]) => [t, v * s.gain]);
  function level(from) {
    if (!bySound) return;
    lines(music.gain, dipPoints(plan.dips), from);
    for (const n of nodes) { const s = plan.sounds.find(x => x.id === n.id); if (s) lines(n.gain.gain, loudOf(s), from); }
  }
  const shape = p => JSON.stringify(p.sounds.map(s => [s.id, s.sound, s.kind, s.at, s.seconds, s.from, s.every]));
  function schedule(from) {
    hush();
    if (!bySound) return;
    lines(music.gain, dipPoints(plan.dips), from);
    for (const s of plan.sounds) {
      const buffer = sounds.get(soundUrl(s.sound))?.buffer;
      if (!buffer || s.seconds <= 0 || s.at + s.seconds <= from) continue;
      const node = context.createBufferSource(), gain = context.createGain(), late = Math.max(0, from - s.at);
      node.buffer = buffer;
      node.connect(gain); gain.connect(s.kind === 'music' ? music : master);
      if (s.every) { node.loop = true; node.loopStart = s.from; node.loopEnd = Math.min(buffer.duration, s.from + s.every); }
      lines(gain.gain, loudOf(s), from);
      node.start(zero + Math.max(s.at, from), s.from + (s.every ? late % s.every : late));
      node.stop(zero + s.at + s.seconds);
      nodes.push({ id: s.id, node, gain });
    }
  }

  // ---------- the picture ----------
  const indexAt = t => Math.max(0, plan.clips.findLastIndex(c => c.at <= t + 1e-4));
  const pic = el => el.nextElementSibling, isPic = el => el.classList.contains('still');
  const ready = el => (isPic(el) ? pic(el).complete && pic(el).naturalWidth > 0 : el.readyState >= 2 && !el.seeking), broken = el => (isPic(el) ? pic(el).complete && !pic(el).naturalWidth : Boolean(el.error));
  const until = (el, test, most) => new Promise(done => {
    const names = ['loadeddata', 'seeked', 'canplay', 'load', 'error'], end = () => { clearTimeout(timer); for (const it of [el, pic(el)]) names.forEach(n => it.removeEventListener(n, look)); done(); }, look = () => { if (test()) end(); };
    const timer = setTimeout(end, most);
    for (const it of [el, pic(el)]) names.forEach(n => it.addEventListener(n, look));
    look();
  });
  // How a clip sits in the film: whole, or filling it with the part of it that you chose.
  function dress(el) {
    const look = lookOf(el.clip) || {}, fit = look.fit, view = fit === 'fill' && look.view || [0.5, 0.5]; // (a whole picture is always in the middle)
    for (const it of [el, pic(el)]) { it.style.objectFit = fit === 'fill' ? 'cover' : 'contain'; it.style.objectPosition = view.map(n => `${n * 100}%`).join(' '); }
  }
  // How far each of the two has come, or gone, at a moment.
  const see = (el, n) => { for (const it of [el, pic(el)]) it.style.opacity = n; };
  const loud = (el, gain) => { el.volume = Math.min(1, Math.max(0, gain)); el.muted = gain <= 0; };
  function looks(t) {
    const i = indexAt(Math.min(t, plan.total - 0.001)), c = plan.clips[i];
    if (!c || front.clip !== c.id) { see(front, 1); return; }
    const up = levelAt(clipPoints(c, plan.clips[i + 1]), t), mixing = c.mix > 0 && t < c.at + c.mix;
    see(front, mixing ? up : 1);
    veil.style.opacity = mixing ? 0 : 1 - up;
    loud(front, c.gain * up);
    if (under) loud(back, (plan.clips.find(x => x.id === under)?.gain ?? 0) * (1 - up));
  }
  function alone() { if (!under) return; under = null; back.classList.remove('under'); back.pause(); see(back, 1); }
  function put(el, clip, moment) {
    const url = new URL(videoOf(clip.id), location.href).href, look = lookOf(clip.id);
    el.clip = clip.id;
    el.volume = clip.gain; el.muted = clip.gain === 0;
    dress(el);
    el.classList.toggle('still', Boolean(look.still));
    if (look.still) { el.pause(); if (pic(el).src !== url) pic(el).src = url; return; }
    if (el.src !== url) { el.src = url; el.preload = 'auto'; }
    if (Math.abs(el.currentTime - moment) > 0.01) el.currentTime = moment;
  }
  function swap(stays = false) { alone(); [front, back] = [back, front]; front.classList.add('front'); back.classList.remove('front'); if (stays) { under = back.clip; back.classList.add('under'); see(back, 1); } else back.pause(); }
  function getReady(i) { // (the next clip, waiting on its first picture)
    const next = plan.clips[i];
    if (under) return; // (once the one before is gone)
    if (next && videoOf(next.id)) { back.pause(); back.playbackRate = 1; put(back, next, next.start); }
  }
  // Another clip on the screen. The last picture of the one before stays until it is there.
  function turnTo(i, t) {
    const next = plan.clips[i], was = plan.clips.find(c => c.id === current), moment = next.start + t - next.at;
    current = next.id;
    onClip(next.id);
    if (!videoOf(next.id)) { alone(); front.pause(); return; }
    const mixing = next.mix > 0 && t < next.at + next.mix && was && front.clip === was.id;
    // (The rest of a clip that was cut in two plays on.)
    if (!mixing && was && front.clip === was.id && !isPic(front) && videoOf(was.id) === videoOf(next.id) && Math.abs(front.currentTime - moment) < 0.1) { alone(); front.clip = next.id; front.volume = next.gain; front.muted = next.gain === 0; dress(front); return getReady(i + 1); }
    alone();
    if (back.clip !== next.id || (!isPic(back) && Math.abs(back.currentTime - moment) > 0.3)) put(back, next, moment);
    const mine = turn;
    const go = () => {
      if (mine !== turn || current !== next.id || front.clip === next.id) return; // (it was paused or moved meanwhile)
      swap(mixing);
      if (broken(front)) onTrouble(UNREADABLE);
      looks(now());
      if (playing) start(front);
      getReady(i + 1);
    };
    if (ready(back)) return go();
    if (!mixing) front.pause(); // (not on past its end)
    until(back, () => ready(back) || broken(back), 4000).then(go);
  }
  const start = el => isPic(el) || el.play().catch(err => { if (err.name === 'NotAllowedError') { pause(); onTrouble('Press ▶ to continue.'); } });

  // ---------- time ----------
  const now = () => (playing ? Math.min(plan.total, Math.max(0, clock() - zero)) : at);
  function tick() {
    if (!playing) return;
    const t = now(), clip = plan.clips[indexAt(t)];
    if (repeat && t >= Math.min(repeat[1], plan.total) - 0.01) { at = repeat[0]; return begin(); }
    if (t >= plan.total - 0.01) { at = plan.total; stop(); return onTime(at); }
    if (clip.id !== current) turnTo(plan.clips.indexOf(clip), t);
    else if (under && (t >= clip.at + clip.mix || !clip.mix)) { alone(); getReady(plan.clips.indexOf(clip) + 1); }
    else if (front.clip === clip.id && !isPic(front) && !front.seeking && !front.paused) {
      const off = front.currentTime - (clip.start + t - clip.at);
      if (Math.abs(off) > 0.35) front.currentTime = clip.start + t - clip.at + 0.03;
      front.playbackRate = Math.abs(off) > 0.03 ? 1 - Math.max(-0.06, Math.min(0.06, off)) : 1;
    }
    looks(t);
    onTime(t);
  }
  const beat = () => { tick(); if (playing) frame = requestAnimationFrame(beat); };
  function stop() {
    playing = loading = false; turn++;
    cancelAnimationFrame(frame);
    hush();
    front.pause(); back.pause(); front.playbackRate = 1;
    onState(false);
  }
  function pause() { if (!playing && !loading) return; at = now(); stop(); show(at); }
  async function begin() {
    const mine = ++turn;
    hush();
    cancelAnimationFrame(frame);
    playing = false; loading = true;
    show(at);
    const wait = Promise.all([Promise.race([Promise.all(plan.sounds.map(s => load(soundUrl(s.sound), true))), new Promise(r => setTimeout(r, 8000))]), until(front, () => ready(front) || broken(front), 5000), under ? until(back, () => ready(back) || broken(back), 5000) : null]), slow = setTimeout(() => mine === turn && onState('loading'), 250);
    await Promise.race([context.resume(), new Promise(r => setTimeout(r, 600))]);
    await wait;
    clearTimeout(slow);
    if (mine !== turn) return;
    wire();
    if (wired && context.state !== 'running') { stop(); return onTrouble('The sound of this computer isn’t ready. Press ▶ to try again.'); }
    onMissing(plan.sounds.filter(s => s.seconds > 0 && soundUrl(s.sound) && !sounds.get(soundUrl(s.sound))?.buffer).map(s => s.sound));
    bySound = context.state === 'running';
    zero = clock() + 0.05 - at;
    playing = true; loading = false;
    schedule(at);
    start(front);
    if (under) start(back); else getReady(indexAt(at) + 1);
    onState(true);
    frame = requestAnimationFrame(beat);
  }
  function play() {
    if (!plan.total) return;
    open();
    if (repeat && (at < repeat[0] - 0.01 || at >= repeat[1] - 0.05)) at = repeat[0];
    if (at >= plan.total - 0.05) at = 0;
    return begin();
  }
  // (Seeks one after another, or a slider that moves fast would never show a picture.)
  function aim(el, clip, moment) { if (el.clip === clip.id && el.seeking && !isPic(el)) el.want = () => put(el, clip, moment); else { el.want = null; put(el, clip, moment); } }
  // The film as it stands at a moment, without playing. (nearly: just before the end of a clip its last picture is on screen.)
  const nearly = () => 0.45 / (plan.fps || 24);
  function show(t) {
    const empty = el => { if (el.hasAttribute('src')) { el.removeAttribute('src'); el.load(); } pic(el).removeAttribute('src'); el.clip = null; };
    if (!plan.clips.length) { current = null; alone(); veil.style.opacity = 0; for (const el of screens) empty(el); return onTime(0); }
    at = Math.min(Math.max(0, t), plan.total);
    const i = indexAt(Math.min(at, plan.total - 0.001)), clip = plan.clips[i];
    if (current !== clip.id) { current = clip.id; onClip(clip.id); }
    // (While two clips are on screen together, the one before is under it.)
    const before = clip.mix > 0 && at < clip.at + clip.mix && videoOf(plan.clips[i - 1].id) ? plan.clips[i - 1] : null;
    if (!before || under !== before.id) alone();
    if (!videoOf(clip.id)) { front.pause(); empty(front); veil.style.opacity = 0; return onTime(at); }
    if (front.clip !== clip.id && back.clip === clip.id) swap();
    front.pause(); back.pause();
    if (before) { under = before.id; back.classList.add('under'); aim(back, before, before.start + Math.min(at - before.at, before.seconds - nearly())); } else back.want = null;
    const moment = clip.start + Math.min(at - clip.at, Math.max(0, clip.seconds - nearly()));
    aim(front, clip, moment);
    looks(at);
    onTime(at);
  }
  for (const el of screens) {
    el.clip = el.want = null;
    el.addEventListener('seeked', () => { const go = el.want; el.want = null; if (go && !playing) { go(); looks(at); } });
    el.addEventListener('error', () => { if (el === front && el.hasAttribute('src')) { pause(); onTrouble(UNREADABLE); } });
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  return {
    // What the film is now, while it plays too. videoOf(clip id) and soundUrl(sound id) give addresses, lookOf(clip id) how
    // it is shown: { still, fit, view }.
    set(next, from) {
      const t = now(), had = shape(plan), used = new Set(next.sounds.map(s => from.soundUrl(s.sound)));
      ({ videoOf, soundUrl, lookOf } = from);
      plan = next;
      for (const url of sounds.keys()) if (!used.has(url)) sounds.delete(url); // (a song takes a lot of memory)
      for (const el of screens) { const c = plan.clips.find(c => c.id === el.clip); if (c) { el.volume = c.gain; el.muted = c.gain === 0; dress(el); } else el.clip = null; }
      for (const s of plan.sounds) { const url = soundUrl(s.sound); if (!sounds.get(url)?.buffer) load(url).then(it => { if (it?.buffer && playing) schedule(now() + 0.03); }); }
      if (!playing) return;
      if (!plan.total) { at = 0; return stop(); }
      if (t >= plan.total) { at = plan.total; stop(); return show(at); }
      if (had === shape(plan)) level(t + 0.01); else schedule(t + 0.03);
      if (front.clip === current) getReady(indexAt(t) + 1);
    },
    play, pause, show,
    toggle() { if (playing || loading) pause(); else play(); },
    seek(t) { at = Math.min(Math.max(0, t), plan.total); if (playing || loading) begin(); else show(at); },
    // One picture of a video that isn't in the film (yet): while its beginning or end is being moved.
    peek(moment) { if (playing || loading) pause(); if (isPic(front)) return; alone(); see(front, 1); veil.style.opacity = 0; if (front.seeking) front.want = () => { front.currentTime = moment; }; else front.currentTime = moment; },
    repeat(range) { repeat = range; },
    get time() { return now(); },
    get playing() { return playing || loading; },
    sound: url => sounds.get(url) || null, load,
    forget() { hush(); sounds.clear(); },
  };
}
