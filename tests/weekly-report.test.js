const { test } = require('node:test');
const assert = require('node:assert/strict');
const { localWeekWindow, weeklyReport, weeklyReportMarkdown } = require('../ui/lib/helpers.js');

const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const sample = require('./fixtures/mastered.json');

const labels = {
  title: 'Weekly report', period: 'Local calendar days', newWords: 'New words', reviews: 'Reviews',
  correctRate: 'Correct rate', noRate: '—', masteredCount: 'Newly mastered', streak: 'Current streak',
  masteredTitle: 'Newly mastered', masteredEmpty: 'None', note: 'Includes local calendar days.',
};

test('local week crosses a month boundary and uses seven calendar midnights', () => {
  const now = new Date(2024, 2, 1, 12).getTime();
  const window = localWeekWindow(now);
  assert.equal(window.start, '2024-02-24');
  assert.equal(window.end, '2024-03-01');
  assert.equal(window.startMs, new Date(2024, 1, 24).getTime());
  assert.equal(window.endMs, new Date(2024, 2, 2).getTime());
});

test('local weeks span 167 or 169 hours across the New York DST changes', () => {
  const tz = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    for (const [month, date, hours] of [[2, 10, 167], [10, 3, 169]]) {
      const now = new Date(2024, month, date, 12).getTime();
      const { startMs, endMs } = localWeekWindow(now);
      assert.equal(endMs - startMs, hours * 3_600_000);
      const events = [startMs - 1000, startMs, endMs - 1000, endMs].map(ms => ({ ts: ms / 1000, correct: true }));
      assert.equal(weeklyReport([], events, now).reviews, 2);
    }
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});

test('weekly report counts the inclusive local seven-day window and correct ratings', () => {
  const now = new Date(2024, 2, 1, 12).getTime();
  const window = localWeekWindow(now);
  const at = ms => Math.floor(ms / 1000);
  const entries = [
    { word: 'new', added: at(window.startMs), mastered_at: 0 },
    { word: 'mastered', added: at(window.startMs - 86_400_000), mastered_at: at(window.startMs + 1_000), gloss: 'meaning' },
    { word: 'outside', added: at(window.endMs), mastered_at: 0 },
  ];
  const events = [
    { ts: at(window.startMs), correct: true },
    { ts: at(window.startMs + 86_400_000), correct: false },
    { ts: at(window.endMs - 1_000), correct: true },
    { ts: at(window.endMs), correct: true },
  ];
  const report = weeklyReport(entries, events, now);
  assert.deepEqual({ newWords: report.newWords, reviews: report.reviews, correct: report.correct,
    rate: report.correctRate, mastered: report.masteredCount, streak: report.currentStreak },
  { newWords: 1, reviews: 3, correct: 2, rate: 2 / 3, mastered: 1, streak: 1 });
  assert.equal(report.masteredWords[0].word, 'mastered');
});

test('streak continues from yesterday beyond the window and stops at a missing day', () => {
  const now = new Date(2025, 0, 2, 12).getTime();
  const rating = daysAgo => ({ ts: new Date(2025, 0, 2 - daysAgo, 12).getTime() / 1000, correct: false });
  const events = [1, 1, 2, 3, 4, 5, 6, 7, 8, 10].map(rating);
  const yesterday = weeklyReport([], events, now);
  assert.equal(yesterday.start, '2024-12-27');
  assert.equal(yesterday.reviews, 7);
  assert.equal(yesterday.currentStreak, 8);
  assert.equal(weeklyReport([], [...events, rating(0)], now).currentStreak, 9);
});

test('missing event history is data-insufficient while an empty event log is valid', () => {
  const now = new Date(2024, 2, 1, 12).getTime();
  const entries = [{ word: 'word', added: Math.floor(now / 1000), mastered_at: 0 }];
  assert.equal(weeklyReport(entries, undefined, now).dataAvailable, false);
  assert.equal(weeklyReport(entries, [{ ts: 1 }], now).dataAvailable, false);
  assert.equal(weeklyReport(entries, [], now).dataAvailable, true);
  assert.equal(weeklyReport(entries, [], now).correctRate, null);
});

test('weekly Markdown escapes dynamic words, glosses, labels and line breaks', () => {
  const now = new Date(2024, 2, 1, 12).getTime();
  const report = weeklyReport([
    { word: '<word>*', gloss: 'a | [b]\n<script>', added: now / 1000, mastered_at: now / 1000 },
  ], [], now);
  const markdown = weeklyReportMarkdown(report, { ...labels, title: '# [weekly]' });
  assert.ok(markdown.startsWith('# \\# \\[weekly\\]\n'));
  assert.doesNotMatch(markdown, /<script>|\n<script>/);
  assert.match(markdown, /&lt;word&gt;\\\*/);
  assert.ok(markdown.includes('a \\| \\[b\\] &lt;script&gt;'));
  assert.equal(markdown.endsWith('\n'), true);
});

test('Markdown escapes every dynamic field, falls back to definitions and excludes private metadata', () => {
  const now = new Date(2024, 2, 1, 12).getTime();
  const entry = {
    word: 'a\\b**_[x]\u0060<>', gloss: ' \t', definition: '![a](x) {x} + $5^2 = 4\r\n> next & "y" \'z\' | ~~',
    note: 'do not share', sightings: [{ sentence: 'private' }], tags: ['omitted'], mastered_at: now / 1000,
  };
  const report = weeklyReport([entry], [{ ts: now / 1000, correct: true }], now);
  const output = weeklyReportMarkdown(report, {
    ...labels, period: '<period>', masteredTitle: '*list*', note: 'one\u2028- injected\u2029# heading',
  });
  assert.equal(output, [
    '# Weekly report',
    '&lt;period&gt;: 2024\\-02\\-24 → 2024\\-03\\-01',
    '',
    '- New words: 0',
    '- Reviews: 1',
    '- Correct rate: 100%',
    '- Newly mastered: 1',
    '- Current streak: 1',
    '',
    '## \\*list\\*',
    '- **a\\\\b\\*\\*\\_\\[x\\]\\\u0060&lt;&gt;** — \\!\\[a\\]\\(x\\) \\{x\\} \\+ \\$5\\^2 \\= 4 &gt; next &amp; &quot;y&quot; &#39;z&#39; \\| \\~\\~',
    '',
    'one \\- injected \\# heading',
    '',
  ].join('\n'));
});

test('new mastery matches active Stats entries, respects boundaries and leaves the queue fields intact', () => {
  const now = new Date(2024, 2, 1, 12).getTime();
  const { startMs, endMs } = localWeekWindow(now);
  const entries = sample.entries.map(e => ({ ...e, mastered_at: startMs / 1000 }));
  const original = structuredClone(entries);
  const report = weeklyReport(entries, [], now);
  assert.equal(report.masteredCount, sample.stats.mastered);
  assert.deepEqual(report.masteredWords.map(e => e.word), ['alpha', 'bridge', 'zebra']);
  assert.deepEqual(entries, original);
  entries[0].mastered_at = endMs / 1000;
  entries[2].mastered_at = startMs / 1000 - 1;
  entries[4].mastered_at = endMs / 1000 - 1;
  assert.deepEqual(weeklyReport(entries, [], now).masteredWords.map(e => e.word), ['alpha']);
});

// Run the real report handlers with a synthetic Tauri bridge and a tiny canvas stand-in.
const fixedNow = new Date(2024, 2, 11, 12).getTime();
const stamp = fixedNow / 1000;
const word = { word: '<alpha>*', gloss: 'one\n[two]', added: stamp, mastered_at: stamp, stage: 8, sightings: [] };
async function openBook(ui_lang, handlers) {
  const app = await start('index', { ui_lang }, handlers, undefined, undefined, {
    Date: class extends Date { static now() { return fixedNow; } },
  });
  const create = app.document.createElement.bind(app.document);
  const gradient = () => ({ addColorStop(offset) {
    if (offset < 0 || offset > 1) throw new Error('invalid color stop');
  } });
  app.document.createElement = tag => tag !== 'canvas' ? create(tag) : {
    getContext: () => ({
      createLinearGradient: gradient, createRadialGradient: gradient, measureText: () => ({ width: 15 }),
      fillRect() {}, fillText() {}, beginPath() {}, roundRect() {}, fill() {}, save() {}, restore() {}, clip() {},
    }),
    toDataURL: () => 'data:image/png;base64,synthetic',
  };
  await app.id('btn-book').click();
  return app;
}

for (const [i, language] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((language || 'default English') + ' · empty, unknown and zero ratings are distinct and localized', async () => {
    let entries = [], events = null;
    const copied = [];
    const { id, locale } = await openBook(language, {
      lexicon_list: () => entries,
      weekly_stats: () => ({ review_events: events }),
      copy: ({ text }) => copied.push(text),
    });
    await id('lex-report').click();
    assert.equal(locale(), language || 'en');
    assert.equal(id('weekly-report-title').textContent, messages.weeklyReportTitle[i]);
    assert.equal(id('weekly-report-empty').hidden, false);
    assert.equal(id('weekly-report-empty-text').textContent, messages.weeklyReportEmpty[i]);
    assert.equal(id('weekly-report-content').hidden, true);
    assert.equal(id('report-image').hidden, true);
    assert.equal(id('weekly-report-copy').disabled, true);
    entries = [{ ...word, mastered_at: 0 }];
    await id('weekly-report-refresh').click();
    assert.equal(id('weekly-report-empty').hidden, true);
    assert.equal(id('weekly-report-insufficient').hidden, false);
    assert.equal(id('weekly-report-insufficient').textContent, messages.weeklyReportNoData[i]);
    for (const metric of ['reviews', 'rate', 'mastered', 'streak']) {
      assert.equal(id('weekly-report-' + metric).textContent, messages.weeklyReportRateEmpty[i]);
    }
    assert.equal(id('weekly-report-copy').disabled, true);
    await id('weekly-report-copy').click();
    assert.equal(copied.length, 0);
    events = [];
    await id('weekly-report-refresh').click();
    assert.equal(id('weekly-report-insufficient').hidden, true);
    assert.equal(id('weekly-report-no-reviews').hidden, false);
    assert.equal(id('weekly-report-no-reviews').textContent, messages.weeklyReportNoReviews[i]);
    assert.equal(id('weekly-report-reviews').textContent, '0');
    assert.equal(id('weekly-report-rate').textContent, messages.weeklyReportRateEmpty[i]);
    assert.equal(id('weekly-report-mastered-empty').hidden, false);
    assert.equal(id('weekly-report-copy').disabled, false);
    await id('weekly-report-copy').click();
    assert.ok(copied[0].includes(messages.weeklyReportMasteredEmpty[i].replaceAll('.', '\\.')));
    assert.ok(copied[0].includes(messages.weeklyReportRateEmpty[i]));
  });

  test((language || 'default English') + ' · local metrics, visible text and clipboard agree and Back restores focus', async () => {
    let copied;
    const { id, document } = await openBook(language, {
      lexicon_list: () => [word],
      weekly_stats: () => ({
        fresh: 99, reviews_week: 88, current_streak: 77,
        review_events: [true, false, true].map(correct => ({ ts: stamp, correct })),
      }),
      copy: ({ text }) => { copied = text; },
    });
    await id('lex-report').click();
    assert.equal(id('weekly-report-content').hidden, false);
    assert.equal(id('weekly-report-insufficient').hidden, true);
    assert.equal(id('report-msg').textContent, '');
    assert.equal(id('report-image').hidden, false);
    assert.equal(id('weekly-report-period').textContent, messages.weeklyReportPeriod[i] + ': 2024-03-05 – 2024-03-11');
    assert.deepEqual(['new', 'reviews', 'rate', 'mastered', 'streak'].map(m => id('weekly-report-' + m).textContent),
      ['1', '3', '67%', '1', '1']);
    assert.equal(id('weekly-report-mastered-list').children[0].firstElementChild.textContent, word.word);
    assert.equal(id('weekly-report-copy').textContent, messages.weeklyReportCopy[i]);
    await id('weekly-report-copy').click();
    assert.ok(copied.startsWith('# ' + messages.weeklyReportTitle[i] + '\n'));
    assert.ok(copied.includes(messages.weeklyReportCorrectRate[i] + ': 67%'));
    assert.ok(copied.includes('- **&lt;alpha&gt;\\*** — one \\[two\\]'));
    assert.equal(id('weekly-report-copy-status').textContent, messages.weeklyReportCopied[i]);
    await id('report-back').click();
    assert.equal(document.activeElement, id('lex-report'));
  });
}

test('a refresh supersedes pending copy and load results, including failures', async () => {
  let entries = [word], finishCopy, finishLoad;
  const { id } = await openBook('en', {
    lexicon_list: () => entries,
    weekly_stats: () => ({ review_events: [] }),
    copy: () => new Promise(resolve => { finishCopy = resolve; }),
  });
  await id('lex-report').click();
  const copying = id('weekly-report-copy').click();
  assert.equal(id('weekly-report-copy').disabled, true);
  entries = new Promise(resolve => { finishLoad = resolve; });
  const loading = id('weekly-report-refresh').click();
  await flush();
  entries = [];
  await id('weekly-report-refresh').click();
  finishCopy();
  await copying;
  finishLoad([word]);
  await loading;
  assert.equal(id('weekly-report-empty').hidden, false);
  assert.equal(id('weekly-report-content').hidden, true);
  assert.equal(id('weekly-report-copy-status').textContent, '');
  assert.equal(id('weekly-report-copy').disabled, true);
  assert.equal(id('report-image').hidden, true);
});

test('load, image and clipboard failures leave a retryable report', async () => {
  let fail = true;
  const { id, document } = await openBook('en', {
    lexicon_list: () => [word],
    weekly_stats: () => {
      if (fail) throw new Error('synthetic');
      return { review_events: [] };
    },
    copy: () => { throw new Error('synthetic'); },
  });
  await id('lex-report').click();
  assert.equal(id('weekly-report-insufficient').hidden, false);
  assert.equal(id('weekly-report-copy').disabled, true);
  fail = false;
  const create = document.createElement;
  document.createElement = tag => tag === 'canvas' ? {} : create(tag);
  await id('weekly-report-refresh').click();
  assert.equal(id('weekly-report-insufficient').hidden, true);
  assert.equal(id('weekly-report-content').hidden, false);
  assert.equal(id('report-image').hidden, true);
  await id('weekly-report-copy').click();
  assert.equal(id('weekly-report-copy-status').textContent, messages.copyFailed[0]);
  assert.equal(id('weekly-report-copy').disabled, false);
});

const { weeklyDictation, weeklyGoals, reportingWeek, oldestReportingWeek } = require('../ui/lib/helpers.js');
const args = (key, i, data) => messages[key][i].replace(/\{(\w+)\}/g, (_, name) => data[name]);
const period = n => localWeekWindow(fixedNow, n);
const round = (ts, ...answers) => ({ ts, answers: answers.map(([word, outcome]) => ({ word, outcome })) });

test('weekly history follows local dates across both DST transitions and separates adjacent weeks', () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    for (const [month, day, hours] of [[2, 17, 167], [10, 10, 169]]) {
      const now = new Date(2024, month, day, 12).getTime();
      const past = localWeekWindow(now, 1);
      assert.equal(past.endMs, localWeekWindow(now).startMs);
      assert.equal((past.endMs - past.startMs) / 3600000, hours);
      assert.equal(reportingWeek(now, past.startMs), 1);
      assert.equal(reportingWeek(now, past.startMs - 1), 2);
      const events = [past.startMs - 1000, past.startMs, past.endMs - 1000, past.endMs]
        .map((ms, i) => ({ ts: ms / 1000, correct: i !== 1, new_word: i !== 2 }));
      const result = weeklyReport([], events, now, 1);
      assert.deepEqual([result.learned, result.reviews, result.correctRate], [1, 2, 0.5]);
      const spelling = weeklyDictation(events.map(e => round(e.ts, ['Lake', 'skip'])), past);
      assert.equal(spelling.sessions, 2);
      assert.equal(oldestReportingWeek([{ added: 0, mastered_at: 0 }], { review_events: events }, now), 2);
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test('weekly goals respect the current cap, missing classifications and retained spelling history', () => {
  const report = weeklyReport([], [{ ts: stamp, correct: true }, { ts: stamp, correct: false, new_word: true }], fixedNow);
  assert.deepEqual([report.learned, report.unknown, report.correctRate], [null, 1, 0.5]);
  const rounds = Array.from({ length: 50 }, () => round(stamp, ['Study   Group', 'again'], ['pond', 'skip']));
  const spelling = weeklyDictation(rounds, period(0));
  assert.equal(spelling.limited, true);
  assert.deepEqual(spelling.weak[0], { word: 'study group', good: 0, wrong: 50, skipped: 0 });
  assert.equal(weeklyDictation(rounds, period(1)).limited, true);
  assert.equal(weeklyDictation(rounds, period(1)).sessions, 0);
  for (const [rate, cap, daily] of [[0.79, 20, 8], [0.8, 20, 11], [1, 6, 6]]) {
    const goal = weeklyGoals({ dataAvailable: true, reviews: 70, correctRate: rate }, spelling, cap);
    assert.equal(goal.daily, daily);
    assert.equal(goal.total, daily * 7);
    assert.deepEqual(goal.focus, ['study group', 'pond']);
  }
  assert.equal(weeklyGoals({ dataAvailable: false }, null).daily, 5);
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((lang || 'default English') + ' · weekly history renders selected dates, goals and spelling in the view and Markdown', async () => {
    const past = period(1).startMs / 1000;
    let copies = [], reads = 0, images = 0;
    const snapshot = {
      daily_goal: 10,
      review_events: [{ ts: stamp, new_word: true, correct: true },
        { ts: past, new_word: true, correct: false }, { ts: past + 1, new_word: false, correct: true }],
      dictation_rounds: [round(stamp, ['new', 'good']), round(past, ['<Pond>*', 'again'], ['Lake', 'skip']),
        round(past + 1, ['<pond>*', 'again'], ['lake', 'good'])],
    };
    const { id } = await openBook(lang, {
      lexicon_list: () => [word, { ...word, added: period(3).startMs / 1000, mastered_at: 0 }],
      weekly_stats: () => { reads++; return snapshot; },
      copy: ({ text }) => copies.push(text), save_report: () => images++,
    });
    await id('lex-report').click();
    assert.equal(id('weekly-learned').textContent, '1');
    assert.equal(id('weekly-later').disabled, true);
    assert.equal(id('weekly-reason').textContent, messages.weeklySteady[i]);
    assert.equal(id('weekly-weak-list').textContent, messages.dictationWeakEmpty[i]);
    id('weekly-earlier').click();
    assert.equal(id('weekly-jump').value, period(1).end);
    assert.equal(id('weekly-report-note').textContent, messages.weeklyHistoryNote[i]);
    assert.equal(id('weekly-report-reviews').textContent, '2');
    assert.equal(id('weekly-report-rate').textContent, '50%');
    assert.equal(id('weekly-report-new').textContent, '0');
    assert.equal(id('weekly-learned').textContent, '1');
    assert.equal(id('weekly-spelling-counts').textContent, args('weeklySpellingSummary', i,
      { sessions: 2, good: 1, wrong: 2, skipped: 1 }));
    assert.equal(id('weekly-weak-list').firstElementChild.textContent, args('weeklyWeakWord', i,
      { word: '<pond>*', wrong: 2, skipped: 0, good: 0 }));
    assert.equal(id('weekly-target').textContent, args('weeklyTarget', i, { ...period(0), daily: 5, total: 35 }));
    assert.equal(id('weekly-reason').textContent, messages.weeklyConsolidate[i]);
    assert.ok(id('weekly-focus').textContent.includes('<pond>* · lake'));
    assert.equal(id('report-image').hidden, true);
    await id('report-save').click();
    assert.equal(images, 0);
    await id('weekly-report-copy').click();
    assert.ok(copies[0].includes(messages.weeklyGoals[i]));
    assert.ok(copies[0].includes(messages.weeklySpelling[i]));
    assert.ok(copies[0].includes('&lt;pond&gt;\\*'));
    assert.ok(!copies[0].includes('<pond>'));
    id('weekly-jump').value = period(3).start;
    id('weekly-jump').onchange();
    assert.equal(id('weekly-earlier').disabled, true);
    id('weekly-later').click();
    assert.equal(id('weekly-quiet').hidden, false);
    assert.equal(id('weekly-spelling-counts').textContent, messages.weeklyNoSpelling[i]);
    assert.equal(id('weekly-reason').textContent, messages.weeklyStart[i]);
    assert.equal(reads, 1);
    await id('weekly-report-refresh').click();
    assert.equal(id('weekly-jump').value, period(2).end);
    id('weekly-latest').click();
    assert.equal(id('weekly-jump').value, period(0).end);
    assert.equal(id('report-image').hidden, false);
  });
}

test('weekly history survives an empty book, invalid spelling stays isolated, stale copy cannot overwrite another week', async () => {
  let done;
  const old = period(1).startMs / 1000;
  const snapshot = { review_events: [{ ts: old, correct: true }], dictation_rounds: [round(old, ['wrong', 'other'])] };
  const { id, window } = await openBook('en', {
    lexicon_list: () => [], weekly_stats: () => snapshot, copy: () => new Promise(resolve => { done = resolve; }),
  });
  await id('lex-report').click();
  assert.equal(id('weekly-report-empty').hidden, true);
  const copying = id('weekly-report-copy').click();
  id('weekly-earlier').click();
  done();
  await copying;
  assert.equal(id('weekly-report-copy-status').textContent, '');
  assert.equal(id('weekly-learned').textContent, messages.weeklyReportRateEmpty[0]);
  assert.equal(id('weekly-report-rate').textContent, '100%');
  window.applyLanguage('zh-TW');
  assert.equal(id('weekly-learned-note').textContent, args('weeklyUnclassified', 2, { unknown: 1 }));
  assert.equal(id('weekly-spelling-counts').textContent, messages.weeklySpellingError[2]);
  snapshot.dictation_rounds = [round(old, ['lake', 'again'])];
  await id('weekly-report-refresh').click();
  assert.ok(id('weekly-weak-list').textContent.includes('lake'));
});
