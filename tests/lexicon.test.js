const { test } = require('node:test');
const assert = require('node:assert/strict');
const { read, start } = require('./ui-harness.js');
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

test('tag grouping shows alphabetical groups, syncs search and copies the visible order', async () => {
  const data = [
    { word: 'zebra', gloss: 'animal', definition: '', encounters: 1, last_seen: 4, due: 0, stage: 0, sightings: [], tags: ['animals', 'all'], starred: false, archived: false },
    { word: 'apple', gloss: 'fruit', definition: '', encounters: 2, last_seen: 3, due: 0, stage: 0, sightings: [], tags: ['all'], starred: false, archived: false },
    { word: 'blank', gloss: 'empty', definition: '', encounters: 3, last_seen: 2, due: 0, stage: 0, sightings: [], tags: [], starred: false, archived: false },
    { word: 'multi', gloss: 'several', definition: '', encounters: 4, last_seen: 1, due: 0, stage: 0, sightings: [], tags: ['all', 'animals'], starred: false, archived: false },
  ];
  let copied = '';
  const { id } = await openBook(data, 'en', {
    copy: ({ text }) => { copied = text; },
  });
  const list = id('lex-list');
  id('lex-group').click();
  assert.equal(id('lex-sort').disabled, true);
  assert.deepEqual([...list.querySelectorAll('.lex-group-title')].map(node => node.textContent), [
    'Tag #all · 3', 'Tag #animals · 2', 'No tags · 1',
  ]);
  assert.deepEqual([...list.querySelectorAll('.lex-item')].map(item => item.dataset.word), [
    'apple', 'multi', 'zebra', 'multi', 'zebra', 'blank',
  ]);
  id('lex-search').value = 'multi';
  id('lex-search').oninput();
  assert.deepEqual([...list.querySelectorAll('.lex-group-title')].map(node => node.textContent), [
    'Tag #all · 1', 'Tag #animals · 1',
  ]);
  assert.deepEqual([...list.querySelectorAll('.lex-item')].map(item => item.dataset.word), ['multi', 'multi']);
  id('lex-search').value = '';
  id('lex-search').oninput();
  await id('lex-copy').onclick();
  assert.match(copied, /^## Tag \\#all · 3/);
  assert.ok(copied.indexOf('**apple**') < copied.indexOf('**multi**'));
  assert.ok(copied.indexOf('**zebra**') < copied.indexOf('## Tag \\#animals'));
  assert.ok(copied.indexOf('## No tags') > copied.indexOf('**zebra**'));
  assert.equal(id('lex-copy').textContent, 'Copied');
});

test('tag headings label nested word lists and keyboard navigation skips group boundaries', async () => {
  const data = entries(3);
  data[2].tags = [];
  const { id, document, keydown } = await openBook(data);
  const list = id('lex-list');
  id('lex-group').click();
  assert.equal(list.role, 'list');
  assert.equal(list.children.length, 3);
  const ids = new Set();
  for (const group of list.children) {
    assert.equal(group.role, 'listitem');
    const heading = group.querySelector('.lex-group-title');
    assert.equal(heading.tagName, 'H3');
    assert.ok(heading.id && !ids.has(heading.id));
    ids.add(heading.id);
    const rows = heading.nextElementSibling;
    assert.equal(rows.role, 'list');
    assert.equal(rows['aria-labelledby'], heading.id);
    assert.equal(rows.children.length, 1);
    assert.equal(rows.firstElementChild.role, 'listitem');
    assert.ok(rows.firstElementChild.classList.contains('lex-item'));
  }
  const cards = list.querySelectorAll('.lex-item');
  cards[0].firstElementChild.focus();
  for (const [key, index] of [['ArrowDown', 1], ['End', 2], ['ArrowDown', 0], ['ArrowUp', 2], ['Home', 0]]) {
    assert.ok(keydown(key));
    assert.equal(document.activeElement, cards[index].firstElementChild);
  }
  id('lex-group').click();
  assert.ok(list.children.every(row => row.role === 'listitem' && row.classList.contains('lex-item')));
});

test('tag headings reset the default h3 margins', () => {
  const rule = read('style.css').match(/\.lex-group-title\s*\{([^}]*)\}/);
  assert.match(rule?.[1] ?? '', /\bmargin:\s*0\s*(?:;|$)/);
});

test('saving a multi-tag word reopens only its edited occurrence, falling back when that tag is removed', async () => {
  const data = entries(1);
  data[0].tags = ['beta', 'alpha'];
  const { id, document } = await openBook(data, 'en', {
    lexicon_update: args => ({ ...data[0], ...args }),
  });
  const list = id('lex-list');
  id('lex-group').click();
  const second = list.querySelectorAll('.lex-item')[1];
  second.firstElementChild.click();
  const note = second.querySelector('.e-note');
  note.value = 'Edited in beta';
  note.oninput();
  await second.querySelector('.e-save').onclick();

  function checkEditor(index) {
    const cards = list.querySelectorAll('.lex-item');
    assert.equal(cards.length, 2);
    assert.equal(list.querySelectorAll('.edit').length, 1);
    assert.equal(list.querySelectorAll('.open').length, 1);
    assert.equal(cards[index].firstElementChild['aria-expanded'], 'true');
    assert.equal(cards[1 - index].firstElementChild['aria-expanded'], 'false');
    assert.equal(document.activeElement, cards[index].firstElementChild);
    assert.equal(cards[index].querySelector('.e-note').value, 'Edited in beta');
    return cards[index];
  }
  const edited = checkEditor(1);
  const tags = edited.querySelector('.e-tags');
  tags.value = 'gamma, alpha';
  tags.oninput();
  await edited.querySelector('.e-save').onclick();
  checkEditor(0);
});

test('only the latest Markdown copy timer can clear success or failure feedback', async () => {
  for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    let fail = false;
    const { id, window } = await openBook(entries(1), locale, {
      copy: () => { if (fail) throw new Error('clipboard unavailable'); },
    });
    const timers = [];
    window.setTimeout = callback => timers.push(callback);
    const copy = id('lex-copy');
    const check = key => {
      assert.equal(copy.dataset.i18n, key);
      assert.equal(copy.textContent, messages[key][i]);
      assert.equal(copy.classList.contains('done'), key === 'copied');
    };
    await copy.click();
    check('copied');
    for (const outcome of [false, true, true, false]) {
      fail = outcome;
      await copy.click();
      timers.shift()();
      check(fail ? 'copyFailed' : 'copied');
    }
    timers.shift()();
    check('statsCopyMarkdown');
  }
});

test('late Markdown copy replies cannot overwrite the latest result or schedule a reset', async () => {
  const requests = [], timers = [];
  const { id, window } = await openBook(entries(1), 'en', {
    copy: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
  });
  window.setTimeout = callback => timers.push(callback);
  id('lex-group').click();
  const copy = id('lex-copy');
  for (const success of [true, false]) {
    const first = copy.click(), latest = copy.click();
    const [older, newer] = requests.splice(0);
    assert.equal(copy.dataset.i18n, 'statsCopyMarkdown');
    assert.equal(copy.classList.contains('done'), false);
    if (success) newer.resolve();
    else newer.reject(new Error('latest failed'));
    await latest;
    if (success) older.reject(new Error('older failed'));
    else older.resolve();
    await first;
    assert.equal(copy.dataset.i18n, success ? 'copied' : 'copyFailed');
    assert.equal(copy.classList.contains('done'), success);
    assert.equal(timers.length, 1);
    timers.shift()();
    assert.equal(copy.dataset.i18n, 'statsCopyMarkdown');
  }
});

test('Markdown feedback expires with the wordbook results, layout, tab or view', async () => {
  const requests = [], timers = [];
  const { id, window } = await openBook(entries(2), 'en', {
    copy: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
  });
  window.setTimeout = callback => timers.push(callback);
  const copy = id('lex-copy'), search = id('lex-search');
  const reset = () => {
    assert.equal(copy.dataset.i18n, 'statsCopyMarkdown');
    assert.equal(copy.textContent, messages.statsCopyMarkdown[0]);
    assert.equal(copy.classList.contains('done'), false);
  };
  const query = value => { search.value = value; search.oninput(); };
  id('lex-group').click();
  for (const change of [
    () => query('absent'),
    () => id('lex-group').click(),
    async () => { await id('tab-history').click(); await id('tab-words').click(); },
    async () => { id('btn-book').click(); await id('btn-book').click(); },
  ]) {
    const pending = copy.click();
    await change();
    requests.shift().resolve();
    await pending;
    reset();
    assert.equal(timers.length, 0);
    if (search.value) {
      assert.equal(copy.disabled, true);
      await copy.click();
      assert.equal(requests.length, 0);
      query('');
    }
  }
  const first = copy.click();
  requests.shift().resolve();
  await first;
  query('word-001');
  reset();
  const latest = copy.click();
  requests.shift().reject(new Error('clipboard unavailable'));
  await latest;
  timers.shift()();
  assert.equal(copy.dataset.i18n, 'copyFailed');
  query('absent');
  reset();
  assert.equal(copy.disabled, true);
});

test('one editor follows a word between tag groups without splitting drafts or closing other words', async () => {
  const data = entries(2);
  data[0].tags = ['alpha', 'beta'];
  const { id } = await openBook(data);
  id('lex-group').click();
  const list = id('lex-list');
  const [first, second, other] = list.querySelectorAll('.lex-item');
  other.firstElementChild.click();
  first.firstElementChild.click();
  const fields = ['.e-gloss', '.e-note', '.e-tags'];
  for (const selector of fields) {
    const input = first.querySelector(selector);
    input.value = 'draft ' + selector;
    input.oninput();
  }
  second.firstElementChild.click();
  assert.equal(list.querySelectorAll('.edit').length, 2);
  assert.equal(list.querySelectorAll('.open').length, 2);
  assert.equal(first.firstElementChild['aria-expanded'], 'false');
  assert.equal(second.firstElementChild['aria-expanded'], 'true');
  assert.ok(other.classList.contains('open'));
  for (const selector of fields) assert.equal(second.querySelector(selector).value, 'draft ' + selector);
  const note = second.querySelector('.e-note');
  note.value = 'second draft';
  note.oninput();
  second.firstElementChild.click();
  first.firstElementChild.click();
  assert.equal(first.querySelector('.e-note').value, 'second draft');
  for (const selector of ['.edit', '.def', '.sightings']) {
    assert.equal(list.querySelectorAll(selector).length, 2);
  }
});

test('star and archive changes reach every occurrence across editor moves and delayed saves', async () => {
  const data = entries(1);
  data[0].tags = ['alpha', 'beta'];
  let finishStar, finishSave, archived = data[0].archived;
  const { id } = await openBook(data, 'en', {
    lexicon_update: args => new Promise(resolve => {
      finishSave = () => resolve({ ...data[0], ...args });
    }),
    lexicon_toggle_star: () => new Promise(resolve => { finishStar = resolve; }),
    lexicon_toggle_archive: () => {
      archived = !archived;
      return { archived };
    },
  });
  id('lex-group').click();
  const list = id('lex-list');
  const [first, second] = list.querySelectorAll('.lex-item');
  first.firstElementChild.click();
  async function toggleBoth(enabled, destination) {
    await id('lex-copy').click();
    const pending = list.querySelector('.e-star').onclick();
    destination.firstElementChild.click();
    finishStar({ starred: enabled });
    await pending;
    assert.equal(id('lex-copy').dataset.i18n, 'statsCopyMarkdown');
    await list.querySelector('.e-arch').onclick();
  }
  function checkFlags(enabled) {
    const cards = list.querySelectorAll('.lex-item');
    assert.equal(cards.length, 2);
    for (const card of cards) {
      assert.equal(card.querySelector('.star').textContent, enabled ? '★' : '');
      assert.equal(card.querySelector('.star').classList.contains('on'), enabled);
      assert.equal(card.classList.contains('archived'), enabled);
      assert.equal(card.querySelectorAll('.arch').length, enabled ? 1 : 0);
    }
    assert.equal(list.querySelector('.e-star').textContent, messages[enabled ? 'unstar' : 'star'][0]);
    assert.equal(list.querySelector('.e-arch').textContent, messages[enabled ? 'unarchive' : 'archive'][0]);
  }
  await toggleBoth(false, second);
  checkFlags(false);
  const saving = list.querySelector('.e-save').onclick();
  await toggleBoth(true, first);
  checkFlags(true);
  finishSave();
  await saving;
  checkFlags(true);
  assert.ok(list.querySelector('.lex-item').classList.contains('open'));
});

test('older saves cannot roll back a newer edit, close its editor or report a stale error', async () => {
  const data = entries(1), saves = [];
  data[0].tags = ['alpha', 'beta'];
  const { id, document } = await openBook(data, 'en', {
    lexicon_update: args => new Promise((resolve, reject) => {
      saves.push({ finish: () => resolve({ ...data[0], ...args }), reject });
    }),
  });
  const list = id('lex-list');
  id('lex-group').click();
  list.querySelectorAll('.lex-item')[1].firstElementChild.click();
  const save = text => {
    for (const selector of ['.e-note', '.e-gloss']) {
      const input = list.querySelector(selector);
      input.value = text;
      input.oninput();
    }
    return list.querySelector('.e-save').onclick();
  };
  const failed = save('stale'), old = save('old'), latest = save('new');
  saves[2].finish();
  await latest;
  const stats = id('lex-stats').textContent;
  saves[1].finish();
  await old;
  saves[0].reject(new Error('stale save'));
  await failed;
  assert.deepEqual(list.querySelectorAll('.gloss').map(node => node.textContent), ['new', 'new']);
  assert.equal(list.querySelectorAll('.edit').length, 1);
  assert.equal(list.querySelector('.e-note').value, 'new');
  assert.equal(id('lex-stats').textContent, stats);
  assert.equal(document.activeElement, list.querySelectorAll('.lex-item')[1].firstElementChild);
});

test('deleting the final word returns focus to search and clears Markdown feedback', async () => {
  for (const grouped of [true, false]) {
    const data = entries(1);
    data[0].tags = ['alpha', 'beta'];
    const { id, document } = await openBook(data);
    if (grouped) id('lex-group').click();
    await id('lex-copy').click();
    const card = id('lex-list').querySelectorAll('.lex-item').at(-1);
    card.firstElementChild.click();
    const del = card.querySelector('.e-del');
    del.focus();
    await del.onclick();
    assert.ok(document.activeElement === id('lex-search'));
    assert.equal(id('lex-list').children.length, 0);
    assert.equal(id('lex-empty').hidden, false);
    assert.equal(id('lex-copy').disabled, true);
    assert.equal(id('lex-copy').dataset.i18n, 'statsCopyMarkdown');
  }
});

test('flat Markdown includes all matching pages in sort order and says so in every language', async () => {
  const data = entries(82);
  for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    let copied;
    const { id } = await openBook(data, locale, { copy: ({ text }) => { copied = text; } });
    id('lex-sort').value = 'frequent';
    id('lex-sort').onchange();
    id('lex-tag').value = 'tag-1';
    id('lex-tag').onchange();
    id('lex-next').click();
    assert.equal(id('lex-list').children.length, 1);
    await id('lex-copy').click();
    const expected = names(data.filter(e => e.tags.includes('tag-1')).reverse());
    assert.deepEqual([...copied.matchAll(/^- \*\*word\\-(\d+)\*\*/gm)].map(m => 'word-' + m[1]), expected);
    assert.match(id('lex-copy').title, [/all pages/i, /所有页/, /所有頁/][i]);
  }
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

test('only the newest reply for each flag can change a word across groups', async () => {
  const data = entries(1), stars = [];
  data[0].tags = ['a', 'b'];
  const { id } = await openBook(data, 'en', {
    lexicon_toggle_star: () => new Promise((resolve, reject) => stars.push({ resolve, reject })),
    lexicon_toggle_archive: () => ({ archived: false }),
  });
  id('lex-group').click();
  const list = id('lex-list');
  list.querySelector('.lex-item').click();
  const toggle = () => list.querySelector('.e-star').onclick();
  const failed = toggle(), old = toggle(), latest = toggle();
  await list.querySelector('.e-arch').onclick();
  stars[2].resolve({ starred: false, archived: true });
  await latest;
  const status = id('lex-stats').textContent;
  stars[1].resolve({ starred: true });
  await old;
  stars[0].reject(new Error('obsolete'));
  await failed;
  assert.deepEqual(list.querySelectorAll('.star').map(node => node.textContent), ['', '']);
  assert.equal(list.querySelectorAll('.archived').length, 0);
  assert.equal(id('lex-stats').textContent, status);
});

test('saving waits for confirmed star and archive values before sending the captured draft', async () => {
  const data = entries(1), sent = [];
  let star, archive;
  const { id } = await openBook(data, 'en', {
    lexicon_toggle_star: () => new Promise(resolve => { star = resolve; }),
    lexicon_toggle_archive: () => new Promise(resolve => { archive = resolve; }),
    lexicon_update: args => { sent.push({ ...args }); return { ...data[0], ...args }; },
  });
  const list = id('lex-list');
  list.firstElementChild.click();
  const note = list.querySelector('.e-note');
  note.value = 'captured';
  note.oninput();
  const starring = list.querySelector('.e-star').onclick();
  const archiving = list.querySelector('.e-arch').onclick();
  const saving = list.querySelector('.e-save').onclick();
  assert.equal(sent.length, 0);
  note.value = 'still typing';
  note.oninput();
  archive({ archived: false, starred: true });
  await archiving;
  assert.equal(sent.length, 0);
  star({ starred: false, archived: true });
  await starring;
  await saving;
  assert.deepEqual(sent.map(x => [x.starred, x.archived, x.note]), [[false, false, 'captured']]);
  assert.equal(list.querySelector('.e-note').value, 'still typing');
});

test('duplicate deletes coalesce and a late reply cannot delete a reloaded namesake', async () => {
  const data = entries(1), pending = [];
  data[0].tags = ['a', 'b'];
  const { id, emit } = await openBook(data, 'en', {
    lexicon_delete: () => new Promise(resolve => pending.push(resolve)),
  });
  id('lex-group').click();
  const list = id('lex-list');
  list.querySelector('.lex-item').click();
  const first = list.querySelector('.e-del').onclick();
  const second = list.querySelectorAll('.del')[1].onclick();
  data[0].gloss = 'reloaded';
  await emit('open-lexicon');
  for (const finish of pending) finish();
  await first;
  await second;
  assert.deepEqual(list.querySelectorAll('.gloss').map(g => g.textContent), ['reloaded', 'reloaded']);
  assert.equal(pending.length, 1);
});

test('delete failures are handled in all three languages and the same word can be retried', async () => {
  for (const [index, lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    let attempts = 0;
    const { id } = await openBook(entries(1), lang, {
      lexicon_delete: () => { if (++attempts === 1) throw new Error('synthetic deletion failure'); },
    });
    const list = id('lex-list');
    list.firstElementChild.click();
    const del = list.querySelector('.e-del');
    await assert.doesNotReject(del.onclick());
    assert.equal(list.children.length, 1);
    assert.equal(id('lex-stats').textContent, messages.lexDeleteFailed[index]);
    assert.ok(!del.disabled);
    await del.onclick();
    assert.equal(attempts, 2);
    assert.equal(list.children.length, 0);
  }
});

test('a delayed save keeps the other word’s editor focused with its draft and selection intact', async () => {
  for (const grouped of [false, true]) {
    const data = entries(2);
    data[1].tags = ['alpha', 'beta'];
    let finish;
    const { id, document } = await openBook(data, 'en', {
      lexicon_update: args => new Promise(resolve => {
        finish = () => resolve({ ...data[0], ...args, gloss: 'saved' });
      }),
    });
    if (grouped) id('lex-group').click();
    const list = id('lex-list');
    const cards = list.querySelectorAll('.lex-item');
    cards.find(c => c.dataset.word === data[0].word).click();
    const saving = list.querySelector('.e-save').onclick();
    const other = cards.filter(c => c.dataset.word === data[1].word).at(-1);
    other.click();
    const note = other.querySelector('.e-note');
    note.focus();
    note.value = 'a different draft';
    note.oninput();
    note.selectionStart = 2;
    note.selectionEnd = 6;
    finish();
    await saving;
    assert.ok(list.contains(note) && document.activeElement === note);
    assert.ok(note.closest('.lex-item').classList.contains('open'));
    assert.equal(note.closest('.lex-item').groupTag, other.groupTag);
    assert.deepEqual([note.value, note.selectionStart, note.selectionEnd], ['a different draft', 2, 6]);
    assert.ok(list.querySelectorAll('.gloss').some(g => g.textContent === 'saved'));
  }
});

test('history loading immediately disables Markdown copy and marks loading until ready or cancelled', async () => {
  const loads = [];
  const { id } = await openBook(entries(1), 'en', {
    history_list: () => new Promise(resolve => loads.push(resolve)),
  });
  const copy = id('lex-copy');
  for (const cancel of [true, false]) {
    const loading = id('tab-history').click();
    assert.equal(copy.disabled, true);
    assert.equal(copy.textContent, messages.lexHistoryLoading[0]);
    assert.equal(id('lex-list')['aria-busy'], 'true');
    if (cancel) await id('tab-words').click();
    loads.shift()({ revision: 1, entries: [] });
    await loading;
    assert.equal(copy.disabled, !cancel);
    assert.equal(copy.textContent, messages.statsCopyMarkdown[0]);
    assert.equal(id('lex-list')['aria-busy'], 'false');
  }
});

function enterTag(app, value) {
  const input = app.id('lex-tag-input');
  input.value = value;
  input.oninput();
}

function tagBackend(data, calls) {
  return ({ words, tag, remove }) => {
    calls.push({ words: [...words], tag, remove });
    const tags = Object.create(null);
    let changed = 0;
    for (const word of words) {
      const e = data.find(row => row.word === word);
      if (!e) continue;
      if (remove && e.tags.includes(tag)) {
        e.tags = e.tags.filter(t => t !== tag);
        changed++;
      } else if (!remove && !e.tags.includes(tag) && e.tags.length < 10) {
        e.tags.push(tag);
        changed++;
      }
      tags[word] = [...e.tags];
    }
    return { changed, tags };
  };
}

test('selected exports span pages, use saved meanings and tags and leave notes, flags and schedules intact', async () => {
  const data = entries(81), copies = [], exports = [], writes = [];
  Object.assign(data[0], {
    word: 'tea', gloss: 'green *tea*', note: 'saved note', tags: ['hot drink', 'a<b'],
    due: 123456, stage: 3, reviews: 5, interval_days: 7, ease: 2.5,
    sightings: [{ sentence: 'private example' }],
  });
  Object.assign(data[40], { word: 'milk', gloss: ' ', definition: 'dairy & more', tags: [] });
  Object.assign(data[80], { word: 'coffee', tags: ['morning'] });
  const before = structuredClone(data);
  const { id } = await openBook(data, 'en', {
    lexicon_list: () => data,
    copy: ({ text }) => copies.push(text),
    lexicon_export_selected_tsv: ({ words }) => { exports.push([...words]); return 'Downloads/picks.tsv'; },
    ...Object.fromEntries(['lexicon_update', 'lexicon_batch_tag', 'lexicon_toggle_star', 'lexicon_toggle_archive',
      'lexicon_export_tsv', 'lexicon_export_tag_tsv', 'lexicon_delete', 'echo_review_grade',
      'wrong_review_grade', 'stubborn_review_grade'].map(cmd => [cmd, () => writes.push(cmd)])),
  });
  const list = id('lex-list'), copy = id('lex-copy-selected'), tsv = id('lex-export-selected-tsv');
  list.firstElementChild.click();
  const draft = list.querySelector('.e-note');
  draft.value = 'unsaved draft';
  draft.oninput();
  id('lex-select').click();
  assert.equal(copy.disabled, true);
  assert.equal(tsv.disabled, true);
  await copy.onclick();
  await tsv.onclick();
  list.firstElementChild.click();
  id('lex-next').click();
  id('lex-next').click();
  list.firstElementChild.click();
  id('lex-prev').click();
  list.firstElementChild.click();
  assert.equal(copy.disabled, false);
  assert.equal(tsv.disabled, false);
  await copy.click();
  await tsv.click();
  assert.deepEqual(copies, ['- **tea** — green \\*tea\\* #hot drink #a&lt;b\n- **milk** — dairy &amp; more\n- **coffee** — meaning #morning\n']);
  assert.deepEqual(exports, [['tea', 'milk', 'coffee']]);
  assert.deepEqual(writes, []);
  assert.deepEqual(data, before);
  assert.equal(list.firstElementChild.firstElementChild['aria-pressed'], 'true');
  id('lex-done').click();
  id('lex-prev').click();
  list.firstElementChild.click();
  assert.equal(list.querySelector('.e-note').value, 'unsaved draft');
});

test('grouped exports include a multi-tag word only once and respect exclusions after select all', async () => {
  const data = entries(3), copies = [], exports = [];
  Object.assign(data[0], { word: 'pear', tags: ['fruit', 'green'] });
  data[1].word = 'peach';
  data[2].word = 'lime';
  const { id } = await openBook(data, 'en', {
    copy: ({ text }) => copies.push(text),
    lexicon_export_selected_tsv: ({ words }) => { exports.push([...words]); return 'Downloads/group.tsv'; },
  });
  id('lex-group').click();
  id('lex-select').click();
  const cards = id('lex-list').querySelectorAll('.lex-item');
  const pears = cards.filter(row => row.dataset.word === 'pear');
  assert.equal(pears.length, 2);
  pears[1].click();
  await id('lex-copy-selected').click();
  await id('lex-export-selected-tsv').click();
  id('lex-all').click();
  cards.find(row => row.dataset.word === 'peach').click();
  await id('lex-copy-selected').click();
  await id('lex-export-selected-tsv').click();
  assert.deepEqual(exports, [['pear'], ['pear', 'lime']]);
  assert.deepEqual(copies.map(s => [...s.matchAll(/\*\*(\w+)\*\*/g)].map(m => m[1])), exports);
  assert.ok(copies.every(s => s.includes('#fruit #green')));
});

test('search, status and tag changes disable both exports and discard even still-matching selections', async () => {
  const calls = [];
  const { id, document } = await openBook(entries(6), 'en', {
    copy: ({ text }) => calls.push(text),
    lexicon_export_selected_tsv: ({ words }) => { calls.push([...words]); return 'Downloads/current.tsv'; },
  });
  const copy = id('lex-copy-selected'), tsv = id('lex-export-selected-tsv');
  id('lex-select').click();
  for (const change of [
    () => { id('lex-search').value = 'word'; id('lex-search').oninput(); },
    () => document.querySelectorAll('#lex-filters .fpill')[1].click(),
    () => { id('lex-tag').value = 'tag-0'; id('lex-tag').onchange(); },
  ]) {
    id('lex-all').click();
    assert.equal(tsv.disabled, false);
    change();
    assert.equal(copy.disabled, true);
    assert.equal(tsv.disabled, true);
    await copy.onclick();
    await tsv.onclick();
    assert.deepEqual(calls, []);
  }
  id('lex-list').children[1].click();
  await tsv.click();
  assert.deepEqual(calls, [['word-002']]);
  id('lex-done').click();
  await copy.onclick();
  await tsv.onclick();
  assert.equal(calls.length, 1);
});

test('only current export replies can report results after reselection, filtering or leaving the wordbook', async () => {
  const pending = [], requests = [];
  const { id } = await openBook(entries(3), 'en', {
    copy: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    lexicon_export_selected_tsv: ({ words }) => new Promise(resolve => requests.push({ words: [...words], resolve })),
  });
  const copy = id('lex-copy-selected'), tsv = id('lex-export-selected-tsv');
  const status = () => id('lex-stats').textContent;
  id('lex-select').click();
  id('lex-all').click();
  const old = copy.click();
  await copy.onclick();
  assert.equal(pending.length, 1);
  assert.ok(status().includes(messages.lexExportingSelected[0]));
  id('lex-all').click();
  id('lex-all').click();
  const latest = copy.click();
  pending[1].reject(new Error('unavailable'));
  await latest;
  const failure = status();
  assert.ok(failure.includes(messages.copyFailed[0]));
  pending[0].resolve();
  await old;
  assert.equal(status(), failure);

  const saving = tsv.click();
  await tsv.onclick();
  assert.equal(requests.length, 1);
  id('lex-search').value = 'word-001';
  id('lex-search').oninput();
  id('lex-all').click();
  const current = copy.click();
  pending[2].resolve();
  await current;
  const success = status();
  assert.ok(success.includes(messages.copied[0]));
  requests[0].resolve('Downloads/stale.tsv');
  await saving;
  assert.equal(status(), success);
  const leaving = tsv.click();
  assert.deepEqual(requests.map(r => r.words), [names(entries(3)), ['word-001']]);
  await id('tab-history').click();
  const history = status();
  requests[1].resolve('Downloads/late.tsv');
  await leaving;
  assert.equal(status(), history);
});

test('selected exports wait for saves and earlier tag writes, including a late failure after reselection', async () => {
  const data = entries(1), copies = [], exports = [], patches = [];
  let finish;
  const app = await openBook(data, 'en', {
    lexicon_update: args => new Promise(resolve => { finish = () => resolve({ ...data[0], ...args, gloss: 'saved meaning' }); }),
    lexicon_batch_tag: () => new Promise((resolve, reject) => patches.push({ resolve, reject })),
    copy: ({ text }) => copies.push(text),
    lexicon_export_selected_tsv: ({ words }) => { exports.push([...words]); return 'Downloads/saved.tsv'; },
  });
  const { id } = app;
  const copy = id('lex-copy-selected'), tsv = id('lex-export-selected-tsv');
  async function selectWhileSaving() {
    id('lex-select').click();
    id('lex-all').click();
    assert.equal(copy.disabled, true);
    assert.equal(tsv.disabled, true);
    await copy.onclick();
    await tsv.onclick();
    assert.deepEqual(copies, []);
    assert.deepEqual(exports, []);
  }
  id('lex-list').firstElementChild.click();
  const saving = id('lex-list').querySelector('.e-save').onclick();
  await selectWhileSaving();
  finish();
  await saving;
  for (const tag of ['confirmed', 'rejected']) {
    assert.equal(copy.disabled, false);
    enterTag(app, tag);
    const patch = id('lex-add-tag').click();
    assert.equal(tsv.disabled, true);
    id('lex-done').click();
    await selectWhileSaving();
    const reply = patches.shift();
    if (tag === 'confirmed') reply.resolve({ changed: 1, tags: { 'word-000': ['confirmed'] } });
    else reply.reject(new Error('synthetic failure'));
    await patch;
  }
  await copy.click();
  await tsv.click();
  assert.equal(copies.length, 1);
  assert.ok(copies[0].includes('saved meaning #confirmed'));
  assert.deepEqual(exports, [['word-000']]);
});

for (const grouped of [false, true]) {
  test(`selected exports wait only for selected deletions in ${grouped ? 'groups' : 'the list'}`, async () => {
    const data = entries(2), copies = [], requests = [], exports = [];
    Object.assign(data[0], { word: 'alpha', tags: ['a', 'b'] });
    data[1].word = 'beta';
    const stored = new Set(names(data));
    let confirm;
    const { id } = await openBook(data, 'en', {
      lexicon_delete: ({ word }) => new Promise(resolve => {
        stored.delete(word); // The backend has committed, but the UI has not received its reply.
        confirm = resolve;
      }),
      copy: ({ text }) => copies.push([...text.matchAll(/\*\*(\w+)\*\*/g)].map(m => m[1])),
      lexicon_export_selected_tsv: ({ words }) => {
        requests.push([...words]);
        exports.push([...words].filter(word => stored.has(word)));
        return 'Downloads/remaining.tsv';
      },
    });
    if (grouped) id('lex-group').click();
    const list = id('lex-list'), copy = id('lex-copy-selected'), tsv = id('lex-export-selected-tsv');
    const deleting = list.querySelector('.del').onclick();
    assert.deepEqual([...stored], ['beta']);
    id('lex-select').click();
    id('lex-all').click();
    const disabled = [copy.disabled, tsv.disabled];
    await copy.onclick();
    await tsv.onclick();
    assert.deepEqual({ disabled, copies, requests, exports }, { disabled: [true, true], copies: [], requests: [], exports: [] });

    const cards = list.querySelectorAll('.lex-item').filter(item => item.dataset.word === 'alpha');
    assert.equal(cards.length, grouped ? 2 : 1);
    cards.at(-1).click();
    await copy.click();
    await tsv.click();
    cards[0].click();
    assert.ok(copy.disabled && tsv.disabled);
    confirm();
    await deleting;
    assert.ok(!copy.disabled && !tsv.disabled);
    await copy.click();
    await tsv.click();
    assert.deepEqual(copies, [['beta'], ['beta']]);
    assert.deepEqual(requests, copies);
    assert.deepEqual(exports, copies);
  });
}

for (const [selector, command] of [
  ['.e-del', 'lexicon_delete'], ['.e-star', 'lexicon_toggle_star'],
  ['.e-arch', 'lexicon_toggle_archive'], ['.e-save', 'lexicon_update'],
]) {
  test(`late ${command} failures leave another word’s selected export feedback intact`, async () => {
    const path = 'Downloads/only-B.tsv';
    let fail;
    const { id } = await openBook(entries(2), 'en', {
      [command]: () => new Promise((resolve, reject) => { fail = reject; }),
      copy: () => {},
      lexicon_export_selected_tsv: ({ words }) => {
        assert.deepEqual([...words], ['word-001']);
        return path;
      },
    });
    const list = id('lex-list'), status = () => id('lex-stats').textContent;
    const startWrite = () => {
      list.firstElementChild.click();
      return list.querySelector(selector).onclick();
    };
    for (const [button, expected] of [['lex-export-selected-tsv', path], ['lex-copy-selected', messages.copied[0]]]) {
      const writing = startWrite();
      id('lex-select').click();
      list.lastElementChild.click();
      await id(button).click();
      const feedback = status();
      assert.ok(feedback.includes(expected));
      fail('synthetic failure');
      await writing;
      assert.equal(status(), feedback);
      id('lex-done').click();
    }

    const current = startWrite();
    fail('current failure');
    await current;
    assert.equal(status(), command === 'lexicon_delete' ? messages.lexDeleteFailed[0] : 'current failure');
  });
}

test('selected export progress and failure survive older flag replies even on the selected word', async () => {
  let failStar, failArchive, failExport;
  const { id } = await openBook(entries(1), 'en', {
    lexicon_toggle_star: () => new Promise((resolve, reject) => { failStar = reject; }),
    lexicon_toggle_archive: () => new Promise((resolve, reject) => { failArchive = reject; }),
    lexicon_export_selected_tsv: () => new Promise((resolve, reject) => { failExport = reject; }),
  });
  const list = id('lex-list'), status = () => id('lex-stats').textContent;
  list.firstElementChild.click();
  const star = list.querySelector('.e-star').onclick();
  const archive = list.querySelector('.e-arch').onclick();
  id('lex-select').click();
  id('lex-all').click();
  const exporting = id('lex-export-selected-tsv').click();
  failStar('late star failure');
  await star;
  assert.ok(status().includes(messages.lexExportingSelected[0]));
  failExport('synthetic failure');
  await exporting;
  const feedback = status();
  assert.ok(feedback.includes(messages.lexSelectedFailed[0]));
  failArchive('late archive failure');
  await archive;
  assert.equal(status(), feedback);
});

test('failed deletes and saves of a selected word release both exports and report the failure', async () => {
  for (const [selector, command, locale, pending, failure] of [
    ...[undefined, 'zh-CN', 'zh-TW'].map((lang, i) =>
      ['.e-del', 'lexicon_delete', lang, messages.lexDeletePending[i], messages.lexDeleteFailed[i]]),
    ['.e-save', 'lexicon_update', 'en', messages.lexTagSaving[0], 'synthetic failure'],
  ]) {
    let fail;
    const { id } = await openBook(entries(1), locale, {
      [command]: () => new Promise((resolve, reject) => { fail = reject; }),
    });
    const list = id('lex-list'), copy = id('lex-copy-selected'), tsv = id('lex-export-selected-tsv');
    list.firstElementChild.click();
    const writing = list.querySelector(selector).onclick();
    id('lex-select').click();
    id('lex-all').click();
    assert.ok(copy.disabled && tsv.disabled);
    assert.ok(id('lex-stats').textContent.includes(pending));
    fail('synthetic failure');
    await writing;
    assert.ok(!copy.disabled && !tsv.disabled);
    assert.ok(id('lex-stats').textContent.includes(failure));
  }
});

test('selected export actions and success, empty and failure notices use all three languages', async () => {
  for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    const path = 'Downloads/selected & <sample>.tsv';
    let failure;
    const app = await openBook(entries(1), locale, {
      copy: () => { if (failure) throw failure; },
      lexicon_export_selected_tsv: () => { if (failure) throw failure; return path; },
    });
    const { id } = app;
    const copy = id('lex-copy-selected'), tsv = id('lex-export-selected-tsv');
    assert.equal(copy.textContent, messages.lexCopySelected[i]);
    assert.equal(tsv.textContent, messages.lexExportSelected[i]);
    id('lex-select').click();
    id('lex-all').click();
    enterTag(app, 'invalid,tag');
    for (const [button, error, key] of [
      [copy, 'unavailable', 'copyFailed'], [copy, null, 'copied'],
      [tsv, 'empty', 'lexSelectedEmpty'], [tsv, 'external', 'lexSelectedFailed'], [tsv, null, 'lexSelectedSaved'],
    ]) {
      failure = error;
      assert.equal(button.disabled, false);
      await button.click();
      assert.ok(id('lex-stats').textContent.includes(messages[key][i].replace('{path}', path)), key);
      assert.equal(id('lex-add-tag').disabled, true);
    }
  }
});

test('batch tagging selects the full filtered result across pages and honors individual exceptions', async () => {
  const data = entries(183), calls = [];
  data[0].gloss = 'skip';
  data[2].tags = ['other'];
  data[4].starred = false;
  const app = await openBook(data, 'en', { lexicon_batch_tag: tagBackend(data, calls) });
  const { id, document } = app;
  const list = id('lex-list');
  id('lex-search').value = 'meaning';
  id('lex-search').oninput();
  id('lex-tag').value = 'tag-0';
  id('lex-tag').onchange();
  document.querySelectorAll('#lex-filters .fpill')[1].click();
  const matching = data.filter(e => e.starred && e.tags.includes('tag-0') && e.gloss === 'meaning');
  id('lex-select').click();
  assert.equal(id('lex-batch').hidden, false);
  assert.equal(id('lex-add-tag').disabled, true);
  list.firstElementChild.click();
  id('lex-next').click();
  list.firstElementChild.click();
  id('lex-prev').click();
  assert.equal(list.firstElementChild.firstElementChild['aria-pressed'], 'true');
  assert.equal(id('lex-stats').textContent, '2 of ' + matching.length + ' selected');
  id('lex-all').click();
  assert.equal(id('lex-all').textContent, messages.histNone[0]);
  id('lex-next').click();
  const excluded = list.firstElementChild;
  excluded.click();
  enterTag(app, '  Week One  ');
  assert.equal(id('lex-add-tag').disabled, false);
  await id('lex-add-tag').click();
  const expected = names(matching).filter(word => word !== excluded.dataset.word);
  assert.deepEqual(calls, [{ words: expected, tag: 'week one', remove: false }]);
  assert.equal(list.firstElementChild.dataset.word, excluded.dataset.word);
  assert.equal(list.firstElementChild.firstElementChild['aria-pressed'], 'false');
  assert.ok(list.children[1].textContent.includes('#week one'));
  assert.ok(id('lex-tag').children.some(o => o.value === 'week one'));
  await id('lex-remove-tag').click();
  assert.deepEqual(calls[1], { words: expected, tag: 'week one', remove: true });
  assert.ok(!id('lex-tag').children.some(o => o.value === 'week one'));
  id('lex-all').click();
  id('lex-all').click();
  assert.equal(id('lex-add-tag').disabled, true);
});

test('group occurrences share one keyboard selection and the batch touches each word only once', async () => {
  const data = entries(2), calls = [];
  data[0].tags = ['a', 'b'];
  const app = await openBook(data, 'en', { lexicon_batch_tag: tagBackend(data, calls) });
  const { id, keydown, document } = app;
  const list = id('lex-list');
  id('lex-group').click();
  id('lex-select').click();
  const copies = () => list.querySelectorAll('.lex-item').filter(row => row.dataset.word === data[0].word);
  const pressed = () => copies().map(row => row.firstElementChild['aria-pressed']);
  assert.ok(!list.querySelector('.del'));
  copies()[1].firstElementChild.focus();
  keydown(' ');
  assert.deepEqual(pressed(), ['true', 'true']);
  assert.equal(id('lex-stats').textContent, '1 of 2 selected');
  copies()[0].click();
  assert.deepEqual(pressed(), ['false', 'false']);
  keydown('Enter');
  assert.ok(!list.querySelector('.edit'));
  id('lex-group').click();
  id('lex-sort').value = 'frequent';
  id('lex-sort').onchange();
  assert.equal(list.lastElementChild.firstElementChild['aria-pressed'], 'true');
  id('lex-group').click();
  enterTag(app, 'a');
  await id('lex-remove-tag').click();
  assert.deepEqual(calls[0], { words: [data[0].word], tag: 'a', remove: true });
  assert.deepEqual(pressed(), ['true']);
  assert.ok(!list.textContent.includes('#a'));
  id('lex-all').click();
  enterTag(app, 'new');
  await id('lex-add-tag').click();
  assert.deepEqual(calls[1].words, names(data).reverse());
  assert.deepEqual(pressed(), ['true', 'true']);
  keydown('Escape');
  assert.equal(id('lex-batch').hidden, true);
  assert.equal(document.activeElement, id('lex-select'));
  assert.ok(list.querySelector('.del'));
});

test('search, tag and status filters clear hidden selections and batches reapply the active filter', async () => {
  const data = entries(6), calls = [];
  const app = await openBook(data, 'en', { lexicon_batch_tag: tagBackend(data, calls) });
  const { id, document } = app;
  id('lex-select').click();
  enterTag(app, 'tag-0');
  for (const change of [
    () => { id('lex-search').value = 'word'; id('lex-search').oninput(); },
    () => document.querySelectorAll('#lex-filters .fpill')[1].click(),
    () => { id('lex-tag').value = 'tag-0'; id('lex-tag').onchange(); },
  ]) {
    id('lex-all').click();
    assert.equal(id('lex-remove-tag').disabled, false);
    change();
    assert.equal(id('lex-remove-tag').disabled, true);
    await id('lex-remove-tag').onclick();
    assert.equal(calls.length, 0);
  }
  id('lex-list').firstElementChild.click();
  await id('lex-remove-tag').click();
  assert.deepEqual(words(id('lex-list').children), [data[2].word, data[4].word]);
  assert.equal(id('lex-remove-tag').disabled, true);
  id('lex-search').value = 'absent';
  id('lex-search').oninput();
  assert.equal(id('lex-all').disabled, true);
  id('lex-done').click();
  assert.equal(id('lex-select').disabled, true);
});

test('batch validation, pending, no-op, success and retry messages use each interface language', async () => {
  for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    const data = entries(2), calls = [];
    data[0].tags = Array.from({ length: 10 }, (_, n) => 't' + n);
    const apply = tagBackend(data, calls);
    let fail, attempts = 0;
    const app = await openBook(data, lang, {
      lexicon_batch_tag: args => ++attempts === 1 ? new Promise((_, reject) => { fail = reject; }) : apply(args),
    });
    const { id } = app;
    const status = () => id('lex-stats').textContent;
    assert.equal(id('lex-select').textContent, messages.lexTagSelect[i]);
    id('lex-select').click();
    id('lex-all').click();
    for (const invalid of ['   ', ',x', 'x,y', 'one、two', 'a；b', 'a;b', 'a，b', 'z'.repeat(25)]) {
      enterTag(app, invalid);
      assert.equal(id('lex-add-tag').disabled, true);
      await id('lex-add-tag').onclick();
      assert.ok(status().includes(messages.lexTagInvalid[i]));
    }
    assert.equal(attempts, 0);
    enterTag(app, '🌿'.repeat(24));
    const pending = id('lex-add-tag').click();
    assert.ok(status().includes(messages.lexTagBusy[i]));
    assert.ok(id('lex-remove-tag').disabled && id('lex-all').disabled);
    await id('lex-remove-tag').onclick();
    assert.equal(attempts, 1);
    fail(new Error('synthetic error'));
    await pending;
    assert.ok(status().includes(messages.lexTagFailed[i]));
    assert.equal(id('lex-add-tag').disabled, false);
    for (const [button, key, changed] of [['lex-add-tag', 'lexTagAdded', 1], ['lex-add-tag', 'lexTagAdded', 0],
      ['lex-remove-tag', 'lexTagRemoved', 1]]) {
      await id(button).click();
      assert.ok(status().includes(messages[key][i].replace('{changed}', changed).replace('{total}', 2)));
    }
    assert.equal(data[0].tags.length, 10);
  }
});

test('stale batch results cannot replace a newer tag set, a reloaded word or history feedback', async () => {
  const data = entries(1), replies = [];
  const app = await openBook(data, 'en', {
    lexicon_batch_tag: () => new Promise((resolve, reject) => replies.push({ resolve, reject })),
  });
  const { id, emit } = app;
  function submit(tag) {
    id('lex-select').click();
    id('lex-all').click();
    enterTag(app, tag);
    return id('lex-add-tag').click();
  }
  const report = tag => ({ changed: 1, tags: { [data[0].word]: [tag] } });
  const first = submit('old');
  id('lex-done').click();
  const second = submit('latest');
  replies[1].resolve(report('latest'));
  await second;
  const status = id('lex-stats').textContent;
  replies[0].resolve(report('old'));
  await first;
  assert.equal(id('lex-stats').textContent, status);
  assert.equal(id('lex-list').querySelector('.tagchip').textContent, '#latest');
  id('lex-done').click();
  const reloading = submit('before');
  data[0].tags = ['replacement'];
  await emit('open-lexicon');
  replies[2].resolve(report('before'));
  await reloading;
  assert.equal(id('lex-batch').hidden, true);
  assert.equal(id('lex-list').querySelector('.tagchip').textContent, '#replacement');
  const leaving = submit('stale');
  await id('tab-history').click();
  const history = id('lex-stats').textContent;
  replies[3].reject(new Error('obsolete'));
  await leaving;
  assert.equal(id('lex-stats').textContent, history);
  await id('tab-words').click();
  assert.equal(id('lex-batch').hidden, true);
  assert.equal(id('lex-list').querySelector('.tagchip').textContent, '#replacement');
});

test('batch edits preserve unsaved notes and tags when the editor is reopened and saved', async () => {
  const data = entries(1), calls = [], updates = [];
  const app = await openBook(data, 'en', {
    lexicon_batch_tag: tagBackend(data, calls),
    lexicon_update: args => { updates.push(args); return { ...data[0], ...args }; },
  });
  const { id } = app;
  const list = id('lex-list');
  list.firstElementChild.click();
  const note = list.querySelector('.e-note'), tags = list.querySelector('.e-tags');
  note.value = 'unsaved note';
  tags.value = 'tag-0, draft';
  tags.oninput();
  id('lex-select').click();
  id('lex-all').click();
  enterTag(app, 'new');
  await id('lex-add-tag').click();
  enterTag(app, 'tag-0');
  await id('lex-remove-tag').click();
  id('lex-done').click();
  list.firstElementChild.click();
  assert.equal(list.querySelector('.e-note').value, 'unsaved note');
  await list.querySelector('.e-save').onclick();
  assert.deepEqual([...updates[0].tags], ['draft', 'new']);
  assert.equal(updates[0].note, 'unsaved note');
});

test('a pending save blocks tagging just that selection until the saved labels are confirmed', async () => {
  const data = entries(2), calls = [];
  let finish;
  const app = await openBook(data, 'en', {
    lexicon_update: args => new Promise(resolve => {
      finish = () => resolve(Object.assign(data[0], args));
    }),
    lexicon_batch_tag: tagBackend(data, calls),
  });
  const { id } = app;
  const list = id('lex-list');
  list.firstElementChild.click();
  const input = list.querySelector('.e-tags');
  input.value = 'single';
  input.oninput();
  const saving = list.querySelector('.e-save').onclick();
  id('lex-select').click();
  enterTag(app, 'bulk');
  list.lastElementChild.click();
  assert.equal(id('lex-add-tag').disabled, false);
  id('lex-all').click();
  assert.equal(id('lex-add-tag').disabled, true);
  assert.ok(id('lex-stats').textContent.includes(messages.lexTagSaving[0]));
  await id('lex-add-tag').onclick();
  assert.equal(calls.length, 0);
  finish();
  await saving;
  assert.equal(id('lex-add-tag').disabled, false);
  await id('lex-add-tag').click();
  assert.deepEqual(list.firstElementChild.querySelectorAll('.tagchip').filter(c => !c.classList.contains('arch'))
    .map(c => c.textContent), ['#single', '#bulk']);
});

test('leaving selection while writing cannot let an immediate note save undo confirmed tags', async () => {
  const data = entries(1), updates = [];
  let finish;
  const app = await openBook(data, 'en', {
    lexicon_batch_tag: args => new Promise(resolve => {
      finish = () => resolve(tagBackend(data, [])(args));
    }),
    lexicon_update: args => { updates.push(args); return { ...data[0], ...args }; },
  });
  const { id } = app;
  const list = id('lex-list');
  id('lex-select').click();
  id('lex-all').click();
  enterTag(app, 'fresh');
  const tagging = id('lex-add-tag').click();
  id('lex-done').click();
  list.firstElementChild.click();
  const note = list.querySelector('.e-note');
  note.value = 'after batch';
  note.oninput();
  const saving = list.querySelector('.e-save').onclick();
  assert.equal(updates.length, 0);
  finish();
  await tagging;
  await saving;
  assert.deepEqual([...updates[0].tags], ['tag-0', 'fresh']);
  assert.equal(updates[0].note, 'after batch');
  assert.ok(!id('lex-stats').textContent.includes(messages.lexTagBusy[0]));
});

test('a changed search retains its selection and status when a previously submitted write completes', async () => {
  const data = entries(3);
  let finish;
  const app = await openBook(data, 'en', {
    lexicon_batch_tag: args => new Promise(resolve => {
      finish = () => resolve(tagBackend(data, [])(args));
    }),
  });
  const { id } = app;
  const list = id('lex-list');
  id('lex-select').click();
  list.firstElementChild.click();
  enterTag(app, 'applied');
  const tagging = id('lex-add-tag').click();
  id('lex-search').value = data[1].word;
  id('lex-search').oninput();
  list.firstElementChild.click();
  const status = id('lex-stats').textContent;
  finish();
  await tagging;
  assert.equal(id('lex-stats').textContent, status);
  assert.equal(list.firstElementChild.firstElementChild['aria-pressed'], 'true');
  id('lex-search').value = '';
  id('lex-search').oninput();
  assert.ok(list.firstElementChild.textContent.includes('#applied'));
});

test('a native report keyed by normalized words and 24 Unicode characters round-trips through editing', async () => {
  const data = entries(1), updates = [];
  data[0].word = 'Take   Off';
  const tag = '🌿'.repeat(24);
  const app = await openBook(data, 'en', {
    lexicon_batch_tag: () => ({ changed: 1, tags: { 'take off': [tag] } }),
    lexicon_update: args => { updates.push(args); return { ...data[0], ...args }; },
  });
  const { id } = app;
  id('lex-select').click();
  id('lex-all').click();
  enterTag(app, tag);
  await id('lex-add-tag').click();
  id('lex-done').click();
  id('lex-list').firstElementChild.click();
  await id('lex-list').querySelector('.e-save').onclick();
  assert.deepEqual([...updates[0].tags], [tag]);
});

test('removing the final filtered tag clears the selection when the filter falls back to all words', async () => {
  const data = entries(3);
  const app = await openBook(data, 'en', { lexicon_batch_tag: tagBackend(data, []) });
  const { id } = app;
  id('lex-tag').value = 'tag-0';
  id('lex-tag').onchange();
  id('lex-select').click();
  id('lex-all').click();
  enterTag(app, 'tag-0');
  await id('lex-remove-tag').click();
  assert.equal(id('lex-tag').value, '');
  assert.equal(id('lex-list').children.length, 3);
  assert.equal(id('lex-add-tag').disabled, true);
  assert.ok(id('lex-list').children.every(row => row.firstElementChild['aria-pressed'] === 'false'));
  assert.ok(id('lex-stats').textContent.includes(messages.lexTagRemoved[0].replace('{changed}', 2).replace('{total}', 2)));
});

test('the latest full tag report preserves earlier confirmed changes in a queued draft save', async () => {
  const data = entries(1), replies = [], updates = [];
  const app = await openBook(data, 'en', {
    lexicon_batch_tag: () => new Promise(resolve => replies.push(resolve)),
    lexicon_update: args => { updates.push(args); return { ...data[0], ...args }; },
  });
  const { id } = app;
  function start(tag) {
    id('lex-select').click();
    id('lex-all').click();
    enterTag(app, tag);
    const request = id('lex-add-tag').click();
    id('lex-done').click();
    return request;
  }
  const first = start('first'), second = start('second');
  const list = id('lex-list');
  list.firstElementChild.click();
  const input = list.querySelector('.e-tags');
  input.value = 'tag-0, local';
  input.oninput();
  const saving = list.querySelector('.e-save').onclick();
  replies[1]({ changed: 1, tags: { 'word-000': ['tag-0', 'first', 'second'] } });
  await second;
  assert.equal(updates.length, 0);
  replies[0]({ changed: 1, tags: { 'word-000': ['tag-0', 'first'] } });
  await first;
  await saving;
  assert.deepEqual([...updates[0].tags], ['tag-0', 'local', 'first', 'second']);
  assert.equal(list.querySelector('.e-tags').value, 'tag-0, local, first, second');
});

test('a failed overlapping tag write keeps the earlier success before a note save in either reply order', async () => {
  for (const secondReplyFirst of [false, true]) {
    const data = entries(1), replies = [], updates = [];
    const app = await openBook(data, 'en', {
      lexicon_batch_tag: () => new Promise((resolve, reject) => replies.push({ resolve, reject })),
      lexicon_update: args => { updates.push({ ...args }); return { ...data[0], ...args }; },
    });
    const { id } = app;
    const submit = tag => {
      id('lex-select').click();
      id('lex-all').click();
      enterTag(app, tag);
      const request = id('lex-add-tag').click();
      id('lex-done').click();
      return request;
    };
    const first = submit('first');
    const second = submit('second');
    assert.equal(replies.length, 2);
    const firstReport = { changed: 1, tags: { 'word-000': ['tag-0', 'first'] } };
    if (secondReplyFirst) {
      replies[1].reject(new Error('synthetic second failure'));
      await second;
    } else {
      replies[0].resolve(firstReport);
      await first;
    }

    const list = id('lex-list');
    list.firstElementChild.click();
    const note = list.querySelector('.e-note');
    note.value = 'after overlap';
    note.oninput();
    const saving = list.querySelector('.e-save').onclick();
    assert.equal(updates.length, 0);

    if (secondReplyFirst) {
      replies[0].resolve(firstReport);
      await first;
    } else {
      replies[1].reject(new Error('synthetic second failure'));
      await second;
    }
    await saving;
    assert.deepEqual(updates.map(update => [[...update.tags], update.note]), [
      [['tag-0', 'first'], 'after overlap'],
    ]);
  }
});

test('the history shortcut leaves tag selection and disables copying immediately, even on a slow read', async () => {
  const loads = [];
  const { id, keydown, document } = await openBook(entries(1), 'en', {
    history_list: () => new Promise(resolve => loads.push(resolve)),
  });
  id('lex-select').click();
  id('lex-all').click();
  assert.equal(keydown('4', { metaKey: true }), true);
  assert.equal(id('lex-batch').hidden, true);
  assert.equal(id('lex-copy').disabled, true);
  assert.equal(id('lex-copy').textContent, messages.lexHistoryLoading[0]);
  assert.equal(id('lex-list')['aria-busy'], 'true');
  assert.equal(document.activeElement, id('tab-history'));
  await id('tab-words').click();
  loads[0]({ revision: 1, entries: [] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(id('lex-copy').disabled, false);
  assert.equal(id('lex-list')['aria-busy'], 'false');
  assert.equal(id('lex-list').children.length, 1);
  assert.equal(id('lex-batch').hidden, true);
});

test('a stale wordbook snapshot cannot resurrect a deleted word into selected exports', async () => {
  const data = entries(2), old = structuredClone(data), loads = [];
  let listCalls = 0, copied = '', exported = null;
  const app = await openBook(data, 'en', {
    lexicon_list: () => ++listCalls === 1 ? structuredClone(data) : new Promise(resolve => loads.push(resolve)),
    lexicon_delete: ({ word }) => { data.splice(data.findIndex(entry => entry.word === word), 1); },
    copy: ({ text }) => { copied = text; },
    lexicon_export_selected_tsv: ({ words }) => { exported = [...words]; return 'Downloads/selected.tsv'; },
  });
  const reload = app.emit('open-lexicon');
  assert.equal(loads.length, 1);
  await app.id('lex-list').firstElementChild.querySelector('.del').onclick();
  assert.deepEqual(words(app.id('lex-list').children), [data[0].word]);
  loads[0](old);
  await reload;
  assert.deepEqual(words(app.id('lex-list').children), [data[0].word]);

  app.id('lex-select').click();
  app.id('lex-all').click();
  assert.ok(app.id('lex-stats').textContent.includes('1 of 1 selected'));
  await app.id('lex-copy-selected').onclick();
  await app.id('lex-export-selected-tsv').onclick();
  assert.ok(!copied.includes(old[0].word));
  assert.deepEqual(exported, [data[0].word]);
});

test('a stale wordbook snapshot cannot replace saved meanings or tags', async () => {
  for (const operation of ['save', 'tag']) {
    const data = entries(1), old = structuredClone(data), loads = [];
    let listCalls = 0, copied = '';
    const app = await openBook(data, 'en', {
      lexicon_list: () => ++listCalls === 1 ? structuredClone(data) : new Promise(resolve => loads.push(resolve)),
      lexicon_update: update => {
        Object.assign(data[0], update);
        return structuredClone(data[0]);
      },
      lexicon_batch_tag: tagBackend(data, []),
      copy: ({ text }) => { copied = text; },
    });
    const reload = app.emit('open-lexicon');
    assert.equal(loads.length, 1);
    if (operation === 'save') {
      const row = app.id('lex-list').firstElementChild;
      row.click();
      const gloss = row.querySelector('.e-gloss');
      gloss.value = 'new meaning';
      gloss.oninput();
      await row.querySelector('.e-save').onclick();
    } else {
      app.id('lex-select').click();
      app.id('lex-all').click();
      enterTag(app, 'fresh');
      await app.id('lex-add-tag').onclick();
      app.id('lex-done').click();
    }
    loads[0](old);
    await reload;
    app.id('lex-select').click();
    app.id('lex-all').click();
    await app.id('lex-copy-selected').onclick();
    assert.ok(copied.includes(operation === 'save' ? 'new meaning' : '#fresh'), operation);
  }
});

test('backup feedback remains visible when no newer export feedback exists', async () => {
  for (const failed of [false, true]) {
    let finishBackup;
    const app = await openBook(entries(1), 'en', {
      export_backup: () => new Promise((resolve, reject) => {
        finishBackup = failed ? () => reject(new Error('backup failed')) : () => resolve('Downloads/backup.json');
      }),
    });
    const backup = app.id('lex-backup').onclick();
    finishBackup();
    await backup;
    const expected = failed ? 'backup failed' : messages.backupSaved[0].replace('{path}', 'Downloads/backup.json');
    assert.ok(app.id('lex-stats').textContent.includes(expected));
  }
});

test('a late backup cannot replace newer selected-export feedback', async () => {
  for (const anki of [false, true]) {
    for (const failed of [false, true]) {
      let finishBackup;
      const path = 'Downloads/selected.tsv';
      const app = await openBook(entries(2), 'en', {
        export_backup: () => new Promise((resolve, reject) => {
          finishBackup = failed ? () => reject(new Error('backup failed')) : () => resolve('Downloads/backup.json');
        }),
        copy: () => {},
        lexicon_export_selected_tsv: () => path,
      });
      const backup = app.id('lex-backup').onclick();
      app.id('lex-select').click();
      app.id('lex-list').firstElementChild.click();
      const button = app.id(anki ? 'lex-export-selected-tsv' : 'lex-copy-selected');
      await button.onclick();
      const exportNotice = anki ? messages.lexSelectedSaved[0].replace('{path}', path) : messages.copied[0];
      assert.ok(app.id('lex-stats').textContent.includes(exportNotice), `${anki}/${failed}: ${app.id('lex-stats').textContent}`);
      finishBackup();
      await backup;
      assert.ok(app.id('lex-stats').textContent.includes(exportNotice), `${anki}/${failed}: ${app.id('lex-stats').textContent}`);
    }
  }
});

for (const lesson of ['families', 'clinic']) {
  test('wordbook drafts · ' + lesson + ' return keeps edits, refreshes untouched fields and rejects a replacement', async () => {
    const data = entries(2);
    const due = Math.floor(Date.now() / 1000) + 86400;
    Object.assign(data[0], { word: 'play', added: 10, reviews: 1, due, archived: false, note: 'saved' });
    Object.assign(data[1], { word: 'player', added: 20, reviews: 0, note: 'previous' });
    const writes = [];
    const { id, document } = await openBook(data, undefined, {
      queue_writing_miss({ marker }) {
        writes.push(marker.word);
        data[0].due = 100;
        return { ...marker, due: 100 };
      },
    });
    function editor(word) {
      const row = id('lex-list').children.find(item => item.dataset.word === word);
      if (!row.classList.contains('open')) row.click();
      return row;
    }
    for (const word of ['play', 'player']) {
      const note = editor(word).querySelector('.e-note');
      note.value = 'draft for ' + word;
      note.oninput();
    }
    const launch = id('lex-' + lesson);
    launch.click();
    function queueButton() {
      id('families-list').children.find(button => button.dataset.root === 'play').click();
      return id('families-tree').querySelector('.family-add');
    }
    if (lesson === 'families') await queueButton().click();
    else {
      id('clinic-input').value = 'She go home.';
      id('clinic-check').click();
    }
    Object.assign(data[0], { gloss: 'updated gloss', tags: ['fresh'] });
    Object.assign(data[1], { added: 30, note: 'new occurrence' });
    await id(lesson + '-back').click();
    assert.equal(document.activeElement, launch);
    const play = editor('play');
    assert.equal(play.querySelector('.e-note').value, 'draft for play');
    assert.equal(play.querySelector('.e-gloss').value, 'updated gloss');
    assert.equal(play.querySelector('.e-tags').value, 'fresh');
    assert.equal(editor('player').querySelector('.e-note').value, 'new occurrence');
    assert.equal(data[0].note, 'saved');
    if (lesson === 'families') {
      launch.click();
      assert.equal(queueButton().disabled, true);
      assert.deepEqual(writes, ['play']);
    } else assert.equal(id('clinic-input').value, '');
  });
}
