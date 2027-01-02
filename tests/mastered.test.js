const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { start, flush, read } = require('./ui-harness.js');
const { masteredEntries, masteredSortEntries, searchMastered, masteredRangeMatches, groupMasteredByDay,
  masteredPlainText, masteredMarkdown, masteredMarkdownTable, masteredAnkiTsv, masteredJson, masteredCsv, masteredTsv } = require('../ui/lib/helpers.js');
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
const wordRows = id => bodies(id).flatMap(body => body.children.filter(row => row.firstElementChild?.tagName === 'TD'));
const words = id => wordRows(id).map(row => row.firstElementChild.firstElementChild.textContent);
const copyButtons = id => [id('mastered-copy'), id('mastered-markdown-table-copy'), id('mastered-anki-copy'),
  id('mastered-json-copy'), id('mastered-csv-copy'), id('mastered-tsv-copy'),
  id('mastered-csv-rows-copy'), id('mastered-json-compact-copy'), id('mastered-plain-text-copy')];
const downloadButtons = id => [id('mastered-markdown-list-download'), id('mastered-markdown-table-download'),
  id('mastered-json-download'), id('mastered-json-compact-download'), id('mastered-csv-rows-download'), id('mastered-csv-download'),
  id('mastered-tsv-download'), id('mastered-plain-text-download')];
const markdownHeader = '| word | masteredAtUtc | meaning | note |\n| --- | --- | --- | --- |\n';
const csvHeader = 'word,masteredAtUtc,meaning,note\r\n';
const tsvHeader = 'word\tmasteredAtUtc\tmeaning\tnote\n';
function search(id, value) {
  id('mastered-search').value = value;
  id('mastered-search').oninput();
}

const rangeLabels = { all: 'all', week: 'statsWeek', month: 'statsMonth' };
const completenessLabels = { all: 'all', meaning: 'masteredHasMeaning', note: 'masteredHasNote', neither: 'masteredNeither' };
const lengthLabels = { all: 'all', short: 'masteredLengthShort', medium: 'masteredLengthMedium', long: 'masteredLengthLong' };
function checkFilter(id, group, labels, counts, selected = 'all', lang = 0) {
  for (const [option, key] of Object.entries(labels)) {
    const button = id('mastered-' + group + '-' + option);
    const label = messages[key][lang];
    assert.equal(button.textContent, counts
      ? messages.lexDueCount[lang].replace('{label}', label).replace('{count}', counts[option]) : label);
    assert.equal(button.getAttribute('aria-pressed'), String(selected === option));
    assert.equal(button.classList.contains('on'), selected === option);
    assert.equal(button.getAttribute('aria-controls'), 'mastered-table');
  }
}
const checkRanges = (id, ...args) => checkFilter(id, 'range', rangeLabels, ...args);
const checkCompleteness = (id, ...args) => checkFilter(id, 'completeness', completenessLabels, ...args);
const checkLengths = (id, ...args) => checkFilter(id, 'length', lengthLabels, ...args);

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const letterButtons = id => id('mastered-initials').children.filter(node =>
  node.tagName === 'BUTTON' && node.id !== 'mastered-initial-all');
const initial = (id, letter) => letter === 'all' ? id('mastered-initial-all') : letterButtons(id)[letters.indexOf(letter)];
function checkInitials(id, counts, selected = 'all', lang = 0) {
  assert.equal(letterButtons(id).length, 26);
  for (const key of ['all', ...letters]) {
    const button = initial(id, key);
    const label = key === 'all' ? messages.all[lang] : key;
    assert.equal(button.textContent, counts
      ? messages.lexDueCount[lang].replace('{label}', label).replace('{count}', counts[key] ?? 0) : label);
    assert.equal(button.getAttribute('aria-controls'), 'mastered-table');
    assert.equal(button.getAttribute('aria-pressed'), String(key === selected));
    assert.equal(button.classList.contains('on'), key === selected);
    assert.equal(button.tabIndex, key === selected ? 0 : -1);
  }
}

// Synthetic local calendar dates on either side of New Year.
const day = offset => new Date(2025, 0, 4 + offset).getTime() / 1000;
const dated = (word, offset, gloss = 'match') => ({
  word, gloss, mastered_at: offset === null ? 0 : day(offset), stage: 8, encounters: 1, sightings: [],
});
async function openDated(handlers, ui_lang) {
  const clock = { now: day(0) * 1000 };
  const timers = new Set();
  const view = await start('index', { ui_lang }, handlers, undefined, undefined, {
    Date: class extends Date { static now() { return clock.now; } },
    setTimeout(run, delay) { const timer = { run, delay }; timers.add(timer); return timer; },
    clearTimeout(timer) { timers.delete(timer); },
  });
  await view.id('lex-mastered').click();
  return { ...view, clock, timers };
}

test('recent ranges use local midnight boundaries across both DST changes and never infer unknown dates', () => {
  const tz = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    for (const [month, date, shift] of [[2, 11, -1], [10, 4, 1]]) {
      const midnight = offset => new Date(2024, month, date + offset).getTime() / 1000;
      const start30 = midnight(-29), start7 = midnight(-6), end = midnight(1);
      assert.equal(end - start7, (7 * 24 + shift) * 3600);
      assert.equal(end - start30, (30 * 24 + shift) * 3600);
      const entries = [start30 - 1, start30, start7 - 1, start7, end - 1, end,
        undefined, 0, null, -1, String(start7), start7 + 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]
        .map(mastered_at => ({ mastered_at, added: start7, last_seen: start7 }));
      const now = midnight(0) * 1000;
      for (const [range, visible] of [['week', entries.slice(3, 5)], ['month', entries.slice(1, 5)], ['all', entries]]) {
        const result = masteredRangeMatches(entries, range, now);
        assert.deepEqual(result.matches, visible);
        assert.deepEqual(result.counts, { all: entries.length, week: 2, month: 4 });
        assert.equal(result.endMs, end * 1000);
      }
    }
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});

test('initial counts use the first trimmed ASCII letter, leaving other starts under All', () => {
  const entries = [' Apple', 'apricot', 'ZOO', '2alpha', '-zoo', 'éclair', '中文', 'ßeta', ''].map(word => dated(word, 0));
  entries.push(dated('ant', -10), dated('atlas', null));
  const now = day(0) * 1000;
  const all = masteredRangeMatches(entries, 'week', now);
  assert.deepEqual(all.matches, entries.slice(0, 9));
  assert.equal(all.initialCounts.all, 9);
  assert.deepEqual([...letters].map(key => all.initialCounts[key]), [2, ...Array(24).fill(0), 1]);
  const a = masteredRangeMatches(entries, 'week', now, 'A');
  assert.deepEqual(a.matches, entries.slice(0, 2));
  assert.deepEqual(a.counts, { all: 4, week: 2, month: 3 });
  assert.deepEqual(a.initialCounts, all.initialCounts);
  assert.deepEqual(masteredRangeMatches(entries, 'all', now, 'Z').matches, [entries[2]]);
});

test('completeness uses trimmed meaning and note independently, with the same fallback as JSON', () => {
  const entries = [
    { ...dated('both', 0, ' short '), definition: 'long', note: ' memo ' },
    { ...dated('fallback', -6, ' \t'), definition: ' full ', note: '\u3000' },
    { ...dated('note', -7, ''), note: ' memo ' },
    { ...dated('blank', null, '\n'), definition: '\u00a0', note: ' \t' },
    { word: 'missing' }, { word: 'invalid', gloss: 1, definition: null, note: false },
  ];
  const original = structuredClone(entries);
  const expected = { all: entries, meaning: entries.slice(0, 2), note: [entries[0], entries[2]], neither: entries.slice(3) };
  for (const [option, rows] of Object.entries(expected)) {
    const result = masteredRangeMatches(entries, 'all', day(0) * 1000, 'all', option);
    assert.deepEqual(result.matches, rows);
    assert.deepEqual(result.completenessCounts, { all: 6, meaning: 2, note: 2, neither: 3 });
    assert.equal(result.counts.all, rows.length);
    assert.equal(result.initialCounts.all, rows.length);
  }
  assert.deepEqual(searchMastered(entries, 'memo'), []);
  assert.deepEqual(searchMastered(entries, 'full'), [entries[1]]);
  assert.deepEqual(entries, original);
});

test('word length counts Unicode letters only and partitions mastered words at 4/5 and 8/9', () => {
  const short = [" can't ", 'café', 'cafe\u0301', '𐐀abc', '🖊a-1b c.d', '123', ''].map(word => dated(word, 0));
  const medium = ['apple', 'ice cream', 'école', '𐐀abcd', '一二三四五'].map(word => dated(word, 0));
  const long = ['pineapple', 'a-b cdefghij'].map(word => dated(word, 0));
  const all = [...short, ...medium, ...long], original = structuredClone(all);
  for (const [option, expected] of Object.entries({ all, short, medium, long })) {
    const result = masteredRangeMatches(all, 'all', day(0) * 1000, 'all', 'all', option);
    assert.deepEqual(result.matches, expected);
    assert.deepEqual(result.lengthCounts, { all: 14, short: 7, medium: 5, long: 2 });
  }
  assert.deepEqual(all, original);
});

test('each filter count predicts changing just that selection across all four groups', () => {
  const entries = [
    { ...dated('Able', 0), note: 'both' }, dated('apple', -6, ''), dated('adventure', -7),
    { ...dated('bee', -29, ''), note: 'note only' }, dated('bright', -30), dated('blackbird', null),
    dated('中文', -1), { ...dated('Éclair', 0, ''), definition: 'match' },
  ];
  const now = day(0) * 1000;
  for (const query of ['', 'match']) {
    const results = searchMastered(entries, query);
    const select = (range, letter, completeness, length) =>
      masteredRangeMatches(results, range, now, letter, completeness, length);
    // Include a missing initial as well as all initials present in the sample.
    for (const range of Object.keys(rangeLabels)) for (const letter of ['all', 'A', 'B', 'Z']) {
      for (const completeness of Object.keys(completenessLabels)) for (const length of Object.keys(lengthLabels)) {
        const state = [range, letter, completeness, length];
        const { counts, initialCounts, completenessCounts, lengthCounts } = select(...state);
        for (const [index, group] of [counts, initialCounts, completenessCounts, lengthCounts].entries()) {
          for (const [option, count] of Object.entries(group)) {
            const next = state.slice();
            next[index] = option;
            assert.equal(count, select(...next).matches.length, state + ' → ' + next);
          }
        }
      }
    }
  }
});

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

test('mastered sorts use mastery time, natural word order and keep unknown dates last', () => {
  const entries = [
    { word: 'word10', mastered_at: day(-1) }, { word: 'word2', mastered_at: day(-1) },
    { word: 'word1', mastered_at: day(-3) }, { word: 'zebra', mastered_at: day(-2) },
    { word: 'legacy', mastered_at: 0 },
  ];
  assert.deepEqual(masteredSortEntries(entries, 'recent').map(e => e.word),
    ['word2', 'word10', 'zebra', 'word1', 'legacy']);
  assert.deepEqual(masteredSortEntries(entries, 'earliest').map(e => e.word),
    ['word1', 'zebra', 'word2', 'word10', 'legacy']);
  assert.deepEqual(masteredSortEntries(entries, 'alpha').map(e => e.word),
    ['legacy', 'word1', 'word2', 'word10', 'zebra']);
  assert.deepEqual(entries.map(e => e.word), ['word10', 'word2', 'word1', 'zebra', 'legacy']);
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

test('mastered Markdown table escapes text, flattens line breaks and keeps only the four export fields', () => {
  const entries = [
    { word: 'a|b\r\nc', mastered_at: Date.UTC(2025, 0, 4, 6, 7, 8) / 1000,
      gloss: ' 語|義\n<b>& ', definition: 'unused', note: 'one|two\rthree\u2028four\u2029five',
      tags: ['excluded'], sightings: [{ sentence: 'hidden' }], app: 'omitted' },
    { word: 'legacy', mastered_at: 0, gloss: ' ', definition: ' *fallback* ', note: '\t' },
    { word: 'blank', mastered_at: Number.MAX_SAFE_INTEGER },
  ];
  const original = structuredClone(entries);
  assert.equal(masteredMarkdownTable(entries), markdownHeader +
    '| a\\|b c | 2025-01-04T06:07:08.000Z | 語\\|義 &lt;b&gt;&amp; | one\\|two three four five |\n' +
    '| legacy |  | \\*fallback\\* |  |\n| blank |  |  |  |\n');
  assert.deepEqual(entries, original);
});

test('mastered Markdown table preserves literal backslashes next to pipes without adding cells', () => {
  assert.equal(masteredMarkdownTable([{ word: 'a\\|b', gloss: '||', note: 'x\\n\u0085y\\' }]),
    markdownHeader + '| a\\\\\\|b |  | \\|\\| | x\\\\n y\\\\ |\n');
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

test('mastered JSON keeps order, uses UTC dates, includes optional meaning and note, and escapes synthetic text', () => {
  const entries = [
    { word: 'a"b\\c\n', mastered_at: Date.UTC(2025, 0, 4, 6, 7, 8) / 1000,
      gloss: 'meaning\n<&', note: 'note\t"' },
    { word: 'legacy', mastered_at: 0, definition: 'fallback' },
  ];
  const text = masteredJson(entries);
  assert.equal(text, JSON.stringify([
    { word: 'a"b\\c\n', masteredAtUtc: '2025-01-04T06:07:08.000Z', meaning: 'meaning\n<&', note: 'note\t"' },
    { word: 'legacy', masteredAtUtc: null, meaning: 'fallback' },
  ], null, 2) + '\n');
  assert.deepEqual(JSON.parse(text), [
    { word: 'a"b\\c\n', masteredAtUtc: '2025-01-04T06:07:08.000Z', meaning: 'meaning\n<&', note: 'note\t"' },
    { word: 'legacy', masteredAtUtc: null, meaning: 'fallback' },
  ]);
  assert.equal(masteredJson([]), '');
  assert.equal(masteredJson([{ word: ' ' }]), '');
});

test('compact JSON round-trips a single line without losing literal escapes or optional fields', () => {
  const entries = [
    { word: 'é"\r\n\\t', mastered_at: day(0), gloss: 'a\u0085b\u2028c\u2029d', note: 'a\\u2028b\t字',
      tags: ['omitted'], sightings: [{ sentence: 'omitted' }] },
    { word: 'repeat', mastered_at: 0, definition: 'fallback' }, { word: 'repeat' },
  ];
  const before = structuredClone(entries);
  const compact = masteredJson(entries, { compact: true });
  assert.doesNotMatch(compact, /[\r\n\u0085\u2028\u2029]/);
  assert.deepEqual(JSON.parse(compact), [
    { word: entries[0].word, masteredAtUtc: new Date(day(0) * 1000).toISOString(),
      meaning: entries[0].gloss, note: entries[0].note },
    { word: 'repeat', masteredAtUtc: null, meaning: 'fallback' },
    { word: 'repeat', masteredAtUtc: null },
  ]);
  assert.deepEqual(JSON.parse(compact), JSON.parse(masteredJson(entries)));
  assert.deepEqual(entries, before);
});

test('mastered TSV keeps four columns per line and distinguishes literal escapes from control characters', () => {
  const entries = [
    { word: 'a\tb\\t\r\nc', mastered_at: Date.UTC(2025, 0, 4, 6, 7, 8) / 1000,
      gloss: ' 語\t義\r\n"<&>" ', definition: 'unused', note: ' one\\two\nthree\rfour\tfive ',
      tags: ['excluded'], sightings: [{ sentence: 'hidden' }], app: 'omitted' },
    { word: 'legacy', mastered_at: 0, gloss: ' ', definition: ' fallback ', note: '\t' },
    { word: 'blank', mastered_at: Number.MAX_SAFE_INTEGER },
  ];
  const original = structuredClone(entries);
  const text = masteredTsv(entries);
  assert.equal(text, tsvHeader +
    'a\\tb\\\\t\\r\\nc\t2025-01-04T06:07:08.000Z\t語\\t義\\r\\n"<&>"\tone\\\\two\\nthree\\rfour\\tfive\n' +
    'legacy\t\tfallback\t\nblank\t\t\t\n');
  assert.doesNotMatch(text, /\r/);
  for (const line of text.slice(0, -1).split('\n')) assert.equal(line.split('\t').length, 4);
  assert.deepEqual(entries, original);
});

test('mastered TSV uses the same word whitespace rules as the native download', () => {
  assert.equal(masteredTsv([{ word: 'apple' }, { word: ' \uFEFF\u3000' }]), '');
  assert.equal(masteredTsv([{ word: '\u0085' }]), tsvHeader + '\u0085\t\t\t\n');
});

test('mastered TSV protects formula-like cells without changing punctuation or literal escape sequences', () => {
  assert.equal(masteredTsv([
    { word: '  =1', gloss: '+2', note: '-3' },
    { word: '\tstart', definition: '@name', note: "'=4" },
    { word: 'a=b', gloss: 'a-b', note: 'a@b + c\\r\\n' },
  ]), tsvHeader +
    "'  =1\t\t'+2\t'-3\n" +
    "\\tstart\t\t'@name\t''=4\n" +
    'a=b\t\ta-b\ta@b + c\\\\r\\\\n\n');
});

test('mastered CSV quotes multiline fields and shares the JSON field allowlist', () => {
  const entries = [
    { word: 'a,"b"', mastered_at: Date.UTC(2025, 0, 4, 6, 7, 8) / 1000,
      gloss: ' 語,義\r\n"<&>" ', definition: 'unused', note: ' one\ttwo\nthree ',
      tags: ['excluded'], sightings: [{ sentence: 'hidden' }], app: 'omitted' },
    { word: 'legacy', mastered_at: 0, gloss: ' ', definition: ' fallback ', note: '\t' },
    { word: 'blank', mastered_at: Number.MAX_SAFE_INTEGER },
  ];
  const original = structuredClone(entries);
  const rows =
    '"a,""b""","2025-01-04T06:07:08.000Z","語,義\r\n""<&>""","one\ttwo\nthree"\r\n' +
    '"legacy","","fallback",""\r\n"blank","","",""\r\n';
  assert.equal(masteredCsv(entries), csvHeader + rows);
  assert.equal(masteredCsv(entries, { includeHeader: false }), rows);
  assert.deepEqual(entries, original);
});

test('headerless CSV keeps the entire first record, duplicate words and spreadsheet protection', () => {
  const entries = [
    { word: '=a,"b"\r\nc', gloss: '-2', note: '+3' },
    { word: 'word', note: '@memo' }, { word: 'word' },
  ];
  const rows = masteredCsv(entries, { includeHeader: false });
  assert.equal(rows, '"\'=a,""b""\r\nc","","\'-2","\'+3"\r\n"word","","","\'@memo"\r\n"word","","",""\r\n');
  assert.equal(masteredCsv(entries), csvHeader + rows);
});

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · headerless CSV download matches copy bytes and preserves the visible count', async () => {
    const files = [], copies = [];
    const entries = [
      { ...dated('=apple', 0, 'fruit'), note: 'note' },
      dated('banana', -1, 'yellow'), dated('banana', null, 'repeat'),
    ];
    const path = 'Downloads/Glance-mastered-rows.csv';
    const { id } = await openDated({
      lexicon_list: () => entries,
      export_mastered_csv_rows: ({ csv }) => { files.push(csv); return path; },
      copy: ({ text }) => copies.push(text),
    }, locale);
    const download = id('mastered-csv-rows-download'), status = id('mastered-status');
    assert.equal(download.textContent, messages.masteredCsvRowsDownload[i]);
    assert.equal(download.title, messages.masteredCsvRowsDownloadTip[i]);
    id('mastered-sort').value = 'earliest';
    id('mastered-sort').onchange();
    await download.click();
    await id('mastered-csv-rows-copy').click();
    assert.equal(files.length, 1);
    assert.equal(files[0], copies[0]);
    assert.equal(files[0], masteredCsv([entries[1], entries[0], entries[2]], { includeHeader: false }));
    assert.doesNotMatch(files[0], /^word,masteredAtUtc,meaning,note/);
    assert.doesNotMatch(files[0], /^\uFEFF/);
    assert.equal(status.textContent, messages.masteredCsvRowsCopied[i].replace('{count}', 3));
    search(id, 'missing');
    await download.onclick();
    assert.equal(files.length, 1);
    assert.equal(status.textContent, messages.noMatches[i]);
    assert.equal(copies.length, 1);
  });

  test(locale + ' · compact JSON download matches copy bytes as one line and preserves the visible count', async () => {
    const files = [], copies = [];
    const entries = [
      { ...dated('a"b', 0, 'line\n<&'), note: 'note\t\\' },
      dated('repeat', -1, 'old'), dated('repeat', null, 'unknown'),
    ];
    const path = 'Downloads/Glance-mastered-compact.json';
    const { id } = await openDated({
      lexicon_list: () => entries,
      export_mastered_json_compact: ({ json }) => { files.push(json); return path; },
      copy: ({ text }) => copies.push(text),
    }, locale);
    const download = id('mastered-json-compact-download'), status = id('mastered-status');
    assert.equal(download.textContent, messages.masteredJsonCompactDownload[i]);
    assert.equal(download.title, messages.masteredJsonCompactDownloadTip[i]);
    id('mastered-sort').value = 'alpha';
    id('mastered-sort').onchange();
    await download.click();
    await id('mastered-json-compact-copy').click();
    assert.equal(files.length, 1);
    assert.equal(files[0], copies[0]);
    assert.equal(files[0], masteredJson(entries, { compact: true }));
    assert.doesNotMatch(files[0], /[\r\n\u0085\u2028\u2029]/);
    assert.equal(status.textContent, messages.masteredJsonCompactCopied[i].replace('{count}', 3));
    search(id, 'missing');
    await download.onclick();
    assert.equal(files.length, 1);
    assert.equal(status.textContent, messages.noMatches[i]);
    assert.equal(copies.length, 1);
  });
}

test('empty or invalid mastered rows never produce a header or partial output', () => {
  for (const invalid of [undefined, [], [null], [{ word: 'valid' }, { word: '  ' }], [{ word: 12 }]]) {
    assert.equal(masteredMarkdownTable(invalid), '');
    assert.equal(masteredTsv(invalid), '');
    assert.equal(masteredCsv(invalid), '');
    assert.equal(masteredCsv(invalid, { includeHeader: false }), '');
    assert.equal(masteredJson(invalid), '');
    assert.equal(masteredJson(invalid, { compact: true }), '');
  }
});

test('mastered CSV protects spreadsheet prefixes in every text column without changing ordinary punctuation', () => {
  assert.equal(masteredCsv([
    { word: '  =1', gloss: '+2', note: '-3' },
    { word: '\tstart', definition: '@name', note: "'=4" },
    { word: 'a=b', gloss: 'a-b', note: 'a@b + c' },
  ]), csvHeader +
    '"\'  =1","","\'+2","\'-3"\r\n' +
    '"\'\tstart","","\'@name","\'\'=4"\r\n' +
    '"a=b","","a-b","a@b + c"\r\n');
});

test('JSON copy follows search, date, initial and sort filters and leaves empty selections untouched', async () => {
  const copies = [];
  const entries = [
    { ...dated('a"b', -2, 'match\n<&'), note: 'note\t"' },
    dated('apple', -1, 'match'), dated('banana', 0, 'match'), dated('zebra', -10, 'match'),
  ];
  const { id } = await openDated({
    lexicon_list: () => entries,
    copy: ({ text }) => copies.push(text),
  });
  const json = id('mastered-json-copy');
  assert.equal(json.textContent, messages.masteredJsonCopy[0]);
  assert.equal(json.title, messages.masteredJsonCopyTip[0]);
  id('mastered-search').value = 'match';
  id('mastered-search').oninput();
  id('mastered-range-month').click();
  initial(id, 'A').click();
  id('mastered-sort').value = 'earliest';
  id('mastered-sort').onchange();
  assert.deepEqual(words(id), ['a"b', 'apple']);
  await json.click();
  assert.deepEqual(JSON.parse(copies[0]).map(({ word }) => word), ['a"b', 'apple']);
  assert.equal(id('mastered-status').textContent, messages.masteredJsonCopied[0].replace('{count}', 2));

  id('mastered-search').value = 'absent';
  id('mastered-search').oninput();
  assert.equal(json.disabled, true);
  await json.click();
  assert.equal(copies.length, 1);
  assert.equal(id('mastered-status').textContent, messages.noMatches[0]);
});

test('repeated JSON clicks and a late JSON reply after refresh write once and cannot report stale success', async () => {
  let resolve, calls = 0;
  const { id } = await app('en', {
    copy: () => {
      calls++;
      return new Promise(done => { resolve = done; });
    },
  });
  await id('lex-mastered').click();
  const json = id('mastered-json-copy'), status = id('mastered-status');
  const pending = json.click();
  assert.equal(calls, 1);
  assert.equal(json.disabled, true);
  await json.click();
  assert.equal(calls, 1);
  await id('mastered-refresh').click();
  assert.equal(status.hidden, true);
  assert.equal(json.disabled, false);
  resolve();
  await pending;
  assert.equal(calls, 1);
  assert.equal(status.hidden, true);
  assert.equal(json.disabled, false);
});

test('plain text preserves literal words, duplicates and order with exactly one LF per row', () => {
  const entries = [
    { word: ' \uFEFF=+A_*|<b>&"\\  B ', gloss: 'omitted', note: 'omitted' },
    { word: '学\r\n习\t中\u0085文\u2028a\u2029b\x00\x7f\u009fc' },
    { word: 'café' }, { word: 'café' },
  ];
  const before = structuredClone(entries);
  assert.equal(masteredPlainText(entries), '=+A_*|<b>&"\\  B\n学 习 中 文 a b c\ncafé\ncafé\n');
  assert.deepEqual(entries, before);
  for (const input of [null, {}, []]) assert.equal(masteredPlainText(input), '');
  for (const row of [null, {}, { word: 1 }, { word: '' }, { word: '\uFEFF \t\x00\u0085' }]) {
    assert.equal(masteredPlainText([entries[0], row, entries[1]]), '');
  }
});

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · headerless CSV and compact JSON keep same-spelling rows distinct across date sorts', async () => {
    const copies = [];
    const { id } = await openDated({
      lexicon_list: () => [
        { ...dated('bank', -2, 'river'), note: 'shore' },
        dated('bank', null, 'reserve'),
        { ...dated('bank', 0, 'finance'), note: 'loan' },
      ],
      copy: ({ text }) => copies.push(text),
    }, locale);
    const older = { word: 'bank', masteredAtUtc: new Date(day(-2) * 1000).toISOString(), meaning: 'river', note: 'shore' };
    const newer = { word: 'bank', masteredAtUtc: new Date(day(0) * 1000).toISOString(), meaning: 'finance', note: 'loan' };
    const unknown = { word: 'bank', masteredAtUtc: null, meaning: 'reserve' };
    const sort = id('mastered-sort'), status = id('mastered-status');
    for (const [mode, rows] of [
      ['recent', [newer, older, unknown]],
      ['earliest', [older, newer, unknown]],
    ]) {
      sort.value = mode;
      sort.onchange();
      assert.deepEqual(words(id), ['bank', 'bank', 'bank']);
      assert.deepEqual(wordRows(id).map(row => row.firstElementChild.children[1].textContent),
        rows.map(row => row.meaning));
      await id('mastered-csv-rows-copy').click();
      assert.equal(status.textContent, messages.masteredCsvRowsCopied[i].replace('{count}', 3));
      await id('mastered-json-compact-copy').click();
      assert.equal(status.textContent, messages.masteredJsonCompactCopied[i].replace('{count}', 3));
      const csv = rows.map(row =>
        '"bank","' + (row.masteredAtUtc ?? '') + '","' + row.meaning + '","' + (row.note ?? '') + '"\r\n').join('');
      assert.deepEqual(copies.splice(0), [csv, JSON.stringify(rows)]);
    }
  });

  test(locale + ' · headerless CSV and compact JSON reject partial copies and recover after zero matches', async () => {
    const copies = [];
    const { id } = await openDated({
      lexicon_list: () => [dated('valid', null, 'one'), dated('   ', 0, 'invalid row')],
      copy: ({ text }) => copies.push(text),
    }, locale);
    const csv = id('mastered-csv-rows-copy'), json = id('mastered-json-compact-copy');
    const status = id('mastered-status');
    await csv.click();
    assert.equal(status.textContent, messages.masteredCsvRowsCopyFailed[i]);
    await json.click();
    assert.equal(status.textContent, messages.masteredJsonCompactCopyFailed[i]);
    search(id, 'no such word');
    await csv.onclick();
    await json.onclick();
    assert.equal(status.textContent, messages.noMatches[i]);
    assert.deepEqual(copies, []);
    search(id, 'one');
    assert.deepEqual(words(id), ['valid']);
    await csv.click();
    assert.equal(status.textContent, messages.masteredCsvRowsCopied[i].replace('{count}', 1));
    await json.click();
    assert.equal(status.textContent, messages.masteredJsonCompactCopied[i].replace('{count}', 1));
    assert.deepEqual(copies, ['"valid","","one",""\r\n', '[{"word":"valid","masteredAtUtc":null,"meaning":"one"}]']);
  });

  test(locale + ' · plain text keeps equal-count filters separate when mastery timestamps tie', async () => {
    const copies = [], files = [];
    let finish;
    const { id } = await openDated({
      lexicon_list: () => [
        dated('ray10', 0, 'first'), dated('bay10', 0, 'second'),
        dated('bay2', 0, 'second'), dated('ray2', 0, 'first'),
      ],
      copy: ({ text }) => copies.push(text),
      export_mastered_plain_text: ({ text }) => {
        files.push(text);
        if (files.length === 1) return new Promise(resolve => { finish = resolve; });
        return 'Glance-mastered-2.txt';
      },
    }, locale);
    const save = id('mastered-plain-text-download'), status = id('mastered-status');
    search(id, 'first');
    assert.deepEqual(words(id), ['ray2', 'ray10']);
    const pending = save.click();
    search(id, 'second');
    assert.deepEqual(words(id), ['bay2', 'bay10']);
    finish('Glance-mastered.txt');
    await pending;
    assert.equal(status.hidden, true);
    assert.deepEqual(files, ['ray2\nray10\n']);
    assert.deepEqual(copies, []);
    assert.equal(id('mastered-summary').textContent,
      messages.masteredMatches[i].replace('{count}', 2).replace('{total}', 4));
    await id('mastered-plain-text-copy').click();
    assert.equal(status.textContent, messages.masteredPlainTextCopied[i].replace('{count}', 2));
    await save.click();
    assert.deepEqual(copies, ['bay2\nbay10\n']);
    assert.deepEqual(files, ['ray2\nray10\n', 'bay2\nbay10\n']);
    assert.equal(status.textContent, messages.masteredPlainTextDownloaded[i]
      .replace('{count}', 2).replace('{path}', 'Glance-mastered-2.txt'));
  });

  test(locale + ' · plain text actions block a blank word and recover when it is filtered out', async () => {
    const copies = [], files = [];
    const { id } = await openDated({
      lexicon_list: () => [dated('ice\r\ncream', 0, 'keep'), dated('\uFEFF\u0085\x00', -1), dated('A&B', null, 'keep')],
      copy: ({ text }) => copies.push(text),
      export_mastered_plain_text: ({ text }) => { files.push(text); return 'Glance-mastered.txt'; },
    }, locale);
    const copy = id('mastered-plain-text-copy'), status = id('mastered-status');
    const download = id('mastered-plain-text-download');
    assert.equal(copy.textContent, messages.masteredPlainTextCopy[i]);
    assert.equal(copy.title, messages.masteredPlainTextCopyTip[i]);
    assert.equal(copy.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    await copy.click();
    assert.deepEqual(copies, []);
    assert.equal(status.textContent, messages.masteredPlainTextCopyFailed[i]);
    await download.click();
    assert.deepEqual(files, []);
    assert.equal(status.textContent, messages.masteredPlainTextDownloadFailed[i]);
    search(id, 'keep');
    assert.deepEqual(words(id), ['ice\r\ncream', 'A&B']);
    await copy.click();
    assert.deepEqual(copies, ['ice cream\nA&B\n']);
    assert.equal(status.textContent, messages.masteredPlainTextCopied[i].replace('{count}', 2));
    await download.click();
    assert.deepEqual(files, copies);
    assert.equal(copies.length, 1);
    assert.equal(status.textContent,
      messages.masteredPlainTextDownloaded[i].replace('{count}', 2).replace('{path}', 'Glance-mastered.txt'));
  });

  test(locale + ' · plain text, Markdown, JSON, CSV and TSV downloads follow all five filters and each visible sort', async () => {
    const noted = (...args) => ({ ...dated(...args), note: '備忘' });
    const entries = [
      { ...noted('apple', 0, '=match, "紅"\r\n果'), note: '@備忘', definition: 'A & B',
        sightings: [{ sentence: 'One *apple*.' }, { sentence: 'One *apple*.' }] },
      { ...noted('apricot', -1, ''), definition: 'Match 🍑', note: 'a, "b"\n第二行\t\\t' },
      noted('almond', -6),
      noted('amaze', 0, 'skip'), noted('aster', -7), noted('berry', 0), dated('amber', 0), noted('ant', 0),
      { ...noted('almost', 0), stage: 7 }, { ...noted('archived', 0), archived: true },
    ];
    const path = 'Downloads/Glance-mastered-2.csv', markdownPath = 'Downloads/Glance-mastered-2.md';
    const listPath = 'Downloads/Glance-mastered-list-2.md', listDownloads = [];
    const textPath = 'Downloads/Glance-mastered-2.txt', textDownloads = [];
    const tsvPath = 'Downloads/Glance-mastered-2.tsv';
    const jsonPath = 'Downloads/Glance-mastered-2.json';
    const downloads = [], markdownDownloads = [], jsonDownloads = [], tsvDownloads = [], copies = [];
    let reads = 0;
    const { id } = await openDated({
      lexicon_list: () => { reads++; return entries; },
      export_mastered_csv: ({ csv }) => { downloads.push(csv); return path; },
      export_mastered_plain_text: ({ text }) => { textDownloads.push(text); return textPath; },
      export_mastered_markdown_list: ({ markdown }) => { listDownloads.push(markdown); return listPath; },
      export_mastered_markdown: ({ markdown }) => { markdownDownloads.push(markdown); return markdownPath; },
      export_mastered_json: ({ json }) => { jsonDownloads.push(json); return jsonPath; },
      export_mastered_tsv: ({ tsv }) => { tsvDownloads.push(tsv); return tsvPath; },
      copy: ({ text }) => copies.push(text),
    }, locale);
    const download = id('mastered-csv-download'), markdownDownload = id('mastered-markdown-table-download');
    const csvRows = id('mastered-csv-rows-copy');
    assert.equal(csvRows.textContent, messages.masteredCsvRowsCopy[i]);
    assert.equal(csvRows.title, messages.masteredCsvRowsCopyTip[i]);
    assert.equal(csvRows.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    const tsvDownload = id('mastered-tsv-download'), sort = id('mastered-sort');
    const jsonDownload = id('mastered-json-download');
    const compact = id('mastered-json-compact-copy');
    assert.equal(compact.textContent, messages.masteredJsonCompactCopy[i]);
    assert.equal(compact.title, messages.masteredJsonCompactCopyTip[i]);
    assert.equal(compact.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    const listDownload = id('mastered-markdown-list-download');
    const textDownload = id('mastered-plain-text-download');
    assert.equal(textDownload.textContent, messages.masteredPlainTextDownload[i]);
    assert.equal(textDownload.title, messages.masteredPlainTextDownloadTip[i]);
    assert.equal(textDownload.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    assert.equal(listDownload.textContent, messages.masteredMarkdownListDownload[i]);
    assert.equal(listDownload.title, messages.masteredMarkdownListDownloadTip[i]);
    assert.equal(listDownload.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    assert.equal(jsonDownload.textContent, messages.masteredJsonDownload[i]);
    assert.equal(jsonDownload.title, messages.masteredJsonDownloadTip[i]);
    assert.equal(jsonDownload.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    assert.equal(download.textContent, messages.masteredCsvDownload[i]);
    assert.equal(download.title, messages.masteredCsvDownloadTip[i]);
    assert.equal(download.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    assert.equal(markdownDownload.textContent, messages.masteredMarkdownTableDownload[i]);
    assert.equal(markdownDownload.title, messages.masteredMarkdownTableDownloadTip[i]);
    assert.equal(markdownDownload.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    assert.equal(tsvDownload.textContent, messages.masteredTsvDownload[i]);
    assert.equal(tsvDownload.title, messages.masteredTsvDownloadTip[i]);
    assert.equal(tsvDownload.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    search(id, ' MATCH ');
    id('mastered-range-week').click();
    initial(id, 'A').click();
    id('mastered-completeness-note').click();
    id('mastered-length-medium').click();
    const iso = offset => new Date(day(offset) * 1000).toISOString();
    const listRows = {
      apple: '- **apple** — \\=match, &quot;紅&quot; 果\n  - A &amp; B\n  - One \\*apple\\*\\.\n',
      apricot: '- **apricot** — Match 🍑\n',
      almond: '- **almond** — match\n',
    };
    const titles = {
      apple: messages.masteredToday[i].replace('{date}', '2025-01-04'),
      apricot: messages.masteredYesterday[i].replace('{date}', '2025-01-03'),
      almond: '2024-12-29',
    };
    const jsonRows = {
      apple: { word: 'apple', masteredAtUtc: iso(0), meaning: '=match, "紅"\r\n果', note: '@備忘' },
      apricot: { word: 'apricot', masteredAtUtc: iso(-1), meaning: 'Match 🍑', note: 'a, "b"\n第二行\t\\t' },
      almond: { word: 'almond', masteredAtUtc: iso(-6), meaning: 'match', note: '備忘' },
    };
    const lines = {
      apple: '"apple","' + iso(0) + '","\'=match, ""紅""\r\n果","\'@備忘"\r\n',
      apricot: '"apricot","' + iso(-1) + '","Match 🍑","a, ""b""\n第二行\t\\t"\r\n',
      almond: '"almond","' + iso(-6) + '","match","備忘"\r\n',
    };
    const tsvLines = {
      apple: 'apple\t' + iso(0) + '\t\'=match, "紅"\\r\\n果\t\'@備忘\n',
      apricot: 'apricot\t' + iso(-1) + '\tMatch 🍑\ta, "b"\\n第二行\\t\\\\t\n',
      almond: 'almond\t' + iso(-6) + '\tmatch\t備忘\n',
    };
    for (const [mode, expected] of [
      ['recent', ['apple', 'apricot', 'almond']],
      ['earliest', ['almond', 'apricot', 'apple']],
      ['alpha', ['almond', 'apple', 'apricot']],
    ]) {
      sort.value = mode;
      sort.onchange();
      assert.deepEqual(words(id), expected);
      assert.ok(downloadButtons(id).every(button => !button.disabled));
      const visible = expected.map(word => entries.find(entry => entry.word === word));
      const before = downloads.length, beforeCopy = copies.length;
      const beforeMarkdown = markdownDownloads.length, beforeTsv = tsvDownloads.length;
      const beforeJson = jsonDownloads.length;
      const beforeList = listDownloads.length;
      const beforeText = textDownloads.length;
      await textDownload.click();
      assert.equal(copies.length, beforeCopy);
      assert.equal(textDownloads.length, beforeText + 1);
      assert.equal(textDownloads.at(-1), expected.join('\n') + '\n');
      assert.equal(id('mastered-status').textContent,
        messages.masteredPlainTextDownloaded[i].replace('{count}', 3).replace('{path}', textPath));
      await listDownload.click();
      assert.equal(copies.length, beforeCopy);
      assert.equal(listDownloads.length, beforeList + 1);
      assert.equal(listDownloads.at(-1), mode === 'alpha'
        ? expected.map(word => listRows[word]).join('')
        : expected.map(word => '## ' + titles[word] + '\n\n' + listRows[word]).join('\n'));
      assert.equal(id('mastered-status').textContent,
        messages.masteredMarkdownListDownloaded[i].replace('{count}', 3).replace('{path}', listPath));
      await jsonDownload.click();
      assert.equal(copies.length, beforeCopy);
      assert.equal(jsonDownloads.length, beforeJson + 1);
      assert.equal(jsonDownloads.at(-1), JSON.stringify(expected.map(word => jsonRows[word]), null, 2) + '\n');
      assert.equal(id('mastered-status').textContent,
        messages.masteredJsonDownloaded[i].replace('{count}', 3).replace('{path}', jsonPath));
      await markdownDownload.click();
      assert.equal(copies.length, beforeCopy);
      assert.equal(markdownDownloads.length, beforeMarkdown + 1);
      assert.equal(markdownDownloads.at(-1), masteredMarkdownTable(visible));
      assert.equal(id('mastered-status').textContent,
        messages.masteredMarkdownTableDownloaded[i].replace('{count}', 3).replace('{path}', markdownPath));
      await download.click();
      assert.equal(copies.length, beforeCopy);
      assert.equal(downloads.length, before + 1);
      assert.equal(downloads.at(-1), '\uFEFF' + csvHeader + expected.map(word => lines[word]).join(''));
      assert.equal(id('mastered-status').textContent,
        messages.masteredCsvDownloaded[i].replace('{count}', 3).replace('{path}', path));
      await tsvDownload.click();
      assert.equal(copies.length, beforeCopy);
      assert.equal(tsvDownloads.length, beforeTsv + 1);
      assert.equal(tsvDownloads.at(-1), tsvHeader + expected.map(word => tsvLines[word]).join(''));
      assert.equal(id('mastered-status').textContent,
        messages.masteredTsvDownloaded[i].replace('{count}', 3).replace('{path}', tsvPath));
      await id('mastered-tsv-copy').click();
      assert.equal(copies.length, beforeCopy + 1);
      assert.equal(tsvDownloads.length, beforeTsv + 1);
      assert.equal(tsvDownloads.at(-1), copies.at(-1));
      await id('mastered-csv-copy').click();
      assert.equal(downloads.length, before + 1);
      assert.equal(downloads.at(-1), '\uFEFF' + copies.at(-1));
      await id('mastered-json-copy').click();
      assert.equal(copies.length, beforeCopy + 3);
      assert.equal(jsonDownloads.length, beforeJson + 1);
      assert.equal(jsonDownloads.at(-1), copies.at(-1));
      await id('mastered-copy').click();
      assert.equal(copies.length, beforeCopy + 4);
      assert.equal(listDownloads.length, beforeList + 1);
      assert.equal(listDownloads.at(-1), copies.at(-1));
      await id('mastered-plain-text-copy').click();
      assert.equal(copies.length, beforeCopy + 5);
      assert.equal(textDownloads.length, beforeText + 1);
      assert.equal(textDownloads.at(-1), copies.at(-1));
      await csvRows.click();
      assert.equal(copies.length, beforeCopy + 6);
      assert.equal(downloads.length, before + 1);
      assert.equal(downloads.at(-1), '\uFEFF' + csvHeader + copies.at(-1));
      assert.equal(id('mastered-status').textContent,
        messages.masteredCsvRowsCopied[i].replace('{count}', words(id).length));
      await compact.click();
      assert.equal(copies.length, beforeCopy + 7);
      assert.equal(jsonDownloads.length, beforeJson + 1);
      assert.equal(copies.at(-1), JSON.stringify(JSON.parse(jsonDownloads.at(-1))));
      assert.deepEqual(JSON.parse(copies.at(-1)).map(row => row.word), words(id));
      assert.equal(id('mastered-status').textContent,
        messages.masteredJsonCompactCopied[i].replace('{count}', words(id).length));
    }
    assert.equal(reads, 1);
  });

  test(locale + ' · Markdown lists reject a visible blank word without exporting a partial group', async () => {
    const files = [], copies = [];
    const { id } = await openDated({
      lexicon_list: () => [dated('valid*', 0), dated('\uFEFF', null), dated('\t\u001b ', -1)],
      export_mastered_markdown_list: ({ markdown }) => { files.push(markdown); return 'list.md'; },
      copy: ({ text }) => copies.push(text),
    }, locale);
    const download = id('mastered-markdown-list-download'), copy = id('mastered-copy');
    const status = id('mastered-status'), sort = id('mastered-sort');
    for (const [mode, range] of [['recent', 'all'], ['earliest', 'week'], ['alpha', 'all']]) {
      // The week excludes the undated BOM, so the control-only word must block export on its own.
      id('mastered-range-' + range).click();
      sort.value = mode;
      sort.onchange();
      assert.equal(words(id).length, range === 'week' ? 2 : 3);
      await download.click();
      assert.deepEqual(files, []);
      assert.equal(status.textContent, messages.masteredMarkdownListDownloadFailed[i]);
      await copy.click();
      assert.deepEqual(copies, []);
      assert.equal(status.textContent, messages.reviewReceiptCopyFailed[i]);
    }
    search(id, 'valid');
    await download.click();
    assert.deepEqual(files, ['- **valid\\*** — match\n']);
    assert.deepEqual(copies, []);
    assert.equal(status.textContent, messages.masteredMarkdownListDownloaded[i].replace('{count}', 1).replace('{path}', 'list.md'));
    await copy.click();
    assert.deepEqual(copies, files);
  });

  test(locale + ' · Markdown list download counts recover after zero matches without resetting other filters', async () => {
    const noted = (word, gloss) => ({ ...dated(word, 0, gloss), note: 'kept' });
    const files = [];
    let copies = 0;
    const { id } = await openDated({
      lexicon_list: () => [
        noted('plum', 'stone fruit'), dated('orange', 0, 'orchard'), noted('pear', 'orchard'),
        { ...noted('apple', 'orchard'), sightings: [{ sentence: 'An apple' }] },
      ],
      export_mastered_markdown_list: ({ markdown }) => { files.push(markdown); return 'list-' + files.length + '.md'; },
      copy: () => copies++,
    }, locale);
    id('mastered-completeness-note').click();
    id('mastered-sort').value = 'alpha';
    id('mastered-sort').onchange();
    const download = id('mastered-markdown-list-download'), status = id('mastered-status');
    const orchard = '- **apple** — orchard\n  - An apple\n- **pear** — orchard\n';
    const plum = '- **plum** — stone fruit\n';
    for (const [query, visible, text] of [
      ['', ['apple', 'pear', 'plum'], orchard + plum],
      ['missing', [], ''], ['orchard', ['apple', 'pear'], orchard],
      ['missing again', [], ''], ['plum', ['plum'], plum],
    ]) {
      search(id, query);
      assert.deepEqual(words(id), visible);
      assert.equal(id('mastered-summary').textContent,
        messages.masteredMatchesAlpha[i].replace('{count}', visible.length).replace('{total}', 4));
      assert.equal(download.disabled, !visible.length);
      assert.equal(id('mastered-copy-empty').hidden, !!visible.length);
      const before = files.length;
      await download.onclick();
      assert.equal(copies, 0);
      if (!visible.length) {
        assert.equal(files.length, before);
        assert.equal(status.textContent, messages.noMatches[i]);
        continue;
      }
      assert.equal(files.length, before + 1);
      assert.equal(files.at(-1), text);
      assert.equal(status.textContent, messages.masteredMarkdownListDownloaded[i]
        .replace('{count}', visible.length).replace('{path}', 'list-' + files.length + '.md'));
    }
  });

  test(locale + ' · plain text download counts recover after zero matches and a delayed midnight refresh', async () => {
    const files = [];
    let copies = 0;
    const { id, clock } = await openDated({
      lexicon_list: () => [dated('old', -6), dated('banana', 0), dated('apple', 0)],
      export_mastered_plain_text: ({ text }) => { files.push(text); return 'list-' + files.length + '.txt'; },
      copy: () => copies++,
    }, locale);
    id('mastered-range-week').click();
    const save = id('mastered-plain-text-download'), status = id('mastered-status');
    async function check(visible) {
      assert.deepEqual(words(id), visible);
      const before = files.length;
      await save.click();
      assert.equal(files.length, before + 1);
      assert.equal(files.at(-1), visible.join('\n') + '\n');
      assert.equal(status.textContent, messages.masteredPlainTextDownloaded[i]
        .replace('{count}', visible.length).replace('{path}', 'list-' + files.length + '.txt'));
    }
    await check(['apple', 'banana', 'old']);
    search(id, 'missing');
    await save.onclick();
    assert.equal(status.textContent, messages.noMatches[i]);
    search(id, '');
    clock.now = day(1) * 1000;
    await save.click();
    assert.equal(status.textContent, messages.masteredRangeUpdated[i]);
    assert.equal(files.length, 1);
    await check(['apple', 'banana']);
    search(id, 'apple');
    await check(['apple']);
    clock.now = day(7) * 1000;
    await save.click();
    assert.equal(status.textContent, messages.masteredRangeEmpty[i]);
    assert.equal(save.disabled, true);
    assert.equal(files.length, 3);
    assert.equal(copies, 0);
  });

  test(locale + ' · a Markdown list download rechecks midnight and counts words within a single date group', async () => {
    const files = [], path = 'Downloads/Glance-mastered-list.md';
    let copies = 0;
    const { id, clock } = await openDated({
      lexicon_list: () => [dated('old', -6), dated('banana', 0), dated('apple', 0)],
      export_mastered_markdown_list: ({ markdown }) => { files.push(markdown); return path; },
      copy: () => copies++,
    }, locale);
    id('mastered-range-week').click();
    const download = id('mastered-markdown-list-download'), status = id('mastered-status');
    clock.now = day(1) * 1000;
    await download.click();
    assert.equal(status.textContent, messages.masteredRangeUpdated[i]);
    assert.deepEqual(words(id), ['apple', 'banana']);
    assert.deepEqual(files, []);
    await download.click();
    assert.deepEqual(files, ['## ' + messages.masteredYesterday[i].replace('{date}', '2025-01-04') +
      '\n\n- **apple** — match\n- **banana** — match\n']);
    assert.equal(status.textContent, messages.masteredMarkdownListDownloaded[i].replace('{count}', 2).replace('{path}', path));
    clock.now = day(7) * 1000;
    await download.click();
    assert.equal(status.textContent, messages.masteredRangeEmpty[i]);
    assert.equal(download.disabled, true);
    assert.equal(files.length, 1);
    assert.equal(copies, 0);
  });

  test(locale + ' · Markdown table download failure is localized, retryable and never writes the clipboard', async () => {
    const payloads = [], copies = [];
    let attempts = 0;
    const path = 'Downloads/Glance-mastered.md';
    const { id } = await openDated({
      lexicon_list: () => [dated('apple', 0), dated('banana', -1)],
      export_mastered_markdown: ({ markdown }) => {
        payloads.push(markdown);
        if (++attempts === 1) throw new Error('synthetic download failure');
        return path;
      },
      copy: ({ text }) => copies.push(text),
    }, locale);
    const download = id('mastered-markdown-table-download'), status = id('mastered-status');
    const expected = masteredMarkdownTable([dated('apple', 0), dated('banana', -1)]);
    const first = download.click();
    assert.equal(status.textContent, messages.masteredMarkdownTableDownloading[i]);
    await first;
    assert.equal(status.textContent, messages.masteredMarkdownTableDownloadFailed[i]);
    assert.equal(status.classList.contains('error'), true);
    assert.equal(attempts, 1);
    assert.equal(copies.length, 0);
    assert.equal(payloads[0], expected);
    assert.equal(download.disabled, false);
    const retry = download.click();
    assert.equal(status.textContent, messages.masteredMarkdownTableDownloading[i]);
    await retry;
    assert.equal(status.textContent, messages.masteredMarkdownTableDownloaded[i].replace('{count}', 2).replace('{path}', path));
    assert.equal(status.classList.contains('error'), false);
    assert.equal(attempts, 2);
    assert.equal(copies.length, 0);
    assert.equal(payloads[1], expected);
  });

  for (const [format, prefix, serialize, field, path] of [
    ['plain-text', 'masteredPlainText', masteredPlainText, 'text', 'Glance-mastered-2.txt'],
    ['tsv', 'masteredTsv', masteredTsv, 'tsv', 'Glance-mastered-2.tsv'],
    ['json', 'masteredJson', masteredJson, 'json', 'Glance-mastered-2.json'],
    ['markdown-list', 'masteredMarkdownList', masteredMarkdown, 'markdown', 'Glance-mastered-list-2.md'],
  ]) {
    test(locale + ' · ' + format + ' download locks exports, allows retry and discards stale feedback', async () => {
      const files = [], entries = [dated('apple', 0), dated('banana', -1)];
      let writes = 0;
      const { id } = await openDated({
        lexicon_list: () => entries,
        copy: () => writes++, export_mastered_csv: () => writes++, export_mastered_markdown: () => writes++,
        export_mastered_markdown_list: () => writes++,
        export_mastered_plain_text: () => writes++,
        export_mastered_json: () => writes++, export_mastered_tsv: () => writes++,
        ['export_mastered_' + format.replace('-', '_')]: payload => new Promise((resolve, reject) =>
          files.push({ text: payload[field], resolve, reject })),
      }, locale);
      id('mastered-sort').value = 'alpha';
      id('mastered-sort').onchange();
      const download = id('mastered-' + format + '-download'), status = id('mastered-status');
      const first = download.click();
      assert.equal(status.textContent, messages[prefix + 'Downloading'][i]);
      for (const button of [...copyButtons(id), ...downloadButtons(id)]) {
        assert.equal(button.disabled, true);
        await button.onclick();
      }
      assert.equal(files.length, 1);
      assert.equal(files[0].text, serialize(entries));
      files[0].reject(new Error('synthetic failure'));
      await first;
      assert.equal(status.textContent, messages[prefix + 'DownloadFailed'][i]);
      assert.ok(status.classList.contains('error'));
      assert.equal(download.disabled, false);
      const retry = download.click();
      assert.equal(files[1].text, files[0].text);
      search(id, 'banana');
      files[1].resolve(path);
      await retry;
      assert.equal(status.hidden, true);
      assert.equal(status.classList.contains('error'), false);
      const fresh = download.click();
      assert.equal(files[2].text, serialize([entries[1]]));
      files[2].resolve(path);
      await fresh;
      assert.equal(status.textContent, messages[prefix + 'Downloaded'][i].replace('{count}', 1).replace('{path}', path));
      assert.equal(writes, 0);
    });
  }

  test(locale + ' · empty book and each zero-match reason block all downloads and clipboard writes', async () => {
    let entries = [], writes = 0;
    const { id } = await openDated({
      lexicon_list: () => entries, copy: () => writes++,
      export_mastered_markdown_list: () => writes++,
      export_mastered_plain_text: () => writes++,
      export_mastered_json: () => writes++,
      export_mastered_csv: () => writes++, export_mastered_markdown: () => writes++, export_mastered_tsv: () => writes++,
    }, locale);
    const downloads = downloadButtons(id);
    async function blocked(reason) {
      for (const button of [...downloads, ...copyButtons(id)]) {
        assert.equal(button.disabled, true);
        await button.onclick();
      }
      assert.equal(writes, 0);
      assert.equal(id('mastered-status').textContent, reason);
      assert.equal(id('mastered-copy-empty').hidden, false);
      assert.equal(id('mastered-copy-empty').textContent, messages.masteredCopyEmpty[i]);
    }
    await blocked(messages.masteredEmpty[i]);
    entries = [dated('apple', -7)];
    await id('mastered-refresh').click();
    for (const [filter, reason] of [
      [() => search(id, 'no such word'), messages.noMatches[i]],
      [() => id('mastered-range-week').click(), messages.masteredRangeEmpty[i]],
      [() => initial(id, 'Z').click(), messages.masteredInitialEmpty[i].replace('{letter}', 'Z')],
      [() => id('mastered-completeness-note').click(), messages.masteredCompletenessEmpty[i]],
      [() => id('mastered-length-short').click(), messages.masteredLengthEmpty[i]],
    ]) {
      assert.ok(downloads.every(button => !button.disabled));
      filter();
      await blocked(reason);
      id('mastered-clear-filters').click();
    }
  });

  for (const [format, prefix] of [
    ['csv', 'masteredCsv'], ['tsv', 'masteredTsv'], ['markdown-table', 'masteredMarkdownTable'],
    ['plain-text', 'masteredPlainText'], ['csv-rows', 'masteredCsvRows'], ['json-compact', 'masteredJsonCompact'],
  ]) {
    test(locale + ' · ' + format + ' reports failures, locks all formats during retry and ignores late replies', async () => {
      let resolve, reject;
      const attempts = [];
      const { id } = await openDated({
        lexicon_list: () => [dated('apple', 0), dated('banana', -1)],
        copy: ({ text }) => {
          attempts.push(text);
          return new Promise((done, fail) => { resolve = done; reject = fail; });
        },
      }, locale);
      const action = id('mastered-' + format + '-copy'), status = id('mastered-status');
      const first = action.click();
      assert.equal(status.textContent, messages[prefix + 'Copying'][i]);
      for (const button of [...copyButtons(id), ...downloadButtons(id)]) {
        assert.equal(button.disabled, true);
        await button.click();
      }
      assert.equal(attempts.length, 1);
      reject(new Error('unavailable'));
      await first;
      assert.equal(status.textContent, messages[prefix + 'CopyFailed'][i]);
      assert.ok(status.classList.contains('error'));
      for (const button of copyButtons(id)) assert.equal(button.disabled, false);
      const retry = action.click();
      assert.equal(attempts[1], attempts[0]);
      resolve();
      await retry;
      assert.equal(status.textContent, messages[prefix + 'Copied'][i].replace('{count}', 2));
      assert.equal(status.classList.contains('error'), false);
      for (const button of downloadButtons(id)) assert.equal(button.disabled, false);

      const changed = action.click();
      initial(id, 'Z').click();
      assert.equal(id('mastered-copy-empty').hidden, true);
      await action.click();
      resolve();
      await changed;
      assert.equal(status.textContent, messages.masteredInitialEmpty[i].replace('{letter}', 'Z'));
      assert.equal(id('mastered-copy-empty').hidden, false);
      assert.equal(action.disabled, true);
      id('mastered-clear-filters').click();
      const stale = action.click();
      await id('mastered-refresh').click();
      reject(new Error('old failure'));
      await stale;
      assert.equal(status.hidden, true);
      assert.equal(action.disabled, false);
      assert.equal(attempts.length, 4);
    });
  }

  test(locale + ' · JSON action and receipt use the localized catalog', async () => {
    const copies = [];
    const { id } = await openDated({
      lexicon_list: () => [dated('alpha', 0, 'meaning')],
      copy: ({ text }) => copies.push(text),
    }, locale);
    const json = id('mastered-json-copy');
    assert.equal(json.textContent, messages.masteredJsonCopy[i]);
    assert.equal(json.title, messages.masteredJsonCopyTip[i]);
    await json.click();
    assert.equal(id('mastered-status').textContent,
      messages.masteredJsonCopied[i].replace('{count}', 1));
    assert.equal(JSON.parse(copies[0])[0].masteredAtUtc, new Date(day(0) * 1000).toISOString());
  });
}

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · completeness predicts each click, composes with search, date and initial, and limits all copies', async () => {
    const entries = [
      { ...dated('a2', -2, 'two'), note: 'both' }, { ...dated('a10', -1, ''), note: 'only' },
      { ...dated('able', 0, '  '), definition: 'first' }, dated('axis', 0, ''),
      { ...dated('april', -10, ''), note: 'old' }, dated('amber', null, 'legacy'),
      { ...dated('banana', 0, ''), note: 'fruit' }, { ...dated('zzz', 0, ''), note: 'a' },
      { ...dated('archived', 0), archived: true }, { ...dated('almost', 0), stage: 7 },
    ];
    const original = structuredClone(entries), copies = [];
    let reads = 0;
    const { id } = await openDated({
      lexicon_list: () => { reads++; return entries; },
      copy: ({ text }) => copies.push(text),
    }, locale);
    const option = key => id('mastered-completeness-' + key);
    const status = id('mastered-status'), sort = id('mastered-sort'), clear = id('mastered-clear-filters');
    const actions = copyButtons(id);
    const totals = { all: 8, meaning: 3, note: 5, neither: 1 };
    assert.equal(id('mastered-completeness-label').textContent, messages.masteredCompleteness[i]);
    assert.equal(id('mastered-completeness-help').textContent, messages.masteredCompletenessHelp[i]);
    assert.equal(id('mastered-completeness').title, messages.masteredCompletenessHelp[i]);
    checkCompleteness(id, totals, 'all', i);
    assert.equal(clear.disabled, true);
    search(id, ' A ');
    id('mastered-range-week').click();
    initial(id, 'A').click();
    const subset = { all: 4, meaning: 2, note: 2, neither: 1 };
    checkCompleteness(id, subset, 'all', i);
    option('meaning').click();
    assert.deepEqual(words(id), ['able', 'a2']);
    checkRanges(id, { all: 3, week: 2, month: 2 }, 'week', i);
    checkInitials(id, { all: 2, A: 2 }, 'A', i);
    option('neither').click();
    assert.deepEqual(words(id), ['axis']);
    checkRanges(id, { all: 1, week: 1, month: 1 }, 'week', i);
    option('note').click();
    assert.deepEqual(words(id), ['a10', 'a2']);
    checkRanges(id, { all: 3, week: 2, month: 3 }, 'week', i);
    checkInitials(id, { all: 3, A: 2, B: 1 }, 'A', i);
    sort.value = 'alpha';
    sort.onchange();
    checkCompleteness(id, subset, 'note', i);
    assert.deepEqual(words(id), ['a2', 'a10']);
    assert.equal(id('mastered-summary').textContent,
      messages.masteredMatchesAlpha[i].replace('{count}', 2).replace('{total}', 8));
    for (const button of actions) {
      await button.click();
      if (button === id('mastered-json-copy')) {
        assert.equal(status.textContent, messages.masteredJsonCopied[i].replace('{count}', 2));
      }
    }
    const [list, table, anki, json, csv, tsv, csvRows, compact, plainText] = copies;
    assert.equal(csvHeader + csvRows, csv);
    assert.equal(compact, JSON.stringify(JSON.parse(json)));
    assert.equal(plainText, 'a2\na10\n');
    assert.equal(list, '- **a2** — two\n- **a10**\n');
    assert.equal(table, markdownHeader +
      '| a2 | ' + new Date(day(-2) * 1000).toISOString() + ' | two | both |\n' +
      '| a10 | ' + new Date(day(-1) * 1000).toISOString() + ' |  | only |\n');
    assert.deepEqual(anki.split('\n').filter(line => line && !line.startsWith('#')), ['a2\ttwo\t', 'a10\t\t']);
    assert.deepEqual(JSON.parse(json).map(row => [row.word, row.note]), [['a2', 'both'], ['a10', 'only']]);
    assert.equal(csv, csvHeader +
      '"a2","' + new Date(day(-2) * 1000).toISOString() + '","two","both"\r\n' +
      '"a10","' + new Date(day(-1) * 1000).toISOString() + '","","only"\r\n');
    assert.equal(tsv, tsvHeader +
      'a2\t' + new Date(day(-2) * 1000).toISOString() + '\ttwo\tboth\n' +
      'a10\t' + new Date(day(-1) * 1000).toISOString() + '\t\tonly\n');
    id('mastered-scroll').scrollTop = 15;
    option('note').click();
    assert.equal(id('mastered-scroll').scrollTop, 15);
    assert.equal(status.textContent, messages.masteredPlainTextCopied[i].replace('{count}', 2));
    option('all').click();
    assert.deepEqual(words(id), ['a2', 'a10', 'able', 'axis']);
    assert.equal(id('mastered-search').value, ' A ');
    assert.equal(status.hidden, true);

    initial(id, 'B').click();
    assert.equal(option('neither').disabled, false);
    option('neither').click();
    checkCompleteness(id, { all: 1, meaning: 0, note: 1, neither: 0 }, 'neither', i);
    checkRanges(id, { all: 0, week: 0, month: 0 }, 'week', i);
    checkInitials(id, { all: 1, A: 1 }, 'B', i);
    assert.equal(status.textContent, messages.masteredCompletenessEmpty[i]);
    assert.equal(id('mastered-scroll').hidden, true);
    assert.deepEqual(words(id), []);
    for (const button of actions) {
      assert.equal(button.disabled, true);
      await button.click();
    }
    assert.equal(copies.length, actions.length);
    search(id, 'absent');
    assert.equal(status.textContent, messages.noMatches[i]);
    assert.equal(id('mastered-copy-empty').hidden, false);
    assert.equal(id('mastered-copy-empty').textContent, messages.masteredCopyEmpty[i]);
    for (const button of actions) {
      assert.equal(button.disabled, true);
      await button.click();
    }
    assert.equal(copies.length, actions.length);
    checkCompleteness(id, { all: 0, meaning: 0, note: 0, neither: 0 }, 'neither', i);
    clear.click();
    assert.equal(id('mastered-copy-empty').hidden, true);
    checkCompleteness(id, totals, 'all', i);
    assert.equal(sort.value, 'alpha');
    assert.equal(id('mastered-search').value, '');
    assert.equal(words(id).length, 8);
    assert.equal(clear.disabled, true);
    assert.equal(status.hidden, true);
    assert.equal(reads, 1);
    assert.deepEqual(entries, original);
  });

  test(locale + ' · word length limits the sorted list and all copies, with two ways to recover from zero', async () => {
    const noted = (...args) => ({ ...dated(...args), note: 'memo\t1|2\r\n3\\t' });
    const entries = [
      noted('atom', -1), noted('almond', -2), noted('absolute', 0), noted('adventure', null),
      noted('apricot', -10), dated('atlas', 0), noted('archaic', -3, 'other'), noted('banana', 0),
      { ...noted('archived', 0), archived: true }, { ...noted('almost', 0), stage: 7 },
    ];
    const copies = [];
    let reads = 0;
    const { id } = await openDated({
      lexicon_list: () => { reads++; return entries; },
      copy: ({ text }) => copies.push(text),
    }, locale);
    const option = key => id('mastered-length-' + key);
    const clear = id('mastered-clear-filters'), sort = id('mastered-sort'), status = id('mastered-status');
    const actions = copyButtons(id);
    const totals = { all: 8, short: 1, medium: 6, long: 1 };
    assert.equal(id('mastered-length-label').textContent, messages.masteredLength[i]);
    assert.equal(id('mastered-length-help').textContent, messages.masteredLengthHelp[i]);
    assert.equal(id('mastered-lengths').title, messages.masteredLengthHelp[i]);
    checkLengths(id, totals, 'all', i);
    option('long').click();
    assert.deepEqual(words(id), ['adventure']);
    assert.equal(clear.disabled, false);
    assert.equal(id('mastered-summary').textContent,
      messages.masteredMatches[i].replace('{count}', 1).replace('{total}', 8));
    search(id, ' MATCH ');
    id('mastered-range-week').click();
    initial(id, 'A').click();
    id('mastered-completeness-note').click();
    const subset = { all: 3, short: 1, medium: 2, long: 0 };
    checkLengths(id, subset, 'long', i);
    checkRanges(id, { all: 1, week: 0, month: 0 }, 'week', i);
    assert.equal(status.textContent, messages.masteredLengthEmpty[i]);
    assert.ok(status.textContent.includes(messages.lexClearFilters[i]));
    assert.equal(id('mastered-scroll').hidden, true);
    assert.deepEqual(words(id), []);
    for (const button of actions) {
      assert.equal(button.disabled, true);
      await button.click();
    }
    assert.deepEqual(copies, []);
    option('all').click();
    assert.equal(status.hidden, true);
    assert.deepEqual(words(id), ['absolute', 'atom', 'almond']);
    option('short').click();
    assert.deepEqual(words(id), ['atom']);
    option('medium').click();
    checkLengths(id, subset, 'medium', i);
    checkRanges(id, { all: 3, week: 2, month: 3 }, 'week', i);
    checkInitials(id, { all: 3, A: 2, B: 1 }, 'A', i);
    checkCompleteness(id, { all: 3, meaning: 3, note: 2, neither: 0 }, 'note', i);
    assert.equal(id('mastered-search').value, ' MATCH ');
    assert.deepEqual(words(id), ['absolute', 'almond']);
    sort.value = 'earliest';
    sort.onchange();
    assert.deepEqual(words(id), ['almond', 'absolute']);
    await id('mastered-json-copy').click();
    assert.deepEqual(JSON.parse(copies[0]).map(row => row.word), words(id));
    sort.value = 'alpha';
    sort.onchange();
    assert.deepEqual(words(id), ['absolute', 'almond']);
    await id('mastered-anki-copy').click();
    assert.deepEqual(copies[1].trimEnd().split('\n').slice(4).map(row => row.split('\t')[0]), words(id));
    await id('mastered-copy').click();
    assert.equal(copies[2], '- **absolute** — match\n- **almond** — match\n');
    const table = id('mastered-markdown-table-copy');
    assert.equal(table.textContent, messages.masteredMarkdownTableCopy[i]);
    assert.equal(table.title, messages.masteredMarkdownTableCopyTip[i]);
    assert.equal(table.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    const csv = id('mastered-csv-copy');
    assert.equal(csv.textContent, messages.masteredCsvCopy[i]);
    assert.equal(csv.title, messages.masteredCsvCopyTip[i]);
    assert.equal(csv.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    const tsv = id('mastered-tsv-copy');
    assert.equal(tsv.textContent, messages.masteredTsvCopy[i]);
    assert.equal(tsv.title, messages.masteredTsvCopyTip[i]);
    assert.equal(tsv.getAttribute('aria-describedby'), 'mastered-summary mastered-status');
    for (const mode of ['recent', 'earliest', 'alpha']) {
      sort.value = mode;
      sort.onchange();
      const rows = words(id).map(word => [word, new Date(day(word === 'absolute' ? 0 : -2) * 1000).toISOString()]);
      await table.click();
      assert.equal(copies.at(-1), markdownHeader + rows.map(([word, iso]) =>
        '| ' + word + ' | ' + iso + ' | match | memo 1\\|2 3\\\\t |\n').join(''));
      assert.equal(status.textContent, messages.masteredMarkdownTableCopied[i].replace('{count}', 2));
      await csv.click();
      assert.equal(copies.at(-1), csvHeader + rows.map(([word, iso]) =>
        '"' + word + '","' + iso + '","match","memo\t1|2\r\n3\\t"\r\n').join(''));
      assert.equal(status.textContent, messages.masteredCsvCopied[i].replace('{count}', 2));
      await tsv.click();
      assert.equal(copies.at(-1), tsvHeader + rows.map(([word, iso]) =>
        word + '\t' + iso + '\tmatch\tmemo\\t1|2\\r\\n3\\\\t\n').join(''));
      assert.equal(status.textContent, messages.masteredTsvCopied[i].replace('{count}', 2));
      await id('mastered-plain-text-copy').click();
      assert.equal(copies.at(-1), words(id).join('\n') + '\n');
      assert.equal(status.textContent, messages.masteredPlainTextCopied[i].replace('{count}', 2));
    }
    assert.equal(copies.length, 15);
    assert.equal(option('long').disabled, false);
    option('long').click();
    assert.equal(status.textContent, messages.masteredLengthEmpty[i]);
    clear.click();
    checkLengths(id, totals, 'all', i);
    assert.equal(id('mastered-search').value, '');
    assert.equal(sort.value, 'alpha');
    assert.equal(words(id).length, 8);
    assert.equal(status.hidden, true);
    assert.equal(clear.disabled, true);
    for (const button of actions) assert.equal(button.disabled, false);
    assert.equal(reads, 1);
  });

  test(locale + ' · first letter, date and search narrow both exports and reset in one click', async () => {
    const entries = [
      dated('acorn', -6), dated('Apple', 0), dated('April', -10), dated('atlas', null), dated('azure', -1, 'other'),
      dated('banana', 0), dated('zebra', -8), dated('3D', -2),
      { ...dated('archived', 0), archived: true }, { ...dated('ant', 0), stage: 7 },
    ];
    const original = structuredClone(entries), copies = [];
    let reads = 0;
    const { id, document } = await openDated({
      lexicon_list: () => { reads++; return entries; }, copy: ({ text }) => copies.push(text),
    }, locale);
    const clear = id('mastered-clear-filters'), status = id('mastered-status');
    const markdown = id('mastered-copy'), anki = id('mastered-anki-copy');
    const a = initial(id, 'A'), z = initial(id, 'Z');
    const totals = { all: 8, A: 5, B: 1, Z: 1 };
    const full = words(id);
    assert.equal(full.length, 8);
    assert.equal(id('mastered-initial-label').textContent, messages.masteredInitial[i]);
    assert.equal(id('mastered-initial-help').textContent, messages.masteredInitialHelp[i]);
    assert.equal(id('mastered-initials').title, messages.masteredInitialHelp[i]);
    assert.equal(clear.textContent, messages.lexClearFilters[i]);
    assert.equal(clear.disabled, true);
    checkInitials(id, totals, 'all', i);
    id('mastered-range-week').click();
    checkInitials(id, { all: 5, A: 3, B: 1 }, 'all', i);
    search(id, ' MATCH ');
    a.click();
    const week = { all: 4, A: 2, B: 1 };
    checkInitials(id, week, 'A', i);
    checkRanges(id, { all: 4, week: 2, month: 3 }, 'week', i);
    assert.deepEqual(words(id), ['Apple', 'acorn']);
    assert.equal(id('mastered-summary').textContent, messages.masteredMatches[i].replace('{count}', 2).replace('{total}', 8));
    await markdown.click();
    assert.equal(copies[0], [
      '## ' + messages.masteredToday[i].replace('{date}', '2025-01-04'), '', '- **Apple** — match', '',
      '## 2024-12-29', '', '- **acorn** — match', '',
    ].join('\n'));
    await anki.click();
    assert.equal(copies[1], [
      '#separator:tab', '#html:true', '#tags column:3', '#columns:Front\tBack\tTags',
      'Apple\tmatch\t', 'acorn\tmatch\t', '',
    ].join('\n'));
    id('mastered-scroll').scrollTop = 12;
    a.click();
    assert.equal(id('mastered-scroll').scrollTop, 12);
    assert.equal(status.textContent, messages.masteredAnkiCopied[i].replace('{count}', 2));

    assert.equal(z.disabled, false);
    z.click();
    checkInitials(id, week, 'Z', i);
    checkRanges(id, { all: 1, week: 0, month: 1 }, 'week', i);
    assert.equal(status.textContent, messages.masteredInitialEmpty[i].replace('{letter}', 'Z'));
    assert.equal(id('mastered-summary').textContent, messages.masteredMatches[i].replace('{count}', 0).replace('{total}', 8));
    assert.equal(id('mastered-scroll').hidden, true);
    assert.deepEqual(bodies(id), []);
    assert.equal(markdown.disabled, true);
    assert.equal(anki.disabled, true);
    await markdown.click();
    await anki.click();
    assert.equal(copies.length, 2);
    initial(id, 'all').click();
    assert.deepEqual(words(id), ['Apple', 'banana', '3D', 'acorn']);
    z.click();
    id('mastered-range-all').click();
    assert.deepEqual(words(id), ['zebra']);
    assert.equal(id('mastered-search').value, ' MATCH ');
    checkInitials(id, { ...totals, all: 7, A: 4 }, 'Z', i);

    id('mastered-range-week').click();
    search(id, 'absent');
    checkInitials(id, { all: 0 }, 'Z', i);
    assert.equal(status.textContent, messages.noMatches[i]);
    assert.equal(clear.disabled, false);
    clear.click();
    assert.equal(document.activeElement, id('mastered-search'));
    assert.equal(id('mastered-search').value, '');
    checkRanges(id, { all: 8, week: 5, month: 7 }, 'all', i);
    checkInitials(id, totals, 'all', i);
    assert.deepEqual(words(id), full);
    assert.equal(status.hidden, true);
    assert.equal(clear.disabled, true);
    assert.equal(markdown.disabled, false);
    assert.equal(anki.disabled, false);
    await anki.click();
    clear.click();
    assert.equal(status.textContent, messages.masteredAnkiCopied[i].replace('{count}', 8));
    assert.equal(reads, 1);
    assert.deepEqual(entries, original);
  });

  test(locale + ' · search and date counts stay in sync with both visible exports, including zero matches', async () => {
    const entries = [
      dated('delta', -29), dated('old', -30), dated('legacy', null), dated('beta', -1, 'other'),
      dated('zebra', -6), dated('apple', 0), { ...dated('archived', 0), archived: true },
      { ...dated('learning', 0), stage: 7 },
    ];
    const original = structuredClone(entries), copies = [];
    let reads = 0;
    const { id } = await openDated({
      lexicon_list: () => { reads++; return entries; }, copy: ({ text }) => copies.push(text),
    }, locale);
    assert.equal(id('mastered-range-label').textContent, messages.masteredRange[i]);
    assert.equal(id('mastered-range-help').textContent, messages.masteredRangeHelp[i]);
    assert.equal(id('mastered-ranges').title, messages.masteredRangeHelp[i]);
    const week = id('mastered-range-week'), month = id('mastered-range-month'), all = id('mastered-range-all');
    const markdown = id('mastered-copy'), anki = id('mastered-anki-copy'), status = id('mastered-status');
    const totals = { all: 6, week: 3, month: 4 };
    checkRanges(id, totals, 'all', i);
    week.click();
    checkRanges(id, totals, 'week', i);
    assert.deepEqual(words(id), ['apple', 'beta', 'zebra']);
    assert.equal(id('mastered-summary').textContent, messages.masteredMatches[i].replace('{count}', 3).replace('{total}', 6));
    search(id, ' MATCH ');
    const counts = { all: 5, week: 2, month: 3 };
    checkRanges(id, counts, 'week', i);
    assert.deepEqual(words(id), ['apple', 'zebra']);
    await markdown.click();
    assert.equal(copies[0], [
      '## ' + messages.masteredToday[i].replace('{date}', '2025-01-04'), '', '- **apple** — match', '',
      '## 2024-12-29', '', '- **zebra** — match', '',
    ].join('\n'));
    month.click();
    assert.equal(status.hidden, true);
    checkRanges(id, counts, 'month', i);
    assert.deepEqual(words(id), ['apple', 'zebra', 'delta']);
    await anki.click();
    assert.equal(copies[1], [
      '#separator:tab', '#html:true', '#tags column:3', '#columns:Front\tBack\tTags',
      'apple\tmatch\t', 'zebra\tmatch\t', 'delta\tmatch\t', '',
    ].join('\n'));
    id('mastered-scroll').scrollTop = 12;
    month.click();
    assert.equal(id('mastered-scroll').scrollTop, 12);
    assert.equal(status.textContent, messages.masteredAnkiCopied[i].replace('{count}', 3));
    search(id, 'legacy');
    checkRanges(id, { all: 1, week: 0, month: 0 }, 'month', i);
    assert.equal(status.textContent, messages.masteredRangeEmpty[i]);
    assert.equal(id('mastered-summary').textContent, messages.masteredMatches[i].replace('{count}', 0).replace('{total}', 6));
    assert.equal(id('mastered-scroll').hidden, true);
    assert.deepEqual(bodies(id), []);
    assert.equal(week.disabled, false);
    assert.equal(markdown.disabled, true);
    assert.equal(anki.disabled, true);
    await markdown.click();
    await anki.click();
    assert.equal(copies.length, 2);
    search(id, 'absent');
    checkRanges(id, { all: 0, week: 0, month: 0 }, 'month', i);
    assert.equal(status.textContent, messages.noMatches[i]);
    search(id, '');
    checkRanges(id, totals, 'month', i);
    all.click();
    assert.deepEqual(words(id), ['apple', 'beta', 'zebra', 'delta', 'old', 'legacy']);
    assert.equal(status.hidden, true);
    assert.equal(reads, 1);
    assert.deepEqual(entries, original);
  });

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
    for (const range of Object.keys(rangeLabels)) {
      const button = id('mastered-range-' + range);
      assert.equal(button.disabled, true);
      button.click();
    }
    checkRanges(id, { all: 0, week: 0, month: 0 }, 'all', i);
    for (const key of Object.keys(completenessLabels)) {
      const button = id('mastered-completeness-' + key);
      assert.equal(button.disabled, true);
      button.click();
    }
    checkCompleteness(id, { all: 0, meaning: 0, note: 0, neither: 0 }, 'all', i);
    for (const key of Object.keys(lengthLabels)) assert.equal(id('mastered-length-' + key).disabled, true);
    checkLengths(id, { all: 0, short: 0, medium: 0, long: 0 }, 'all', i);
    for (const button of [initial(id, 'all'), ...letterButtons(id), id('mastered-clear-filters')]) {
      assert.equal(button.disabled, true);
      button.click();
    }
    checkInitials(id, { all: 0 }, 'all', i);
    assert.equal(id('mastered-summary').textContent, messages.masteredSummary[i].replace('{total}', 0));
    assert.equal(id('mastered-status').textContent, messages.masteredEmpty[i]);
    assert.match(id('mastered-status').textContent, /8/);
    assert.equal(id('mastered-sort').disabled, true);
    for (const button of copyButtons(id)) {
      assert.equal(button.disabled, true);
      await button.click();
    }
    assert.equal(calls, 0);
    entries = [];
    await id('mastered-refresh').click();
    checkRanges(id, { all: 0, week: 0, month: 0 }, 'all', i);
    assert.equal(id('mastered-status').textContent, messages.masteredEmpty[i]);
    assert.equal(id('mastered-copy-empty').hidden, false);
    assert.equal(id('mastered-copy-empty').textContent, messages.masteredCopyEmpty[i]);
    for (const button of copyButtons(id)) {
      assert.equal(button.disabled, true);
      await button.click();
    }
    assert.equal(calls, 0);
    entries = sample.entries;
    await id('mastered-refresh').click();
    for (const button of copyButtons(id)) assert.equal(button.disabled, false);
    assert.equal(id('mastered-copy-empty').hidden, true);
    assert.equal(id('mastered-status').hidden, true);
  });

  test(locale + ' · README covers dates, search counts and the visible scope of copy and download actions', () => {
    const page = ['README.en.md', 'README.md', 'README.zh-TW.md'][i];
    const section = readFileSync(join(__dirname, '..', page), 'utf8')
      .split('### ' + messages.masteredBook[i] + '\n')[1]?.split('\n##')[0];
    for (const term of [messages.book[i] + ' → ' + messages.mastered[i], '8', 'A–Z', messages.statsButton[i],
      messages.masteredToday[i].split(' · ')[0], messages.masteredYesterday[i].split(' · ')[0],
      'YYYY-MM-DD', messages.masteredUnknownDate[i], messages.queueRefresh[i], messages.statsCopyMarkdown[i],
      messages.statsCopyAnki[i], 'UTF-8', messages.masteredRange[i], messages.all[i], messages.statsWeek[i], messages.statsMonth[i],
      messages.masteredInitial[i], messages.masteredSortRecent[i], messages.masteredSortEarliest[i], messages.masteredSortAlpha[i],
      messages.masteredCompleteness[i], messages.masteredHasMeaning[i], messages.masteredHasNote[i], messages.masteredNeither[i],
      messages.masteredLength[i], messages.masteredLengthShort[i], messages.masteredLengthMedium[i], messages.masteredLengthLong[i],
      'Unicode', "can't", 'ice cream',
      messages.masteredJsonCopy[i], messages.masteredCsvCopy[i], csvHeader.trim(), messages.masteredTsvCopy[i], 'UTC', 'ISO 8601',
      'word', 'masteredAtUtc', 'meaning', 'note',
      messages.lexClearFilters[i], 'Tab', '←', '→', ['selected sort', '当前排序', '目前排序'][i]]) {
      assert.ok(section?.includes(term), page + ' ' + term);
    }
    assert.match(section, /include today.*local calendar days|本地自然日.*含今天|本機日曆日.*含今天/);
    assert.match(section, /including 0.*search and the other three filters|随搜索和另外三组筛选更新.*0|隨搜尋和另外三組篩選更新.*0/);
    assert.match(section, /both options.*once.*Whitespace|计入两档.*一次.*空白|計入兩項.*一次.*空白/);
    assert.match(section, /temporary.*restores the defaults|临时生效.*恢复默认|暫時生效.*恢復預設/);
    assert.match(section, /A–Z.*case-insensitive|A–Z.*不区分大小写|A–Z.*不分大小寫/);
    assert.match(section, /Clear filters.*search.*all four|清除筛选.*搜索.*四组|清除篩選.*搜尋.*四組/);
    assert.match(section, /All nine copy buttons.*filtering and searching.*order shown|九个复制按钮.*显示顺序.*筛选和搜索后可见|九個複製按鈕.*顯示順序.*篩選和搜尋後可見/);
    assert.match(section, /eight download buttons|八个下载按钮|八個下載按鈕/);
    const textCopy = section.split('\n').find(line => line.startsWith('- **' + messages.masteredPlainTextCopy[i] + '**'));
    assert.match(textCopy, /one word per line.*control characters|每行一词.*控制字符|每行一詞.*控制字元/);
    const textDownload = section.split('\n').find(line => line.startsWith('- **' + messages.masteredPlainTextDownload[i] + '**'));
    for (const term of ['Glance-mastered.txt', 'Glance-mastered-2.txt', 'Glance-mastered-3.txt', 'UTF-8', 'LF', messages.masteredPlainTextCopy[i]]) {
      assert.ok(textDownload?.includes(term), page + ' ' + term);
    }
    assert.match(textDownload, /without changing the clipboard|不改变剪贴板|不變更剪貼簿/);
    assert.match(textDownload, /no BOM.*final newline|不带 BOM.*末尾换行|不含 BOM.*結尾的換行/);
    const listDownload = section.split('\n').find(line => line.startsWith('- **' + messages.masteredMarkdownListDownload[i] + '**'));
    for (const term of ['Glance-mastered-list.md', 'Glance-mastered-list-2.md', 'Glance-mastered-list-3.md', 'UTF-8', messages.statsCopyMarkdown[i]]) {
      assert.ok(listDownload?.includes(term), page + ' ' + term);
    }
    assert.match(listDownload, /without changing the clipboard|不改变剪贴板|不變更剪貼簿/);
    assert.match(listDownload, /no BOM.*final newline|不带 BOM.*末尾换行|不含 BOM.*結尾的換行/);
    assert.match(section, /blank after formatting.*partial list|格式化后为空.*部分列表|格式化後為空.*部分清單/);
    const compact = section.split('\n').find(line => line.startsWith('- **' + messages.masteredJsonCompactCopy[i] + '**'));
    assert.ok(compact?.includes(messages.masteredJsonDownload[i]), page);
    assert.match(compact, /array.*single line.*no trailing newline|数组.*单行.*末尾不换行|陣列.*單行.*結尾不換行/);
    const compactDownload = section.split('\n').find(line => line.startsWith('- **' + messages.masteredJsonCompactDownload[i] + '**'));
    for (const term of ['Glance-mastered-compact.json', 'Glance-mastered-compact-2.json', 'Glance-mastered-compact-3.json', 'UTF-8', messages.masteredJsonCompactCopy[i]]) {
      assert.ok(compactDownload?.includes(term), page + ' ' + term);
    }
    assert.match(compactDownload, /without changing the clipboard|不改变剪贴板|不變更剪貼簿/);
    assert.match(compactDownload, /no BOM.*one line.*no trailing newline|不带 BOM.*一行.*末尾不换行|不含 BOM.*一行.*結尾不換行/);
    const jsonDownload = section.split('\n').find(line => line.startsWith('- **' + messages.masteredJsonDownload[i] + '**'));
    for (const term of ['Glance-mastered.json', 'Glance-mastered-2.json', 'Glance-mastered-3.json', 'UTF-8', messages.masteredJsonCopy[i]]) {
      assert.ok(jsonDownload?.includes(term), page + ' ' + term);
    }
    assert.match(jsonDownload, /without changing the clipboard|不改变剪贴板|不變更剪貼簿/);
    assert.match(jsonDownload, /no BOM.*final newline|不带 BOM.*末尾换行|不含 BOM.*結尾的換行/);
    const table = section.split('\n').find(line => line.startsWith('- **' + messages.masteredMarkdownTableCopy[i] + '**'));
    assert.match(table, /ISO 8601 UTC/);
    assert.match(table, /blank.*pipes.*line breaks.*spaces|留空.*竖线.*换行.*空格|留空.*直線符號.*換行.*空格/);
    assert.deepEqual([...table.matchAll(/`([^`]+)`/g)].map(match => match[1]),
      ['word', 'masteredAtUtc', 'meaning', 'note', '\\|']);
    assert.match(section, /Copy CSV.*blank.*double quotes.*line breaks.*apostrophe|复制 CSV.*留空.*双引号.*换行.*单引号|複製 CSV.*留空.*雙引號.*換行.*單引號/);
    const csvRows = section.split('\n').find(line => line.startsWith('- **' + messages.masteredCsvRowsCopy[i] + '**'));
    assert.ok(csvRows?.includes(messages.masteredCsvDownload[i]), page);
    assert.match(csvRows, /without the BOM or header.*CRLF.*counts once|省略 BOM 和表头.*CRLF.*只计一次|省略 BOM 和標題列.*CRLF.*只計一次/);
    const csvRowsDownload = section.split('\n').find(line => line.startsWith('- **' + messages.masteredCsvRowsDownload[i] + '**'));
    for (const term of ['Glance-mastered-rows.csv', 'Glance-mastered-rows-2.csv', 'Glance-mastered-rows-3.csv', 'UTF-8', messages.masteredCsvRowsCopy[i]]) {
      assert.ok(csvRowsDownload?.includes(term), page + ' ' + term);
    }
    assert.match(csvRowsDownload, /without changing the clipboard|不改变剪贴板|不變更剪貼簿/);
    assert.match(csvRowsDownload, /no BOM or header.*CRLF|不带 BOM.*不含表头.*CRLF|不含 BOM.*不含標題列.*CRLF/);
    const download = section.split('\n').find(line => line.startsWith('- **' + messages.masteredCsvDownload[i] + '**'));
    for (const term of ['Glance-mastered.csv', 'UTF-8', 'BOM', messages.masteredCsvCopy[i]]) {
      assert.ok(download?.includes(term), page + ' ' + term);
    }
    assert.match(download, /without changing the clipboard|不改变剪贴板|不變更剪貼簿/);
    const tsv = section.split('\n').find(line => line.startsWith('- **' + messages.masteredTsvCopy[i] + '**'));
    assert.match(tsv, /tab-separated header|制表符分隔的表头|定位字元分隔的欄名/);
    assert.deepEqual([...tsv.matchAll(/`([^`]+)`/g)].map(match => match[1]),
      [...tsvHeader.trimEnd().split('\t'), '\\t', '\\r', '\\n', '\\\\']);
    assert.ok(tsv.includes(messages.statsCopyAnki[i]));
    const tsvDownload = section.split('\n').find(line => line.startsWith('- **' + messages.masteredTsvDownload[i] + '**'));
    for (const term of ['Glance-mastered.tsv', 'Glance-mastered-2.tsv', 'UTF-8', messages.masteredTsvCopy[i]]) {
      assert.ok(tsvDownload?.includes(term), page + ' ' + term);
    }
    assert.match(tsvDownload, /without changing the clipboard|不改变剪贴板|不變更剪貼簿/);
    assert.match(tsvDownload, /no BOM|不带 BOM|不含 BOM/);
    assert.match(section, /local midnight|本地午夜|本機午夜/);
    assert.match(section, /time zone change|切换时区|切換時區/);
    assert.match(section, /retrying the copy or download|核对更新后的清单再复制或下载|核對更新後的清單再複製或下載/);
    assert.match(section, /visible count|当前条数|目前筆數/);
    assert.match(section, /empty or no words match.*no file.*clipboard unchanged|清单为空或没有匹配.*不会生成文件.*不会改变剪贴板|清單為空或沒有符合.*不會產生檔案.*不會變更剪貼簿/);
  });
}

test('the alphabet has one Tab stop and keyboard selection includes zero-count letters', async () => {
  const { id, document, window } = await openDated({
    lexicon_list: () => [dated('apple', 0), dated('zoo', null)],
  });
  const group = id('mastered-initials'), all = initial(id, 'all'), a = initial(id, 'A'), z = initial(id, 'Z');
  const press = (key, flags = {}) => {
    let prevented = false;
    group.onkeydown({ target: document.activeElement, key, preventDefault() { prevented = true; }, ...flags });
    return prevented;
  };
  all.focus();
  assert.equal(press('Tab'), false);
  assert.equal(press('ArrowRight', { metaKey: true }), false);
  assert.equal(press('ArrowLeft', { isComposing: true }), false);
  assert.equal(document.activeElement, all);
  assert.equal(press('ArrowRight'), true);
  assert.equal(document.activeElement, a);
  assert.deepEqual(words(id), ['apple']);
  checkInitials(id, { all: 2, A: 1, Z: 1 }, 'A');
  assert.equal(press('End'), true);
  assert.equal(document.activeElement, z);
  assert.deepEqual(words(id), ['zoo']);
  assert.equal(press('ArrowRight'), true);
  assert.equal(document.activeElement, all);
  assert.deepEqual(words(id), ['apple', 'zoo']);
  id('mastered-range-week').click();
  all.focus();
  assert.equal(press('ArrowLeft'), true);
  assert.equal(document.activeElement, z);
  assert.deepEqual(words(id), []);
  window.applyLanguage('zh-CN');
  checkInitials(id, { all: 1, A: 1 }, 'Z', 1);
  assert.equal(id('mastered-status').textContent, messages.masteredInitialEmpty[1].replace('{letter}', 'Z'));
  assert.equal(press('Home'), true);
  assert.equal(document.activeElement, all);
  assert.deepEqual(words(id), ['apple']);
  assert.equal(id('mastered-status').hidden, true);
});

test('clearing a period with no matches restores the whole book even when the letter also has no matches', async () => {
  const { id } = await openDated({ lexicon_list: () => [dated('apple', null), dated('berry', -9, 'other')] });
  const clear = id('mastered-clear-filters');
  initial(id, 'Q').click();
  id('mastered-range-week').click();
  search(id, 'match');
  checkInitials(id, { all: 0 }, 'Q');
  checkRanges(id, { all: 0, week: 0, month: 0 }, 'week');
  assert.equal(id('mastered-status').textContent, messages.masteredRangeEmpty[0]);
  assert.ok(id('mastered-status').textContent.includes(clear.textContent));
  clear.click();
  assert.deepEqual(words(id), ['berry', 'apple']);
  assert.equal(id('mastered-search').value, '');
  assert.equal(id('mastered-status').hidden, true);
  assert.equal(clear.disabled, true);
});

test('length survives refresh and language changes, drops stale receipts and resets on reentry', async () => {
  let entries = [dated('atom', 0), dated('adventure', -6)], finishCopy;
  const { id, window, clock } = await openDated({
    lexicon_list: () => entries,
    copy: () => new Promise(resolve => { finishCopy = resolve; }),
  });
  const long = id('mastered-length-long'), status = id('mastered-status');
  const pending = id('mastered-json-copy').click();
  long.click();
  finishCopy();
  await pending;
  assert.equal(status.hidden, true);
  assert.deepEqual(words(id), ['adventure']);
  id('mastered-range-week').click();
  clock.now = day(1) * 1000;
  long.click();
  assert.equal(status.textContent, messages.masteredLengthEmpty[0]);
  window.applyLanguage('zh-TW');
  assert.equal(status.textContent, messages.masteredLengthEmpty[2]);
  entries = [dated('apple', 0)];
  const refresh = id('mastered-refresh').click();
  assert.equal(long.disabled, true);
  checkLengths(id, null, 'long', 2);
  await refresh;
  const counts = { all: 1, short: 0, medium: 1, long: 0 };
  checkLengths(id, counts, 'long', 2);
  assert.equal(status.textContent, messages.masteredLengthEmpty[2]);
  id('mastered-completeness-note').click();
  assert.equal(status.textContent, messages.masteredCompletenessEmpty[2]);
  initial(id, 'Z').click();
  assert.equal(status.textContent, messages.masteredInitialEmpty[2].replace('{letter}', 'Z'));
  search(id, 'missing');
  assert.equal(status.textContent, messages.noMatches[2]);
  await id('mastered-back').click();
  await id('lex-mastered').click();
  checkLengths(id, counts, 'all', 2);
  assert.deepEqual(words(id), ['apple']);
  assert.equal(status.hidden, true);
});

test('repeated completeness clicks preserve a pending copy, changes invalidate late success and failure', async () => {
  const pending = [];
  const { id, window } = await openDated({
    lexicon_list: () => [{ ...dated('both', 0), note: 'memo' }, dated('plain', 0, '')],
    copy: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  });
  const note = id('mastered-completeness-note'), meaning = id('mastered-completeness-meaning');
  const json = id('mastered-json-copy'), status = id('mastered-status');
  note.click();
  const first = json.click();
  note.click();
  assert.equal(status.textContent, messages.masteredJsonCopying[0]);
  meaning.click(); // Same visible row, different filter.
  note.click();
  await json.click();
  await id('mastered-copy').click();
  assert.equal(pending.length, 1);
  window.applyLanguage('zh-TW');
  checkCompleteness(id, { all: 2, meaning: 1, note: 1, neither: 1 }, 'note', 2);
  pending[0].resolve();
  await first;
  assert.equal(status.hidden, true);
  assert.equal(json.disabled, false);
  const second = json.click();
  id('mastered-completeness-neither').click();
  pending[1].reject(new Error('late write'));
  await second;
  assert.deepEqual(words(id), ['plain']);
  assert.equal(status.hidden, true);
  assert.equal(status.classList.contains('error'), false);
  assert.equal(json.disabled, false);
});

test('refresh retains completeness through a zero result, discards late reads and resets on reentry', async () => {
  let reads = 0, resolveOld;
  const { id } = await openDated({
    lexicon_list: () => {
      if (++reads === 2) return new Promise(resolve => { resolveOld = resolve; });
      return reads === 1 ? [{ ...dated('first', 0), note: 'memo' }] : [dated('next', 0)];
    },
  });
  const refresh = id('mastered-refresh'), meaning = id('mastered-completeness-meaning');
  id('mastered-completeness-note').click();
  const pending = refresh.click();
  assert.equal(meaning.disabled, true);
  meaning.click();
  checkCompleteness(id, null, 'note');
  await refresh.click();
  resolveOld([{ ...dated('stale', 0), note: 'old' }]);
  await pending;
  const counts = { all: 1, meaning: 1, note: 0, neither: 0 };
  checkCompleteness(id, counts, 'note');
  assert.equal(id('mastered-status').textContent, messages.masteredCompletenessEmpty[0]);
  assert.equal(id('mastered-clear-filters').disabled, false);
  assert.equal(id('mastered-json-copy').disabled, true);
  assert.deepEqual(words(id), []);
  await id('mastered-back').click();
  meaning.click();
  await id('lex-mastered').click();
  checkCompleteness(id, counts);
  assert.deepEqual(words(id), ['next']);
  assert.equal(id('mastered-status').hidden, true);
});

test('repeating a completeness choice after midnight updates counts before a late timer or copy reply', async () => {
  let resolve, writes = 0;
  const { id, timers, clock } = await openDated({
    lexicon_list: () => [{ ...dated('expires', -6), note: 'memo' }, dated('stays', 0)],
    copy: () => { writes++; return new Promise(done => { resolve = done; }); },
  });
  const note = id('mastered-completeness-note'), status = id('mastered-status');
  const oldTimer = [...timers].find(t => t.delay === (day(1) - day(0)) * 1000);
  id('mastered-range-week').click();
  note.click();
  assert.deepEqual(words(id), ['expires']);
  const pending = id('mastered-anki-copy').click();
  clock.now = day(1) * 1000;
  note.click();
  oldTimer.run();
  resolve();
  await pending;
  checkCompleteness(id, { all: 1, meaning: 1, note: 0, neither: 0 }, 'note');
  checkInitials(id, { all: 0 });
  checkRanges(id, { all: 1, week: 0, month: 1 }, 'week');
  assert.equal(status.textContent, messages.masteredCompletenessEmpty[0]);
  assert.equal(id('mastered-anki-copy').disabled, true);
  await id('mastered-json-copy').click();
  assert.equal(writes, 1);
  assert.deepEqual(words(id), []);
  clock.now = day(7) * 1000;
  note.click();
  assert.equal(status.textContent, messages.masteredRangeEmpty[0]);
});

test('switching initials and clearing filters invalidate late copy success and failure across languages', async () => {
  const pending = [];
  const { id, window } = await openDated({
    lexicon_list: () => [dated('apple', 0), dated('berry', -1)],
    copy: ({ text }) => new Promise((resolve, reject) => pending.push({ text, resolve, reject })),
  });
  const a = initial(id, 'A'), b = initial(id, 'B'), status = id('mastered-status');
  const anki = id('mastered-anki-copy'), markdown = id('mastered-copy');
  a.click();
  const first = anki.click();
  a.click();
  assert.equal(status.textContent, messages.masteredAnkiCopying[0]);
  assert.match(pending[0].text, /apple/);
  assert.doesNotMatch(pending[0].text, /berry/);
  b.click();
  await markdown.click();
  await anki.click();
  assert.equal(pending.length, 1);
  a.click();
  window.applyLanguage('zh-TW');
  checkInitials(id, { all: 2, A: 1, B: 1 }, 'A', 2);
  assert.deepEqual(words(id), ['apple']);
  pending[0].resolve();
  await first;
  assert.equal(status.hidden, true);
  assert.equal(markdown.disabled, false);
  const second = markdown.click();
  id('mastered-clear-filters').click();
  assert.deepEqual(words(id), ['apple', 'berry']);
  assert.equal(anki.disabled, true);
  pending[1].reject(new Error('old clipboard failure'));
  await second;
  assert.equal(status.hidden, true);
  assert.equal(status.classList.contains('error'), false);
  assert.equal(anki.disabled, false);
});

test('an expired letter selection refreshes on repeat or copy before a delayed timer can run', async () => {
  let writes = 0;
  const { id, clock, timers } = await openDated({
    lexicon_list: () => [dated('apple', -6), dated('berry', 0)], copy: () => writes++,
  });
  const a = initial(id, 'A'), week = id('mastered-range-week');
  const oldTimer = [...timers].find(t => t.delay === (day(1) - day(0)) * 1000);
  a.click();
  week.click();
  clock.now = day(1) * 1000;
  a.click();
  checkInitials(id, { all: 1, B: 1 }, 'A');
  checkRanges(id, { all: 1, week: 0, month: 1 }, 'week');
  assert.equal(id('mastered-status').textContent, messages.masteredInitialEmpty[0].replace('{letter}', 'A'));
  assert.deepEqual(words(id), []);
  assert.equal(id('mastered-copy').disabled, true);
  clock.now = day(0) * 1000;
  a.click();
  assert.deepEqual(words(id), ['apple']);
  clock.now = day(1) * 1000;
  await id('mastered-anki-copy').click();
  assert.equal(writes, 0);
  assert.deepEqual(words(id), []);
  assert.equal(id('mastered-anki-copy').disabled, true);
  id('mastered-clear-filters').click();
  oldTimer.run();
  checkInitials(id, { all: 2, A: 1, B: 1 });
  assert.deepEqual(words(id), ['berry', 'apple']);
});

test('range changes invalidate late clipboard replies even after returning to the original range', async () => {
  const pending = [];
  const { id, window } = await openDated({
    lexicon_list: () => [dated('recent', 0), dated('earlier', -10)],
    copy: ({ text }) => new Promise((resolve, reject) => pending.push({ text, resolve, reject })),
  });
  const week = id('mastered-range-week'), month = id('mastered-range-month');
  const anki = id('mastered-anki-copy'), markdown = id('mastered-copy'), status = id('mastered-status');
  week.click();
  const first = anki.click();
  assert.match(pending[0].text, /recent/);
  assert.doesNotMatch(pending[0].text, /earlier/);
  week.click();
  assert.equal(status.textContent, messages.masteredAnkiCopying[0]);
  month.click();
  assert.equal(status.hidden, true);
  await markdown.click();
  await anki.click();
  assert.equal(pending.length, 1);
  week.click();
  pending[0].resolve();
  await first;
  assert.equal(status.hidden, true);
  assert.equal(markdown.disabled, false);
  const second = markdown.click();
  month.click();
  window.applyLanguage('zh-TW');
  pending[1].reject(new Error('old clipboard error'));
  await second;
  checkRanges(id, { all: 2, week: 1, month: 2 }, 'month', 2);
  assert.equal(status.hidden, true);
  assert.equal(status.classList.contains('error'), false);
  assert.equal(anki.disabled, false);
});

test('refresh retains the filter, blocks stale interactions and ignores older reads and timers after navigation', async () => {
  let reads = 0, rejectOld;
  const { id, timers } = await openDated({
    lexicon_list: () => {
      if (++reads === 2) return new Promise((_, reject) => { rejectOld = reject; });
      return [dated('new', 0), dated('old', reads === 1 ? -8 : -1), dated('other', null, 'other')];
    },
  });
  const week = id('mastered-range-week'), refresh = id('mastered-refresh');
  search(id, 'match');
  week.click();
  const oldTimer = [...timers].find(t => t.delay === (day(1) - day(0)) * 1000);
  const old = refresh.click();
  assert.ok(!timers.has(oldTimer));
  assert.equal(week.disabled, true);
  id('mastered-range-month').click();
  checkRanges(id, null, 'week');
  assert.deepEqual(words(id), []);
  assert.equal(id('mastered-anki-copy').disabled, true);
  await refresh.click();
  rejectOld(new Error('stale read'));
  await old;
  assert.equal(id('mastered-search').value, 'match');
  checkRanges(id, { all: 2, week: 2, month: 2 }, 'week');
  assert.deepEqual(words(id), ['new', 'old']);
  assert.equal(id('mastered-status').hidden, true);
  await id('mastered-back').click();
  oldTimer.run();
  assert.deepEqual(bodies(id), []);
  await id('lex-mastered').click();
  id('mastered-scroll').scrollTop = 15;
  oldTimer.run();
  assert.equal(id('mastered-scroll').scrollTop, 15);
  checkRanges(id, { all: 3, week: 2, month: 2 });
});

test('refresh preserves a zero-count initial, ignores stale reads and resets on reentry', async () => {
  let reads = 0, resolveOld;
  const { id } = await openDated({
    lexicon_list: () => {
      if (++reads === 2) return new Promise(resolve => { resolveOld = resolve; });
      return [dated(reads === 1 ? 'apple' : 'berry', 0)];
    },
  });
  const refresh = id('mastered-refresh'), clear = id('mastered-clear-filters');
  search(id, 'match');
  id('mastered-range-week').click();
  initial(id, 'A').click();
  const pending = refresh.click();
  assert.equal(initial(id, 'B').disabled, true);
  assert.equal(clear.disabled, true);
  initial(id, 'B').click();
  clear.click();
  checkInitials(id, null, 'A');
  await refresh.click();
  resolveOld([dated('apple', 0)]);
  await pending;
  checkInitials(id, { all: 1, B: 1 }, 'A');
  checkRanges(id, { all: 0, week: 0, month: 0 }, 'week');
  assert.deepEqual(words(id), []);
  assert.equal(id('mastered-search').value, 'match');
  assert.equal(id('mastered-copy').disabled, true);
  assert.equal(clear.disabled, false);
  await id('mastered-back').click();
  await id('lex-mastered').click();
  checkInitials(id, { all: 1, B: 1 });
  assert.deepEqual(words(id), ['berry']);
});

test('local midnight, delayed timers and resume update both counts and rows without a second read', async () => {
  let reads = 0, resolve;
  const { id, timers, clock, document, window } = await openDated({
    lexicon_list: () => { reads++; return [dated('week', -6), dated('month', -29), dated('today', 0)]; },
    copy: () => new Promise(done => { resolve = done; }),
  });
  id('mastered-range-week').click();
  const pending = id('mastered-anki-copy').click();
  const timer = [...timers].find(t => t.delay === (day(1) - day(0)) * 1000);
  clock.now = day(1) * 1000;
  timer.run();
  assert.deepEqual(words(id), ['today']);
  checkRanges(id, { all: 3, week: 1, month: 2 }, 'week');
  assert.deepEqual(headings(id), ['Yesterday · 2025-01-04']);
  resolve();
  await pending;
  assert.equal(id('mastered-status').hidden, true);
  assert.equal(id('mastered-anki-copy').disabled, false);
  clock.now = day(7) * 1000;
  document.dispatchEvent({ type: 'visibilitychange' });
  checkRanges(id, { all: 3, week: 0, month: 2 }, 'week');
  assert.equal(id('mastered-status').textContent, messages.masteredRangeEmpty[0]);
  assert.equal(id('mastered-copy').disabled, true);
  clock.now = day(0) * 1000;
  window.dispatchEvent({ type: 'focus' });
  assert.deepEqual(words(id), ['today', 'week']);
  checkRanges(id, { all: 3, week: 2, month: 3 }, 'week');
  const currentTimers = [...timers];
  timer.run();
  assert.deepEqual([...timers], currentTimers);
  assert.equal(reads, 1);
});

test('reselecting a range before a delayed midnight timer updates expired counts and disables copy', async () => {
  const { id, clock } = await openDated({ lexicon_list: () => [dated('expires', -6)] });
  const week = id('mastered-range-week');
  week.click();
  checkRanges(id, { all: 1, week: 1, month: 1 }, 'week');
  clock.now = day(1) * 1000;
  week.click();
  checkRanges(id, { all: 1, week: 0, month: 1 }, 'week');
  assert.deepEqual(words(id), []);
  assert.equal(id('mastered-status').textContent, messages.masteredRangeEmpty[0]);
  assert.equal(id('mastered-copy').disabled, true);
  assert.equal(id('mastered-anki-copy').disabled, true);
});

function useDenverClock(t) {
  const tz = process.env.TZ;
  t.after(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });
  process.env.TZ = 'America/Denver';
}

test('a zone change can shift both range starts without moving the next midnight', async t => {
  // Denver and Phoenix share UTC−7 on Nov 4 but differed by an hour in October.
  useDenverClock(t);
  const now = Date.UTC(2024, 10, 4, 19);
  const midnight = new Date(now).setHours(24, 0, 0, 0);
  const entries = [
    { ...dated('today', 0), mastered_at: now / 1000 },
    { ...dated('week', 0), mastered_at: Date.UTC(2024, 9, 29, 6, 30) / 1000 },
    { ...dated('month', 0), mastered_at: Date.UTC(2024, 9, 6, 6, 30) / 1000 },
  ];
  const copies = [];
  const { id, window, clock } = await openDated({
    lexicon_list: () => entries, copy: ({ text }) => copies.push(text),
  });
  clock.now = now;
  id('mastered-range-week').click();
  checkRanges(id, { all: 3, week: 2, month: 3 }, 'week');
  process.env.TZ = 'America/Phoenix';
  assert.equal(new Date(now).setHours(24, 0, 0, 0), midnight);
  window.dispatchEvent({ type: 'focus' });
  checkRanges(id, { all: 3, week: 1, month: 2 }, 'week');
  assert.deepEqual(words(id), ['today']);

  process.env.TZ = 'America/Denver';
  id('mastered-range-month').click();
  assert.deepEqual(words(id), ['today', 'week', 'month']);
  process.env.TZ = 'America/Phoenix';
  await id('mastered-anki-copy').click();
  assert.deepEqual(copies, []);
  assert.equal(id('mastered-status').textContent, messages.masteredRangeUpdated[0]);
  checkRanges(id, { all: 3, week: 1, month: 2 }, 'month');
  assert.deepEqual(words(id), ['today', 'week']);
  await id('mastered-anki-copy').click();
  assert.equal(copies.length, 1);
  assert.doesNotMatch(copies[0], /month/);
});

test('an early timer re-arms after a clock correction and zone change with the same midnight', async t => {
  useDenverClock(t);
  const midnight = Date.UTC(2024, 10, 5, 7);
  const { id, timers, clock } = await openDated({
    lexicon_list: () => [{ ...dated('edge', 0), mastered_at: Date.UTC(2024, 9, 29, 8) / 1000 }],
  });
  clock.now = midnight - 60000;
  id('mastered-range-week').click();
  const early = [...timers].find(t => t.delay === 60000);
  assert.ok(timers.delete(early));
  process.env.TZ = 'America/Phoenix';
  clock.now = midnight - 3600000;
  early.run();
  assert.deepEqual(words(id), ['edge']);
  const replacements = [...timers].filter(t => t.delay === 3600000);
  assert.equal(replacements.length, 1);
  clock.now = midnight;
  replacements[0].run();
  checkRanges(id, { all: 1, week: 0, month: 1 }, 'week');
  assert.deepEqual(words(id), []);
});

test('a late copy error arriving before the midnight timer cannot replace the new range’s empty state', async () => {
  let rejectCopy;
  const { id, clock } = await openDated({
    lexicon_list: () => [dated('expires', -6)],
    copy: () => new Promise((_, reject) => { rejectCopy = reject; }),
  });
  id('mastered-range-week').click();
  const pending = id('mastered-anki-copy').click();
  clock.now = day(1) * 1000;
  rejectCopy(new Error('old error'));
  await pending;
  checkRanges(id, { all: 1, week: 0, month: 1 }, 'week');
  assert.deepEqual(words(id), []);
  assert.equal(id('mastered-status').textContent, messages.masteredRangeEmpty[0]);
  assert.equal(id('mastered-status').classList.contains('error'), false);
  id('mastered-range-all').click();
  assert.equal(id('mastered-copy').disabled, false);
});

for (const [format, expected] of [
  ['csv', iso => csvHeader + '"new","' + iso + '","match",""\r\n'],
  ['tsv', iso => tsvHeader + 'new\t' + iso + '\tmatch\t\n'],
  ['markdown-table', iso => markdownHeader + '| new | ' + iso + ' | match |  |\n'],
  ['plain-text', () => 'new\n'],
]) {
  test(format + ' rechecks the date range before copying and cannot overwrite the clipboard with just a header', async () => {
    const copies = [];
    const { id, clock, window } = await openDated({
      lexicon_list: () => [dated('old', -6), dated('new', 0)],
      copy: ({ text }) => copies.push(text),
    });
    const button = id('mastered-' + format + '-copy'), status = id('mastered-status');
    id('mastered-range-week').click();
    clock.now = day(1) * 1000;
    await button.click();
    assert.deepEqual(copies, []);
    assert.equal(status.textContent, messages.masteredRangeUpdated[0]);
    await button.click();
    const iso = new Date(day(0) * 1000).toISOString();
    assert.deepEqual(copies, [expected(iso)]);
    clock.now = day(7) * 1000;
    await button.click();
    for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
      window.applyLanguage(locale);
      assert.equal(status.textContent, messages.masteredRangeEmpty[i]);
      assert.equal(id('mastered-copy-empty').textContent, messages.masteredCopyEmpty[i]);
      assert.equal(id('mastered-copy-empty').hidden, false);
      assert.equal(button.disabled, true);
      await button.click();
      assert.equal(copies.length, 1);
    }
  });
}

test('copy before the midnight timer prompts a retry and never exports expired rows', async () => {
  const copies = [];
  const { id, clock, window } = await openDated({
    lexicon_list: () => [dated('expires', -29), dated('kept', 0)],
    copy: ({ text }) => copies.push(text),
  });
  id('mastered-range-month').click();
  clock.now = day(1) * 1000;
  await id('mastered-copy').click();
  assert.deepEqual(copies, []);
  assert.deepEqual(words(id), ['kept']);
  for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    window.applyLanguage(locale);
    checkRanges(id, { all: 2, week: 1, month: 1 }, 'month', i);
    assert.equal(id('mastered-status').textContent, messages.masteredRangeUpdated[i]);
  }
  await id('mastered-anki-copy').click();
  assert.equal(copies.length, 1);
  assert.match(copies[0], /kept/);
  assert.doesNotMatch(copies[0], /expires/);
  clock.now = day(30) * 1000;
  await id('mastered-anki-copy').click();
  assert.equal(copies.length, 1);
  assert.equal(id('mastered-status').textContent, messages.masteredRangeEmpty[2]);
  assert.equal(id('mastered-copy').disabled, true);
});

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
  assert.deepEqual(words(id), ['zebra', 'apple', 'beta', 'cherry', 'aardvark']);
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
    '## Today · 2025-01-01', '', '- **zebra** — match', '  - A zebra\\!', '- **apple** — fruit', '',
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

test('mastered sort composes with filters, both exports, clear filters and late copy replies', async () => {
  const entries = [
    dated('word10', -1), dated('word2', -1), dated('zebra', -2), dated('apple', -3), dated('legacy', null),
  ];
  const copies = [];
  let deferred = null, resolveDeferred;
  const { id } = await openDated({
    lexicon_list: () => entries,
    copy: ({ text }) => { copies.push(text); return deferred; },
  }, 'en');
  const sort = id('mastered-sort');
  assert.equal(sort.value, 'recent');
  assert.deepEqual(words(id), ['word2', 'word10', 'zebra', 'apple', 'legacy']);
  sort.value = 'earliest';
  sort.onchange();
  assert.deepEqual(words(id), ['apple', 'zebra', 'word2', 'word10', 'legacy']);
  sort.value = 'alpha';
  sort.onchange();
  assert.deepEqual(words(id), ['apple', 'legacy', 'word2', 'word10', 'zebra']);
  sort.onchange();
  search(id, 'word');
  id('mastered-range-week').click();
  initial(id, 'W').click();
  assert.deepEqual(words(id), ['word2', 'word10']);
  await id('mastered-copy').click();
  assert.equal(copies[0], '- **word2** — match\n- **word10** — match\n');
  await id('mastered-anki-copy').click();
  assert.deepEqual(copies[1].split('\n').filter(line => line && !line.startsWith('#')).map(line => line.split('\t')[0]),
    ['word2', 'word10']);
  id('mastered-clear-filters').click();
  assert.equal(sort.value, 'alpha');
  assert.equal(id('mastered-search').value, '');
  assert.deepEqual(words(id), ['apple', 'legacy', 'word2', 'word10', 'zebra']);
  await id('mastered-refresh').click();
  assert.equal(sort.value, 'alpha');
  assert.deepEqual(words(id), ['apple', 'legacy', 'word2', 'word10', 'zebra']);

  deferred = new Promise(resolve => { resolveDeferred = resolve; });
  const pending = id('mastered-anki-copy').click();
  sort.value = 'earliest';
  sort.onchange();
  assert.equal(sort.disabled, true);
  resolveDeferred();
  await pending;
  assert.equal(sort.value, 'earliest');
  assert.deepEqual(words(id), ['apple', 'zebra', 'word2', 'word10', 'legacy']);
  assert.equal(id('mastered-status').hidden, true);
});

test('CSV download locks all exports, localizes errors and ignores replies after filtering or refreshing', async () => {
  const pending = [];
  let copies = 0;
  const { id, window } = await openDated({
    lexicon_list: () => [dated('apple', 0), dated('berry', -1)],
    export_mastered_csv: ({ csv }) => new Promise((resolve, reject) => pending.push({ csv, resolve, reject })),
    copy: () => copies++,
  });
  const download = id('mastered-csv-download'), status = id('mastered-status');
  const first = download.click();
  for (const button of [download, ...copyButtons(id)]) {
    assert.equal(button.disabled, true);
    await button.onclick();
  }
  assert.equal(pending.length, 1);
  assert.equal(copies, 0);
  window.applyLanguage('zh-TW');
  assert.equal(status.textContent, messages.masteredCsvDownloading[2]);
  pending[0].reject(new Error('unavailable'));
  await first;
  for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    window.applyLanguage(locale);
    assert.equal(status.textContent, messages.masteredCsvDownloadFailed[i]);
    assert.ok(status.classList.contains('error'));
  }
  assert.equal(download.disabled, false);
  const retry = download.click();
  assert.equal(pending[1].csv, pending[0].csv);
  search(id, 'berry');
  pending[1].resolve('Glance-mastered.csv');
  await retry;
  assert.equal(status.hidden, true);
  assert.equal(status.classList.contains('error'), false);
  const stale = download.click();
  assert.doesNotMatch(pending[2].csv, /apple/);
  await id('mastered-refresh').click();
  pending[2].reject(new Error('late'));
  await stale;
  assert.equal(status.hidden, true);
  assert.equal(download.disabled, false);
  assert.equal(copies, 0);
});

test('a CSV download rechecks midnight and never saves a changed range without confirmation or a header alone', async () => {
  const files = [];
  const { id, clock } = await openDated({
    lexicon_list: () => [dated('old', -6), dated('new', 0)],
    export_mastered_csv: ({ csv }) => { files.push(csv); return 'Glance-mastered.csv'; },
  });
  id('mastered-range-week').click();
  const download = id('mastered-csv-download');
  clock.now = day(1) * 1000;
  await download.click();
  assert.equal(id('mastered-status').textContent, messages.masteredRangeUpdated[0]);
  assert.deepEqual(files, []);
  await download.click();
  assert.deepEqual(files, ['\uFEFF' + masteredCsv([dated('new', 0)])]);
  clock.now = day(7) * 1000;
  await download.click();
  assert.equal(id('mastered-status').textContent, messages.masteredRangeEmpty[0]);
  assert.equal(files.length, 1);
  assert.equal(download.disabled, true);
});

test('default English and all 85 words are available without pagination, grading or queue commands', async () => {
  const entries = Array.from({ length: 85 }, (_, i) => ({
    word: 'word-' + String(84 - i).padStart(2, '0'), stage: 8, due: 0, encounters: i, sightings: [],
  }));
  const calls = [];
  let output, file;
  // Observe every IPC command, including unmocked ones, before main.js captures invoke.
  const { id, locale } = await start('index', {}, {
    lexicon_list: () => entries,
    copy: ({ text }) => { output = text; },
    export_mastered_plain_text: ({ text }) => { file = text; return 'Glance-mastered.txt'; },
    export_mastered_markdown_list: ({ markdown }) => { file = markdown; return 'Glance-mastered-list.md'; },
    export_mastered_json: ({ json }) => { file = json; return 'Glance-mastered.json'; },
    export_mastered_csv: ({ csv }) => { file = csv; return 'Glance-mastered.csv'; },
    export_mastered_tsv: ({ tsv }) => { file = tsv; return 'Glance-mastered.tsv'; },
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
  assert.equal(id('mastered-initial-label').textContent, 'First letter');
  assert.equal(id('mastered-completeness-label').textContent, 'Completeness');
  assert.equal(id('mastered-length-label').textContent, 'Word length');
  checkLengths(id, { all: 85, short: 85, medium: 0, long: 0 });
  checkCompleteness(id, { all: 85, meaning: 0, note: 0, neither: 85 });
  id('mastered-completeness-neither').click();
  assert.equal(id('mastered-clear-filters').disabled, false);
  checkInitials(id, { all: 85, W: 85 });
  assert.deepEqual(words(id), entries.map(e => e.word).reverse());
  await id('mastered-copy').click();
  assert.equal(output.split('\n').filter(line => line.startsWith('- **')).length, 85);
  assert.ok(output.startsWith('## Unknown mastery date\n\n- **word\\-00**\n'));
  assert.ok(output.endsWith('- **word\\-84**\n'));
  assert.equal(id('mastered-markdown-list-download').textContent, 'Download Markdown list');
  await id('mastered-markdown-list-download').click();
  assert.equal(file, output);
  assert.equal(id('mastered-status').textContent, 'Markdown list saved to Glance-mastered-list.md · 85 mastered');
  assert.equal(id('mastered-json-download').textContent, 'Download JSON');
  await id('mastered-json-copy').click();
  assert.equal(output, JSON.stringify(words(id).map(word => ({ word, masteredAtUtc: null })), null, 2) + '\n');
  await id('mastered-json-download').click();
  assert.equal(file, output);
  assert.equal(id('mastered-json-compact-copy').textContent, 'Copy compact JSON');
  await id('mastered-json-compact-copy').click();
  assert.equal(output, JSON.stringify(words(id).map(word => ({ word, masteredAtUtc: null }))));
  assert.equal(id('mastered-status').textContent, 'Copied compact JSON · 85 mastered');
  assert.equal(id('mastered-tsv-copy').textContent, 'Copy TSV');
  await id('mastered-tsv-copy').click();
  assert.equal(output, tsvHeader + words(id).map(word => word + '\t\t\t\n').join(''));
  assert.equal(id('mastered-tsv-download').textContent, 'Download TSV');
  await id('mastered-tsv-download').click();
  assert.equal(file, output);
  assert.equal(id('mastered-markdown-table-copy').textContent, 'Copy Markdown table');
  await id('mastered-markdown-table-copy').click();
  assert.equal(output, markdownHeader + words(id).map(word => '| ' + word.replace('-', '\\-') + ' |  |  |  |\n').join(''));
  assert.equal(id('mastered-csv-download').textContent, 'Download CSV');
  await id('mastered-csv-download').click();
  assert.equal(file, '\uFEFF' + csvHeader + words(id).map(word => '"' + word + '","","",""\r\n').join(''));
  assert.equal(id('mastered-csv-rows-copy').textContent, 'Copy CSV without header');
  await id('mastered-csv-rows-copy').click();
  assert.equal(file, '\uFEFF' + csvHeader + output);
  assert.equal(id('mastered-status').textContent, 'Copied CSV without header · 85 mastered');
  assert.equal(id('mastered-plain-text-copy').textContent, 'Copy plain text');
  assert.equal(id('mastered-plain-text-download').textContent, 'Download plain text');
  await id('mastered-plain-text-copy').click();
  assert.equal(output, words(id).join('\n') + '\n');
  await id('mastered-plain-text-download').click();
  assert.equal(file, output);
  assert.equal(id('mastered-status').textContent, 'Plain text saved to Glance-mastered.txt · 85 mastered');
  assert.deepEqual(calls, ['lexicon_list', 'copy', 'export_mastered_markdown_list', 'copy', 'export_mastered_json',
    'copy', 'copy', 'export_mastered_tsv', 'copy', 'export_mastered_csv', 'copy', 'copy', 'export_mastered_plain_text']);
});

test('loading and errors block exports, late refreshes cannot replace newer data, Back clears the search on reentry', async () => {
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
  assert.equal(id('mastered-copy-empty').hidden, true);
  for (const button of [...copyButtons(id), ...downloadButtons(id)]) assert.equal(button.disabled, true);
  assert.equal(document.activeElement, id('mastered-refresh'));
  const first = id('mastered-refresh').click();
  assert.equal(id('mastered-status').textContent, messages.masteredLoading[0]);
  assert.equal(id('mastered-copy-empty').hidden, true);
  for (const button of [...copyButtons(id), ...downloadButtons(id)]) assert.equal(button.disabled, true);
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

test('failed JSON and Anki copies do not show Markdown errors', async () => {
  const { id } = await app('en', { copy: () => { throw new Error('unavailable'); } });
  await id('lex-mastered').click();
  for (const key of ['mastered-json-copy', 'mastered-anki-copy']) {
    await id(key).click();
    assert.equal(id('mastered-status').textContent, messages.copyFailed[0]);
    assert.equal(id('mastered-csv-copy').disabled, false);
  }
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
