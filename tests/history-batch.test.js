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

async function history(overrides = {}, ui_lang = 'en') {
  const calls = [];
  let revision = 5, data = structuredClone(entries);
  const snapshot = () => ({ entries: structuredClone(data), revision, limit: 200 });
  const page = await start('index', { ui_lang }, {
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
  const { click, row, id } = await history({
    history_batch: () => { writes++; return new Promise(r => { resolve = r; }); },
  });
  click('select');
  click('all');
  const pending = click('pin');
  assert.equal(id('hist-delete').disabled, true);
  await click('pin');
  assert.equal(writes, 1);
  await id('tab-words').click();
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
