const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildReviewSummary, markdown } = require('../ui/lib/review-summary.js');
const { start } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const card = (word, stubborn = false) => ({
  word, gloss: 'meaning', definition: word + '\nexample', encounters: 1, added: 1,
  stubborn, sightings: [{ sentence: 'A ' + word + ' appeared.', app: 'Reader', ts: 1 }],
  preview: { again: 1, hard: 2, good: 3, easy: 4 },
});
const round = cards => ({ cards, progress: { today_reviewed: 0, due_count: 0, current_streak: 0, daily_goal: 15 } });
const app = (locale, overrides = {}) => start('index', { ui_lang: locale }, {
  echo_round: () => round([card('alpha', true), card('beta'), card('gamma')]),
  ...overrides,
});

const progress = (n, undo_id) => ({
  today_reviewed: n, current_streak: n ? 1 : 0, daily_goal: 15, due_count: 3 - n, undo_id,
});

async function rate(page, index) {
  await page.id('rv-show').click();
  await page.document.querySelectorAll('.rv-grade')[index].click();
}

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · undo rating restores the next card, missed list and completed receipt before regrading', async () => {
    const saved = [], undone = [];
    let revision = 0, text;
    const page = await app(locale, {
      echo_review_grade: ({ word, grade }) => {
        saved.push([word, grade]);
        return progress(saved.length, String(++revision));
      },
      echo_undo_grade: ({ word, undoId }) => {
        undone.push([word, undoId]);
        saved.pop();
        return progress(saved.length);
      },
      copy: args => { text = args.text; },
    });
    const { id } = page;
    await id('lex-review').click();
    assert.equal(id('rv-undo').disabled, true);
    assert.equal(id('rv-undo').textContent, messages.reviewUndoEmpty[i]);
    await rate(page, 0);
    assert.equal(id('rv-undo').textContent, messages.reviewUndo[i]);
    assert.equal(id('rv-progress').textContent, '2 / 3');
    await id('rv-undo').click();
    assert.equal(id('rv-progress').textContent, '1 / 3');
    assert.equal(id('rv-goal-meter').value, 0);
    assert.equal(id('rv-answer').hidden, true);
    assert.equal(id('rv-undo').disabled, true);
    await rate(page, 1);
    await rate(page, 2);
    await rate(page, 0);
    assert.equal(id('rv-receipt-again').textContent, '1');
    assert.equal(id('rv-practice').hidden, false);
    await id('rv-undo').click();
    assert.equal(id('rv-receipt').hidden, true);
    assert.equal(id('rv-done').hidden, true);
    assert.equal(id('rv-progress').textContent, '3 / 3');
    assert.equal(id('rv-goal-meter').value, 2);
    await rate(page, 3);
    assert.deepEqual(undone, [['alpha', '1'], ['gamma', '4']]);
    assert.deepEqual(saved, [['alpha', 'hard'], ['beta', 'good'], ['gamma', 'easy']]);
    assert.equal(id('rv-practice').hidden, true);
    assert.equal(id('rv-receipt-compare').hidden, true);
    assert.equal(id('rv-receipt-completed').textContent, '3');
    assert.equal(id('rv-receipt-correct-rate').textContent, '100%');
    assert.equal(id('rv-receipt-best-streak').textContent, '3');
    assert.ok(id('rv-receipt-duration').textContent);
    await id('rv-receipt-copy').click();
    for (const key of ['again', 'hard', 'good', 'easy']) {
      const expected = key === 'again' ? '0' : '1';
      assert.equal(id('rv-receipt-' + key).textContent, expected);
      assert.ok(text.includes('- ' + messages[key][i] + ': ' + expected));
    }
    assert.ok(text.includes('- ' + messages.reviewReceiptCompleted[i] + ': 3'));
  });
}

test('undo rating keeps the receipt through a failed write and blocks duplicate requests', async () => {
  let calls = 0, release;
  const page = await app('en', {
    echo_round: () => round([card('alpha')]),
    echo_review_grade: () => progress(1, '7'),
    echo_undo_grade: () => {
      if (++calls === 1) throw 'reviewUndoFailed';
      return new Promise(resolve => { release = resolve; });
    },
  });
  const { id } = page;
  await id('lex-review').click();
  await rate(page, 0);
  await id('rv-undo').click();
  assert.equal(id('rv-status').textContent, messages.reviewUndoFailed[0]);
  assert.equal(id('rv-receipt').hidden, false);
  assert.equal(id('rv-undo').disabled, false);
  const pending = id('rv-undo').click();
  assert.equal(id('rv-undo').disabled, true);
  await id('rv-undo').onclick();
  await id('rv-practice').onclick();
  assert.equal(calls, 2);
  release(progress(0));
  await pending;
  assert.equal(id('rv-receipt').hidden, true);
  assert.equal(id('rv-practice-note').hidden, true);
  assert.equal(id('rv-goal-meter').value, 0);
});

test('undo rating rejects stale writes and resets controls on empty reload', async () => {
  let cards = [card('alpha')];
  const page = await app('en', {
    echo_round: () => round(cards), echo_review_grade: () => progress(1, '7'),
    echo_undo_grade: () => { throw 'reviewUndoStale'; },
  });
  const { id } = page;
  await id('lex-review').click();
  await rate(page, 1);
  await id('rv-undo').click();
  assert.equal(id('rv-status').textContent, messages.reviewUndoStale[0]);
  assert.equal(id('rv-undo').disabled, true);
  assert.equal(id('rv-goal-meter').value, 1);
  cards = [];
  await id('rv-reload').click();
  assert.equal(id('rv-undo').hidden, true);
  assert.equal(id('rv-receipt').hidden, true);
  assert.ok(id('rv-done').textContent.includes(messages.nothingDue[0]));
});

test('undo rating ignores skipped dictation answers and clears the invalidated result', async () => {
  const words = ['alpha', 'beta'], now = Math.floor(Date.now() / 1000);
  const page = await app('en', {
    echo_today: () => ({
      as_of: now, ready_count: 2, items: words.map(word => ({ word, due: 1, interval_days: 1 })),
      round: round(words.map(word => card(word))),
    }),
    echo_review_grade: () => progress(1, '12'), echo_undo_grade: () => progress(0),
  });
  const { id } = page;
  await id('lex-today').click();
  await id('queue-dictation').click();
  id('rv-dictation-input').value = 'oops';
  await id('rv-dictation-check').click();
  await id('rv-dictation-skip').click();
  assert.equal(id('rv-receipt-completed').textContent, '1');
  assert.equal(id('rv-receipt-again').textContent, '1');
  await id('rv-undo').click();
  assert.equal(id('rv-dictation-feedback').hidden, true);
  assert.equal(id('rv-progress').textContent, '1 / 2');
  id('rv-dictation-input').value = 'alpha';
  await id('rv-dictation-check').click();
  await id('rv-dictation-skip').click();
  assert.equal(id('rv-receipt-good').textContent, '1');
  assert.equal(id('rv-receipt-again').textContent, '0');
  assert.equal(id('rv-receipt-completed').textContent, '1');
  assert.equal(id('rv-receipt-questions').textContent, '2');
});

test('review summary computes correct rate, best streak, stubborn wins and comparison deltas', () => {
  const previous = buildReviewSummary({
    answers: [{ correct: true }], complete: true, startedAt: 10, endedAt: 1010,
  });
  const summary = buildReviewSummary({
    answers: [
      { correct: true, stubborn: true }, { correct: false, stubborn: true },
      { correct: true }, { correct: true, stubborn: true },
    ], complete: true, startedAt: 100, endedAt: 4_600, previous,
  });
  assert.equal(summary.questions, 4);
  assert.equal(summary.correct, 3);
  assert.equal(summary.correctPercent, 75);
  assert.equal(summary.durationMs, 4500);
  assert.equal(summary.bestStreak, 2);
  assert.equal(summary.stubbornConquered, 2);
  assert.deepEqual(summary.delta, {
    questions: 3, correctPercent: -25, durationMs: 3500, bestStreak: 1, stubbornConquered: 2,
  });
});

test('review summary markdown is stable and includes the comparison section', () => {
  const summary = buildReviewSummary({
    answers: [{ correct: true }], complete: true, startedAt: 0, endedAt: 61_000,
    previous: { questions: 2, correctPercent: 50, durationMs: 30_000, bestStreak: 1, stubbornConquered: 0 },
  });
  const text = markdown(summary, {
    title: 'Review session summary', questions: 'Questions', correctRate: 'Correct rate',
    duration: 'Time', durationValue: '1m 1s', bestStreak: 'Best correct streak',
    stubbornConquered: 'Stubborn words conquered', compare: 'Compared with previous session',
    compareItems: ['Questions -1', 'Correct rate +50 percentage points'],
  });
  assert.equal(text, [
    '# Review session summary', '', '- Questions: 1', '- Correct rate: 100%', '- Time: 1m 1s',
    '- Best correct streak: 1', '- Stubborn words conquered: 0', '',
    '## Compared with previous session', '- Questions -1', '- Correct rate +50 percentage points',
  ].join('\n'));
});

test('incomplete or empty sessions never create a receipt', () => {
  assert.equal(buildReviewSummary({ answers: [], complete: true }), null);
  assert.equal(buildReviewSummary({ answers: [{ correct: true }], complete: false }), null);
});

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · completed review renders and copies a localized receipt', async () => {
    const copied = [];
    const page = await app(locale, {
      copy: ({ text }) => copied.push(text),
      echo_review_grade: () => ({ today_reviewed: 1, due_count: 0, current_streak: 1, daily_goal: 15 }),
    });
    await page.id('lex-review').click();
    page.keydown(' ');
    await page.document.querySelectorAll('.rv-grade')[2].click();
    page.keydown(' ');
    await page.document.querySelectorAll('.rv-grade')[0].click();
    page.keydown(' ');
    await page.document.querySelectorAll('.rv-grade')[3].click();
    assert.equal(page.id('rv-receipt').hidden, false);
    assert.equal(page.id('rv-receipt-questions').textContent, '3');
    assert.equal(page.id('rv-receipt-correct-rate').textContent, '67%');
    assert.equal(page.id('rv-receipt-best-streak').textContent, '1');
    assert.equal(page.id('rv-receipt-stubborn').textContent, '1');
    assert.equal(page.id('rv-receipt-title').textContent, messages.reviewReceiptTitle[i]);
    assert.equal(page.id('rv-receipt-copy-label').textContent, messages.reviewReceiptCopy[i]);
    await page.id('rv-receipt-copy').click();
    assert.equal(copied.length, 1);
    assert.equal(page.id('rv-receipt-copy-status').textContent, messages.reviewReceiptCopied[i]);
    assert.match(copied[0], new RegExp('^# ' + messages.reviewReceiptTitle[i]));
    assert.match(copied[0], /\n- .*: 3\n/);
  });

  for (const latestSucceeds of [true, false]) {
    const outcome = latestSucceeds ? 'success' : 'failure';
    test(locale + ' · receipt keeps the latest copy ' + outcome + ' when replies arrive in reverse order', async () => {
      const requests = [];
      const page = await app(locale, {
        echo_round: () => round([card('alpha')]),
        echo_review_grade: () => ({ today_reviewed: 1, due_count: 0, current_streak: 1, daily_goal: 15 }),
        copy: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
      });
      await page.id('lex-review').click();
      page.keydown(' ');
      await page.document.querySelectorAll('.rv-grade')[2].click();
      const button = page.id('rv-receipt-copy');
      const status = page.id('rv-receipt-copy-status');
      const first = button.click();
      const second = button.click();
      assert.equal(requests.length, 2);

      const expected = latestSucceeds ? messages.reviewReceiptCopied[i] : messages.reviewReceiptCopyFailed[i];
      if (latestSucceeds) requests[1].resolve();
      else requests[1].reject(new Error('copy failed'));
      await second;
      assert.equal(status.textContent, expected);

      if (latestSucceeds) requests[0].reject(new Error('copy failed'));
      else requests[0].resolve();
      await first;
      assert.equal(status.textContent, expected);
    });
  }
}

test('leaving before the last card keeps the receipt hidden', async () => {
  const page = await app('en', { lexicon_list: () => [] });
  await page.id('lex-review').click();
  page.keydown(' ');
  await page.id('rv-quit').click();
  assert.equal(page.id('rv-receipt').hidden, true);
});

test('a second completed round shows the comparison section', async () => {
  const page = await app('en', {
    lexicon_list: () => [],
    echo_review_grade: () => ({ today_reviewed: 1, due_count: 0, current_streak: 1, daily_goal: 15 }),
  });
  const finish = async () => {
    await page.id('lex-review').click();
    for (const grade of [2, 0, 3]) {
      page.keydown(' ');
      await page.document.querySelectorAll('.rv-grade')[grade].click();
    }
  };
  await finish();
  assert.equal(page.id('rv-receipt-compare').hidden, true);
  await page.id('rv-quit').click();
  await finish();
  assert.equal(page.id('rv-receipt-compare').hidden, false);
  assert.equal(page.id('rv-receipt-compare-items').children.length, 5);
});
