const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const counts = (correct, wrong, skipped) => ({ correct, wrong, skipped });
const candidate = word => ({ word, added: '12', reviews: 1 });
const report = () => ({
  latest: '123-4',
  scores: [
    { ts: 1800000000, words: 2, counts: counts(1, 1, 0), duration_ms: 12250 },
    { ts: 1700000000, words: 3, counts: counts(1, 1, 1), duration_ms: null },
  ],
  weak: [
    { word: 'Lake', counts: counts(0, 2, 0), candidate: candidate('Lake') },
    { word: 'pond', counts: counts(1, 0, 1), candidate: candidate('pond') },
  ],
  positions: [{ position: 3, count: 2 }],
  trend: { rounds: 1, recent: 50, previous: 33 },
});
const snapshot = dictation => ({ total: 3, archived: 0, learning: 3, due: 0, mastered: 0, tags: {}, dictation });
const format = (key, i, data) => messages[key][i].replace(/\{(\w+)\}/g, (_, field) => data[field]);
const app = (handlers, ui_lang) => start('index', { ui_lang }, {
  vocabulary_stats: () => snapshot(report()), lexicon_list: () => [], ...handlers,
});
async function open(id) {
  await id('lex-stats-open').click();
  await id('stats-dictation').click();
}

function trainingRound() {
  const items = ['Lake', 'pond'].map((word, i) => ({
    word, due: '1', added: '12', reviews: 1, wrong: i ? 0 : 2, skipped: i, high_risk: !i,
  }));
  const cards = items.map(({ word }) => ({ word, gloss: 'water', definition: '', sightings: [], added: 12, encounters: 1 }));
  return { check: { latest: '123-4', items },
    round: { cards, progress: { daily_goal: 15, today_reviewed: 1, current_streak: 1 } } };
}

for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((locale || 'default English') + ' · dictation training submits only at completion and renders the receipt', async () => {
    const writes = [], batch = trainingRound();
    const { id, locale: current } = await app({
      vocabulary_stats: () => snapshot({ ...report(), training: { total: 2, high_risk: 1 } }),
      dictation_training_round: () => batch,
      echo_review_grade: () => writes.push('ordinary grade'),
      finish_dictation_training: args => {
        writes.push(structuredClone(args));
        return { stats: { ...batch.round.progress, today_reviewed: 2 }, rescheduled: 1, preserved: 0, remaining: 2 };
      },
    }, locale);
    await open(id);
    assert.equal(current(), locale || 'en');
    assert.equal(id('dictation-training').textContent, messages.dictationTraining[i]);
    assert.equal(id('dictation-training-count').textContent, format('trainingCount', i, { total: 2, risk: 1 }));
    assert.equal(id('dictation-training').disabled, false);
    await id('dictation-training').click();
    assert.equal(id('rv-title').textContent, messages.dictationTraining[i]);
    assert.ok(id('rv-training-note').textContent.includes(messages.trainingHighRisk[i]));
    assert.ok(id('rv-training-note').textContent.includes(format('trainingEvidence', i, { wrong: 2, skipped: 0 })));
    id('rv-dictation-input').value = 'Lxke';
    await id('rv-dictation-check').click();
    assert.equal(writes.length, 0);
    assert.equal(id('rv-goal-meter').value, 1);
    await id('rv-dictation-skip').click();
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].check, batch.check);
    assert.deepEqual(writes[0].dictation.answers, [
      { word: 'Lake', outcome: 'again', position: 2 }, { word: 'pond', outcome: 'skip', position: null },
    ]);
    assert.ok(!JSON.stringify(writes).includes('Lxke'));
    assert.equal(id('rv-done').children[1].textContent, messages.trainingSaved[i]);
    assert.ok(id('rv-done').textContent.includes(format('trainingResult', i, { changed: 1, kept: 0, left: 2 })));
    assert.equal(id('rv-goal-meter').value, 2);
    assert.equal(id('rv-more').textContent, messages.trainingMore[i]);
    await id('rv-quit').click();
    assert.equal(id('dictation-history').hidden, false);
  });
}

test('dictation training empty, legacy and contradictory counts never launch a round', async () => {
  let data = { scores: [], weak: [] }, reads = 0;
  const { id } = await app({
    vocabulary_stats: () => snapshot(data),
    dictation_training_round: () => { reads++; return trainingRound(); },
  });
  await open(id);
  assert.equal(id('dictation-training').disabled, true);
  assert.equal(id('dictation-training-count').textContent, messages.trainingEmpty[0]);
  data = report();
  await id('stats-refresh').click();
  assert.equal(id('dictation-training').disabled, true);
  assert.equal(id('dictation-training-count').textContent, messages.trainingUnavailable[0]);
  data = { scores: [{ ts: 12, counts: counts(1, 0, 0) }], weak: [], training: { total: 1, high_risk: 0 } };
  await id('stats-refresh').click();
  assert.equal(id('dictation-training').disabled, true);
  await id('dictation-training').click();
  assert.equal(reads, 0);
});

for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((locale ?? 'default English') + ' · dictation history, timing, trend, positions and one-click training', async () => {
    const data = report();
    const sent = [];
    const { id, locale: current } = await app({
      vocabulary_stats: () => snapshot(data),
      queue_dictation_words: args => {
        sent.push(structuredClone(args));
        return { ...data, weak: data.weak.map(w => ({ ...w, queued: true, candidate: null })) };
      },
      repeat_book: () => [
        { word: 'Lake', dictation_drill: true, miss_streak: 1, forgot_count: 2, last_forgot: 12 },
        { word: 'pond', dictation_drill: true, miss_streak: 0, forgot_count: 0, last_forgot: 0 },
      ],
    }, locale);
    await open(id);
    assert.equal(current(), locale || 'en');
    assert.equal(id('stats-dictation').textContent, messages.dictationHistory[i]);
    assert.equal(id('stats-dictation').getAttribute('aria-expanded'), 'true');
    assert.equal(id('dictation-results').hidden, false);
    assert.equal(id('dictation-status').textContent, format('dictationTotals', i, { rounds: 2, questions: 5, rate: '40%' }));
    const rows = id('dictation-scores').children;
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0].children.map(n => n.textContent), ['2027-01-15 08:00', '2', '1', '1', '0', '50%',
      format('reviewReceiptSeconds', i, { count: 12 })]);
    assert.equal(rows[1].lastElementChild.textContent, '—');
    assert.equal(id('dictation-trend').textContent, format('dictationTrend', i, data.trend));
    assert.equal(id('dictation-positions').textContent, format('dictationPosition', i, data.positions[0]));
    assert.equal(id('dictation-words').firstElementChild.firstElementChild.textContent, 'Lake');
    assert.equal(id('dictation-add-all').textContent, messages.dictationAddAll[i]);
    await id('dictation-add-all').click();
    assert.deepEqual(sent, [{ latest: data.latest, words: data.weak.map(w => w.candidate) }]);
    assert.equal(id('dictation-add-all').disabled, true);
    assert.equal(id('dictation-action-status').textContent, format('dictationQueued', i, { count: 2 }));
    assert.equal(id('dictation-words').firstElementChild.lastElementChild.textContent, messages.dictationInQueue[i]);
    await id('dictation-open-repeat').click();
    assert.equal(id('wrong-title').textContent, messages.repeatBook[i]);
    assert.ok(id('wrong-rows').textContent.includes(messages.dictationFromHistory[i]));
    assert.equal(id('wrong-rows').lastElementChild.lastElementChild.textContent, '—');
  });
}

test('dictation and retention empty states, errors and queued labels follow the active locale', async () => {
  let reads = 0, writes = 0;
  let state = { ...snapshot({ scores: [], weak: [] }), total: 0, learning: 0 };
  const { id, window } = await app({
    vocabulary_stats: () => { reads++; return state; },
    queue_dictation_words: () => { throw ++writes === 1 ? 'dictationQueueFailed' : 'dictationQueueChanged'; },
  });
  await open(id);
  const localized = pairs => {
    for (const [i, lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
      window.applyLanguage(lang);
      for (const [target, key] of Object.entries(pairs)) {
        assert.equal(id(target).textContent, messages[key][i], lang + ' ' + target);
      }
    }
  };
  localized({ 'retention-status': 'retentionEmpty', 'dictation-status': 'dictationHistoryEmpty' });
  state = snapshot(null);
  await id('stats-refresh').click();
  localized({ 'retention-status': 'retentionUnavailable', 'dictation-status': 'dictationHistoryUnavailable' });
  state = snapshot(report());
  await id('stats-refresh').click();
  await id('dictation-add-all').click();
  localized({ 'dictation-action-status': 'dictationQueueFailed', 'dictation-open-repeat': 'repeatBook' });
  await id('dictation-add-all').click();
  localized({ 'dictation-action-status': 'dictationQueueChanged', 'stats-refresh': 'queueRefresh' });
  assert.equal(id('dictation-add-all').disabled, true);
  assert.equal(reads, 3);
  assert.equal(writes, 2);
});

test('dictation history handles empty legacy books, no weak words, invalid counts and failed refresh', async () => {
  let stats = { ...snapshot({ scores: [], weak: [] }), total: 0, learning: 0 };
  const { id } = await app({ vocabulary_stats: () => { if (!stats) throw Error(); return stats; } });
  await open(id);
  assert.equal(id('dictation-status').textContent, messages.dictationHistoryEmpty[0]);
  assert.equal(id('dictation-results').hidden, true);
  stats = snapshot({ scores: [{ ts: 12, counts: counts(1, 0, 0) }], weak: [] });
  await id('stats-refresh').click();
  assert.equal(id('dictation-weak-note').textContent, messages.dictationWeakEmpty[0]);
  assert.equal(id('dictation-positions').textContent, messages.dictationPositionEmpty[0]);
  assert.equal(id('dictation-trend').textContent, messages.dictationTrendEmpty[0]);
  assert.equal(id('dictation-add-all').disabled, true);
  stats.dictation.scores[0].words = 2;
  await id('stats-refresh').click();
  assert.equal(id('dictation-status').textContent, messages.dictationHistoryUnavailable[0]);
  assert.equal(id('dictation-scores').children.length, 0);
  stats = null;
  await id('stats-refresh').click();
  assert.equal(id('stats-error').hidden, false);
  assert.equal(id('dictation-history').hidden, true);
  assert.equal(id('stats-dictation').disabled, true);
});

test('dictation single-word enqueue handles inactive and queued words, retry, double clicks and stale responses', async () => {
  let calls = 0, fail;
  const data = report();
  data.weak[1].candidate = null;
  const { id } = await app({
    vocabulary_stats: () => snapshot(data),
    queue_dictation_words: ({ words }) => {
      assert.deepEqual(structuredClone(words), [candidate('Lake')]);
      if (++calls === 1) throw 'dictationQueueFailed';
      return new Promise((_, reject) => { fail = reject; });
    },
  });
  await open(id);
  const action = () => id('dictation-words').firstElementChild.querySelector('button');
  assert.equal(id('dictation-words').lastElementChild.lastElementChild.textContent, messages.dictationInactive[0]);
  await action().click();
  assert.equal(id('dictation-action-status').textContent, messages.dictationQueueFailed[0]);
  const retry = action().click();
  assert.equal(id('dictation-add-all').disabled, true);
  await id('dictation-add-all').click();
  fail('dictationQueueChanged');
  await retry;
  assert.equal(calls, 2);
  assert.equal(id('dictation-action-status').textContent, messages.dictationQueueChanged[0]);
  assert.equal(action().disabled, true);
  await id('stats-refresh').click();
  assert.equal(action().disabled, false);
});
