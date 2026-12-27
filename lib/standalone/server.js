import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from '../store.js';
import { readBody, sendJson, openStream, runs, isTrustedRequest, serveFile, CSP, PRIVATE } from '../http.js';
import { plan, install, hardware } from './setup.js';
import { createPicture } from './create.js';

const assets = path.resolve(import.meta.dirname, '../../public');
const allowed = new Set(['/standalone.css', '/standalone.js', '/app.css', '/themes.css', '/recipe.js', '/native-recipe.js',
  '/icon.svg', '/fonts/bricolage.woff2', '/fonts/jetbrains-mono.woff2', '/fonts/studio-sans.ttf']);

export async function listen(root, port) {
  const folder = path.join(root, 'runtime');
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  await store.init();
  for (const [dir, pattern] of [[store.DATA_DIR, /^making-[A-Za-z0-9]{6}$/], [folder, /^unpack-[A-Za-z0-9]{6}$/]]) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && pattern.test(entry.name)) await fs.rm(path.join(dir, entry.name), { recursive: true, force: true, maxRetries: 5 });
    }
  }
  const { version } = JSON.parse(await fs.readFile(path.join(assets, '../package.json'), 'utf8'));
  const machine = await hardware();
  const backend = path.join(folder, 'backend');
  const getPlan = async () => {
    const selection = await fs.readFile(backend, 'utf8').catch(() => '');
    const cuda = selection ? selection === 'cuda' : (machine.gpu?.free ?? 0) >= 30;
    return plan(folder, cuda);
  };
  let busy = false;
  async function route(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    const method = req.method;
    // A link may open the studio, but cross-site requests cannot read work or run jobs.
    const publicPage = method === 'GET' && (p === '/' || allowed.has(p));
    if (!isTrustedRequest(req) || (!publicPage && req.headers['sec-fetch-site'] === 'cross-site')) return sendJson(res, 403, { error: 'Forbidden' });
    if (method === 'GET') {
      if (publicPage) return serveFile(req, res, path.join(assets, p === '/' ? 'standalone.html' : p),
        { 'Content-Security-Policy': CSP + "; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff' });
      if (/^\/renders\/[a-f0-9-]{36}\.png$/.test(p)) return serveFile(req, res, path.join(store.RENDERS_DIR, path.basename(p)), PRIVATE);
      if (p === '/api/history') return sendJson(res, 200, await store.withPresentFiles(await store.listHistory()));
      if (p === '/api/standalone') {
        const current = await getPlan();
        const other = (machine.gpu || current.info.cuda) ? (await plan(folder, !current.info.cuda)).info : null;
        return sendJson(res, 200, { machine, ...current.info, other, version });
      }
    }
    if (method === 'POST' && /^\/api\/runs\/[a-f0-9-]{36}\/cancel$/.test(p)) {
      runs.get(p.split('/')[3])?.abort();
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'DELETE' && /^\/api\/history\/[a-f0-9-]{36}$/.test(p)) {
      await store.deleteHistory(path.basename(p));
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && (p === '/api/setup' || p === '/api/create')) {
      if (!req.headers['content-type']?.startsWith('application/json')) throw store.httpError(415, 'Send a JSON request.');
      const body = await readBody(req);
      if (!body || Array.isArray(body) || typeof body !== 'object') throw store.httpError(400, 'Invalid request.');
      if (busy) throw store.httpError(409, 'Another job is running. Wait for it to finish or stop it first.');
      busy = true;
      const job = openStream(res);
      job.send({ type: 'start', runId: job.runId });
      try {
        if (p === '/api/setup') {
          const cuda = body.cuda === true;
          if (cuda && !machine.gpu) throw new Error('No NVIDIA card detected. Use the CPU renderer.');
          const selected = await plan(folder, cuda);
          await install(selected, { signal: job.signal, progress: (name, fraction) => job.send({ type: 'download', name, fraction }) });
          await fs.writeFile(backend, cuda ? 'cuda' : 'cpu');
          job.send({ type: 'installed' });
        } else {
          const selected = await getPlan();
          if (!selected.info.ready) throw new Error('Finish setup before making pictures.');
          const entry = await createPicture(selected.runtime, body, job);
          job.send({ type: 'saved', entry });
        }
      } catch (err) {
        job.send(job.signal.aborted ? { type: 'cancelled' } : { type: 'error', message: err.message });
      } finally {
        busy = false;
        job.end();
      }
      return;
    }
    sendJson(res, 404, { error: 'Not found' });
  }

  const server = http.createServer((req, res) => route(req, res).catch(err => {
    if (!res.headersSent) sendJson(res, err.status || 500, { error: err.message });
    else res.end();
  }));
  server.listen(port, '127.0.0.1');
  const stop = () => {
    for (const run of runs.values()) run.abort();
    server.close();
    server.closeAllConnections();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return server;
}
