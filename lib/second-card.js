// A second computer's graphics card (GPU Routing on ComfyUI, set up apart from Prompt Maker). What connects the two
// computers is a user service named gpu…-link.service (say gpu4090-link.service). Where there is one, Settings →
// Services shows the card, and can connect it, disconnect it and bring it up along with Prompt Maker.
import { httpError } from './store.js';
import { run } from './services.js';

const systemctl = (...args) => run(process.env.SYSTEMCTL_BIN || 'systemctl', ['--user', ...args], 20000);

// The link's service on this computer, or null.
async function link() {
  if (process.platform !== 'linux') return null;
  const { ok, out } = await systemctl('list-unit-files', '--no-legend', '--plain', 'gpu*-link.service');
  return (ok && /^(gpu[\w-]*-link\.service)\s/m.exec(out)?.[1]) || null;
}

// The card's name as ComfyUI sees it now, or '' (the other computer is off, no GPU Routing, ComfyUI is off).
async function seen(comfyUrl) {
  try {
    const res = await fetch(`${comfyUrl.replace(/\/+$/, '')}/duo/status`, { headers: { 'X-Duo': '1' }, signal: AbortSignal.timeout(3000) });
    const card = res.ok ? (await res.json())?.remote : null;
    return String(card?.name || (card?.total ? 'Graphics card' : '')).trim().slice(0, 60);
  } catch { return ''; }
}

// null when this computer has no such link. on: the link's service is up (it keeps trying while the other computer
// is off). card: its name once ComfyUI can really send renders to it.
export async function status(settings) {
  const unit = await link();
  if (!unit) return null;
  const [{ out }, card] = await Promise.all([systemctl('is-active', unit), seen(settings.comfyUrl)]);
  const on = /^(active|activating|reloading)$/m.test(out);
  return { on, card: on ? card : '', autostart: settings.secondCardAutostart !== false };
}

async function change(action) {
  const unit = await link();
  if (!unit) throw httpError(400, "The second graphics card isn't set up on this computer.");
  const r = await systemctl(action, unit);
  if (!r.ok) throw httpError(502, `Couldn't ${action === 'start' ? 'connect' : 'disconnect'} the second graphics card: ${r.out.split('\n').pop()}`);
}
export const connect = () => change('start');
export const disconnect = () => change('stop');

// With Prompt Maker's own start: quietly nothing where there is no link.
export async function connectAtStart(settings) {
  if (settings.secondCardAutostart === false || !(await link())) return false;
  await connect();
  return true;
}
