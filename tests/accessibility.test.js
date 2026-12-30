const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush, read, attrs } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const locales = ['en', 'zh-CN', 'zh-TW'];
const word = (name, index = 0) => ({
  word: name, gloss: 'meaning', definition: 'term\nexplanation', last_seen: 100 - index,
  stage: 0, due: 0, encounters: 1, tags: ['tag-' + index], sightings: [],
});
const records = n => Array.from({ length: n }, (_, id) =>
  ({ id, source: 'text ' + id, result: 'result ' + id, mode: 'translate', ts: 10 - id, pinned: false }));
const stop = items => items.filter(x => x.tabIndex === 0);

async function app(ui_lang = 'en', handlers = {}) {
  return start('index', { ui_lang }, {
    lexicon_list: () => ['alpha', 'beta', 'gamma'].map(word),
    history_list: () => ({ revision: 0, entries: records(3) }),
    retranslate: () => 2,
    ...handlers,
  });
}
const source = (page, text, id = 1) => page.emit('glance', { id, kind: 'source', text, mode: 'translate' });

test('main view names, descriptions and controls resolve to unique IDs, with no positive tabindex', () => {
  const html = read('index.html');
  const tags = [...html.matchAll(/<[a-z]\w*\b([^>]+)>/g)].map(m => attrs(m[1]));
  const ids = tags.map(t => t.id).filter(Boolean);
  assert.equal(ids.length, new Set(ids).size);
  for (const t of tags) {
    assert.ok(!(Number(t.tabindex) > 0));
    for (const key of ['aria-labelledby', 'aria-describedby', 'aria-controls']) {
      if (t[key]) for (const name of t[key].split(' ')) assert.ok(ids.includes(name), name);
    }
  }
  for (const t of tags.filter(t => t.id?.startsWith('view-'))) assert.ok(t['data-i18n-aria-label']);
  assert.match(read('style.css'), /\.lex-item:focus-within \.del/);
});

test('one Tab stop across words, arrow boundaries, contextual lookup, Esc restores the exact duplicate', async () => {
  for (const [i, lang] of locales.entries()) {
    const calls = [];
    const page = await app(lang, { retranslate: args => { calls.push(args); return 2; } });
    const { id, document, keydown } = page;
    source(page, 'First test. Last test.');
    const view = id('source-view');
    assert.equal(id('source')['aria-label'], messages.sourceText[i]);
    assert.equal(view.title, messages.wordHint[i]);
    assert.deepEqual(stop(view.children), [view.children[0]]);
    view.firstElementChild.focus();
    for (const [key, index] of [['ArrowLeft', 0], ['End', 3], ['ArrowRight', 3],
      ['Home', 0], ['ArrowRight', 1], ['ArrowRight', 2], ['ArrowRight', 3]]) {
      assert.ok(keydown(key));
      assert.equal(document.activeElement, view.children[index]);
      assert.equal(view.children[index].role, 'button');
      assert.deepEqual(stop(view.children), [document.activeElement]);
    }
    for (const flags of [{ isComposing: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }]) {
      assert.equal(keydown('Home', flags), false);
      assert.equal(document.activeElement, view.lastElementChild);
    }
    view.scrollTop = 54;
    keydown('Enter');
    await flush();
    assert.equal(calls[0].text, 'test');
    assert.match(calls[0].context, /Last test/);
    assert.equal(document.activeElement, id('btn-back'));
    keydown('Escape');
    assert.equal(document.activeElement, view.children[3]);
    assert.deepEqual(stop(view.children), [view.children[3]]);
    assert.equal(view.scrollTop, 54);
    keydown(' ');
    assert.equal(calls.length, 2);
  }
});

test('plain source, stream completion and errors, hit actions, and editor focus', async () => {
  const page = await app();
  const { id, document, keydown, emit } = page;
  source(page, '文字');
  assert.equal(id('source-view').tabIndex, 0);
  assert.equal(id('translation')['aria-busy'], 'true');
  emit('glance', { kind: 'delta', id: 1, text: 'text' });
  assert.equal(id('translation')['aria-busy'], 'true');
  emit('glance', { kind: 'done', id: 1 });
  assert.equal(id('translation')['aria-busy'], 'false');
  id('btn-edit').click();
  assert.equal(document.activeElement, id('source'));
  assert.equal(keydown('Escape', { isComposing: true }), false);
  assert.equal(keydown('ArrowLeft'), false);
  keydown('Escape');
  assert.equal(document.activeElement, id('btn-edit'));
  emit('glance', { kind: 'hits', id: 1, hits: [word('alpha'), word('beta')] });
  const hit = () => id('hits').firstElementChild.children[1];
  assert.equal(hit().tagName, 'BUTTON');
  hit().focus();
  keydown('Enter');
  await flush();
  keydown('Escape');
  assert.equal(document.activeElement, hit());
  source(page, 'another', 3);
  emit('glance', { kind: 'error', id: 3, message: 'error' });
  assert.equal(id('translation')['aria-busy'], 'false');
});

test('tabs, list controls and filters announce state and support keyboard-only access in all locales', async () => {
  for (const [i, lang] of locales.entries()) {
    const { id, document, keydown, emit } = await app(lang);
    id('btn-book').focus();
    await emit('open-lexicon');
    const list = id('lex-list'), tabs = document.querySelectorAll('.seg button');
    assert.equal(document.activeElement, tabs[0]);
    assert.equal(id('list-keys').textContent, messages.listKeys[i] + ' ' + messages.wordPageKeys[i]);
    assert.match(messages.wordPageKeys[i], /Page Up.*Page Down/);
    assert.equal(list['aria-keyshortcuts'], 'PageUp PageDown');
    assert.deepEqual(stop(tabs), [tabs[0]]);
    keydown('ArrowLeft');
    await flush();
    assert.equal(document.activeElement, tabs[1]);
    assert.equal(tabs[1]['aria-selected'], 'true');
    assert.equal(tabs[0]['aria-selected'], 'false');
    assert.equal(id('lex-panel')['aria-labelledby'], tabs[1].id);
    const filter = document.querySelectorAll('#hist-filters .fpill');
    filter[1].click();
    assert.equal(filter[1]['aria-pressed'], 'true');
    assert.equal(filter[0]['aria-pressed'], 'false');
    filter[0].click();
    keydown('ArrowDown');
    const row = list.firstElementChild;
    assert.equal(document.activeElement, row.firstElementChild);
    assert.equal(row.role, 'listitem');
    keydown(' ');
    assert.equal(row.firstElementChild['aria-expanded'], 'true');
    keydown('Enter');
    assert.equal(row.firstElementChild['aria-expanded'], 'false');
    const open = row.querySelector('.h-act');
    assert.equal(open.textContent, messages.openRecord[i]);
    open.focus();
    keydown('Enter');
    assert.equal(id('view-main').hidden, false);
    assert.equal(id('translation').textContent, 'result 0');
    assert.equal(document.activeElement, id('translation'));
  }
});

test('Home/End stay within a page, Tab reaches tags and delete, text inputs keep their keys', async () => {
  const { id, document, keydown, emit } = await app();
  await emit('open-lexicon');
  const list = id('lex-list');
  keydown('ArrowDown');
  keydown('End');
  assert.equal(document.activeElement, list.lastElementChild.firstElementChild);
  keydown('Home');
  const first = list.firstElementChild;
  assert.equal(document.activeElement, first.firstElementChild);
  list.clientHeight = 0;
  assert.equal(keydown('PageDown'), false);
  list.clientHeight = 160;
  assert.equal(keydown('PageDown', { shiftKey: true }), false);
  assert.equal(document.activeElement, first.firstElementChild);
  assert.equal(first.firstElementChild.tagName, 'BUTTON');
  assert.equal(first.querySelector('.del').tabIndex, 0);
  assert.equal(list.lastElementChild.querySelector('.del').tabIndex, -1);
  keydown('Enter');
  assert.equal(first.firstElementChild['aria-expanded'], 'true');
  first.querySelector('.e-note').focus();
  for (const key of ['Home', 'End', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Enter', ' ']) assert.equal(keydown(key), false);
  const tag = first.querySelector('.tagchip');
  assert.equal(tag.tagName, 'BUTTON');
  tag.focus();
  keydown(' ');
  assert.equal(list.children.length, 1);
  assert.equal(document.activeElement, list.firstElementChild.firstElementChild);
  list.firstElementChild.querySelector('.del').focus();
  keydown('Enter');
  await flush();
  assert.equal(document.activeElement, list.firstElementChild.firstElementChild);
});

test('wordbook paging follows the viewport, keeps actions with focus and never rebuilds the current page', async () => {
  const data = Array.from({ length: 9 }, (_, i) => word('entry-' + i, i));
  const { id, document, keydown, emit } = await app('en', { lexicon_list: () => data });
  await emit('open-lexicon');
  const list = id('lex-list'), items = [...list.children];
  const tops = [37, 91, 157, 236, 275, 318, 404, 526, 597];
  let reads = 0, scrolled = false;
  items.forEach((item, i) => Object.defineProperty(item, 'offsetTop', {
    get() { assert.equal(scrolled, false); reads++; return tops[i]; },
  }));
  let scroll = 0;
  Object.defineProperty(list, 'scrollTop', {
    get: () => scroll, set(value) { scrolled = true; scroll = value; },
  });
  items[0].firstElementChild.focus();
  function move(key, height, index, repeat = false) {
    list.clientHeight = height;
    const from = items.findIndex(item => item.firstElementChild === document.activeElement);
    reads = 0;
    scrolled = false;
    assert.equal(keydown(key, { repeat }), true);
    assert.ok(reads <= Math.abs(index - from) + 2);
    assert.equal(scroll, tops[index] - tops[0]);
    assert.ok(document.activeElement === items[index].firstElementChild);
    items.forEach((item, i) => {
      assert.ok(list.children[i] === item);
      assert.equal(item.firstElementChild['aria-expanded'], 'false');
      for (const control of [item.firstElementChild, item.querySelector('.tagchip'), item.querySelector('.del')]) {
        assert.equal(control.tabIndex, index === i ? 0 : -1);
      }
    });
  }
  move('PageUp', 120, 0);
  move('PageDown', 120, 2);
  move('PageDown', 121, 4, true);
  move('PageDown', 10, 5);
  move('PageDown', 500, 8);
  move('PageDown', 500, 8, true);
  move('PageUp', 193, 6);
  move('PageUp', 180, 3, true);
});

test('wordbook paging yields to native reading, text selection, modifiers and action buttons', async () => {
  const { id, keydown, emit, document, window } = await app();
  await emit('open-lexicon');
  const list = id('lex-list'), item = list.firstElementChild, row = item.firstElementChild;
  list.clientHeight = 125;
  Object.defineProperty(item, 'offsetTop', { get() { assert.fail('unexpected layout read'); } });
  for (const control of [id('lex-search'), id('tab-words'), item.querySelector('.tagchip'), item.querySelector('.del')]) {
    control.focus();
    assert.equal(keydown('PageDown'), false);
    assert.ok(document.activeElement === control);
  }
  row.focus();
  for (const flags of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: true },
    { isComposing: true }, { keyCode: 229 }]) assert.equal(keydown('PageDown', flags), false);
  window.getSelection = () => ({ isCollapsed: false });
  assert.equal(keydown('PageDown'), false);
  window.getSelection = () => ({ isCollapsed: true });
  keydown('Enter');
  item.offsetHeight = 126;
  assert.equal(keydown('PageDown'), false);
  assert.equal(keydown('PageUp'), false);
  assert.ok(document.activeElement === row);
  assert.equal(list.scrollTop, 0);
});

test('wordbook jumps yield to editing, selection, other chords and history', async () => {
  const { id, document, emit, keydown, window } = await app('en', {
    lexicon_list: () => Array.from({ length: 41 }, (_, i) => word('word-' + i, i)),
  });
  await emit('open-lexicon');
  const list = id('lex-list'), item = list.firstElementChild, row = item.firstElementChild;
  row.focus();
  keydown('Enter');
  const meta = { metaKey: true };
  for (const control of [id('lex-search'), id('tab-words'), item.querySelector('.tagchip'),
    item.querySelector('.del'), item.querySelector('.e-note')]) {
    control.focus();
    assert.equal(keydown('End', meta), false);
    assert.ok(document.activeElement === control);
  }
  row.focus();
  for (const flags of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true },
    { isComposing: true }, { keyCode: 229 }]) assert.equal(keydown('End', { ...meta, ...flags }), false);
  window.getSelection = () => ({ isCollapsed: false });
  assert.equal(keydown('End', meta), false);
  assert.ok(document.activeElement === row);
  window.getSelection = () => ({ isCollapsed: true });
  await id('tab-history').click();
  list.firstElementChild.firstElementChild.focus();
  assert.equal(keydown('End', meta), false);
  assert.equal(list['aria-keyshortcuts'], 'PageUp PageDown');
});

test('wordbook jump hints track individual global bindings and late registration failures in every locale', async () => {
  for (const [i, ui_lang] of locales.entries()) {
    let finish;
    const { id, document, emit, keydown } = await start('index', {
      ui_lang, hotkey_capture: 'Cmd+Home', hotkey_clipboard: 'Ctrl+Home', hotkey_lens: 'Control+End',
    }, {
      lexicon_list: () => Array.from({ length: 41 }, (_, n) => word('word-' + n, n)),
      window_startup_status: () => ({ pinned: false }),
      hotkey_status: () => new Promise(resolve => { finish = resolve; }),
    });
    await emit('open-lexicon');
    const list = id('lex-list'), hint = id('list-keys');
    const prefix = [messages.listKeys[i], messages.wordPageKeys[i], messages.wordPageEdge[i]];
    const last = messages.wordLastKey[i].replace('{keys}', '⌘End');
    assert.equal(hint.textContent, [...prefix, last].join(' '));
    assert.equal(list['aria-keyshortcuts'], 'PageUp PageDown Meta+End');
    list.firstElementChild.firstElementChild.focus();
    assert.equal(keydown('End', { ctrlKey: true }), false);
    assert.equal(keydown('End', { metaKey: true }), true);
    const row = document.activeElement;
    assert.equal(keydown('Home', { metaKey: true }), false);
    assert.equal(keydown('Home', { ctrlKey: true }), false);
    finish(['shortcutFailed:0']);
    await flush();
    assert.ok(document.activeElement === row);
    assert.equal(hint.textContent, [...prefix, messages.wordFirstKey[i].replace('{keys}', '⌘Home'), last].join(' '));
    assert.equal(list['aria-keyshortcuts'], 'PageUp PageDown Meta+Home Meta+End');
    assert.equal(keydown('Home', { ctrlKey: true }), false);
    assert.equal(keydown('Home', { metaKey: true }), true);
    assert.ok(document.activeElement === list.firstElementChild.firstElementChild);
    assert.equal(list.firstElementChild.dataset.word, 'word-0');
  }
});

test('history follows pinned identities and focuses a neighbor or search after deletion', async () => {
  let data = records(3);
  const { id, document, emit, keydown } = await app('en', {
    history_list: () => ({ revision: 0, entries: structuredClone(data) }),
    history_batch: ({ action, selection: { ids: [id], revision } }) => {
      const row = data.splice(data.findIndex(h => h.id === id), 1)[0];
      if (action === 'pin') data.unshift({ ...row, pinned: true });
      else assert.equal(action, 'delete');
      return { changed: 1, snapshot: { revision: revision + 1, entries: structuredClone(data) } };
    },
  });
  await emit('open-lexicon');
  await id('tab-history').click();
  const list = id('lex-list');
  const act = async i => {
    const action = document.activeElement.closest('.lex-item').querySelectorAll('.h-act')[i];
    action.focus();
    await action.click();
  };
  keydown('ArrowUp');
  await act(1);
  assert.equal(document.activeElement, list.firstElementChild.firstElementChild);
  assert.equal(document.activeElement.querySelector('.src').textContent, 'text 2');
  await act(2);
  assert.equal(document.activeElement.querySelector('.src').textContent, 'text 0');
  keydown('End');
  await act(2);
  assert.equal(document.activeElement, list.firstElementChild.firstElementChild);
  await act(2);
  assert.equal(document.activeElement, id('lex-search'));
});

test('Esc unwinds only the visible view, preserves an editor and restores the launcher', async () => {
  const page = await app();
  const { document, keydown, id } = page;
  source(page, 'alpha');
  id('btn-edit').click();
  await id('btn-settings').click();
  assert.equal(document.activeElement, id('ui-lang'));
  assert.equal(id('btn-settings')['aria-pressed'], 'true');
  assert.equal(keydown('Escape', { keyCode: 229 }), false);
  keydown('Escape');
  assert.equal(document.activeElement, id('source'));
  assert.equal(id('source').hidden, false);
  keydown('Escape', { repeat: true });
  assert.equal(id('source').hidden, false);
  keydown('Escape');
  assert.equal(document.activeElement, id('btn-edit'));
  id('btn-book').focus();
  await id('btn-book').click();
  assert.equal(id('btn-book')['aria-pressed'], 'true');
  keydown('Escape');
  assert.equal(document.activeElement, id('btn-book'));
  assert.equal(id('btn-book')['aria-pressed'], 'false');
});

test('review leaves Space on buttons, moves focus on reveal and grade, and stops on completion', async () => {
  const stats = { today_reviewed: 1, daily_goal: 15, current_streak: 2 };
  const grades = [];
  const { id, document, keydown, emit } = await app('en', {
    echo_round: () => ({ cards: ['alpha', 'beta'].map(name => ({ ...word(name), preview: { again: 1, hard: 1, good: 1, easy: 4 } })), progress: stats }),
    echo_review_grade: args => { grades.push(args.grade); return stats; },
  });
  await emit('open-review');
  assert.equal(document.activeElement, id('rv-show'));
  id('rv-mode').focus();
  assert.equal(keydown(' '), false);
  assert.equal(id('rv-answer').hidden, true);
  id('rv-show').focus();
  keydown(' ');
  assert.equal(document.activeElement, id('rv-answer'));
  keydown('2');
  await flush();
  assert.equal(document.activeElement, id('rv-show'));
  keydown('Enter');
  document.querySelectorAll('.rv-grade')[2].focus();
  keydown(' ');
  await flush();
  assert.deepEqual(grades, ['hard', 'good']);
  assert.equal(document.activeElement, id('rv-done'));
  keydown(' ');
  assert.equal(document.activeElement, id('rv-done'));
});

test('list navigation reuses the row for its Tab stops and respects focus outside them', async () => {
  const { id, emit, keydown, document } = await app();
  await emit('open-lexicon');
  for (const tab of ['words', 'history']) {
    if (tab === 'history') await id('tab-history').click();
    const rows = id('lex-list').children;
    const buttons = rows.map(row => row.firstElementChild);
    buttons[1].focus();
    function move(key, index) {
      const button = document.activeElement, closest = button.closest;
      button.closest = () => assert.fail('redundant row lookup');
      assert.ok(keydown(key));
      button.closest = closest;
      assert.ok(document.activeElement === buttons[index]);
      for (const [i, row] of rows.entries()) {
        for (const control of row.stops) assert.equal(control.tabIndex, i === index ? 0 : -1);
      }
    }
    move('ArrowDown', 2);
    move('Home', 0);
    move('End', 2);
    move('ArrowUp', 1);
    for (const action of rows[0].stops.slice(1)) {
      action.focus();
      move('ArrowDown', 1);
    }
    if (tab === 'words') {
      buttons[0].click();
      buttons[2].focus();
      rows[0].querySelector('.e-star').focus();
      assert.ok(keydown('ArrowDown'));
      assert.ok(document.activeElement === buttons[1]);
    }
  }
  id('hist-select').focus();
  assert.equal(keydown('End'), false);
  assert.equal(document.activeElement, id('hist-select'));
  assert.ok(keydown('ArrowDown'));
  assert.equal(document.activeElement, id('lex-list').firstElementChild.firstElementChild);
});

test('list navigation reads an edge only for a jump or wrap', async () => {
  const { id, emit, keydown, document } = await app();
  await emit('open-lexicon');
  const list = id('lex-list');
  const edges = [];
  for (const name of ['firstElementChild', 'lastElementChild']) {
    const { get } = Object.getOwnPropertyDescriptor(list, name);
    Object.defineProperty(list, name, { get() { edges.push(name); return get.call(this); } });
  }
  for (const tab of ['words', 'history']) {
    if (tab === 'history') await id('tab-history').click();
    const rows = list.children;
    function move(key, index, edge) {
      edges.length = 0;
      assert.ok(keydown(key));
      assert.ok(document.activeElement === rows[index].firstElementChild);
      assert.deepEqual(edges, edge ? [edge] : []);
    }
    rows[0].firstElementChild.focus();
    move('ArrowDown', 1);
    rows[1].stops[1].focus();
    move('ArrowUp', 0);
    move('ArrowUp', 2, 'lastElementChild');
    move('ArrowDown', 0, 'firstElementChild');
    move('End', 2, 'lastElementChild');
    move('Home', 0, 'firstElementChild');
  }
});

test('arrow navigation uses sibling links without querying the whole history', async () => {
  const { id, emit, keydown, document } = await app('en', { history_list: () => ({ revision: 0, entries: records(120) }) });
  await emit('open-lexicon');
  await id('tab-history').click();
  const list = id('lex-list');
  list.querySelectorAll = () => assert.fail('unexpected full list query');
  for (const [key, index] of [['ArrowUp', 119], ['ArrowDown', 0], ['ArrowDown', 1], ['End', 119], ['Home', 0]]) {
    keydown(key);
    assert.equal(document.activeElement, list.children[index].firstElementChild);
    assert.equal(stop(list.children.map(item => item.firstElementChild)).length, 1);
  }
});

test('a late history reply cannot replace the wordbook after using Home on the tab strip', async () => {
  let resolveHistory;
  const data = new Promise(resolve => { resolveHistory = resolve; });
  const { id, document, keydown, emit } = await app('en', { history_list: () => data });
  await emit('open-lexicon');
  keydown('End');
  assert.equal(document.activeElement, id('tab-history'));
  keydown('Home');
  resolveHistory({ revision: 0, entries: records(5) });
  await flush();
  assert.equal(document.activeElement, id('tab-words'));
  assert.equal(id('lex-list').firstElementChild.dataset.word, 'alpha');
  assert.equal(id('lex-panel')['aria-labelledby'], 'tab-words');
  assert.equal(id('lex-list')['aria-keyshortcuts'], 'PageUp PageDown');
  assert.equal(id('list-keys').textContent, messages.listKeys[0] + ' ' + messages.wordPageKeys[0]);
  const filter = document.querySelectorAll('#lex-filters .fpill');
  filter[1].click();
  assert.equal(filter[0]['aria-pressed'], 'false');
  assert.equal(filter[1]['aria-pressed'], 'true');
});

test('long captures defer decoration and retain a single focus stop and keyboard lookup across batches', async () => {
  const main = await app();
  const { id, document, keydown, renderFrame, emit } = main;
  const text = 'word '.repeat(2070) + 'last';
  emit('glance', { kind: 'source', mode: 'translate', text, ocrMs: 10, id: 1 });
  const view = id('source-view');
  assert.equal(view.tabIndex, 0);
  renderFrame();
  renderFrame();
  assert.equal(view.tabIndex, -1);
  assert.equal(view.children.length, 2071);
  view.firstElementChild.focus();
  keydown('End');
  assert.equal(document.activeElement, view.lastElementChild);
  keydown('ArrowLeft');
  assert.equal(document.activeElement, view.children[2069]);
  assert.equal(stop(view.children).length, 1);
  keydown('Enter');
  await flush();
  keydown('Escape');
  assert.equal(document.activeElement, view.children[2069]);
  assert.equal(view.textContent, text);
});
