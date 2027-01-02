const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const counts = (total, mastered = 0) => ({ total, mastered });
const overview = {
  matched: counts(4, 1),
  groups: { dict: counts(3, 1), 'pre-': counts(2, 1), '-tion': counts(1, 1), 're-': counts(1) },
};
const card = (word, stage = 0, example = null) => ({
  word, meaning: 'meaning of ' + word, example, stage, reviews: 0, due: '2', added: '18446744073709551615',
});
const predict = card('predict', 3, 'We predict rain.');
const prediction = card('prediction', 8);
const dictate = card('dictate');
const detail = { part: 'dict', cards: [predict, dictate, prediction], practice: [0, 1] };

async function book(overrides = {}, ui_lang) {
  const ratings = [], undos = [], requests = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    word_parts: () => overview,
    word_part_detail: ({ part }) => {
      requests.push(part);
      if (part === 'dict') return detail;
      if (part === '-tion') return { part, cards: [prediction], practice: [] };
      if (part === 'pre-') return { part, cards: [predict, prediction], practice: [] };
      return { part, cards: [card('replay')], practice: [0] };
    },
    grade_word_part: args => {
      ratings.push(structuredClone(args));
      return { undo_id: String(ratings.length), today_reviewed: 1 };
    },
    echo_undo_grade: args => { undos.push(structuredClone(args)); return { today_reviewed: 0 }; },
    ...overrides,
  });
  const { id } = app;
  const group = part => id('parts-groups').querySelectorAll('.part-group').find(b => b.dataset.part === part);
  await id('btn-book').click();
  assert.equal(id('view-lexicon').hidden, false);
  await id('lex-parts').click();
  assert.equal(id('view-parts').hidden, false);
  assert.equal(id('view-lexicon').hidden, true);
  return { ...app, group, ratings, undos, requests };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('word parts · ' + (lang || 'default English') + ' · group, recall, rate, undo and finish inside one group', async () => {
    const { id, locale, document, group, ratings, undos, requests, keydown } = await book({}, lang);
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-parts').textContent, messages.partsTitle[i]);
    assert.equal(id('parts-summary').textContent, messages.partsCount[i].replace('{mastered}', 1).replace('{total}', 4).replace('{percent}', 25));
    assert.equal(id('parts-groups').querySelectorAll('.part-group').length, 4);
    assert.ok(group('dict').textContent.includes(messages.partDict[i]));
    assert.ok(group('pre-').textContent.includes(messages.partPre[i]));
    assert.ok(group('-tion').textContent.includes(messages.partTion[i]));
    await group('dict').click();
    assert.equal(document.activeElement, id('parts-heading'));
    assert.equal(id('parts-model').textContent, messages.partsModel[i].replace('{example}', messages.partDictExample[i]));
    assert.ok(id('parts-count').textContent.includes('33%'));
    assert.equal(id('parts-list').children.length, 3);
    assert.ok(id('parts-list').textContent.includes(predict.example));
    assert.ok(id('parts-list').textContent.includes(messages.mastered[i]));
    assert.equal(id('parts-start').textContent, messages.partsStart[i]);
    id('parts-start').click();
    assert.equal(id('parts-detail').hidden, true);
    assert.equal(id('parts-round').hidden, false);
    assert.equal(id('parts-word').textContent, predict.word);
    assert.equal(id('parts-word').querySelector('mark').textContent, 'dict');
    assert.equal(id('parts-answer').textContent, '');
    assert.equal(id('parts-good').hidden, true);
    keydown('Enter', { repeat: true });
    assert.equal(id('parts-answer').hidden, true);
    id('parts-reveal').click();
    assert.ok(id('parts-answer').textContent.includes(predict.meaning));
    assert.ok(id('parts-answer').textContent.includes(predict.example));
    await id('parts-good').click();
    assert.deepEqual(ratings, [{ part: 'dict', card: predict, remembered: true }]);
    await id('parts-undo').click();
    assert.deepEqual(undos, [{ word: 'predict', undoId: '1' }]);
    await id('parts-again').click();
    assert.equal(ratings[1].remembered, false);
    id('parts-advance').click();
    assert.equal(id('parts-word').textContent, 'dictate');
    assert.equal(id('parts-answer').textContent, '');
    id('parts-reveal').click();
    assert.ok(id('parts-answer').textContent.includes(messages.partDictExample[i]));
    await id('parts-good').click();
    assert.equal(id('parts-advance').textContent, messages.practiceFinish[i]);
    await id('parts-advance').click();
    assert.equal(id('parts-round').hidden, true);
    assert.equal(id('parts-detail').hidden, false);
    assert.deepEqual(requests, ['dict', 'dict']);
    assert.equal(id('parts-status').textContent, messages.partsScore[i].replace('{good}', 1).replace('{again}', 1).replace('{skipped}', 0));
    keydown('Escape');
    await flush();
    assert.equal(document.activeElement, group('dict'));
    await id('parts-back').click();
    assert.equal(id('view-lexicon').hidden, false);
    assert.equal(document.activeElement, id('lex-parts'));
  });
}

test('word parts distinguishes no matches, exhausted plans, mastered groups and skip', async () => {
  let data = { matched: counts(0), groups: {} };
  const { id, group, ratings } = await book({ word_parts: () => data });
  assert.equal(id('parts-summary').textContent, messages.partsEmpty[0]);
  assert.equal(id('parts-groups').children.length, 0);
  data = overview;
  await id('parts-refresh').click();
  await group('-tion').click();
  assert.equal(id('parts-availability').textContent, messages.partsAllMastered[0]);
  assert.equal(id('parts-start').disabled, true);
  await id('parts-back').click();
  await group('pre-').click();
  assert.equal(id('parts-availability').textContent, messages.planNoneLeft[0]);
  id('parts-start').click();
  assert.equal(id('parts-round').hidden, true);
  await id('parts-back').click();
  await group('re-').click();
  id('parts-start').click();
  await id('parts-skip').click();
  assert.equal(id('parts-status').textContent, 'Good 0 · Again 0 · Skipped 1');
  assert.equal(ratings.length, 0);
});

test('word parts pages through long details and limits the round to the returned preview', async () => {
  const cards = Array.from({ length: 14 }, (_, i) => card('dict' + String.fromCharCode(97 + i)));
  cards[0].meaning = '<img src=x> {word}';
  cards[13].meaning = '';
  const { id, group, ratings } = await book({ word_part_detail: () => ({ part: 'dict', cards, practice: [13] }) });
  await group('dict').click();
  assert.equal(id('parts-list').children.length, 12);
  assert.ok(id('parts-list').textContent.includes('<img src=x> {word}'));
  assert.ok(!id('parts-list').querySelector('img'));
  id('parts-next').click();
  assert.equal(id('parts-list').children.length, 2);
  assert.equal(id('parts-page').textContent, '2 / 2');
  assert.equal(id('parts-next').disabled, true);
  assert.ok(id('parts-list').textContent.includes(messages.partsNoMeaning[0]));
  id('parts-prev').click();
  id('parts-start').click();
  assert.equal(id('parts-word').textContent, cards[13].word);
  id('parts-reveal').click();
  await id('parts-good').click();
  assert.deepEqual(ratings, [{ part: 'dict', card: cards[13], remembered: true }]);
});

test('word parts handles read errors, invalid snapshots and vanished groups without opening a different group', async () => {
  let result, rows;
  const { id, group, document } = await book({
    word_parts: () => { if (!result) throw 'read'; return result; },
    word_part_detail: () => { if (!rows) throw 'partsChanged'; return rows; },
  });
  const status = id('parts-status');
  assert.equal(document.activeElement, id('parts-refresh'));
  assert.equal(status.textContent, messages.partsLoadFailed[0]);
  for (result of [{ matched: counts(2), groups: {} }, { matched: counts(1), groups: { unknown: counts(1) } }]) {
    await id('parts-refresh').click();
    assert.equal(status.textContent, messages.partsLoadFailed[0]);
  }
  result = overview;
  await id('parts-refresh').click();
  await group('dict').click();
  assert.equal(status.textContent, messages.partsChanged[0]);
  for (rows of [{ ...detail, part: 'port' }, { ...detail, cards: [card('cat')] },
    { ...detail, practice: [0, 0] }, { ...detail, practice: [2] }, { ...detail, practice: [5] }]) {
    await id('parts-refresh').click();
    assert.equal(status.textContent, messages.partsLoadFailed[0]);
    assert.equal(id('parts-detail').hidden, true);
  }
  rows = detail;
  await id('parts-refresh').click();
  assert.equal(id('parts-detail').hidden, false);
});

test('word parts rejects misplaced affixes before showing a card, including across refreshes', async () => {
  let word = 'care';
  const { id, group } = await book({
    word_part_detail: ({ part }) => ({ part, cards: [card(word)], practice: [0] }),
  });
  await group('re-').click();
  assert.equal(id('parts-status').textContent, messages.partsLoadFailed[0]);
  await id('parts-back').click();
  word = 'dictionary';
  await group('-tion').click();
  assert.equal(id('parts-status').textContent, messages.partsLoadFailed[0]);
  word = 'predictions';
  await id('parts-refresh').click();
  assert.equal(id('parts-status').textContent, '');
  assert.equal(id('parts-list').querySelector('mark').textContent, 'tion');
});

test('word parts blocks double ratings, preserves a failed card, retries once and reloads mastery on finish', async () => {
  let writes = 0, resolve, undoCalls = 0, saved = false;
  const { id, group, keydown } = await book({
    word_part_detail: () => ({ part: 'dict', cards: [saved ? { ...predict, stage: 8 } : predict], practice: saved ? [] : [0] }),
    grade_word_part: () => {
      if (++writes === 1) throw 'reviewSaveFailed';
      return new Promise(done => { resolve = done; });
    },
    echo_undo_grade: () => { undoCalls++; throw 'reviewUndoFailed'; },
  });
  await group('dict').click();
  id('parts-start').click();
  id('parts-reveal').click();
  await id('parts-good').click();
  assert.equal(id('parts-status').textContent, messages.reviewSaveFailed[0]);
  assert.equal(id('parts-answer').hidden, false);
  const pending = id('parts-good').click();
  await id('parts-again').click();
  keydown('Escape');
  assert.equal(id('parts-round').hidden, false);
  assert.equal(id('parts-good').disabled, true);
  saved = true;
  resolve({ undo_id: '42', today_reviewed: 1 });
  await pending;
  assert.equal(writes, 2);
  assert.equal(id('parts-status').textContent, 'Good 1 · Again 0 · Skipped 0');
  await id('parts-undo').click();
  assert.equal(undoCalls, 1);
  assert.equal(id('parts-status').textContent, messages.reviewUndoFailed[0]);
  await id('parts-advance').click();
  assert.equal(id('parts-count').textContent, '1 of 1 mastered (100%)');
  assert.equal(id('parts-start').disabled, true);
});

test('word parts stale, malformed and quota failures require a fresh detail before another rating', async () => {
  let failure, writes = 0;
  const { id, group } = await book({
    grade_word_part: () => { writes++; if (failure) throw failure; return {}; },
  });
  await group('dict').click();
  for (failure of ['partsChanged', 'planNewReached', 'planReviewReached', null]) {
    id('parts-start').click();
    id('parts-reveal').click();
    await id('parts-again').click();
    assert.equal(id('parts-status').textContent, messages[failure || 'partsChanged'][0]);
    assert.equal(id('parts-refresh').hidden, false);
    assert.equal(id('parts-good').disabled, true);
    await id('parts-good').click();
    await id('parts-refresh').click();
    assert.equal(id('parts-detail').hidden, false);
    assert.equal(id('parts-status').textContent, '');
  }
  assert.equal(writes, 4);
});

test('word parts ignores a late detail after backing out and handles a failed return to the wordbook', async () => {
  let complete, reads = 0;
  const { id, group, document } = await book({
    word_part_detail: () => new Promise(resolve => { complete = resolve; }),
    lexicon_list: () => { if (++reads === 2) throw 'read'; return []; },
  });
  const reading = group('dict').click();
  await id('parts-back').click();
  assert.equal(id('parts-overview').hidden, false);
  complete(detail);
  await reading;
  assert.equal(id('parts-detail').hidden, true);
  await id('parts-back').click();
  assert.equal(id('parts-status').textContent, messages.sentenceReturnFailed[0]);
  assert.equal(document.activeElement, id('parts-back'));
  await id('parts-back').click();
  assert.equal(id('view-lexicon').hidden, false);
});
