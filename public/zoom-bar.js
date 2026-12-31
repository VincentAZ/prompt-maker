// The zoom controls Sketch, Pose and 3D scene share: Slide, −, a slider, ＋, an exact percentage and Fit.
// The slider is even in feel: every bit of travel makes the picture bigger by the same share.
//   min, max: the least and most zoom (1 is 100%). onZoom(zoom): the user asked for this one. onFit(): show everything.
//   onSlide(on): dragging the picture slides it while on.
// Returns { show(zoom), slide(on) }: what the page has now, drawn without calling back.
export function zoomBar(host, { min, max, onZoom, onFit, onSlide }) {
  host.classList.add('zoom-bar');
  host.setAttribute('role', 'group');
  host.setAttribute('aria-label', 'Zoom');
  host.innerHTML = `
    <button type="button" class="btn small" data-zoom-slide aria-pressed="false" title="Drag the picture to slide it">✋ Slide</button>
    <button type="button" class="btn small" data-zoom-step="-1" aria-label="Zoom out" title="Zoom out a little">−</button>
    <input type="range" min="0" max="1000" step="1" aria-label="Zoom">
    <button type="button" class="btn small" data-zoom-step="1" aria-label="Zoom in" title="Zoom in a little">＋</button>
    <label><input type="number" min="${Math.round(min * 100)}" max="${Math.round(max * 100)}" step="1" aria-label="Zoom in percent"> %</label>
    <button type="button" class="btn small" data-zoom-fit title="Show the whole picture">Fit</button>`;
  const range = host.querySelector('[type=range]'), number = host.querySelector('[type=number]'), hand = host.querySelector('[data-zoom-slide]');
  const span = Math.log(max / min), within = z => Math.max(min, Math.min(z, max));
  let now = 1;
  function show(zoom) {
    now = zoom;
    const percent = `${Math.round(zoom * 100)}`;
    if (document.activeElement !== range) range.value = Math.round(1000 * Math.log(within(zoom) / min) / span);
    range.setAttribute('aria-valuetext', `${percent}%`);
    if (document.activeElement !== number) number.value = percent;
    host.querySelector('[data-zoom-step="-1"]').disabled = zoom <= min * 1.0001;
    host.querySelector('[data-zoom-step="1"]').disabled = zoom >= max / 1.0001;
  }
  const slide = on => hand.setAttribute('aria-pressed', String(on));
  range.oninput = () => { onZoom(within(min * Math.exp(span * range.value / 1000))); number.value = Math.round(now * 100); };
  number.onchange = () => {
    if (number.value && Number.isFinite(number.valueAsNumber)) onZoom(within(number.valueAsNumber / 100));
    number.value = Math.round(now * 100);
  };
  host.onclick = e => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button === hand) return onSlide(hand.getAttribute('aria-pressed') !== 'true');
    if (button.dataset.zoomStep) onZoom(within(now * (button.dataset.zoomStep > 0 ? 1.1 : 1 / 1.1)));
    else onFit();
  };
  return { show, slide };
}
