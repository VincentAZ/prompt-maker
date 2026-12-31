// Small, local-only preferences for the Chromium profile Prompt Maker owns. Nothing here touches the person's normal
// browser profile. Linux Chrome otherwise defaults app windows to a very thin custom frame with undersized controls.
// The preference only counts where the desktop can decorate the window: X11, and Wayland compositors with the
// xdg-decoration protocol. GNOME's has none, so start.sh opens the window through XWayland there.
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { removeDir, removeFile, setDodWipe } from './wipe.js';

const real = p => fs.realpath(p).catch(() => path.resolve(p));

// Whether a running program was started as a browser on this profile (--user-data-dir=<profile>): true, false
// (another program, or a browser on another profile), or null when that can't be told.
// A browser rewrites its own command line into one string, so where the folder's name ends isn't marked, and the
// name may hold spaces: every place it could end is tried. A relative folder counts from where the browser started.
async function runsProfile(pid, profile) {
  const linux = process.platform === 'linux';
  const line = linux
    ? await fs.readFile(`/proc/${pid}/cmdline`, 'utf8').then(s => s.replace(/\0+$/, '').replace(/\0/g, ' '), () => null)
    : await new Promise(resolve => execFile('ps', ['-o', 'args=', '-p', String(pid)], { timeout: 5000 }, (err, out) => resolve(err ? null : String(out).trim())));
  if (line === null) return null;
  const at = line.indexOf('--user-data-dir=');
  if (at < 0) return false;
  const rest = line.slice(at + '--user-data-dir='.length);
  const cwd = linux ? await fs.readlink(`/proc/${pid}/cwd`).catch(() => null) : null;
  if (!path.isAbsolute(rest) && !cwd) return null;
  const mine = await real(profile);
  for (let end = rest.indexOf(' '); ; end = rest.indexOf(' ', end + 1)) {
    const folder = path.resolve(cwd || '/', end < 0 ? rest : rest.slice(0, end));
    if (folder === path.resolve(profile) || (await real(folder)) === mine) return true;
    if (end < 0) return false;
  }
}

// The browser's process for this profile, or 0. Linux and macOS: the profile's lock names it. A lock left behind
// by a crash or a power cut can name a number another program has since been given, so the program is looked at
// too: only a browser started with this profile counts. When that can't be told, it counts as running (nothing is
// cleaned under a browser that may be open), unless sure is asked for (nothing is closed on a guess).
async function browserPid(profile, { sure = false } = {}) {
  try {
    const lock = await fs.readlink(path.join(profile, 'SingletonLock'));
    const pid = Number(lock.match(/-(\d+)$/)?.[1]);
    if (!pid) return 0;
    process.kill(pid, 0);
    const runs = await runsProfile(pid, profile);
    if (runs === null) return sure ? 0 : pid;
    return runs ? pid : 0;
  } catch { return 0; }
}

export async function browserIsRunning(profile) {
  if (process.platform !== 'win32') return Boolean(await browserPid(profile));
  // Windows: the browser holds "lockfile" open for as long as it runs, and nobody else can open it meanwhile.
  try {
    await (await fs.open(path.join(profile, 'lockfile'), 'r+')).close();
    return false; // left behind by a crash
  } catch (err) { return err.code !== 'ENOENT'; }
}

// ---------- what the window itself remembers ----------
// The window's browser keeps, in its profile, what was typed into Prompt Maker: the session it would restore after a
// crash (with the text of every field), and the page's storage, whose files keep a value long after the page removed
// it. Neither can be cleaned from inside the page, nor while the browser runs. So:
//   - every time the window is about to open, the session files of the time before go;
//   - after 🗑 Delete everything (storage: true), the page's whole storage goes too, once the window is closed. The
//     page handed its own settings to Prompt Maker first (window-prefs.json) and takes them back when it opens.
// Matched by how the names start: Chrome renames these (Sessions became Sessions_Encrypted), and a missed one stays.
const SESSION = /^(Sessions|Session Storage|(Current|Last) (Session|Tabs))/;
const STORAGE = 'Local Storage';
const PAGES = 'IndexedDB'; // unsaved sketches, poses and scenes, and their Undo steps (public/page-keeper.js)
// The pages it opened and the files it downloaded, by name: with the storage, after 🗑 Delete everything.
const VISITS = /^(History|Visited Links|Shortcuts|Top Sites)/;

// Returns { scrubbed, storage } once it's done (also when there is no such profile; storage: the page's storage was
// there and is gone, so the page will want its settings back), { running } while the browser is open.
export async function scrubWindow(profile, { storage = false } = {}) {
  const dir = path.join(profile || '', 'Default');
  if (!profile || !(await fs.stat(dir).catch(() => null))?.isDirectory()) return { scrubbed: true, storage: false };
  let cleared = false;
  const doomed = (await fs.readdir(dir)).filter(name => SESSION.test(name) || (storage && (name === STORAGE || name === PAGES || VISITS.test(name))));
  if (await browserIsRunning(profile)) return { running: true };
  for (const name of doomed) {
    if (await browserIsRunning(profile)) return { running: true };
    if ((await removeDir(path.join(dir, name))) && name === STORAGE) cleared = true;
  }
  return { scrubbed: true, storage: cleared };
}

// What start.sh and the Windows launcher run before they open the window. The data folder is the profile's parent.
export async function scrubBeforeLaunch(profile) {
  const data = path.dirname(profile);
  const read = async name => JSON.parse(await fs.readFile(path.join(data, name), 'utf8'));
  const settings = await read('settings.json').catch(() => null);
  setDodWipe(settings?.dodWipe, settings?.dodPasses);
  const kept = await read('window-prefs.json').catch(() => null);
  const storage = kept?.scrub === true;
  const res = await scrubWindow(profile, { storage });
  if (res.scrubbed && storage) {
    const file = path.join(data, 'window-prefs.json');
    if (res.storage) { // the page takes its settings back when it opens
      await fs.writeFile(`${file}.tmp`, `${JSON.stringify({ ...kept, scrub: false }, null, 2)}\n`);
      await fs.rename(`${file}.tmp`, file);
    } else await removeFile(file).catch(() => {}); // the window had no storage: nothing to give back
    await removeFile(`${file}.bak`).catch(() => {});
  }
  return res;
}

// Closes Prompt Maker's window the way its ✕ does (and any page opened from it: they share the browser), so its
// storage can be cleaned. Only the process that runs with this profile. Returns { closed }.
export async function closeWindow(profile) {
  if (process.platform === 'win32') return { closed: !(await browserIsRunning(profile)) };
  if (!(await browserPid(profile))) return { closed: true };
  const pid = await browserPid(profile, { sure: true });
  if (!pid) return { closed: false };
  try { process.kill(pid, 'SIGTERM'); } catch { /* gone meanwhile */ }
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 250));
    if (!(await browserPid(profile))) return { closed: true };
  }
  return { closed: false };
}

export async function useSystemTitlebar(profile) {
  if (!profile || process.platform !== 'linux') return { changed: false };
  // Chrome owns Preferences while it is running and could overwrite an external edit. The next launch applies it.
  if (await browserIsRunning(profile)) return { changed: false, running: true };
  const dir = path.join(profile, 'Default');
  const file = path.join(dir, 'Preferences');
  let prefs = {};
  try { prefs = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`Could not read Prompt Maker's browser preferences: ${err.message}`);
  }
  if (prefs.browser?.custom_chrome_frame === false) return { changed: false };
  prefs.browser = { ...(prefs.browser || {}), custom_chrome_frame: false };
  await fs.mkdir(dir, { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, JSON.stringify(prefs), { mode: 0o600 });
  await fs.rename(temp, file);
  return { changed: true };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const scrub = process.argv[2] ? await scrubBeforeLaunch(process.argv[2]).catch(err => ({ error: err.message })) : {};
  console.log(JSON.stringify({ ...(await useSystemTitlebar(process.argv[2])), scrub }));
}
