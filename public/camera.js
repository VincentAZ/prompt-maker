// The preview and an unaccepted capture live only in this dialog. Each visit owns its
// streams, including a permission request that might finish after the dialog closes.
const stopTracks = stream => stream?.getTracks().forEach(track => track.stop());
const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const LIMIT = 480 * 1024 ** 2; // leave room for the last chunk under the motion video's 500 MB limit

function problem(err, what = 'camera') {
  if (['NotAllowedError', 'SecurityError'].includes(err.name)) return `Allow ${what} access in your browser and system settings, then try again.`;
  if (['NotFoundError', 'OverconstrainedError'].includes(err.name)) return `No ${what} found. Connect one and try again.`;
  if (['NotReadableError', 'AbortError'].includes(err.name)) return `The ${what} may be in use. Close other apps using it and try again.`;
  return `Couldn’t start the ${what}. Check the connection and try again.`;
}

function recorderFor(stream) {
  // Let the browser choose its codecs. Keep the actual container when the file goes to Create.
  const type = ['video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported?.(t));
  return new MediaRecorder(stream, type ? { mimeType: type } : {});
}

// photo/video: optional { label, hint, accept(file, signal) } for the current input.
// save(file, signal, progress) keeps a copy in the Library. Download always works locally.
export function openCamera({ mode = 'photo', photoOnly = false, photo, video, save } = {}) {
  if (document.getElementById('cameraDialog')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'cameraDialog';
  dialog.className = 'modal camera';
  dialog.setAttribute('data-not-assistant', '');
  dialog.setAttribute('aria-labelledby', 'cameraTitle');
  dialog.innerHTML = `
    <header class="modal-head">
      <h2 id="cameraTitle">Camera</h2>
      <button type="button" class="icon-btn" id="cameraClose" aria-label="Close camera">✕</button>
    </header>
    <div class="camera-body">
      <div class="camera-bar" id="cameraBar">
        <div class="seg" role="group" id="cameraModes" aria-label="What to capture">
          <button type="button" id="cameraPhoto">Photo</button>
          <button type="button" id="cameraVideo">Video</button>
        </div>
        <label id="cameraSound" hidden><input type="checkbox" id="cameraMic"> Record sound</label>
        <select id="cameraSource" aria-label="Choose a camera" hidden></select>
      </div>
      <div class="camera-screen">
        <video id="cameraLive" autoplay muted playsinline aria-label="Live camera preview"></video>
        <img id="cameraStill" alt="Photo to review" hidden>
        <video id="cameraPlayback" controls playsinline aria-label="Video to review" hidden></video>
        <span id="cameraBadge" hidden></span>
        <span id="cameraMessage" role="status"></span>
      </div>
      <p class="hint" id="cameraNote" role="status"></p>
    </div>
    <footer class="modal-foot">
      <button type="button" class="btn" id="cameraCancel">Cancel</button>
      <button type="button" class="btn" id="cameraRetake" hidden>Retake</button>
      <a class="btn" id="cameraDownload" hidden>Download</a>
      <button type="button" class="btn" id="cameraSave" hidden>Save to Library</button>
      <button type="button" class="btn primary" id="cameraUse" hidden></button>
      <button type="button" class="btn primary" id="cameraRetry" hidden>Try again</button>
      <button type="button" class="btn primary" id="cameraCapture" disabled>Take photo</button>
    </footer>`;
  document.body.append(dialog);
  const $ = id => dialog.querySelector('#camera' + id);
  const live = $('Live'), source = $('Source'), playback = $('Playback'), note = $('Note'), badge = $('Badge');
  const capture = $('Capture'), mic = $('Mic'), canRecord = typeof MediaRecorder === 'function';
  const lifetime = new AbortController();
  let stream, recorder, timer, file, url, pending, phase, attempt = 0, device = '';
  if (!canRecord || photoOnly) mode = 'photo';
  const action = () => mode === 'video' ? video : photo;
  const active = token => dialog.open && token === attempt;

  function release() {
    clearInterval(timer);
    stopTracks(stream);
    stream = null;
    live.srcObject = null;
    live.hidden = badge.hidden = true;
  }
  function discard() {
    playback.pause();
    playback.removeAttribute('src');
    playback.load();
    $('Still').removeAttribute('src');
    $('Download').removeAttribute('href');
    if (url) URL.revokeObjectURL(url);
    file = url = null;
    playback.hidden = $('Still').hidden = true;
  }
  function close() {
    ++attempt;
    lifetime.abort();
    pending?.abort();
    if (recorder?.state === 'recording') recorder.stop();
    release();
    discard();
    dialog.close();
    dialog.remove();
  }
  function setMode(next) {
    mode = next;
    $('Photo').setAttribute('aria-pressed', mode === 'photo');
    $('Video').setAttribute('aria-pressed', mode === 'video');
    $('Sound').hidden = mode !== 'video';
    capture.textContent = mode === 'video' ? 'Record video' : 'Take photo';
    note.textContent = !canRecord && !photoOnly ? 'This browser can take photos only. Try a different browser for video.'
      : 'Review your shot before you use or save it.';
  }
  function setPhase(next) {
    phase = next;
    const ready = next === 'live', recording = next === 'recording', review = next === 'review' || next === 'saving';
    $('Bar').hidden = review || next === 'error' || photoOnly && source.hidden;
    source.disabled = $('Photo').disabled = mic.disabled = !ready;
    $('Video').disabled = !ready || !canRecord;
    $('Retry').hidden = next !== 'error';
    capture.hidden = review || next === 'error';
    capture.disabled = !ready && !recording;
    capture.classList.toggle('recording', recording);
    $('Retake').hidden = $('Download').hidden = !review;
    $('Use').hidden = !review || !action();
    $('Save').hidden = !review || !save;
    $('Save').classList.toggle('primary', !action());
    $('Retake').disabled = $('Use').disabled = $('Save').disabled = next === 'saving';
    $('Cancel').textContent = next === 'saving' ? 'Stop' : 'Cancel';
    $('Message').textContent = '';
  }
  function fail(message, retry = true) {
    ++attempt;
    release();
    setPhase('error');
    $('Message').textContent = message;
    note.textContent = 'You can also close Camera and choose a file from your computer.';
    $('Retry').hidden = !retry;
    (retry ? $('Retry') : $('Cancel')).focus();
  }

  async function cameras(token) {
    const list = await navigator.mediaDevices.enumerateDevices?.().catch(() => null);
    if (!active(token) || !list || phase !== 'live') return;
    const inputs = list.filter(d => d.kind === 'videoinput');
    source.replaceChildren(...inputs.map((d, i) => new Option(d.label || `Camera ${i + 1}`, d.deviceId)));
    if (device) source.value = device;
    source.hidden = inputs.length < 2;
    $('Bar').hidden = photoOnly && source.hidden;
  }

  async function start() {
    const token = ++attempt;
    release();
    discard();
    setMode(mode);
    setPhase('starting');
    if (!navigator.mediaDevices?.getUserMedia) return fail(window.isSecureContext
      ? 'This browser can’t open a webcam. Try a different browser.'
      : 'Open Prompt Maker on this computer using localhost or a secure connection to use a camera.', false);
    $('Message').textContent = 'Waiting for the camera…';
    note.textContent = 'Allow camera access if your browser asks.';
    const constraints = { width: { ideal: 1920 }, height: { ideal: 1080 }, ...(device ? { deviceId: { exact: device } } : {}) };
    try {
      const found = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false });
      if (!active(token)) return stopTracks(found);
      stream = found;
      const track = stream.getVideoTracks()[0];
      device = track.getSettings?.().deviceId || '';
      track.onended = () => {
        if (!active(token) || stream !== found) return;
        if (phase === 'recording') stopRecording('Camera disconnected.');
        else fail('Camera disconnected. Reconnect it to try again.');
      };
      live.hidden = false;
      live.srcObject = stream;
      await live.play();
      if (!active(token)) return;
      setPhase('live');
      setMode(mode);
      dialog.style.setProperty('--camera-ratio', `${live.videoWidth} / ${live.videoHeight}`);
      badge.hidden = false;
      badge.textContent = `Live · ${live.videoWidth}×${live.videoHeight}`;
      cameras(token);
    } catch (err) {
      if (active(token)) fail(problem(err));
    }
  }

  function review(blob, message = '') {
    release();
    recorder = null;
    if (!blob?.size) return fail('Nothing was captured. Try again and give the camera a moment.');
    const ext = { 'image/png': 'png', 'video/mp4': 'mp4', 'video/webm': 'webm' }[blob.type];
    if (!ext) return fail('This browser recorded a format Prompt Maker can’t use. Try another browser.');
    const now = new Date();
    const stamp = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-');
    file = new File([blob], `Camera ${mode} ${stamp}.${ext}`, { type: blob.type });
    url = URL.createObjectURL(file);
    const media = mode === 'video' ? playback : $('Still');
    media.hidden = false;
    media.src = url;
    $('Download').href = url;
    $('Download').download = file.name;
    setPhase('review');
    const use = action();
    $('Use').textContent = use?.label || '';
    note.textContent = [message, use?.hint || 'The camera is off. Save this shot or retake it.'].filter(Boolean).join(' ');
    (use ? $('Use') : $('Save')).focus();
  }

  function takePhoto() {
    const token = attempt;
    const canvas = Object.assign(document.createElement('canvas'), { width: live.videoWidth, height: live.videoHeight });
    try {
      canvas.getContext('2d').drawImage(live, 0, 0);
      setPhase('finishing');
      release();
      canvas.toBlob(blob => { if (active(token)) review(blob); }, 'image/png');
    } catch { fail('Couldn’t take the photo. Please try again.'); }
  }

  let stoppedBy = '';
  function stopRecording(reason = '') {
    if (phase !== 'recording') return;
    stoppedBy = reason;
    setPhase('finishing');
    if (recorder.state !== 'inactive') recorder.stop();
    release();
    $('Message').textContent = 'Getting your video ready…';
  }
  async function record() {
    const token = attempt;
    setPhase('starting');
    if (mic.checked) {
      note.textContent = 'Allow microphone access to record sound.';
      try {
        const sound = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        if (!active(token)) return stopTracks(sound);
        for (const track of sound.getAudioTracks()) {
          stream.addTrack(track);
          track.onended = () => { if (active(token)) stopRecording('Microphone disconnected.'); };
        }
      } catch (err) {
        if (!active(token)) return;
        mic.checked = false;
        setPhase('live');
        note.textContent = `${problem(err, 'microphone')} You can also record without sound.`;
        return;
      }
    }
    const chunks = [];
    let bytes = 0;
    stoppedBy = '';
    try {
      const current = recorderFor(stream);
      recorder = current;
      current.ondataavailable = e => {
        if (!active(token) || !e.data.size) return;
        chunks.push(e.data);
        bytes += e.data.size;
        if (bytes >= LIMIT) stopRecording('Recording stopped at the file size limit.');
      };
      current.onerror = () => { if (active(token)) fail('The recording failed. Try again or choose another camera.'); };
      current.onstop = () => {
        if (!active(token)) return;
        const type = (current.mimeType || chunks[0]?.type || '').split(';')[0].trim();
        review(new Blob(chunks, { type }), stoppedBy);
      };
      current.start(1000);
      setPhase('recording');
      capture.textContent = 'Stop recording';
      capture.focus();
      note.textContent = mic.checked ? 'Recording with sound.' : 'Recording without sound.';
      const began = performance.now(), tick = () => { badge.textContent = `● Recording · ${clock(performance.now() - began)}`; };
      tick();
      timer = setInterval(tick, 250);
    } catch { fail('This browser couldn’t record video. Try a different browser or take a photo.'); }
  }

  async function accept(library) {
    if (phase !== 'review') return;
    const token = attempt;
    playback.pause();
    pending = new AbortController();
    setPhase('saving');
    note.textContent = library ? 'Saving to your Library…' : 'Getting your shot ready…';
    try {
      if (library) await save(file, pending.signal, (step, share) => {
        if (!active(token) || phase !== 'saving') return;
        const what = step === 'copy' ? 'Saving to your Library' : 'Getting your shot ready';
        note.textContent = `${what}…${share > 0 ? ' ' + Math.round(share * 100) + '%' : ''}`;
      });
      else await action().accept(file, pending.signal);
      if (active(token)) close();
    } catch (err) {
      if (!active(token)) return;
      setPhase('review');
      note.textContent = pending.signal.aborted ? 'Stopped. You can still use or download this shot.' : err.message || 'Couldn’t save this shot. Try again or download it.';
      pending = null;
    }
  }
  function cancel() {
    if (phase === 'saving') { pending?.abort(); return; }
    close();
  }
  $('Modes').hidden = photoOnly;
  $('Photo').onclick = () => setMode('photo');
  $('Video').onclick = () => setMode('video');
  source.onchange = () => { device = source.value; start(); };
  capture.onclick = () => {
    if (phase === 'recording') stopRecording();
    else if (phase === 'live') mode === 'photo' ? takePhoto() : record();
  };
  $('Retry').onclick = () => { device = ''; start(); };
  $('Retake').onclick = start;
  $('Save').onclick = () => accept(true);
  $('Use').onclick = () => accept(false);
  $('Cancel').onclick = $('Close').onclick = cancel;
  dialog.oncancel = e => { e.preventDefault(); cancel(); };
  dialog.onclose = () => { if (dialog.isConnected) close(); };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    if (phase === 'recording') stopRecording('Recording stopped when you left the page.');
    else if (phase === 'starting' || phase === 'live') fail('Camera turned off while you were away.');
  }, { signal: lifetime.signal });
  window.addEventListener('pagehide', close, { signal: lifetime.signal });
  window.addEventListener('hashchange', close, { signal: lifetime.signal });
  dialog.showModal();
  start();
}
