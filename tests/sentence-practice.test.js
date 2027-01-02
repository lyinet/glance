const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

function question(word, sentence, surface) {
  return {
    fragments: sentence.split(surface),
    check: { word, added: '1', due: '2', reviews: 0, sentence },
  };
}
const run = question('run', 'We were running fast.', 'running');
const cat = question('cat', 'A cat saw another cat.', 'cat');
const pond = question('pond', 'The pond froze.', 'pond');
const round = (...questions) => ({ questions, matched: questions.length });
const receipt = (expected, correct) => ({
  expected, correct, stats: { today_reviewed: 1, undo_id: '1', due_count: correct ? 0 : 1 },
});
const queue = () => ({
  as_of: Math.floor(Date.now() / 1000), next_due: null, ready_count: 1,
  items: [{ word: 'cat', interval_days: 1, due: 2 }],
  round: {
    progress: { today_reviewed: 2, daily_goal: 15, current_streak: 1 },
    cards: [{
      word: 'cat', gloss: 'animal', definition: 'animal', encounters: 1, added: 1,
      sightings: [{ sentence: cat.check.sentence, app: '', ts: 1 }],
      preview: { again: 1, hard: 2, good: 3, easy: 4 },
    }],
  },
});

async function book(handlers = {}, ui_lang) {
  const calls = [], undos = [];
  const page = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    sentence_round: () => round(run, cat, pond),
    answer_sentence: args => {
      calls.push(structuredClone(args));
      const expected = args.check.word === 'run' ? 'running' : args.check.word;
      return receipt(expected, args.answer.toLowerCase() === expected);
    },
    echo_undo_grade: args => { undos.push(structuredClone(args)); return { today_reviewed: 0 }; },
    echo_today: queue,
    ...handlers,
  });
  const { id } = page;
  await id('btn-book').click();
  assert.equal(id('view-lexicon').hidden, false);
  const field = id('sentence-input');
  const answer = value => {
    field.value = value;
    field.oninput();
    return id('sentence-check').click();
  };
  const enter = props => field.onkeydown({ key: 'Enter', preventDefault() {}, ...props });
  return { ...page, calls, undos, field, enter, answer };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('sentence practice · ' + (lang || 'default English') + ' · type, see the original form, miss, skip, review from today', async () => {
    const { id, locale, document, calls, field, enter, answer } = await book({}, lang);
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-sentence').textContent, messages.sentenceTitle[i]);
    await id('lex-sentence').click();
    assert.equal(id('view-sentence').hidden, false);
    assert.equal(id('view-lexicon').hidden, true);
    assert.equal(document.activeElement, field);
    assert.equal(id('sentence-progress').textContent, '1 / 3');
    const prompt = id('sentence-prompt');
    assert.equal(prompt.textContent, 'We were ' + messages.sentenceGap[i] + ' fast.');
    assert.doesNotMatch(prompt.textContent, /run/i);
    await answer('   ');
    assert.equal(id('sentence-status').textContent, messages.sentenceBlank[i]);
    field.value = ' RUNNING ';
    await enter({ isComposing: true });
    await enter({ repeat: true });
    assert.equal(calls.length, 0);
    await enter();
    assert.deepEqual(calls, [{ check: run.check, answer: 'RUNNING' }]);
    assert.equal(id('sentence-status').textContent, messages.sentenceCorrect[i].replace('{answer}', 'running'));
    assert.equal(prompt.textContent, run.check.sentence);
    assert.equal(document.activeElement, id('sentence-next'));
    id('sentence-next').click();
    assert.equal(prompt.querySelectorAll('.blank').length, 2);
    assert.ok(!prompt.textContent.includes('cat'));
    assert.equal(field.value, '');
    await answer('dog');
    assert.equal(id('sentence-status').textContent, messages.sentenceWrong[i].replace('{answer}', 'cat').replace('{word}', 'cat'));
    assert.equal(prompt.textContent, cat.check.sentence);
    id('sentence-next').click();
    id('sentence-skip').click();
    assert.equal(calls.length, 2);
    assert.equal(id('sentence-score').textContent, messages.sentenceScore[i].replace('{correct}', 1)
      .replace('{graded}', 2).replace('{wrong}', 1).replace('{skipped}', 1));
    assert.equal(id('sentence-misses').textContent, messages.sentenceMisses[i].replace('{words}', 'cat'));
    assert.equal(document.activeElement, id('sentence-done'));
    assert.equal(id('sentence-queue').hidden, false);
    await id('sentence-queue').click();
    assert.equal(id('view-sentence').hidden, true);
    assert.equal(id('view-review').hidden, false);
    assert.equal(id('rv-title').textContent, messages.queueTitle[i]);
    assert.equal(id('queue-start').hidden, false);
    await id('queue-start').click();
    id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'cat');
  });
}

test('sentence practice distinguishes missing examples, quota exhaustion, malformed rounds and retry', async () => {
  let data;
  const { id, field, document } = await book({
    sentence_round: () => { if (!data) throw 'read'; return data; },
  });
  await id('lex-sentence').click();
  const status = id('sentence-status');
  assert.equal(status.textContent, messages.reviewLoadFailed[0]);
  assert.equal(document.activeElement, id('sentence-reload'));
  for (data of [round(cat, cat), round({ ...run, fragments: [] }), { questions: [run], matched: 0 }]) {
    await id('sentence-reload').click();
    assert.equal(status.textContent, messages.reviewLoadFailed[0]);
    assert.equal(id('sentence-card').hidden, true);
  }
  data = round();
  await id('sentence-reload').click();
  assert.equal(status.textContent, messages.sentenceEmpty[0]);
  data = { matched: 3, questions: [] };
  await id('sentence-reload').click();
  assert.equal(status.textContent, messages.planNoneLeft[0]);
  data = round(cat);
  await id('sentence-reload').click();
  assert.equal(document.activeElement, field);
  id('sentence-skip').click();
  assert.equal(id('sentence-queue').hidden, true);
  assert.equal(id('sentence-score').textContent, '0 correct out of 0 graded · 0 missed · 1 skipped');
});

test('sentence practice locks pending submissions, preserves input on save failure and scores once on retry', async () => {
  let writes = 0, complete;
  const { id, field, document, answer, enter, keydown } = await book({
    sentence_round: () => round(run),
    answer_sentence() {
      writes++;
      return new Promise((resolve, reject) => { complete = { resolve, reject }; });
    },
  });
  await id('lex-sentence').click();
  const pending = answer('mistake');
  await enter();
  id('sentence-skip').click();
  keydown('Escape');
  assert.equal(id('view-sentence').hidden, false);
  assert.equal(field.readOnly, true);
  assert.equal(writes, 1);
  complete.reject('sentenceSaveFailed');
  await pending;
  assert.equal(id('sentence-status').textContent, messages.sentenceSaveFailed[0]);
  assert.equal(field.value, 'mistake');
  assert.equal(document.activeElement, field);
  assert.equal(field.readOnly, false);
  assert.equal(id('sentence-undo').hidden, true);
  assert.ok(!id('sentence-prompt').textContent.includes('running'));
  const retry = enter();
  complete.resolve(receipt('running', false));
  await retry;
  assert.equal(writes, 2);
  assert.equal(id('sentence-next').textContent, messages.practiceFinish[0]);
  id('sentence-next').click();
  assert.equal(id('sentence-score').textContent, '0 correct out of 1 graded · 1 missed · 0 skipped');
});

test('sentence practice reloads after changed examples or quotas and refuses ambiguous receipts', async () => {
  let failure, writes = 0;
  const { id, field, answer, document } = await book({
    answer_sentence() { writes++; if (failure) throw failure; return { correct: true }; },
  });
  await id('lex-sentence').click();
  for (failure of ['sentenceChanged', 'planNewReached', 'planReviewReached', null]) {
    const before = writes;
    await answer('running');
    assert.equal(id('sentence-status').textContent, messages[failure ?? 'sentenceChanged'][0]);
    assert.equal(document.activeElement, id('sentence-reload'));
    await id('sentence-check').click();
    id('sentence-skip').click();
    assert.equal(writes, before + 1);
    assert.equal(id('sentence-progress').textContent, '1 / 3');
    await id('sentence-reload').click();
    assert.equal(field.value, '');
    assert.equal(field.readOnly, false);
  }
});

test('sentence practice undo removes the miss and the replacement answer is the only score', async () => {
  const { id, undos, answer, field } = await book({ sentence_round: () => round(run) });
  await id('lex-sentence').click();
  await answer('run');
  await id('sentence-undo').click();
  assert.deepEqual(undos, [{ word: 'run', undoId: '1' }]);
  assert.equal(field.value, '');
  assert.doesNotMatch(id('sentence-prompt').textContent, /running/);
  await answer('running');
  id('sentence-next').click();
  assert.equal(id('sentence-score').textContent, '1 correct out of 1 graded · 0 missed · 0 skipped');
  assert.equal(id('sentence-queue').hidden, true);
  assert.equal(id('sentence-misses').textContent, '');
});

test('sentence practice failed undo keeps feedback available, stale undo requires reload', async () => {
  let failure = 'reviewUndoFailed';
  const { id, answer } = await book({ echo_undo_grade: () => { throw failure; } });
  await id('lex-sentence').click();
  await answer('running');
  await id('sentence-undo').click();
  assert.equal(id('sentence-status').textContent, messages.reviewUndoFailed[0]);
  assert.equal(id('sentence-prompt').textContent, run.check.sentence);
  assert.equal(id('sentence-undo').disabled, false);
  failure = 'reviewUndoStale';
  await id('sentence-undo').click();
  assert.equal(id('sentence-status').textContent, messages.reviewUndoStale[0]);
  assert.equal(id('sentence-next').disabled, true);
  assert.equal(id('sentence-reload').hidden, false);
});

test('sentence practice Escape, failed return and late loading reply keep the correct view and focus', async () => {
  let fail = false, resolve;
  const { id, document, keydown, calls } = await book({
    lexicon_list: () => { if (fail) throw 'failed'; return []; },
    sentence_round: () => new Promise(done => { resolve = done; }),
  });
  const opening = id('lex-sentence').click();
  fail = true;
  keydown('Escape');
  await flush();
  assert.equal(id('sentence-status').textContent, messages.sentenceReturnFailed[0]);
  fail = false;
  keydown('Escape');
  await flush();
  resolve(round(run));
  await opening;
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(id('view-sentence').hidden, true);
  assert.equal(document.activeElement, id('lex-sentence'));
  assert.equal(calls.length, 0);
});

test('sentence practice restores each original occurrence after grading and hides it again on undo', async () => {
  const repeated = {
    check: { ...cat.check, sentence: '🐈 ‘CAT’ and cat!' },
    fragments: ['🐈 ‘', '’ and ', '!'],
  };
  const phrase = {
    check: { ...cat.check, word: 'take off', sentence: 'Take  off now or take off later.' },
    fragments: ['', ' now or ', ' later.'],
  };
  const { id, answer } = await book({
    sentence_round: () => round(repeated, phrase),
    answer_sentence: ({ check, answer }) => receipt(check.word === 'cat' ? 'CAT' : 'Take  off', answer === 'cat'),
  });
  await id('lex-sentence').click();
  const prompt = id('sentence-prompt');
  const filled = () => Array.from(prompt.querySelectorAll('.filled'), node => node.textContent);
  assert.doesNotMatch(prompt.textContent, /cat/i);
  await answer('cat');
  assert.equal(prompt.textContent, repeated.check.sentence);
  assert.deepEqual(filled(), ['CAT', 'cat']);
  await id('sentence-undo').click();
  assert.doesNotMatch(prompt.textContent, /cat/i);
  assert.deepEqual(filled(), []);
  await answer('cat');
  id('sentence-next').click();
  await answer('leave');
  assert.equal(prompt.textContent, phrase.check.sentence);
  assert.deepEqual(filled(), ['Take  off', 'take off']);
});
