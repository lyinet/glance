// Synthetic UTF-8 files and native command replies only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const messages = require('../ui/lib/messages.js');
const csv = 'word,meaning\nsample,例子';
const report = { added: 1, skipped: 2 };
const preview = { ...report, id: 42 };
const words = [{ word: 'sample', gloss: '例子', tags: [], sightings: [], encounters: 1, last_seen: 5 }];
const file = (s = csv) => ({ size: Buffer.byteLength(s), arrayBuffer: async () => new TextEncoder().encode(s).buffer });

async function open(handlers = {}, ui_lang = 'en') {
  const calls = [];
  const app = await start('index', { ui_lang }, {
    history_list: () => ({ revision: 0, entries: [] }), lexicon_list: () => [],
    preview_wordbook: args => { calls.push(['preview', args.content]); return preview; },
    import_wordbook: args => { calls.push(['apply', { ...args }]); return report; },
    discard_wordbook: args => calls.push(['discard', { ...args }]),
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
    assert.deepEqual(calls, [['preview', csv], ['apply', { id: 42 }]]);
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
  assert.deepEqual(calls, [['preview', csv], ['discard', { id: 42 }], ['preview', csv], ['discard', { id: 42 }]]);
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
  assert.deepEqual(calls, [['preview', csv], ['discard', { id: 42 }]]);
});

test('old preview cannot replace a newer choice or the full restore dialog', async () => {
  let finish;
  const { choose, id, calls } = await open({
    preview_wordbook: ({ content }) => content === 'old' ? new Promise(resolve => { finish = resolve; }) : preview,
  });
  const slow = choose(file('old'));
  await flush();
  await choose();
  finish({ added: 10, skipped: 0, id: 41 });
  await slow;
  await id('word-apply').click();
  assert.deepEqual(calls, [['discard', { id: 41 }], ['apply', { id: 42 }]]);
  await choose();
  await id('lex-restore').click();
  await id('word-apply').click();
  assert.deepEqual(calls, [['discard', { id: 41 }], ['apply', { id: 42 }], ['discard', { id: 42 }]]);
});

test('page hide releases both ready and late previews, even if discard fails', async () => {
  let finish;
  const discarded = [];
  const { choose, id, calls, window } = await open({
    preview_wordbook: ({ content }) => content === 'slow' ? new Promise(resolve => { finish = resolve; }) : preview,
    discard_wordbook: ({ id }) => { discarded.push(id); throw Error('closed'); },
  });
  await choose();
  window.dispatchEvent({ type: 'pagehide' });
  await id('word-apply').click();
  const slow = choose(file('slow'));
  await flush();
  window.dispatchEvent({ type: 'pagehide' });
  finish({ ...preview, id: 43 });
  await slow;
  await id('word-apply').click();
  assert.deepEqual(discarded, [42, 43]);
  assert.deepEqual(calls, []);
  assert.equal(id('word-preview').hidden, true);
});

test('only a valid preview can be confirmed and expired batches have localized recovery', async () => {
  for (const [i, locale] of locales.entries()) {
    let next = null, writes = 0;
    const { choose, id, status } = await open({
      preview_wordbook() {
        if (next === 'expired') throw next;
        return { ...report, id: next };
      },
      import_wordbook() { writes++; throw 'expired'; },
    }, locale);
    for (next of [null, 0, -2, '2', 2 ** 53, 'expired']) {
      await choose();
      assert.equal(id('word-preview').hidden, true);
      await id('word-apply').click();
      assert.equal(status(), messages.wordExpired[i]);
    }
    assert.equal(writes, 0);
    next = 7;
    await choose();
    await id('word-apply').click();
    await id('word-apply').click();
    assert.equal(writes, 1);
    assert.equal(status(), messages.wordExpired[i]);
  }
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

test('Anki TSV shows localized empty and import guidance with the actual export path', async () => {
  for (const [i, locale] of locales.entries()) {
    const path = 'Downloads/Anki & <sample>-2.tsv';
    let attempts = 0;
    const { id, status } = await open({
      lexicon_export_tsv: () => {
        if (++attempts === 1) throw 'empty';
        return path;
      },
    }, locale);
    const button = id('lex-export-tsv');
    assert.equal(button.textContent, messages.anki[i]);
    assert.equal(button.getAttribute('title'), messages.ankiTip[i]);
    await button.click();
    assert.equal(status(), messages.ankiEmpty[i]);
    assert.equal(id('word-message').classList.contains('err'), true);
    await button.click();
    assert.equal(status(), messages.ankiSaved[i].replace('{path}', path));
    assert.equal(id('word-message').classList.contains('err'), false);
    assert.equal(button.getAttribute('aria-disabled'), 'false');
  }
});

test('Anki export ignores repeat clicks and late success after leaving the wordbook', async () => {
  let finish, writes = 0;
  const { id, status } = await open({
    lexicon_list: () => words,
    lexicon_export_tsv: () => { writes++; return new Promise(resolve => { finish = resolve; }); },
  });
  const button = id('lex-export-tsv');
  const saving = button.click();
  await button.click();
  assert.equal(writes, 1);
  assert.equal(status(), messages.wordSaving[0]);
  assert.equal(id('lex-export').getAttribute('aria-disabled'), 'true');
  await id('tab-history').click();
  finish('sample.tsv');
  await saving;
  assert.equal(status(), '');
  assert.equal(button.getAttribute('aria-disabled'), 'false');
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
