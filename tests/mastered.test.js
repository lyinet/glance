const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { start, flush, read } = require('./ui-harness.js');
const { masteredEntries, searchMastered, groupMasteredByDay, masteredMarkdown, masteredAnkiTsv } = require('../ui/lib/helpers.js');
const messages = require('../ui/lib/messages.js');
// lexicon.rs checks this same snapshot against vocabulary_stats_at and today_queue_at.
const sample = require('./fixtures/mastered.json');
const app = (ui_lang, handlers = {}) => start('index', { ui_lang }, {
  lexicon_list: () => structuredClone(sample.entries),
  vocabulary_stats: () => sample.stats,
  ...handlers,
});
const bodies = id => id('mastered-table').children.filter(node => node.tagName === 'TBODY');
const headings = id => bodies(id).map(body => body.firstElementChild.firstElementChild.textContent);
const wordRows = id => bodies(id).flatMap(body => body.children.slice(1));
const words = id => wordRows(id).map(row => row.firstElementChild.firstElementChild.textContent);
function search(id, value) {
  id('mastered-search').value = value;
  id('mastered-search').oninput();
}

test('stage boundary and archive exclusion match Stats without changing source entries or the schedule', () => {
  const original = structuredClone(sample.entries);
  const entries = masteredEntries(sample.entries);
  assert.deepEqual(entries.map(e => e.word), ['alpha', 'bridge', 'zebra']);
  assert.equal(entries.length, sample.stats.mastered);
  assert.deepEqual(searchMastered(entries, '  ZEBrA '), [entries[2]]);
  assert.deepEqual(searchMastered(entries, 'STRIPED'), [entries[2]]);
  assert.deepEqual(searchMastered(entries, 'equine'), [entries[2]]);
  assert.deepEqual(searchMastered(entries, '连接'), [entries[1]]);
  assert.deepEqual(searchMastered(entries, 'hidden'), []);
  assert.deepEqual(searchMastered(entries, ' '), entries);
  assert.deepEqual(sample.entries, original);
});

test('Markdown escapes every data field, blocks new list items and leaves out metadata and empty examples', () => {
  const text = masteredMarkdown([{
    word: 'a\\b**_[x]`<>', gloss: 'x & "y" \'z\' | ~~\r\n# T',
    definition: '![alt](x) {x} + $5^2 = 4\n> next',
    sightings: [
      { sentence: '1. [a](javascript:x)\u2028- <b>&amp;', app: 'PrivateApp', ts: 4 },
      { sentence: '\t' }, { sentence: 'OK!' }, { sentence: 'OK!' },
    ],
    note: 'PrivateNote', tags: ['secretTag'],
  }]);
  assert.equal(text, [
    '- **a\\\\b\\*\\*\\_\\[x\\]\\`&lt;&gt;** — x &amp; &quot;y&quot; &#39;z&#39; \\| \\~\\~ \\# T',
    '  - \\!\\[alt\\]\\(x\\) \\{x\\} \\+ \\$5\\^2 \\= 4 &gt; next',
    '  - 1\\. \\[a\\]\\(javascript\\:x\\) \\- &lt;b&gt;&amp;amp;',
    '  - OK\\!', '',
  ].join('\n'));
  assert.equal(masteredMarkdown([]), '');
  assert.equal(masteredMarkdown([{ word: 'solo' }]), '- **solo**\n');
});

test('Anki TSV keeps visible order, uses the latest example, escapes fields and stays empty for no entries', () => {
  const text = masteredAnkiTsv([{
    word: '=front', gloss: '<b>meaning</b>', definition: 'fallback',
    sightings: [{ sentence: 'old' }, { sentence: 'new\nline' }], tags: ['a b', '<c>'],
  }, { word: 'solo' }]);
  assert.equal(text, [
    '#separator:tab', '#html:true', '#tags column:3', '#columns:Front\tBack\tTags',
    "'=front\t&lt;b&gt;meaning&lt;/b&gt;<br>new<br>line\ta_b _c_",
    'solo\t\t', '',
  ].join('\n'));
  assert.equal(masteredAnkiTsv([]), '');
  assert.equal(masteredAnkiTsv([{ word: ' ' }]), '');
});

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · full list agrees with Stats even when Wordbook has no matches and returns focus on Esc', async () => {
    const { id, document, keydown } = await app(locale);
    await id('btn-book').click();
    id('lex-search').value = 'nothing here';
    id('lex-search').oninput();
    await id('lex-stats-open').click();
    const total = id('stats-mastered').textContent;
    assert.equal(total, String(sample.stats.mastered));
    await id('stats-back').click();
    assert.equal(id('lex-mastered').textContent, messages.mastered[i]);
    await id('lex-mastered').click();
    assert.equal(id('view-lexicon').hidden, true);
    assert.equal(id('view-mastered').hidden, false);
    assert.equal(id('view-review').hidden, true);
    assert.equal(id('mastered-title').textContent, messages.masteredBook[i]);
    assert.equal(id('mastered-encounters').textContent, messages.masteredEncounters[i]);
    assert.equal(id('mastered-search').placeholder, messages.masteredSearch[i]);
    assert.equal(document.activeElement, id('mastered-search'));
    assert.equal(id('mastered-summary').textContent, messages.masteredSummary[i].replace('{total}', total));
    assert.deepEqual(words(id), ['alpha', 'bridge', 'zebra']);
    assert.deepEqual(headings(id), [messages.masteredUnknownDate[i]]);
    const rows = wordRows(id);
    assert.equal(rows.length, Number(total));
    assert.deepEqual(rows.map(row => row.firstElementChild.lastElementChild.textContent), ['First', '连接', 'Striped animal']);
    assert.deepEqual(rows.map(row => row.lastElementChild.textContent), ['1', '4', '12']);
    id('mastered-copy').focus();
    assert.ok(keydown('f', { metaKey: true }));
    assert.equal(document.activeElement, id('mastered-search'));
    keydown('Escape');
    await flush();
    assert.equal(id('view-mastered').hidden, true);
    assert.deepEqual(bodies(id), []);
    assert.equal(document.activeElement, id('lex-mastered'));
    assert.equal(id('lex-search').value, 'nothing here');
  });

  test(locale + ' · local search limits Markdown, empty matches cannot copy, clearing restores the whole book', async () => {
    const copies = [];
    let reads = 0;
    const { id } = await app(locale, {
      lexicon_list: () => { reads++; return sample.entries; },
      copy: ({ text }) => copies.push(text),
    });
    await id('lex-mastered').click();
    const copy = id('mastered-copy');
    assert.equal(copy.textContent, messages.statsCopyMarkdown[i]);
    assert.equal(copy.title, messages.masteredCopyTip[i]);
    search(id, '  eqUINE ');
    assert.deepEqual(words(id), ['zebra']);
    assert.equal(id('mastered-summary').textContent, messages.masteredMatches[i].replace('{total}', 3).replace('{count}', 1));
    await copy.click();
    const heading = '## ' + messages.masteredUnknownDate[i] + '\n\n';
    const zebra = '- **zebra** — Striped animal\n  - A wild equine\n  - A zebra ran\\.\n';
    assert.deepEqual(copies, [heading + zebra]);
    assert.equal(id('mastered-status').textContent, messages.reviewReceiptCopied[i]);
    search(id, 'archived');
    assert.equal(id('mastered-status').textContent, messages.noMatches[i]);
    assert.equal(id('mastered-scroll').hidden, true);
    assert.deepEqual(bodies(id), []);
    assert.equal(id('mastered-search').disabled, false);
    assert.equal(copy.disabled, true);
    await copy.click();
    assert.equal(copies.length, 1);
    search(id, '');
    assert.equal(id('mastered-status').hidden, true);
    assert.equal(copy.disabled, false);
    await copy.click();
    assert.equal(copies[1], heading + '- **alpha** — First\n- **bridge** — 连接\n' + zebra);
    assert.equal(reads, 1);
  });

  test(locale + ' · Anki copy shows the visible count, preserves order and shares the Markdown copy lock', async () => {
    let output, calls = 0, resolve;
    const { id } = await app(locale, {
      copy: ({ text }) => {
        output = text;
        calls++;
        return calls === 1 ? new Promise(done => { resolve = done; }) : undefined;
      },
    });
    await id('lex-mastered').click();
    const anki = id('mastered-anki-copy'), markdown = id('mastered-copy');
    assert.equal(anki.textContent, messages.statsCopyAnki[i]);
    assert.equal(anki.title, messages.masteredAnkiCopyTip[i]);
    assert.equal(id('mastered-summary').textContent, messages.masteredSummary[i].replace('{total}', 3));
    const pending = anki.click();
    assert.equal(calls, 1);
    assert.equal(anki.disabled, true);
    assert.equal(markdown.disabled, true);
    await markdown.click();
    assert.equal(calls, 1);
    resolve();
    await pending;
    assert.equal(output, [
      '#separator:tab', '#html:true', '#tags column:3', '#columns:Front\tBack\tTags',
      'alpha\tFirst\t', 'bridge\t连接\t', 'zebra\tStriped animal<br>A zebra ran.\t', '',
    ].join('\n'));
    assert.equal(id('mastered-status').textContent, messages.masteredAnkiCopied[i].replace('{count}', 3));
    search(id, 'archived');
    assert.equal(id('mastered-status').textContent, messages.noMatches[i]);
    assert.equal(anki.disabled, true);
    await anki.click();
    assert.equal(calls, 1);
    search(id, '');
    assert.equal(id('mastered-status').hidden, true);
    assert.equal(anki.disabled, false);
  });

  test(locale + ' · a late Anki copy reply after Refresh cannot relabel the newer book', async () => {
    let resolve, copyCalls = 0;
    const { id } = await app(locale, {
      copy: () => {
        copyCalls++;
        return new Promise(done => { resolve = done; });
      },
    });
    await id('lex-mastered').click();
    const anki = id('mastered-anki-copy'), status = id('mastered-status');
    const pending = anki.click();
    assert.equal(copyCalls, 1);
    await id('mastered-refresh').click();
    assert.equal(status.hidden, true);
    assert.equal(anki.disabled, false);
    resolve();
    await pending;
    assert.equal(copyCalls, 1);
    assert.equal(status.hidden, true);
    assert.equal(anki.disabled, false);
  });

  test(locale + ' · empty state explains stage 8 and blocks clipboard writes until a fresh read', async () => {
    let calls = 0, entries = sample.entries.filter(e => ['almost', 'archived'].includes(e.word));
    const { id } = await app(locale, { lexicon_list: () => entries, copy: () => calls++ });
    await id('lex-mastered').click();
    assert.equal(id('mastered-summary').textContent, messages.masteredSummary[i].replace('{total}', 0));
    assert.equal(id('mastered-status').textContent, messages.masteredEmpty[i]);
    assert.match(id('mastered-status').textContent, /8/);
    assert.equal(id('mastered-copy').disabled, true);
    assert.equal(id('mastered-anki-copy').disabled, true);
    await id('mastered-copy').click();
    await id('mastered-anki-copy').click();
    assert.equal(calls, 0);
    entries = sample.entries;
    await id('mastered-refresh').click();
    assert.equal(id('mastered-copy').disabled, false);
    assert.equal(id('mastered-status').hidden, true);
  });

  test(locale + ' · README covers the entrance, stage, order, Stats and Markdown action', () => {
    const page = ['README.en.md', 'README.md', 'README.zh-TW.md'][i];
    const section = readFileSync(join(__dirname, '..', page), 'utf8')
      .split('### ' + messages.masteredBook[i] + '\n')[1]?.split('\n##')[0];
    for (const term of [messages.book[i] + ' → ' + messages.mastered[i], '8', 'A–Z', messages.statsButton[i],
      messages.masteredToday[i].split(' · ')[0], messages.masteredYesterday[i].split(' · ')[0],
      'YYYY-MM-DD', messages.masteredUnknownDate[i], messages.queueRefresh[i], messages.statsCopyMarkdown[i],
      messages.statsCopyAnki[i], 'UTF-8']) {
      assert.ok(section?.includes(term), page + ' ' + term);
    }
    assert.match(section, /visible count|当前条数|目前筆數/);
    assert.match(section, /empty list leaves the clipboard unchanged|空清单不会改变剪贴板内容|空清單不會變更剪貼簿內容/);
  });
}

test('missing, zero and invalid mastery times stay together even with fresh encounters and reviews', () => {
  const now = new Date(2024, 2, 1, 12).getTime();
  const entries = [undefined, 0, null, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER, '123', 1.5]
    .map(mastered_at => ({ mastered_at, last_seen: now / 1000, added: now / 1000, reviews: 10 }));
  const leapDay = { mastered_at: new Date(2024, 1, 29, 23, 59, 59).getTime() / 1000 };
  assert.deepEqual(groupMasteredByDay([...entries, leapDay], now), [
    { date: '2024-02-29', relative: 'yesterday', entries: [leapDay] },
    { date: null, relative: null, entries },
  ]);
  assert.deepEqual(groupMasteredByDay([], now), []);
});

test('local midnight bounds include both ends of a short or long day and both occurrences of 01:30', () => {
  const tz = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    for (const [month, day, hours, label] of [[2, 10, 23, '2024-03-10'], [10, 3, 25, '2024-11-03']]) {
      const start = new Date(2024, month, day).getTime() / 1000;
      const end = new Date(2024, month, day + 1).getTime() / 1000;
      assert.equal(end - start, hours * 3600);
      const entries = [start - 1, start, start + 5400, start + 9000, end - 1, end]
        .map(mastered_at => ({ mastered_at }));
      const groups = groupMasteredByDay(entries, end * 1000);
      assert.deepEqual(groups.map(g => g.relative), ['today', 'yesterday', null]);
      assert.deepEqual(groups[0].entries, [entries[5]]);
      assert.equal(groups[1].date, label);
      assert.deepEqual(groups[1].entries, entries.slice(1, 5));
      assert.deepEqual(groups[2].entries, [entries[0]]);
    }
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});

test('date groups, search and Markdown share the visible snapshot across locale changes and New Year', async () => {
  const midnight = new Date(2025, 0, 1).getTime() / 1000;
  let now = new Date(2025, 0, 1, 12).getTime();
  const entries = [
    { word: 'beta', mastered_at: midnight - 1, gloss: 'match' },
    { word: 'zebra', mastered_at: midnight + 3600, definition: 'match', sightings: [{ sentence: 'A zebra!' }] },
    { word: 'aardvark', mastered_at: 0, last_seen: midnight, gloss: 'match' },
    { word: 'apple', mastered_at: midnight, gloss: 'fruit' },
    { word: 'cherry', mastered_at: new Date(2024, 11, 29, 23).getTime() / 1000 },
    { word: 'hidden', mastered_at: midnight, archived: true },
    { word: 'learning', mastered_at: midnight - 1, stage: 7 },
  ].map(e => ({ stage: 8, encounters: 3, ...e }));
  const original = structuredClone(entries), copies = [];
  let reads = 0;
  const { id, window, locale } = await start('index', {}, {
    lexicon_list: () => { reads++; return entries; },
    copy: ({ text }) => copies.push(text),
  }, undefined, undefined, { Date: class extends Date { static now() { return now; } } });
  await id('lex-mastered').click();
  assert.equal(locale(), 'en');
  assert.deepEqual(headings(id), ['Today · 2025-01-01', 'Yesterday · 2024-12-31', '2024-12-29', 'Unknown mastery date']);
  assert.deepEqual(words(id), ['apple', 'zebra', 'beta', 'cherry', 'aardvark']);
  assert.equal(id('mastered-table').firstElementChild, id('mastered-columns'));
  for (const body of bodies(id)) {
    const th = body.firstElementChild.firstElementChild;
    assert.equal(th.tagName, 'TH');
    assert.equal(th.getAttribute('scope'), 'rowgroup');
    assert.equal(th.colSpan, 2);
  }
  const copy = id('mastered-copy');
  await copy.click();
  assert.equal(copies[0], [
    '## Today · 2025-01-01', '', '- **apple** — fruit', '- **zebra** — match', '  - A zebra\\!', '',
    '## Yesterday · 2024-12-31', '', '- **beta** — match', '',
    '## 2024-12-29', '', '- **cherry**', '',
    '## Unknown mastery date', '', '- **aardvark** — match', '',
  ].join('\n'));
  search(id, 'MATCH');
  assert.equal(reads, 1);
  now = new Date(2025, 0, 2).getTime();
  for (const [i, lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    window.applyLanguage(lang);
    const titles = [messages.masteredToday[i].replace('{date}', '2025-01-01'),
      messages.masteredYesterday[i].replace('{date}', '2024-12-31'), messages.masteredUnknownDate[i]];
    assert.deepEqual(headings(id), titles);
    assert.deepEqual(words(id), ['zebra', 'beta', 'aardvark']);
    assert.equal(id('mastered-summary').textContent, messages.masteredMatches[i].replace('{count}', 3).replace('{total}', 5));
    await copy.click();
    assert.equal(copies.at(-1), [
      '## ' + titles[0], '', '- **zebra** — match', '  - A zebra\\!', '',
      '## ' + titles[1], '', '- **beta** — match', '',
      '## ' + titles[2], '', '- **aardvark** — match', '',
    ].join('\n'));
  }
  await id('mastered-refresh').click();
  assert.equal(reads, 2);
  assert.deepEqual(headings(id), ['昨天 · 2025-01-01', '2024-12-31', '掌握日期不詳']);
  assert.deepEqual(words(id), ['zebra', 'beta', 'aardvark']);
  assert.deepEqual(entries, original);
});

test('default English and all 85 words are available without pagination, grading or queue commands', async () => {
  const entries = Array.from({ length: 85 }, (_, i) => ({
    word: 'word-' + String(84 - i).padStart(2, '0'), stage: 8, due: 0, encounters: i, sightings: [],
  }));
  const calls = [];
  let output;
  // Observe every IPC command, including unmocked ones, before main.js captures invoke.
  const { id, locale } = await start('index', {}, {
    lexicon_list: () => entries,
    copy: ({ text }) => { output = text; },
  }, undefined, 'trace(window.__TAURI__.core);\n' + read('main.js'), {
    trace(core) {
      const invoke = core.invoke;
      core.invoke = (command, args) => { calls.push(command); return invoke(command, args); };
    },
  });
  calls.length = 0;
  await id('lex-mastered').click();
  assert.equal(locale(), 'en');
  assert.equal(id('mastered-title').textContent, 'Mastered words');
  assert.deepEqual(words(id), entries.map(e => e.word).reverse());
  await id('mastered-copy').click();
  assert.equal(output.split('\n').filter(line => line.startsWith('- **')).length, 85);
  assert.ok(output.startsWith('## Unknown mastery date\n\n- **word\\-00**\n'));
  assert.ok(output.endsWith('- **word\\-84**\n'));
  assert.deepEqual(calls, ['lexicon_list', 'copy']);
});

test('loading and errors block copying, late refreshes cannot replace newer data, Back clears the search on reentry', async () => {
  let resolve, calls = 0;
  const pending = new Promise(done => { resolve = done; });
  const { id, document } = await app('en', {
    lexicon_list: () => {
      if (++calls === 1) throw new Error('read failed');
      if (calls === 2) return pending;
      return sample.entries;
    },
  });
  await id('lex-mastered').click();
  assert.equal(id('mastered-status').textContent, messages.masteredLoadFailed[0]);
  assert.equal(id('mastered-copy').disabled, true);
  assert.equal(document.activeElement, id('mastered-refresh'));
  const first = id('mastered-refresh').click();
  assert.equal(id('mastered-status').textContent, messages.masteredLoading[0]);
  assert.equal(id('mastered-copy').disabled, true);
  await id('mastered-refresh').click();
  search(id, 'alpha');
  await id('mastered-refresh').click();
  resolve([]);
  await first;
  assert.deepEqual(words(id), ['alpha']);
  assert.equal(id('mastered-status').hidden, true);
  await id('mastered-back').click();
  assert.equal(document.activeElement, id('lex-mastered'));
  await id('lex-mastered').click();
  assert.equal(id('mastered-search').value, '');
  assert.equal(words(id).length, 3);
});

test('clipboard errors are retryable, duplicate clicks are blocked and old notices cannot cross searches or refreshes', async () => {
  let calls = 0, resolve;
  const { id, window } = await app('en', {
    copy: () => {
      if (++calls === 1) throw new Error('unavailable');
      return new Promise(done => { resolve = done; });
    },
  });
  await id('lex-mastered').click();
  const copy = id('mastered-copy'), status = id('mastered-status');
  await copy.click();
  assert.equal(status.textContent, messages.reviewReceiptCopyFailed[0]);
  assert.equal(copy.disabled, false);
  const pending = copy.click();
  assert.equal(copy.disabled, true);
  await copy.click();
  assert.equal(calls, 2);
  search(id, 'bridge');
  resolve();
  await pending;
  assert.equal(status.hidden, true);
  assert.equal(copy.disabled, false);
  const old = copy.click();
  await id('mastered-refresh').click();
  resolve();
  await old;
  assert.equal(status.hidden, true);
  const current = copy.click();
  window.applyLanguage('zh-TW');
  resolve();
  await current;
  assert.equal(status.textContent, messages.reviewReceiptCopied[2]);
  assert.equal(id('mastered-summary').textContent, messages.masteredMatches[2].replace('{count}', 1).replace('{total}', 3));
});

test('markup-like words and glosses remain literal in cells, with no blank encounters or raw markup on copy', async () => {
  const entry = { word: '<i>hi</i>', stage: 8, encounters: 0, gloss: 'a | **b**', sightings: [] };
  let markdown;
  const { id } = await app('en', {
    lexicon_list: () => [entry], copy: ({ text }) => { markdown = text; },
  });
  await id('lex-mastered').click();
  const [row] = wordRows(id);
  assert.equal(row.firstElementChild.firstElementChild.textContent, entry.word);
  assert.equal(row.firstElementChild.lastElementChild.textContent, entry.gloss);
  assert.equal(row.lastElementChild.textContent, '0');
  await id('mastered-copy').click();
  assert.equal(markdown, '## Unknown mastery date\n\n- **&lt;i&gt;hi&lt;/i&gt;** — a \\| \\*\\*b\\*\\*\n');
});
