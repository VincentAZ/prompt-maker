// The Properties control Pose and 3D scene share, in the manner of Unity's Inspector: a row of number boxes you can
// type in, do sums in, or drag sideways. It knows nothing about people or objects: a page says what to show and is
// told what the user asked for.
//
//   const props = inspector(host);
//   props.show([{ id, title, rows: [{ id, label, title, fields: [{ axis, name, value, reset, min, max, step, unit, digits, bar }] }] }], onEdit, onNote);
//
// show() is called as often as the page likes (every frame of a drag): it changes the boxes in place, and builds them
// again only when the rows themselves differ. value null means the picked things differ: the box shows a dash.
//   axis: 'x' | 'y' | 'z' (its colour and letter) or none. bar: true fills the box up to where the value is between min and max.
//
// onEdit({ section, row, index, phase, value, by, times }):
//   phase 'live' while dragging, 'done' once it is settled (one Undo), 'cancel' for Escape: put back what was there.
//   Exactly one of value (set it to this), by (add this) and times (multiply by this) is a number, the others are
//   null; by and times count from where the drag began, so several picked things keep their differences.
//   A reset or a paste of a whole row or section comes as { section, phase: 'done', set: [{ row, index, value }] }.
const AXIS = { x: 'X', y: 'Y', z: 'Z' };
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));

// A sum as people type it: 45+15, (3-1)*2, 1/3, 1,5. '+=5', '-=5', '*=2' and '/=2' work from what is there now.
// Returns { value }, { by }, { times } or null when it is not a sum. (Never eval: this only knows numbers.)
export function sum(text) {
  let s = String(text).trim().replace(/(\d),(\d)/g, '$1.$2').replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-').replace(/\s*(°|%|cm|m)$/i, '');
  const from = /^([-+*/])=/.exec(s)?.[1];
  if (from) s = s.slice(2);
  let i = 0;
  const space = () => { while (s[i] === ' ') i++; };
  const eat = c => { space(); if (s[i] !== c) return false; i++; return true; };
  function one(depth) {
    if (depth > 20) return NaN;
    if (eat('-')) return -one(depth + 1);
    if (eat('+')) return one(depth + 1);
    if (eat('(')) { const n = add(depth + 1); return eat(')') ? n : NaN; }
    space();
    const found = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i, i + 40));
    if (!found) return NaN;
    i += found[0].length;
    return Number(found[0]);
  }
  function multiply(depth) {
    let n = one(depth);
    for (;;) { if (eat('*')) n *= one(depth); else if (eat('/')) n /= one(depth); else return n; }
  }
  function add(depth) {
    let n = multiply(depth);
    for (;;) { if (eat('+')) n += multiply(depth); else if (eat('-')) n -= multiply(depth); else return n; }
  }
  const n = add(0);
  space();
  if (i < s.length || !Number.isFinite(n)) return null;
  if (from === '+') return { by: n };
  if (from === '-') return { by: -n };
  if (from === '*') return { times: n };
  if (from === '/') return n ? { times: 1 / n } : null;
  return { value: n };
}

let copied = null; // { section, values: { row: [n, …] } }: Copy and Paste between things, and between the two tabs

export function inspector(host) {
  host.classList.add('insp');
  let building = false, sections = [], edit = () => {}, note = () => {}, built = '', drag = null;
  const boxes = new Map(); // 'section|row|index' -> { box, input, field }
  const places = f => f.digits ?? (f.step >= 1 ? 0 : f.step >= .1 ? 1 : 2);
  const write = (n, f) => (n === null ? '–' : `${Number(n.toFixed(places(f))) + 0}`);
  const within = (n, f) => clamp(n, f.min ?? -Infinity, f.max ?? Infinity);
  const at = (section, row, index) => sections.find(s => s.id === section)?.rows.find(r => r.id === row)?.fields[index];
  const rowOf = id => { const [section, row] = id.split('|'); return { section, row }; };
  const same = (a, b, f) => a !== null && Math.abs(a - b) < .5 * 10 ** -places(f);
  const tell = (id, index, phase, what) => edit({ ...rowOf(id), index, phase, value: null, by: null, times: null, ...what });

  function show(next, onEdit, onNote) {
    sections = next;
    edit = onEdit;
    note = onNote || note;
    const shape = JSON.stringify(next.map(s => [s.id, s.title, s.rows.map(r => [r.id, r.label, r.fields.map(f => [f.axis, f.name, f.unit, !!f.bar, f.reset !== undefined])])]));
    if (shape !== built) { drag = null; building = true; build(); building = false; built = shape; }
    for (const [id, { box, input }] of boxes) {
      const cut = id.lastIndexOf('|'), { section, row } = rowOf(id), field = at(section, row, Number(id.slice(cut + 1)));
      if (document.activeElement !== input || input.readOnly) input.value = write(field.value, field);
      input.setAttribute('aria-valuenow', field.value ?? '');
      if (field.value === null) input.setAttribute('aria-valuetext', 'different values'); else input.setAttribute('aria-valuetext', `${write(field.value, field)}${field.unit || ''}`);
      if (field.min !== undefined) input.setAttribute('aria-valuemin', field.min);
      if (field.max !== undefined) input.setAttribute('aria-valuemax', field.max);
      box.style.setProperty('--at', field.bar && field.value !== null ? `${clamp((field.value - field.min) / (field.max - field.min), 0, 1) * 100}%` : '0%');
    }
    for (const button of host.querySelectorAll('[data-insp-reset]')) {
      const { section, row } = rowOf(button.dataset.inspReset);
      const fields = sections.find(s => s.id === section).rows.find(r => r.id === row).fields;
      button.disabled = fields.every(f => f.reset === undefined || same(f.value, f.reset, f)); // (it keeps its place, so nothing jumps)
    }
    for (const button of host.querySelectorAll('[data-insp-paste]')) button.disabled = copied?.section !== button.dataset.inspPaste;
  }

  function build() {
    boxes.clear();
    host.replaceChildren(...sections.map(section => {
      const block = document.createElement('section');
      block.setAttribute('aria-label', section.title);
      block.innerHTML = `<header><h3></h3><button type="button" data-insp-copy title="Copy these numbers">Copy</button><button type="button" data-insp-paste title="Paste the numbers you copied">Paste</button></header>`;
      block.querySelector('h3').textContent = section.title;
      block.querySelector('[data-insp-copy]').dataset.inspCopy = block.querySelector('[data-insp-paste]').dataset.inspPaste = section.id;
      for (const row of section.rows) {
        const line = document.createElement('div'), name = document.createElement('span'), id = `${section.id}|${row.id}`;
        line.className = 'insp-row';
        name.className = 'insp-label';
        name.textContent = row.label;
        name.title = row.title || (row.fields.length === 1 ? 'Drag left or right to change it' : row.label);
        if (row.fields.length === 1) name.dataset.scrub = `${id}|0`;
        const cells = document.createElement('div');
        cells.className = 'insp-fields';
        row.fields.forEach((field, index) => {
          const box = document.createElement('span'), input = document.createElement('input');
          box.className = 'insp-box';
          if (field.axis) {
            box.dataset.axis = field.axis;
            const letter = document.createElement('b');
            letter.textContent = AXIS[field.axis];
            letter.title = `${field.name || row.label}: drag left or right to change it`;
            letter.dataset.scrub = `${id}|${index}`;
            box.append(letter);
          }
          Object.assign(input, { type: 'text', inputMode: 'text', autocomplete: 'off', spellcheck: false });
          input.setAttribute('role', 'spinbutton');
          input.setAttribute('aria-label', field.name || [row.label, AXIS[field.axis]].filter(Boolean).join(' '));
          input.title = field.unit ? `In ${{ '°': 'degrees', '%': 'percent', cm: 'centimetres', m: 'metres' }[field.unit.trim()] || field.unit.trim()}. Sums work too: 45+15` : 'Sums work too: 45+15';
          input.dataset.inspField = `${id}|${index}`;
          box.append(input);
          if (field.unit) { const unit = document.createElement('i'); unit.textContent = field.unit.trim(); box.append(unit); }
          if (field.bar) box.classList.add('insp-bar');
          boxes.set(`${id}|${index}`, { box, input });
          cells.append(box);
        });
        const reset = document.createElement('button');
        Object.assign(reset, { type: 'button', textContent: '↺', title: 'Put this back to its usual value' });
        reset.setAttribute('aria-label', `Reset ${row.label}`);
        reset.dataset.inspReset = id;
        if (row.fields.every(f => f.reset === undefined)) reset.style.visibility = 'hidden';
        line.append(name, cells, reset);
        block.append(line);
      }
      return block;
    }));
  }

  // ---------- typing ----------
  const split = id => { const cut = id.lastIndexOf('|'); return [id.slice(0, cut), Number(id.slice(cut + 1))]; };
  const fieldOf = id => { const [row, index] = split(id), r = rowOf(row); return at(r.section, r.row, index); };
  function typed(input) {
    if (building) return; // (its row is on its way out)
    const id = input.dataset.inspField, field = fieldOf(id), [row, index] = split(id);
    if (input.value === write(field.value, field)) return;
    const asked = sum(input.value);
    if (!asked) { note(`“${input.value.slice(0, 20)}” is not a number. Sums like 45+15 work too.`); input.value = write(field.value, field); return; }
    if (asked.value !== undefined) {
      const value = within(asked.value, field);
      if (value !== asked.value) note(`${field.name || 'This'} goes from ${field.min} to ${field.max}.`);
      tell(row, index, 'done', { value });
    } else tell(row, index, 'done', asked);
    const now = fieldOf(id);
    if (now) input.value = write(now.value, now);
  }
  host.addEventListener('focusin', e => { if (e.target.dataset.inspField) e.target.select(); });
  host.addEventListener('focusout', e => { if (e.target.dataset.inspField) typed(e.target); });
  host.addEventListener('keydown', e => {
    const input = e.target;
    if (!input.dataset.inspField) return;
    const field = fieldOf(input.dataset.inspField), [row, index] = split(input.dataset.inspField);
    if (e.key === 'Enter') { typed(input); input.select(); }
    else if (e.key === 'Escape') { input.value = write(field.value, field); input.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      typed(input);
      tell(row, index, 'done', { by: (e.key === 'ArrowUp' ? 1 : -1) * field.step * (e.shiftKey ? 10 : 1) });
      const now = fieldOf(input.dataset.inspField);
      if (now) { input.value = write(now.value, now); input.select(); }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });

  // ---------- dragging a label or a letter ----------
  host.addEventListener('pointerdown', e => {
    const handle = e.target.closest('[data-scrub]');
    if (!handle || drag || e.button !== 0 || !e.isPrimary) return;
    document.activeElement?.blur?.(); // what was being typed is settled first
    const [row, index] = split(handle.dataset.scrub);
    drag = { id: e.pointerId, row, index, x: e.clientX, by: 0, moved: false, start: fieldOf(handle.dataset.scrub).value };
    handle.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  host.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 3) return;
    drag.moved = true;
    drag.x = e.clientX;
    const { section, row } = rowOf(drag.row), field = at(section, row, drag.index);
    drag.by += dx * field.step / 2 * (e.shiftKey ? 10 : e.ctrlKey || e.metaKey ? .1 : 1);
    if (drag.start !== null) drag.by = within(drag.start + drag.by, field) - drag.start; // turning back at an end answers at once
    tell(drag.row, drag.index, 'live', { by: steady(drag, field) });
  });
  const steady = (d, f) => { const unit = 10 ** -places(f); return d.start === null ? Math.round(d.by / unit) * unit : Math.round((d.start + d.by) / unit) * unit - d.start; };
  function end(e, phase) {
    if (drag?.id !== e.pointerId) return;
    const done = drag, { section, row } = rowOf(done.row), field = at(section, row, done.index);
    drag = null;
    if (done.moved) tell(done.row, done.index, phase, { by: phase === 'done' ? steady(done, field) : 0 });
    else host.querySelector(`[data-insp-field="${done.row}|${done.index}"]`)?.focus(); // a click on the label: type
  }
  host.addEventListener('pointerup', e => end(e, 'done'));
  host.addEventListener('pointercancel', e => end(e, 'cancel'));
  host.addEventListener('lostpointercapture', e => end(e, 'cancel'));
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !drag) return;
    const done = drag;
    drag = null;
    if (done.moved) tell(done.row, done.index, 'cancel', { by: 0 });
    e.preventDefault();
    e.stopPropagation();
  }, true);

  // ---------- reset, copy, paste ----------
  host.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    const { inspReset, inspCopy, inspPaste } = button.dataset;
    if (inspReset) {
      const { section, row } = rowOf(inspReset);
      const set = sections.find(s => s.id === section).rows.find(r => r.id === row).fields.flatMap((f, index) => (f.reset === undefined ? [] : [{ row, index, value: f.reset }]));
      edit({ section, phase: 'done', set });
    } else if (inspCopy) {
      copied = { section: inspCopy, values: Object.fromEntries(sections.find(s => s.id === inspCopy).rows.map(r => [r.id, r.fields.map(f => f.value)])) };
      for (const paste of host.querySelectorAll('[data-insp-paste]')) paste.disabled = copied.section !== paste.dataset.inspPaste;
      note('Copied. Pick something else, then choose Paste.');
    } else if (inspPaste && copied?.section === inspPaste) {
      const set = sections.find(s => s.id === inspPaste).rows.flatMap(r => r.fields.flatMap((f, index) => {
        const value = copied.values[r.id]?.[index];
        return Number.isFinite(value) ? [{ row: r.id, index, value: within(value, f) }] : [];
      }));
      if (set.length) edit({ section: inspPaste, phase: 'done', set });
    }
  });
  return { show, get busy() { return Boolean(drag?.moved); } };
}
// What an edit asks for, worked out for one thing whose number was `start` when the edit began.
export const answer = (edit, start, { min = -Infinity, max = Infinity } = {}) => clamp(edit.value ?? (edit.times === null ? start + edit.by : start * edit.times), min, max);
