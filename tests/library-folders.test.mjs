import { preload, testPort } from './isolate.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const port = await testPort(), base = `http://127.0.0.1:${port}`;
const data = process.env.PROMPT_MAKER_DATA;
const app = spawn(process.execPath, [...preload, 'server.js'], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
const request = async (url, method = 'GET', body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, data: await r.json() };
};
test.after(() => app.kill('SIGTERM'));
test('folder routes and permanent deletion', async () => {
  for (let i = 0; i < 100; i++) { try { if ((await request('/api/library-folders')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  const entry = { id: 'entry', createdAt: new Date().toISOString(), theme: 'Example', variations: [{ versions: [{ text: 'Example' }], renders: [{ id: 'r1', files: [] }, { id: 'r2', files: [] }] }] };
  await fs.writeFile(path.join(data, 'history.json'), JSON.stringify([entry]));
  const a = (await request('/api/library-folders', 'POST', { name: '  Portraits  ' })).data;
  assert.equal(a.name, 'Portraits');
  assert.equal((await request('/api/library-folders', 'POST', { name: 'portraits' })).status, 400);
  const b = (await request('/api/library-folders', 'POST', { name: 'Other' })).data;
  assert.equal((await request(`/api/library-folders/${b.id}`, 'PATCH', { name: 'PORTRAITS' })).status, 400);
  assert.equal((await request(`/api/library-folders/${a.id}`, 'PATCH', { name: 'People' })).data.name, 'People');
  const moves = await Promise.all([request('/api/library-folders/move', 'POST', { renderIds: ['r1'], folderId: a.id }), request('/api/library-folders/move', 'POST', { renderIds: ['r2'], folderId: b.id })]);
  assert(moves.every(r => r.status === 200));
  assert.deepEqual(moves.map(r => r.data.before), [{ r1: null }, { r2: null }], 'a move says where each one was');
  // One that is gone doesn't stop the rest; the answer says where the live one was.
  assert.deepEqual((await request('/api/library-folders/move', 'POST', { renderIds: ['r1', 'gone'], folderId: a.id })).data.before, { r1: a.id });
  assert.deepEqual((await request('/api/library-folders')).data.items, { r1: a.id, r2: b.id });
  assert.equal((await request('/api/library-folders/move', 'POST', { renderIds: ['missing'], folderId: a.id })).status, 404);
  // Undo: each back where it was, in one go; a folder or picture that is gone by then doesn't stop the rest.
  assert.deepEqual((await request('/api/library-folders/move', 'POST', { places: { r1: b.id, r2: null, gone: a.id } })).data.items, { r1: b.id });
  assert.deepEqual((await request('/api/library-folders/move', 'POST', { places: { r1: a.id, r2: 'no-such-folder' } })).data.items, { r1: a.id });
  assert.deepEqual((await request('/api/library-folders/move', 'POST', { places: { r2: b.id } })).data.items, { r1: a.id, r2: b.id });
  assert.equal((await request(`/api/library-folders/${a.id}`, 'DELETE')).status, 200);
  assert.deepEqual((await request('/api/library-folders')).data.items, { r2: b.id });
  assert.equal((await request('/api/history')).data[0].variations[0].renders.length, 2);
  assert.equal((await request('/api/history/entry/renders/r2', 'DELETE')).status, 200);
  assert.deepEqual((await request('/api/library-folders')).data.items, {});
  assert.equal((await request('/api/history', 'DELETE', { confirm: 'everything' })).status, 200);
  assert.deepEqual((await request('/api/library-folders')).data, { folders: [], items: {}, into: true });
  // A folders file of the wrong shape counts as no folders, and never stops anything.
  for (const bad of ['{}', '[]', 'null', '{"folders":{},"items":[]}', '{"folders":[null,{"id":1}]}']) {
    await fs.writeFile(path.join(data, 'library-folders.json'), bad);
    assert.deepEqual((await request('/api/library-folders')).data, { folders: [], items: {}, into: true }, bad);
  }
});
