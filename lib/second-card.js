// A second computer's graphics card (GPU Routing on ComfyUI, set up apart from Prompt Maker). What connects the two
// computers is a user service named gpu…-link.service (say gpu4090-link.service). Where there is one, Settings →
// Services shows the card, and can connect it, disconnect it and bring it up along with Prompt Maker.
import { httpError } from './store.js';
import { isLocalUrl, run } from './services.js';

const systemctl = (...args) => run(process.env.SYSTEMCTL_BIN || 'systemctl', ['--user', ...args], 20000);

// The link's service on this computer, or null.
async function link() {
  if (process.platform !== 'linux') return null;
  const { ok, out } = await systemctl('list-unit-files', '--no-legend', '--plain', 'gpu*-link.service');
  return (ok && /^(gpu[\w-]*-link\.service)\s/m.exec(out)?.[1]) || null;
}

// Only GPU Routing knows if the other card can receive work from this computer.
// A connected worker can still be paused or waiting for its memory check.
async function seen(comfyUrl) {
  try {
    const res = await fetch(`${comfyUrl.replace(/\/+$/, '')}/duo/status`, { headers: { 'X-Duo': '1' }, signal: AbortSignal.timeout(3000) });
    const router = res.ok && await res.json();
    const card = router?.remote;
    const name = String(card?.name || (card?.total ? 'Graphics card' : '')).trim().slice(0, 60);
    if (!name) return null;
    if (router.mode === 'local') return { worker: name, paused: true };
    if (card.other === null) return { worker: name, checkingMemory: true };
    return { card: name };
  } catch { return null; }
}

// A direct Ethernet cable can be live even while the other end is asleep or
// ComfyUI is starting. Match only the link's own "<GPU> Direct" connection.
// A wireless connection or another active network says nothing about this one.
async function directCable(unit) {
  const profile = unit.replace(/-link\.service$/, '').toLowerCase() + ' direct';
  const { ok, out } = await run(process.env.PM_NMCLI_BIN || 'nmcli', ['-t', '--escape', 'no', '-f', 'GENERAL.CONNECTION,WIRED-PROPERTIES.CARRIER', 'device', 'show'], 1500);
  return ok && out.split('GENERAL.CONNECTION:').some(device => {
    const [name, ...lines] = device.split('\n');
    return name.toLowerCase() === profile && lines.includes('WIRED-PROPERTIES.CARRIER:on');
  });
}

// GPU Routing forwards the other ComfyUI to this loopback port. Its device
// name confirms the worker is up even when the local router hasn't seen it.
// Only the router can confirm that this computer can send work to the card.
async function workerName(comfyUrl, unit) {
  const port = Number(process.env.PM_GPU_WORKER_PORT || 8190);
  try {
    if (!isLocalUrl(comfyUrl) || !port || Number(new URL(comfyUrl).port) === port) return '';
    const res = await fetch(`http://127.0.0.1:${port}/system_stats`, { redirect: 'error', signal: AbortSignal.timeout(1200) });
    const devices = res.ok && (await res.json())?.devices;
    // Another ComfyUI on this port mustn't pass for the card named by the link.
    const model = /^gpu(\d+)-link\./.exec(unit)?.[1];
    const gpu = Array.isArray(devices) && devices.find(d => typeof d?.name === 'string' && d.type !== 'cpu' &&
      !/^cpu\b/i.test(d.name) && (!model || d.name.includes(model)));
    return String(gpu?.name || '').replace(/^cuda:\d+\s*/, '').replace(/\s*:\s*\w+$/, '').trim().slice(0, 60);
  } catch { return ''; }
}

// "on" means the reconnect service is enabled right now. A running service
// can be between retries, so don't use it alone as evidence of a connection.
export async function status(settings) {
  const unit = await link();
  if (!unit) return null;
  const { out } = await systemctl('is-active', unit);
  const on = /^(active|activating|reloading)$/m.test(out);
  const result = { on, card: '', autostart: settings.secondCardAutostart !== false };
  if (!on) return result;
  const routed = await seen(settings.comfyUrl);
  if (routed) return { ...result, ...routed };
  const [cable, worker] = await Promise.all([directCable(unit), workerName(settings.comfyUrl, unit)]);
  if (cable) result.cable = true;
  if (worker) result.worker = worker;
  return result;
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
