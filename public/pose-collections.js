// Each browser must opt in for itself, independently of looks, models and other app preferences.
// The optional titles and figures are loaded only after someone opens their picker.
import { starterPicker } from './starter-picker.js';

const key = 'pm.adultPoses';
const changed = 'pm-pose-access';
function enabled() {
  try { return localStorage.getItem(key) === 'true'; } catch { return false; }
}
export const poseAllowed = item => !item.adult || enabled();
// A reference picture can be reopened to edit. Leave hidden people out of that separate copy too.
export const visiblePage = page => page.items.every(poseAllowed) ? page : { ...page, items: page.items.filter(poseAllowed) };
export const onPoseAccessChange = handler => window.addEventListener(changed, handler);

export function setupPoseCollections(box, toast) {
  let last;
  function sync() {
    box.checked = enabled();
    if (box.checked === last) return;
    last = box.checked;
    window.dispatchEvent(new Event(changed));
  }
  box.onchange = () => {
    try {
      if (box.checked) localStorage.setItem(key, 'true');
      else localStorage.removeItem(key);
    } catch {
      toast('Couldn’t save this choice. Check your browser’s site storage.', true);
    }
    sync();
  };
  window.addEventListener('storage', e => { if (e.key === key || e.key === null) sync(); });
  window.addEventListener('pageshow', sync);
  sync();
}

// Keep the button, search results and thumbnails out of the editor altogether while switched off.
// Check again after loading, and after a choice, in case access changed in another tab.
export function addPosePicker({ after, id, hint, use, toast }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = id;
  button.className = 'btn small';
  button.dataset.notAssistant = '';
  button.textContent = 'Adult poses…';
  let dialog;
  function sync() {
    if (enabled()) after.after(button);
    else {
      dialog?.close();
      button.remove();
    }
  }
  button.onclick = async () => {
    if (!enabled() || button.disabled || dialog?.open) return;
    button.disabled = true;
    try {
      const { ADULT_POSES, paintPosePreview } = await import('./adult-poses.js');
      if (!enabled() || !button.getClientRects().length) return;
      dialog = starterPicker({
        id: 'poseGallery', title: 'Adult poses', hint: hint(), entries: ADULT_POSES, privateChoice: true,
        kinds: { Intimate: 'Intimate', Erotic: 'Erotic', Sex: 'Sex' },
        previews: () => ({ paint: paintPosePreview }),
        use: page => { if (enabled()) use(page); },
      });
      dialog.addEventListener('close', () => { dialog = null; });
    } catch { toast('Couldn’t open the pose collection. Reload Prompt Maker and try again.', true); }
    finally { button.disabled = false; }
  };
  onPoseAccessChange(sync);
  sync();
}
