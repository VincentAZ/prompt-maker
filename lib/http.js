import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { httpError } from './store.js';

export const MAX_BODY = 30 * 1024 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.opus': 'audio/ogg',
};

// The browser may only talk to this server: nothing external can load, even by accident, and no other website can show
// this page inside its own (where a click could be stolen).
// media-src blob: lets a motion video play in the page while it's read and uploaded.
export const CSP = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";

// ---------- helpers ----------

export async function readBytes(req, most = MAX_BODY) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > most) throw httpError(413, 'Request too large.');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
export async function readBody(req, most = MAX_BODY) {
  const text = (await readBytes(req, most)).toString('utf8');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw httpError(400, 'Invalid JSON body.');
  }
}

export function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

// Live runs, so Stop can cancel the LLM call while the stream stays open to deliver finished takes.
export const runs = new Map();

// Newline-delimited JSON stream for live token output.
export function openStream(res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  const controller = new AbortController();
  const runId = crypto.randomUUID();
  runs.set(runId, controller);
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
    runs.delete(runId);
  });
  const send = obj => { if (!res.writableEnded) res.write(JSON.stringify(obj) + '\n'); };
  return { send, runId, signal: controller.signal, end: () => { runs.delete(runId); res.end(); } };
}

// Renders and images aren't stored in the browser's cache, so a deleted one doesn't live on there.
export const PRIVATE = { 'Cache-Control': 'no-store' };

// Serves a file, with byte ranges so videos can seek. Read from disk piece by piece as it's sent: a player asks for
// many small ranges of a big video, and loading the whole file for each would fill the memory.
export async function serveFile(req, res, file, extraHeaders = {}) {
  const st = await fs.stat(file).catch(() => null);
  if (!st?.isFile()) return sendJson(res, 404, { error: 'Not found' });
  const size = st.size;
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes', ...extraHeaders };
  const send = (status, head, start, end) => {
    res.writeHead(status, { ...headers, ...head, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD' || end < start) return res.end();
    const stream = createReadStream(file, { start, end });
    stream.on('error', () => res.destroy()); // deleted or unreadable meanwhile: the headers are already out
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    return send(206, { 'Content-Range': `bytes ${start}-${end}/${size}` }, start, end);
  }
  send(200, {}, 0, size - 1);
}

// Blocks other websites (cross-site requests) and DNS-rebinding tricks from using this local API.
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
export const LOOPBACK_ADDRESS = /^(127\.|::1$|::ffff:127\.)/;
export function isTrustedRequest(req, hostAddress = '127.0.0.1') {
  const host = String(req.headers.host || '');
  const hostname = host.replace(/:\d+$/, '');
  const openToNetwork = !['127.0.0.1', 'localhost', '::1'].includes(hostAddress);
  if (!openToNetwork && !LOOPBACK_HOSTS.has(hostname)) return false;
  const origin = req.headers.origin;
  if (origin && origin !== 'null' && origin !== `http://${host}`) return false;
  if (origin === 'null' && req.method !== 'GET') return false;
  return true;
}
