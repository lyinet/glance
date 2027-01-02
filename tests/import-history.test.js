// All receipts and wordbook rows are synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const fmt = (key, i, args) => messages[key][i].replace(/\{(\w+)\}/g, (_, k) => args[k]);
const row = {
  id: 2, time: 1777075200, source: 'tsv', added: 3, merged: 3, skipped: 2,
  invalid: 1, words: 5, closed: false, undone: null,
};
const old = { ...row, id: 1, source: 'paste' };
const impact = { remove: 1, restore: 1, reviewed: 1, edited: 1, missing: 1 };
const preview = { id: row.id, revision: 'synthetic', ...impact };
const items = ['remove', 'restore', 'reviewed', 'edited', 'missing'].map((action, i) => ({
  word: 'term ' + i, before: i % 2 ? 'old' : null, after: i % 2 ? 'old · new' : '<test>', action,
}));
async function open(ui_lang, handlers = {}) {
  let saved = false;
  const writes = [];
  const page = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    wordbook_import_history: () => [saved ? { ...row, undone: impact } : row, old],
    wordbook_import_details: ({ offset }) => ({ offset, total: items.length, items }),
    preview_import_undo: () => preview,
    undo_wordbook_import: args => { writes.push({ ...args }); saved = true; return impact; },
    ...handlers,
  });
  await page.emit('open-lexicon');
  const { id } = page;
  const show = () => id('lex-import-history').click();
  const choose = (n = 0) => id('batch-list').children[n].firstElementChild.click();
  await show();
  return { ...page, show, choose, writes };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((lang || 'default English') + ' · import history lists details, protects old batches and confirms latest only once', async () => {
    const { id, locale, choose, show, writes, document } = await open(lang);
    assert.equal(locale(), lang || 'en');
    assert.equal(id('batch-history').hidden, false);
    assert.equal(id('lex-import-history').textContent, messages.batchHistory[i]);
    const list = id('batch-list');
    assert.equal(list.children.length, 2);
    assert.ok(list.textContent.includes(fmt('batchFile', i, { format: 'TSV' })));
    assert.ok(list.textContent.includes(messages.batchPaste[i]));
    assert.ok(list.textContent.includes(fmt('batchTotals', i, row)));
    await choose(1);
    assert.equal(id('batch-preview').hidden, true);
    assert.equal(id('batch-state').textContent, messages.batchOnlyLatest[i]);
    await id('batch-preview').onclick();
    assert.equal(id('batch-confirm').hidden, true);
    await id('batch-back').click();
    await choose();
    assert.equal(id('batch-items').children.length, 5);
    for (const key of ['batchReviewed', 'batchEdited', 'batchMissing']) {
      assert.ok(id('batch-items').textContent.includes(messages[key][i]));
    }
    assert.ok(id('batch-items').textContent.includes('<test>'));
    assert.ok(id('batch-items').textContent.includes(fmt('batchMerged', i, items[1])));
    await id('batch-undo').onclick();
    assert.deepEqual(writes, []);
    await id('batch-preview').click();
    assert.equal(id('batch-impact').textContent, fmt('batchImpact', i, impact));
    assert.equal(id('batch-policy').textContent, messages.batchPolicy[i]);
    assert.equal(document.activeElement, id('batch-cancel'));
    await id('batch-cancel').click();
    await id('batch-undo').onclick();
    assert.deepEqual(writes, []);
    await id('batch-preview').click();
    const first = id('batch-undo').click();
    await id('batch-undo').onclick();
    await first;
    assert.deepEqual(writes, [{ id: 2, revision: 'synthetic' }]);
    assert.equal(id('batch-history').hidden, true);
    assert.equal(id('word-message').textContent, fmt('batchResult', i, impact));
    await show();
    assert.ok(list.textContent.includes(messages.batchUndone[i]));
    await choose();
    assert.equal(id('batch-preview').hidden, true);
    assert.equal(id('batch-state').textContent, fmt('batchResult', i, impact));
  });

  test((lang || 'en') + ' · empty, protected, stale and failed imports have distinct feedback', async () => {
    let rows = [], report = { ...preview, remove: 0, restore: 0, reviewed: 3 }, failure;
    const { id, choose, show } = await open(lang, {
      wordbook_import_history: () => rows,
      preview_import_undo: () => report,
      undo_wordbook_import: () => { throw failure; },
    });
    assert.equal(id('batch-status').textContent, messages.batchEmpty[i]);
    rows = [row];
    await id('batch-refresh').click();
    await choose();
    await id('batch-preview').click();
    assert.equal(id('batch-undo').disabled, true);
    assert.equal(id('batch-status').textContent, messages.batchNoUndo[i]);
    report = preview;
    await id('batch-cancel').click();
    for (const [code, key] of [['expired', 'batchChanged'], ['save', 'batchUndoFailed']]) {
      failure = code;
      await id('batch-preview').click();
      await id('batch-undo').click();
      assert.equal(id('word-message').textContent, messages[key][i]);
      assert.ok(id('word-message').classList.contains('err'));
      await show();
      await choose();
    }
  });
}

test('a late undo preview cannot survive leaving history or a new file selection', async () => {
  let finish;
  const { id, choose, writes } = await open('en', {
    preview_import_undo: () => new Promise(resolve => { finish = resolve; }),
  });
  await choose();
  const pending = id('batch-preview').click();
  await id('lex-import').click();
  finish(preview);
  await pending;
  assert.equal(id('batch-history').hidden, true);
  await id('batch-undo').onclick();
  assert.deepEqual(writes, []);
});

test('history paging, Escape and malformed undo replies never allow blind writes', async () => {
  const calls = [];
  const { id, choose, keydown, writes } = await open('en', {
    wordbook_import_history: () => [{ ...row, added: 21, words: 21 }],
    wordbook_import_details: ({ offset }) => {
      calls.push(offset);
      return { offset, total: 21, items: Array(offset ? 1 : 20).fill(items[0]) };
    },
    preview_import_undo: () => preview,
  });
  await choose();
  await id('batch-next').click();
  assert.equal(id('batch-next').disabled, true);
  assert.equal(id('batch-items').children.length, 1);
  await id('batch-prev').click();
  assert.deepEqual(calls, [0, 20, 0]);
  await id('batch-preview').click();
  assert.equal(id('batch-status').textContent, messages.batchFailed[0]);
  assert.equal(id('batch-undo').disabled, true);
  keydown('Escape');
  assert.equal(id('batch-list').hidden, false);
  keydown('Escape');
  assert.equal(id('batch-history').hidden, true);
  assert.deepEqual(writes, []);
});

test('history retry ignores an older read and backup-closed records have no undo', async () => {
  let read = 0, resolve;
  const { id, choose } = await open('en', {
    wordbook_import_history: () => {
      if (++read === 1) throw new Error();
      if (read === 2) return new Promise(done => { resolve = done; });
      return [{ ...row, closed: true }];
    },
  });
  assert.equal(id('batch-status').textContent, messages.batchFailed[0]);
  const pending = id('batch-refresh').click();
  await flush();
  await id('batch-refresh').click();
  resolve([]);
  await pending;
  await choose();
  assert.equal(id('batch-preview').hidden, true);
  assert.equal(id('batch-state').textContent, messages.batchClosed[0]);
});

test('an already committed undo survives list reload failure without offering a second write', async () => {
  let done = false, writes = 0;
  const { id, choose } = await open(undefined, {
    lexicon_list: () => {
      if (done) throw new Error('synthetic list read failed');
      return [];
    },
    undo_wordbook_import: () => { done = true; writes++; return impact; },
  });
  await choose();
  await id('batch-preview').click();
  await id('batch-undo').click();
  assert.equal(id('word-message').textContent, messages.batchReloadFailed[0]);
  await id('batch-undo').onclick();
  assert.equal(writes, 1);
});
