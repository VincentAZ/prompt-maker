// Keeps a copy of the app's page, so it still opens when Prompt Maker's server is off. The page then shows
// "Prompt Maker's server isn't running" with a Start button, and reconnects once the server is back.
// Network first: while the server is up, every load is fresh (and refreshes the copy).
const CACHE = 'prompt-maker-shell-v30';
const SHELL = ['/', '/app.js', '/picture-roles.js', '/workflow-help.js', '/recipe.js', '/render-settings.js', '/camera.js', '/camera.css', '/batches.js', '/help.js', '/video-editor.js', '/video-editor.css', '/finish.js', '/finish-pixels.js', '/finish.css', '/people.js', '/people.css', '/story.js', '/story-plan.js', '/story-orders.js', '/story.css', '/own-files.js', '/film-sound.js', '/film-player.js', '/film-timeline.js', '/film-picker.js', '/film-logo.js', '/film-panels.js', '/film-stage.js', '/film-subject.js', '/film-words.js', '/sketch.js', '/sketch.css', '/pose.js', '/pose-collections.js', '/zoom-bar.js', '/inspector.js', '/inspector.css', '/from-photo.js', '/change-page.js', '/page-keeper.js', '/recently-deleted.js', '/justify.js', '/photo-lines.js', '/sketch-marks.js', '/sketch-paint.js', '/sketch-fill.js', '/sketch-pictures.js', '/sketch-panels.js', '/sketch-photo.js', '/sketch-photo-worker.js', '/studio3d-photo.js', '/studio3d-glb.js', '/studio3d-import.js', '/vendor/three/GLTFLoader.js', '/vendor/three/BufferGeometryUtils.js', '/from-photo.css', '/pose-figure.js', '/pose.css', '/studio3d.js', '/studio3d.css', '/studio3d-view.js', '/studio3d-models.js', '/studio3d-data.js', '/studio3d-people.js', '/studio3d-props.js', '/studio3d-starters.js', '/studio3d-layout.js', '/studio3d-interiors.js', '/studio3d-exteriors.js', '/starter-picker.js', '/vendor/three/three.module.min.js', '/vendor/three/three.core.min.js', '/vendor/three/OrbitControls.js', '/vendor/three/TransformControls.js', '/vendor/three/RoundedBoxGeometry.js', '/vendor/three/LICENSE', '/vendor/three/README.md', '/library-folders.js', '/save-to.js', '/sound.js', '/sound.css', '/app.css', '/studio.css', '/library-folders.css', '/save-to.css', '/themes.css', '/ui-theme.js', '/window-prefs.js', '/fonts/studio-sans.ttf', '/icon.svg', '/icons/prompt-maker.ico', '/icons/prompt-maker-32.png', '/icons/prompt-maker-16.png', '/shape-sample.svg', '/fonts/bricolage.woff2', '/fonts/jetbrains-mono.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const page = e.request.mode === 'navigate';
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || (!page && !SHELL.includes(url.pathname))) return;
  const key = page ? '/' : url.pathname;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          e.waitUntil(caches.open(CACHE).then(c => c.put(key, copy)));
        }
        return res;
      })
      .catch(() => caches.match(key).then(hit => hit || Response.error())),
  );
});
