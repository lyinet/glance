// Synthetic UTF-8 files and native command replies only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const messages = require('../ui/lib/messages.js');
const csv = 'word,meaning\nsample,例子';
const report = { added: 1, skipped: 2 };
const words = [{ word: 'sample', gloss: '例子', tags: [], sightings: [], encounters: 1, last_seen: 5 }];
const file = (s = csv) => ({ size: Buffer.byteLength(s), arrayBuffer: async () => new TextEncoder().encode(s).buffer });

async function open(handlers = {}, ui_lang = 'en') {
  const calls = [];
  const app = await start('index', { ui_lang }, {
    history_list: () => ({ revision: 0, entries: [] }), lexicon_list: () => [],
    preview_wordbook: args => { calls.push(['preview', args.content]); return report; },
    import_wordbook: args => { calls.push(['apply', args.content]); return report; },
    import_backup: () => calls.push(['backup']), ...handlers,
  }, undefined, undefined, { TextDecoder });
  await app.emit('open-lexicon');
  const input = app.id('word-file');
  return {
    ...app, calls,
    choose(f = file()) {
      input.value = 'sample.csv';
      input.files = f ? [f] : [];
      return input.onchange({ target: input });
    },
    status: () => app.id('word-message').textContent,
  };
}

test('all locales preview counts, explicitly confirm the same data and refresh the list', async () => {
  for (const [i, locale] of locales.entries()) {
    let reads = 0;
    const { choose, id, document, calls, status } = await open({ lexicon_list: () => ++reads === 1 ? [] : words }, locale);
    assert.equal(id('lex-import').textContent, messages.wordImport[i]);
    assert.equal(id('lex-export-json').textContent, messages.wordExport[i]);
    await choose();
    assert.equal(id('word-file').value, '');
    assert.deepEqual(calls, [['preview', csv]]);
    assert.equal(id('word-preview').hidden, false);
    assert.equal(document.activeElement, id('word-apply'));
    assert.equal(id('word-summary').textContent, messages.wordPreview[i].replace('{added}', '1').replace('{skipped}', '2'));
    await id('word-apply').click();
    assert.equal(document.activeElement, id('lex-import'));
    assert.equal(id('word-preview').hidden, true);
    assert.deepEqual(calls, [['preview', csv], ['apply', csv]]);
    assert.equal(id('lex-list').firstElementChild.dataset.word, 'sample');
    assert.equal(status(), messages.wordAdded[i].replace('{added}', '1').replace('{skipped}', '2'));
  }
});

test('Escape and Cancel discard preview, restore focus and allow reselecting a file', async () => {
  const { choose, id, keydown, calls, document } = await open();
  await choose();
  assert.ok(keydown('Escape'));
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(document.activeElement, id('lex-import'));
  await id('word-apply').click();
  await choose();
  await id('word-cancel').click();
  await id('word-apply').click();
  await choose(null);
  assert.equal(id('word-preview').hidden, true);
  assert.deepEqual(calls, [['preview', csv], ['preview', csv]]);
});

test('oversize and unreadable files are rejected locally, invalid UTF-8 is never repaired silently', async () => {
  const { choose, status, calls } = await open();
  let read = false;
  await choose({ size: 20 * 1024 * 1024 + 1, arrayBuffer() { read = true; } });
  assert.equal(read, false);
  assert.equal(status(), messages.wordLimit[0]);
  await choose({ size: 2, arrayBuffer: async () => Uint8Array.of(0xc3, 0x28).buffer });
  assert.equal(status(), messages.wordReadError[0]);
  await choose({ size: 2, arrayBuffer: async () => { throw Error('external'); } });
  assert.equal(status(), messages.wordReadError[0]);
  assert.deepEqual(calls, []);
});

test('native preview errors and duplicate-only input cannot apply or expose raw errors', async () => {
  let error = 'unexpected data';
  const { choose, id, status, calls } = await open({
    preview_wordbook() { if (error) throw error; return { added: 0, skipped: 3 }; },
  });
  await choose();
  assert.equal(status(), messages.wordInvalid[0]);
  error = 'limit';
  await choose();
  assert.equal(status(), messages.wordLimit[0]);
  error = null;
  await choose();
  assert.equal(status(), messages.wordNoChanges[0].replace('{skipped}', '3'));
  assert.equal(id('word-preview').hidden, true);
  await id('word-apply').click();
  assert.deepEqual(calls, []);
});

test('switching tabs or leaving discards pending reads, previews and confirmation data', async () => {
  const { choose, id, calls } = await open();
  let finish;
  const slow = choose({ size: 3, arrayBuffer: () => new Promise(resolve => { finish = resolve; }) });
  await id('tab-history').click();
  finish(await file().arrayBuffer());
  await slow;
  assert.deepEqual(calls, []);
  await id('tab-words').click();
  await choose();
  await id('btn-book').click();
  await id('word-apply').click();
  assert.equal(id('word-preview').hidden, true);
  assert.deepEqual(calls, [['preview', csv]]);
});

test('old preview cannot replace a newer choice or the full restore dialog', async () => {
  let finish;
  const { choose, id, calls } = await open({
    preview_wordbook: ({ content }) => content === 'old' ? new Promise(resolve => { finish = resolve; }) : report,
  });
  const slow = choose(file('old'));
  await flush();
  await choose();
  finish({ added: 10, skipped: 0 });
  await slow;
  await id('word-apply').click();
  assert.deepEqual(calls, [['apply', csv]]);
  await choose();
  await id('lex-restore').click();
  await id('word-apply').click();
  assert.deepEqual(calls, [['apply', csv]]);
});

test('only one write at a time and no forced navigation after confirmation', async () => {
  let finish, writes = 0;
  const { choose, id, status } = await open({
    import_wordbook: () => { writes++; return new Promise(resolve => { finish = resolve; }); },
    lexicon_export_json: () => ++writes,
  });
  await choose();
  const saving = id('word-apply').click();
  await id('word-apply').click();
  await id('lex-export-json').click();
  assert.equal(id('lex-import').getAttribute('aria-disabled'), 'true');
  await id('tab-history').click();
  finish(report);
  await saving;
  assert.equal(writes, 1);
  assert.equal(status(), '');
  assert.equal(id('tab-history').getAttribute('aria-selected'), 'true');
  assert.equal(id('lex-import').getAttribute('aria-disabled'), 'false');
});

test('failed persistence is distinct from successful import followed by failed refresh', async () => {
  let fail = true, reads = 0;
  const { choose, id, status } = await open({
    lexicon_list: () => { if (++reads > 1) throw 'external'; return []; },
    import_wordbook: () => { if (fail) throw 'save'; return report; },
  });
  await choose();
  await id('word-apply').click();
  assert.equal(status(), messages.wordSaveError[0]);
  assert.equal(reads, 1);
  fail = false;
  await choose();
  await id('word-apply').click();
  assert.equal(status(), messages.wordReloadError[0]);
});

test('all word exports use fixed commands, display the returned filename and localize failures', async () => {
  for (const [i, locale] of locales.entries()) {
    const { id, status } = await open({
      lexicon_export_json: () => 'words-2.json', lexicon_export: () => 'words-3.csv',
      lexicon_export_tsv: () => { throw 'external'; },
    }, locale);
    await id('lex-export-json').click();
    assert.equal(status(), messages.exported[i].replace('{path}', 'words-2.json'));
    await id('lex-export').click();
    assert.equal(status(), messages.exported[i].replace('{path}', 'words-3.csv'));
    await id('lex-export-tsv').click();
    assert.equal(status(), messages.wordExportError[i]);
  }
});
