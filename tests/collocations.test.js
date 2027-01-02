const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

function round(level = 'normal') {
  const part = level === 'hard' ? null : 'verb';
  return {
    id: '42', level, score: { correct: 2, total: 4 },
    questions: [
      { before: 'We ', bridge: ' a ', anchor: 'decision', after: '.', choices: ['swim', 'make', 'print'],
        part, initial: level === 'easy' ? 'm' : null },
      { before: 'Please ', bridge: ' ', anchor: 'attention', after: ' to the map.', choices: ['swim', 'print', 'pay'],
        part, initial: level === 'easy' ? 'p' : null },
    ],
  };
}

function receipt({ index, choice }) {
  const expected = index + 1, correct = expected === choice;
  return {
    index, choice, expected, correct, word: index ? 'attention' : 'decision', surface: index ? 'pay' : 'made',
    score: { correct: 2 + index + Number(correct), total: 5 + index },
  };
}

function queue() {
  return {
    as_of: Math.floor(Date.now() / 1000), next_due: null, ready_count: 1,
    items: [{ word: 'attention', interval_days: 1, due: 2 }],
    round: {
      progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 },
      cards: [{ word: 'attention', gloss: 'focus', definition: 'n. focus', encounters: 1, added: 1,
        sightings: [], preview: { again: 1, hard: 2, good: 3, easy: 4 } }],
    },
  };
}

async function open(overrides = {}, ui_lang) {
  const calls = [], levels = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    collocation_round: ({ level }) => { levels.push(level); return round(level); },
    answer_collocation: args => { calls.push(structuredClone(args)); return receipt(args); },
    echo_today: queue,
    ...overrides,
  });
  const { id } = app;
  await id('btn-book').click();
  assert.equal(id('view-lexicon').hidden, false);
  await id('lex-collocation').click();
  assert.equal(id('view-lexicon').hidden, true);
  assert.equal(id('view-collocation').hidden, false);
  assert.equal(id('view-sentence').hidden, true);
  assert.equal(id('view-race').hidden, true);
  return { ...app, calls, levels };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('collocation cloze · ' + (lang || 'default English') + ' · original phrase, feedback, scores and a playable queue', async () => {
    const { id, keydown, document, locale, calls, levels } = await open({}, lang);
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-collocation').textContent, messages.collocationTitle[i]);
    assert.deepEqual(levels, ['normal']);
    assert.equal(id('collocation-total').textContent, messages.collocationTotal[i].replace('{correct}', 2).replace('{total}', 4));
    assert.equal(id('collocation-hint').textContent, messages.collocationVerb[i]);
    const prompt = id('collocation-prompt');
    assert.equal(prompt.querySelector('.cue').textContent, 'decision');
    assert.equal(prompt.textContent, 'We ' + messages.sentenceGap[i] + ' a decision.');
    assert.equal(document.activeElement, id('collocation-0'));
    assert.deepEqual([0, 1, 2].map(j => id('collocation-' + j).lastElementChild.textContent), ['swim', 'make', 'print']);
    keydown('2', { repeat: true });
    keydown('2', { isComposing: true });
    assert.equal(calls.length, 0);
    keydown('2');
    await flush();
    assert.deepEqual(calls, [{ id: '42', index: 0, choice: 1 }]);
    assert.equal(prompt.textContent, 'We made a decision.');
    assert.ok(id('collocation-1').classList.contains('correct'));
    assert.equal(id('collocation-status').textContent, messages.collocationCorrect[i].replace('{phrase}', 'made a decision'));
    assert.equal(id('collocation-queue').hidden, true);
    assert.equal(document.activeElement, id('collocation-next'));
    keydown('Enter', { repeat: true });
    await id('collocation-2').click();
    assert.equal(calls.length, 1);
    await id('collocation-next').click();
    assert.equal(prompt.querySelector('.cue').textContent, 'attention');
    assert.equal(id('collocation-status').textContent, '');
    await id('collocation-0').click();
    assert.deepEqual(calls[1], { id: '42', index: 1, choice: 0 });
    assert.equal(id('collocation-status').textContent, messages.collocationWrong[i].replace('{word}', 'attention').replace('{phrase}', 'pay attention'));
    assert.ok(id('collocation-0').classList.contains('missed'));
    assert.ok(id('collocation-2').classList.contains('correct'));
    assert.equal(id('collocation-total').textContent, messages.collocationTotal[i].replace('{correct}', 3).replace('{total}', 6));
    assert.equal(id('collocation-score').textContent, messages.collocationScore[i].replace('{correct}', 1).replace('{total}', 2));
    assert.equal(id('collocation-next').textContent, messages.collocationAgain[i]);
    assert.equal(document.activeElement, id('collocation-result'));
    assert.equal(id('collocation-queue').hidden, false);
    await id('collocation-queue').click();
    assert.equal(id('view-collocation').hidden, true);
    assert.equal(prompt.textContent, '');
    assert.equal(id('rv-title').textContent, messages.queueTitle[i]);
    await id('queue-start').click();
    id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'attention');
  });
}

test('collocation cloze switches hints, starts another round and returns focus to the entry', async () => {
  const { id, keydown, document, levels } = await open();
  await id('collocation-easy').click();
  assert.equal(id('collocation-easy').getAttribute('aria-pressed'), 'true');
  assert.equal(id('collocation-hint').textContent, 'Verb + noun · Starts with m');
  await id('collocation-hard').click();
  assert.equal(id('collocation-hint').textContent, '');
  assert.equal(id('collocation-level').textContent, messages.collocationHard[0]);
  await id('collocation-1').click();
  await id('collocation-next').click();
  await id('collocation-2').click();
  assert.equal(id('collocation-queue').hidden, true);
  assert.equal(id('collocation-result').hidden, false);
  await id('collocation-next').click();
  assert.equal(id('collocation-result').hidden, true);
  assert.deepEqual(levels, ['normal', 'easy', 'hard', 'hard']);
  keydown('Escape');
  await flush();
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(document.activeElement, id('lex-collocation'));
});

test('collocation cloze handles empty and invalid rounds without offering bogus choices', async () => {
  let data = { ...round(), questions: [] };
  const { id, calls } = await open({ collocation_round: () => data });
  assert.equal(id('collocation-status').textContent, messages.collocationEmpty[0]);
  assert.equal(id('collocation-card').hidden, true);
  data = round();
  data.questions[0].choices[1] = 'swim';
  await id('collocation-refresh').click();
  assert.equal(id('collocation-status').textContent, messages.collocationLoadFailed[0]);
  await id('collocation-0').click();
  assert.equal(calls.length, 0);
  data = round();
  data.questions[0].before = '<b>We</b> ';
  await id('collocation-refresh').click();
  assert.equal(id('collocation-card').hidden, false);
  assert.ok(id('collocation-prompt').textContent.startsWith('<b>We</b> '));
});

test('collocation cloze freezes the original choice through a failed save and a lost response', async () => {
  const attempts = [];
  let rejectSave;
  const { id, keydown, document, levels } = await open({
    answer_collocation: args => {
      attempts.push(structuredClone(args));
      if (attempts.length === 1) return new Promise((_, reject) => { rejectSave = reject; });
      if (attempts.length === 2) return { ...receipt(args), choice: 2 };
      return receipt(args);
    },
  });
  const saving = id('collocation-1').click();
  keydown('Escape');
  keydown('3');
  await id('collocation-0').click();
  assert.equal(id('view-collocation').hidden, false);
  assert.equal(attempts.length, 1);
  rejectSave('collocationSaveFailed');
  await saving;
  assert.equal(id('collocation-status').textContent, messages.collocationSaveFailed[0]);
  assert.equal(document.activeElement, id('collocation-retry'));
  await id('collocation-refresh').click();
  await id('collocation-hard').click();
  assert.deepEqual(levels, ['normal']);
  await id('collocation-retry').click();
  assert.equal(id('collocation-status').textContent, messages.collocationInterrupted[0]);
  await id('collocation-retry').click();
  assert.deepEqual(attempts, Array(3).fill({ id: '42', index: 0, choice: 1 }));
  assert.equal(id('collocation-next').hidden, false);
  assert.equal(id('collocation-prompt').textContent, 'We made a decision.');
});

test('collocation cloze never resubmits a stale card after failed navigation and drops late reads', async () => {
  let attempts = 0, reads = 0, loads = 0, finish;
  const { id, document } = await open({
    lexicon_list: () => { if (++reads === 2) throw 'read'; return []; },
    collocation_round: () => ++loads === 1 ? round() : new Promise(resolve => { finish = resolve; }),
    answer_collocation: () => { attempts++; throw 'collocationChanged'; },
  });
  await id('collocation-0').click();
  await id('btn-book').click();
  assert.equal(id('collocation-status').textContent, messages.collocationChanged[0]);
  assert.equal(document.activeElement, id('collocation-refresh'));
  assert.equal(id('collocation-retry').hidden, true);
  await id('collocation-retry').click();
  await id('collocation-1').click();
  assert.equal(attempts, 1);
  const loading = id('collocation-refresh').click();
  await id('collocation-back').click();
  finish(round());
  await loading;
  assert.equal(document.activeElement, id('lex-collocation'));
  assert.equal(id('collocation-prompt').textContent, '');
});
