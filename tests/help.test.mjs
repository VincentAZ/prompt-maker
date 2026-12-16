// ❓ Help (public/help.js): the guide as the Help page reads it. Every link in the guide has to lead somewhere, the
// first page's shortcuts too, nothing written in the guide may come out as live HTML, and the search has to find
// what's there. Usage: node --test tests/help.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { topicsOf, newsOf, render, search, snippet, slug, STARTS } from '../public/help.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const guide = await fs.readFile(path.join(ROOT, 'docs', 'guide.md'), 'utf8');
const readme = await fs.readFile(path.join(ROOT, 'README.md'), 'utf8');
const shots = new Set(await fs.readdir(path.join(ROOT, 'docs', 'screenshots')));
const topics = topicsOf(guide, newsOf(readme));
const ids = new Set(topics.flatMap(t => [t.id, ...t.subs.map(s => s.id), ...t.marks.map(x => x.id)]));
const ctx = { has: id => ids.has(id), shots };
const pages = topics.map(t => ({ t, html: render(t.lines, ctx) + t.subs.map(s => render(s.lines, ctx)).join('') }));

test('the guide becomes topics: what creators need, with What\'s new first; the contents list and the developer part stay out', () => {
  assert.equal(topics[0].id, 'whats-new');
  assert(topics[0].lines.join('\n').includes('**1.'), 'with the README\'s entries');
  for (const id of ['quick-start', 'using-prompt-maker', 'rendering-with-comfyui-optional', 'settings', 'troubleshooting', 'your-data']) assert(topics.some(t => t.id === id), `${id} is a topic`);
  assert(!ids.has('contents') && !ids.has('development') && !ids.has('tests'));
  assert(topics.find(t => t.id === 'using-prompt-maker').subs.some(s => s.id === 'refine-and-versions'));
  assert.equal(slug('Getting the model files (⬇ Model files)'), 'getting-the-model-files--model-files');
});

test('every link in the guide leads somewhere: a heading that exists, a picture that is there', () => {
  const left = new Set(['contents', 'development', 'tests']); // parts the Help page leaves out (their links show as plain words)
  const broken = [];
  for (const m of guide.matchAll(/\]\(#([^)]+)\)/g)) if (!ids.has(m[1]) && !left.has(m[1])) broken.push(`#${m[1]}`);
  for (const m of `${guide}\n${newsOf(readme)}`.matchAll(/(?:\]\(|src=")(?:docs\/)?screenshots\/([\w.-]+)/g)) if (!shots.has(m[1])) broken.push(m[1]);
  for (const m of newsOf(readme).matchAll(/\]\(docs\/guide\.md#([^)]+)\)/g)) if (!ids.has(m[1]) && !left.has(m[1])) broken.push(`README → #${m[1]}`);
  assert.deepEqual([...new Set(broken)], []);
  assert.deepEqual(STARTS.filter(([, , id]) => !ids.has(id)).map(s => s[2]), [], 'and each shortcut on the first page');
});

test('the pages: lists in lists, tables, folds and pictures come out; nothing the guide writes becomes live HTML', () => {
  const all = pages.map(p => p.html).join('\n');
  const tags = new Set([...all.matchAll(/<\/?([a-z0-9]+)/g)].map(m => m[1]));
  const allowed = ['p', 'b', 'i', 'a', 'code', 'pre', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'figure', 'img', 'details', 'summary', 'blockquote', 'h4', 'br', 'kbd', 'sub', 'sup'];
  assert.deepEqual([...tags].filter(t => !allowed.includes(t)), [], 'only the tags the page writes itself');
  assert(!/<a href="(?!#help\/|\/help\/screenshots\/|https?:\/\/)/.test(all), 'links stay inside the help, or open a web page');
  assert(!/\son\w+=|javascript:/i.test(all));
  assert(all.includes('<li>') && /<li>[^<]*(<[^>]+>[^<]*)*<ul><li>/.test(all), 'a list inside a list item');
  assert(/<table><thead><tr><th>/.test(all) && all.includes('<details><summary>') && /<figure><a href="\/help\/screenshots\/create\.png"/.test(all));
  assert(!all.includes('**') && !/\]\(#/.test(all), 'no markdown left over');
  // What someone might type into a model card, shown as words:
  const odd = render(['A <script>alert(1)</script> and <img src=x onerror=alert(1)> and [x](javascript:alert(1)) and `<b>code</b>`.'], ctx);
  assert(!/<script|<img|javascript:/.test(odd) && odd.includes('&lt;script&gt;') && odd.includes('<code>&lt;b&gt;code&lt;/b&gt;</code>'), odd);
  // A picture that isn't in this install is left out, with its link.
  assert.equal(render(['<img src="screenshots/create.png" alt="x" width="900">', '', 'Text. [See it](screenshots/create.png).'], { has: () => false, shots: new Set() }), '<p>Text. .</p>');
});

test('the search finds a passage by its words, the heading that names them first, and marks them', () => {
  const lora = search(topics, 'lora strength');
  assert(lora.length > 2 && lora[0].where.includes('LoRAs'), lora[0]?.where);
  assert(lora.every(h => ids.has(h.topic) && (!h.sub || ids.has(h.sub))));
  assert(pages.some(p => p.html.includes('<h4 id="help-getting-more-loras--get-more">')), 'a smaller heading a link leads to has its place');
  assert(snippet(lora[0].text, 'lora strength').includes('<mark>'));
  const wipe = search(topics, 'DoD wipe progress bar');
  assert(wipe.some(h => h.sub === 'deleting-for-good'), 'words from different places in one passage');
  assert(search(topics, 'seed').some(h => h.sub === 'seed'));
  assert(search(topics, 'ctrl').length > 0, 'a table row is a passage too');
  assert.deepEqual(search(topics, 'zzzznothing'), []);
  assert.deepEqual(search(topics, ' a '), [], 'one letter is no search');
  assert(!snippet('<b>x</b> seed', 'seed').includes('<b>'), 'the piece shown is plain words');
});
