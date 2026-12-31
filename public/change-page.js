import { withoutId } from './page-keeper.js';

// Changing the pose, sketch or 3D scene behind a finished picture. The three pages share this: a line under the title
// that says what will happen, the page's main button turned into "Make the new picture", and the way back.

// posed(): what the pose on the page is in words now (Pose only).
export function changeLine(root, button, posed = null) {
  const usual = button.textContent, line = document.createElement('div');
  line.className = 'change-line';
  line.hidden = true;
  line.innerHTML = `<div class="sk-row"><img alt="The finished picture"><span role="status"></span><button type="button" class="btn small">← Back to the picture</button></div>
    <details><summary>The words</summary><textarea rows="4" aria-label="The words for the new picture"></textarea>
      <button type="button" class="btn small" hidden>＋ Add what the new pose looks like</button></details>`;
  root.querySelector('header').after(line);
  const [back, add] = line.querySelectorAll('button');
  // The new pose's words are in the box already: they go as they are, and the old pose's were taken out for them.
  const holds = () => Boolean(added) && box.value.includes(added);
  const say = line.querySelector('span'), words = line.querySelector('details'), box = line.querySelector('textarea');
  let now = null, added = '';
  const end = () => { now = null; added = ''; line.hidden = true; button.textContent = usual; };
  // What was added follows the pose, however often it still changes.
  const written = () => {
    if (holds()) { const fresh = posed(); box.value = box.value.replaceAll(added, () => fresh); added = fresh; }
    return box.value.trim();
  };
  back.onclick = () => { const change = now; end(); change.back(); };
  add.onclick = () => {
    const text = written();
    if (holds()) return;
    added = posed();
    if (now.said && text.includes(now.said)) box.value = text.replaceAll(now.said, () => added);
    else box.value = text ? `${text.replace(/[\s.,;]+$/, '')}, ${added}` : added;
  };
  return {
    // { kind, picture, text, said, fixed, doubt, still(), back(), make(image, source, { text, posed, ratio }) }, or null:
    // the page is used as always. said: what the old pose put in the words. doubt: the words may still describe the old pose, so they are shown. fixed: the model takes no
    // words of ours. still(): this change is the one going on, and nobody has left it for something else.
    start(change) {
      if (!change) return end();
      if (!change.still()) return; // another one is going on by now
      now = change;
      added = '';
      say.textContent = `Same words, same settings. Only the ${change.kind} changes, and this picture stays.${change.doubt ? ' The words below may still describe the old pose: change them if they do.' : ''}`;
      const picture = line.querySelector('img');
      picture.hidden = !change.picture;
      if (change.picture) picture.src = change.picture;
      words.hidden = Boolean(change.fixed);
      words.open = Boolean(change.doubt);
      add.hidden = !posed;
      box.value = change.text;
      line.hidden = false;
      button.textContent = 'Make the new picture →';
    },
    end,
    // What the page's main button does while a finished picture is being changed.
    get make() { const change = now; return change && ((image, source, ratio) => change.make(image, source, { text: change.fixed ? undefined : written(), posed: holds(), ratio })); },
  };
}

// Opens a page from behind a picture in a book: a copy, so changing it never touches the person's own. (One copy is
// enough: the last of several that are the same is used.)
export function openedIn(pages, page, most, what) {
  const same = JSON.stringify(withoutId(page)), there = pages.flatMap((p, i) => (JSON.stringify(withoutId(p)) === same ? [i] : []));
  if (there.length > 1) return there.at(-1);
  if (pages.length >= most) throw new Error(`You have ${most} ${what}. Delete one to open this one.`);
  pages.push(structuredClone(withoutId(page)));
  return pages.length - 1;
}

// Until what is on a page is saved, so a photo or a model on it is there for its picture too. busy(): still at it.
export async function whenSaved(busy) {
  for (let i = 0; busy() && i < 300; i++) await new Promise(r => setTimeout(r, 100));
}
