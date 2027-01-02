const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const rule = (name = 'Water') => ({ name, filter: { tag: 'water', band: 0, due: 'overdue' } });
const progress = { today_reviewed: 0, daily_goal: 15, current_streak: 0 };
const snapshot = (words = ['lake']) => ({
  ready_count: words.length,
  checks: words.map(word => ({ word, added: 1, due: 1, reviews: 0 })),
  round: {
    progress,
    cards: words.map(word => ({
      word, added: 1, gloss: 'water', definition: 'water', sightings: [], encounters: 1,
      preview: { again: 1, hard: 2, good: 3, easy: 4 },
    })),
  },
});
const entries = () => snapshot(['lake', 'hill']).round.cards.map((card, i) => ({
  ...card, due: 1, tags: i ? [] : ['water'], stage: 0, last_seen: 1,
}));
const counts = { matched: 2, ready_count: 1 };
async function open(handlers = {}, ui_lang, browser) {
  const page = await start('index', { ui_lang }, {
    lexicon_list: entries,
    review_decks: () => [rule()],
    preview_review_deck: () => counts,
    echo_deck: () => snapshot(),
    ...handlers,
  }, undefined, undefined, browser);
  const { id, document } = page;
  await id('btn-book').click();
  assert.equal(id('view-lexicon').hidden, false);
  await id('lex-decks').click();
  assert.equal(id('review-decks').hidden, false);
  const change = (key, value) => {
    const field = id('deck-' + key);
    field.value = value;
    return key === 'name' ? field.oninput() : field.onchange();
  };
  const grade = () => {
    id('rv-show').click();
    return document.querySelectorAll('.rv-grade')[2].click();
  };
  return { ...page, change, grade };
}

for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('review deck · ' + (ui_lang ?? 'default English') + ' · create, start, grade, undo and reopen selected deck', async () => {
    let rows = [], saved = false;
    const writes = [], grades = [], previews = [], sessions = [], undos = [];
    const { id, change, grade, locale } = await open({
      review_decks: () => rows,
      preview_review_deck: args => { previews.push(structuredClone(args.filter)); return counts; },
      save_review_deck: args => { writes.push(structuredClone(args)); return rows = [args.deck]; },
      echo_deck: args => { sessions.push(structuredClone(args.deck)); return snapshot(saved ? [] : ['lake']); },
      echo_deck_grade: args => {
        grades.push(structuredClone(args));
        saved = true;
        return { ...progress, today_reviewed: 1, due_count: 55, undo_id: '1' };
      },
      echo_undo_grade: args => { undos.push(structuredClone(args)); saved = false; return progress; },
    }, ui_lang);
    assert.equal(locale(), ui_lang || 'en');
    assert.equal(id('lex-decks').textContent, messages.deckTitle[i]);
    assert.equal(id('deck-status').textContent, messages.deckEmpty[i]);
    assert.equal(id('deck-start').disabled, true);
    assert.equal(id('deck-tag').children.at(-1).value, ' ');
    change('name', '  Water  ');
    await change('tag', 'water');
    await change('band', '0');
    await change('due', 'overdue');
    assert.deepEqual(previews.at(-1), rule().filter);
    assert.equal(id('deck-count').textContent, messages.deckCount[i].replace('{matched}', 2).replace('{ready}', 1));
    await id('deck-save').click();
    assert.deepEqual(writes, [{ previous: null, deck: rule() }]);
    assert.equal(id('deck-start').disabled, false);
    await id('deck-start').click();
    assert.equal(id('rv-title').textContent, messages.deckTitle[i]);
    assert.equal(id('rv-tag').textContent, 'Water');
    assert.equal(id('rv-export-tag').hidden, true);
    await grade();
    await flush();
    assert.deepEqual(grades, [{ word: 'lake', grade: 'good', deck: rule(), check: snapshot().checks[0] }]);
    assert.equal(id('rv-more').hidden, true, 'other due words cannot leak into the deck');
    assert.equal(id('rv-done').hidden, false);
    await id('rv-undo').click();
    assert.deepEqual(undos, [{ word: 'lake', undoId: '1' }]);
    assert.equal(id('rv-card').hidden, false);
    await id('rv-quit').click();
    assert.deepEqual(sessions, [rule(), rule()]);
    assert.equal(id('review-decks').hidden, false);
    assert.equal(id('deck-choice').value, 'Water');
    assert.equal(id('deck-start').disabled, false);
    assert.equal(writes.length, 1);
  });
}

test('review deck keeps drafts after a conflict or failed write, renames and confirms deletion', async () => {
  const writes = [];
  let reply = 'deckDuplicate', finish;
  const { id, change, keydown } = await open({
    save_review_deck: args => {
      writes.push(structuredClone(args));
      if (reply) throw reply;
      return new Promise(resolve => { finish = resolve; });
    },
  });
  for (const value of ['  ', '界'.repeat(49)]) {
    change('name', value);
    await id('deck-save').click();
    assert.equal(id('deck-status').textContent, messages.deckInvalidName[0]);
  }
  assert.equal(writes.length, 0);
  change('name', 'Land');
  await id('deck-save').click();
  assert.equal(id('deck-status').textContent, messages.deckDuplicate[0]);
  assert.equal(id('deck-name').value, 'Land');
  assert.equal(id('deck-start').disabled, true);
  assert.equal(id('deck-choice').value, 'Water');
  change('name', 'River');
  reply = 'disk failure';
  await id('deck-save').click();
  assert.equal(id('deck-status').textContent, messages.deckSaveFailed[0]);
  assert.equal(id('deck-name').value, 'River');
  reply = null;
  const saving = id('deck-save').click();
  await id('deck-save').click();
  assert.equal(writes.length, 3);
  assert.deepEqual(writes.at(-1), { previous: rule(), deck: rule('River') });
  finish([rule('River')]);
  await saving;
  assert.equal(id('deck-choice').value, 'River');
  id('deck-remove').click();
  keydown('Escape');
  assert.equal(id('deck-confirm').hidden, true);
  assert.equal(writes.length, 3);
  id('deck-remove').click();
  const deleting = id('deck-confirm').click();
  assert.deepEqual(writes.at(-1), { previous: rule('River'), deck: null });
  finish([]);
  await deleting;
  assert.equal(id('deck-start').disabled, true);
  assert.equal(id('deck-status').textContent, messages.deckDeleted[0]);
});

test('review deck detects stale edits and reloads without turning a missing tag into All', async () => {
  const { id, change } = await open({
    lexicon_list: () => [],
    save_review_deck: () => { throw 'deckChanged'; },
  });
  assert.equal(id('deck-tag').children.at(-1).value, 'water');
  await change('band', '3');
  await id('deck-save').click();
  assert.equal(id('deck-status').textContent, messages.deckChanged[0]);
  assert.equal(id('deck-save').disabled, true);
  await id('deck-refresh').click();
  assert.equal(id('deck-band').value, '0');
  assert.equal(id('deck-tag').value, 'water');
});

test('review deck distinguishes list, preview, no matches and exhausted limits, ignores late counts', async () => {
  let fail = true, late, mode = 'error';
  const { id, change } = await open({
    review_decks: () => { if (fail) throw 'read'; return [rule()]; },
    preview_review_deck: () => {
      if (mode === 'error') throw 'read';
      if (mode === 'slow') return new Promise(resolve => { late = resolve; });
      return mode;
    },
  });
  assert.equal(id('deck-status').textContent, messages.deckLoadFailed[0]);
  assert.equal(id('deck-editor').hidden, true);
  fail = false;
  await id('deck-refresh').click();
  assert.equal(id('deck-count').textContent, messages.deckPreviewFailed[0]);
  mode = { matched: 3, ready_count: 0 };
  await id('deck-refresh').click();
  assert.equal(id('deck-count').textContent, messages.planNoneLeft[0]);
  assert.equal(id('deck-start').disabled, true);
  mode = 'slow';
  const pending = change('due', 'today');
  mode = { matched: 0, ready_count: 0 };
  await change('due', 'overdue');
  late(counts);
  await pending;
  assert.equal(id('deck-count').textContent, messages.deckNone[0]);
  assert.equal(id('deck-start').disabled, true);
});

test('review deck rejects mismatched cards, retries reads and ratings, continues within the same deck', async () => {
  let response = { ...snapshot(), checks: [] }, saveError = 'reviewSaveFailed';
  const reads = [], grades = [];
  const { id, grade } = await open({
    echo_deck: ({ deck }) => { reads.push(structuredClone(deck)); return response; },
    echo_deck_grade: args => {
      grades.push(args.word);
      if (saveError) throw saveError;
      return { ...progress, due_count: 31, undo_id: '2' };
    },
  });
  await id('deck-start').click();
  assert.equal(id('rv-status').textContent, messages.reviewLoadFailed[0]);
  response = snapshot();
  await id('rv-reload').click();
  await grade();
  assert.equal(id('rv-status').textContent, messages.reviewSaveFailed[0]);
  saveError = 'deckCardChanged';
  await grade();
  assert.equal(id('rv-reload').hidden, false);
  assert.equal(id('rv-status').textContent, messages.deckCardChanged[0]);
  response = snapshot(['pond']);
  await id('rv-reload').click();
  saveError = null;
  response = snapshot(['bay']);
  await grade();
  await flush();
  assert.equal(id('rv-more').textContent, messages.reviewMore[0].replace('{count}', 1));
  await id('rv-more').click();
  assert.deepEqual(grades, ['lake', 'lake', 'pond']);
  assert.deepEqual(reads, Array.from({ length: 5 }, () => rule()));
  id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'bay');
});

test('review deck handles empty starts, stale decks and a failed return, retires late reads', async () => {
  let mode = 'empty', fail = false, finish;
  const { id } = await open({
    echo_deck: () => {
      if (mode === 'empty') return snapshot([]);
      if (mode === 'changed') throw 'deckChanged';
      return new Promise(resolve => { finish = resolve; });
    },
    lexicon_list: () => { if (fail) throw 'read'; return entries(); },
  });
  await id('deck-start').click();
  assert.ok(id('rv-done').textContent.includes(messages.deckNone[0]));
  fail = true;
  await id('rv-quit').click();
  assert.equal(id('rv-status').textContent, messages.deckReturnFailed[0]);
  fail = false;
  await id('rv-quit').click();
  mode = 'changed';
  await id('deck-start').click();
  assert.equal(id('rv-status').textContent, messages.deckSessionChanged[0]);
  await id('rv-quit').click();
  mode = 'slow';
  const pending = id('deck-start').click();
  await id('rv-quit').click();
  finish(snapshot());
  await pending;
  assert.equal(id('view-review').hidden, true);
  assert.equal(id('review-decks').hidden, false);
});

test('review deck without tag limits updates remaining cards at midnight, even if the old count arrives last', async () => {
  let now = Date.UTC(2027, 0, 1, 23, 59, 59), reads = 0, finish;
  const timers = new Set();
  const { id, grade } = await open({
    echo_deck: () => {
      if (++reads === 1) return snapshot();
      if (reads === 2) return new Promise(resolve => { finish = resolve; });
      return snapshot(['pond']);
    },
    echo_deck_grade: () => ({ ...progress, today_reviewed: 1, undo_id: '1' }),
    echo_stats: () => progress,
  }, 'en', {
    Date: class extends Date { static now() { return now; } },
    setTimeout(run, delay) { const job = { run, delay }; timers.add(job); return job; },
    clearTimeout(job) { timers.delete(job); },
  });
  await id('deck-start').click();
  await grade();
  assert.equal(reads, 2);
  now += 1000;
  for (const job of [...timers]) if (job.delay === 1000) await job.run();
  await flush();
  finish(snapshot([]));
  await flush();
  assert.equal(reads, 3);
  assert.equal(id('rv-more').hidden, false);
  assert.equal(id('rv-more').textContent, messages.reviewMore[0].replace('{count}', 1));
  assert.equal(id('rv-undo').disabled, false);
});
