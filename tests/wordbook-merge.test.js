// Synthetic files and IPC receipts only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const fmt = (key, i, args) => messages[key][i].replace(/\{(\w+)\}/g, (_, k) => args[k]);
const file = text => ({ size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
const first = { gloss: 'lift', definition: 'old', echoes: 0, reviews: 1, stage: 1, due: 0,
  ease: 2.5, interval_days: 1, miss_streak: 0, correct_streak: 0, last_grade: '', last_forgot: 0,
  dictation_drill: false, mastered_at: 0, lapses: 0 };
const second = { ...first, gloss: '<b>depart</b>', reviews: 5, stage: 3, due: 1700000000, dictation_drill: true };
const row = { word: 'take off', first, second, meaning: true, progress: true, protected: false };
const preview = { id: 1, added: 0, meanings: 1, progress: 1, both: 1, duplicates: 1, internal: 0, protected: 0, rows: [row] };
const impact = { remove: 0, restore: 1, edited: 0, reviewed: 0, missing: 0 };
const counts = { added: 0, skipped: 0, invalid: 0, merged: 1 };
async function open(ui_lang, handlers = {}) {
  const writes = [], discards = [], inputs = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    preview_wordbook_merge: args => { inputs.push({ ...args }); return preview; },
    apply_wordbook_merge: args => { writes.push(JSON.parse(JSON.stringify(args))); return counts; },
    discard_wordbook: ({ id }) => discards.push(id),
    wordbook_import_history: () => [{ ...counts, id: 1, source: 'merge', time: 1730000000, words: 1, closed: false, undone: null }],
    wordbook_import_details: () => ({ offset: 0, total: 1, items: [{ word: row.word, before: first.gloss,
      after: second.gloss, action: 'restore', versions: [first, second] }] }),
    preview_import_undo: () => ({ ...impact, id: 1, revision: 'one' }),
    undo_wordbook_import: args => { writes.push({ ...args }); return impact; },
    ...handlers,
  }, undefined, undefined, { TextDecoder });
  await app.emit('open-lexicon');
  const { id } = app;
  id('lex-merge').click();
  const select = (key, value) => { id(key).value = value; id(key).onchange(); };
  const choose = (key, f) => { id(key).files = [f]; id(key).onchange(); };
  const check = () => id('merge-check').click();
  return { ...app, inputs, writes, discards, select, choose, check };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((lang || 'default English') + ' · merge wordbooks previews conflicts, confirms only once and opens persistent undo', async () => {
    const { id, inputs, writes, discards, select, choose, check, locale } = await open(lang);
    assert.equal(locale(), lang || 'en');
    assert.equal(id('lex-merge').textContent, messages.bookMerge[i]);
    assert.equal(id('merge-panel').hidden, false);
    await check();
    assert.equal(id('merge-status').textContent, messages.mergeMissing[i]);
    choose('merge-second', file('second'));
    await check();
    assert.deepEqual(inputs, [{ first: null, second: 'second' }]);
    assert.equal(id('merge-summary').textContent, fmt('mergeSummary', i, preview));
    assert.ok(id('merge-items').textContent.includes(second.gloss));
    assert.ok(id('merge-items').textContent.includes(messages.mergeDrill[i]));
    assert.equal(id('merge-apply').disabled, true);
    select('merge-progress', 'second');
    assert.equal(id('merge-action').textContent, fmt('mergeAction', i, counts));
    assert.equal(writes.length, 0);
    await id('merge-apply').click();
    await id('merge-apply').click();
    assert.deepEqual(writes, [{ id: 1, policy: { meaning: 'first', progress: 'second' }, overrides: [] }]);
    assert.deepEqual(discards, []);
    assert.equal(id('word-message').textContent, fmt('mergeSaved', i, counts));
    await id('lex-import-history').click();
    assert.ok(id('batch-list').textContent.includes(messages.bookMerge[i]));
    await id('batch-list').firstElementChild.firstElementChild.click();
    assert.ok(id('batch-items').textContent.includes(fmt('mergeSchedule', i, { ...first, due: '—' })));
    await id('batch-preview').click();
    assert.equal(id('batch-impact').textContent, fmt('batchImpact', i, impact));
    await id('batch-undo').click();
    assert.deepEqual(writes[1], { id: 1, revision: 'one' });
  });
}

test('merge wordbooks keeps per-word choices across pages and protects local entries for two files', async () => {
  const rows = Array.from({ length: 13 }, (_, i) => ({ ...row, word: 'term ' + i, protected: !i }));
  const { id, select, choose, check, writes } = await open('en', {
    preview_wordbook_merge: args => {
      assert.deepEqual({ ...args }, { first: 'a', second: 'b' });
      return { ...preview, added: 12, duplicates: 13, protected: 1, meanings: 13, progress: 13, both: 13, rows: rows.slice(0, 12) };
    },
    wordbook_merge_page: ({ offset }) => rows.slice(offset, offset + 12),
  });
  select('merge-source', 'file');
  choose('merge-first', file('a'));
  choose('merge-second', file('b'));
  await check();
  assert.ok(id('merge-items').firstElementChild.textContent.includes(messages.mergeProtected[0]));
  assert.equal(id('merge-items').firstElementChild.querySelector('select'), undefined);
  await id('merge-next').click();
  const field = () => id('merge-items').firstElementChild.querySelector('select');
  field().value = 'second';
  field().onchange();
  await id('merge-prev').click();
  select('merge-progress', 'second');
  await id('merge-next').click();
  assert.equal(field().value, 'second');
  await id('merge-apply').click();
  assert.deepEqual(writes[0].overrides, [[12, { meaning: 'second', progress: 'second' }]]);
});

test('merge wordbooks invalid, empty, too large, malformed and stale replies fail closed with retry', async () => {
  let issue;
  const { id, choose, check, select, writes } = await open('zh-CN', {
    preview_wordbook_merge: () => { if (typeof issue === 'string') throw issue; return issue; },
    apply_wordbook_merge: () => { throw 'expired'; },
  });
  choose('merge-second', { size: 21 * 1024 * 1024 });
  await check();
  assert.equal(id('merge-status').textContent, messages.wordLimit[1]);
  choose('merge-second', file('synthetic'));
  for (const [value, key] of [['empty', 'mergeEmpty'], ['invalid', 'mergeInvalid'], ['expired', 'wordExpired'],
    [{ ...preview, rows: [] }, 'mergeFailed'], ['internal', 'mergeFailed']]) {
    issue = value;
    await check();
    assert.equal(id('merge-status').textContent, messages[key][1]);
    assert.equal(id('merge-apply').disabled, true);
  }
  issue = preview;
  await check();
  select('merge-meaning', 'second');
  await id('merge-apply').click();
  assert.equal(id('word-message').textContent, messages.wordExpired[1]);
  assert.deepEqual(writes, []);
});

test('merge wordbooks cancels pending reads, discards late previews and releases valid previews on Escape', async () => {
  let resolve;
  const { id, choose, check, discards, writes, keydown } = await open('en', {
    preview_wordbook_merge: () => new Promise(done => { resolve = done; }),
  });
  choose('merge-second', file('b'));
  const pending = check();
  await flush();
  choose('merge-second', file('c'));
  resolve(preview);
  await pending;
  assert.deepEqual(discards, [1]);
  const current = check();
  await flush();
  resolve({ ...preview, id: 2 });
  await current;
  keydown('Escape');
  assert.equal(id('merge-panel').hidden, true);
  assert.deepEqual(discards, [1, 2]);
  assert.deepEqual(writes, []);
});
