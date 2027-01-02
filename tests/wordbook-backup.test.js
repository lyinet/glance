// Synthetic files and native replies. No OS file picker or user storage.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const messages = require('../ui/lib/messages.js');

const preview = {
  version: 1, words: 8, local: 4, conflicts: 3, plans: 2, plan_conflicts: 1,
  goal: 25, local_goal: 12, skip_goal: 12, checksum: '12345678', current: '23456789',
};
const format = (key, i, args) => messages[key][i].replace(/\{(\w+)\}/g, (_, k) => args[k]);
const json = '{"sample":true}';

async function open(handlers = {}, ui_lang) {
  const calls = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    export_wordbook_backup: () => 'Downloads/demo.json',
    preview_wordbook_backup: ({ content }) => { calls.push(content); return preview; },
    restore_wordbook_backup: args => {
      calls.push({ ...args });
      return { added: 5, updated: 3, skipped: 0, plans_applied: 2, total: 9 };
    },
    import_backup: () => calls.push('legacy'),
    ...handlers,
  }, undefined, undefined, { TextDecoder, TextEncoder });
  await app.emit('open-lexicon');
  const input = app.id('restore-file');
  return {
    ...app, calls,
    async choose(file = { size: json.length, arrayBuffer: () => new TextEncoder().encode(json).buffer }) {
      await app.id('lex-restore').click();
      input.value = 'demo.json';
      input.files = [file];
      await input.onchange({ target: input });
      assert.equal(input.value, '');
    },
    status: () => app.id('word-message').textContent,
  };
}

for (const [i, lang] of locales.entries()) {
  test(lang + ' · wordbook backup saves, previews both conflict counts, cancels and confirms once', async () => {
    const { id, choose, status, calls } = await open({}, lang);
    assert.equal(id('lex-book-backup').textContent, messages.bookBackup[i]);
    await id('lex-book-backup').click();
    assert.equal(status(), format('backupSaved', i, { path: 'Downloads/demo.json' }));
    await choose();
    assert.deepEqual(calls, [json]);
    assert.equal(id('restore-bar').hidden, false);
    assert.equal(id('restore-replace').hidden, true);
    assert.equal(id('book-restore-summary').textContent, format('bookRestorePreview', i, preview));
    assert.equal(id('book-restore-goals').textContent, format('bookRestoreGoals', i, preview));
    await id('restore-replace').onclick();
    await id('restore-cancel').click();
    await id('book-restore-skip').onclick();
    assert.deepEqual(calls, [json]);
    await choose();
    const write = id('book-restore-overwrite').onclick();
    await id('book-restore-skip').onclick();
    await write;
    assert.deepEqual(calls, [json, json, { content: json, mode: 'overwrite', expected: preview.checksum, current: preview.current }]);
    assert.equal(status(), format('bookRestoreResult', i, { added: 5, updated: 3, skipped: 0, plans_applied: 2, total: 9 }));
    assert.equal(id('restore-bar').hidden, true);
  });

  test(lang + ' · wordbook backup empty, damaged, expired and write failures stay localized', async () => {
    let error;
    const { id, status, choose } = await open({
      export_wordbook_backup: () => { throw 'empty'; },
      preview_wordbook_backup: () => { if (error) throw error; return preview; },
      restore_wordbook_backup: ({ mode }) => { assert.equal(mode, 'skip'); throw error; },
    }, lang);
    await id('lex-book-backup').click();
    assert.equal(status(), messages.bookBackupEmpty[i]);
    await choose({ size: 0 });
    assert.equal(status(), messages.bookRestoreEmpty[i]);
    await choose({ size: 20 * 1024 * 1024 + 1 });
    assert.equal(status(), messages.bookBackupLimit[i]);
    for (const code of ['invalid', 'version', 'checksum', 'empty']) {
      error = code;
      await choose();
      assert.equal(status(), messages['bookRestore' + code[0].toUpperCase() + code.slice(1)][i]);
      assert.equal(id('restore-bar').hidden, true);
    }
    for (const [code, key] of [['changed', 'bookRestoreChanged'], ['save', 'bookRestoreFailed']]) {
      error = null;
      await choose();
      error = code;
      await id('book-restore-skip').click();
      assert.equal(status(), messages[key][i]);
      assert.ok(id('word-message').classList.contains('err'));
    }
  });
}

test('a superseded preview cannot replace a full backup or reopen a cancelled restore', async () => {
  let finish;
  let calls = 0;
  const app = await open({
    preview_wordbook_backup: () => ++calls === 1 ? new Promise(resolve => { finish = resolve; }) : null,
  });
  const old = app.choose();
  await flush();
  await app.choose();
  assert.equal(app.id('restore-merge').hidden, false);
  assert.equal(app.id('book-restore-overwrite').hidden, true);
  await app.id('book-restore-overwrite').onclick();
  assert.deepEqual(app.calls, []);
  await app.id('restore-cancel').click();
  finish(preview);
  await old;
  assert.equal(app.id('restore-bar').hidden, true);
});

test('successful skip with all matches needs no reload and cannot be applied twice', async () => {
  let writes = 0;
  const { id, choose, status } = await open({
    restore_wordbook_backup: () => { writes++; return { added: 0, updated: 0, skipped: 8, plans_applied: 0, total: 8 }; },
  });
  await choose();
  await id('book-restore-skip').click();
  await id('book-restore-skip').onclick();
  assert.equal(writes, 1);
  assert.match(status(), /skipped 8/);
});

test('default English and both Chinese locales separate old full restores from wordbook conflict policies', async () => {
  for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    let result = null;
    const { id, choose, calls, locale, status } = await open({ preview_wordbook_backup: () => result }, lang);
    assert.equal(locale(), lang || 'en');
    await choose();
    assert.equal(id('restore-mode').hidden, false);
    assert.equal(id('restore-mode').textContent, messages.restoreMode[i]);
    assert.equal(id('book-restore-details').hidden, true);
    await id('restore-cancel').click();
    result = {};
    await choose();
    assert.equal(status(), messages.bookRestoreInvalid[i]);
    assert.equal(id('restore-bar').hidden, true);
    result = preview;
    await choose();
    assert.equal(id('restore-mode').hidden, true);
    assert.equal(id('book-restore-details').hidden, false);
    for (const [button, key] of [['book-restore-skip', 'bookSkip'], ['book-restore-overwrite', 'bookOverwrite']]) {
      assert.equal(id(button).hidden, false);
      assert.equal(id(button).textContent, messages[key][i]);
    }
    await id('restore-merge').onclick();
    assert.deepEqual(calls, []);
  }
});
