import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('every script the page loads is in its offline copy, so it still opens with the server off', async () => {
  const dir = new URL('../public/', import.meta.url);
  const kept = (await fs.readFile(new URL('sw.js', dir), 'utf8')).match(/SHELL = \[([^\]]*)\]/)[1];
  const missing = [], seen = new Set(), todo = ['app.js'];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!kept.includes(`'/${file}'`)) missing.push(file);
    const text = await fs.readFile(new URL(file, dir), 'utf8');
    for (const [, name] of text.matchAll(/^import\b[^;]*?['"]\.\/([\w./-]+\.js)['"]/gm)) todo.push(name);
  }
  assert(seen.size > 10, 'the imports are read');
  assert.deepEqual(missing, []);
});
