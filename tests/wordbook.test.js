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
  }, undefined, undefined, { TextDecoder, TextEncoder });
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

function tablePreview() {
  return {
    id: 17, added: 1, skipped: 2,
    table: {
      format: 'TSV', invalid: 1, invalid_lines: [5], mergeable: 1,
      samples: [
        { line: 2, word: 'river', meaning: 'water', duplicate: true, merge: true },
        { line: 3, word: 'lake', meaning: '<b>湖</b>', duplicate: false, merge: false },
        { line: 4, word: 'lake', meaning: '<b>湖</b>', duplicate: true, merge: false },
      ],
    },
  };
}

for (const [i, locale] of locales.entries()) {
  test(locale + ' · file table preview changes strategy locally and confirms once with actual counts', async () => {
    const confirmed = [];
    const { id, choose, status, calls } = await open({
      preview_wordbook: tablePreview,
      import_wordbook: ({ id, merge }) => {
        confirmed.push([id, merge]);
        return { added: 1, merged: +merge, skipped: merge ? 1 : 2, invalid: 1 };
      },
    }, locale);
    assert.ok(id('word-file').accept.includes('.tsv'));
    const select = () => choose(file('word\tmeaning\nriver\twater\nlake\t<b>湖</b>\nlake\t<b>湖</b>\nbad'));
    await select();
    assert.equal(id('file-results').hidden, false);
    assert.equal(id('file-policy').value, 'skip');
    assert.equal(id('file-samples').children.length, 3);
    assert.ok(id('file-samples').textContent.includes('<b>湖</b>'));
    assert.equal(id('file-invalid').textContent, messages.fileInvalidLines[i].replace('{lines}', 5));
    assert.ok(id('word-summary').textContent.includes('TSV'));
    assert.equal(id('word-apply').textContent, messages.fileConfirm[i]);
    assert.ok(id('file-samples').textContent.includes(messages.fileRowSkip[i].replace('{line}', 2)));
    id('file-policy').value = 'merge';
    id('file-policy').onchange();
    assert.ok(id('file-samples').textContent.includes(messages.fileRowMerge[i].replace('{line}', 2)));
    assert.equal(confirmed.length, 0);
    await id('word-cancel').click();
    assert.deepEqual(calls, [['discard', { id: 17 }]]);
    await id('word-apply').click();
    assert.equal(confirmed.length, 0);
    for (const merge of [false, true]) {
      await select();
      assert.equal(id('file-policy').value, 'skip');
      if (merge) {
        id('file-policy').value = 'merge';
        id('file-policy').onchange();
      }
      const pending = id('word-apply').click();
      await id('word-apply').click();
      await pending;
      assert.equal(status(), messages.fileImported[i].replace('{added}', 1).replace('{merged}', +merge)
        .replace('{skipped}', merge ? 1 : 2).replace('{invalid}', 1));
      assert.equal(id('file-results').hidden, true);
      assert.equal(id('file-samples').children.length, 0);
    }
    assert.deepEqual(confirmed, [[17, false], [17, true]]);
  });

  test(locale + ' · file table invalid-only, unchanged and merge-only previews never allow blind writes', async () => {
    const response = tablePreview();
    const { table } = response;
    const writes = [];
    const { id, choose, keydown, status } = await open({
      preview_wordbook: () => structuredClone(response),
      import_wordbook: args => { writes.push({ ...args }); throw 'expired'; },
    }, locale);
    response.id = null;
    response.added = response.skipped = table.mergeable = 0;
    const sample = table.samples[0];
    table.samples = [];
    await choose();
    assert.equal(id('file-empty').textContent, messages.fileNoValid[i]);
    assert.equal(id('word-apply').disabled, true);
    await id('word-apply').click();
    keydown('Escape');
    assert.equal(id('word-preview').hidden, true);
    response.skipped = 1;
    table.samples = [{ ...sample, merge: false }];
    await choose();
    assert.equal(id('file-empty').textContent, messages.fileUnchanged[i]);
    assert.equal(id('file-policy').disabled, true);
    response.id = 41;
    table.mergeable = 1;
    table.samples = [sample];
    await choose();
    assert.equal(id('file-empty').textContent, messages.fileOnlyMerge[i]);
    await id('word-apply').click();
    assert.deepEqual(writes, []);
    id('file-policy').value = 'merge';
    id('file-policy').onchange();
    assert.equal(id('word-apply').disabled, false);
    await id('word-apply').click();
    assert.deepEqual(writes, [{ id: 41, merge: true }]);
    assert.equal(status(), messages.wordExpired[i]);
    table.samples = [];
    await choose();
    assert.equal(id('word-preview').hidden, true);
    assert.equal(status(), messages.wordInvalid[i]);
  });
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

test('Anki export options are localized, default on and sent to the native export', async () => {
  for (const [i, locale] of locales.entries()) {
    const calls = [];
    const { id } = await open({
      lexicon_list: () => words,
      lexicon_export_tsv: options => {
        calls.push(options);
        return 'Downloads/options.tsv';
      },
    }, locale);
    assert.equal(id('anki-include-examples').checked, true);
    assert.equal(id('anki-include-notes').checked, true);
    assert.equal(id('anki-include-tags').checked, true);
    await id('lex-export-tsv').click();
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])),
      { options: { includeExamples: true, includeNotes: true, includeTags: true } });
    id('anki-include-examples').checked = false;
    id('anki-include-notes').checked = false;
    id('anki-include-tags').checked = true;
    await id('lex-export-tsv').click();
    assert.deepEqual(JSON.parse(JSON.stringify(calls[1])),
      { options: { includeExamples: false, includeNotes: false, includeTags: true } });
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

const pasted = 'sample\t例子\tA sample.\nSAMPLE,duplicate\nbad,\n';
const pastePreview = {
  id: 73, added: 1, skipped: 1,
  samples: [{ word: 'sample', meaning: '<b>例子</b>', sentence: 'A sample.' }],
  errors: [{ line: 3, reason: 'meaning' }],
};
function editPaste(id, content = pasted) {
  id('paste-text').value = content;
  id('paste-text').oninput();
}

test('pasted entries preview as literal text in all locales and require a separate one-time confirmation', async () => {
  for (const [i, locale] of locales.entries()) {
    const inputs = [];
    let reads = 0;
    const { id, calls, document } = await open({
      preview_pasted_words: args => { inputs.push(args.content); return pastePreview; },
      lexicon_list: () => ++reads === 1 ? [] : words,
    }, locale);
    assert.equal(id('lex-paste').textContent, messages.pasteWords[i]);
    await id('lex-paste').click();
    assert.equal(document.activeElement, id('paste-text'));
    assert.equal(id('lex-paste')['aria-expanded'], 'true');
    editPaste(id);
    await id('paste-check').click();
    assert.deepEqual(inputs, [pasted]);
    assert.deepEqual(calls, []);
    assert.equal(id('paste-summary').textContent, messages.pasteSummary[i]
      .replace('{added}', 1).replace('{skipped}', 1).replace('{errors}', 1));
    assert.equal(id('paste-errors').textContent, messages.pasteMeaning[i].replace('{line}', 3));
    assert.match(id('paste-samples').textContent, /sample · <b>例子<\/b> · A sample\./);
    assert.equal(id('paste-samples').children.length, 0);
    assert.equal(document.activeElement, id('word-apply'));
    assert.equal(id('word-apply')['aria-describedby'], 'paste-summary');
    const saving = id('word-apply').click();
    await id('word-apply').click();
    await id('lex-paste').click();
    await saving;
    assert.deepEqual(calls, [['apply', { id: 73 }]]);
    assert.equal(id('paste-text').value, '');
    assert.equal(id('paste-samples').textContent, '');
    assert.equal(id('paste-panel').hidden, true);
    assert.equal(id('lex-list').firstElementChild.dataset.word, 'sample');
    assert.equal(document.activeElement, id('lex-paste'));
  }
});

test('editing, closing or leaving discards pasted previews including out-of-order replies', async () => {
  let resolveSlow;
  const { id, calls, keydown, document, choose } = await open({
    preview_pasted_words: ({ content }) => content === 'slow,one'
      ? new Promise(resolve => { resolveSlow = resolve; }) : pastePreview,
  });
  await id('lex-paste').click();
  editPaste(id, 'slow,one');
  const slow = id('paste-check').click();
  editPaste(id);
  await id('paste-check').click();
  resolveSlow({ ...pastePreview, id: 72 });
  await slow;
  assert.equal(id('word-preview').hidden, false);
  editPaste(id, 'changed,new');
  assert.equal(id('word-preview').hidden, true);
  assert.equal(id('paste-results').hidden, true);
  await id('word-apply').click();
  assert.ok(keydown('Escape'));
  assert.equal(document.activeElement, id('lex-paste'));
  assert.equal(id('paste-text').value, '');
  await id('lex-paste').click();
  editPaste(id);
  await id('paste-check').click();
  assert.ok(keydown('Escape'));
  await id('lex-paste').click();
  editPaste(id);
  await id('paste-check').click();
  await id('tab-history').click();
  await id('word-apply').click();
  assert.equal(id('paste-panel').hidden, true);
  assert.equal(id('paste-text').value, '');
  assert.deepEqual(calls, [72, 73, 73, 73].map(id => ['discard', { id }]));
  await id('tab-words').click();
  await choose();
  assert.equal(id('word-apply')['aria-describedby'], 'word-summary');
  assert.equal(id('word-summary').hidden, false);
});

test('empty, malformed, duplicate-only and rejected text cannot apply and show localized feedback', async () => {
  const reasons = ['columns', 'quotes', 'word', 'meaning', 'length'];
  let reply = { id: null, added: 0, skipped: 0, samples: [], errors: [] };
  const { id, calls, status } = await open({
    preview_pasted_words() { if (typeof reply === 'string') throw reply; return reply; },
  });
  await id('lex-paste').click();
  for (const content of ['   ', 'word,meaning']) {
    editPaste(id, content);
    await id('paste-check').click();
    assert.equal(status(), messages.pasteEmpty[0]);
  }
  reply.errors = reasons.map((reason, i) => ({ line: i + 1, reason }));
  editPaste(id, 'bad rows');
  await id('paste-check').click();
  const keys = ['pasteColumns', 'pasteQuotes', 'pasteWord', 'pasteMeaning', 'pasteLength'];
  assert.equal(id('paste-errors').textContent, keys.map((k, i) => messages[k][0].replace('{line}', i + 1)).join('\n'));
  assert.equal(id('word-preview').hidden, true);
  await id('word-apply').click();
  reply = { ...reply, skipped: 4, errors: [] };
  editPaste(id);
  await id('paste-check').click();
  assert.match(id('paste-summary').textContent, /Duplicates 4/);
  assert.equal(id('paste-errors').hidden, true);
  await id('word-apply').click();
  for (const [reason, message] of [['limit', 'pasteLimit'], ['expired', 'wordExpired'], ['raw error', 'pasteFailed']]) {
    reply = reason;
    await id('paste-check').click();
    assert.equal(status(), messages[message][0]);
    assert.equal(id('word-preview').hidden, true);
  }
  await id('paste-close').click();
  assert.equal(id('paste-text').value, '');
  assert.deepEqual(calls, []);
});

test('a failed save recovers the draft but requires a fresh pasted preview', async () => {
  let attempts = 0;
  const { id, status } = await open({
    preview_pasted_words: () => pastePreview,
    import_wordbook() { attempts++; throw 'save'; },
  });
  await id('lex-paste').click();
  editPaste(id);
  await id('paste-check').click();
  await id('word-apply').click();
  assert.equal(status(), messages.wordSaveError[0]);
  assert.equal(id('paste-panel').hidden, false);
  assert.equal(id('paste-text').value, pasted);
  assert.equal(id('word-preview').hidden, true);
  await id('word-apply').click();
  assert.equal(attempts, 1);
});

const newWords = Array.from({ length: 12 }, (_, i) => ({
  word: 'demo-' + (i + 1), meaning: 'meaning ' + (i + 1), sentence: i === 11 ? '<em>last</em>' : '',
}));
const draft = newWords.map(row => [row.word, row.meaning, row.sentence].join('\t'))
  .concat('DEMO-1,duplicate', 'missing,').join('\n');
const firstPage = {
  id: 84, added: newWords.length, skipped: 1, samples: newWords.slice(0, 5),
  errors: [{ line: 14, reason: 'meaning' }],
};

test('all locales can inspect every accepted word without confirming or losing the error list', async () => {
  for (const [i, locale] of locales.entries()) {
    const reads = [];
    const { id, calls, keydown, document } = await open({
      preview_pasted_words: ({ content }) => {
        assert.equal(content, draft);
        return firstPage;
      },
      pasted_words_page: args => {
        reads.push({ ...args });
        return newWords.slice(args.offset, args.offset + 5);
      },
    }, locale);
    await id('lex-paste').click();
    editPaste(id, draft);
    id('paste-check').focus();
    keydown('Enter');
    await flush();
    assert.equal(document.activeElement, id('word-apply'));
    assert.ok(keydown('Enter', { repeat: true }));
    assert.deepEqual(calls, []);
    assert.equal(id('paste-pages').hidden, false);
    assert.equal(id('paste-prev')['aria-disabled'], 'true');
    assert.equal(id('paste-prev').textContent, messages.prevPage[i]);
    assert.equal(id('paste-next').textContent, messages.nextPage[i]);
    assert.equal(id('paste-samples')['aria-label'], messages.pasteSamples[i]);
    assert.equal(id('paste-errors')['aria-label'], messages.pasteErrors[i]);
    const range = (a, b) => messages.wordRange[i].replace('{first}', a).replace('{last}', b).replace('{total}', 12);
    assert.equal(id('paste-range').textContent, range(1, 5));
    await id('paste-prev').click();
    id('paste-samples').scrollTop = 75;
    await id('paste-next').click();
    assert.equal(id('paste-samples').scrollTop, 0);
    assert.equal(id('paste-range').textContent, range(6, 10));
    assert.match(id('paste-samples').textContent, /demo-6 · meaning 6/);
    await id('paste-next').click();
    await id('paste-next').click();
    assert.equal(id('paste-range').textContent, range(11, 12));
    assert.equal(id('paste-next')['aria-disabled'], 'true');
    assert.match(id('paste-samples').textContent, /demo-12 · meaning 12 · <em>last<\/em>/);
    assert.equal(id('paste-samples').children.length, 0);
    assert.equal(id('paste-errors').textContent, messages.pasteMeaning[i].replace('{line}', 14));
    await id('paste-prev').click();
    assert.equal(id('paste-range').textContent, range(6, 10));
    assert.deepEqual(reads, [5, 10, 5].map(offset => ({ id: firstPage.id, offset })));
    assert.deepEqual(calls, []);
    await id('word-apply').click();
    assert.deepEqual(calls, [['apply', { id: firstPage.id }]]);
    assert.equal(id('paste-range').textContent, '');
    assert.equal(id('paste-pages').hidden, true);
  }
});

test('late page replies after an edit, file selection or page hide cannot reinstate a paste', async () => {
  let resolvePage, rejectPage, requests = 0;
  const { id, calls, choose, window, status } = await open({
    preview_pasted_words: ({ content }) => content === draft ? firstPage : pastePreview,
    pasted_words_page: () => new Promise((resolve, reject) => {
      requests++;
      resolvePage = resolve;
      rejectPage = reject;
    }),
  });
  await id('lex-paste').click();
  editPaste(id, draft);
  await id('paste-check').click();
  const first = id('paste-next').click();
  await id('paste-next').click();
  assert.equal(requests, 1);
  editPaste(id);
  await id('paste-check').click();
  resolvePage(newWords.slice(5, 10));
  await first;
  assert.match(id('paste-samples').textContent, /sample ·/);
  assert.equal(id('paste-pages').hidden, true);
  editPaste(id, draft);
  await id('paste-check').click();
  const second = id('paste-next').click();
  await choose();
  rejectPage('expired');
  await second;
  assert.equal(id('word-message').hidden, true);
  assert.equal(status(), '');
  assert.equal(id('word-apply')['aria-describedby'], 'word-summary');
  await id('lex-paste').click();
  editPaste(id, draft);
  await id('paste-check').click();
  const third = id('paste-next').click();
  window.dispatchEvent({ type: 'pagehide' });
  resolvePage(newWords.slice(5, 10));
  await third;
  await id('word-apply').click();
  assert.equal(id('paste-samples').textContent, '');
  assert.equal(id('paste-text').value, '');
  assert.deepEqual(calls, [
    ['discard', { id: 84 }], ['discard', { id: 73 }], ['discard', { id: 84 }],
    ['preview', csv], ['discard', { id: 42 }], ['discard', { id: 84 }],
  ]);
});

test('expired pages keep the draft and require a fresh preview before confirmation', async () => {
  const { id, calls, document, status } = await open({
    preview_pasted_words: () => firstPage,
    pasted_words_page: () => { throw 'expired'; },
  });
  await id('lex-paste').click();
  editPaste(id, draft);
  await id('paste-check').click();
  await id('paste-next').click();
  await id('word-apply').click();
  assert.equal(status(), messages.wordExpired[0]);
  assert.equal(document.activeElement, id('paste-check'));
  assert.equal(id('paste-text').value, draft);
  assert.equal(id('paste-results').hidden, true);
  assert.equal(id('word-preview').hidden, true);
  assert.deepEqual(calls, [['discard', { id: 84 }]]);
});

test('multibyte paste limits count UTF-8 bytes before IPC, and tab-only rows get a line error', async () => {
  for (const [i, locale] of locales.entries()) {
    const inputs = [];
    const { id, status, calls } = await open({
      preview_pasted_words: ({ content }) => {
        inputs.push(content);
        return { id: null, added: 0, skipped: 0, errors: [{ line: 1, reason: 'word' }], samples: [] };
      },
    }, locale);
    await id('lex-paste').click();
    editPaste(id, '字'.repeat(Math.floor(20 * 1024 * 1024 / 3) + 1));
    await id('paste-check').click();
    assert.equal(status(), messages.pasteLimit[i]);
    assert.deepEqual(inputs, []);
    editPaste(id, '\t');
    await id('paste-check').click();
    assert.deepEqual(inputs, ['\t']);
    assert.equal(id('paste-errors').textContent, messages.pasteWord[i].replace('{line}', '1'));
    await id('word-apply').click();
    assert.deepEqual(calls, []);
  }
});

test('unusable IDs and incomplete previews never offer blind confirmation', async () => {
  let reply;
  const { id, status, calls } = await open({
    preview_pasted_words: () => reply,
    pasted_words_page: () => [],
  });
  await id('lex-paste').click();
  editPaste(id, draft);
  for (const invalid of [null, -1, 0, '84', 2 ** 53]) {
    reply = { ...firstPage, id: invalid };
    await id('paste-check').click();
    assert.equal(status(), messages.wordExpired[0]);
    await id('word-apply').click();
  }
  reply = { ...firstPage, id: 83, samples: [] };
  await id('paste-check').click();
  assert.equal(status(), messages.pasteFailed[0]);
  assert.equal(id('word-preview').hidden, true);
  reply = firstPage;
  await id('paste-check').click();
  await id('paste-next').click();
  assert.equal(status(), messages.pasteFailed[0]);
  assert.equal(id('word-preview').hidden, true);
  assert.equal(id('paste-text').value, draft);
  await id('word-apply').click();
  assert.deepEqual(calls, [['discard', { id: 83 }], ['discard', { id: 84 }]]);
});

test('an import settling in Stats adds its untagged group and a late import list cannot undo a jump', async () => {
  const counts = { active: 1, due: 1, mastered: 0, archived: 0, reviews: 0, correct: 0 };
  const prior = { ...words[0], word: 'prior', tags: ['study'] };
  let finish, late, added = false, reads = 0;
  const { id, choose } = await open({
    import_wordbook: () => new Promise(resolve => { finish = resolve; }),
    lexicon_list: () => {
      if (++reads === 2) return new Promise(resolve => { late = resolve; });
      return added ? [prior, ...words] : [prior];
    },
    vocabulary_stats: () => ({
      total: added ? 2 : 1, due: added ? 2 : 1, mastered: 0, archived: 0, learning: 0,
      tags: { study: counts }, untagged: added ? counts : { ...counts, active: 0, due: 0 },
    }),
  });
  await choose();
  const saving = id('word-apply').click();
  await id('lex-stats-open').click();
  const list = id('stats-mastery-list');
  assert.equal(list.children.length, 1);
  added = true;
  finish(report);
  await flush();
  assert.equal(list.children.length, 2);
  const untagged = list.lastElementChild.firstElementChild;
  assert.equal(untagged.firstElementChild.textContent, messages.untagged[0]);
  await untagged.click();
  late([prior]);
  await saving;
  assert.equal(id('lex-list').firstElementChild.dataset.word, 'sample');
  assert.equal(id('lex-tag').children.find(o => o.value === id('lex-tag').value).textContent, messages.untagged[0]);
});
