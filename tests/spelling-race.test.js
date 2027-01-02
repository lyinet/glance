const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const emptyHistory = () => ({ recent: [], best: {} });
const overview = () => ({ available: 3, history: emptyHistory() });
const seconds = { easy: 15, normal: 10, hard: 6 };
const words = ['lake', 'peak', 'rose'];
const prompt = (level, index) => ({
  clue: ['body of water', 'top of a mountain', 'garden flower'][index],
  letters: level === 'hard' ? null : 4,
  initial: level === 'easy' ? words[index][0] : null,
});
const round = level => ({ id: '7', total: 3, level, seconds: seconds[level], prompt: prompt(level, 0) });
function step(level, index, verdict, points, streak) {
  const final = index === 2;
  const score = { level, points, ts: 1700000000, total: 3, correct: 2, timeouts: Number(verdict === 'timeout'), longest: 2 };
  return {
    index, verdict, points, streak, word: words[index],
    next: final ? null : prompt(level, index + 1),
    remaining_ms: final ? 0 : seconds[level] * 1000,
    finished: final ? { missed: ['rose'], record: true, history: { recent: [score], best: { [level]: score } } } : null,
  };
}
function reply(level, { index, answer }) {
  if (answer === null) return step(level, index, 'timeout', index === 2 ? 25 : 0, 0);
  return index === 2 ? step(level, index, 'wrong', 25, 0)
    : step(level, index, 'correct', index ? 25 : 10, index + 1);
}
function queue() {
  return {
    as_of: Math.floor(Date.now() / 1000), next_due: null, ready_count: 1,
    items: [{ word: 'rose', interval_days: 1, due: 2 }],
    round: {
      progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 },
      cards: [{ word: 'rose', gloss: 'garden flower', definition: 'garden flower', encounters: 1, added: 1,
        sightings: [], preview: { again: 1, hard: 2, good: 3, easy: 4 } }],
    },
  };
}

async function open(overrides = {}, ui_lang) {
  let now = 0, seq = 0, level = 'normal';
  const jobs = new Map(), submissions = [], starts = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    spelling_race_overview: overview,
    start_spelling_race: args => {
      starts.push(structuredClone(args));
      level = args.level;
      return round(level);
    },
    answer_spelling_race: args => {
      submissions.push(structuredClone(args));
      return reply(level, args);
    },
    echo_today: queue,
    ...overrides,
  }, undefined, undefined, {
    performance: { now: () => now },
    setTimeout(fn, ms) { jobs.set(++seq, { fn, at: now + ms }); return seq; },
    clearTimeout(id) { jobs.delete(id); },
  });
  const { id } = app;
  const field = id('race-input');
  function answer(value, event = {}) {
    field.value = value;
    field.oninput();
    return field.onkeydown({ key: 'Enter', preventDefault() {}, ...event });
  }
  async function advance(ms, fire = true) {
    now += ms;
    if (fire) for (const [id, job] of [...jobs]) {
      if (job.at <= now && jobs.delete(id)) job.fn();
    }
    await flush();
  }
  await id('btn-book').click();
  assert.equal(id('view-lexicon').hidden, false);
  await id('lex-race').click();
  assert.equal(id('view-race').hidden, false);
  assert.equal(id('view-lexicon').hidden, true);
  return { ...app, answer, advance, field, submissions, starts, jobs };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('spelling race · ' + (lang || 'default English') + ' · countdown, streak, score, record and review the missed word', async () => {
    const { id, document, locale, answer, advance, starts, submissions, field } = await open({}, lang);
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-race').textContent, messages.raceTitle[i]);
    assert.equal(id('race-history').textContent, messages.raceHistoryEmpty[i]);
    assert.equal(id('race-normal').getAttribute('aria-pressed'), 'true');
    assert.equal(id('race-start').textContent, messages.raceStart[i]);
    await id('race-start').click();
    assert.deepEqual(starts, [{ level: 'normal' }]);
    assert.equal(document.activeElement, field);
    assert.equal(id('race-setup').hidden, true);
    assert.equal(id('race-meaning').textContent, 'body of water');
    assert.equal(id('race-hint').textContent, messages.raceLetters[i].replace('{count}', 4));
    assert.equal(id('race-time').value, 10000);
    await advance(7200);
    assert.equal(id('race-clock').textContent, messages.reviewReceiptSeconds[i].replace('{count}', 3));
    assert.ok(id('race-play').classList.contains('urgent'));
    await answer('   ');
    assert.equal(id('race-status').textContent, messages.dictationEmpty[i]);
    await answer('lake', { repeat: true });
    await answer('lake', { isComposing: true });
    assert.equal(submissions.length, 0);
    await answer(' LAKE ');
    assert.deepEqual(submissions[0], { id: '7', index: 0, answer: 'LAKE' });
    assert.equal(id('race-status').textContent, messages.dictationCorrect[i].replace('{word}', 'lake'));
    assert.equal(field.value, '');
    assert.equal(id('race-time').value, 10000);
    assert.equal(id('race-meaning').textContent, 'top of a mountain');
    field.value = 'peak';
    await id('race-check').click();
    assert.equal(id('race-live').textContent, messages.raceLive[i].replace('{points}', 25).replace('{streak}', 2));
    await answer('wrong');
    assert.equal(id('race-play').hidden, true);
    assert.equal(id('race-result').hidden, false);
    assert.equal(id('race-result-title').textContent, messages.raceRecord[i]);
    assert.equal(document.activeElement, id('race-result'));
    assert.ok(id('race-history').textContent.includes('2023-11-14'));
    assert.ok(id('race-normal').textContent.includes(messages.raceBest[i].replace('{points}', 25)));
    assert.ok(id('race-easy').textContent.includes(messages.raceNoBest[i]));
    assert.ok(id('race-misses').textContent.includes('rose'));
    assert.equal(id('race-queue').hidden, false);
    await id('race-queue').click();
    assert.equal(id('view-race').hidden, true);
    assert.equal(id('rv-title').textContent, messages.queueTitle[i]);
    await id('queue-start').click();
    id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'rose');
  });
}

test('spelling race changes hints and deadlines, rejects a boundary keystroke and expires delayed ticks once', async () => {
  const { id, advance, submissions, answer, keydown, jobs, starts } = await open();
  id('race-easy').click();
  await id('race-start').click();
  assert.equal(id('race-clock').textContent, '15s');
  assert.equal(id('race-hint').textContent, 'Starts with l · 4 letters');
  const stale = [...jobs.values()].find(job => job.at === 100).fn;
  await advance(15000, false);
  await answer('lake');
  assert.deepEqual(submissions, [{ id: '7', index: 0, answer: null }]);
  assert.equal(id('race-status').textContent, messages.raceTimeout[0].replace('{word}', 'lake'));
  stale();
  assert.equal(submissions.length, 1);
  keydown('Escape');
  await flush();
  assert.equal(id('race-setup').hidden, false);
  assert.equal(id('race-history').textContent, messages.raceHistoryEmpty[0]);
  id('race-hard').click();
  await id('race-start').click();
  assert.deepEqual(starts, [{ level: 'easy' }, { level: 'hard' }]);
  assert.equal(id('race-hint').textContent, '');
  assert.equal(id('race-clock').textContent, '6s');
  await advance(30000);
  assert.equal(submissions.length, 2);
  assert.equal(submissions[1].answer, null);
  assert.equal(id('race-meaning').textContent, 'top of a mountain');
  await id('race-back').click();
  await advance(30000);
  assert.equal(submissions.length, 2);
});

test('spelling race loads a retained best without playable words and recovers from empty and malformed reads', async () => {
  let data;
  const { id, document } = await open({ spelling_race_overview: () => { if (!data) throw 'read'; return data; } });
  assert.equal(id('race-status').textContent, messages.raceLoadFailed[0]);
  assert.equal(document.activeElement, id('race-refresh'));
  data = { available: 1, history: { recent: [{}], best: {} } };
  await id('race-refresh').click();
  assert.equal(id('race-status').textContent, messages.raceLoadFailed[0]);
  data = { available: 0, history: step('easy', 2, 'wrong', 25, 0).finished.history };
  await id('race-refresh').click();
  assert.equal(id('race-status').textContent, messages.raceEmpty[0]);
  assert.equal(id('race-start').disabled, true);
  assert.ok(id('race-easy').textContent.includes('25 pts'));
  assert.ok(id('race-history').textContent.includes('2/3'));
  data = overview();
  await id('race-refresh').click();
  assert.equal(id('race-start').disabled, false);
});

test('spelling race freezes a failed finish and retries exactly the last submission without a new clock', async () => {
  const calls = [];
  let complete, reads = 0;
  const { id, answer, field, advance, keydown, document } = await open({
    lexicon_list: () => { if (++reads === 2) throw 'read'; return []; },
    answer_spelling_race: args => {
      calls.push(structuredClone(args));
      if (calls.length === 3) return new Promise((_, reject) => { complete = reject; });
      return reply('normal', args);
    },
  });
  await id('race-start').click();
  await answer('lake');
  await answer('peak');
  const saving = answer('fictional');
  assert.equal(field.readOnly, true);
  await id('race-check').click();
  keydown('Escape');
  assert.equal(id('race-play').hidden, false);
  complete('raceSaveFailed');
  await saving;
  assert.equal(id('race-status').textContent, messages.raceSaveFailed[0]);
  assert.equal(id('race-retry').hidden, false);
  assert.equal(id('race-result').hidden, true);
  await id('btn-book').click();
  assert.equal(id('race-status').textContent, messages.raceSaveFailed[0]);
  assert.equal(document.activeElement, id('race-retry'));
  await advance(35000);
  assert.equal(calls.length, 3);
  await id('race-retry').click();
  assert.deepEqual(calls[3], calls[2]);
  assert.equal(id('race-history').children.length, 1);
  assert.equal(field.value, '');
  assert.equal(id('race-result').hidden, false);
});

test('spelling race retries a lost reply with remaining time and stops on a word conflict', async () => {
  let attempts = 0;
  const { id, answer, advance } = await open({
    answer_spelling_race: () => {
      if (++attempts === 1) return { index: 9 };
      if (attempts === 2) return { ...step('normal', 0, 'correct', 10, 1), remaining_ms: 1250 };
      throw 'raceChanged';
    },
  });
  await id('race-start').click();
  await answer('lake');
  assert.equal(id('race-status').textContent, messages.raceInterrupted[0]);
  await id('race-retry').click();
  assert.equal(id('race-time').value, 1250);
  await advance(1250);
  assert.equal(id('race-status').textContent, messages.raceChanged[0]);
  assert.equal(id('race-retry').hidden, true);
  assert.equal(id('race-refresh').hidden, false);
  await id('race-check').click();
  await advance(50000);
  assert.equal(attempts, 3);
  await id('race-refresh').click();
  assert.equal(id('race-play').hidden, true);
  assert.equal(id('race-history').textContent, messages.raceHistoryEmpty[0]);
});

test('spelling race keeps a stale answer blocked when returning to the wordbook fails', async () => {
  let reads = 0, attempts = 0;
  const { id, answer, advance, document } = await open({
    lexicon_list: () => { if (++reads === 2) throw 'read'; return []; },
    answer_spelling_race: () => { attempts++; throw 'raceChanged'; },
  });
  await id('race-start').click();
  await answer('lake');
  assert.equal(id('race-retry').hidden, true);
  assert.equal(id('race-refresh').hidden, false);

  await id('btn-book').click();
  assert.equal(reads, 2);
  assert.equal(id('view-race').hidden, false);
  const retryVisible = !id('race-retry').hidden;
  if (retryVisible) await id('race-retry').click();
  await advance(15000);
  assert.equal(attempts, 1, 'navigation failure must not let the stale answer reach the command again');
  assert.equal(retryVisible, false);
  assert.equal(id('race-status').textContent, messages.raceChanged[0]);
  assert.equal(document.activeElement, id('race-refresh'));
  await id('race-refresh').click();
  assert.equal(id('race-setup').hidden, false);
  assert.equal(id('race-status').textContent, '');
});

test('spelling race drops a late start after return and restores focus after a failed wordbook read', async () => {
  let ready, reads = 0;
  const { id, advance, submissions, document } = await open({
    lexicon_list: () => { if (++reads === 2) throw 'read'; return []; },
    start_spelling_race: () => new Promise(resolve => { ready = resolve; }),
  });
  await id('race-back').click();
  assert.equal(id('race-status').textContent, messages.sentenceReturnFailed[0]);
  const pending = id('race-start').click();
  await id('race-back').click();
  ready(round('normal'));
  await pending;
  await advance(20000);
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(document.activeElement, id('lex-race'));
  assert.equal(submissions.length, 0);
});
