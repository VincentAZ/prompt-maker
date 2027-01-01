// Setting Prompt Maker up on the computer, so nobody needs a terminal: app-menu and desktop entries, a promptmaker:// link
// (the offline page's Start button opens it), and a background service that starts it at login, keeps it
// running and turns on LM Studio's server. One module for every platform: Linux is done; Windows has Start menu and
// desktop entries, the link and a start-with-the-computer entry (written, not yet tried on a real Windows PC); macOS reports
// supported: false until its part is written.
//
// Also a small command line for the launchers:  node lib/autostart.js install [--now] | uninstall | status | first-run
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const NAME = 'prompt-maker';
export const LINK = 'promptmaker://start';

const configHome = () => process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const dataHome = () => process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const files = () => ({
  unit: path.join(configHome(), 'systemd', 'user', `${NAME}.service`),
  desktop: path.join(dataHome(), 'applications', `${NAME}.desktop`),
  declined: path.join(configHome(), NAME, 'no-auto-setup'), // you undid the setup: don't redo it on the next start
});
const SYSTEMCTL = () => process.env.SYSTEMCTL_BIN || 'systemctl';
const exists = p => fs.access(p).then(() => true, () => false);

// ---------- Windows ----------
// Start menu and desktop shortcuts to start.bat, the promptmaker:// link (in your own part of the registry), and a small script
// in your Startup folder that starts Prompt Maker without a window when you sign in. No service, nothing that needs
// administrator rights.
const winFiles = desktop => {
  const roaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const programs = path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  return {
    shortcut: path.join(programs, 'Prompt Maker.lnk'),
    desktop: path.join(desktop, 'Prompt Maker.lnk'),
    desktopChoice: path.join(roaming, 'Prompt Maker', 'desktop-shortcut'),
    startup: path.join(programs, 'Startup', 'Prompt Maker.vbs'),
    declined: path.join(roaming, 'Prompt Maker', 'no-auto-setup'),
  };
};
async function windowsFiles() {
  if (process.env.PM_DESKTOP_DIR) return winFiles(process.env.PM_DESKTOP_DIR);
  // Windows knows about redirected and OneDrive desktops; USERPROFILE\Desktop is only a fallback.
  const known = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', '[Environment]::GetFolderPath("Desktop")']);
  return winFiles(known.ok && known.out ? known.out.split(/\r?\n/)[0] : path.join(process.env.USERPROFILE || os.homedir(), 'Desktop'));
}
const bat = () => path.join(ROOT, 'start.bat');
// What the Startup folder runs at sign-in: start.bat, hidden (0), not waited for.
export const startupScript = () => [
  "' Starts Prompt Maker when you sign in, without a window. Made by Prompt Maker; delete it to stop that.",
  `CreateObject("WScript.Shell").Run """${bat()}"" --background", 0, False`,
  '',
].join('\r\n');
const psQuote = v => `'${String(v).replace(/'/g, "''")}'`;
const LINK_KEY = 'HKCU\\Software\\Classes\\promptmaker';
async function winShortcut(file) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const shortcut = `$s = (New-Object -ComObject WScript.Shell).CreateShortcut(${psQuote(file)}); $s.TargetPath = ${psQuote(bat())}; $s.WorkingDirectory = ${psQuote(ROOT)}; $s.Description = 'Make pictures and videos on your own computer'; $s.IconLocation = ${psQuote(`${path.join(ROOT, 'public', 'icons', 'prompt-maker.ico')},0`)}; $s.WindowStyle = 7; $s.Save()`;
  await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', shortcut]);
}
const win = {
  async status() {
    const f = await windowsFiles();
    const [launcher, desktop, autostart, declined] = await Promise.all([exists(f.shortcut), exists(f.desktop), exists(f.startup), exists(f.declined)]);
    // old: the link of this copy still passes on the address a website gave it (from before 1.126).
    const link = launcher ? (await run('reg', ['query', `${LINK_KEY}\\shell\\open\\command`, '/ve'])).out : '';
    return { supported: true, platform: 'win32', service: launcher, autostart, launcher, desktop, declined, old: link.includes('"%1"') && link.toLowerCase().includes(bat().toLowerCase()) };
  },
  // autostart: unless you say, it stays as you have it (an update runs this again); the first time it is on.
  async install({ autostart, desktop = true } = {}) {
    const f = await windowsFiles(), starts = autostart ?? (!(await exists(f.shortcut)) || await exists(f.startup));
    await fs.mkdir(path.dirname(f.startup), { recursive: true });
    await winShortcut(f.shortcut);
    // An update runs install again. Keep an explicit choice made in Settings instead of putting back a shortcut
    // the user removed; a first install has no choice yet and gets the helpful default.
    const choice = await read(f.desktopChoice);
    const wantDesktop = choice ? choice.trim() !== 'off' : desktop;
    if (wantDesktop) await winShortcut(f.desktop);
    else await fs.rm(f.desktop, { force: true });
    await run('reg', ['add', LINK_KEY, '/ve', '/d', 'URL:Prompt Maker', '/f']);
    await run('reg', ['add', LINK_KEY, '/v', 'URL Protocol', '/d', '', '/f']);
    await run('reg', ['add', `${LINK_KEY}\\shell\\open\\command`, '/ve', '/d', `"${bat()}" --background`, '/f']); // (never with the address: a website chooses what is in it)
    if (starts) await fs.writeFile(f.startup, startupScript());
    await fs.rm(f.declined, { force: true });
    return win.status();
  },
  async setDesktop(on) {
    const f = await windowsFiles();
    if (on) await winShortcut(f.desktop);
    else await fs.rm(f.desktop, { force: true });
    await fs.mkdir(path.dirname(f.desktopChoice), { recursive: true });
    await fs.writeFile(f.desktopChoice, on ? 'on\r\n' : 'off\r\n');
    return win.status();
  },
  async setAutostart(on) {
    const f = await windowsFiles();
    if (!(await exists(f.shortcut))) return win.install({ autostart: on });
    if (on) {
      await fs.mkdir(path.dirname(f.startup), { recursive: true });
      await fs.writeFile(f.startup, startupScript());
    } else await fs.rm(f.startup, { force: true });
    return win.status();
  },
  async uninstall() {
    const f = await windowsFiles();
    await fs.rm(f.shortcut, { force: true });
    await fs.rm(f.desktop, { force: true });
    await fs.rm(f.startup, { force: true });
    await run('reg', ['delete', LINK_KEY, '/f']);
    await fs.mkdir(path.dirname(f.declined), { recursive: true });
    await fs.writeFile(f.declined, 'Remove this file (or run start.bat --install) to set Prompt Maker up again.\r\n');
    return win.status();
  },
};

function run(bin, args) {
  return new Promise(resolve => {
    execFile(bin, args, { timeout: 30000 }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout}${stderr}`.trim(), missing: err?.code === 'ENOENT' }));
  });
}

async function hasSystemd() {
  if (process.platform !== 'linux') return false;
  return !(await run(SYSTEMCTL(), ['--user', '--version'])).missing;
}

const read = p => fs.readFile(p, 'utf8').catch(() => '');
const line = (text, re) => (text.match(re) || [])[1] || '';

// The XDG desktop folder can be localized or moved. PM_DESKTOP_DIR makes package checks and unusual setups
// explicit; user-dirs.dirs is what file managers use; ~/Desktop is the conventional fallback.
async function desktopShortcut() {
  if (process.env.PM_DESKTOP_DIR) return path.join(process.env.PM_DESKTOP_DIR, 'Prompt Maker.desktop');
  const userDirs = await read(path.join(configHome(), 'user-dirs.dirs'));
  const configured = line(userDirs, /^XDG_DESKTOP_DIR="([^"]+)"/m);
  const dir = configured ? configured.replaceAll('$HOME', os.homedir()) : path.join(os.homedir(), 'Desktop');
  return path.join(dir, 'Prompt Maker.desktop');
}

// Where the service and the app-menu entry say Prompt Maker is. After the package is removed (or the app folder
// moved) they point at a folder that's gone: "missing" (the start-up does nothing, the menu entry hides itself).
// A copy elsewhere that still exists is "elsewhere": this copy can take the setup over, but only when you ask.
async function where(f) {
  const [unit, desktop] = await Promise.all([read(f.unit), read(f.desktop)]);
  const exec = line(desktop, /^Exec="([^"]+)"/m);
  const dir = line(unit, /^WorkingDirectory=(.*)$/m) || (exec && path.dirname(exec));
  const node = line(unit, /^ExecStart="([^"]+)"/m);
  if (!dir || path.resolve(dir) === ROOT) {
    // This copy: fine, unless its Node is gone or the service predates the guard that keeps a removed copy quiet.
    return { setupDir: dir || null, missing: Boolean(node) && !(await exists(node)), old: (Boolean(unit) && !unit.includes('ConditionPathExists=')) || (Boolean(desktop) && !desktop.includes('TryExec=')) };
  }
  const there = await exists(path.join(dir, 'server.js')) && (!node || await exists(node));
  return { setupDir: dir, missing: !there, elsewhere: there, old: false };
}

// { supported, platform, service (installed), autostart (starts at login), launcher (app menu + link), desktop, declined,
//   setupDir, missing (points at a removed copy), elsewhere (at another copy), old (needs rewriting) }
export async function status() {
  if (process.platform === 'win32') return win.status();
  const f = files();
  const supported = await hasSystemd();
  if (!supported) return { supported, platform: process.platform, service: false, autostart: false, launcher: false, desktop: false, declined: false };
  const shortcut = await desktopShortcut();
  const [service, launcher, desktop, declined, enabled, w] = await Promise.all([
    exists(f.unit), exists(f.desktop), exists(shortcut), exists(f.declined), run(SYSTEMCTL(), ['--user', 'is-enabled', `${NAME}.service`]), where(f),
  ]);
  return { supported, platform: process.platform, service, autostart: service && enabled.out.split('\n')[0] === 'enabled', launcher, desktop, declined,
    setupDir: w.setupDir, missing: w.missing, elsewhere: Boolean(w.elsewhere), old: w.old };
}

// keep: what the service had before. Your own install takes this start's data folder and address over it;
// a repair (keepSetup) never does, so a test copy on another port or folder can't move your setup there.
function unitText(keep = {}, keepSetup = false) {
  const now = Object.fromEntries(['PROMPT_MAKER_DATA', 'HOST', 'PORT'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  const { PORT, ...env } = keepSetup ? keep : { ...keep, ...now };
  const lms = process.env.LMS_BIN || path.join(os.homedir(), '.lmstudio', 'bin', 'lms');
  return `[Unit]
Description=Prompt Maker (makes pictures and videos on this computer)
After=network.target
# Does nothing if this copy of Prompt Maker is gone (the package removed, the folder moved): no failing at login.
ConditionPathExists=${path.join(ROOT, 'server.js')}

[Service]
WorkingDirectory=${ROOT}
Environment=PORT=${Number(PORT) || 5317}
${Object.entries(env).map(([k, v]) => `Environment="${k}=${v}"\n`).join('')}# Turn on LM Studio's server too, if it's installed and off. Never blocks Prompt Maker from starting.
ExecStartPre=-/bin/sh -c '[ -x "${lms}" ] && "${lms}" server status 2>&1 | grep -qi "not running" && "${lms}" server start; true'
ExecStart="${process.execPath}" "${path.join(ROOT, 'server.js')}"
Restart=on-failure
RestartSec=3
TimeoutStartSec=120

[Install]
WantedBy=default.target
`;
}

// The app icon in your icon theme (~/.local/share/icons/hicolor), so the app menu, the dock, the window switcher and
// the share-screen dialog all show Prompt Maker's own icon, not a generic one: the PNG sizes plus the SVG, under the
// name the desktop entry uses. StartupWMClass ties the app window to that entry (start.sh sets it to the name the
// browser in use gives the window); without it the window showed a gear.
const ICON_SIZES = [16, 32, 48, 64, 128, 256, 512];
const iconsDir = () => path.join(dataHome(), 'icons', 'hicolor');
async function installIcons() {
  for (const n of ICON_SIZES) {
    const dir = path.join(iconsDir(), `${n}x${n}`, 'apps');
    await fs.mkdir(dir, { recursive: true });
    await fs.copyFile(path.join(ROOT, 'public', 'icons', `prompt-maker-${n}.png`), path.join(dir, `${NAME}.png`));
  }
  const scalable = path.join(iconsDir(), 'scalable', 'apps');
  await fs.mkdir(scalable, { recursive: true });
  await fs.copyFile(path.join(ROOT, 'public', 'icon.svg'), path.join(scalable, `${NAME}.svg`));
  await run('gtk-update-icon-cache', ['-q', '-t', '-f', iconsDir()]); // optional; some desktops read the cache
}
async function removeIcons() {
  for (const n of ICON_SIZES) await fs.rm(path.join(iconsDir(), `${n}x${n}`, 'apps', `${NAME}.png`), { force: true });
  await fs.rm(path.join(iconsDir(), 'scalable', 'apps', `${NAME}.svg`), { force: true });
}

function desktopText(wmClass = NAME) {
  return `[Desktop Entry]
Type=Application
Name=Prompt Maker
Comment=Make pictures and videos on your own computer
TryExec=${path.join(ROOT, 'start.sh')}
Exec="${path.join(ROOT, 'start.sh')}" %u
Icon=${NAME}
Terminal=false
Categories=Graphics;
MimeType=x-scheme-handler/promptmaker;
StartupNotify=false
StartupWMClass=${wmClass}
`;
}

async function writeDesktopShortcut() {
  const file = await desktopShortcut();
  // If Prompt Maker has already opened, start.sh has recorded the browser's real window class on the app-menu
  // entry. Carry it to a shortcut added later so the desktop and dock never split into two unrelated icons.
  const menu = await read(files().desktop);
  const wmClass = menu.match(/^StartupWMClass=(.+)$/m)?.[1]?.trim() || NAME;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, desktopText(wmClass), { mode: 0o755 });
  await fs.chmod(file, 0o755); // file managers only launch .desktop files that are executable
  await run(process.env.GIO_BIN || 'gio', ['set', file, 'metadata::trusted', 'true']); // GNOME's “Allow Launching” bit
}

// Installs the app-menu entry, the promptmaker:// link and the service. autostart: start at login.
// now: also start the service right away (only when Prompt Maker isn't already running).
export async function install({ autostart, desktop = true, now = false, keepSetup = false } = {}) {
  if (process.platform === 'win32') return win.install({ autostart, desktop });
  autostart ??= true;
  if (!(await hasSystemd())) return status();
  const f = files();
  // A data folder or address you set before stays, even when this start doesn't say it again.
  const before = await read(f.unit);
  const keep = Object.fromEntries([...before.matchAll(/^Environment="?(PROMPT_MAKER_DATA|HOST|PORT)=(.*?)"?$/gm)].map(m => [m[1], m[2]]));
  await fs.mkdir(path.dirname(f.unit), { recursive: true });
  await fs.mkdir(path.dirname(f.desktop), { recursive: true });
  await fs.writeFile(f.unit, unitText(keep, keepSetup));
  await fs.writeFile(f.desktop, desktopText());
  await installIcons().catch(() => {}); // the entry still works without them (a generic icon, as before)
  if (desktop) await writeDesktopShortcut();
  await fs.rm(f.declined, { force: true });
  await run(process.env.XDG_MIME_BIN || 'xdg-mime', ['default', `${NAME}.desktop`, 'x-scheme-handler/promptmaker']);
  await run('update-desktop-database', [path.dirname(f.desktop)]); // optional; refreshes the app menu sooner
  await run(SYSTEMCTL(), ['--user', 'daemon-reload']);
  if (autostart) await run(SYSTEMCTL(), ['--user', 'enable', ...(now ? ['--now'] : []), `${NAME}.service`]);
  else if (now) await run(SYSTEMCTL(), ['--user', 'start', `${NAME}.service`]);
  return status();
}

// Starting at login, on or off. Installs the rest first if it isn't there yet.
export async function setAutostart(on) {
  if (process.platform === 'win32') return win.setAutostart(on);
  const st = await status();
  if (!st.supported) return st;
  if (!st.service || !st.launcher) return install({ autostart: on });
  await run(SYSTEMCTL(), ['--user', on ? 'enable' : 'disable', `${NAME}.service`]);
  return status();
}

// A normal, removable shortcut on the user's desktop. The app-menu entry remains the canonical launcher.
export async function setDesktop(on) {
  if (process.platform === 'win32') return win.setDesktop(on);
  const st = await status();
  if (!st.supported) return st;
  const file = await desktopShortcut();
  if (on) {
    await installIcons().catch(() => {});
    await writeDesktopShortcut();
  } else await fs.rm(file, { force: true });
  return status();
}

// Points the setup at this copy again (after the package was removed and the app runs from elsewhere, a moved
// folder, or a service written by an older version), keeping whether it starts at login.
export async function repair() {
  if (process.platform === 'win32') return win.install();
  const st = await status();
  if (!st.supported || !st.service) return st;
  return install({ autostart: st.autostart, desktop: st.desktop, keepSetup: true });
}

// Removes everything install() added, and remembers not to set it up again on its own.
export async function uninstall() {
  if (process.platform === 'win32') return win.uninstall();
  if (!(await hasSystemd())) return status();
  const f = files();
  await run(SYSTEMCTL(), ['--user', 'disable', '--now', `${NAME}.service`]);
  await fs.rm(f.unit, { force: true });
  await fs.rm(f.desktop, { force: true });
  await fs.rm(await desktopShortcut(), { force: true });
  await removeIcons().catch(() => {});
  await run('update-desktop-database', [path.dirname(f.desktop)]);
  await run(SYSTEMCTL(), ['--user', 'daemon-reload']);
  await fs.mkdir(path.dirname(f.declined), { recursive: true });
  await fs.writeFile(f.declined, 'Remove this file (or run ./start.sh --install) to set Prompt Maker up again.\n');
  return status();
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { // (a folder name with a space or an accent is written differently in a URL)
  const [cmd, flag] = process.argv.slice(2);
  // first-run: what a launcher calls on every start; sets up once, unless it's there or you removed it.
  const firstRun = async () => { const now = await status(); if (now.old && process.platform === 'win32') return repair(); return now.supported && !now.declined && !now.launcher ? install() : now; };
  const st = cmd === 'install' ? await install({ now: flag === '--now' })
    : cmd === 'repair' ? await repair()
    : cmd === 'uninstall' ? await uninstall()
    : cmd === 'first-run' ? await firstRun()
    : await status();
  console.log(JSON.stringify(st));
}
