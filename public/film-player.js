// Plays a film in the page: its clips one after another, with its sounds under them. Time goes by the clock of the
// sound, and the picture follows it, so music never stutters where one clip gives way to the next. What is where, and
// how loud, comes from film-sound.js, like the saved video.
import { dipPoints, fadePoints, levelAt } from './film-sound.js';

const PEAKS = 100; // heights kept of every second of a sound, to draw it
const UNREADABLE = 'This video could not be previewed. Refresh your videos or choose another clip.';

// screens: two <video>s on top of each other: one plays while the other gets the next clip ready.
// onMissing(ids): these sounds of the film couldn't be read, so they aren't heard.
export function filmPlayer({ screens, onTime = () => {}, onClip = () => {}, onState = () => {}, onTrouble = () => {}, onMissing = () => {} }) {
  let plan = { total: 0, clips: [], sounds: [], dips: [] }, videoOf = () => '', soundUrl = () => '';
  let [front, back] = screens, context = null, master = null, music = null, nodes = [], wired = false;
  let playing = false, loading = false, turn = 0, zero = 0, at = 0, current = null, repeat = null, frame = 0, still = null;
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
  const ready = el => el.readyState >= 2 && !el.seeking;
  const until = (el, test, most) => new Promise(done => {
    const names = ['loadeddata', 'seeked', 'canplay', 'error'], end = () => { clearTimeout(timer); names.forEach(n => el.removeEventListener(n, look)); done(); }, look = () => { if (test()) end(); };
    const timer = setTimeout(end, most);
    names.forEach(n => el.addEventListener(n, look));
    look();
  });
  function put(el, clip, moment) {
    const url = new URL(videoOf(clip.id), location.href).href;
    el.clip = clip.id;
    el.volume = clip.gain; el.muted = clip.gain === 0;
    if (el.src !== url) { el.src = url; el.preload = 'auto'; }
    if (Math.abs(el.currentTime - moment) > 0.01) el.currentTime = moment;
  }
  function swap() { [front, back] = [back, front]; front.classList.add('front'); back.classList.remove('front'); back.pause(); }
  function getReady(i) { // (the next clip, waiting on its first picture)
    const next = plan.clips[i];
    if (next && videoOf(next.id)) { back.pause(); back.playbackRate = 1; put(back, next, next.start); }
  }
  // Another clip on the screen. The last picture of the one before stays until it is there.
  function turnTo(i, t) {
    const next = plan.clips[i], was = plan.clips.find(c => c.id === current), moment = next.start + t - next.at;
    current = next.id;
    onClip(next.id);
    if (!videoOf(next.id)) { front.pause(); return; }
    // (The rest of a clip that was cut in two plays on.)
    if (was && front.clip === was.id && videoOf(was.id) === videoOf(next.id) && Math.abs(front.currentTime - moment) < 0.1) { front.clip = next.id; front.volume = next.gain; front.muted = next.gain === 0; return getReady(i + 1); }
    if (back.clip !== next.id || Math.abs(back.currentTime - moment) > 0.3) put(back, next, moment);
    const mine = turn;
    const go = () => {
      if (mine !== turn || current !== next.id || front.clip === next.id) return; // (it was paused or moved meanwhile)
      swap();
      if (front.error) onTrouble(UNREADABLE);
      if (playing) start(front);
      getReady(i + 1);
    };
    if (ready(back)) return go();
    front.pause(); // (not on past its end)
    until(back, () => ready(back) || back.error, 4000).then(go);
  }
  const start = el => el.play().catch(err => { if (err.name === 'NotAllowedError') { pause(); onTrouble('Press ▶ to continue.'); } });

  // ---------- time ----------
  const now = () => (playing ? Math.min(plan.total, Math.max(0, clock() - zero)) : at);
  function tick() {
    if (!playing) return;
    const t = now(), clip = plan.clips[indexAt(t)];
    if (repeat && t >= Math.min(repeat[1], plan.total) - 0.01) { at = repeat[0]; return begin(); }
    if (t >= plan.total - 0.01) { at = plan.total; stop(); return onTime(at); }
    if (clip.id !== current) turnTo(plan.clips.indexOf(clip), t);
    else if (front.clip === clip.id && !front.seeking && !front.paused) {
      const off = front.currentTime - (clip.start + t - clip.at);
      if (Math.abs(off) > 0.35) front.currentTime = clip.start + t - clip.at + 0.03;
      front.playbackRate = Math.abs(off) > 0.03 ? 1 - Math.max(-0.06, Math.min(0.06, off)) : 1;
    }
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
    const wait = Promise.all([Promise.race([Promise.all(plan.sounds.map(s => load(soundUrl(s.sound), true))), new Promise(r => setTimeout(r, 8000))]), until(front, () => ready(front) || front.error, 5000)]), slow = setTimeout(() => mine === turn && onState('loading'), 250);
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
    getReady(indexAt(at) + 1);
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
  // The film as it stands at a moment, without playing.
  function show(t) {
    if (!plan.clips.length) { current = null; for (const el of screens) { if (el.hasAttribute('src')) { el.removeAttribute('src'); el.load(); } el.clip = null; } return onTime(0); }
    at = Math.min(Math.max(0, t), plan.total);
    const i = indexAt(Math.min(at, plan.total - 0.001)), clip = plan.clips[i];
    if (current !== clip.id) { current = clip.id; onClip(clip.id); }
    if (!videoOf(clip.id)) { front.pause(); if (front.hasAttribute('src')) { front.removeAttribute('src'); front.load(); } front.clip = null; return onTime(at); }
    if (front.clip !== clip.id && back.clip === clip.id) swap();
    front.pause();
    // (Seeks one after another, or a slider that moves fast would never show a picture.)
    const moment = clip.start + Math.min(at - clip.at, Math.max(0, clip.seconds - 0.02));
    if (front.clip === clip.id && front.seeking) { still = () => put(front, clip, moment); return onTime(at); }
    still = null;
    put(front, clip, moment);
    onTime(at);
  }
  for (const el of screens) {
    el.clip = null;
    el.addEventListener('seeked', () => { const go = still; still = null; if (go && !playing && el === front) go(); });
    el.addEventListener('error', () => { if (el === front && el.hasAttribute('src')) { pause(); onTrouble(UNREADABLE); } });
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  return {
    // What the film is now, while it plays too. videoOf(clip id) and soundUrl(sound id) give addresses.
    set(next, from) {
      const t = now(), had = shape(plan), used = new Set(next.sounds.map(s => from.soundUrl(s.sound)));
      ({ videoOf, soundUrl } = from);
      plan = next;
      for (const url of sounds.keys()) if (!used.has(url)) sounds.delete(url); // (a song takes a lot of memory)
      for (const el of screens) { const c = plan.clips.find(c => c.id === el.clip); if (c) { el.volume = c.gain; el.muted = c.gain === 0; } else el.clip = null; }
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
    peek(moment) { if (playing || loading) pause(); if (front.seeking) still = () => { front.currentTime = moment; }; else front.currentTime = moment; },
    repeat(range) { repeat = range; },
    get time() { return now(); },
    get playing() { return playing || loading; },
    sound: url => sounds.get(url) || null, load,
    forget() { hush(); sounds.clear(); },
  };
}
