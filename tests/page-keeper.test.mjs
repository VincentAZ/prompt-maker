import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.sessionStorage ??= { getItem: () => null, setItem() {} };
const { changesOf, putTogether, nameThem } = await import('../public/page-keeper.js');

const page = (id, ...items) => ({ id, items });
const words = pages => pages.map(p => p.items.join('+') || '-').join(' ');
// Two windows start from the same pages; one saved first (theirs), then the other's work is put with it.
const meet = (base, mine, theirs, most) => putTogether(theirs, changesOf(base, mine), most);

test('two windows: different pages, new pages and deleted pages come together', () => {
  const base = [page('a', 1), page('b', 2), page('c', 3)];
  const out = meet(base, [page('a', 1, 'mine'), page('b', 2), page('c', 3), page('n', 'new')], [page('a', 1), page('b', 2, 'theirs'), page('m', 'other')]);
  assert.equal(words(out.pages), '1+mine 2+theirs other new'); // (c was deleted there, and not touched here)
  assert.equal(out.both.length, 0);
  assert.equal(words(meet(base, [page('a', 1)], base).pages), '1', 'deleted here');
});
test('the same page changed in both is kept twice, unless it is the same change', () => {
  const base = [page('a', 1), page('b', 2)];
  const out = meet(base, [page('a', 1, 'mine'), page('b', 2)], [page('a', 1, 'theirs'), page('b', 2)]);
  assert.equal(words(out.pages), '1+theirs 1+mine 2');
  assert.equal(new Set(out.pages.map(p => p.id)).size, 3);
  assert.equal(words(meet(base, [page('a', 9), page('b', 2)], [page('a', 9), page('b', 2)]).pages), '9 2');
});
test('deleting never takes what the other window just changed, and the last page stays', () => {
  const base = [page('a', 1), page('b', 2)];
  assert.equal(words(meet(base, [page('b', 2)], [page('a', 1, 'theirs'), page('b', 2)]).pages), '1+theirs 2');
  assert.equal(words(meet(base, [page('a', 1, 'mine'), page('b', 2)], [page('b', 2)]).pages), '2 1+mine', 'changed here, deleted there: it comes back');
  assert.equal(meet([page('a', 1), page('b', 2)], [page('b', 2)], [page('a', 1)]).pages.length, 1);
});
test('a full book: it says so, and nothing is thrown away', () => {
  const both = meet([page('a', 1)], [page('a', 'mine')], [page('a', 'theirs')], 1);
  assert(both.full);
  assert.equal(words(both.pages), 'theirs');
  assert(meet([page('a', 1)], [page('a', 1), page('b', 2)], [page('a', 1)], 1).full);
  assert(!meet([page('a', 1)], [page('a', 'mine')], [page('a', 1)], 1).full);
});
test('names: every page one of its own, a copy too', () => {
  const shared = { items: [1] }, pages = nameThem([shared, shared, page('a'), page('a')]);
  assert.equal(new Set(pages.map(p => p.id)).size, 4);
  assert.equal(shared.id, undefined, 'the shared page itself is not changed');
  const own = [{ items: [] }], [first] = own;
  assert.equal(nameThem(own, true)[0], first, 'in place');
  assert(first.id);
});
test('the only page may be deleted when another takes its place', () => {
  assert.equal(words(meet([page('a', 1)], [page('b')], [page('a', 1)]).pages), '-');
});
test('no room for all of it: the pages here stay as they are', () => {
  const mine = [page('a', 'mine'), page('b', 'new')], out = putTogether([page('a', 'theirs')], changesOf([page('a', 1)], mine), 2, true);
  assert(out.full);
  assert.deepEqual(mine.map(p => p.id), ['a', 'b']);
  assert(putTogether([page('a', 1)], changesOf([page('a', 1)], [page('a', 'x'.repeat(300))]), 200, false, 200).full, 'also when it is too big');
});
test('a save that got no answer: the page is known as it was sent, too', () => {
  const was = page('a', 1), sent = page('a', 1, 2), changed = [{ page: was, was, sent }];
  assert.equal(words(putTogether([sent], { changed, removed: [] }).pages), '1', 'undone again, whatever the server has');
  assert.equal(words(putTogether([was], { changed, removed: [] }).pages), '1');
});
