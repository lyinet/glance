const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

function entries(n) {
  return Array.from({ length: n }, (_, i) => ({
    word: 'word-' + String(i).padStart(3, '0'), gloss: 'meaning', definition: 'Test',
    encounters: i + 1, last_seen: n - i, due: 0, stage: i % 9,
    sightings: [], tags: ['tag-' + (i % 2)], starred: i % 2 === 0, archived: i % 5 === 0,
  }));
}

async function openBook(data, ui_lang, handlers = {}) {
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => structuredClone(data), history_list: () => ({ revision: 0, entries: [] }), ...handlers,
  });
  await app.emit('open-lexicon');
  return app;
}

const words = items => items.map(item => item.dataset.word);
const names = entries => entries.map(e => e.word);
const multiPageKeys = 'PageUp PageDown Meta+Home Control+Home Meta+End Control+End';

test('wordbook pages show all matches in order and localize navigation', async () => {
  const data = entries(81);
  for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    const { id, document } = await openBook(data, locale);
    const list = id('lex-list'), prev = id('lex-prev'), next = id('lex-next');
    assert.equal(id('lex-pages').hidden, false);
    assert.equal(prev.textContent, messages.prevPage[i]);
    assert.equal(next.textContent, messages.nextPage[i]);
    assert.equal(prev.disabled, true);
    assert.equal(next.disabled, false);
    assert.equal(id('lex-range').textContent, messages.wordRange[i]
      .replace('{first}', 1).replace('{last}', 40).replace('{total}', 81));
    const seen = words(list.children);
    list.scrollTop = 500;
    next.onclick();
    assert.equal(list.scrollTop, 0);
    seen.push(...words(list.children));
    next.onclick();
    assert.equal(next.disabled, true);
    assert.equal(prev.disabled, false);
    seen.push(...words(list.children));
    assert.deepEqual(seen, names(data));
    prev.onclick();
    assert.deepEqual(words(list.children), names(data.slice(40, 80)));
    const [book, history] = document.querySelectorAll('.seg button');
    await history.onclick();
    assert.equal(id('lex-pages').hidden, true);
    assert.equal(list.children.length, 0);
    await book.onclick();
    assert.deepEqual(words(list.children), names(data.slice(0, 40)));
    id('lex-search').value = 'unmatched';
    id('lex-search').oninput();
    assert.equal(id('lex-pages').hidden, true);
    assert.equal(id('lex-stats').textContent, messages.noMatches[i]);
    assert.equal(id('lex-empty').hidden, true);
  }
});

test('sort, query, tag and due filters run before paging, with empty and exact page boundaries', async () => {
  const empty = await openBook([]);
  assert.equal(empty.id('lex-empty').hidden, false);
  assert.equal(empty.id('lex-pages').hidden, true);
  const data = entries(80);
  const { id, document } = await openBook(data);
  const list = id('lex-list');
  id('lex-next').onclick();
  assert.equal(id('lex-next').disabled, true);
  id('lex-sort').value = 'frequent';
  id('lex-sort').onchange();
  const sorted = [...data].reverse();
  assert.deepEqual(words(list.children), names(sorted.slice(0, 40)));
  id('lex-next').onclick();
  id('lex-search').value = 'word-079';
  id('lex-search').oninput();
  assert.deepEqual(words(list.children), ['word-079']);
  id('lex-search').value = '';
  id('lex-search').oninput();
  list.firstElementChild.querySelector('.tagchip').onclick({ stopPropagation() {} });
  assert.deepEqual(words(list.children), names(sorted.filter(e => e.tags.includes('tag-1'))));
  assert.equal(id('lex-pages').hidden, true);
  id('lex-tag').value = '';
  id('lex-tag').onchange();
  id('lex-next').onclick();
  document.querySelectorAll('#lex-filters .fpill').find(b => b.dataset.filter === 'due').onclick();
  const due = sorted.filter(e => !e.archived && e.stage < 8);
  assert.deepEqual(words(list.children), names(due.slice(0, 40)));
  id('lex-next').onclick();
  assert.deepEqual(words(list.children), names(due.slice(40)));
});

test('wordbook keyboard navigation crosses pages, wraps and retains focus', async () => {
  const { id, document, keydown } = await openBook(entries(41));
  const list = id('lex-list');
  list.lastElementChild.firstElementChild.focus();
  for (const [key, index] of [['ArrowDown', 40], ['ArrowDown', 0], ['ArrowUp', 40], ['ArrowUp', 39]]) {
    keydown(key);
    assert.equal(document.activeElement.closest('.lex-item').dataset.word, 'word-' + String(index).padStart(3, '0'));
    assert.ok(list.children.includes(document.activeElement.closest('.lex-item')));
  }
  keydown('Enter');
  assert.ok(document.activeElement.closest('.lex-item').classList.contains('open'));
});

test('Page keys cross wordbook edges without wrapping, preserve drafts and follow filtered results', async () => {
  for (const [i, lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    const { id, document, keydown } = await openBook(entries(81), lang);
    const list = id('lex-list'), range = id('lex-range');
    list.clientHeight = 160;
    const singlePageHint = messages.listKeys[i] + ' ' + messages.wordPageKeys[i];
    const hint = [singlePageHint, messages.wordPageEdge[i],
      messages.wordFirstKey[i].replace('{keys}', '⌘Home / Ctrl+Home'),
      messages.wordLastKey[i].replace('{keys}', '⌘End / Ctrl+End')].join(' ');
    function check(index, first, last, total) {
      assert.equal(id('list-keys').textContent, hint);
      assert.equal(list['aria-keyshortcuts'], multiPageKeys);
      assert.equal(range.textContent, messages.wordRange[i].replace('{first}', first)
        .replace('{last}', last).replace('{total}', total));
      assert.equal(list.children.length, last - first + 1);
      const item = list.children[index];
      assert.ok(document.activeElement === item.firstElementChild);
      assert.equal(item.dataset.word, 'word-' + String(first - 1 + index).padStart(3, '0'));
      for (const other of list.children) {
        assert.equal(other.firstElementChild.tabIndex, other === item ? 0 : -1);
      }
    }
    list.lastElementChild.firstElementChild.focus();
    keydown('Enter');
    const note = list.lastElementChild.querySelector('.e-note');
    note.value = 'draft';
    note.oninput();
    keydown('Enter');
    assert.equal(keydown('PageDown'), true);
    check(0, 41, 80, 81);
    assert.equal(keydown('PageUp'), true);
    check(39, 1, 40, 81);
    keydown('Enter');
    assert.equal(list.lastElementChild.querySelector('.e-note').value, 'draft');
    keydown('Enter');
    keydown('PageDown');
    keydown('End');
    keydown('PageDown', { repeat: true });
    check(0, 81, 81, 81);
    const last = list.firstElementChild;
    assert.equal(keydown('PageDown'), true);
    assert.ok(list.firstElementChild === last);
    assert.equal(keydown('PageUp'), true);
    check(39, 41, 80, 81);
    function search(value) {
      id('lex-search').focus();
      id('lex-search').value = value;
      id('lex-search').oninput();
    }
    for (const query of ['word-080', 'absent']) {
      search(query);
      assert.equal(list['aria-keyshortcuts'], undefined);
      assert.equal(id('list-keys').textContent, messages.listKeys[i]);
      list.firstElementChild?.firstElementChild.focus();
      assert.equal(keydown('PageUp'), false);
    }
    search('word-07');
    assert.equal(list.children.length, 10);
    assert.equal(id('list-keys').textContent, singlePageHint);
    assert.equal(list['aria-keyshortcuts'], 'PageUp PageDown');
    list.lastElementChild.firstElementChild.focus();
    assert.equal(keydown('PageDown'), true);
    assert.equal(list.lastElementChild.dataset.word, 'word-079');
    assert.ok(document.activeElement === list.lastElementChild.firstElementChild);
    search('');
    list.firstElementChild.firstElementChild.focus();
    assert.equal(keydown('PageUp'), true);
    check(0, 1, 40, 81);
    await id('tab-history').click();
    assert.equal(list['aria-keyshortcuts'], undefined);
    await id('tab-words').click();
    assert.equal(id('list-keys').textContent, hint);
    assert.equal(list['aria-keyshortcuts'], multiPageKeys);
  }
});

test('modified Home/End skip intermediate pages and keep the current page, drafts and Tab order intact', async () => {
  const { id, document, keydown } = await openBook(entries(121));
  const list = id('lex-list'), range = id('lex-range');
  const meta = { metaKey: true }, ctrl = { ctrlKey: true };
  id('lex-next').click();
  list.children[17].firstElementChild.focus();
  const append = list.append;
  let cards = 0;
  list.append = function (...items) { cards += items.length; append.apply(this, items); };
  function jump(key, flags, count, name, label) {
    cards = 0;
    assert.equal(keydown(key, flags), true);
    assert.equal(cards, count);
    assert.equal(range.textContent, label);
    const item = document.activeElement.closest('.lex-item');
    assert.equal(item.dataset.word, name);
    assert.ok(document.activeElement === item.firstElementChild);
    for (const row of list.children) {
      for (const control of row.stops) assert.equal(control.tabIndex, row === item ? 0 : -1);
    }
  }
  jump('End', meta, 1, 'word-120', '121–121 of 121');
  keydown('Enter');
  const note = list.firstElementChild.querySelector('.e-note');
  note.value = 'draft';
  note.oninput();
  jump('End', { ...meta, repeat: true }, 0, 'word-120', '121–121 of 121');
  assert.ok(list.firstElementChild.querySelector('.e-note') === note);
  jump('Home', ctrl, 40, 'word-000', '1–40 of 121');
  const first = list.firstElementChild;
  keydown('End');
  assert.ok(document.activeElement === list.lastElementChild.firstElementChild);
  jump('Home', meta, 0, 'word-000', '1–40 of 121');
  assert.ok(list.firstElementChild === first);
  jump('End', ctrl, 1, 'word-120', '121–121 of 121');
  keydown('Enter');
  assert.equal(list.firstElementChild.querySelector('.e-note').value, 'draft');
});

test('modified Home/End follow sorted matches and yield once results fit on one page', async () => {
  const { id, document, keydown } = await openBook(entries(160));
  const list = id('lex-list'), ctrl = { ctrlKey: true };
  id('lex-sort').value = 'frequent';
  id('lex-sort').onchange();
  id('lex-tag').value = 'tag-1';
  id('lex-tag').onchange();
  list.children[4].firstElementChild.focus();
  assert.equal(keydown('End', ctrl), true);
  assert.equal(document.activeElement.closest('.lex-item').dataset.word, 'word-001');
  assert.equal(id('lex-range').textContent, '41–80 of 80');
  assert.equal(keydown('Home', ctrl), true);
  assert.equal(document.activeElement.closest('.lex-item').dataset.word, 'word-159');
  const search = id('lex-search');
  search.focus();
  search.value = 'word-1';
  search.oninput();
  assert.equal(list.children.length, 30);
  assert.equal(list['aria-keyshortcuts'], 'PageUp PageDown');
  assert.equal(id('list-keys').textContent, messages.listKeys[0] + ' ' + messages.wordPageKeys[0]);
  list.firstElementChild.firstElementChild.focus();
  assert.equal(keydown('End', ctrl), false);
});

test('editing reopens on the right page, deleting the final row clamps the page', async () => {
  const data = entries(41);
  const deleted = [];
  const { id } = await openBook(data, 'en', {
    lexicon_update: args => ({ ...data[40], ...args }),
    lexicon_delete: ({ word }) => deleted.push(word),
  });
  id('lex-next').onclick();
  const list = id('lex-list');
  assert.equal(list.firstElementChild.querySelector('.edit'), undefined);
  list.firstElementChild.click();
  const note = list.firstElementChild.querySelector('.e-note');
  note.value = 'New note';
  note.oninput();
  id('lex-prev').onclick();
  id('lex-next').onclick();
  list.firstElementChild.click();
  assert.equal(list.firstElementChild.querySelector('.e-note').value, 'New note');
  list.firstElementChild.click();
  list.firstElementChild.click();
  assert.equal(list.firstElementChild.querySelectorAll('.edit').length, 1);
  await list.firstElementChild.querySelector('.e-save').onclick();
  assert.ok(list.firstElementChild.classList.contains('open'));
  assert.equal(list.firstElementChild.querySelector('.e-note').value, 'New note');
  await list.firstElementChild.querySelector('.e-del').onclick();
  assert.deepEqual(deleted, ['word-040']);
  assert.deepEqual(words(list.children), names(data.slice(0, 40)));
  assert.equal(id('lex-pages').hidden, true);
});

test('20k wordbook builds only the first page and defers examples and editors', async () => {
  const data = entries(20_000);
  const first = data[0];
  first.sightings = [1, 2].map(ts => ({ sentence: 'Example word-000', app: 'Reader', ts }));
  const { id } = await openBook(data, 'en', { lexicon_list: () => data });
  const list = id('lex-list');
  assert.equal(list.children.length, 40);
  assert.equal(list.querySelectorAll('.edit').length, 0);
  assert.equal(list.querySelectorAll('.def').length, 0);
  assert.equal(list.querySelectorAll('.sightings').length, 0);
  assert.equal(id('lex-range').textContent, '1–40 of 20000');
  const card = list.firstElementChild;
  assert.ok(card.querySelector('.ctx').textContent.includes('Example word-000'));
  card.click();
  assert.equal(card.querySelector('.def').textContent, first.definition);
  assert.equal(card.querySelector('.sightings').children.length, 2);
  assert.equal(list.querySelectorAll('.edit').length, 1);
  id('lex-search').value = 'word-19999';
  id('lex-search').oninput();
  assert.deepEqual(words(list.children), ['word-19999']);
});

test('star and archive toggles update filtered pages and the archive chip', async () => {
  const data = entries(81);
  const { id, document } = await openBook(data, 'en', {
    lexicon_toggle_star: () => ({ starred: false }),
    lexicon_toggle_archive: ({ word }) => {
      const e = data.find(x => x.word === word);
      e.archived = !e.archived;
      return { archived: e.archived };
    },
  });
  const list = id('lex-list');
  const filter = value => document.querySelectorAll('#lex-filters .fpill')
    .find(b => b.dataset.filter === value).onclick();
  filter('starred');
  id('lex-next').onclick();
  list.firstElementChild.click();
  await list.firstElementChild.querySelector('.e-star').onclick();
  assert.equal(id('lex-pages').hidden, true);
  assert.equal(list.children.length, 40);
  filter('all');
  const card = list.firstElementChild;
  card.click();
  await card.querySelector('.e-arch').onclick();
  assert.equal(card.querySelector('.arch'), undefined);
  await card.querySelector('.e-arch').onclick();
  assert.equal(card.querySelector('.arch').textContent, messages.archived[0]);
  filter('due');
  const before = list.firstElementChild;
  before.click();
  await before.querySelector('.e-arch').onclick();
  assert.ok(!words(list.children).includes(before.dataset.word));
});
