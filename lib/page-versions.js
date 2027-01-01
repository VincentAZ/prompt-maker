// Earlier versions of your sketches, poses, 3D scenes, films and stories, and the ones you deleted: how each page was before it
// changed. One file per version; its name says which page, when and why, so a list needs no reading:
//   <kind>.<page id>.<time>.<v: it changed | d: it was deleted>.json
// They go after 30 days, with Delete for good, and with Delete everything. (What is on a page now is in its book.)
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { removeFile } from './wipe.js';

export const PAGE_KINDS = ['sketch', 'pose', 'scene', 'film', 'story'];
// An editor lets you make 100 pages. Two windows' work put together may be more: nothing of it is thrown away.
export const MOST_PAGES = 200;
export const PAGE_ID = /^[a-z0-9]{6,20}$/;
export const KEPT_DAYS = 30, KEPT_FOR = KEPT_DAYS * 864e5;
const APART = 3 * 60e3; // while someone works, one version every few minutes (Undo has the steps between)
const EACH = 80; // of one page: the last hour as they came, then one an hour, then one a day (see thinned)
const HOUR = 36e5, DAY = 864e5;
const ROOM = 256 * 1024 * 1024; // of all of them together
const NAME = /^(sketch|pose|scene|film|story)\.([a-z0-9]{6,20})\.(\d{13})\.([vd])\.json$/;

export const bare = ({ id, ...page }) => page; // eslint-disable-line no-unused-vars
// Pages from before they had names get one that stays the same until they are saved with it.
export const named = pages => pages.map((page, i) => (page.id ? page : { ...page, id: crypto.createHash('sha1').update(`${i} ${JSON.stringify(page)}`).digest('hex').slice(0, 12) }));

// Every page a name of its own, whatever an older window sent (it copies a page with its name, and sends the pages it
// opened before the update without one): a page without a name is the one it is the same as, or the one in its place.
export function ownNames(pages, before) {
  if (pages.every(p => p.id) && new Set(pages.map(p => p.id)).size === pages.length) return pages;
  const was = named(before), sent = new Set(pages.map(p => p.id)), taken = new Set(), alike = new Map();
  for (const p of was) if (!sent.has(p.id)) alike.set(JSON.stringify(bare(p)), p.id);
  return pages.map((page, i) => {
    let id = page.id || alike.get(JSON.stringify(page));
    if (!id && pages.length === was.length && !sent.has(was[i].id)) id = was[i].id;
    if (!id || taken.has(id)) id = crypto.randomBytes(6).toString('hex');
    taken.add(id);
    return page.id === id ? page : { ...page, id };
  });
}
// How much is on a page: its marks, people, things, clips or scenes.
const things = page => (page.items || page.people || page.clips || page.scenes || []).length;
// Which of one page's versions (newest first) can go: more than one from the same hour, and after a day the same day.
function thinned(list, now) {
  const seen = new Set();
  return list.filter(v => {
    const age = now - v.at;
    if (v.deleted || age < HOUR) return false;
    const slot = age < DAY ? `h${Math.floor(v.at / HOUR)}` : `d${Math.floor(v.at / DAY)}`;
    return seen.has(slot) || !seen.add(slot);
  });
}

export function pageVersions(dir, { room = ROOM } = {}) {
  let last = 0, tidied = Date.now();
  let known = null; // name → { name, kind, id, at, deleted, size }, read once
  const file = name => path.join(dir, name);
  async function look() {
    if (known) return known;
    const found = new Map();
    for (const name of await fs.readdir(dir).catch(err => { if (err.code === 'ENOENT') return []; throw err; })) {
      const [, kind, id, at, why] = NAME.exec(name) || [];
      if (kind) found.set(name, { name, kind, id, at: Number(at), deleted: why === 'd', size: (await fs.stat(file(name)).catch(() => null))?.size || 0 });
    }
    return known = found;
  }
  const drop = async name => { await removeFile(file(name)); known?.delete(name); };
  const newest = list => list.sort((a, b) => b.at - a.at);

  async function keep(kind, page, deleted) {
    const all = await look(), text = JSON.stringify(page);
    const at = last = Math.max(Date.now(), last + 1); // (no two at the same moment: the list is in the order it happened)
    const name = `${kind}.${page.id}.${at}.${deleted ? 'd' : 'v'}.json`;
    const tmp = file(`${crypto.randomUUID()}.tmp`);
    try {
      await fs.writeFile(tmp, text, { mode: 0o600 });
      await fs.rename(tmp, file(name));
    } catch (err) { await removeFile(tmp).catch(() => {}); throw err; }
    all.set(name, { name, kind, id: page.id, at, deleted, size: Buffer.byteLength(text) });
    const mine = newest([...all.values()].filter(v => v.kind === kind && v.id === page.id));
    for (const old of new Set([...thinned(mine, at), ...mine.slice(EACH)])) await drop(old.name);
  }

  return {
    forget() { known = null; },
    // What a save of a book is about to replace. blank(page): nothing on it, so nothing to bring back.
    async noteSave(kind, before, after, blank) {
      if (Date.now() - tidied > DAY) await this.tidy();
      const now = new Map(after.map(p => [p.id, p])), all = await look();
      for (const page of named(before)) {
        const next = now.get(page.id);
        if (blank(page)) { // emptied first and then deleted: what was on it before is what can come back
          const [had] = next ? [] : newest([...all.values()].filter(v => v.kind === kind && v.id === page.id));
          const was = had && !had.deleted && await this.read(kind, had.name);
          if (was) await keep(kind, { ...was, id: page.id }, true);
          continue;
        }
        if (next) {
          const was = JSON.stringify(page), is = JSON.stringify(next);
          if (was === is) continue;
          const last = newest([...all.values()].filter(v => v.kind === kind && v.id === page.id))[0];
          // A page that lost much of what was on it is always kept as it was: that is what people come back for.
          if (last && Date.now() - last.at < APART && !blank(next) && is.length > was.length * .6 && things(next) >= things(page) * .6) continue;
        }
        await keep(kind, page, !next);
      }
    },
    keepDeleted: (kind, page) => keep(kind, page, true),
    async list(kind) {
      return newest([...(await look()).values()].filter(v => v.kind === kind)).map(({ name, id, at, deleted }) => ({ name, id, at, deleted }));
    },
    async read(kind, name) {
      if (NAME.exec(name || '')?.[1] !== kind) return null;
      return fs.readFile(file(name), 'utf8').then(JSON.parse).catch(() => null);
    },
    async remove(kind, { name }) { if (NAME.exec(name || '')?.[1] === kind) await drop(name); },
    // Too old, too much together, and writes that were cut short.
    async tidy() {
      tidied = Date.now();
      const all = await look();
      let left = [...all.values()].reduce((n, v) => n + v.size, 0), gone = 0;
      for (const v of newest([...all.values()]).reverse()) {
        if (v.at > Date.now() - KEPT_FOR && left <= room) continue;
        await drop(v.name);
        left -= v.size;
        gone++;
      }
      for (const name of await fs.readdir(dir).catch(() => [])) {
        if (NAME.test(name)) continue;
        const st = await fs.stat(file(name)).catch(() => null);
        if (st?.isFile() && st.mtimeMs < Date.now() - 6e5) await removeFile(file(name));
      }
      return gone;
    },
  };
}
