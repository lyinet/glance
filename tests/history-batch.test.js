const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const locales = ['en', 'zh-CN', 'zh-TW'];

const entries = [
  { id: '9007199254740993', pinned: true, source: 'sample-1', app: 'Books', mode: 'dict' },
  { id: '3', pinned: false, source: 'sample-2', app: 'Mail', mode: 'translate' },
  { id: '2', pinned: false, source: 'different', app: 'Books', mode: 'dict' },
  { id: '1', pinned: false, source: 'other', app: 'Other', mode: 'translate' },
].map((h, i) => ({ ...h, ts: 10 - i, result: 'text ' + i }));

async function history(overrides = {}, ui_lang = 'en', config = {}) {
  const calls = [];
  let revision = 5, data = structuredClone(entries);
  const snapshot = () => ({ entries: structuredClone(data), revision, limit: 200 });
  const page = await start('index', { ui_lang, ...config }, {
    lexicon_list: () => [],
    history_list: snapshot,
    history_batch(args) {
      calls.push(structuredClone(args));
      assert.equal(args.selection.revision, revision++);
      const ids = args.selection.ids;
      let changed = 0;
      data = data.filter(h => {
        if (!ids.includes(h.id)) return true;
        if (args.action === 'delete') { changed++; return false; }
        const pin = args.action === 'pin';
        if (h.pinned !== pin) changed++;
        h.pinned = pin;
        return true;
      }).sort((a, b) => b.pinned - a.pinned || b.ts - a.ts);
      return { snapshot: snapshot(), changed, removed: args.action === 'delete' ? changed : 0 };
    },
    history_export(args) {
      calls.push(structuredClone(args));
      return 'sample.csv';
    },
    ...overrides,
  });
  await page.emit('open-lexicon');
  await page.id('tab-history').click();
  const { id, document } = page;
  return {
    ...page, calls, click: action => id('hist-' + action).click(),
    row: i => id('lex-list').children[i].firstElementChild,
    filter: name => document.querySelectorAll('#hist-filters .fpill').find(n => n.dataset.hfilter === name).click(),
    search(query) { id('lex-search').value = query; id('lex-search').oninput(); },
  };
}

test('selecting rows uses keyboard, one focus stop, and reversible selection without opening the result', async () => {
  const { id, row, keydown, click, document } = await history();
  click('select');
  assert.equal(document.activeElement, row(0));
  assert.equal(id('hist-clear').hidden, true);
  assert.equal(id('hist-export').hidden, true);
  assert.equal(id('hist-delete').disabled, true);
  keydown(' ');
  assert.equal(row(0)['aria-pressed'], 'true');
  assert.equal(id('hist-pin').disabled, true);
  assert.equal(id('hist-unpin').disabled, false);
  keydown('ArrowDown');
  keydown('Enter');
  assert.equal(row(1)['aria-pressed'], 'true');
  assert.equal(row(0).tabIndex, -1);
  assert.equal(row(1).tabIndex, 0);
  assert.equal(id('lex-stats').textContent, '2 of 4 selected');
  assert.equal(id('lex-list').querySelectorAll('.h-act').length, 0);
  click('all');
  assert.equal(id('hist-all').textContent, 'Deselect all');
  click('all');
  assert.equal(id('hist-csv').disabled, true);
  keydown('Escape');
  assert.equal(document.activeElement, id('hist-select'));
  assert.equal(row(0)['aria-expanded'], 'false');
  assert.equal(id('view-lexicon').hidden, false);
});

test('history selection keeps the current button, one Tab stop and localized pinned names across mode changes', async () => {
  for (const [i, lang] of locales.entries()) {
    const { id, row, document, keydown, calls } = await history({}, lang);
    const list = id('lex-list');
    const buttons = entries.map((_, index) => row(index));
    const actions = list.querySelectorAll('.h-act');
    const stats = id('lex-stats').textContent;
    const pinned = [messages.pinned[i], entries[0].source, entries[0].result].join(' · ');
    assert.equal(id('hist-select')['aria-describedby'], 'hist-keys');
    const hint = messages.histKeys[i] + ' ' + messages.histAllKeys[i].replace('{keys}', '⌘A / Ctrl+A');
    assert.equal(id('hist-keys').textContent, hint);
    row(2).focus();
    keydown('Enter');
    assert.equal(row(2)['aria-expanded'], 'true');
    for (const index of [2, 3]) {
      id('hist-select').focus();
      keydown('Enter');
      assert.ok(document.activeElement === buttons[index]);
      assert.equal(id('list-keys').textContent, hint);
      assert.equal(list.querySelectorAll('.h-act').length, 0);
      assert.equal(row(0)['aria-label'], pinned);
      for (const [j, button] of buttons.entries()) {
        assert.ok(row(j) === button);
        assert.equal(button.tabIndex, j === index ? 0 : -1);
        assert.equal(button['aria-pressed'], 'false');
        assert.equal(button['aria-expanded'], undefined);
      }
      list.children[index].ondblclick?.({ target: buttons[index] });
      assert.equal(id('view-lexicon').hidden, false);
      keydown('End');
      keydown(' ');
      assert.equal(row(3)['aria-pressed'], 'true');
      keydown('Escape');
      assert.ok(document.activeElement === id('hist-select'));
      assert.equal(id('list-keys').textContent, messages.listKeys[i] + ' ' + messages.histPageKeys[i]);
      assert.equal(id('lex-stats').textContent, stats);
      assert.equal(row(0)['aria-label'], pinned);
      const restored = list.querySelectorAll('.h-act');
      assert.equal(restored.length, actions.length);
      assert.ok(restored.every((action, j) => action === actions[j]));
      for (const [j, item] of list.children.entries()) {
        const controls = item.querySelectorAll('.h-act');
        assert.equal(controls.length, 3);
        assert.ok(controls.every(action => action.tabIndex === (j === 3 ? 0 : -1)));
      }
      for (const [j, button] of buttons.entries()) {
        assert.ok(row(j) === button);
        assert.equal(button.tabIndex, j === 3 ? 0 : -1);
        assert.equal(button['aria-expanded'], 'false');
        assert.equal(button['aria-pressed'], undefined);
      }
    }
    assert.equal(calls.length, 0);
    actions[9].focus();
    keydown('Enter');
    assert.equal(id('translation').textContent, entries[3].result);
  }
});

test('select all from a history row keeps focus and respects filters, display order and pinned counts', async () => {
  for (const [i, lang] of locales.entries()) {
    const { id, row, click, filter, keydown, document, calls } = await history({}, lang);
    filter('dict');
    click('select');
    keydown('End');
    const all = id('hist-all'), last = row(1);
    assert.equal(all['aria-controls'], 'lex-list');
    assert.equal(all['aria-keyshortcuts'], 'Meta+A Control+A');
    assert.equal(keydown('a', { metaKey: true }), true);
    assert.equal(all['aria-keyshortcuts'], undefined);
    assert.equal(all.textContent, messages.histNone[i]);
    assert.equal(keydown('A', { ctrlKey: true }), true);
    assert.ok(document.activeElement === last);
    assert.equal(last.tabIndex, 0);
    assert.equal(row(0).tabIndex, -1);
    assert.equal(id('lex-stats').textContent, messages.histCount[i].replace('{count}', 2).replace('{total}', 2));
    keydown('Home');
    keydown(' ');
    assert.equal(id('hist-unpin').disabled, true);
    assert.equal(id('hist-pin').disabled, false);
    await click('csv');
    assert.deepEqual(calls[0].selection.ids, ['2']);
    assert.equal(keydown('a', { ctrlKey: true }), true);
    assert.equal(id('hist-unpin').disabled, false);
    await click('csv');
    assert.deepEqual(calls[1].selection.ids, [entries[0].id, '2']);
    filter('all');
    assert.equal(id('hist-csv').disabled, true);
    for (let j = 0; j < entries.length; j++) assert.equal(row(j)['aria-pressed'], 'false');
  }
});

const pageKeys = 'PageUp PageDown';
const rangeKeys = pageKeys + ' Shift+ArrowUp Shift+ArrowDown Shift+Home Shift+End Shift+PageUp Shift+PageDown';

test('history pages follow the current viewport and variable row heights without rebuilding or wrapping', async () => {
  const data = Array.from({ length: 8 }, (_, i) => ({ ...entries[1], id: String(10 - i), ts: 10 - i }));
  for (const [i, lang] of locales.entries()) {
    const { id, row, document, keydown, calls } = await history({
      history_list: () => ({ entries: data, revision: 1, limit: 20 }),
    }, lang);
    const list = id('lex-list'), buttons = list.children.map(item => item.firstElementChild);
    assert.equal(list['aria-keyshortcuts'], pageKeys);
    assert.equal(id('list-keys').textContent, messages.listKeys[i] + ' ' + messages.histPageKeys[i]);
    assert.match(messages.histPageKeys[i], /Page Up.*Page Down/);
    assert.match(messages.histKeys[i], /Page Up.*Page Down/);
    const tops = [30, 80, 150, 200, 270, 330, 390, 460];
    list.clientHeight = 120;
    let reads = 0;
    list.children.forEach((item, j) => {
      Object.defineProperty(item, 'offsetTop', { get() { reads++; return tops[j]; } });
    });
    function page(key, index, repeat = false) {
      reads = 0;
      assert.equal(keydown(key, { repeat }), true);
      assert.ok(document.activeElement === buttons[index]);
      assert.ok(reads <= 4);
      buttons.forEach((button, j) => {
        assert.ok(button === row(j));
        assert.equal(button.tabIndex, index === j ? 0 : -1);
        assert.equal(button['aria-expanded'], 'false');
        for (const action of list.children[j].querySelectorAll('.h-act')) {
          assert.equal(action.tabIndex, button.tabIndex);
        }
      });
    }
    row(0).focus();
    page('PageUp', 0);
    page('PageDown', 2);
    assert.equal(list.scrollTop, 120);
    page('PageDown', 4, true);
    list.clientHeight = 105;
    page('PageUp', 3);
    assert.equal(list.scrollTop, 170);
    list.clientHeight = 25;
    page('PageDown', 4);
    list.clientHeight = 120;
    page('PageDown', 6);
    page('PageDown', 7);
    page('PageDown', 7, true);
    page('PageUp', 6);
    assert.deepEqual(calls, []);
    await id('tab-words').click();
    assert.equal(list['aria-keyshortcuts'], undefined);
    assert.equal(id('list-keys').textContent, messages.listKeys[i]);
  }
});

test('Shift paging crosses the anchor, keeps earlier choices and publishes only changed totals', async () => {
  for (const [i, lang] of locales.entries()) {
    const { id, row, click, keydown, document, calls } = await history({}, lang);
    const list = id('lex-list'), stats = id('lex-stats');
    list.clientHeight = 100;
    list.children.forEach((item, j) => { item.offsetTop = j * 50; });
    click('select');
    row(3).click();
    row(1).focus();
    let writes = 0, text = stats.textContent;
    Object.defineProperty(stats, 'textContent', {
      get: () => text, set(value) { writes++; text = value; },
    });
    function move(key, focus, selected, shiftKey = true, repeat = false) {
      const expected = messages.histCount[i].replace('{count}', selected.length).replace('{total}', 4);
      const updates = Number(text !== expected);
      writes = 0;
      assert.equal(keydown(key, { shiftKey, repeat }), true);
      assert.ok(document.activeElement === row(focus));
      assert.equal(writes, updates);
      assert.equal(text, expected);
      assert.equal(id('hist-unpin').disabled, !selected.includes(0));
      for (let j = 0; j < entries.length; j++) {
        assert.equal(row(j).tabIndex, j === focus ? 0 : -1);
        assert.equal(row(j)['aria-pressed'], String(selected.includes(j)));
      }
    }
    move('PageDown', 3, [1, 2, 3]);
    move('PageDown', 3, [1, 2, 3], true, true);
    move('PageUp', 1, [1, 3]);
    move('ArrowUp', 0, [0, 1, 3]);
    move('PageDown', 2, [1, 2, 3]);
    move('PageUp', 0, [0, 1, 3]);
    move('PageDown', 2, [0, 1, 3], false);
    move('PageDown', 3, [0, 1, 2, 3]);
    move('PageUp', 1, [0, 1, 2, 3]);
    await click('csv');
    assert.deepEqual(calls[0].selection.ids, entries.map(h => h.id));
  }
});

test('history paging leaves native scrolling, editing and modified keys alone', async () => {
  const { id, row, click, keydown, document, window, search } = await history();
  const list = id('lex-list');
  row(0).focus();
  list.clientHeight = 0;
  assert.equal(keydown('PageDown'), false);
  list.clientHeight = 120;
  list.children.forEach((item, j) => { item.offsetTop = j * 60; });
  assert.equal(keydown('PageDown', { shiftKey: true }), false);
  keydown('Enter');
  list.firstElementChild.offsetHeight = 200;
  assert.equal(keydown('PageDown'), false);
  keydown('Enter');
  list.firstElementChild.querySelector('.h-act').focus();
  assert.equal(keydown('PageDown'), false);
  click('select');
  window.getSelection = () => assert.fail('unrelated keys must leave the selection alone');
  assert.equal(keydown('Tab', { shiftKey: true }), false);
  assert.equal(keydown('Shift', { shiftKey: true }), false);
  for (const shiftKey of [false, true]) {
    for (const flags of [{ isComposing: true }, { keyCode: 229 }, { altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      assert.equal(keydown('PageDown', { shiftKey, ...flags }), false);
    }
    keydown('PageDown', { shiftKey, defaultPrevented: true });
    window.getSelection = () => ({ isCollapsed: false });
    assert.equal(keydown('PageDown', { shiftKey }), false);
    window.getSelection = () => ({ isCollapsed: true });
    assert.ok(document.activeElement === row(0));
    for (const name of ['lex-search', 'hist-all', 'tab-history']) {
      id(name).focus();
      assert.equal(keydown('PageDown', { shiftKey }), false);
    }
    row(0).focus();
  }
  assert.equal(list.scrollTop, 0);
  assert.equal(id('hist-delete').disabled, true);
  search('nothing matches');
  assert.equal(keydown('PageDown'), false);
  assert.equal(keydown('PageUp', { shiftKey: true }), false);
});

test('Shift selects only visible history, keeps one Tab stop and reports pinned counts in all locales', async () => {
  for (const [i, lang] of locales.entries()) {
    const { id, row, click, filter, keydown, document, calls } = await history({}, lang);
    const list = id('lex-list');
    filter('dict');
    const first = row(0), last = row(1);
    last.focus();
    assert.equal(keydown('Home', { shiftKey: true }), false);
    assert.equal(list['aria-keyshortcuts'], pageKeys);
    click('select');
    assert.match(id('hist-keys').textContent, /Shift/);
    assert.equal(id('list-keys').textContent, id('hist-keys').textContent);
    assert.equal(list['aria-keyshortcuts'], rangeKeys);
    assert.equal(keydown('Home', { shiftKey: true }), true);
    assert.ok(document.activeElement === first);
    assert.equal(keydown('End', { shiftKey: true }), true);
    assert.ok(document.activeElement === last);
    assert.equal(first['aria-pressed'], 'false');
    list.clientHeight = 200;
    list.children[0].offsetTop = 0;
    list.children[1].offsetTop = 60;
    assert.equal(keydown('PageUp', { shiftKey: true }), true);
    assert.ok(document.activeElement === first && first === row(0) && last === row(1));
    assert.deepEqual([first.tabIndex, last.tabIndex], [0, -1]);
    assert.equal(id('hist-all').textContent, messages.histNone[i]);
    assert.equal(id('lex-stats').textContent, messages.histCount[i].replace('{count}', 2).replace('{total}', 2));
    assert.equal(id('hist-pin').disabled, false);
    assert.equal(id('hist-unpin').disabled, false);
    click('delete');
    assert.equal(list['aria-keyshortcuts'], undefined);
    assert.equal(id('list-keys').textContent, '');
    assert.equal(id('hist-warning').textContent, messages.histDeletePrompt[i].replace('{count}', 2).replace('{pinned}', 1));
    last.focus();
    assert.equal(keydown('Home', { shiftKey: true }), false);
    assert.equal(keydown('PageUp', { shiftKey: true }), false);
    assert.equal(keydown('PageUp'), false);
    assert.equal(id('hist-confirm').hidden, false);
    keydown('Escape');
    assert.equal(list['aria-keyshortcuts'], rangeKeys);
    assert.equal(id('list-keys').textContent, id('hist-keys').textContent);
    await click('csv');
    assert.deepEqual(calls[0].selection.ids, [entries[0].id, '2']);
    keydown('Escape');
    assert.equal(list['aria-keyshortcuts'], pageKeys);
  }
});

test('ranges preserve preselected rows across reversals and publish at most one count per key', async () => {
  const { id, row, click, keydown, document } = await history();
  click('select');
  row(2).click();
  row(1).focus();
  const stats = id('lex-stats'), status = [stats.textContent], writes = [];
  Object.defineProperty(stats, 'textContent', {
    get: () => status.at(-1), set: value => status.push(value),
  });
  const buttons = entries.map((_, i) => row(i));
  const controls = [];
  for (const name of ['pin', 'unpin', 'delete', 'csv']) {
    const button = id('hist-' + name);
    let disabled = button.disabled;
    Object.defineProperty(button, 'disabled', {
      get: () => disabled, set(value) { controls.push(name); disabled = value; },
    });
  }
  buttons.forEach((button, i) => {
    const set = button.setAttribute;
    button.setAttribute = (key, value) => {
      if (key === 'aria-pressed') writes.push(i);
      set.call(button, key, value);
    };
  });
  function move(key, index, selected, changed, repeat = false) {
    const count = status.length;
    assert.equal(keydown(key, { shiftKey: true, repeat }), true);
    assert.ok(document.activeElement === buttons[index]);
    assert.deepEqual(writes.splice(0).sort(), changed);
    assert.ok(status.length - count <= 1);
    assert.equal(stats.textContent, selected.length + ' of 4 selected');
    assert.equal(id('hist-unpin').disabled, !selected.includes(0));
    buttons.forEach((button, i) => {
      assert.equal(button.tabIndex, i === index ? 0 : -1);
      assert.equal(button['aria-pressed'], String(selected.includes(i)));
    });
  }
  move('End', 3, [1, 2, 3], [1, 3]);
  move('ArrowDown', 3, [1, 2, 3], [], true);
  move('ArrowUp', 2, [1, 2], [3]);
  move('ArrowUp', 1, [1, 2], [], true);
  move('ArrowUp', 0, [0, 1, 2], [0], true);
  move('Home', 0, [0, 1, 2], []);
  move('End', 3, [1, 2, 3], [0, 3]);
  move('Home', 0, [0, 1, 2], [0, 3]);
  assert.deepEqual(status, [1, 3, 2, 3].map(n => n + ' of 4 selected'));
  assert.deepEqual(controls, ['unpin', 'unpin', 'unpin']);
});

test('a range stops at the only match and empty results remove the shortcut hint', async () => {
  const { id, row, click, search, keydown, document } = await history();
  search('sample-1');
  click('select');
  id('lex-list').clientHeight = 100;
  for (const key of ['PageDown', 'PageUp', 'ArrowUp', 'ArrowDown', 'Home', 'End']) {
    assert.equal(keydown(key, { shiftKey: true }), true);
    assert.ok(document.activeElement === row(0));
    assert.equal(row(0)['aria-pressed'], 'true');
  }
  assert.equal(id('hist-pin').disabled, true);
  assert.equal(id('hist-unpin').disabled, false);
  search('nothing matches');
  assert.equal(id('lex-list')['aria-keyshortcuts'], undefined);
  assert.equal(id('list-keys').textContent, '');
  assert.equal(keydown('End', { shiftKey: true }), false);
  search('');
  assert.equal(id('lex-list')['aria-keyshortcuts'], rangeKeys);
  assert.equal(id('hist-delete').disabled, true);
});

test('ordinary navigation, focus changes, single and bulk choices and search start a fresh range', async () => {
  const { id, row, click, search, keydown } = await history();
  const shift = key => keydown(key, { shiftKey: true });
  const selected = () => id('lex-list').children.flatMap((item, i) =>
    item.firstElementChild['aria-pressed'] === 'true' ? [i] : []);
  click('select');
  shift('ArrowDown');
  keydown('ArrowDown');
  shift('End');
  assert.deepEqual(selected(), [0, 1, 2, 3]);
  keydown(' ');
  shift('Home');
  shift('End');
  assert.deepEqual(selected(), [0, 1, 2, 3]);
  click('all');
  shift('Home');
  keydown('a', { ctrlKey: true });
  shift('End');
  assert.deepEqual(selected(), [0, 1, 2, 3]);
  click('all');
  click('all');
  row(0).click();
  row(2).focus();
  shift('Home');
  shift('End');
  assert.deepEqual(selected(), [1, 2, 3]);
  shift('Home');
  id('hist-done').focus();
  row(0).focus();
  shift('End');
  assert.deepEqual(selected(), [0, 1, 2, 3]);
  search('sample');
  row(1).focus();
  shift('Home');
  assert.deepEqual(selected(), [0, 1]);
  shift('ArrowDown');
  assert.deepEqual(selected(), [1]);
  assert.equal(id('hist-unpin').disabled, true);
  search('');
  assert.deepEqual(selected(), []);
  await id('tab-words').click();
  assert.equal(id('lex-list')['aria-keyshortcuts'], undefined);
});

test('range keys yield to input, other controls, selected text, composition and modified shortcuts', async () => {
  const { id, row, click, keydown, window } = await history();
  click('select');
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
    assert.equal(keydown('End', { shiftKey: true, ...flags }), false);
  }
  keydown('End', { shiftKey: true, defaultPrevented: true });
  window.getSelection = () => ({ isCollapsed: false });
  assert.equal(keydown('ArrowDown', { shiftKey: true }), false);
  window.getSelection = () => ({ isCollapsed: true });
  for (const name of ['lex-search', 'hist-done', 'hist-all', 'tab-history']) {
    id(name).focus();
    assert.equal(keydown('End', { shiftKey: true }), false);
  }
  assert.equal(id('hist-delete').disabled, true);
  row(0).focus();
  assert.equal(keydown('ArrowRight', { shiftKey: true }), false);
  assert.equal(keydown('ArrowDown', { shiftKey: true }), true);
  assert.equal(id('hist-delete').disabled, false);
});

test('select all only changes missing pressed states and announces the new count once', async () => {
  const { id, row, click, keydown } = await history();
  click('select');
  const writes = [], status = [], stats = id('lex-stats');
  Object.defineProperty(stats, 'textContent', {
    get: () => status.at(-1), set: value => status.push(value),
  });
  entries.forEach((_, i) => {
    const button = row(i), set = button.setAttribute;
    button.setAttribute = (key, value) => {
      if (key === 'aria-pressed') writes.push([i, value]);
      set.call(button, key, value);
    };
  });
  row(2).click();
  writes.length = 0;
  click('all');
  assert.deepEqual(writes, [[0, 'true'], [1, 'true'], [3, 'true']]);
  row(0).click();
  writes.length = 0;
  click('all');
  keydown('a', { metaKey: true });
  assert.deepEqual(writes, [[0, 'true']]);
  assert.deepEqual(status, [1, 4, 3, 4].map(n => n + ' of 4 selected'));
  writes.length = 0;
  click('all');
  assert.deepEqual(writes, entries.map((_, i) => [i, 'false']));
  assert.equal(id('hist-delete').disabled, true);
  assert.equal(id('hist-unpin').disabled, true);
});

test('select all yields to text selection, search, composition, other shortcuts and confirmations', async () => {
  const { id, row, click, keydown, window } = await history({}, 'en', { hotkey_capture: 'CommandOrControl+A' });
  const select = (flags = {}) => keydown('a', { ctrlKey: true, ...flags });
  row(0).focus();
  assert.equal(select(), false);
  click('select');
  assert.equal(id('hist-all')['aria-keyshortcuts'], 'Control+A');
  assert.ok(!id('list-keys').textContent.includes('⌘A'));
  assert.equal(keydown('a', { metaKey: true }), false);
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }, { altKey: true },
    { metaKey: true }, { defaultPrevented: true }]) select(flags);
  select({ repeat: true });
  window.getSelection = () => ({ isCollapsed: false });
  assert.equal(select(), false);
  window.getSelection = () => ({ isCollapsed: true });
  for (const name of ['lex-search', 'hist-done', 'tab-history']) {
    id(name).focus();
    assert.equal(select(), false);
  }
  assert.equal(id('hist-delete').disabled, true);
  row(0).focus();
  keydown(' ');
  click('delete');
  row(1).focus();
  assert.equal(select(), false);
  assert.equal(id('hist-confirm').hidden, false);
  assert.equal(row(1)['aria-pressed'], 'false');
  keydown('Escape');
  id('hist-all').focus();
  assert.equal(select(), true);
  assert.equal(row(1)['aria-pressed'], 'true');
  keydown('Escape');
  assert.equal(id('hist-all')['aria-keyshortcuts'], undefined);
});

test('history omits both local shortcuts when both are assigned globally', async () => {
  const { id, click, keydown } = await history({}, 'zh-TW', {
    hotkey_capture: 'CommandOrControl+A', hotkey_clipboard: 'Control+A',
  });
  click('select');
  assert.equal(id('hist-all')['aria-keyshortcuts'], undefined);
  assert.equal(id('list-keys').textContent, messages.histKeys[2]);
  assert.equal(keydown('a', { metaKey: true }), false);
  assert.equal(keydown('a', { ctrlKey: true }), false);
  assert.equal(id('hist-delete').disabled, true);
  click('all');
  assert.equal(id('hist-delete').disabled, false);
});

test('changing selection from a confirmation keeps focus on the row and cancels the pending deletion', async () => {
  const { id, click, row, calls, document, keydown } = await history();
  click('select');
  keydown(' ');
  click('delete');
  assert.ok(document.activeElement === id('hist-dismiss'));
  keydown('ArrowDown');
  keydown('Enter');
  assert.ok(document.activeElement === row(0));
  assert.equal(id('hist-confirm').hidden, true);
  assert.equal(id('hist-delete').disabled, true);
  assert.equal(id('lex-stats').textContent, '0 of 4 selected');
  await click('apply');
  assert.equal(calls.length, 0);
});

test('the live region announces one count per change without repeating it for confirmations', async () => {
  const { id, click, keydown } = await history();
  const stats = id('lex-stats');
  const writes = [stats.textContent];
  Object.defineProperty(stats, 'textContent', {
    get: () => writes.at(-1),
    set: value => writes.push(value),
  });
  click('select');
  keydown(' ');
  click('delete');
  keydown('Escape');
  keydown('Escape');
  assert.deepEqual(writes.slice(1), ['0 of 4 selected', '1 of 4 selected', writes[0]]);
});

test('live search reuses matching buttons and restores navigation and actions after backspace', async () => {
  for (const lang of locales) {
    const { id, row, search, document, keydown, calls } = await history({}, lang);
    const list = id('lex-list'), input = id('lex-search');
    const first = row(0), second = row(1), third = row(2);
    const pin = list.children[2].querySelectorAll('.h-act')[1];
    third.click();
    input.focus();
    search('BOO');
    assert.ok(row(0) === first);
    assert.ok(row(1) === third);
    assert.equal(third['aria-expanded'], 'false');
    assert.equal(third.parent.classList.contains('open'), false);
    assert.ok(document.activeElement === input);
    assert.ok(list.lastElementChild.nextElementSibling === null);
    assert.equal(keydown('ArrowDown'), false);
    assert.ok(document.activeElement === input);
    first.focus();
    keydown('ArrowDown');
    assert.ok(document.activeElement === third);
    keydown('ArrowDown');
    assert.ok(document.activeElement === first);
    input.focus();
    search('books');
    search('no hits');
    assert.equal(list.children.length, 0);
    search('');
    assert.ok(row(1) === second);
    assert.ok(row(2) === third);
    assert.equal(list.querySelectorAll('.h-act').length, 12);
    assert.ok(list.children[2].querySelectorAll('.h-act')[1] === pin);
    assert.deepEqual(list.children.map(item => item.entryIndex), [0, 1, 2, 3]);
    pin.focus();
    await pin.click();
    assert.deepEqual(calls, [{ action: 'pin', selection: { revision: 5, ids: ['2'] } }]);
    assert.equal(list.children[1].entryKey, '2');
    assert.ok(row(1) !== third);
  }
});

test('history search keeps a single set of focus stops across repeat, clear and mode changes', async () => {
  const { id, row, search, click, document } = await history();
  const list = id('lex-list'), input = id('lex-search');
  const item = list.children[2], stops = item.stops, focus = row(2).onfocus;
  for (let i = 0; i < 3; i++) {
    input.focus();
    search('different');
    search(' DIFFERENT ');
    assert.ok(list.children[0] === item && item.stops === stops && row(0).onfocus === focus);
    assert.equal(stops.length, 4);
    assert.ok(stops.every(control => control.tabIndex === 0));
    assert.ok(document.activeElement === input);
    click('select');
    assert.equal(stops.length, 1);
    row(0).click();
    search('different');
    assert.equal(row(0)['aria-pressed'], 'false');
    search('sample');
    click('done');
    search('');
    assert.ok(row(2).onfocus === focus && item.stops === stops);
    assert.equal(new Set(stops).size, 4);
    assert.equal(stops.length, 4);
    assert.ok(stops.every(control => control.tabIndex === -1));
    stops[2].focus();
    assert.ok(stops.every(control => control.tabIndex === 0));
  }
});

test('reused history labels follow elapsed minutes, clock rollback and locale after being hidden', async () => {
  const ts = 1700000000;
  const { id, search, window } = await history({
    history_list: () => ({ entries: [{ ...entries[0], ts }], revision: 1 }),
  });
  let now;
  window.Date = class extends Date { static now() { return now * 1000; } };
  const meta = id('lex-list').firstElementChild.lastElementChild.firstElementChild;
  for (const seconds of [59, 60, 3599, 3600, 86400, 2591999, 2592000, 30]) {
    search('missing');
    now = ts + seconds;
    // Return to English so a time-only change also crosses the cache boundary.
    for (const i of [0, 1, 2, 0]) {
      const lang = locales[i];
      window.GlanceI18n.apply(lang);
      search('books');
      assert.ok(meta.textContent.endsWith(window.GlanceHelpers.ago(ts, now)), lang + '/' + seconds);
      assert.ok(meta.textContent.includes(messages.pinned[i]));
    }
  }
});

test('search restores hidden rows in the active mode and drops selection and confirmation', async () => {
  const { id, click, row, search, filter, calls } = await history();
  const first = row(0), second = row(1);
  search('books');
  click('select');
  click('all');
  click('delete');
  search(' books ');
  assert.equal(id('hist-confirm').hidden, true);
  assert.equal(first['aria-pressed'], 'false');
  search('');
  assert.ok(row(1) === second);
  assert.equal(second['aria-pressed'], 'false');
  assert.equal(second['aria-expanded'], undefined);
  assert.equal(id('lex-list').querySelectorAll('.h-act').length, 0);
  filter('translate');
  click('done');
  filter('all');
  assert.ok(row(0) === first);
  assert.equal(first['aria-pressed'], undefined);
  assert.equal(first['aria-expanded'], 'false');
  assert.equal(id('lex-list').querySelectorAll('.h-act').length, 12);
  await click('export');
  assert.deepEqual(calls, [{ selection: { revision: 5, ids: entries.map(h => h.id) } }]);
});

test('reloading history replaces cached text and buttons even for the same IDs and revision', async () => {
  let reads = 0;
  const { id, search, row, click, calls } = await history({
    history_list: () => ({ revision: 5, entries: [{ ...entries[0], source: ++reads === 1 ? 'before' : 'after' }] }),
  });
  const previous = row(0);
  search('before');
  await id('tab-words').click();
  await id('tab-history').click();
  assert.equal(id('lex-list').children.length, 0);
  await click('export');
  assert.deepEqual(calls[0].selection, { revision: 5, ids: [] });
  search('after');
  assert.ok(row(0) !== previous);
  assert.equal(row(0).firstElementChild.textContent, 'after');
  assert.equal(reads, 2);
});

test('search during selection restores actions for the filtered rows and handles an empty result', async () => {
  const { id, click, row, search, calls, document, keydown } = await history();
  click('select');
  click('all');
  search('different');
  const match = row(0);
  assert.equal(match['aria-pressed'], 'false');
  assert.equal(id('lex-list').querySelectorAll('.h-act').length, 0);
  click('done');
  assert.ok(match === row(0));
  const actions = id('lex-list').querySelectorAll('.h-act');
  assert.equal(actions.length, 3);
  actions[1].focus();
  await actions[1].click();
  assert.deepEqual(calls, [{ action: 'pin', selection: { revision: 5, ids: ['2'] } }]);
  click('select');
  search('no match');
  keydown('Escape');
  assert.equal(id('hist-select').disabled, true);
  assert.ok(document.activeElement === id('lex-search'));
  assert.equal(id('lex-list').children.length, 0);
});

test('filtered select all never includes hidden rows, and pin and unpin set explicit states in one call', async () => {
  const { id, row, click, filter, calls, document } = await history();
  filter('dict');
  click('select');
  click('all');
  await click('pin');
  assert.deepEqual(calls, [{ action: 'pin', selection: { revision: 5, ids: [entries[0].id, '2'] } }]);
  assert.equal(id('lex-stats').textContent, 'Pinned · 1');
  assert.equal(document.activeElement, id('hist-select'));
  filter('pinned');
  click('select');
  click('all');
  assert.equal(id('hist-pin').disabled, true);
  await click('unpin');
  assert.deepEqual(calls[1], { action: 'unpin', selection: { revision: 6, ids: [entries[0].id, '2'] } });
  assert.equal(id('lex-list').children.length, 0);
  assert.equal(document.activeElement, id('lex-search'));
  filter('all');
  assert.equal(row(0)['aria-expanded'], 'false');
  assert.equal(id('lex-list').children.length, 4);
});

test('selected CSV uses display order and exact large IDs, filtered CSV uses the displayed Unicode matches', async () => {
  const { click, search, row, calls } = await history();
  click('select');
  row(2).click();
  row(0).click();
  await click('csv');
  assert.equal(row(2)['aria-pressed'], 'true');
  assert.deepEqual(calls[0].selection, { revision: 5, ids: [entries[0].id, '2'] });
  click('done');
  for (const [query, ids] of [['\u0085', []], ['\uFEFFsample-1', [entries[0].id]], ['  BOOKS ', [entries[0].id, '2']]]) {
    search(query);
    await click('export');
    assert.deepEqual(calls.at(-1), { selection: { revision: 5, ids } });
  }
});

test('selection and destructive confirmation are cleared on search, filter change and tab exit', async () => {
  const { id, click, search, filter, calls } = await history();
  click('select');
  for (const reset of [() => search('Books'), () => filter('dict'), () => id('tab-words').click()]) {
    click('all');
    click('delete');
    assert.equal(id('hist-confirm').hidden, false);
    await reset();
    assert.equal(id('hist-confirm').hidden, true);
    await click('apply');
    assert.equal(calls.length, 0);
    if (!id('hist-bar').hidden) assert.equal(id('hist-delete').disabled, true);
  }
  await id('tab-history').click();
  assert.equal(id('hist-batch').hidden, true);
});

test('confirmation reports pinned count in all locales and Esc cancels only the current layer', async () => {
  for (const [i, code] of locales.entries()) {
    const { id, search, click, keydown, document, calls } = await history({}, code);
    search('sample');
    click('select');
    click('all');
    click('delete');
    assert.equal(document.activeElement, id('hist-dismiss'));
    assert.equal(id('hist-warning').textContent, messages.histDeletePrompt[i].replace('{count}', 2).replace('{pinned}', 1));
    keydown('Escape');
    assert.equal(id('hist-confirm').hidden, true);
    assert.equal(document.activeElement, id('hist-delete'));
    assert.equal(calls.length, 0);
    click('delete');
    await click('apply');
    await click('apply');
    assert.deepEqual(calls, [{ action: 'delete', selection: { revision: 5, ids: [entries[0].id, '3'] } }]);
    assert.equal(id('lex-stats').textContent, messages.histDeleted[i].replace('{count}', 2));
  }
});

test('clear unpinned remains global, requires two clicks and excludes pinned entries', async () => {
  const { id, click, search, calls } = await history();
  click('clear');
  search('sample-1');
  click('clear');
  assert.equal(id('hist-clear').textContent, 'Clear all unpinned (3)?');
  assert.match(id('hist-clear')['aria-label'], /outside the current filter/);
  assert.equal(calls.length, 0);
  await click('clear');
  assert.deepEqual(calls, [{ action: 'delete', selection: { revision: 5, ids: ['3', '2', '1'] } }]);
  assert.equal(id('lex-list').children.length, 1);
  assert.equal(id('hist-clear').disabled, true);
});

test('failed writes leave the selection intact for a retry and explain the failure in all locales', async () => {
  for (const [i, code] of locales.entries()) {
    const { click, id, row } = await history({ history_batch: () => Promise.reject('historySaveFailed') }, code);
    click('select');
    row(2).click();
    await click('pin');
    assert.equal(id('lex-stats').textContent, messages.historySaveFailed[i]);
    assert.equal(id('hist-pin').disabled, false);
    assert.equal(row(2)['aria-pressed'], 'true');
    assert.equal(id('lex-list').children.length, 4);
  }
});

test('stale export and mutation reload without repeating the action or retaining the selection', async () => {
  for (const command of ['history_export', 'history_batch']) {
    let reads = 0, writes = 0;
    const { id, click, row } = await history({
      history_list: () => ({ revision: ++reads, entries: reads === 1 ? entries : entries.slice(2) }),
      [command]: () => { writes++; throw 'historyStale'; },
    });
    click('select');
    click('all');
    await click(command === 'history_export' ? 'csv' : 'pin');
    assert.equal(writes, 1);
    assert.equal(reads, 2);
    assert.equal(id('hist-batch').hidden, true);
    assert.equal(row(0).querySelector('.src').textContent, 'different');
    assert.equal(id('lex-stats').textContent, messages.historyStale[0]);
  }
});

test('in-flight operations reject repeated actions and late replies cannot replace a newer view', async () => {
  let resolve, writes = 0;
  const { click, row, id, keydown } = await history({
    history_batch: () => { writes++; return new Promise(r => { resolve = r; }); },
  });
  click('select');
  click('all');
  row(0).click();
  const pending = click('pin');
  assert.equal(id('hist-all')['aria-keyshortcuts'], undefined);
  assert.equal(id('lex-list')['aria-keyshortcuts'], undefined);
  assert.equal(id('list-keys').textContent, '');
  row(1).focus();
  assert.equal(keydown('Home', { shiftKey: true }), false);
  id('lex-list').clientHeight = 120;
  assert.equal(keydown('PageUp'), false);
  assert.equal(keydown('PageUp', { shiftKey: true }), false);
  assert.equal(keydown('a', { metaKey: true }), false);
  click('all');
  assert.equal(row(0)['aria-pressed'], 'false');
  assert.equal(id('hist-delete').disabled, true);
  await click('pin');
  assert.equal(writes, 1);
  assert.equal(id('lex-list')['aria-busy'], 'true');
  await id('tab-words').click();
  assert.equal(id('lex-list')['aria-busy'], 'false');
  await id('tab-history').click();
  resolve({ snapshot: { revision: 6, entries: [] }, changed: 3 });
  await pending;
  assert.equal(row(0).querySelector('.src').textContent, 'sample-1');
  assert.equal(id('hist-batch').hidden, true);
});

test('unpinning over the configured limit warns before capacity eviction', async () => {
  const { click, id, row, calls } = await history({ history_list: () => ({ entries, revision: 5, limit: 3 }) });
  click('select');
  row(0).click();
  await click('unpin');
  assert.equal(calls.length, 0);
  assert.equal(id('hist-warning').textContent, messages.histLimitPrompt[0].replace('{count}', 1));
  click('dismiss');
  assert.equal(calls.length, 0);
  click('unpin');
  await click('apply');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, 'unpin');
});

test('a failed stale refresh disables edits until a successful reload', async () => {
  let reads = 0;
  const { id, row, click } = await history({
    history_list: () => ++reads === 2 ? Promise.reject('offline') : { revision: reads, entries },
    history_batch: () => Promise.reject('historyStale'),
  });
  click('select');
  row(1).click();
  await click('pin');
  assert.equal(id('lex-stats').textContent, messages.historyReadFailed[0]);
  assert.equal(id('hist-select').disabled, true);
  assert.equal(id('hist-export').disabled, true);
  assert.equal(id('lex-list').children.length, 0);
  await id('tab-history').click();
  assert.equal(id('hist-select').disabled, false);
});
