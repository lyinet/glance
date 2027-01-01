const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { start, flush, read } = require('./ui-harness.js');
const { tomorrowPreview, tomorrowMarkdown } = require('../ui/lib/helpers.js');
const messages = require('../ui/lib/messages.js');

const now = new Date(2024, 11, 31, 19, 30).getTime();
const midnight = new Date(2025, 0, 1).getTime() / 1000;
const next = new Date(2025, 0, 2).getTime() / 1000;
const entry = (word, due, extra) => ({ word, due, stage: 0, encounters: 1, sightings: [], ...extra });
const sample = [
  entry('apple', next - 1, { stage: 7, gloss: '  fruit  ', note: 'omit', tags: ['omit'] }),
  entry('zebra', midnight, { definition: 'striped', sightings: [{ sentence: 'omit' }] }),
  entry('beta', midnight), entry('today', midnight - 1), entry('later', next),
  entry('archived', midnight, { archived: true }), entry('mastered', midnight, { stage: 8 }),
];
const app = (overrides = {}, clock = () => now) => start('index', {}, {
  lexicon_list: () => structuredClone(sample), ...overrides,
}, undefined, undefined, { Date: class extends Date { static now() { return clock(); } } });
const words = id => id('tomorrow-rows').children.map(row => row.firstElementChild.firstElementChild.textContent);
const sort = (id, value) => {
  id('tomorrow-sort').value = value;
  id('tomorrow-sort').onchange();
};

test('tomorrow uses only active words in the next local calendar day, ordered by due second then word', () => {
  const invalid = [0, -1, null, undefined, NaN, Infinity, String(midnight), midnight + 0.5, Number.MAX_SAFE_INTEGER];
  const entries = [...sample, ...invalid.map(due => entry('invalid', due)), entry('overdue', 1),
    entry('graduated', midnight, { stage: 9 })];
  const original = structuredClone(entries);
  assert.deepEqual(tomorrowPreview(entries, now), {
    date: '2025-01-01',
    rows: [
      { word: 'beta', due: midnight, time: '00:00:00', meaning: '' },
      { word: 'zebra', due: midnight, time: '00:00:00', meaning: 'striped' },
      { word: 'apple', due: next - 1, time: '23:59:59', meaning: 'fruit' },
    ],
  });
  assert.deepEqual(entries, original);
  assert.equal(tomorrowPreview([], new Date(2024, 1, 28, 23, 59)).date, '2024-02-29');
});

test('short, long and skipped-midnight days have independent bounds and repeated times keep instant order', () => {
  const tz = process.env.TZ;
  try {
    for (const [zone, y, m, d, hours, date] of [
      ['America/New_York', 2024, 2, 10, 23, '2024-03-10'],
      ['America/New_York', 2024, 10, 3, 25, '2024-11-03'],
      ['America/Sao_Paulo', 2018, 10, 4, 23, '2018-11-04'],
    ]) {
      process.env.TZ = zone;
      const from = new Date(y, m, d).getTime() / 1000, until = new Date(y, m, d + 1).getTime() / 1000;
      assert.equal(until - from, hours * 3600);
      const entries = [from - 1, from, from + 5400, from + 9000, until - 1, until]
        .map((due, i) => entry('word' + i, due)).reverse();
      const preview = tomorrowPreview(entries, new Date(y, m, d - 1, 12));
      assert.equal(preview.date, date);
      assert.deepEqual(preview.rows.map(e => e.word), ['word1', 'word2', 'word3', 'word4']);
      if (hours === 25) assert.deepEqual(preview.rows.map(e => e.time),
        ['00:00:00', '01:30:00', '01:30:00', '23:59:59']);
    }
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});

test('Markdown keeps one checkbox per word and escapes markup in both fields', () => {
  const { rows } = tomorrowPreview([entry('<b>*[x]', midnight, { gloss: 'a & b\n- [ ] injected' })], now);
  assert.equal(tomorrowMarkdown(rows), '- [ ] 00:00:00 **&lt;b&gt;\\*\\[x\\]** — a &amp; b \\- \\[ \\] injected\n');
  assert.equal(tomorrowMarkdown([]), '');
});

test('Wordbook opens the full preview in English, keeps filters and restores focus on Escape', async () => {
  const { id, document, keydown, locale } = await app();
  assert.equal(locale(), 'en');
  await id('btn-book').click();
  id('lex-search').value = 'no match';
  id('lex-search').oninput();
  await id('lex-tomorrow').click();
  assert.equal(id('view-tomorrow').hidden, false);
  assert.equal(id('view-review').hidden, true);
  assert.equal(id('view-lexicon').hidden, true);
  assert.equal(document.activeElement, id('tomorrow-sort'));
  assert.equal(id('tomorrow-sort').value, 'due');
  assert.equal(id('tomorrow-time').getAttribute('aria-sort'), 'ascending');
  assert.deepEqual(words(id), ['beta', 'zebra', 'apple']);
  assert.deepEqual(id('tomorrow-rows').children.map(row => row.lastElementChild.textContent),
    ['00:00:00', '00:00:00', '23:59:59']);
  assert.equal(id('tomorrow-rows').lastElementChild.firstElementChild.lastElementChild.textContent, 'fruit');
  sort(id, 'alpha');
  assert.equal(id('tomorrow-word').getAttribute('aria-sort'), 'ascending');
  assert.ok(!id('tomorrow-time').getAttribute('aria-sort'));
  assert.deepEqual(words(id), ['apple', 'beta', 'zebra']);
  sort(id, 'due');
  assert.deepEqual(words(id), ['beta', 'zebra', 'apple']);
  assert.ok(keydown('Escape'));
  await flush();
  assert.equal(id('view-tomorrow').hidden, true);
  assert.deepEqual(words(id), []);
  assert.equal(document.activeElement, id('lex-tomorrow'));
  assert.equal(id('lex-search').value, 'no match');
});

test('locale changes and midnight preserve the on-screen checklist until Refresh, including the chosen order', async () => {
  const entries = structuredClone(sample), copies = [];
  let clock = now, reads = 0;
  const { id, window } = await app({
    lexicon_list: () => { reads++; return entries; },
    copy: ({ text }) => copies.push(text),
  }, () => clock);
  await id('lex-tomorrow').click();
  await id('tomorrow-copy').click();
  assert.deepEqual(copies[0].split('\n').slice(2, 5), [
    '- [ ] 00:00:00 **beta**', '- [ ] 00:00:00 **zebra** — striped', '- [ ] 23:59:59 **apple** — fruit',
  ]);
  sort(id, 'alpha');
  assert.equal(id('tomorrow-status').hidden, true);
  clock = midnight * 1000;
  for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    window.applyLanguage(locale);
    const summary = messages.tomorrowSummary[i].replace('{date}', '2025-01-01').replace('{total}', 3);
    assert.equal(id('lex-tomorrow').textContent, messages.tomorrowTitle[i]);
    assert.equal(id('tomorrow-summary').textContent, summary);
    assert.equal(id('tomorrow-time').textContent, messages.tomorrowTime[i]);
    assert.equal(id('tomorrow-copy').title, messages.tomorrowCopyTip[i]);
    await id('tomorrow-copy').click();
    assert.equal(copies.at(-1), [
      '## ' + messages.tomorrowTitle[i] + ' · ' + summary, '',
      '- [ ] 23:59:59 **apple** — fruit', '- [ ] 00:00:00 **beta**', '- [ ] 00:00:00 **zebra** — striped', '',
    ].join('\n'));
    assert.equal(id('tomorrow-status').textContent, messages.reviewReceiptCopied[i]);
  }
  assert.equal(reads, 1);
  await id('tomorrow-refresh').click();
  assert.equal(reads, 2);
  assert.equal(id('tomorrow-sort').value, 'alpha');
  assert.deepEqual(words(id), ['later']);
  assert.match(id('tomorrow-summary').textContent, /2025-01-02/);
  assert.deepEqual(entries, sample);
});

test('empty previews show zero and a translated hint, with sorting and copy disabled', async () => {
  let copies = 0;
  const { id, window } = await app({ lexicon_list: () => [entry('today', midnight - 1)], copy: () => copies++ });
  await id('lex-tomorrow').click();
  for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    window.applyLanguage(locale);
    assert.equal(id('tomorrow-status').textContent, messages.tomorrowEmpty[i]);
    assert.equal(id('tomorrow-summary').textContent,
      messages.tomorrowSummary[i].replace('{date}', '2025-01-01').replace('{total}', 0));
    assert.equal(id('tomorrow-scroll').hidden, true);
    assert.equal(id('tomorrow-sort').disabled, true);
    assert.equal(id('tomorrow-copy').disabled, true);
    await id('tomorrow-copy').click();
  }
  assert.equal(copies, 0);
});

test('failed or stale loads cannot replace refreshed data or reopen a closed preview', async () => {
  let calls = 0, resolve;
  const { id, document } = await app({ lexicon_list: () => {
    calls++;
    if (calls === 1) throw new Error('offline');
    if (calls === 2 || calls === 4) return new Promise(done => { resolve = done; });
    return sample;
  } });
  await id('lex-tomorrow').click();
  assert.equal(id('tomorrow-status').textContent, messages.tomorrowLoadFailed[0]);
  assert.equal(document.activeElement, id('tomorrow-refresh'));
  const pending = id('tomorrow-refresh').click();
  assert.equal(id('tomorrow-status').textContent, messages.tomorrowLoading[0]);
  assert.equal(id('tomorrow-copy').disabled, true);
  await id('tomorrow-refresh').click();
  resolve([]);
  await pending;
  assert.deepEqual(words(id), ['beta', 'zebra', 'apple']);
  const late = id('tomorrow-refresh').click();
  await id('tomorrow-back').click();
  resolve(sample);
  await late;
  assert.equal(id('view-tomorrow').hidden, true);
  assert.deepEqual(words(id), []);
  assert.equal(document.activeElement, id('lex-tomorrow'));
});

test('Back still works when the preview cannot read the wordbook', async () => {
  let reads = 0;
  const { id, document } = await app({ lexicon_list: () => {
    if (++reads > 1) throw new Error('unavailable');
    return structuredClone(sample);
  } });
  await id('btn-book').click();
  await id('lex-tomorrow').click();
  assert.equal(id('tomorrow-status').textContent, messages.tomorrowLoadFailed[0]);
  await id('tomorrow-back').click();
  assert.equal(reads, 2);
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(document.activeElement, id('lex-tomorrow'));
  assert.equal(id('lex-list').children.length, sample.length);
});

test('a failed return keeps the sorted preview, translates the error and lets Retry load the new wordbook', async () => {
  let reads = 0;
  const { id, window, document } = await app({ lexicon_list: () => {
    if (++reads === 3) throw new Error('simulated failure');
    return reads < 3 ? structuredClone(sample) : [entry('new', midnight)];
  } });
  await id('btn-book').click();
  await id('lex-tomorrow').click();
  sort(id, 'alpha');
  await id('tomorrow-back').click();
  const status = id('tomorrow-status'), retry = id('tomorrow-retry');
  assert.equal(id('view-tomorrow').hidden, false);
  assert.deepEqual(words(id), ['apple', 'beta', 'zebra']);
  assert.equal(document.activeElement, retry);
  assert.equal(retry.hidden, false);
  assert.ok(!id('tomorrow-back').disabled);
  for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    window.applyLanguage(locale);
    assert.equal(status.hidden, false);
    assert.ok(status.classList.contains('error'));
    assert.equal(status.textContent, messages.tomorrowReturnFailed[i]);
    assert.equal(retry.textContent, messages.tomorrowRetry[i]);
  }
  await retry.click();
  assert.equal(reads, 4);
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(id('lex-list').children.length, 1);
  assert.equal(document.activeElement, id('lex-tomorrow'));
  await id('lex-tomorrow').click();
  assert.equal(retry.hidden, true);
  assert.equal(status.hidden, true);
});

test('even an empty preview can return offline via Back or Escape without another read or schedule writes', async () => {
  for (const escape of [false, true]) {
    const calls = [], entries = structuredClone(sample);
    let reads = 0;
    const { id, keydown, document } = await start('index', {}, {
      lexicon_list: () => {
        if (++reads === 1) return entries;
        if (reads === 2) return [];
        throw new Error('offline');
      },
    }, undefined, 'trace(window.__TAURI__.core);\n' + read('main.js'), {
      trace(core) {
        const invoke = core.invoke;
        core.invoke = (command, args) => { calls.push(command); return invoke(command, args); };
      },
    });
    calls.length = 0;
    await id('btn-book').click();
    await id('lex-tomorrow').click();
    assert.equal(id('tomorrow-status').textContent, messages.tomorrowEmpty[0]);
    await id('tomorrow-back').click();
    assert.equal(id('tomorrow-status').textContent, messages.tomorrowReturnFailed[0]);
    if (escape) { assert.ok(keydown('Escape')); await flush(); }
    else await id('tomorrow-back').click();
    assert.equal(id('view-lexicon').hidden, false);
    assert.equal(document.activeElement, id('lex-tomorrow'));
    assert.equal(id('lex-list').children.length, sample.length);
    assert.deepEqual(calls, ['lexicon_list', 'lexicon_list', 'lexicon_list']);
    assert.deepEqual(entries, sample);
  }
});

test('late success or failure of Back cannot replace Settings or steal focus', async () => {
  for (const fail of [false, true]) {
    let reads = 0, finish;
    const { id, document } = await app({ lexicon_list: () => {
      if (++reads !== 3) return structuredClone(sample);
      return new Promise((resolve, reject) => {
        finish = () => fail ? reject(new Error('late failure')) : resolve([]);
      });
    } });
    await id('btn-book').click();
    await id('lex-tomorrow').click();
    const back = id('tomorrow-back').click();
    await id('btn-settings').click();
    assert.equal(id('view-settings').hidden, false);
    finish();
    await back;
    assert.equal(id('view-settings').hidden, false);
    assert.equal(id('view-lexicon').hidden, true);
    assert.equal(id('btn-settings').getAttribute('aria-pressed'), 'true');
    assert.equal(document.activeElement, id('ui-lang'));
    assert.equal(id('tomorrow-status').hidden, true);
  }
});

test('opening Settings invalidates Back before the settings read finishes', async () => {
  let finishBack, finishSettings, delay = false;
  const { id, document } = await app({
    lexicon_list: () => delay ? new Promise(done => { finishBack = done; }) : sample,
    get_config: () => delay ? new Promise(done => { finishSettings = done; }) : {},
  });
  await id('btn-book').click();
  await id('lex-tomorrow').click();
  delay = true;
  const back = id('tomorrow-back').click();
  const settings = id('btn-settings').click();
  finishBack([]);
  await back;
  assert.equal(id('view-tomorrow').hidden, false);
  assert.equal(id('view-lexicon').hidden, true);
  assert.equal(document.activeElement, id('tomorrow-sort'));
  finishSettings({});
  await settings;
  assert.equal(id('view-settings').hidden, false);
  assert.equal(document.activeElement, id('ui-lang'));
});

test('Back can cancel a pending Retry without letting a late result replace the cached list', async () => {
  let reads = 0, finish;
  const { id, document } = await app({ lexicon_list: () => {
    if (++reads < 3) return structuredClone(sample);
    if (reads === 3) throw new Error('offline');
    return new Promise(done => { finish = done; });
  } });
  await id('btn-book').click();
  await id('lex-tomorrow').click();
  await id('tomorrow-back').click();
  const retry = id('tomorrow-retry').click();
  await id('tomorrow-back').click();
  assert.equal(id('view-lexicon').hidden, false);
  finish([]);
  await retry;
  id('lex-search').oninput(); // Re-render from the cache, not the existing DOM.
  assert.equal(id('lex-list').children.length, sample.length);
  assert.equal(document.activeElement, id('lex-tomorrow'));
  assert.equal(reads, 4);
});

test('a return from the History tab discards a late history snapshot after opening Settings', async () => {
  let reads = 0, finish, used = false;
  const { id, document } = await app({
    history_list: () => ++reads === 1 ? { revision: 1, entries: [] } : new Promise(done => { finish = done; }),
  });
  await id('btn-book').click();
  await id('tab-history').click();
  await id('lex-tomorrow').click();
  const back = id('tomorrow-back').click();
  await flush();
  await id('btn-settings').click();
  finish({ revision: 2, get entries() { used = true; return []; } });
  await back;
  assert.equal(used, false);
  assert.equal(id('view-settings').hidden, false);
  assert.equal(document.activeElement, id('ui-lang'));
});

test('the checklist includes every due word beyond the review round and wordbook page limits', async () => {
  const entries = Array.from({ length: 125 }, (_, i) => entry('test' + i, midnight + 124 - i));
  const copies = [];
  const { id } = await app({ lexicon_list: () => entries, copy: ({ text }) => copies.push(text) });
  await id('lex-tomorrow').click();
  assert.deepEqual(words(id), entries.map(e => e.word).reverse());
  assert.match(id('tomorrow-summary').textContent, /125/);
  await id('tomorrow-copy').click();
  assert.equal(copies.length, 1);
  assert.equal(copies[0].match(/^- \[ \] /gm).length, entries.length);
  assert.ok(copies[0].endsWith('- [ ] 00:02:04 **test0**\n'));
});

test('copy errors allow retry, pending copies suppress duplicates and stale feedback', async () => {
  let calls = 0, resolve;
  const { id } = await app({ copy: () => {
    if (++calls === 1) throw new Error('denied');
    return new Promise(done => { resolve = done; });
  } });
  await id('lex-tomorrow').click();
  const copy = id('tomorrow-copy');
  await copy.click();
  assert.equal(id('tomorrow-status').textContent, messages.reviewReceiptCopyFailed[0]);
  const pending = copy.click();
  await copy.click();
  assert.equal(calls, 2);
  sort(id, 'alpha');
  resolve();
  await pending;
  assert.equal(id('tomorrow-status').hidden, true);
  assert.equal(copy.disabled, false);
  const late = copy.click();
  await id('tomorrow-refresh').click();
  resolve();
  await late;
  assert.equal(id('tomorrow-status').hidden, true);
});

test('each guide describes the localized controls, ordering and calendar convention', () => {
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = readFileSync(join(__dirname, '..', page), 'utf8')
      .split('### ' + messages.tomorrowTitle[i] + '\n')[1]?.split('\n##')[0];
    for (const term of [messages.book[i] + ' → ' + messages.tomorrowTitle[i], 'UTC', 'A–Z',
      messages.tomorrowSortDue[i], messages.alphabetical[i], messages.statsCopyMarkdown[i], messages.queueRefresh[i],
      messages.tomorrowRetry[i], messages.back[i], 'Esc']) {
      assert.ok(section?.includes(term), page + ' ' + term);
    }
  }
});
