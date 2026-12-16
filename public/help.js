// ❓ Help: the guide (docs/guide.md, the same text the assistant reads) as pages inside the app, with a search, the
// guide's pictures and the README's "What's new". Everything comes from Prompt Maker itself, so it works offline.
// The first half reads the guide (no page needed: the tests use it too); createHelp draws the page.

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// A heading's address, the way the guide's own links write it (GitHub's rule: lower case, letters, digits, spaces
// and hyphens stay, a space becomes a hyphen).
export const slug = text => String(text).toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
// A heading or a line as plain words (no **, `, links' addresses or tags): what the search looks through.
export const plain = text => String(text).replace(/<[^>]+>/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();

// What the pages leave out: the guide's own list of contents, and what only someone changing the app needs.
const LEFT_OUT = new Set(['contents', 'development']);

/**
 * The guide as topics. Returns [{ id, title, lines, subs: [{ id, title, lines }], marks: [{ id, sub }] }]: one per
 * "## " heading, with its "### " parts (the lines before the first one are the topic's own) and the smaller
 * headings inside them (marks: a link can lead to one). news: the README's "What's new", which becomes the first topic.
 */
export function topicsOf(guide, news = '') {
  const topics = [];
  const seen = new Map();
  const idFor = title => {
    const base = slug(plain(title));
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
  let topic = null;
  let sub = null;
  let fence = false;
  for (const line of String(guide).split('\n')) {
    if (line.startsWith('```')) fence = !fence;
    const h = fence ? null : /^(#{2,3}) (.+)$/.exec(line);
    const small = fence ? null : /^#{4,6} (.+)$/.exec(line);
    if (small && topic) topic.marks.push({ id: idFor(small[1]), sub: sub?.id || '' });
    if (h && h[1].length === 2) {
      topic = { id: idFor(h[2]), title: plain(h[2]), lines: [], subs: [], marks: [] };
      sub = null;
      topics.push(topic);
    } else if (h && topic) {
      sub = { id: idFor(h[2]), title: plain(h[2]), lines: [] };
      topic.subs.push(sub);
    } else if (topic) (sub || topic).lines.push(line);
  }
  const out = topics.filter(t => !LEFT_OUT.has(t.id));
  if (news.trim()) out.unshift({ id: 'whats-new', title: 'What\'s new', lines: news.split('\n'), subs: [], marks: [] });
  return out;
}

// The README's "What's new" (the lines under that heading, up to the next one).
export function newsOf(readme) {
  const lines = String(readme).split('\n');
  const at = lines.findIndex(l => /^## What.s new\s*$/.test(l));
  if (at < 0) return '';
  const end = lines.findIndex((l, i) => i > at && /^## /.test(l));
  return lines.slice(at + 1, end < 0 ? undefined : end).join('\n').trim();
}

// Where a link in the guide leads inside the app: { topic: heading id } | { shot: picture } | { url } | null.
function target(href) {
  let m;
  if ((m = /^(?:(?:\.\.\/)?docs\/guide\.md)?#(.+)$/.exec(href))) return { topic: m[1] };
  if ((m = /^(?:docs\/)?screenshots\/([\w.-]+\.(?:png|jpe?g|webp))$/i.exec(href))) return { shot: m[1] };
  if (/^https?:\/\//i.test(href)) return { url: href };
  return null; // (the README's own sections, files in the repo: not in the app)
}

// One line's formatting: `code`, [links](…), **bold**, *italic*, and the few tags the guide writes itself.
function inline(text, ctx) {
  const kept = [];
  const keep = html => `\u0000${kept.push(html) - 1}\u0000`;
  let s = String(text).replace(/`([^`]+)`/g, (all, code) => keep(`<code>${esc(code)}</code>`));
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, label, href) => {
    const to = target(href.replace(/&amp;/g, '&'));
    if (to?.topic) return ctx.has(to.topic) ? keep(`<a href="#help/${esc(to.topic)}" data-help="${esc(to.topic)}">`) + label + keep('</a>') : label;
    if (to?.shot) return ctx.shots.has(to.shot) ? keep(`<a href="/help/screenshots/${esc(to.shot)}" data-shot="${esc(to.shot)}">`) + label + keep('</a>') : '';
    if (to?.url) return keep(`<a href="${esc(to.url)}" target="_blank" rel="noopener noreferrer">`) + label + keep('</a>');
    return label;
  });
  s = s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^\w*])\*([^*\s](?:[^*]*[^*\s])?)\*(?![\w*])/g, '$1<i>$2</i>');
  s = s.replace(/&lt;(\/?)(b|i|kbd|sub|sup)&gt;/g, '<$1$2>').replace(/&lt;br\s*\/?&gt;/g, '<br>');
  return s.replace(/\u0000(\d+)\u0000/g, (all, i) => kept[Number(i)]);
}

// A table row's cells: split at each | that isn't inside `code` or written \|.
function cells(line) {
  const out = [];
  let cell = '';
  let code = false;
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '`') code = !code;
    if (c === '\\' && body[i + 1] === '|') { cell += '|'; i++; continue; }
    if (c === '|' && !code) { out.push(cell.trim()); cell = ''; continue; }
    cell += c;
  }
  out.push(cell.trim());
  return out;
}

/**
 * The guide's markdown as HTML the page can show: headings, paragraphs, lists in lists, tables, quotes, code,
 * <details> folds and pictures. Everything is escaped first; only the tags written here come out.
 * ctx: { has(id): is there such a heading, shots: Set of the pictures that are here }.
 */
export function render(lines, ctx) {
  const out = [];
  let para = [];
  const lists = []; // open lists: [{ tag, indent }]
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '), ctx)}</p>`); para = []; } };
  const closeLists = (to = 0) => { while (lists.length > to) out.push(`</li></${lists.pop().tag}>`); };
  const end = () => { flush(); closeLists(); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      end();
      const code = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    const item = /^(\s*)(?:[-*]|(\d+)\.)\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const indent = item[1].length;
      const tag = item[2] ? 'ol' : 'ul';
      while (lists.length && lists.at(-1).indent > indent) out.push(`</li></${lists.pop().tag}>`);
      if (lists.length && lists.at(-1).indent === indent && lists.at(-1).tag === tag) out.push('</li><li>');
      else {
        if (lists.length && lists.at(-1).indent === indent) out.push(`</li></${lists.pop().tag}>`);
        lists.push({ tag, indent });
        out.push(`<${tag}><li>`);
      }
      out.push(inline(item[3], ctx));
      continue;
    }
    if (lists.length && /^\s+\S/.test(line)) { out.push(` ${inline(line.trim(), ctx)}`); continue; } // an item that runs on
    if (!line.trim()) { end(); continue; }
    let m;
    if ((m = /^(#{4,6}) (.+)$/.exec(line))) { end(); out.push(`<h4 id="help-${esc(slug(plain(m[2])))}">${inline(m[2], ctx)}</h4>`); continue; }
    if (line.startsWith('|')) {
      end();
      const rows = [];
      for (; i < lines.length && lines[i].startsWith('|'); i++) rows.push(cells(lines[i]));
      i--;
      const lined = rows.length > 1 && rows[1].every(c => /^:?-+:?$/.test(c));
      const body = lined ? rows.slice(2) : rows;
      out.push(`<div class="help-table"><table>${lined ? `<thead><tr>${rows[0].map(c => `<th>${inline(c, ctx)}</th>`).join('')}</tr></thead>` : ''}<tbody>${body.map(r => `<tr>${r.map(c => `<td>${inline(c, ctx)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (line.startsWith('>')) {
      end();
      const quote = [];
      for (; i < lines.length && lines[i].startsWith('>'); i++) quote.push(lines[i].replace(/^>\s?/, ''));
      i--;
      out.push(`<blockquote>${render(quote, ctx)}</blockquote>`);
      continue;
    }
    if ((m = /^<img\s+src="(?:docs\/)?screenshots\/([\w.-]+)"(?:\s+alt="([^"]*)")?[^>]*>$/.exec(line.trim()))) {
      end();
      if (ctx.shots.has(m[1])) out.push(`<figure><a href="/help/screenshots/${esc(m[1])}" data-shot="${esc(m[1])}"><img src="/help/screenshots/${esc(m[1])}" alt="${esc(m[2] || '')}" loading="lazy"></a></figure>`);
      continue;
    }
    if (/^<details>\s*$/.test(line)) { end(); out.push('<details>'); continue; }
    if (/^<\/details>\s*$/.test(line)) { end(); out.push('</details>'); continue; }
    if ((m = /^<summary>(.*)<\/summary>\s*$/.exec(line))) { end(); out.push(`<summary>${inline(m[1], ctx)}</summary>`); continue; }
    if (/^<\/?(div|p|img|picture|source|video)\b[^>]*>\s*$/i.test(line.trim())) { end(); continue; } // the README's layout, pictures that aren't here
    para.push(line.trim());
  }
  end();
  return out.join('');
}

/**
 * Where the words are. topics: topicsOf's. query: what was typed. Every word has to be in a passage (or in its
 * heading). Returns up to `max` hits, a heading that has the words first:
 * [{ topic, sub (ids; sub '' for a topic's own lines), where: 'Topic › Part', text (the passage, plain) }].
 */
export function search(topics, query, max = 40) {
  const words = [...new Set(String(query).toLowerCase().split(/\s+/).filter(w => w.length > 1))];
  if (!words.length) return [];
  const hits = [];
  for (const t of topics) {
    for (const part of [{ id: '', title: '', lines: t.lines }, ...t.subs]) {
      const where = part.title ? `${t.title} › ${part.title}` : t.title;
      const head = where.toLowerCase();
      // A passage: a paragraph, a list item, a table row, a fold's title.
      const passages = [];
      let now = '';
      for (const line of part.lines) {
        const starts = /^\s*([-*]|\d+\.)\s|^\||^<summary>|^#{4,6} /.test(line);
        if (!line.trim() || starts) { if (now) passages.push(now); now = ''; }
        if (line.trim() && !/^\|[\s:|-]+\|$/.test(line.trim())) now += ` ${line}`;
      }
      if (now) passages.push(now);
      let any = false;
      for (const p of passages) {
        const text = plain(p).replace(/^([-*]|\d+\.)\s/, '').replace(/\s*\|\s*/g, ' · ').replace(/^ · | · $/g, '');
        const low = text.toLowerCase();
        if (!text || !words.every(w => low.includes(w) || head.includes(w)) || !words.some(w => low.includes(w))) continue;
        any = true;
        hits.push({ topic: t.id, sub: part.id, where, text, score: words.filter(w => head.includes(w)).length * 10 + words.reduce((n, w) => n + Math.min(3, low.split(w).length - 1), 0) });
      }
      if (!any && words.every(w => head.includes(w))) hits.push({ topic: t.id, sub: part.id, where, text: plain(part.lines.find(l => l.trim() && !l.startsWith('<')) || ''), score: words.length * 10 });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, max);
}

// The piece of a passage around the first word found, with the words marked.
export function snippet(text, query, size = 190) {
  const words = [...new Set(String(query).toLowerCase().split(/\s+/).filter(w => w.length > 1))];
  const low = text.toLowerCase();
  const first = Math.min(...words.map(w => low.indexOf(w)).filter(i => i >= 0), text.length);
  const from = first > size / 2 ? text.lastIndexOf(' ', first - size / 3) + 1 : 0;
  const cut = text.slice(from, from + size);
  const found = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return `${from ? '… ' : ''}${esc(cut).replace(new RegExp(`(${esc(found)})`, 'gi'), '<mark>$1</mark>')}${from + size < text.length ? ' …' : ''}`;
}

// The questions people come with, on the first page: [emoji, words, the heading they lead to].
export const STARTS = [
  ['🚀', 'Make your first picture', 'quick-start'],
  ['✍️', 'Write and shape a prompt', 'create'],
  ['🔁', 'Change a prompt, and go back to an earlier one', 'refine-and-versions'],
  ['🖼️', 'Render with ComfyUI', 'rendering-with-comfyui-optional'],
  ['⬇', 'Get a model\'s files, or a newer version', 'getting-the-model-files--model-files'],
  ['🧬', 'Add a style with a LoRA', 'loras'],
  ['🧍', 'Keep the same person in every render', 'same-person-every-render'],
  ['🎬', 'Turn a still into a video', '3-turn-a-still-into-a-video'],
  ['🗂️', 'Rate, compare and find your renders', '5-your-renders-and-the-library'],
  ['🧠', 'Pick the Brain that writes for you', 'choosing-a-brain'],
  ['⌨️', 'Keyboard shortcuts', 'keyboard-shortcuts'],
  ['🛡', 'Delete something for good', 'deleting-for-good'],
  ['🛠️', 'Something isn\'t working', 'troubleshooting'],
  ['🆕', 'What\'s new in this version', 'whats-new'],
];

/**
 * The Help page. $: the page's own query helper; api: its fetch; askAssistant(): opens the assistant.
 * Returns { show(id) }: called when the page comes up, with the heading the address names ('' for the first page).
 */
export function createHelp({ $, api, askAssistant }) {
  const h = { topics: null, ids: new Map(), shots: new Set(), version: '', at: '', query: '', loading: null };
  const ctx = { has: id => h.ids.has(id), shots: h.shots };

  async function load() {
    h.loading ??= api('/api/help').then(d => {
      h.topics = topicsOf(d.guide, newsOf(d.readme));
      h.version = d.version || '';
      for (const s of d.shots || []) h.shots.add(s);
      for (const t of h.topics) {
        h.ids.set(t.id, { topic: t.id, sub: '' });
        for (const s of t.subs) h.ids.set(s.id, { topic: t.id, sub: s.id });
        for (const x of t.marks) h.ids.set(x.id, { topic: t.id, sub: x.sub, mark: x.id });
      }
    });
    return h.loading;
  }

  function drawTopics() {
    const open = h.ids.get(h.at)?.topic || '';
    $('#helpTopics').innerHTML = `<button type="button" data-help="" class="help-topic${!h.at && !h.query ? ' active' : ''}">Start here</button>${h.topics.map(t => `<button type="button" data-help="${esc(t.id)}" class="help-topic${t.id === open ? ' active' : ''}"${t.id === open ? ' aria-current="true"' : ''}>${esc(t.title)}</button>${t.id === open && t.subs.length ? `<div class="help-subs">${t.subs.map(s => `<button type="button" data-help="${esc(s.id)}"${s.id === (h.ids.get(h.at)?.sub || h.at) ? ' aria-current="true"' : ''}>${esc(s.title)}</button>`).join('')}</div>` : ''}`).join('')}`;
  }

  function drawHome() {
    const starts = STARTS.filter(([, , id]) => h.ids.has(id));
    $('#helpArticle').innerHTML = `<h1>How can we help?</h1>
      <p class="help-lead">Everything Prompt Maker does is explained here, in plain words. Search it, pick a topic, or start with one of these.</p>
      <div class="help-starts">${starts.map(([icon, words, id]) => `<button type="button" class="help-start" data-help="${esc(id)}"><span aria-hidden="true">${icon}</span>${esc(words)}</button>`).join('')}</div>
      <div class="help-ask"><p><b>Can't find it?</b> The assistant has read all of this. Ask it in your own words; it can also do things for you.</p><button type="button" class="btn primary" data-help-ask>✦ Ask the assistant</button></div>
      <p class="muted small">Prompt Maker ${esc(h.version)} · This help is on your computer: it works offline.</p>`;
  }

  function drawTopic(topic, sub) {
    const body = `<h1>${esc(topic.title)}</h1>${render(topic.lines, ctx)}${topic.subs.map(s => `<section data-sub="${esc(s.id)}"><h2 id="help-${esc(s.id)}">${esc(s.title)}</h2>${render(s.lines, ctx)}</section>`).join('')}`;
    const i = h.topics.indexOf(topic);
    const step = (t, label) => (t ? `<button type="button" class="btn small" data-help="${esc(t.id)}">${label === 'prev' ? '← ' : ''}${esc(t.title)}${label === 'next' ? ' →' : ''}</button>` : '<span></span>');
    $('#helpArticle').innerHTML = `${body}<nav class="help-steps" aria-label="More help">${step(h.topics[i - 1], 'prev')}${step(h.topics[i + 1], 'next')}</nav>`;
    const el = sub ? $(`#help-${CSS.escape(sub)}`) : null;
    if (el) el.scrollIntoView({ block: 'start' }); else scrollTop();
  }

  function drawResults() {
    const hits = search(h.topics, h.query);
    $('#helpArticle').innerHTML = `<h1>${hits.length ? `${hits.length === 40 ? 'The first 40 places' : hits.length === 1 ? 'One place' : `${hits.length} places`} for “${esc(h.query)}”` : `Nothing for “${esc(h.query)}”`}</h1>
      ${hits.length ? `<ul class="help-hits">${hits.map((x, i) => `<li><button type="button" data-hit="${i}"><b>${esc(x.where)}</b><span>${snippet(x.text, h.query)}</span></button></li>`).join('')}</ul>`
    : '<p class="help-lead">Try fewer or other words: one thing you see on the screen (“seed”, “LoRA”, “Delete”) works best.</p><div class="help-ask"><p>Or ask the assistant in your own words: it has read all of this.</p><button type="button" class="btn primary" data-help-ask>✦ Ask the assistant</button></div>'}`;
    h.hits = hits;
    scrollTop();
  }
  const scrollTop = () => { $('#helpArticle').scrollTop = 0; $('#helpArticle').scrollIntoView({ block: 'nearest' }); };

  // The words you searched for, marked in the page you opened from the results; the first one in view, in the open.
  function mark(query, sub, passage) {
    const words = [...new Set(query.toLowerCase().split(/\s+/).filter(w => w.length > 1))];
    if (!words.length) return;
    const re = new RegExp(`(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
    const root = (sub && $(`#helpArticle [data-sub="${CSS.escape(sub)}"]`)) || $('#helpArticle');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) if (re.test(walker.currentNode.nodeValue) && !walker.currentNode.parentElement.closest('h1, h2, nav, code')) texts.push(walker.currentNode);
    for (const node of texts) {
      const span = document.createElement('span');
      span.innerHTML = esc(node.nodeValue).replace(re, '<mark>$1</mark>');
      node.replaceWith(...span.childNodes);
    }
    const key = passage.toLowerCase().slice(0, 60);
    const marks = [...root.querySelectorAll('mark')];
    const first = marks.find(m => (m.closest('li, p, tr, summary')?.textContent || '').replace(/\s+/g, ' ').toLowerCase().includes(key.slice(0, 30))) || marks[0];
    for (let d = first?.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
    first?.scrollIntoView({ block: 'center' });
  }

  // id: a heading ('' the first page). push: the address says where you are, so Back comes back here.
  async function show(id = '', { push = false, found = null } = {}) {
    await load().catch(err => { $('#helpArticle').innerHTML = `<p class="test-result bad">The help couldn't be read: ${esc(err.message)}</p>`; });
    if (!h.topics) return;
    const to = h.ids.get(id);
    h.at = to ? id : '';
    if (!found) { h.query = ''; $('#helpSearch').value = ''; }
    drawTopics();
    if (to) drawTopic(h.topics.find(t => t.id === to.topic), to.mark || to.sub);
    else drawHome();
    if (found) mark(found.query, to?.sub, found.text);
    const hash = `#help${h.at ? `/${h.at}` : ''}`;
    if (push && location.hash !== hash) history.pushState(null, '', hash);
  }

  $('#view-help').addEventListener('click', e => {
    const shot = e.target.closest('[data-shot]');
    if (shot) {
      e.preventDefault();
      $('#helpShotImg').src = `/help/screenshots/${encodeURIComponent(shot.dataset.shot)}`;
      $('#helpShotImg').alt = shot.querySelector('img')?.alt || shot.textContent;
      $('#helpShot').showModal();
      return;
    }
    if (e.target.closest('[data-help-ask]')) return askAssistant();
    const hit = e.target.closest('[data-hit]');
    if (hit) {
      const x = h.hits[Number(hit.dataset.hit)];
      return show(x.sub || x.topic, { push: true, found: { query: h.query, text: x.text } });
    }
    const to = e.target.closest('[data-help]');
    if (to) {
      e.preventDefault();
      show(to.dataset.help, { push: true });
    }
  });
  $('#helpShot').addEventListener('click', e => { if (e.target === e.currentTarget || e.target.tagName === 'IMG') e.currentTarget.close(); });
  let typing;
  $('#helpSearch').addEventListener('input', e => {
    clearTimeout(typing);
    typing = setTimeout(async () => {
      await load().catch(() => {});
      if (!h.topics) return;
      h.query = e.target.value.trim();
      if (!h.query) return show(h.at);
      drawTopics();
      drawResults();
    }, 120);
  });
  return { show };
}
